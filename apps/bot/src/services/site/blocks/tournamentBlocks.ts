/**
 * Bloc « Tournoi » du site : un tournoi du module Tournois en résumé (état, matchs à
 * jouer ou podium) et le lien vers son tableau public. Sans tournoi choisi, le bloc suit
 * le plus récent en cours, sinon le dernier terminé, sinon celui dont les inscriptions
 * sont ouvertes. Comme la page publique : des noms, jamais d'identifiant Discord ; ni
 * brouillon ni tournoi annulé.
 */
import { tournamentMatchesToPlay, readTournamentPhases } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { cache } from '../../../utils/cache.js';
import * as m from '../../../lib/paraglide/messages.js';
import { bracketPublicUrl, loadTournament } from '../../features/tournaments/tournamentsService.js';
import { attrs, cls, esc } from '../siteHtml.js';
import { emptyState, formatNumber, type BlockContext, type BlockRegistry, type SiteLocale } from './blockContext.js';

const CACHE_SECONDS = 60;
const LISTED_MATCHES = 6;
const PODIUM_SIZE = 3;
/** Dans l'ordre de préférence du bloc sans tournoi choisi. */
const FOLLOWED_STATUSES = ['RUNNING', 'FINISHED', 'REGISTRATION'] as const;

type SiteTournament = {
  title: string;
  status: string;
  entrants: number;
  /** Phase en cours : son nom, ou son rang pour le nom par défaut. */
  phase: { name: string; number: number } | null;
  toPlay: Array<{ number: number; duel: boolean; players: string[] }>;
  podium: Array<{ place: number; name: string }>;
  url: string;
};

async function pickTournamentId(guildId: string, wanted: string): Promise<string | null> {
  if (wanted) {
    const chosen = await prisma.tournament.findFirst({ where: { id: wanted, guildId, status: { in: [...FOLLOWED_STATUSES] } }, select: { id: true } });
    return chosen?.id ?? null;
  }
  for (const status of FOLLOWED_STATUSES) {
    const latest = await prisma.tournament.findFirst({ where: { guildId, status }, orderBy: { updatedAt: 'desc' }, select: { id: true } });
    if (latest) return latest.id;
  }
  return null;
}

async function loadSiteTournament(guildId: string, wanted: string): Promise<SiteTournament | null> {
  const id = await pickTournamentId(guildId, wanted);
  const loaded = id ? await loadTournament(id, guildId) : null;
  if (!loaded) return null;
  const { tournament, board } = loaded;
  const phases = readTournamentPhases(tournament.phases);
  const current = tournament.status === 'RUNNING' ? board.phases.find((phase) => !phase.complete) : undefined;
  return {
    title: tournament.title,
    status: tournament.status,
    entrants: loaded.entrants.length,
    phase: current ? { name: phases[current.index]?.name ?? '', number: current.index + 1 } : null,
    toPlay: tournament.status === 'RUNNING'
      ? tournamentMatchesToPlay(board).slice(0, LISTED_MATCHES).map((match) => ({
          number: match.number,
          duel: match.kind === 'duel',
          players: match.slots.map((slot) => slot?.name ?? ''),
        }))
      : [],
    podium: tournament.status === 'FINISHED'
      ? board.standings.flatMap((row) => (row.placement !== null && row.placement <= PODIUM_SIZE ? [{ place: row.placement, name: row.entrant.name }] : []))
      : [],
    url: bracketPublicUrl(guildId, tournament.id),
  };
}

function statusText(view: SiteTournament, locale: SiteLocale): string {
  const o = { locale };
  if (view.status === 'REGISTRATION') return m.tourney_status_registration({}, o);
  if (view.status === 'FINISHED') return m.tourney_status_finished({}, o);
  const phase = view.phase ? view.phase.name || m.tourney_phase_default_name({ number: view.phase.number }, o) : '';
  return m.tourney_status_running({ phase }, o);
}

async function renderTournament(ctx: BlockContext, config: Record<string, unknown>): Promise<string> {
  const guildId = ctx.site.guildId;
  const wanted = typeof config.tournamentId === 'string' ? config.tournamentId : '';
  const view = await cache.wrap(`guild:${guildId}:site-tournament:${wanted || 'latest'}`, CACHE_SECONDS, () => loadSiteTournament(guildId, wanted));
  const o = { locale: ctx.locale };
  if (!view) return emptyState(m.site_tournament_none({}, o));

  const matches = view.toPlay
    .map((match) => {
      const players = match.duel ? m.tourney_embed_versus({ a: match.players[0], b: match.players[1] }, o) : match.players.join(', ');
      return `<li class="lb-row"><span class="lb-rank">${esc(`#${match.number}`)}</span><span class="lb-name">${esc(players)}</span></li>`;
    })
    .join('');
  const podium = view.podium
    .map((row) => `<li class="${cls('lb-row', `lb-top lb-top-${row.place}`)}"><span class="lb-rank">${esc(String(row.place))}</span><span class="lb-name">${esc(row.name)}</span></li>`)
    .join('');

  return `<div class="season-head"><p class="mod-title">${esc(view.title)}</p><p class="mod-meta">${esc(statusText(view, ctx.locale))} · ${esc(m.site_tournament_entrants({ count: formatNumber(view.entrants, ctx.locale) }, o))}</p></div>
${matches ? `<p class="mod-title">${esc(m.tourney_embed_to_play({}, o))}</p><ol class="leaderboard">${matches}</ol>` : ''}
${podium ? `<p class="mod-title">${esc(m.tourney_embed_podium({}, o))}</p><ol class="leaderboard">${podium}</ol>` : ''}
<p class="btn-row"><a class="btn btn-primary"${attrs({ href: view.url, rel: 'noopener', target: '_blank' })}>${esc(m.tourney_button_bracket({}, o))}</a></p>`;
}

export const tournamentBlocks: BlockRegistry = {
  tournament: renderTournament,
};
