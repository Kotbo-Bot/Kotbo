import {
  ActionRowBuilder,
  MenuActionItemBuilder,
  MenuActionItemStyle,
  OverflowMenuBuilder,
  OverflowMenuGroupBuilder,
  TextDisplayBuilder,
  type ButtonBuilder,
  type ButtonInteraction,
  type EmbedBuilder,
  type MenuActionItemInteraction,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import { v2 } from './embeds.js';
import type { BotLocale } from './i18n.js';
import { embedToV2 } from './patchV2.js';
import * as m from '../lib/paraglide/messages.js';

/** Clic sur un bouton ou sur une entrée du menu « ... » : mêmes identifiants, même traitement. */
export type ActionInteraction = ButtonInteraction | MenuActionItemInteraction;

export interface MenuEntry { id: string; label: string; description?: string; danger?: boolean }
/** Une action du staff dit toujours qui y a droit : le menu est visible de tous. */
export type StaffEntry = MenuEntry & { description: string };
export interface MenuGroup { label: string; entries: MenuEntry[] }

const ROW_SIZE = 5;

export const menuGroup = (label: string, entries: MenuEntry[]): MenuGroup => ({ label, entries });

/** Section staff, identique sur tous les messages. À placer en dernier. */
export const staffGroup = (locale: BotLocale, entries: StaffEntry[]): MenuGroup =>
  menuGroup(m.action_menu_staff({}, { locale }), entries);

function menuItem({ id, label, description, danger }: MenuEntry): MenuActionItemBuilder {
  const item = new MenuActionItemBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setStyle(danger ? MenuActionItemStyle.Danger : MenuActionItemStyle.Default);
  return description ? item.setDescription(description) : item;
}

/** Boutons principaux, suivis du menu « ... » ; les groupes vides sont ignorés. */
export function actionRows(buttons: ButtonBuilder[], groups: MenuGroup[]): ActionRowBuilder<MessageActionRowComponentBuilder>[] {
  const components: MessageActionRowComponentBuilder[] = [...buttons];
  const filled = groups.filter((group) => group.entries.length > 0);
  if (filled.length > 0) {
    components.push(new OverflowMenuBuilder().addGroups(...filled.map((group) =>
      new OverflowMenuGroupBuilder().setLabel(group.label).addComponents(...group.entries.map(menuItem)))));
  }
  const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
  for (let i = 0; i < components.length; i += ROW_SIZE) {
    rows.push(new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components.slice(i, i + ROW_SIZE)));
  }
  return rows;
}

/** Message dont les actions sont rangées dans le cadre de l'embed. */
export function actionMessage(embed: EmbedBuilder, rows: ActionRowBuilder<MessageActionRowComponentBuilder>[], content?: string) {
  const container = embedToV2(embed);
  if (rows.length > 0) container.addActionRowComponents(...rows);
  const message = v2(container);
  return {
    ...message,
    components: content ? [new TextDisplayBuilder().setContent(content), container] : [container],
    allowedMentions: { parse: [] },
  };
}
