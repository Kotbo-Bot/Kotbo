<!--
  Module Tournois : la liste des tournois rangée par moment, puis la fiche d'un tournoi
  avec son tableau, ses matchs à jouer, ses participants, le classement final et
  l'historique des saisies. Le staff saisit qui gagne ; le tableau et le message Discord
  suivent tout seuls. La fiche ouverte et son onglet sont dans l'adresse.
-->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { bracketPublicPath, errorMessage, groupTournaments, lotteryMessageUrl, tournamentDrawPollMs, tournamentHasManualDraw, tournamentMatchesToPlay, type TournamentLayout, type TournamentMatch } from '@kotbo/shared';
  import { fetchDiscordChannels } from '../lib/api';
  import {
    cancelTournament,
    deleteTournament,
    duplicateTournament,
    fetchTournamentDetail,
    fetchTournaments,
    publishTournament,
    reopenTournament,
    startTournament,
    updateTournament,
    type TournamentDetail,
    type TournamentSeeding,
    type TournamentSummary,
  } from '../lib/api/tournamentsModule';
  import { tournamentFromSearch, withTournament, type TournamentTab } from '../lib/tournamentsUrl';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import EventsTabs from '../lib/components/events/EventsTabs.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import Modal from '../lib/components/Modal.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import DiscordEventsCallout from '../lib/components/DiscordEventsCallout.svelte';
  import Menu, { type MenuItem } from '../lib/components/ui/Menu.svelte';
  import Tabs, { type TabItem } from '../lib/components/ui/Tabs.svelte';
  import TournamentStudio from '../lib/components/tournaments/TournamentStudio.svelte';
  import TournamentEntrantsPanel from '../lib/components/tournaments/TournamentEntrantsPanel.svelte';
  import TournamentLayoutModal from '../lib/components/tournaments/TournamentLayoutModal.svelte';
  import TournamentPhaseBoard from '../lib/components/tournaments/TournamentPhaseBoard.svelte';
  import TournamentResultModal from '../lib/components/tournaments/TournamentResultModal.svelte';
  import TournamentFinalStandings from '../lib/components/tournaments/TournamentFinalStandings.svelte';
  import TournamentDraw from '../lib/components/tournaments/TournamentDraw.svelte';
  import TournamentHistory from '../lib/components/tournaments/TournamentHistory.svelte';
  import TournamentProgressBar from '../lib/components/tournaments/TournamentProgressBar.svelte';
  import TournamentToPlay from '../lib/components/tournaments/TournamentToPlay.svelte';
  import TournamentChampion from '../lib/components/tournaments/TournamentChampion.svelte';
  import { GROUPS, STATUS, phaseName, phaseSummary, shortDateTime, voteDuration } from '../lib/components/tournaments/tournamentLabels';
  import { m } from '../lib/i18n';

  const initial = tournamentFromSearch(window.location.search);

  let list = $state<TournamentSummary[]>([]);
  let canCreateEvents = $state<boolean | null>(null);
  let loading = $state(true);
  let selectedId = $state<string | null>(initial.id);
  let detail = $state<TournamentDetail | null>(null);
  let detailLoading = $state(initial.id !== null);
  let activeTab = $state<TournamentTab>(initial.tab);
  let activePhase = $state(0);
  let textChannels = $state<Array<{ id: string; name: string }>>([]);
  let busy = $state<string | null>(null);

  let editorOpen = $state(false);
  let editing = $state<TournamentSummary | null>(null);
  let startOpen = $state(false);
  let seeding = $state<TournamentSeeding>('order');
  let layoutOpen = $state(false);
  let resultMatch = $state<TournamentMatch | null>(null);

  /** Les tournois sont réservés aux administrateurs : l'API refuse les autres écritures. */
  const canManage = $derived(!!dashboardStore.state.access?.canManageSettings);
  /** @everyone porte l'id du serveur : il n'a rien à faire dans une condition d'inscription. */
  const roles = $derived(
    ((dashboardStore.state.discordRoles || []) as Array<{ id: string; name: string }>).filter((role) => role.id !== authStore.selectedGuildId),
  );

  const tournament = $derived(detail?.tournament ?? null);
  const status = $derived(tournament?.status ?? 'DRAFT');
  const interested = $derived(list.find((item) => item.id === selectedId)?.interested ?? null);
  const open = $derived(status === 'DRAFT' || status === 'REGISTRATION');
  const running = $derived(status === 'RUNNING');
  const startBlocked = $derived(
    (detail?.entrants.length ?? 0) < 2 ? m.trn_start_needs_two() : tournament?.voteMinutes && !tournament.channelId ? m.trn_votes_needs_channel() : undefined,
  );
  const started = $derived(status === 'RUNNING' || status === 'FINISHED');
  const board = $derived(detail?.board ?? null);
  const draw = $derived(detail?.draw ?? null);
  const groups = $derived(groupTournaments(list));
  /** Des affiches choisies à la main : il n'y a rien à tirer au sort en direct. */
  const manualDraw = $derived(!!tournament && tournamentHasManualDraw(tournament.phases));
  const phaseView = $derived(board?.phases[activePhase] ?? null);
  const phaseConfig = $derived(tournament?.phases[activePhase]);
  const messageUrl = $derived(tournament && authStore.selectedGuildId ? lotteryMessageUrl(authStore.selectedGuildId, tournament) : null);
  /** Un brouillon n'a pas de page publique : l'API le cache comme s'il n'existait pas. */
  const publicUrl = $derived(tournament && status !== 'DRAFT' && authStore.selectedGuildId ? bracketPublicPath(authStore.selectedGuildId, tournament.id) : null);

  const avatars = $derived(new Map((detail?.entrants ?? []).map((entrant) => [entrant.id, entrant.avatarUrl])));
  const avatarOf = (id: string) => avatars.get(id) ?? null;

  const tabItems = $derived<TabItem[]>([
    { id: 'board', label: m.trn_tab_board(), icon: 'GitBranch' },
    ...(running && !draw ? [{ id: 'play', label: m.trn_tab_play(), icon: 'ListChecks', badge: board ? tournamentMatchesToPlay(board).length || undefined : undefined }] : []),
    { id: 'entrants', label: m.trn_tab_entrants(), icon: 'Users', badge: detail?.entrants.length || undefined },
    { id: 'standings', label: m.trn_tab_standings(), icon: 'Trophy', disabled: !started || !!draw },
    ...(started && canManage ? [{ id: 'history', label: m.trn_tab_history(), icon: 'History' }] : []),
  ]);
  /** L'onglet de l'adresse peut ne plus exister : « À jouer » disparaît quand le tournoi finit. */
  const shownTab = $derived(tabItems.some((item) => item.id === activeTab && !item.disabled) ? activeTab : 'board');
  const phaseTabs = $derived<TabItem[]>((board?.phases ?? []).map((view, index) => ({
    id: String(index),
    label: phaseName(view, index),
    icon: view.complete ? 'Check' : 'GitBranch',
  })));

  async function loadList() {
    const result = await fetchTournaments().catch(() => null);
    list = result?.tournaments ?? [];
    canCreateEvents = result?.canCreateEvents ?? null;
    loading = false;
  }

  async function loadDetail(quiet = false) {
    const id = selectedId;
    if (!id) return;
    if (!quiet) detailLoading = true;
    const result = await fetchTournamentDetail(id).catch(() => null);
    // Une autre fiche a pu s'ouvrir pendant la requête.
    if (selectedId !== id) return;
    detailLoading = false;
    // Une relecture ratée garde l'affichage ; une fiche introuvable (lien périmé) ramène à la liste.
    if (!result) {
      if (!quiet) select(null);
      return;
    }
    detail = result;
    if (activePhase >= result.board.phases.length) activePhase = 0;
  }

  const reload = async () => {
    await Promise.all([loadList(), loadDetail(true)]);
  };

  function select(id: string | null) {
    selectedId = id;
    detail = null;
    activeTab = 'board';
    activePhase = 0;
    if (id) void loadDetail();
  }

  /** Le studio prend la place de la liste ou de la fiche, puis y revient. */
  function openEditor(target: TournamentSummary | null) {
    editing = target;
    editorOpen = true;
  }

  /** Actions de la fiche : un seul bouton tourne à la fois. */
  async function run(key: string, task: () => Promise<boolean>) {
    busy = key;
    try {
      if (await task()) await reload();
    } finally {
      busy = null;
    }
  }

  async function publish() {
    if (!tournament) return;
    const channel = textChannels.find((c) => c.id === tournament.channelId)?.name ?? tournament.channelId ?? '';
    const ok = await confirmDialog.ask({
      title: m.trn_publish_confirm_title({ title: tournament.title }),
      description: m.trn_publish_confirm_desc({ channel: `#${channel}` }),
      confirmLabel: m.trn_btn_publish(),
    });
    if (ok) await run('publish', () => publishTournament(tournament.id));
  }

  async function start() {
    if (!tournament) return;
    const choice = seeding === 'live' && manualDraw ? 'order' : seeding;
    startOpen = false;
    await run('start', () => startTournament(tournament.id, choice));
  }

  async function reopen() {
    if (!tournament) return;
    const ok = await confirmDialog.ask({
      title: m.trn_reopen_confirm_title(),
      description: m.trn_reopen_confirm_desc(),
      confirmLabel: m.trn_btn_reopen(),
      variant: 'danger',
    });
    if (ok) await run('reopen', () => reopenTournament(tournament.id));
  }

  async function cancel() {
    if (!tournament) return;
    const ok = await confirmDialog.ask({
      title: m.trn_cancel_confirm_title(),
      description: m.trn_cancel_confirm_desc(),
      confirmLabel: m.trn_btn_cancel(),
      variant: 'danger',
    });
    if (ok) await run('cancel', () => cancelTournament(tournament.id));
  }

  /** La copie s'ouvre aussitôt, prête à être renommée et datée. */
  async function duplicate() {
    if (!tournament) return;
    busy = 'duplicate';
    try {
      const id = await duplicateTournament(tournament);
      if (!id) return;
      select(id);
      await loadList();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      busy = null;
    }
  }

  async function remove() {
    if (!tournament) return;
    const id = tournament.id;
    const ok = await confirmDialog.ask({
      title: m.trn_delete_confirm_title({ title: tournament.title }),
      description: m.trn_delete_confirm_desc(),
      confirmLabel: m.trn_btn_delete(),
      variant: 'danger',
    });
    if (!ok) return;
    busy = 'delete';
    try {
      if (await deleteTournament(id)) {
        select(null);
        await loadList();
      }
    } finally {
      busy = null;
    }
  }

  async function saveLayout(layout: TournamentLayout | null): Promise<boolean> {
    if (!tournament) return false;
    const phases = tournament.phases.map((phase, index) => (index === activePhase ? { ...phase, layout } : phase));
    const ok = await updateTournament(tournament.id, { phases });
    if (ok) await reload();
    return ok;
  }

  /** Publier d'abord, lancer ensuite. Sans salon (ou avec un tournoi de votes prêt), le brouillon se lance directement. */
  const primary = $derived(status === 'DRAFT' && tournament?.channelId && !(tournament.voteMinutes && !startBlocked) ? 'publish' : open ? 'start' : null);

  const menuItems = $derived.by((): MenuItem[] => {
    if (!tournament) return [];
    const items: MenuItem[] = [];
    const link = messageUrl;
    if (link) items.push({ label: m.trn_btn_discord(), icon: 'external-link', onselect: () => window.open(link, '_blank', 'noopener') });
    if (!canManage) return items;
    if (status !== 'CANCELLED') items.push({ label: m.trn_btn_edit(), icon: 'pencil', onselect: () => openEditor({ ...tournament, entrantCount: detail?.entrants.length ?? 0 }) });
    if (primary === 'publish' && !startBlocked) items.push({ label: m.trn_btn_start(), description: m.trn_menu_start_desc(), icon: 'play', onselect: () => startOpen = true });
    if (primary === 'start' && status === 'DRAFT' && tournament.channelId) items.push({ label: m.trn_btn_publish(), icon: 'send', onselect: () => void publish() });
    items.push({ label: m.trn_btn_duplicate(), icon: 'copy', onselect: () => void duplicate() });
    if (started) items.push({ label: m.trn_btn_reopen(), description: m.trn_menu_reopen_desc(), icon: 'rotate-ccw', onselect: () => void reopen() });
    if (status !== 'CANCELLED' && status !== 'FINISHED') items.push({ label: m.trn_btn_cancel(), icon: 'ban', onselect: () => void cancel() });
    items.push({ label: m.trn_btn_delete(), icon: 'trash', onselect: () => void remove() });
    return items;
  });

  // Recharger la page rouvre la même fiche, et son lien se partage entre membres du staff.
  $effect(() => {
    const search = withTournament(window.location.search, selectedId, activeTab);
    if (search !== window.location.search) {
      window.history.replaceState(window.history.state, '', `${window.location.pathname}${search}${window.location.hash}`);
    }
  });

  /** Relectures faites pendant le tirage : une relecture ratée relance quand même la suivante. */
  let drawReads = $state(0);

  // Pendant un tirage en direct, la fiche suit le rythme des noms.
  $effect(() => {
    void drawReads;
    if (!draw) return;
    const timer = setTimeout(() => void loadDetail(true).finally(() => drawReads += 1), tournamentDrawPollMs(draw, new Date()));
    return () => clearTimeout(timer);
  });

  /** Le staff saisit les résultats tant que le tournoi tourne ; avant, le tableau n'est qu'un aperçu. */
  const onOpenMatch = $derived(canManage && started && !draw ? (match: TournamentMatch) => resultMatch = match : undefined);
  const canLayout = $derived(canManage && !!phaseView?.known && status !== 'FINISHED' && status !== 'CANCELLED' && !draw);

  let unsubscribeRealtime: (() => void) | null = null;

  onMount(async () => {
    unsubscribeRealtime = subscribeRealtime({
      reasons: ['tournament_updated'],
      fallbackMs: 60_000,
      onUpdate: reload,
    });
    await Promise.all([loadList(), loadDetail()]);
    const channels = await fetchDiscordChannels().catch(() => null);
    textChannels = channels?.textChannels ?? [];
  });

  onDestroy(() => unsubscribeRealtime?.());
</script>

{#snippet interestedLine(count: number)}
  <span class="flex items-center gap-1.5"><Papicon icon="Bell" size={14} /> {m.discord_events_interested({ count })}</span>
{/snippet}

{#snippet startChoice(value: TournamentSeeding, label: string, hint: string, disabled = false)}
  <label class="flex items-start gap-3 {disabled ? 'opacity-60' : 'cursor-pointer'}">
    <input type="radio" name="trn-start" class="mt-1 accent-primary" {value} {disabled} bind:group={seeding} />
    <span><span class="block text-sm font-medium">{label}</span><span class="block text-xs text-on-surface-variant">{hint}</span></span>
  </label>
{/snippet}

{#snippet statusChip(value: TournamentSummary['status'])}
  <span class="text-2xs font-semibold px-2 py-0.5 rounded-full border {STATUS[value].cls}">{STATUS[value].label()}</span>
{/snippet}

<ModulePage title={m.trn_page_title()} description={m.trn_page_desc()} icon="Trophy" featureKey="tournaments">
  {#if !editorOpen && !selectedId}
    <div class="mb-6"><EventsTabs active="tournaments" /></div>
  {/if}
  {#if editorOpen}
    <TournamentStudio
      tournament={editing}
      entrants={editing ? detail?.entrants ?? [] : []}
      {roles}
      channels={textChannels}
      onClose={() => editorOpen = false}
      onSaved={() => { editorOpen = false; void reload(); }}
    />
  {:else if !selectedId}
    <div class="mb-4 flex items-center justify-between gap-3">
      <h2 class="text-base font-semibold">{m.trn_list_heading()}</h2>
      {#if canManage}
        <Button variant="primary" icon="Plus" onclick={() => openEditor(null)}>{m.trn_btn_new()}</Button>
      {/if}
    </div>

    {#if canManage}<DiscordEventsCallout {canCreateEvents} class="mb-4" />{/if}

    {#if loading}
      <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {#each [0, 1, 2] as i (i)}<Skeleton height="140px" />{/each}
      </div>
    {:else if list.length === 0}
      <EmptyState
        icon="Trophy"
        title={m.trn_empty_title()}
        description={m.trn_empty_desc()}
        actionLabel={canManage ? m.trn_btn_new() : undefined}
        actionIcon="Plus"
        onAction={canManage ? () => openEditor(null) : undefined}
      />
    {:else}
      <div class="space-y-8">
        {#each groups as group (group.id)}
          <section class="space-y-3" aria-labelledby="trn-group-{group.id}">
            <h3 id="trn-group-{group.id}" class="text-sm font-semibold text-on-surface-variant">{GROUPS[group.id]()} <span class="tabular-nums">({group.items.length})</span></h3>
            <ul class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {#each group.items as item (item.id)}
                <li>
                  <button type="button" class="section-card w-full p-5 text-left transition-colors hover:border-primary" onclick={() => select(item.id)}>
                    <span class="flex items-start justify-between gap-3">
                      <span class="min-w-0 truncate font-semibold">{item.title}</span>
                      {@render statusChip(item.status)}
                    </span>
                    <span class="mt-2 block space-y-1 text-xs text-on-surface-variant">
                      {#each item.phases as phase, index (index)}
                        <span class="block truncate">{index + 1}. {phaseSummary(phase)}</span>
                      {/each}
                    </span>
                    <span class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm tabular-nums">
                      <span class="flex items-center gap-1.5">
                        <Papicon icon="Users" size={14} />
                        {item.maxEntrants > 0 ? m.trn_entrants_of_max({ count: item.entrantCount, max: item.maxEntrants }) : m.trn_entrants_count({ count: item.entrantCount })}
                      </span>
                      {#if item.scheduledAt && group.id === 'upcoming'}
                        <span class="flex items-center gap-1.5"><Papicon icon="Calendar" size={14} /> {shortDateTime(item.scheduledAt)}</span>
                      {/if}
                      {#if typeof item.interested === 'number'}{@render interestedLine(item.interested)}{/if}
                    </span>
                    {#if item.progress}
                      <span class="mt-3 block space-y-1">
                        <span class="block text-xs tabular-nums text-on-surface-variant">{m.trn_progress({ played: item.progress.played, total: item.progress.total })}</span>
                        <TournamentProgressBar value={item.progress.played} total={item.progress.total} />
                      </span>
                    {/if}
                    {#if item.champion}
                      <span class="mt-3 flex items-center gap-1.5 text-sm font-medium"><Papicon icon="Crown" size={14} class="shrink-0 text-primary" /> <span class="truncate">{m.trn_champion({ name: item.champion })}</span></span>
                    {/if}
                  </button>
                </li>
              {/each}
            </ul>
          </section>
        {/each}
      </div>
    {/if}
  {:else}
    <Button variant="ghost" size="sm" icon="ArrowLeft" class="mb-4" onclick={() => select(null)}>{m.trn_back()}</Button>

    {#if detailLoading || !detail || !tournament || !board}
      <Skeleton height="320px" />
    {:else}
      <section class="section-card mb-6 p-5">
        <div class="flex flex-wrap items-start justify-between gap-4">
          <div class="min-w-0 space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-lg font-semibold">{tournament.title}</h2>
              {@render statusChip(tournament.status)}
            </div>
            {#if tournament.description}<p class="whitespace-pre-line text-sm text-on-surface-variant">{tournament.description}</p>{/if}
            <p class="text-xs text-on-surface-variant">{tournament.phases.map((phase, index) => `${phaseName(phase, index)}: ${phaseSummary(phase)}`).join(' → ')}</p>
            {#if tournament.voteMinutes > 0}<p class="text-xs text-on-surface-variant">{m.trn_votes_line({ duration: voteDuration(tournament.voteMinutes) })}</p>{/if}
            {#if tournament.teamSize > 1}<p class="text-xs text-on-surface-variant">{m.trn_teams_line({ size: tournament.teamSize })}</p>{/if}
            {#if status === 'DRAFT' && canManage && !tournament.channelId}<p class="text-xs text-on-surface-variant">{m.trn_publish_needs_channel()}</p>{/if}
            {#if interested !== null}<p class="text-sm tabular-nums">{@render interestedLine(interested)}</p>{/if}
          </div>
          <div class="flex flex-wrap items-center gap-2">
            {#if publicUrl}
              <Button size="sm" variant="ghost" icon="Globe" href={publicUrl} target="_blank">{m.trn_btn_public()}</Button>
            {/if}
            {#if canManage && primary === 'publish'}
              <Button size="sm" variant="primary" icon="Send" loading={busy === 'publish'} onclick={publish}>{m.trn_btn_publish()}</Button>
            {:else if canManage && primary === 'start'}
              <Button size="sm" variant="primary" icon="Play" loading={busy === 'start'} disabled={!!startBlocked} disabledReason={startBlocked} onclick={() => startOpen = true}>{m.trn_btn_start()}</Button>
            {/if}
            {#if menuItems.length}<Menu items={menuItems} label={m.trn_menu_label({ title: tournament.title })} />{/if}
          </div>
        </div>
        {#if board.champion}
          <TournamentChampion champion={board.champion} avatarUrl={avatarOf(board.champion.id)} class="mt-4" />
        {/if}
      </section>

      <Tabs label={m.trn_tabs_label()} tabs={tabItems} active={shownTab} onchange={(id) => activeTab = id as TournamentTab} class="mb-6" />

      {#if shownTab === 'board'}
        <section class="section-card space-y-4 p-5">
          {#if draw}<TournamentDraw {draw} {board} {avatarOf} />{/if}
          {#if !started}
            <Callout variant="info"><p>{m.trn_board_preview()}</p></Callout>
          {/if}
          {#if phaseTabs.length > 1 || canLayout}
            <div class="flex flex-wrap items-center justify-between gap-3">
              {#if phaseTabs.length > 1}
                <Tabs label={m.trn_phases_heading()} tabs={phaseTabs} active={String(activePhase)} onchange={(id) => activePhase = Number(id)} />
              {:else}
                <span></span>
              {/if}
              {#if canLayout}
                <Button size="sm" variant="ghost" icon="Grid" onclick={() => layoutOpen = true}>{m.trn_layout_btn()}</Button>
              {/if}
            </div>
          {/if}
          {#if phaseView && !phaseView.known && !draw}
            <p class="text-sm text-on-surface-variant">{m.trn_phase_waiting()}</p>
          {/if}
          {#if phaseView}
            {#if detail.entrants.length < 2}
              <EmptyState icon="Users" title={m.trn_board_empty()} description={m.trn_board_empty_desc()} reason="accumulating" />
            {:else}
              <TournamentPhaseBoard view={phaseView} {avatarOf} onOpen={onOpenMatch} />
            {/if}
          {/if}
          {#if running && canManage && !draw}
            <p class="text-xs text-on-surface-variant">{tournament.voteMinutes > 0 ? m.trn_votes_board_hint() : m.trn_board_hint()}</p>
          {/if}
        </section>
      {:else if shownTab === 'play'}
        <section class="section-card p-5">
          <TournamentToPlay tournamentId={tournament.id} {board} entrants={detail.entrants} {avatarOf} onOpen={onOpenMatch} onDone={reload} />
        </section>
      {:else if shownTab === 'history'}
        <section class="section-card p-5">
          <TournamentHistory tournamentId={tournament.id} entrants={detail.entrants} version={board} onDone={reload} />
        </section>
      {:else if shownTab === 'entrants'}
        <section class="section-card p-5">
          <TournamentEntrantsPanel tournamentId={tournament.id} entrants={detail.entrants} waiters={detail.waiters} editable={canManage && status !== 'CANCELLED' && status !== 'FINISHED'} {open} canWithdraw={canManage && started && !draw} teamSize={tournament.teamSize} onChange={reload} />
        </section>
      {:else}
        <section class="section-card p-5">
          <TournamentFinalStandings {board} {avatarOf} />
        </section>
      {/if}

      <TournamentResultModal bind:match={resultMatch} tournamentId={tournament.id} {avatarOf} onDone={reload} />
      {#if phaseView && phaseConfig}
        <TournamentLayoutModal bind:open={layoutOpen} phase={phaseConfig} view={phaseView} onSave={saveLayout} />
      {/if}
    {/if}
  {/if}
</ModulePage>

<Modal open={startOpen} onClose={() => startOpen = false} size="sm" title={m.trn_start_title()}>
  <fieldset class="space-y-3">
    <legend class="mb-2 text-sm text-on-surface-variant">{m.trn_start_desc()}</legend>
    {@render startChoice('order', m.trn_start_order(), m.trn_start_order_hint())}
    {@render startChoice('random', m.trn_start_random(), m.trn_start_random_hint())}
    {@render startChoice('live', m.trn_start_live(), manualDraw ? m.trn_start_live_layout() : m.trn_start_live_hint(), manualDraw)}
  </fieldset>
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" onclick={() => startOpen = false}>{m.trn_btn_close()}</Button>
      <Button variant="primary" icon="Play" onclick={start}>{m.trn_btn_start()}</Button>
    </div>
  {/snippet}
</Modal>
