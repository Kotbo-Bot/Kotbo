import {
  ActionRowBuilder,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MenuActionItemBuilder,
  MenuActionItemStyle,
  OverflowMenuBuilder,
  OverflowMenuGroupBuilder,
  TextDisplayBuilder,
  type ButtonBuilder,
  type ButtonInteraction,
  type MenuActionItemInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { v2 } from './embeds.js';
import type { BotLocale } from './i18n.js';
import * as m from '../lib/paraglide/messages.js';

/** Clic sur un bouton ou sur une entrée du menu « ... » : mêmes identifiants, même traitement. */
export type ActionInteraction = ButtonInteraction | MenuActionItemInteraction;

export type MenuEntry = { label: string; description?: string } & ({ id: string; danger?: boolean } | { url: string });
/** Une action du staff dit toujours qui y a droit : le menu est visible de tous. */
export type StaffEntry = MenuEntry & { description: string };
export interface MenuGroup { label: string; entries: MenuEntry[] }

/** Deux boutons au plus restent visibles, les plus utiles ; toute autre action va dans le menu. */
const MAX_BUTTONS = 2;

/** Les trois sections du menu, aux mêmes titres sur tous les messages et dans cet ordre. */
export const authorGroup = (locale: BotLocale, entries: MenuEntry[]): MenuGroup => ({ label: m.action_menu_author({}, { locale }), entries });
export const memberGroup = (locale: BotLocale, entries: MenuEntry[]): MenuGroup => ({ label: m.action_menu_member({}, { locale }), entries });
export const staffGroup = (locale: BotLocale, entries: StaffEntry[]): MenuGroup => ({ label: m.action_menu_staff({}, { locale }), entries });

function menuItem(entry: MenuEntry): MenuActionItemBuilder {
  const item = new MenuActionItemBuilder().setLabel(entry.label);
  if ('url' in entry) item.setStyle(MenuActionItemStyle.Link).setURL(entry.url);
  else item.setStyle(entry.danger ? MenuActionItemStyle.Danger : MenuActionItemStyle.Default).setCustomId(entry.id);
  return entry.description ? item.setDescription(entry.description) : item;
}

/** Le menu « ... » seul, pour une rangée composée à part. */
export const overflowMenu = (groups: readonly MenuGroup[]): OverflowMenuBuilder =>
  new OverflowMenuBuilder().addGroups(...groups.map((group) =>
    new OverflowMenuGroupBuilder().setLabel(group.label).addComponents(...group.entries.map(menuItem))));

/** Boutons principaux, suivis du menu « ... » ; les groupes vides sont ignorés. */
export function actionRows(buttons: ButtonBuilder[], groups: MenuGroup[]): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  if (buttons.length > MAX_BUTTONS) throw new RangeError(`${buttons.length} boutons visibles, ${MAX_BUTTONS} au plus`);
  const components: MessageActionRowComponentBuilder[] = [...buttons];
  const filled = groups.filter((group) => group.entries.length > 0);
  if (filled.length > 0) components.push(overflowMenu(filled));
  return components.length > 0 ? [new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components)] : [];
}

export interface ActionCard {
  color: number;
  title: string;
  /** Paragraphes ; les vides sont ignorés. */
  body: string[];
  imageUrl?: string;
  /** Ligne discrète sous le contenu, séparée par des points médians ; absente si vide. */
  meta: string[];
  rows: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  /** Texte au-dessus du cadre. */
  content?: string;
}

/** Présentation commune : titre, contenu, ligne discrète, puis les actions dans le cadre. */
export function actionCard({ color, title, body, imageUrl, meta, rows, content }: ActionCard) {
  const text = (value: string) => new TextDisplayBuilder().setContent(value);
  const container = new ContainerBuilder()
    .setAccentColor(color)
    .addTextDisplayComponents(...[`### ${title}`, ...body.filter(Boolean)].map(text));
  if (imageUrl) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder({ media: { url: imageUrl } })));
  }
  if (meta.length > 0) container.addTextDisplayComponents(text(`-# ${meta.join(' · ')}`));
  if (rows.length > 0) container.addActionRowComponents(...rows);
  return {
    ...v2(container),
    components: content ? [text(content), container] : [container],
    allowedMentions: { parse: [] },
  };
}
