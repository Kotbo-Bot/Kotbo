import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, EmbedBuilder, MediaGalleryBuilder,
  MessageFlags, PermissionFlagsBits, TextDisplayBuilder,
  type Client, type GuildMember, type MessageCreateOptions, type MessageMentionOptions,
} from 'discord.js';
import {
  cardPalette, normalizeCardBackground, normalizeHexColor, normalizeLayout, parseWelcomeButtons, pickWelcomeText,
  type CardPalette, type WelcomeButton,
} from './welcomeAppearance.js';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import prisma from '../../utils/db.js';
import { canvasFont, ensureCanvasFonts } from '../../utils/canvasFonts.js';
import { fetchExternal } from '../../utils/http.js';
import { logger } from '../../utils/logger.js';
import { isAutoGrantableRole } from '../../utils/adminLockPermissions.js';
import { humanCount, resolvePlaceholders, type PlaceholderMember } from '../../utils/placeholders.js';
import { assertWebhookUrlReachable } from '../integrations/outgoingWebhookSecurity.js';
import { sniffImage } from '../site/siteUploads.js';
import type { ExperimentVariant } from './welcomeExperimentMath.js';
import * as m from '../../lib/paraglide/messages.js';
import { resolveGuildLocale } from '../../utils/i18n.js';
import { encodeCanvas } from '../../utils/canvasEncode.js';

type DepartedMember = PlaceholderMember & Pick<GuildMember, 'guild'>;

/**
 * Récupère ou initialise la configuration d'accueil d'une guilde
 */
export async function getOrCreateWelcomeConfig(guildId: string) {
  let config = await prisma.welcomeConfig.findUnique({
    where: { guildId },
  });

  if (!config) {
    const locale = await resolveGuildLocale(guildId);
    config = await prisma.welcomeConfig.create({
      data: {
        guildId,
        welcomeEnabled: false,
        welcomeMessage: m.x6_welcome_default_welcome({ user: '{user}' }, { locale }),
        welcomeImageEnabled: false,
        leaveEnabled: false,
        leaveMessage: m.x6_welcome_default_leave({ user: '{user}' }, { locale }),
        boostEnabled: false,
        boostMessage: m.x6_welcome_default_boost({ user: '{user}' }, { locale }),
        boostImageEnabled: false,
        tagAutoRoleEnabled: false,
      },
    });
  }
  return config;
}

function replaceTokens(template: string, member: DepartedMember): string {
  return resolvePlaceholders(template, {
    guild: member.guild,
    member,
  });
}

/**
 * Gère l'arrivée d'un membre (Welcome)
 */
/** Arrivées déjà accueillies : une même arrivée (même heure de jonction) ne reçoit jamais deux messages. */
const welcomedArrivals = new Set<string>();

type WelcomeConfigRow = Awaited<ReturnType<typeof getOrCreateWelcomeConfig>>;

function buttonRow(buttons: WelcomeButton[], withEmoji: boolean): ActionRowBuilder<ButtonBuilder> | null {
  if (buttons.length === 0) return null;
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    buttons.map((b) => {
      const button = new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(b.label).setURL(b.url);
      if (withEmoji && b.emoji) button.setEmoji(b.emoji);
      return button;
    }),
  );
}

/** Message de bienvenue selon la mise en page choisie (texte, embed ou Components V2). */
function buildWelcomeMessage(
  config: WelcomeConfigRow,
  member: GuildMember,
  text: string,
  card: AttachmentBuilder | null,
  withEmoji: boolean,
): MessageCreateOptions {
  const layout = normalizeLayout(config.welcomeLayout);
  const row = buttonRow(parseWelcomeButtons(config.welcomeButtons), withEmoji);
  const files = card ? [card] : [];
  // Sans mention : le membre reste cité dans le texte, sans notification.
  const allowedMentions: MessageMentionOptions | undefined = config.welcomePingMember === false
    ? { parse: ['roles', 'everyone'] }
    : undefined;

  if (layout === 'V2') {
    const container = new ContainerBuilder().setAccentColor(0x5865f2);
    if (text) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
    if (card) container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems({ media: { url: 'attachment://welcome-card.png' } }));
    if (row) container.addActionRowComponents(row);
    return { components: [container], files, flags: MessageFlags.IsComponentsV2, allowedMentions };
  }

  if (layout === 'EMBED') {
    const embed = new EmbedBuilder().setColor(0x5865f2);
    if (text) embed.setDescription(text);
    if (card) embed.setImage('attachment://welcome-card.png');
    // Une mention dans un embed ne notifie pas : elle est doublée dans le contenu.
    return {
      content: config.welcomePingMember === false ? undefined : `<@${member.id}>`,
      embeds: [embed],
      components: row ? [row] : [],
      files,
      allowedMentions,
    };
  }

  return { content: text || undefined, components: row ? [row] : [], files, allowedMentions };
}

export async function handleGuildMemberAdd(member: GuildMember, _client: Client, variant: ExperimentVariant | null = null) {
  try {
    const config = await getOrCreateWelcomeConfig(member.guild.id);
    if (!config.welcomeEnabled || !config.welcomeChannelId) return;

    const channel = member.guild.channels.cache.get(config.welcomeChannelId);
    if (!channel?.isTextBased()) return;

    const arrival = `${member.guild.id}:${member.id}:${member.joinedTimestamp ?? 0}`;
    if (welcomedArrivals.has(arrival)) return;
    if (welcomedArrivals.size > 5_000) welcomedArrivals.clear();
    welcomedArrivals.add(arrival);

    // Test A/B en cours : la version tirée pour ce membre remplace ce qu'elle
    // précise, le reste suit la configuration. Sinon, un texte tiré au hasard
    // parmi le principal et ses variantes ; vide, la carte part seule.
    const text = replaceTokens(variant?.message ?? pickWelcomeText(config.welcomeMessage, config.welcomeExtraMessages ?? []), member);
    const withCard = variant?.imageEnabled ?? config.welcomeImageEnabled;
    if (!text && !withCard) return;

    let card: AttachmentBuilder | null = null;
    if (withCard) {
      const buffer = await generateWelcomeCard(member, m.x6_welcome_card_welcome({}, { locale: await resolveGuildLocale(member.guild.id, member.guild.preferredLocale) }), config.welcomeImageUrl, {
        background: normalizeCardBackground(config.welcomeCardBackground),
        color: normalizeHexColor(config.welcomeCardColor),
      });
      card = new AttachmentBuilder(buffer, { name: 'welcome-card.png' });
    }

    // Un emoji de bouton supprimé fait refuser tout le message par Discord :
    // un second envoi sans emojis vaut mieux qu'un accueil perdu.
    let sent = await channel.send(buildWelcomeMessage(config, member, text, card, true)).catch(() => null);
    if (!sent && parseWelcomeButtons(config.welcomeButtons).some((b) => b.emoji)) {
      sent = await channel.send(buildWelcomeMessage(config, member, text, card, false)).catch(() => null);
    }
    if (sent && config.welcomeDeleteOnLeave) await rememberWelcome(member, sent.channelId, sent.id);
  } catch (err) {
    logger.error('WelcomeGoodbyeService', `Erreur lors de l'arrivée du membre ${member.id}:`, err);
  }
}

const QUICK_LEAVE_MS = 24 * 60 * 60 * 1000;

async function rememberWelcome(member: GuildMember, channelId: string, messageId: string): Promise<void> {
  const guildId = member.guild.id;
  await prisma.welcomeMessage.deleteMany({ where: { guildId, createdAt: { lt: new Date(Date.now() - QUICK_LEAVE_MS) } } });
  await prisma.welcomeMessage.upsert({
    where: { guildId_userId: { guildId, userId: member.id } },
    create: { guildId, userId: member.id, channelId, messageId },
    update: { channelId, messageId, createdAt: new Date() },
  });
}

/** Retire la bienvenue d'un membre reparti dans les 24 h. */
async function deleteRecentWelcome(member: DepartedMember): Promise<void> {
  const key = { guildId_userId: { guildId: member.guild.id, userId: member.id } };
  const welcome = await prisma.welcomeMessage.findUnique({ where: key });
  if (!welcome) return;
  if (Date.now() - welcome.createdAt.getTime() < QUICK_LEAVE_MS) {
    const channel = member.guild.channels.cache.get(welcome.channelId);
    if (channel?.isTextBased()) await channel.messages.delete(welcome.messageId).catch(() => null);
  }
  await prisma.welcomeMessage.delete({ where: key }).catch(() => null);
}

/**
 * Gère le départ d'un membre (Leave)
 */
export async function handleGuildMemberRemove(member: DepartedMember, _client: Client) {
  try {
    const config = await getOrCreateWelcomeConfig(member.guild.id);
    if (config.welcomeDeleteOnLeave) await deleteRecentWelcome(member);
    if (!config.leaveEnabled || !config.leaveChannelId) return;

    const channel = member.guild.channels.cache.get(config.leaveChannelId);
    if (!channel?.isTextBased()) return;

    const text = replaceTokens(config.leaveMessage, member);
    await channel.send({ content: text }).catch(() => null);
  } catch (err) {
    logger.error('WelcomeGoodbyeService', `Erreur lors du départ du membre ${member.id}:`, err);
  }
}

/**
 * Gère le boost d'un membre (Boost)
 */
export async function handleGuildBoost(newMember: GuildMember, _client: Client) {
  try {
    const config = await getOrCreateWelcomeConfig(newMember.guild.id);
    if (!config.boostEnabled || !config.boostChannelId) return;

    const channel = newMember.guild.channels.cache.get(config.boostChannelId);
    if (!channel?.isTextBased()) return;

    const text = replaceTokens(config.boostMessage, newMember);
    const options: { content: string; files?: AttachmentBuilder[] } = { content: text };

    if (config.boostImageEnabled) {
      const buffer = await generateWelcomeCard(newMember, m.x6_welcome_card_thanks({}, { locale: await resolveGuildLocale(newMember.guild.id, newMember.guild.preferredLocale) }), config.boostImageUrl);
      const attachment = new AttachmentBuilder(buffer, { name: 'boost-card.png' });
      options.files = [attachment];
    }

    await channel.send(options).catch(() => null);
  } catch (err) {
    logger.error('WelcomeGoodbyeService', `Erreur lors du boost du membre ${newMember.id}:`, err);
  }
}

/**
 * Rôles des bots (Automod > anti-bot). Sont écartés les rôles d'intégration,
 * ceux au-dessus du rôle de Kotbo et ceux qui donnent Administrateur : un bot
 * ne doit jamais tenir ses droits d'un rôle posé automatiquement.
 * Retourne false si aucun rôle de bot n'est configuré.
 */
async function applyBotRoles(member: GuildMember): Promise<boolean> {
  const config = await prisma.autoModConfig.findUnique({ where: { guildId: member.guild.id }, select: { antiBotRoleIds: true } });
  const ids = config?.antiBotRoleIds ?? [];
  if (ids.length === 0) return false;
  const ceiling = member.guild.members.me?.roles.highest.position ?? 0;
  const roles = ids
    .map((id) => member.guild.roles.cache.get(id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r && r.id !== member.guild.id && !r.managed && r.position < ceiling && !r.permissions.has(PermissionFlagsBits.Administrator)));
  if (roles.length > 0) {
    await member.roles.add(roles, m.x6_welcome_reason_bot_roles({}, { locale: await resolveGuildLocale(member.guild.id, member.guild.preferredLocale) })).catch((err) =>
      logger.error('WelcomeGoodbyeService', `Rôles de bot non attribués à ${member.id} sur ${member.guild.id} :`, err)
    );
  }
  return true;
}

/**
 * Attribue le rôle automatique d'arrivée si configuré.
 *
 * Rien n'est avalé en silence : depuis la mise en place guidée, ce rôle est
 * souvent le seul qui ouvre le serveur, et un échec laisse l'arrivant devant
 * une liste de salons vide sans que personne ne l'apprenne.
 */
export async function applyJoinAutoRole(member: GuildMember) {
  try {
    // Un bot reçoit ses propres rôles, à la place du rôle automatique.
    if (member.user.bot && (await applyBotRoles(member))) return;

    const config = await getOrCreateWelcomeConfig(member.guild.id);
    if (!config.joinRoleId) return;

    // Le cache peut ne pas porter un rôle créé à l'instant : sans ce repli,
    // l'auto-rôle ne faisait rien et ne disait rien.
    const role = member.guild.roles.cache.get(config.joinRoleId)
      ?? await member.guild.roles.fetch(config.joinRoleId).catch(() => null);
    if (!role) {
      logger.warn('WelcomeGoodbyeService', `Auto-rôle introuvable sur ${member.guild.id} : ${config.joinRoleId}`);
      return;
    }
    // Le rôle « non vérifié » du captcha est retiré à la réussite : l'offrir à l'arrivée le retiendrait pour rien.
    const raid = await prisma.raidProtectionConfig.findUnique({ where: { guildId: member.guild.id }, select: { captchaUnverifiedRoleId: true } });
    if (raid?.captchaUnverifiedRoleId === role.id) {
      logger.warn('WelcomeGoodbyeService', `Auto-rôle ${role.id} ignoré sur ${member.guild.id} : c'est le rôle non vérifié du captcha`);
      return;
    }
    if (!isAutoGrantableRole(role)) {
      logger.warn('WelcomeGoodbyeService', `Auto-rôle ${role.id} ignoré sur ${member.guild.id} : il donne la permission Administrateur`);
      return;
    }

    // Discord refuserait à chaque arrivée : c'est un réglage du serveur, pas une panne du bot.
    if (!role.editable) {
      logger.warn('WelcomeGoodbyeService', `Auto-rôle @${role.name} hors de portée de Kotbo sur ${member.guild.id} : « Gérer les rôles » manquant, rôle placé au-dessus du sien ou géré par une intégration`);
      return;
    }

    if (!member.roles.cache.has(role.id)) {
      await member.roles.add(role, m.x6_welcome_reason_autorole({}, { locale: await resolveGuildLocale(member.guild.id, member.guild.preferredLocale) })).catch((err) => {
        logger.error(
          'WelcomeGoodbyeService',
          `Auto-rôle @${role.name} non attribuable à ${member.id} sur ${member.guild.id} (vérifier la hiérarchie et « Gérer les rôles ») :`,
          err,
        );
      });
    }
  } catch (err) {
    logger.error('WelcomeGoodbyeService', `Erreur auto-rôle join pour ${member.id}:`, err);
  }
}

const MAX_BACKGROUND_BYTES = 8 * 1024 * 1024;

async function loadBackgroundImage(rawUrl?: string | null): Promise<Image | null> {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  try {
    const safeUrl = await assertWebhookUrlReachable(trimmed);
    const response = await fetchExternal(safeUrl, { redirect: 'error' }, 5000);
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BACKGROUND_BYTES) return null;
    const kind = sniffImage(bytes);
    if (!kind || kind === 'avif') return null;
    return await loadImage(bytes);
  } catch (err) {
    logger.warn('WelcomeGoodbyeService', `Fond personnalisé ignoré (${trimmed}) :`, err);
    return null;
  }
}

/**
 * Génère une carte de bienvenue au format PNG avec Canvas
 */
export async function generateWelcomeCard(
  member: GuildMember,
  titleText?: string,
  backgroundUrl?: string | null,
  style: { background: Parameters<typeof cardPalette>[0]; color: string | null } = { background: 'KOTBO', color: null },
): Promise<Buffer> {
  ensureCanvasFonts();
  const locale = await resolveGuildLocale(member.guild.id, member.guild.preferredLocale);
  titleText ??= m.x6_welcome_card_welcome({}, { locale });
  const palette: CardPalette = cardPalette(style.background, style.color);

  const W = 800, H = 300;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // Arrière-plan : dégradé Kotbo, uni clair ou sombre, ou couleur choisie
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, palette.from);
  bg.addColorStop(1, palette.to);
  ctx.fillStyle = bg;
  roundRect(ctx, 0, 0, W, H, 16, bg);

  const bgImage = await loadBackgroundImage(backgroundUrl);
  if (bgImage) {
    ctx.save();
    roundRectPath(ctx, 0, 0, W, H, 16);
    ctx.clip();
    const scale = Math.max(W / bgImage.width, H / bgImage.height);
    const drawW = bgImage.width * scale;
    const drawH = bgImage.height * scale;
    ctx.globalAlpha = 0.5;
    ctx.drawImage(bgImage, (W - drawW) / 2, (H - drawH) / 2, drawW, drawH);
    ctx.restore();
  }

  // Bordure brillante discrète
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);

  // Halo lumineux radial
  const glow = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, 350);
  glow.addColorStop(0, palette.glow);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  // Avatar circulaire centré en haut
  const avatarUrl = member.user.displayAvatarURL({ extension: 'png', size: 128 });
  try {
    const avatarImg = await loadImage(avatarUrl);
    ctx.save();
    ctx.beginPath();
    ctx.arc(W / 2, 85, 55, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(avatarImg, W / 2 - 55, 30, 110, 110);
    ctx.restore();
  } catch (e) {
    ctx.fillStyle = '#5865f2';
    ctx.beginPath();
    ctx.arc(W / 2, 85, 55, 0, Math.PI * 2);
    ctx.fill();
  }

  // Double cercle de bordure de l'avatar
  ctx.strokeStyle = '#5865f2';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(W / 2, 85, 56, 0, Math.PI * 2);
  ctx.stroke();

  // Textes de bienvenue
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = palette.title;
  ctx.font = canvasFont(36, 'bold');
  ctx.fillText(titleText, W / 2, 195);

  ctx.fillStyle = palette.name;
  ctx.font = canvasFont(24, 'bold');
  ctx.fillText(member.user.username.toUpperCase(), W / 2, 230);

  ctx.fillStyle = palette.subtitle;
  ctx.font = canvasFont(14);
  ctx.fillText(m.x6_welcome_card_member_count({ count: humanCount(member.guild), guild: member.guild.name.toUpperCase() }, { locale }), W / 2, 265);
  ctx.textAlign = 'left';

  return encodeCanvas(canvas, 'png');
}

// Helper rectangle arrondi
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function roundRectPath(ctx: any, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function roundRect(ctx: any, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}
