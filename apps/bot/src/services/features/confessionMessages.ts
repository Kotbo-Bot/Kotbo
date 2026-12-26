import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  CollapsibleBuilder,
  CollapsibleItemBuilder,
  ContainerBuilder,
  MenuActionItemBuilder,
  MenuActionItemStyle,
  OverflowMenuBuilder,
  OverflowMenuGroupBuilder,
  TextDisplayBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { Confession } from '@prisma/client';
import { COLORS_RAW, v2 } from '../../utils/embeds.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

/** Une confession (`c`) ou une réponse (`r`), telle que portée par les boutons. */
export interface ConfessionTarget { kind: 'c' | 'r'; id: string }

export type JournalState = 'pending' | 'published' | 'refused' | 'reported';

export interface JournalEntry {
  target: ConfessionTarget;
  state: JournalState;
  title: string;
  content: string;
  url: string | null;
  authorId: string | null;
  sensitive: boolean;
  report?: { reporterId: string; reason: string };
}

export const NO_PING = { allowedMentions: { parse: [] } };

const customId = (action: string, target: ConfessionTarget) => `confess:${action}:${target.kind}:${target.id}`;

const button = (id: string, label: string, style: ButtonStyle = ButtonStyle.Secondary) =>
  new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);

const item = (id: string, label: string, style: MenuActionItemStyle = MenuActionItemStyle.Default) =>
  new MenuActionItemBuilder().setCustomId(id).setLabel(label).setStyle(style);

const group = (label: string, ...items: MenuActionItemBuilder[]) =>
  new OverflowMenuGroupBuilder().setLabel(label).addComponents(...items);

const row = (...components: MessageActionRowComponentBuilder[]) =>
  new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components);

const text = (content: string) => new TextDisplayBuilder().setContent(content);

const send = (container: ContainerBuilder) => ({ ...v2(container), ...NO_PING });

const newButton = (locale: BotLocale, style?: ButtonStyle) => button('confess:new', m.conf_btn_new({}, { locale }), style);

const removeItem = (target: ConfessionTarget, locale: BotLocale) =>
  item(customId('delete', target), m.conf_btn_delete({}, { locale }), MenuActionItemStyle.Danger);

const reportItem = (target: ConfessionTarget, locale: BotLocale) =>
  item(customId('report', target), m.conf_btn_report({}, { locale }));

export function confessionPanelMessage(locale: BotLocale) {
  return send(new ContainerBuilder()
    .setAccentColor(COLORS_RAW.primary)
    .addTextDisplayComponents(text(`### ${m.conf_form_title({}, { locale })}`), text(m.conf_panel_text({}, { locale })))
    .addActionRowComponents(row(newButton(locale, ButtonStyle.Primary))));
}

export function confessionMessage(confession: Confession, locale: BotLocale) {
  const target: ConfessionTarget = { kind: 'c', id: confession.id };
  const { repliesOpen, sensitive } = confession;

  const container = new ContainerBuilder()
    .setAccentColor(sensitive ? COLORS_RAW.warning : COLORS_RAW.primary)
    .addTextDisplayComponents(text(`### ${m.conf_title({ number: confession.number }, { locale })}`));
  if (sensitive) {
    container.addCollapsibleComponents(new CollapsibleBuilder().addItems(new CollapsibleItemBuilder()
      .setLabel(m.conf_sensitive({}, { locale }))
      .setDescription(m.conf_sensitive_open({}, { locale }))
      .addTextDisplayComponents(text(confession.content))));
  } else {
    container.addTextDisplayComponents(text(confession.content));
  }

  const expectation = repliesOpen ? m.conf_replies_welcome({}, { locale }) : m.conf_replies_none({}, { locale });
  const toggle = repliesOpen
    ? item(customId('close', target), m.conf_btn_close({}, { locale }))
    : item(customId('open', target), m.conf_btn_open({}, { locale }));
  const menu = new OverflowMenuBuilder().addGroups(
    group(m.conf_menu_author({}, { locale }), toggle, removeItem(target, locale)),
    group(m.conf_menu_members({}, { locale }), reportItem(target, locale)),
  );
  return send(container
    .addTextDisplayComponents(text(`-# ${expectation} · <t:${Math.floor(confession.createdAt.getTime() / 1000)}:R>`))
    .addActionRowComponents(row(
      ...(repliesOpen ? [button(customId('reply', target), m.conf_btn_reply({}, { locale }), ButtonStyle.Primary)] : []),
      newButton(locale),
      menu,
    )));
}

export function replyMessage(reply: { id: string; confessionId: string; content: string }, mask: string, locale: BotLocale) {
  const target: ConfessionTarget = { kind: 'r', id: reply.id };
  return send(new ContainerBuilder()
    .setAccentColor(COLORS_RAW.primary)
    .addTextDisplayComponents(text(`**${mask}**`), text(reply.content))
    .addActionRowComponents(row(
      button(customId('reply', { kind: 'c', id: reply.confessionId }), m.conf_btn_reply({}, { locale })),
      new OverflowMenuBuilder().addGroups(
        group(m.conf_menu_author_reply({}, { locale }), removeItem(target, locale)),
        group(
          m.conf_menu_members({}, { locale }),
          reportItem(target, locale),
          item(customId('manage', target), m.conf_btn_manage({}, { locale })).setDescription(m.conf_menu_staff({}, { locale })),
        ),
      ),
    )));
}

export function journalMessage(entry: JournalEntry, locale: BotLocale) {
  const { target, state, url } = entry;
  const look = {
    pending: { color: COLORS_RAW.warning, label: m.conf_state_pending },
    published: { color: COLORS_RAW.success, label: m.conf_state_published },
    refused: { color: COLORS_RAW.danger, label: m.conf_state_refused },
    reported: { color: COLORS_RAW.danger, label: m.conf_state_reported },
  }[state];
  const status = [look.label({}, { locale }), ...(entry.sensitive ? [m.conf_sensitive({}, { locale })] : [])].join(' · ');

  const reveal = item(customId('reveal', target), m.conf_btn_reveal({}, { locale })).setDescription(m.conf_reveal_logged({}, { locale }));
  const menu = new OverflowMenuBuilder().addGroups(group(m.conf_menu_admin({}, { locale }), reveal));
  const buttons = [
    ...(state === 'pending' ? [
      button(customId('approve', target), m.conf_btn_approve({}, { locale }), ButtonStyle.Success),
      button(customId('refuse', target), m.conf_btn_refuse({}, { locale }), ButtonStyle.Danger),
    ] : []),
    ...(state === 'published' || state === 'reported' ? [button(customId('delete', target), m.conf_btn_delete({}, { locale }), ButtonStyle.Danger)] : []),
    ...(url ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(m.conf_btn_view({}, { locale })).setURL(url)] : []),
  ];

  const container = new ContainerBuilder()
    .setAccentColor(look.color)
    .addTextDisplayComponents(text(`### ${entry.title}\n-# ${status}`), text(entry.content));
  if (entry.report) {
    const { reporterId, reason } = entry.report;
    container.addTextDisplayComponents(text(`**${m.conf_log_reporter({}, { locale })}** <@${reporterId}>\n> ${reason.replace(/\s+/g, ' ')}`));
  }
  if (entry.authorId) container.addTextDisplayComponents(text(`**${m.conf_log_author({}, { locale })}** <@${entry.authorId}>`));
  return send(container.addActionRowComponents(row(...buttons, menu)));
}
