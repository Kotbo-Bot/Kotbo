import { getPublicUrl, toPublicUrl } from '../../utils/publicUrl.js';
import * as m from '../../lib/paraglide/messages.js';
import { type Client, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, type TextChannel } from 'discord.js';
import prisma from '../../utils/db.js';
import { logger } from '../../utils/logger.js';
import { notifyMany } from '../notifications/notifyService.js';
import { COLORS } from '../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../utils/i18n.js';

function buildEmbedDescription(article: { summary: string | null; content: string }, mode: 'summary' | 'full_embed', locale: BotLocale) {
  if (mode === 'full_embed') {
    const normalized = article.content.trim();
    if (!normalized) {
      return article.summary || m.x4_news_no_content({}, { locale });
    }
    return normalized.length > 3900 ? `${normalized.slice(0, 3897)}...` : normalized;
  }

  if (article.summary) {
    return article.summary;
  }

  const truncatedContent = article.content.length > 200
    ? `${article.content.substring(0, 197)}...`
    : article.content;
  return truncatedContent;
}

export async function publishNewsArticle(client: Client, guildId: string, articleId: string, mode: 'summary' | 'full_embed' = 'summary') {
  const article = await prisma.newsArticle.findUnique({
    where: { id: articleId },
  });

  if (!article) {
    throw new Error(`Article ${articleId} introuvable.`);
  }

  const guildConfig = await prisma.guild.findUnique({
    where: { id: guildId },
    select: {
      newsChannelId: true,
      publicChannelId: true,
    },
  });

  const categoryConfigs = await prisma.newsCategoryConfig.findMany({
    where: { guildId }
  });

  const articleCategory = article.category || '';
  const articleSubcategory = article.subcategory || '';

  let bestMatch = categoryConfigs.find((c) =>
    c.category.toLowerCase() === articleCategory.toLowerCase() &&
    c.subcategory.toLowerCase() === articleSubcategory.toLowerCase()
  );

  if (!bestMatch && articleSubcategory !== '') {
    bestMatch = categoryConfigs.find((c) =>
      c.category.toLowerCase() === articleCategory.toLowerCase() &&
      c.subcategory === ''
    );
  }

  const targetChannelId = bestMatch?.channelId || guildConfig?.newsChannelId || guildConfig?.publicChannelId;
  if (!targetChannelId) {
    logger.warn('News', `Aucun salon de publication configuré pour la guilde ${guildId}. L'article est publié sur le flux RSS mais aucune notification Discord n'a été envoyée.`);
    return;
  }

  const channel = await client.channels.fetch(targetChannelId).catch(() => null) as TextChannel | null;
  if (!channel || !('send' in channel)) {
    logger.error('News', `Le salon de publication ${targetChannelId} est introuvable ou inaccessible.`);
    return;
  }

  const dashboardUrl = getPublicUrl();
  const articleUrl = `${dashboardUrl}/${guildId}/news`;

  const locale = await resolveGuildLocale(guildId, channel.guild?.preferredLocale);

  // Construction de l'embed
  const embed = new EmbedBuilder()
    .setColor(COLORS.primary)
    .setTitle(`📢 ${article.category} : ${article.title}`)
    .setTimestamp(article.publishedAt)
    .setFooter({ text: m.x4_news_footer({}, { locale }) });

  embed.setDescription(buildEmbedDescription(article, mode, locale));

  if (article.imageUrl) {
    embed.setImage(article.imageUrl);
  }

  // Auteur
  embed.setAuthor({
    name: article.authorName,
    iconURL: article.authorAvatar || undefined,
  });

  // Bouton pour voir l'article / flux
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel(m.x4_news_read_button({}, { locale }))
      .setStyle(ButtonStyle.Link)
      .setURL(articleUrl)
  );

  await channel.send({ embeds: [embed], components: [row] });
  logger.info('News', `Notification Discord envoyée pour l'article ${article.title} (${articleId}) dans ${targetChannelId}.`);

  // Notifier le staff via le système d'inbox du dashboard
  const staff = await prisma.staffMember.findMany({
    where: { guildId }
  });

  await notifyMany(staff.map(m => m.userId), {
    guildId,
    kind: 'staff.news_published',
    title: m.x4_news_staff_title({ title: article.title }, { locale }),
    message: m.x4_news_staff_message({ category: article.category, author: article.authorName }, { locale }),
    link: '/news',
  });
}

/** Texte de contenu XML : les cinq caractères réservés. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Les caractères de contrôle (hors tabulation et retours) sont interdits en XML 1.0.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/**
 * Bloc CDATA : la séquence « ]]> » le refermerait, et ce qui suit serait lu comme du XML.
 * On la coupe en deux blocs. Le contenu vient du staff et du nom du serveur, pas de nous.
 */
function cdata(value: string | null | undefined): string {
  // eslint-disable-next-line no-control-regex
  const text = (value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return `<![CDATA[${text.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
}

export function generateRssXml(
  guildName: string,
  guildId: string,
  dashboardUrl: string,
  apiUrl: string,
  articles: Array<{
    id?: string;
    title: string;
    content?: string | null;
    summary?: string | null;
    publishedAt: Date | string;
    sourceUrl?: string | null;
    authorName?: string | null;
    category?: string | null;
    subcategory?: string | null;
    imageUrl?: string | null;
  }>,
  category?: string | null,
  subcategory?: string | null
): string {
  const xmlItems = articles.map(art => {
    const pubDate = new Date(art.publishedAt).toUTCString();
    const link = escapeXml(`${toPublicUrl(dashboardUrl)}/${guildId}/news`);
    const contentEncoded = art.content ? cdata(art.content) : '';
    const summary = art.summary ? cdata(art.summary) : '';
    return `    <item>
      <title>${cdata(art.title)}</title>
      <link>${link}</link>
      <guid isPermaLink="false">${escapeXml(String(art.id ?? ''))}</guid>
      <pubDate>${pubDate}</pubDate>
      <author>${cdata(art.authorName)}</author>
      <category>${cdata(art.category)}</category>
      <description>${summary || contentEncoded}</description>
      ${art.imageUrl ? `<media:content url="${escapeXml(art.imageUrl)}" medium="image" />` : ''}
    </item>`;
  }).join('\n');

  let selfLink = `${apiUrl}/api/public/rss/${guildId}`;
  if (category) {
    selfLink += `/${encodeURIComponent(category)}`;
    if (subcategory) {
      selfLink += `/${encodeURIComponent(subcategory)}`;
    }
  }

  return `<?xml version="1.0" encoding="UTF-8" ?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/">
  <channel>
    <title>${cdata(`Actualités - ${guildName}`)}</title>
    <link>${escapeXml(`${toPublicUrl(dashboardUrl)}/${guildId}/news`)}</link>
    <description>${cdata(`Flux RSS des actualités et patch notes rédigés par le staff de ${guildName}`)}</description>
    <language>fr</language>
    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>
    <atom:link href="${escapeXml(selfLink)}" rel="self" type="application/rss+xml" />
${xmlItems}
  </channel>
</rss>`;
}
