/** Adresse de la fiche d'un tournoi dans la page Tournois : `?t=<id>&tab=<onglet>`. */
export const TOURNAMENT_TABS = ['board', 'play', 'entrants', 'standings', 'history'] as const;
export type TournamentTab = (typeof TOURNAMENT_TABS)[number];

const TOURNAMENT_ID = /^[a-z0-9]+$/i;

export function tournamentFromSearch(search: string): { id: string | null; tab: TournamentTab } {
  const params = new URLSearchParams(search);
  const id = params.get('t') ?? '';
  const tab = params.get('tab') as TournamentTab;
  return { id: TOURNAMENT_ID.test(id) ? id : null, tab: TOURNAMENT_TABS.includes(tab) ? tab : 'board' };
}

/** Query string avec le tournoi ouvert et son onglet (ou sans, pour la liste), autres paramètres conservés. */
export function withTournament(search: string, id: string | null, tab: TournamentTab): string {
  const params = new URLSearchParams(search);
  params.delete('t');
  params.delete('tab');
  if (id) params.set('t', id);
  if (id && tab !== 'board') params.set('tab', tab);
  const out = params.toString();
  return out ? `?${out}` : '';
}
