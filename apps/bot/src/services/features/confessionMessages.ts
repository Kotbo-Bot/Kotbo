import {
  ButtonBuilder,
  ButtonStyle,
  CollapsibleBuilder,
  CollapsibleItemBuilder,
  ContainerBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import type { Confession } from '@prisma/client';
import { actionRows, authorGroup, memberGroup, staffGroup, type MenuEntry, type StaffEntry } from '../../utils/actionMenu.js';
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

const text = (content: string) => new TextDisplayBuilder().setContent(content);

const send = (container: ContainerBuilder) => ({ ...v2(container), ...NO_PING });

const newButton = (locale: BotLocale, style?: ButtonStyle) => button('confess:new', m.conf_btn_new({}, { locale }), style);

const removeEntry = (target: ConfessionTarget, locale: BotLocale): MenuEntry =>
  ({ id: customId('delete', target), label: m.conf_btn_delete({}, { locale }), danger: true });

/** `remove` fait comme `delete` : deux entrées d'un même message ne peuvent pas partager un identifiant. */
const staffRemoveEntry = (target: ConfessionTarget, locale: BotLocale): StaffEntry =>
  ({ id: customId('remove', target), label: m.conf_btn_delete({}, { locale }), description: m.action_access_moderator({}, { locale }), danger: true });

const revealEntry = (target: ConfessionTarget, locale: BotLocale): StaffEntry =>
  ({ id: customId('reveal', target), label: m.conf_btn_reveal({}, { locale }), description: m.action_access_admin_logged({}, { locale }) });

/** Groupes communs aux confessions et aux réponses. */
const sharedGroups = (target: ConfessionTarget, locale: BotLocale) => [
  memberGroup(locale, [{ id: customId('report', target), label: m.conf_btn_report({}, { locale }) }]),
  staffGroup(locale, [staffRemoveEntry(target, locale), revealEntry(target, locale)]),
];

export function confessionPanelMessage(locale: BotLocale) {
  return send(new ContainerBuilder()
    .setAccentColor(COLORS_RAW.primary)
    .addTextDisplayComponents(text(`### ${m.conf_form_title({}, { locale })}`), text(m.conf_panel_text({}, { locale })))
    .addActionRowComponents(...actionRows([newButton(locale, ButtonStyle.Primary)], [])));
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
  const toggle: MenuEntry = repliesOpen
    ? { id: customId('close', target), label: m.conf_btn_close({}, { locale }) }
    : { id: customId('open', target), label: m.conf_btn_open({}, { locale }) };
  return send(container
    .addTextDisplayComponents(text(`-# ${expectation} · <t:${Math.floor(confession.createdAt.getTime() / 1000)}:R>`))
    .addActionRowComponents(...actionRows([
      ...(repliesOpen ? [button(customId('reply', target), m.conf_btn_reply({}, { locale }), ButtonStyle.Primary)] : []),
      newButton(locale),
    ], [
      authorGroup(locale, [toggle, removeEntry(target, locale)]),
      ...sharedGroups(target, locale),
    ])));
}

export function replyMessage(reply: { id: string; confessionId: string; content: string }, mask: string, locale: BotLocale) {
  const target: ConfessionTarget = { kind: 'r', id: reply.id };
  return send(new ContainerBuilder()
    .setAccentColor(COLORS_RAW.primary)
    .addTextDisplayComponents(text(`**${mask}**`), text(reply.content))
    .addActionRowComponents(...actionRows(
      [button(customId('reply', { kind: 'c', id: reply.confessionId }), m.conf_btn_reply({}, { locale }))],
      [authorGroup(locale, [removeEntry(target, locale)]), ...sharedGroups(target, locale)],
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

  const buttons = [
    ...(state === 'pending' ? [
      button(customId('approve', target), m.conf_btn_approve({}, { locale }), ButtonStyle.Success),
      button(customId('refuse', target), m.conf_btn_refuse({}, { locale }), ButtonStyle.Danger),
    ] : []),
    ...(state === 'reported' ? [button(customId('delete', target), m.conf_btn_delete({}, { locale }), ButtonStyle.Danger)] : []),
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
  return send(container.addActionRowComponents(...actionRows(buttons, [staffGroup(locale, [
    ...(state === 'published' ? [staffRemoveEntry(target, locale)] : []),
    revealEntry(target, locale),
  ])])));
}
