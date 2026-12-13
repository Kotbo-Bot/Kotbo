import {
  EmbedBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
  SeparatorBuilder,
  SectionBuilder,
  ThumbnailBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  SeparatorSpacingSize,
  type ColorResolvable,
  type APIEmbedField,
} from 'discord.js';
import { E } from './emojis.js';
import type { BotLocale } from './i18n.js';
import * as m from '../lib/paraglide/messages.js';
import { accessory, container, ContainerChild, section, separator, thumbnail } from '@arcscord/components';

// ─────────────────────────────────────────────────────────────
// Color Palette
// ─────────────────────────────────────────────────────────────
export const COLORS = {
  primary: 0x5865f2 as ColorResolvable,
  success: 0x57f287 as ColorResolvable,
  danger: 0xed4245 as ColorResolvable,
  warning: 0xfee75c as ColorResolvable,
  info: 0x5865f2 as ColorResolvable,
  dark: 0x2b2d31 as ColorResolvable,
  pink: 0xeb459e as ColorResolvable,
};

export const COLORS_RAW = {
  primary: 0x5865f2,
  success: 0x57f287,
  danger: 0xed4245,
  warning: 0xfee75c,
  info: 0x5865f2,
  dark: 0x2b2d31,
  pink: 0xeb459e,
};

// ─────────────────────────────────────────────────────────────
// V2 Helper - wraps components in IsComponentsV2 flag
// ─────────────────────────────────────────────────────────────
export function v2(...containers: ContainerBuilder[]) {
  return {
    components: containers,
    // `as const` : sans lui le type infere est l'enum MessageFlags entier, que
    // les options d'envoi de discord.js refusent.
    flags: MessageFlags.IsComponentsV2 as const,
  };
}

// ─────────────────────────────────────────────────────────────
// V2 Text Shorthand
// ─────────────────────────────────────────────────────────────
export function text(content: string) {
  return new TextDisplayBuilder().setContent(content);
}

export function separatorOld(divider = true, spacing: SeparatorSpacingSize = SeparatorSpacingSize.Small) {
  return new SeparatorBuilder().setDivider(divider).setSpacing(spacing);
}

export function thumbnailOld(url: string, description?: string) {
  const tb = new ThumbnailBuilder({ media: { url } });
  if (description) tb.setDescription(description);
  return tb;
}

export function sectionOld(content: string, accessory?: ThumbnailBuilder | ButtonBuilder) {
  const s = new SectionBuilder().addTextDisplayComponents(text(content));
  if (accessory instanceof ThumbnailBuilder) s.setThumbnailAccessory(accessory);
  else if (accessory instanceof ButtonBuilder) s.setButtonAccessory(accessory);
  return s;
}

export function mediaGallery(...urls: string[]) {
  const mg = new MediaGalleryBuilder();
  mg.addItems(...urls.map(url => new MediaGalleryItemBuilder({ media: { url } })));
  return mg;
}

// ─────────────────────────────────────────────────────────────
// V2 Preset Containers
// ─────────────────────────────────────────────────────────────
export function successContainer(title: string, description?: string) {
  return new ContainerBuilder()
    .setAccentColor(COLORS_RAW.success)
    .addTextDisplayComponents(
      text(`${E.success} **${title}**${description ? `\n${description}` : ''}`)
    );
}

export function errorContainer(title: string, description?: string) {
  return new ContainerBuilder()
    .setAccentColor(COLORS_RAW.danger)
    .addTextDisplayComponents(
      text(`${E.error} **${title}**${description ? `\n${description}` : ''}`)
    );
}

export function warningContainer(title: string, description?: string) {
  return new ContainerBuilder()
    .setAccentColor(COLORS_RAW.warning)
    .addTextDisplayComponents(
      text(`${E.warning} **${title}**${description ? `\n${description}` : ''}`)
    );
}

export function infoContainer(title: string, description?: string) {
  return new ContainerBuilder()
    .setAccentColor(COLORS_RAW.info)
    .addTextDisplayComponents(
      text(`${E.info} **${title}**${description ? `\n${description}` : ''}`)
    );
}

// ─────────────────────────────────────────────────────────────
// V2 Rich Container Builder
// ─────────────────────────────────────────────────────────────
export interface V2Field {
  name: string;
  value: string;
}

export type KotboContainerOptions = {
  /**
   * Color of the container, accept number or a key of {@link COLORS_RAW}
   */
  color?: number | keyof typeof COLORS_RAW
  /**
   * Set a title of the container, add '### ' at begin of the string
   * if {@link KotboContainerOptions.titleOverwrite} is set, this value are ignored
   */
  title?: string;
  /**
   * Add a Thumbnail in the title, transfor title in section
   */
  titleThumbnail?: { url: string, description?: string }
  /**
   * Title overwrite, if set, title don't include '### '
   * have priority over {@link KotboContainerOptions.title}
   */
  titleOverwrite?: string;
  /**
   * All fields inside container
   */
  fields?: ContainerChild[],
  /**
   * Set a footer below the container, add '-# ${E.kotbo} Kotbo · ' at begin of the string
   * if {@link KotboContainerOptions.footerOverwrite} is set, this value are ignored
   */
  footerTitle?: string;
  /**
   * Add a separator before footer, default are true
   * @default true
   */
  footerSeparator?: boolean;
  /**
   * Footer overwrite, if set, footer don't include '-# ${E.kotbo} Kotbo · '
   * have priority over {@link KotboContainerOptions.footerTitle}
   */
  footerOverwrite?: string;
}

export function kotboContainer(options: KotboContainerOptions) {
  const fields: ContainerChild[] = [];

  const title = options.titleOverwrite ?? (options.title ? `### ${options.title}` : undefined);

  if (typeof title !== 'undefined') {
    if (options.titleThumbnail) {
      fields.push(
        section(
          title,
          accessory(
            thumbnail({media: options.titleThumbnail})
          )
        )
      )
    } else {
      fields.push(title)
    }
  }

  if (options.fields) {
    fields.push(...options.fields)
  }

  const footer = options.footerOverwrite ??
    (options.footerTitle ? `-# ${E.kotbo} Kotbo · ${options.footerTitle}` : undefined);
  if (footer) {

    if (typeof options.footerSeparator === 'undefined' || options.footerSeparator) {
      fields.push(separator({ divider: false, spacing: 'small' }))
    }
    fields.push(footer)

  }

  const accentColor = typeof options.color === 'string' ? COLORS_RAW[options.color] : options.color;

  const firstField = fields.shift()
  if (typeof firstField === 'undefined') {
    throw TypeError('Try to create a container with 0 fields');
  }

  // firstField are here for respect typescript (fields can have 0 length and container need 1 or more)
  return container({accentColor}, firstField, ...fields);
}

export function richContainer(options: {
  color?: number;
  title?: string;
  description?: string;
  thumbnailUrl?: string;
  fields?: V2Field[];
  footer?: string;
  imageUrl?: string;
  actionRow?: ActionRowBuilder<ButtonBuilder>;
}) {
  const c = new ContainerBuilder().setAccentColor(options.color ?? COLORS_RAW.primary);

  if (options.title && options.thumbnailUrl) {
    c.addSectionComponents(
      sectionOld(`### ${options.title}`, thumbnailOld(options.thumbnailUrl))
    );
  } else if (options.title) {
    c.addTextDisplayComponents(text(`### ${options.title}`));
  }

  if (options.description) {
    c.addTextDisplayComponents(text(options.description));
  }

  if (options.fields?.length) {
    c.addSeparatorComponents(separatorOld(true, SeparatorSpacingSize.Small));
    for (const field of options.fields) {
      c.addTextDisplayComponents(text(`**${field.name}**\n${field.value}`));
    }
  }

  if (options.imageUrl) {
    c.addMediaGalleryComponents(mediaGallery(options.imageUrl));
  }

  if (options.actionRow) {
    c.addActionRowComponents(options.actionRow);
  }

  if (options.footer) {
    c.addSeparatorComponents(separatorOld(false, SeparatorSpacingSize.Small));
    c.addTextDisplayComponents(text(`-# ${options.footer}`));
  }

  return c;
}

// ─────────────────────────────────────────────────────────────
// Legacy Embed Helpers (kept for backward compatibility)
// ─────────────────────────────────────────────────────────────
export interface EmbedOptions {
  /** Langue du pied de page ; français par défaut pour les appelants historiques. */
  locale?: BotLocale;
  user?: { username: string; displayAvatarURL?: () => string };
}

export function baseEmbed(color: ColorResolvable = COLORS.primary, options?: EmbedOptions) {
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTimestamp();

  if (options?.user) {
    embed.setFooter({
      text: m.x11_embeds_footer_requested_by({ username: options.user.username }, { locale: options.locale ?? 'fr' }),
      iconURL: options.user.displayAvatarURL ? options.user.displayAvatarURL() : undefined,
    });
  } else {
    embed.setFooter({ text: m.x11_embeds_footer_assistant({}, { locale: options?.locale ?? 'fr' }) });
  }

  return embed;
}

export function successEmbed(title: string, description?: string, options?: EmbedOptions) {
  return baseEmbed(COLORS.success, options).setTitle(`${E.success} ${title}`).setDescription(description ?? null);
}

export function errorEmbed(title: string, description?: string, options?: EmbedOptions) {
  return baseEmbed(COLORS.danger, options).setTitle(`${E.error} ${title}`).setDescription(description ?? null);
}

export function infoEmbed(title: string, description?: string, fields?: APIEmbedField[], options?: EmbedOptions) {
  const e = baseEmbed(COLORS.info, options).setTitle(`${E.info} ${title}`);
  if (description) e.setDescription(description);
  if (fields?.length) e.addFields(fields);
  return e;
}

// ─────────────────────────────────────────────────────────────
// Utilities
// ─────────────────────────────────────────────────────────────
/**
 * Emoji d'application Discord : `<:nom:id>` ou `<a:nom:id>`.
 *
 * Couper au milieu d'un de ces jetons affiche le fragment en texte brut - on a vu passer
 * un « <:ktb_rar_rar » dans l'inventaire. Toute troncature doit donc reculer jusqu'avant
 * le chevron ouvrant plutôt que de trancher dedans.
 */
const CUSTOM_EMOJI = /<a?:\w{2,32}:\d{17,20}>/g;

/**
 * Position de coupe la plus proche de `index` qui ne tombe pas dans un emoji d'application.
 *
 * Recule au début du jeton traversé, le cas échéant. Les emojis Unicode, eux, sont des
 * paires de substitution que `slice` peut aussi casser : la borne est ramenée avant la
 * demi-paire haute quand elle tombe entre les deux.
 */
function safeCutIndex(str: string, index: number): number {
  if (index <= 0) return 0;
  if (index >= str.length) return str.length;

  CUSTOM_EMOJI.lastIndex = 0;
  for (let match = CUSTOM_EMOJI.exec(str); match; match = CUSTOM_EMOJI.exec(str)) {
    const start = match.index;
    const end = start + match[0].length;
    if (index > start && index < end) return start;
    if (start >= index) break;
  }

  const code = str.charCodeAt(index - 1);
  // Demi-paire haute en dernière position : son complément est de l'autre côté de la coupe.
  return code >= 0xd800 && code <= 0xdbff ? index - 1 : index;
}

export function truncate(str: string, max: number) {
  if (str.length <= max) return str;
  return str.slice(0, safeCutIndex(str, Math.max(0, max - 3))) + '...';
}

/** Longueur maximale de la valeur d'un champ d'embed. Au-delà, Discord refuse le message. */
export const EMBED_FIELD_VALUE_MAX = 1024;

/**
 * Joint des entrées dans un champ d'embed sans jamais dépasser la limite.
 *
 * Couper au caractère près ne convient pas ici : une mention tronquée s'affiche en texte
 * brut, et surtout Discord rejette le message entier - pas seulement le champ - dès qu'une
 * valeur dépasse. On garde donc des entrées complètes et on annonce le reste, la ligne de
 * report étant fournie par l'appelant, qui seul connaît sa langue.
 */
export function joinFieldEntries(
  entries: string[],
  options: { more: (count: number) => string; separator?: string; max?: number },
): string {
  const separator = options.separator ?? '\n';
  const max = options.max ?? EMBED_FIELD_VALUE_MAX;

  const all = entries.join(separator);
  if (all.length <= max) return all;

  const kept: string[] = [];
  let length = 0;
  for (const entry of entries) {
    const addition = (kept.length === 0 ? 0 : separator.length) + entry.length;
    const report = separator + options.more(entries.length - kept.length - 1);
    if (length + addition + report.length > max) break;
    kept.push(entry);
    length += addition;
  }

  // Une seule entrée déjà trop longue pour le champ : il ne reste qu'à la couper.
  if (kept.length === 0) return truncate(entries[0] ?? '', max);

  return kept.join(separator) + separator + options.more(entries.length - kept.length);
}

export function getCategoryTheme(category: string, locale: BotLocale = 'fr') {
  const c = category?.toLowerCase() || '';
  if (c.includes('youtube')) return { label: 'YouTube', color: 0xff0000 as ColorResolvable };
  if (c.includes('twitch')) return { label: 'Twitch', color: 0x9146ff as ColorResolvable };
  return { label: m.x11_embeds_category_news({}, { locale }), color: COLORS.primary };
}

// Re-export emoji helpers for backward compatibility
export { categoryEmoji, feedStatusEmoji } from './emojis.js';

// ─────────────────────────────────────────────────────────────
// Platform Embeds (YouTube / Twitch / News)
// ─────────────────────────────────────────────────────────────
/** Logo servi par YouTube lui-meme : pas d'asset a heberger de notre cote. */
const YOUTUBE_ICON_URL = 'https://www.youtube.com/img/desktop/yt_1200.png';

/** Longueur de description reprise du flux, au-dela on coupe comme Pingcord. */
const YOUTUBE_DESCRIPTION_MAX = 350;

const YOUTUBE_HEADLINE = {
  live: (channel: string, locale: BotLocale) => m.x11_embeds_youtube_headline_live({ channel }, { locale }),
  video: (channel: string, locale: BotLocale) => m.x11_embeds_youtube_headline_video({ channel }, { locale }),
  short: (channel: string, locale: BotLocale) => m.x11_embeds_youtube_headline_short({ channel }, { locale }),
} as const;

/** Libelle du bouton de lien, aligne sur le type d'annonce. */
const YOUTUBE_BUTTON_LABEL = {
  live: (locale: BotLocale) => m.x11_embeds_youtube_button_live({}, { locale }),
  video: (locale: BotLocale) => m.x11_embeds_youtube_button_video({}, { locale }),
  short: (locale: BotLocale) => m.x11_embeds_youtube_button_short({}, { locale }),
} as const;

/**
 * Lien canonique d'une video.
 *
 * /watch fonctionne aussi pour un Short, mais YouTube y sert alors le lecteur
 * classique : on perd le format vertical et l'enchainement propres aux Shorts.
 * On adresse donc /shorts/:id quand on sait que c'en est un.
 */
export function youtubeVideoUrl(videoId: string, kind?: 'live' | 'video' | 'short') {
  return kind === 'short'
    ? `https://www.youtube.com/shorts/${videoId}`
    : `https://www.youtube.com/watch?v=${videoId}`;
}

/**
 * Bouton de lien accompagnant la notification : le titre de l'embed reste
 * cliquable, mais un bouton explicite evite de deviner que le titre est un lien.
 */
export function buildYouTubeComponents(params: { videoId: string; kind?: 'live' | 'video' | 'short'; locale?: BotLocale }) {
  const button = new ButtonBuilder()
    .setLabel(YOUTUBE_BUTTON_LABEL[params.kind ?? 'video'](params.locale ?? 'fr'))
    .setURL(youtubeVideoUrl(params.videoId, params.kind))
    .setStyle(ButtonStyle.Link)
    .setEmoji(E.youtube);

  return [new ActionRowBuilder<ButtonBuilder>().addComponents(button)];
}

/**
 * Notification de publication YouTube, calquee sur la mise en page Pingcord :
 * avatar de la chaine en auteur et en vignette, miniature de la video en grand,
 * extrait de description, pied « YouTube » horodate a la publication.
 */
export function buildYouTubeEmbed(params: {
  title: string;
  videoId: string;
  channelName: string;
  publishedAt: Date;
  kind?: 'live' | 'video' | 'short';
  description?: string | null;
  channelUrl?: string | null;
  channelAvatarUrl?: string | null;
  thumbnailUrl?: string | null;
  locale?: BotLocale;
}) {
  const locale = params.locale ?? 'fr';
  const embed = new EmbedBuilder()
    .setColor(0xff0000)
    .setTitle(truncate(params.title, 256))
    .setURL(youtubeVideoUrl(params.videoId, params.kind))
    .setAuthor({
      name: truncate(params.channelName, 256),
      url: params.channelUrl ?? undefined,
      iconURL: params.channelAvatarUrl ?? undefined,
    })
    .setFooter({ text: 'YouTube', iconURL: YOUTUBE_ICON_URL })
    .setTimestamp(params.publishedAt);

  const headline = YOUTUBE_HEADLINE[params.kind ?? 'video'](params.channelName, locale);
  const description = params.description?.trim();
  embed.setDescription(
    description
      ? m.x11_embeds_youtube_with_description({ headline, description: truncate(description, YOUTUBE_DESCRIPTION_MAX) }, { locale })
      : headline,
  );

  if (params.channelAvatarUrl) embed.setThumbnail(params.channelAvatarUrl);
  if (params.thumbnailUrl) embed.setImage(params.thumbnailUrl);

  return embed;
}

export function buildTwitchEmbed(params: {
  title: string;
  streamerName: string;
  gameName?: string;
  viewerCount?: number;
  thumbnailUrl?: string;
  locale?: BotLocale;
}) {
  const locale = params.locale ?? 'fr';
  const embed = baseEmbed(0x9146ff, { locale })
    .setTitle(truncate(params.title, 256))
    .setURL(`https://twitch.tv/${params.streamerName}`)
    .setAuthor({ name: params.streamerName })
    .setDescription(`${E.dnd} ${m.x11_embeds_twitch_live({ streamer: params.streamerName }, { locale })}`);

  if (params.gameName) {
    embed.addFields({ name: m.x11_embeds_twitch_game({}, { locale }), value: params.gameName, inline: true });
  }
  if (params.viewerCount !== undefined) {
    embed.addFields({ name: m.x11_embeds_twitch_viewers({}, { locale }), value: params.viewerCount.toLocaleString(), inline: true });
  }
  if (params.thumbnailUrl) {
    const formattedUrl = params.thumbnailUrl
      .replace('{width}', '1280')
      .replace('{height}', '720');
    embed.setImage(formattedUrl);
  }

  return embed;
}

/** Annonce d'un live une fois termine : meme message, sans jeu ni spectateurs ni apercu perime. */
export function buildTwitchEndedEmbed(params: { title: string; streamerName: string; duration: string | null; locale?: BotLocale }) {
  const locale = params.locale ?? 'fr';
  const embed = baseEmbed(0x9146ff, { locale })
    .setTitle(truncate(params.title, 256))
    .setURL(`https://twitch.tv/${params.streamerName}`)
    .setAuthor({ name: params.streamerName })
    .setDescription(m.x11_embeds_twitch_ended({}, { locale }));
  if (params.duration) embed.addFields({ name: m.x11_embeds_twitch_duration({}, { locale }), value: params.duration, inline: true });
  return embed;
}

export function buildNewsEmbed(params: {
  title: string;
  url: string;
  description: string;
  feedName: string;
  category: string;
  publishedAt: Date;
  isValidation?: boolean;
  itemId?: string;
  locale?: BotLocale;
}) {
  const locale = params.locale ?? 'fr';
  const theme = getCategoryTheme(params.category, locale);
  const embed = baseEmbed(theme.color, { locale })
    .setTitle(truncate(params.title, 256))
    .setURL(params.url)
    .setDescription(truncate(params.description, 2048))
    .setAuthor({ name: params.feedName })
    .setTimestamp(params.publishedAt);

  embed.addFields(
    { name: m.x11_embeds_news_category({}, { locale }), value: params.category, inline: true },
    { name: 'Source', value: params.feedName, inline: true },
  );

  if (params.itemId) {
    embed.setFooter({ text: m.x11_embeds_news_footer_id({ id: params.itemId }, { locale }) });
  }

  return embed;
}
