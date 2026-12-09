/**
 * Message Discord d'un tournoi du module Tournois : inscriptions ouvertes avec leurs
 * boutons, puis suivi (phase en cours, podium) une fois lancé.
 */
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { swissRoundCount, type TournamentBoard, type TournamentPhase } from '@kotbo/shared';
import { COLORS } from '../../../utils/embeds.js';
import type { BotLocale } from '../../../utils/i18n.js';
import * as m from '../../../lib/paraglide/messages.js';

export const TOURNEY_PREFIX = 'tourney:';
export const JOIN_ACTION = 'join';
export const LEAVE_ACTION = 'leave';

/** Noms listés dans le message ; au-delà, un compte. Un champ d'embed tient 1024 caractères. */
const LISTED_ENTRANTS = 30;
const FIELD_MAX = 1024;
const PODIUM_SIZE = 3;

export type MessageTournament = {
  id: string;
  title: string;
  description: string;
  status: string;
  maxEntrants: number;
  requiredRoleIds: string[];
};
export type MessageEntrant = { id: string; userId: string | null; name: string };

const actionId = (action: string, tournamentId: string) => `${TOURNEY_PREFIX}${action}:${tournamentId}`;

/** Un membre s'affiche par sa mention (sans notification : le message n'en autorise aucune). */
const entrantLabel = (entrant: MessageEntrant) => (entrant.userId ? `<@${entrant.userId}>` : entrant.name);

function phaseLabel(phase: TournamentPhase, index: number, entrantCount: number, locale: BotLocale): string {
  const kind = (() => {
    switch (phase.kind) {
      case 'SINGLE': return m.tourney_phase_single({}, { locale });
      case 'DOUBLE': return m.tourney_phase_double({}, { locale });
      case 'GROUPS': return m.tourney_phase_groups({ count: phase.groupCount }, { locale });
      case 'SWISS': return m.tourney_phase_swiss({ count: swissRoundCount(phase.rounds, entrantCount) }, { locale });
      case 'POINTS': return m.tourney_phase_points({ count: phase.games }, { locale });
    }
  })();
  const name = phase.name || m.tourney_phase_default_name({ number: index + 1 }, { locale });
  const advance = phase.advance > 0 ? ` ${m.tourney_phase_advance({ count: phase.advance }, { locale })}` : '';
  return `**${name}** : ${kind}${advance}`;
}

function entrantList(entrants: MessageEntrant[], locale: BotLocale): string {
  if (!entrants.length) return m.tourney_embed_no_entrant({}, { locale });
  const shown = entrants.slice(0, LISTED_ENTRANTS).map(entrantLabel).join(', ');
  const rest = entrants.length - LISTED_ENTRANTS;
  const text = rest > 0 ? `${shown} ${m.tourney_embed_more({ count: rest }, { locale })}` : shown;
  return text.length > FIELD_MAX ? `${text.slice(0, FIELD_MAX - 1)}…` : text;
}

function statusLine(tournament: MessageTournament, phases: TournamentPhase[], board: TournamentBoard, locale: BotLocale): string {
  if (tournament.status === 'REGISTRATION') return m.tourney_status_registration({}, { locale });
  if (tournament.status === 'FINISHED') return m.tourney_status_finished({}, { locale });
  if (tournament.status === 'CANCELLED') return m.tourney_status_cancelled({}, { locale });
  const current = board.phases.find((phase) => !phase.complete) ?? board.phases[board.phases.length - 1];
  const name = current ? phases[current.index].name || m.tourney_phase_default_name({ number: current.index + 1 }, { locale }) : '';
  return m.tourney_status_running({ phase: name }, { locale });
}

function podium(board: TournamentBoard, entrants: MessageEntrant[]): string {
  const byId = new Map(entrants.map((e) => [e.id, e]));
  return board.standings
    .filter((row) => row.placement !== null && row.placement <= PODIUM_SIZE)
    .map((row) => `${row.placement}. ${entrantLabel(byId.get(row.entrant.id) ?? { id: row.entrant.id, userId: null, name: row.entrant.name })}`)
    .join('\n');
}

export function buildTournamentMessage(
  tournament: MessageTournament,
  phases: TournamentPhase[],
  entrants: MessageEntrant[],
  board: TournamentBoard,
  locale: BotLocale,
) {
  const color = tournament.status === 'CANCELLED' ? COLORS.dark : tournament.status === 'FINISHED' ? COLORS.success : COLORS.primary;
  const count = tournament.maxEntrants > 0 ? `${entrants.length} / ${tournament.maxEntrants}` : String(entrants.length);
  const embed = new EmbedBuilder()
    .setTitle(tournament.title)
    .setColor(color)
    .addFields(
      { name: m.tourney_embed_status({}, { locale }), value: statusLine(tournament, phases, board, locale) },
      { name: m.tourney_embed_format({}, { locale }), value: phases.map((phase, i) => phaseLabel(phase, i, entrants.length, locale)).join('\n') },
      { name: m.tourney_embed_entrants({ count }, { locale }), value: entrantList(entrants, locale) },
    );
  if (tournament.description) embed.setDescription(tournament.description);
  if (tournament.requiredRoleIds.length && tournament.status === 'REGISTRATION') {
    embed.addFields({ name: m.tourney_embed_roles({}, { locale }), value: tournament.requiredRoleIds.map((id) => `<@&${id}>`).join(' '), inline: true });
  }
  const top = tournament.status === 'FINISHED' ? podium(board, entrants) : '';
  if (top) embed.addFields({ name: m.tourney_embed_podium({}, { locale }), value: top });

  if (tournament.status !== 'REGISTRATION') return { embeds: [embed], components: [] };
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(actionId(JOIN_ACTION, tournament.id)).setLabel(m.tourney_button_join({}, { locale })).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(actionId(LEAVE_ACTION, tournament.id)).setLabel(m.tourney_button_leave({}, { locale })).setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}
