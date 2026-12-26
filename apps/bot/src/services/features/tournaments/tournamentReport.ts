/**
 * Actions du staff depuis Discord : saisie d'un résultat, pour qui peut gérer le serveur ou
 * a l'un des rôles choisis pour le tournoi, et ouverture des pronostics d'un match (module
 * Paris), pour qui peut gérer le serveur.
 *
 * L'action « Saisir un résultat » du menu ouvre, pour le seul staff qui clique, la
 * liste des matchs à jouer. Un duel se règle d'un bouton par score possible ; une manche
 * à points se classe pas à pas (« qui finit 1er ? », puis 2e…), l'ordre déjà choisi
 * voyageant dans l'identifiant du menu. L'écriture passe par `setTournamentResult`, comme
 * depuis le dashboard. Les pronostics reprennent le même menu des matchs, puis ouvrent un
 * pari libre par `openTournamentBet`.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
  type StringSelectMenuInteraction,
} from 'discord.js';
import {
  canReportTournament,
  decodeTournamentMatchRef,
  decodeTournamentOrder,
  duelScoreChoices,
  encodeTournamentMatchRef,
  encodeTournamentOrder,
  findTournamentMatch,
  heatPlacesForMatch,
  tournamentAgenda,
  type TournamentMatch,
  type TournamentMatchRef,
} from '@kotbo/shared';
import type { ActionInteraction } from '../../../utils/actionMenu.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { memberRoleIds } from '../../../utils/memberRoleIds.js';
import { isModuleEnabled } from '../../core/moduleGate.js';
import * as m from '../../../lib/paraglide/messages.js';
import { BETS_ACTION, REPORT_ACTION, TOURNEY_PREFIX } from './tournamentMessage.js';
import { openTournamentBet, tournamentBetRefs, type TournamentBetRefusal } from './tournamentBets.js';
import { TOURNAMENTS_MODULE, loadTournament, setTournamentResult, type ResultRefusal } from './tournamentsService.js';

const PICK_ACTION = 'pick';
const SCORE_ACTION = 'score';
const PLACE_ACTION = 'place';
const BET_PICK_ACTION = 'betpick';
const REPORT_ACTIONS = new Set([REPORT_ACTION, PICK_ACTION, SCORE_ACTION, PLACE_ACTION, BETS_ACTION, BET_PICK_ACTION]);
/** Boutons qui ouvrent une réponse privée ; les autres remplacent celle déjà ouverte. */
const FIRST_ACTIONS = new Set([REPORT_ACTION, BETS_ACTION]);
const BET_ACTIONS = new Set([BETS_ACTION, BET_PICK_ACTION]);

/** Limites de Discord : 25 options par menu, 100 caractères par identifiant, 80 par libellé. */
const MAX_OPTIONS = 25;
const CUSTOM_ID_MAX = 100;
const LABEL_MAX = 80;

const customId = (...parts: (string | number)[]) => `${TOURNEY_PREFIX}${parts.join(':')}`;
const clip = (text: string, max = LABEL_MAX) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Vrai pour les boutons et menus de la saisie, que l'aiguillage envoie ici plutôt qu'à l'inscription. */
export function isTourneyReportId(id: string): boolean {
  return id.startsWith(TOURNEY_PREFIX) && REPORT_ACTIONS.has(id.slice(TOURNEY_PREFIX.length).split(':')[0]);
}

type ReportInteraction = ActionInteraction | StringSelectMenuInteraction;
type View = { content: string; components: ActionRowBuilder<ButtonBuilder | StringSelectMenuBuilder>[] };

const textView = (content: string): View => ({ content, components: [] });

/**
 * Accusé de réception immédiat : l'enregistrement d'un résultat (et le règlement de ses
 * pronostics) peut dépasser les trois secondes que Discord accorde. Le premier clic ouvre
 * une réponse privée ; les suivants remplacent celle déjà ouverte.
 */
async function acknowledge(interaction: ReportInteraction, first: boolean): Promise<void> {
  if (first) await interaction.deferReply({ flags: [MessageFlags.Ephemeral] }).catch(() => null);
  else await interaction.deferUpdate().catch(() => null);
}

async function show(interaction: ReportInteraction, view: View): Promise<void> {
  await interaction.editReply({ ...view, allowedMentions: { parse: [] } }).catch(() => null);
}

const slotName = (match: TournamentMatch, index: number) => match.slots[index]?.name ?? '?';

function pickView(tournamentId: string, matches: TournamentMatch[], locale: BotLocale, action = PICK_ACTION): View {
  if (!matches.length) return textView(m.tourney_report_none({}, { locale }));
  const menu = new StringSelectMenuBuilder()
    .setCustomId(customId(action, tournamentId))
    .setPlaceholder(m.tourney_report_pick_placeholder({}, { locale }))
    .addOptions(
      matches.slice(0, MAX_OPTIONS).map((match) => ({
        label: clip(m.tourney_embed_match({ number: match.number, players: match.slots.map((_, i) => slotName(match, i)).join(match.kind === 'duel' ? ' / ' : ', ') }, { locale })),
        value: encodeTournamentMatchRef(match),
      })),
    );
  const rest = matches.length - MAX_OPTIONS;
  const content = rest > 0 ? `${m.tourney_report_pick({}, { locale })}\n${m.tourney_report_more({ count: rest }, { locale })}` : m.tourney_report_pick({}, { locale });
  return { content, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] };
}

/** Un bouton par score possible, ceux du premier joueur puis ceux du second, cinq par ligne. */
function duelView(tournamentId: string, match: TournamentMatch, locale: BotLocale): View {
  const ref = encodeTournamentMatchRef(match);
  const buttons = duelScoreChoices(match.bestOf).map(([a, b]) =>
    new ButtonBuilder()
      .setCustomId(customId(SCORE_ACTION, tournamentId, ref, `${a}-${b}`))
      .setLabel(clip(`${slotName(match, a > b ? 0 : 1)} ${a}-${b}`))
      .setStyle(a > b ? ButtonStyle.Primary : ButtonStyle.Secondary),
  );
  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + 5)));
  return { content: m.tourney_report_duel({ number: match.number }, { locale }), components: rows };
}

/** Prochaine place à attribuer parmi les joueurs pas encore classés. */
function placeView(tournamentId: string, match: TournamentMatch, order: number[], locale: BotLocale): View {
  const id = customId(PLACE_ACTION, tournamentId, encodeTournamentMatchRef(match), encodeTournamentOrder(order));
  // L'ordre déjà saisi ne tient plus dans l'identifiant : ce salon se classe depuis le dashboard.
  if (id.length > CUSTOM_ID_MAX || match.slots.length > MAX_OPTIONS) return textView(m.tourney_report_too_many({ number: match.number }, { locale }));
  const chosen = new Set(order);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(id)
    .setPlaceholder(m.tourney_report_place_placeholder({}, { locale }))
    .addOptions(
      match.slots.flatMap((slot, index) => (chosen.has(index) || slot?.withdrawn ? [] : [{ label: clip(slotName(match, index)), value: String(index) }])),
    );
  const already = order.map((slot, rank) => `${rank + 1}. ${slotName(match, slot)}`).join('\n');
  const question = m.tourney_report_place({ number: match.number, place: order.length + 1 }, { locale });
  return { content: already ? `${already}\n\n${question}` : question, components: [new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)] };
}

const BET_REFUSALS: Record<TournamentBetRefusal, (locale: BotLocale) => string> = {
  disabled: (locale) => m.tourney_bets_disabled({}, { locale }),
  sides: (locale) => m.tourney_bets_sides({}, { locale }),
  'no-channel': (locale) => m.tourney_bets_no_channel({}, { locale }),
  'publish-failed': (locale) => m.tourney_bets_no_channel({}, { locale }),
  already: (locale) => m.tourney_bets_already({}, { locale }),
};

function refusalText(reason: ResultRefusal, locale: BotLocale): string {
  if (reason === 'tournament_drawing') return m.tourney_report_drawing({}, { locale });
  if (reason === 'tournament_not_running') return m.tourney_report_not_running({}, { locale });
  return m.tourney_report_gone({}, { locale });
}

/** Pourquoi ce membre ne peut pas faire cette action, ou null s'il le peut. */
function forbiddenText(interaction: ReportInteraction, action: string, resultRoleIds: string[], locale: BotLocale): string | null {
  const managesGuild = interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild) ?? false;
  if (BET_ACTIONS.has(action)) return managesGuild ? null : m.tourney_bets_forbidden({}, { locale });
  if (canReportTournament({ managesGuild, roleIds: memberRoleIds(interaction) }, resultRoleIds)) return null;
  return resultRoleIds.length
    ? m.tourney_report_forbidden_roles({ roles: resultRoleIds.map((id) => `<@&${id}>`).join(' ') }, { locale })
    : m.tourney_report_forbidden({}, { locale });
}

/** Enregistre le résultat et remplace la réponse privée par le bilan, ou par le refus. */
async function save(
  interaction: ReportInteraction,
  tournamentId: string,
  guildId: string,
  match: TournamentMatch,
  input: { scores?: number[]; places?: number[] },
  locale: BotLocale,
): Promise<void> {
  const ref: TournamentMatchRef = { phase: match.phase, stage: match.stage, round: match.round, position: match.position };
  const outcome = await setTournamentResult(interaction.client, tournamentId, guildId, ref, input, interaction.user.id);
  await show(interaction, textView(outcome.ok ? m.tourney_report_done({ number: match.number }, { locale }) : refusalText(outcome.reason, locale)));
}

export async function handleTourneyReport(interaction: ReportInteraction): Promise<void> {
  const [action, tournamentId, refText, extra] = interaction.customId.slice(TOURNEY_PREFIX.length).split(':');
  await acknowledge(interaction, FIRST_ACTIONS.has(action));
  const guildId = interaction.guildId;
  const locale = await resolveGuildLocale(guildId ?? '');

  if (!guildId || !(await isModuleEnabled(guildId, TOURNAMENTS_MODULE))) {
    await show(interaction, textView(m.tourney_module_off({}, { locale })));
    return;
  }
  const loaded = tournamentId ? await loadTournament(tournamentId, guildId) : null;
  const forbidden = forbiddenText(interaction, action, loaded?.tournament.resultRoleIds ?? [], locale);
  if (forbidden) {
    await show(interaction, textView(forbidden));
    return;
  }
  if (!loaded || loaded.tournament.status !== 'RUNNING') {
    await show(interaction, textView(m.tourney_report_not_running({}, { locale })));
    return;
  }
  if (loaded.draw) {
    await show(interaction, textView(m.tourney_report_drawing({}, { locale })));
    return;
  }
  const { board } = loaded;

  if (action === REPORT_ACTION) {
    await show(interaction, pickView(tournamentId, tournamentAgenda(board), locale));
    return;
  }
  if (action === BETS_ACTION) {
    // Un seul pari par match : ceux qui ont déjà leurs pronostics ne sont pas proposés.
    const taken = await tournamentBetRefs(tournamentId);
    const open = tournamentAgenda(board).filter((match) => !taken.has(encodeTournamentMatchRef(match)));
    await show(interaction, pickView(tournamentId, open, locale, BET_PICK_ACTION));
    return;
  }

  // Le menu des matchs porte la référence dans sa valeur ; les étapes suivantes, dans leur identifiant.
  const picked = (action === PICK_ACTION || action === BET_PICK_ACTION) && interaction.isStringSelectMenu();
  const ref = decodeTournamentMatchRef(picked ? interaction.values[0] ?? '' : refText ?? '');
  const match = ref ? findTournamentMatch(board, ref.phase, ref.stage, ref.round, ref.position) : null;
  // Déjà saisi entre-temps (autre staff, dashboard) ou plus jouable : on ne réécrit pas par-dessus.
  if (!match || match.status !== 'ready') {
    await show(interaction, textView(m.tourney_report_gone({}, { locale })));
    return;
  }

  if (action === PICK_ACTION) {
    await show(interaction, match.kind === 'duel' ? duelView(tournamentId, match, locale) : placeView(tournamentId, match, [], locale));
    return;
  }
  if (action === BET_PICK_ACTION) {
    const opened = await openTournamentBet({
      client: interaction.client,
      tournament: loaded.tournament,
      match,
      subject: m.tourney_bets_subject({ title: loaded.tournament.title, number: match.number }, { locale }),
      openedBy: interaction.user.id,
    });
    const text = opened.ok ? m.tourney_bets_opened({ number: match.number, channel: `<#${opened.channelId}>` }, { locale }) : BET_REFUSALS[opened.reason](locale);
    await show(interaction, textView(text));
    return;
  }
  if (action === SCORE_ACTION) {
    const scores = (extra ?? '').split('-').map(Number);
    await save(interaction, tournamentId, guildId, match, { scores }, locale);
    return;
  }
  if (action === PLACE_ACTION && interaction.isStringSelectMenu()) {
    const previous = decodeTournamentOrder(extra ?? '');
    const order = previous ? [...previous, Number(interaction.values[0])] : null;
    if (!order) {
      await show(interaction, textView(m.tourney_report_gone({}, { locale })));
      return;
    }
    const places = heatPlacesForMatch(match, order);
    const left = match.slots.filter((slot, index) => !slot?.withdrawn && !order.includes(index)).length;
    if (places) await save(interaction, tournamentId, guildId, match, { places }, locale);
    else if (left > 1) await show(interaction, placeView(tournamentId, match, order, locale));
    else await show(interaction, textView(m.tourney_report_gone({}, { locale })));
  }
}
