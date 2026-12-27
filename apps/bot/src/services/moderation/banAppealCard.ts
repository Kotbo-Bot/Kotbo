/** Carte d'un appel de sanction dans le salon staff : son contenu et ses actions. */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { AppealItemOutcome, SanctionType } from '@prisma/client';
import { actionCard, actionRows, staffGroup, type ActionCard } from '../../utils/actionMenu.js';
import { truncate } from '../../utils/embeds.js';
import type { BotLocale } from '../../utils/i18n.js';
import * as m from '../../lib/paraglide/messages.js';

const SANCTION_TYPE_LABELS: Record<SanctionType, (locale: BotLocale) => string> = {
  WARN: (locale) => m.y6_appeal_type_warn({}, { locale }),
  KICK: (locale) => m.y6_appeal_type_kick({}, { locale }),
  TIMEOUT: (locale) => m.y6_appeal_type_timeout({}, { locale }),
  TEMP_BAN: (locale) => m.y6_appeal_type_temp_ban({}, { locale }),
  BAN: (locale) => m.y6_appeal_type_ban({}, { locale }),
  SOFTBAN: () => 'Softban',
  JAIL: (locale) => m.y6_appeal_type_jail({}, { locale }),
};

export function sanctionTypeLabel(type: SanctionType, locale: BotLocale = 'fr'): string {
  return SANCTION_TYPE_LABELS[type]?.(locale) ?? type;
}

export const OUTCOME_META: Record<AppealItemOutcome, { label: (locale: BotLocale) => string; emoji: string }> = {
  PENDING: { label: (locale) => m.y6_appeal_outcome_pending({}, { locale }), emoji: '⏳' },
  UPHELD: { label: (locale) => m.y6_appeal_outcome_upheld({}, { locale }), emoji: '⚖️' },
  ARCHIVED: { label: (locale) => m.y6_appeal_outcome_archived({}, { locale }), emoji: '📦' },
  DELETED: { label: (locale) => m.y6_appeal_outcome_deleted({}, { locale }), emoji: '🗑️' },
  LOCKED: { label: (locale) => m.y6_appeal_outcome_locked({}, { locale }), emoji: '🔒' },
};

const STATUS_META: Record<string, { label: (locale: BotLocale) => string; color: number; emoji: string }> = {
  PENDING: { label: (locale) => m.y6_appeal_status_pending({}, { locale }), color: 0xf59e0b, emoji: '⏳' },
  NEEDS_INFO: { label: (locale) => m.y6_appeal_status_needs_info({}, { locale }), color: 0x3b82f6, emoji: '💬' },
  ACCEPTED: { label: (locale) => m.y6_appeal_status_accepted({}, { locale }), color: 0x22c55e, emoji: '✅' },
  DENIED: { label: (locale) => m.y6_appeal_status_denied({}, { locale }), color: 0xef4444, emoji: '❌' },
  DENIED_PERMANENT: { label: (locale) => m.y6_appeal_status_denied_permanent({}, { locale }), color: 0x7f1d1d, emoji: '⛔' },
};

/** Ligne « sanction contestee » telle qu'affichee dans la carte staff. */
export type AppealItemRecord = {
  id: string;
  sanctionId: string | null;
  sanctionType: SanctionType;
  sanctionReason: string;
  sanctionCreatedAt: Date;
  moderatorTag: string | null;
  moderatorUserId: string | null;
  memberStatement: string | null;
  outcome: AppealItemOutcome;
  outcomeNote: string | null;
};

export type AppealRecord = {
  id: string;
  guildId: string;
  userId: string;
  userTag: string | null;
  data: unknown;
  status: string;
  banReason: string | null;
  infoRequest: string | null;
  infoResponse: string | null;
  decidedByTag: string | null;
  decisionReason: string | null;
  staffChannelId: string | null;
  staffMessageId: string | null;
  createdAt: Date;
  sanctions?: AppealItemRecord[];
};

/**
 * Discord refuse un message en Components V2 au-dela de 4000 caracteres. La marge
 * couvre le titre, la ligne discrete, les menus et les boutons.
 */
const CARD_BODY_MAX = 3300;
/** Place minimale laissee a une reponse du formulaire, meme quand elles sont nombreuses. */
const ANSWER_MIN = 150;

/** Reponses du formulaire, a parts egales dans la place restante ; le texte complet est sur le dashboard. */
function answersText(data: unknown, max: number, locale: BotLocale): string {
  const answers = Object.entries((data ?? {}) as Record<string, unknown>)
    .map(([key, value]) => ({
      name: key.replace(/^appeal_/, '').replace(/_/g, ' ').slice(0, 100) || m.y6_appeal_embed_answer({}, { locale }),
      value: (Array.isArray(value) ? value.join(', ') : String(value ?? '')).trim(),
    }))
    .filter((answer) => answer.value);
  const share = Math.max(ANSWER_MIN, Math.floor(max / Math.max(1, answers.length)) - 2);
  return truncate(answers.map((answer) => truncate(`**${answer.name}**\n${answer.value}`, share)).join('\n\n'), max);
}

function appealItemLine(item: AppealItemRecord, index: number, locale: BotLocale): string {
  const outcome = OUTCOME_META[item.outcome] ?? OUTCOME_META.PENDING;
  const date = `<t:${Math.floor(item.sanctionCreatedAt.getTime() / 1000)}:d>`;
  const statement = item.memberStatement ? `\n   ↳ _${item.memberStatement.slice(0, 200)}_` : '';
  const gone = item.sanctionId ? '' : ` ${m.y6_appeal_embed_gone({}, { locale })}`;
  return `**${index + 1}.** ${sanctionTypeLabel(item.sanctionType, locale)} · ${date} · ${outcome.emoji} ${outcome.label(locale)}${gone}\n   ${item.sanctionReason.slice(0, 180)}${statement}`;
}

/** Carte d'un appel dans le salon staff : le contexte, les reponses du membre, puis de quoi trancher. */
export function appealCard(appeal: AppealRecord, items: AppealItemRecord[], locale: BotLocale, dashboardUrl: string) {
  const meta = STATUS_META[appeal.status] ?? STATUS_META.PENDING;
  const kind = items.length === 0 ? m.y6_appeal_embed_ban({}, { locale }) : m.y6_appeal_embed_sanction({}, { locale });
  const block = (name: string, value: string, max: number) => `**${name}**\n${truncate(value, max)}`;

  const summary = [
    m.y6_appeal_mod_member({ member: `<@${appeal.userId}> (\`${appeal.userId}\`)` }, { locale }),
    m.y6_appeal_embed_ban_reason({ reason: truncate(appeal.banReason || m.y6_appeal_embed_no_reason({}, { locale }), 500) }, { locale }),
    m.y6_appeal_embed_status({ status: meta.label(locale) }, { locale }),
  ].join('\n');
  const followUp = [
    items.length > 0
      ? block(m.y6_appeal_embed_contested({ count: items.length }, { locale }), items.map((item, index) => appealItemLine(item, index, locale)).join('\n'), 800)
      : '',
    appeal.infoRequest ? block(m.y6_appeal_embed_info_requested({}, { locale }), appeal.infoRequest, 300) : '',
    appeal.infoResponse ? block(m.y6_appeal_embed_info_response({}, { locale }), appeal.infoResponse, 600) : '',
    appeal.decisionReason ? `${block(m.y6_appeal_embed_decision({}, { locale }), appeal.decisionReason, 300)}\n- ${appeal.decidedByTag || 'staff'}` : '',
  ].filter(Boolean);
  const answersMax = CARD_BODY_MAX - [summary, ...followUp].reduce((total, text) => total + text.length, 0);

  return actionCard({
    color: meta.color,
    title: `${meta.emoji} ${kind} - ${appeal.userTag || appeal.userId}`,
    body: [summary, answersText(appeal.data, answersMax, locale), ...followUp],
    meta: [m.y6_appeal_embed_footer({ id: appeal.id }, { locale }), `<t:${Math.floor(appeal.createdAt.getTime() / 1000)}:R>`],
    rows: appealRows(appeal, items, locale, dashboardUrl),
  });
}

// Au-dela, le staff tranche depuis le dashboard, ou tout tient.
const MAX_ITEM_SELECTS = 4;

function buildItemSelect(
  appealId: string,
  item: AppealItemRecord,
  index: number,
  locale: BotLocale
): ActionRowBuilder<MessageActionRowComponentBuilder> {
  const options = (
    [
      ['UPHELD', m.y6_appeal_select_uphold({}, { locale })],
      ['ARCHIVED', m.y6_appeal_select_archive({}, { locale })],
      ['DELETED', m.y6_appeal_select_delete({}, { locale })],
      ['LOCKED', m.y6_appeal_select_lock({}, { locale })],
    ] as const
  ).map(([value, label]) =>
    new StringSelectMenuOptionBuilder()
      .setValue(value)
      .setLabel(label)
      .setEmoji(OUTCOME_META[value as AppealItemOutcome].emoji)
      .setDefault(item.outcome === value)
  );

  const current = OUTCOME_META[item.outcome] ?? OUTCOME_META.PENDING;
  const menu = new StringSelectMenuBuilder()
    .setCustomId(`appeal_item:${appealId}:${item.id}`)
    .setPlaceholder(
      `${index + 1}. ${sanctionTypeLabel(item.sanctionType, locale)} - ${current.label(locale)}`.slice(0, 100)
    )
    .setMinValues(1)
    .setMaxValues(1)
    .addOptions(options)
    .setDisabled(!item.sanctionId);

  return new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(menu);
}

const DECIDED_STATUSES = new Set(['ACCEPTED', 'DENIED', 'DENIED_PERMANENT']);

/** Verdict par sanction, puis accepter ou refuser ; le reste est dans le menu. Un appel tranche ne garde que le lien. */
function appealRows(appeal: AppealRecord, items: AppealItemRecord[], locale: BotLocale, dashboardUrl: string): ActionCard['rows'] {
  if (DECIDED_STATUSES.has(appeal.status)) {
    return actionRows([new ButtonBuilder().setLabel('Dashboard').setStyle(ButtonStyle.Link).setURL(dashboardUrl)], []);
  }

  const id = (action: string) => `appeal:${action}:${appeal.id}`;
  const canBan = m.action_access_ban({}, { locale });
  return [
    ...items.slice(0, MAX_ITEM_SELECTS).map((item, index) => buildItemSelect(appeal.id, item, index, locale)),
    ...actionRows([
      new ButtonBuilder().setCustomId(id('accept')).setLabel(m.y6_appeal_button_accept({}, { locale })).setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(id('deny')).setLabel(m.y6_appeal_button_deny({}, { locale })).setStyle(ButtonStyle.Danger),
    ], [staffGroup(locale, [
      { id: id('info'), label: m.y6_appeal_button_info({}, { locale }), description: canBan },
      { id: id('permdeny'), label: m.y6_appeal_button_permdeny({}, { locale }), description: canBan, danger: true },
      { url: dashboardUrl, label: 'Dashboard', description: m.action_access_dashboard({}, { locale }) },
    ])]),
  ];
}
