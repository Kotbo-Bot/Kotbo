<script lang="ts">
  /**
   * Page publique d'un tournoi du module Tournois (`/:serverId/brackets/:tournamentId`),
   * liée depuis le message Discord et la fiche staff. Lecture seule, sans connexion :
   * le tableau de chaque phase, le classement, le vainqueur et les participants.
   *
   * Les pages publiques n'ont pas de canal temps réel : la page se relit toutes les
   * 30 s tant que le tournoi bouge (inscriptions ou matchs), au rythme des noms pendant
   * un tirage au sort en direct, et seulement quand l'onglet est visible.
   */
  import { errorMessage, tournamentDrawPollMs, type PublicTournamentView } from '@kotbo/shared';
  import PublicShell from '../lib/components/public/PublicShell.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import Tabs, { type TabItem } from '../lib/components/ui/Tabs.svelte';
  import TournamentPhaseBoard from '../lib/components/tournaments/TournamentPhaseBoard.svelte';
  import TournamentDraw from '../lib/components/tournaments/TournamentDraw.svelte';
  import TournamentFollow from '../lib/components/tournaments/TournamentFollow.svelte';
  import TournamentFinalStandings from '../lib/components/tournaments/TournamentFinalStandings.svelte';
  import TournamentChampion from '../lib/components/tournaments/TournamentChampion.svelte';
  import TournamentEntrantLabel from '../lib/components/tournaments/TournamentEntrantLabel.svelte';
  import { STATUS, phaseName, phaseSummary } from '../lib/components/tournaments/tournamentLabels';
  import { fetchPublicBracket } from '../lib/api/tournamentsModule';
  import { m } from '../lib/i18n';

  interface Props {
    serverId: string;
    tournamentId: string;
  }
  const { serverId, tournamentId }: Props = $props();

  const REFRESH_MS = 30_000;

  let loading = $state(true);
  let errorMsg = $state<string | null>(null);
  let enabled = $state(true);
  let guildName = $state('Kotbo Server');
  let guildIcon = $state<string | null>(null);
  let view = $state<PublicTournamentView | null>(null);
  let activePhase = $state(0);
  /** Participant suivi par le visiteur. */
  let followed = $state<string | null>(null);

  $effect(() => {
    const guild = serverId;
    const id = tournamentId;
    let cancelled = false;
    let first = true;
    loading = true;
    errorMsg = null;
    view = null;

    const load = async () => {
      try {
        const res = await fetchPublicBracket(guild, id);
        if (cancelled) return;
        guildName = res?.guildName ?? 'Kotbo Server';
        guildIcon = res?.guildIcon ?? null;
        enabled = res?.enabled ?? true;
        view = res?.enabled ? { tournament: res.tournament, entrants: res.entrants, board: res.board, draw: res.draw } : null;
        errorMsg = null;
        // Premier affichage : la phase qui se joue. Ensuite, celle que le visiteur a choisie.
        if (view && first) activePhase = Math.max(view.board.phases.findIndex((phase) => !phase.complete), 0);
        if (view && activePhase >= view.board.phases.length) activePhase = 0;
        first = false;
      } catch (err) {
        if (cancelled) return;
        console.error(err);
        // Un rafraîchissement raté garde l'affichage précédent.
        if (!view) errorMsg = errorMessage(err) || m.trn_public_failed();
      } finally {
        if (!cancelled) loading = false;
      }
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (cancelled) return;
      timer = setTimeout(async () => {
        const status = view?.tournament.status;
        if (document.visibilityState === 'visible' && (status === 'REGISTRATION' || status === 'RUNNING')) await load();
        schedule();
      }, view?.draw ? tournamentDrawPollMs(view.draw, new Date()) : REFRESH_MS);
    };

    void load().then(schedule);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  });

  const tournament = $derived(view?.tournament ?? null);
  const board = $derived(view?.board ?? null);
  const draw = $derived(view?.draw ?? null);
  const live = $derived(tournament?.status === 'RUNNING');
  /** Un tournoi annulé en cours de route garde son tableau ; la réouverture efface le lancement. */
  const started = $derived(!!tournament?.startedAt);
  const phaseView = $derived(board?.phases[activePhase] ?? null);

  const avatars = $derived(new Map((view?.entrants ?? []).map((entrant) => [entrant.id, entrant.avatarUrl])));
  const avatarOf = (id: string) => avatars.get(id) ?? null;

  const phaseTabs = $derived<TabItem[]>((board?.phases ?? []).map((phase, index) => ({
    id: String(index),
    label: phaseName(phase, index),
    icon: phase.complete ? 'Check' : 'GitBranch',
  })));
</script>

<svelte:head>
  <title>{tournament ? m.trn_public_title({ title: tournament.title, guildName }) : m.trn_public_subtitle()}</title>
  <meta name="description" content={m.trn_public_meta_desc({ guildName })} />
</svelte:head>

{#snippet emptyState(icon: string, title: string, desc: string)}
  <div class="pub-card p-16 rounded-lg text-center flex flex-col items-center space-y-4">
    <div class="w-12 h-12 bg-surface-container border border-outline-variant rounded-full flex items-center justify-center text-on-surface-variant">
      <Papicon {icon} size={20} />
    </div>
    <div class="space-y-1.5">
      <p class="text-on-surface font-semibold text-lg">{title}</p>
      <p class="text-on-surface-variant text-sm max-w-md">{desc}</p>
    </div>
  </div>
{/snippet}

<PublicShell {serverId} subtitle={m.trn_public_subtitle()} icon="Trophy" {guildName} {guildIcon} width="wide" {live}>
  {#if loading}
    <div class="space-y-6">
      <Skeleton height="110px" radius="0.5rem" />
      <Skeleton height="320px" radius="0.5rem" />
    </div>

  {:else if errorMsg}
    {@render emptyState('AlertTriangle', m.trn_public_error_title(), errorMsg)}

  {:else if !enabled}
    {@render emptyState('Trophy', m.trn_public_disabled_title(), m.trn_public_disabled_desc())}

  {:else if !view || !tournament || !board}
    {@render emptyState('Search', m.trn_public_not_found_title(), m.trn_public_not_found_desc())}

  {:else}
    <section class="pub-card rounded-lg p-6 space-y-3">
      <span class="inline-block text-xs font-semibold px-2.5 py-1 rounded-full border {STATUS[tournament.status].cls}">{STATUS[tournament.status].label()}</span>
      <h2 class="text-2xl font-semibold tracking-tight text-on-surface wrap-break-word">{tournament.title}</h2>
      {#if tournament.description}
        <p class="text-sm text-on-surface-variant leading-relaxed whitespace-pre-line wrap-break-word">{tournament.description}</p>
      {/if}
      <p class="text-xs text-on-surface-variant">{tournament.phases.map((phase, index) => `${phaseName(phase, index)}: ${phaseSummary(phase)}`).join(' → ')}</p>
      {#if tournament.teamSize > 1}<p class="text-xs text-on-surface-variant">{m.trn_teams_line({ size: tournament.teamSize })}</p>{/if}
      {#if board.champion}
        <TournamentChampion champion={board.champion} avatarUrl={avatarOf(board.champion.id)} />
      {/if}
    </section>

    {#if started}
      {#if draw}
        <TournamentDraw {draw} {board} {avatarOf} />
      {:else}
        <section class="pub-card rounded-lg p-5" aria-label={m.trn_follow_label()}>
          <TournamentFollow tournamentId={tournament.id} entrants={view.entrants} {board} bind:followed />
        </section>
      {/if}

      <section class="pub-card rounded-lg p-5 space-y-4" aria-label={m.trn_tab_board()}>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h3 class="text-sm font-semibold text-on-surface-variant flex items-center gap-2"><Papicon icon="GitBranch" size={15} />{m.trn_tab_board()}</h3>
          {#if phaseTabs.length > 1}
            <Tabs label={m.trn_phases_heading()} tabs={phaseTabs} active={String(activePhase)} onchange={(id) => activePhase = Number(id)} />
          {/if}
        </div>
        {#if phaseView && !phaseView.known && !draw}
          <p class="text-sm text-on-surface-variant">{m.trn_phase_waiting()}</p>
        {/if}
        {#if phaseView}
          <TournamentPhaseBoard view={phaseView} {avatarOf} {followed} />
        {/if}
        {#if live && !draw}
          <p class="text-xs text-on-surface-variant">{m.trn_public_refresh_hint()}</p>
        {/if}
      </section>

      {#if !draw}
        <section class="pub-card rounded-lg p-5 space-y-4" aria-label={m.trn_tab_standings()}>
          <h3 class="text-sm font-semibold text-on-surface-variant flex items-center gap-2"><Papicon icon="Trophy" size={15} />{m.trn_tab_standings()}</h3>
          <TournamentFinalStandings {board} {avatarOf} />
        </section>
      {/if}
    {:else if tournament.status === 'REGISTRATION'}
      <p class="text-xs text-on-surface-variant bg-surface-container border border-outline-variant rounded-lg px-3 py-2.5 flex items-center gap-2">
        <Papicon icon="Info" size={13} />{m.trn_public_not_started()}
      </p>
    {/if}

    <section class="pub-card rounded-lg p-5 space-y-4" aria-label={m.trn_tab_entrants()}>
      <h3 class="text-sm font-semibold text-on-surface-variant flex items-center gap-2">
        <Papicon icon="Users" size={15} />{m.trn_tab_entrants()}
        <span class="tabular-nums">({view.entrants.length})</span>
      </h3>
      {#if view.entrants.length === 0}
        <p class="text-sm text-on-surface-variant">{m.trn_public_no_entrant()}</p>
      {:else}
        <ul class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {#each view.entrants as entrant (entrant.id)}
            <li class="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-container border border-outline-variant text-sm text-on-surface">
              <span class="w-5 shrink-0 text-right text-xs tabular-nums text-on-surface-variant">{entrant.seed || ''}</span>
              <span class="min-w-0">
                <TournamentEntrantLabel {entrant} avatarUrl={entrant.avatarUrl} empty="" />
                {#if entrant.members.length}<span class="block truncate text-xs text-on-surface-variant" title={entrant.members.join(', ')}>{entrant.members.join(', ')}</span>{/if}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</PublicShell>
