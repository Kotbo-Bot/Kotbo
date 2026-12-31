<!--
  Chronologie des actions du staff et des événements Discord : vues enregistrées,
  recherche, filtres, bande d'activité, liste par jour, volet de détail.
  Les chargements ne bloquent jamais la page : squelettes pour une nouvelle période,
  bouton occupé pour « jours précédents ».
-->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { BottomSheet } from '@kotbo/ui';
  import { isPhone } from '../../stores/media.svelte';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import { Button, Callout, EmptyState, Modal, ToggleSwitch } from '../ui';
  import { userPrefs } from '../../stores/userPreferences.svelte';
  import { fetchAuditConfig } from '../../api/auditEvents';
  import { clearRecords } from '../../logs/logsRecords';
  import LogPopover from './LogPopover.svelte';
  import LogSegmented from './LogSegmented.svelte';
  import LogActivityStrip from './LogActivityStrip.svelte';
  import LogFilterMenu from './LogFilterMenu.svelte';
  import LogViewsMenu from './LogViewsMenu.svelte';
  import LogSaveViewModal from './LogSaveViewModal.svelte';
  import LogExportModal from './LogExportModal.svelte';
  import LogTimeline from './LogTimeline.svelte';
  import LogTeamGrid from './LogTeamGrid.svelte';
  import LogDetailPane from './LogDetailPane.svelte';
  import LogSkeleton from './LogSkeleton.svelte';
  import LogPullMore from './LogPullMore.svelte';
  import TranscriptCreateModal from '../transcripts/TranscriptCreateModal.svelte';
  import TranscriptViewer from '../transcripts/TranscriptViewer.svelte';
  import { channelDisplayName } from '../../channelUtils';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { roleCardModal } from '../../stores/roleCardModal.svelte';
  import { toast } from '../../stores/toast.svelte';
  import {
    fetchAllLogEntries,
    fetchLogActivity,
    fetchLogEntries,
    fetchLogViews,
    fetchSharedLogView,
    newerEntryCount,
    saveLogView,
    type LogActivityData,
    type LogQuery,
  } from '../../logs/logsData';
  import {
    PRESETS,
    applyFilters,
    countBy,
    dayKey,
    groupByDay,
    hasActiveFilters,
    isExpandBurst,
    periodRange,
    sameView,
    teamRows,
    viewToParams,
    type LogViewState,
  } from '../../logs/logsView';
  import { EMPTY_FILTERS, type LogEntry, type LogFeedSource, type LogFilters, type LogPeriod, type LogSavedView, type LogSourceKey } from '../../logs/types';
  import type { TranscriptCreateInitial } from '../../transcripts/entries';

  let {
    source,
    onsource,
    initial,
    initialEntry = null,
    initialViewToken = null,
    canWriteTranscripts,
    canManageSettings = false,
    toolsSlot,
  }: {
    source: LogFeedSource;
    onsource: (source: LogSourceKey) => void;
    initial: LogViewState;
    initialEntry?: string | null;
    /** Jeton d'une vue ouverte par son lien de partage. */
    initialViewToken?: string | null;
    canWriteTranscripts: boolean;
    canManageSettings?: boolean;
    toolsSlot?: HTMLElement;
  } = $props();

  function intoHeader(node: HTMLElement, target: HTMLElement | undefined) {
    target?.appendChild(node);
    return { update: (next: HTMLElement | undefined) => next?.appendChild(node), destroy: () => node.remove() };
  }

  const ROUND = 'relative flex h-11 w-11 flex-none items-center justify-center rounded-full border border-outline-variant bg-surface-container-lowest text-on-surface';

  const PRESET_LABEL: Record<string, () => string> = {
    all: () => m.lgj_preset_all(),
    sensitive: () => m.lgj_preset_sensitive(),
    sanctions: () => m.lgj_preset_sanctions(),
    roles: () => m.lgj_preset_roles(),
    config: () => m.lgj_preset_config(),
    messages: () => m.lgj_preset_messages(),
    members: () => m.lgj_preset_members(),
    voice: () => m.lgj_preset_voice(),
    channels: () => m.lgj_preset_channels(),
    block: () => m.dam_action_block(),
    timeout: () => m.dam_action_timeout(),
    alert: () => m.dam_action_alert(),
  };

  // ── État ──────────────────────────────────────────────────────────────
  let period = $state<LogPeriod>(untrack(() => initial.period));
  let filters = $state<LogFilters>(untrack(() => ({ ...initial.filters })));
  let search = $state(untrack(() => initial.filters.q));
  // Sous 220 px la recherche n'est qu'un bouton, qui se déplie sur la ligne au focus.
  let searchWidth = $state(0);
  const searchCompact = $derived(!$isPhone && searchWidth > 0 && searchWidth < 220);
  let mode = $state<'time' | 'team'>('time');
  let filtersOpen = $state(false);
  let activity = $state<LogActivityData | null>(null);
  let entries = $state<LogEntry[]>([]);
  let nextCursor = $state<string | null>(null);
  let loading = $state<'period' | 'more' | null>('period');
  let revealDays = $state(3);
  let expanded = $state<Set<string>>(new Set());
  let showAll = $state(false);
  let restFailed = $state(false);
  let hurryOpen = $state(false);
  let hurryAsked = false;
  let moreClicks: number[] = [];
  let selectedId = $state<string | null>(untrack(() => initialEntry));
  let teamEntries = $state<LogEntry[] | null>(null);
  let teamLoading = $state(false);

  let views = $state<LogSavedView[]>([]);
  let sharing = $state(false);
  let currentViewId = $state<string | null>(null);
  let saveOpen = $state(false);
  let saveBusy = $state(false);
  let exportOpen = $state(false);
  let exportFormat = $state<'csv' | 'json'>('csv');
  let exportAuto = $state(false);
  let exportMenuOpen = $state(false);
  let transcriptOpen = $state(false);
  let transcriptInitial = $state<TranscriptCreateInitial>({});
  let transcriptViewId = $state<string | null>(null);

  // ── Dérivés ───────────────────────────────────────────────────────────
  const channels = $derived(dashboardStore.state.discordChannels ?? []);
  function channelLabel(id: string | null): string | null {
    if (!id) return null;
    const channel = channels.find((c) => c.id === id);
    return channel ? channelDisplayName(channel) : m.lg_unknown_channel();
  }

  const bucketRange = $derived.by(() => {
    const b = activity?.buckets.find((x) => x.key === filters.bucket);
    return b ? { from: b.from, to: b.to } : null;
  });
  const baseQuery = $derived<LogQuery>({ source, period, filters, window: null });
  const entryQuery = $derived<LogQuery>({ source, period, filters, window: bucketRange });

  const viewTotal = $derived(filters.bucket ? (activity?.buckets.find((b) => b.key === filters.bucket)?.count ?? entries.length) : (activity?.total ?? entries.length));
  const groups = $derived(groupByDay(entries));
  const allShown = $derived(showAll || userPrefs.prefs.logsExpandAll);
  const shownGroups = $derived(allShown ? groups : groups.slice(0, revealDays));
  const hiddenDays = $derived(groups.length - shownGroups.length);
  const canLoadMore = $derived(hiddenDays > 0 || !!nextCursor);
  const atEnd = $derived(!canLoadMore && groups.length > 0 && loading !== 'period');

  const feedOptions = $derived({
    who: countBy(entries, (e) => e.actor.name),
    mod: countBy(entries, (e) => e.module),
    chan: countBy(entries, (e) => e.channelId),
  });
  const withSelected = (list: Array<[string, number]>, selected: string[], label: (v: string) => string) => [
    ...list.map(([value, n]) => ({ value, label: label(value), n })),
    ...selected.filter((s) => !list.some(([v]) => v === s)).map((value) => ({ value, label: label(value), n: 0 })),
  ];

  const selected = $derived(entries.find((e) => e.id === selectedId) ?? teamEntries?.find((e) => e.id === selectedId) ?? null);
  const related = $derived(
    selected
      ? entries
          .filter((e) => e.id !== selected.id && (e.actor.userId ?? e.actor.name) === (selected.actor.userId ?? selected.actor.name) && dayKey(new Date(e.at)) === dayKey(new Date(selected.at)))
          .slice(0, 3)
      : [],
  );

  const viewState = $derived<LogViewState>({ source, period, filters: { ...filters, q: search.trim() } });
  const currentView = $derived(views.find((v) => v.id === currentViewId) ?? null);
  const dirty = $derived(!!currentView && !sameView({ source: currentView.source, period: currentView.period, filters: currentView.filters }, viewState));
  const unsaved = $derived(hasActiveFilters(viewState.filters) || period.key !== '7');

  const newestAt = $derived(entries.reduce<string | null>((best, e) => (!best || e.at > best ? e.at : best), null));
  const knownIds = $derived(new Set(entries.map((e) => e.id)));
  // Une fenêtre passée ne reçoit plus rien, et seules les entrées de la vue comptent.
  const liveCount = $derived(
    loading || !newestAt || (bucketRange ?? periodRange(period)).to <= new Date()
      ? 0
      : newerEntryCount(source, newestAt, knownIds, (list) => applyFilters(list, source, { ...filters, bucket: null })),
  );

  const statusText = $derived(
    loading === 'period' ? m.lgj_loading_sr() : loading === 'more' ? m.lgj_loading_sr() : m.lgj_status_results({ n: activity?.total ?? entries.length }),
  );

  let captureOff = $state(false);
  $effect(() => {
    if (source !== 'audit') return;
    void fetchAuditConfig()
      .then((r) => (captureOff = r?.config?.enabled === false))
      .catch(() => {});
  });

  // ── Chargement ────────────────────────────────────────────────────────
  let seq = 0;
  let lastKey = '';
  let lastBucket: string | null = untrack(() => filters.bucket);
  let lastSource: LogFeedSource = untrack(() => source);

  async function loadAll() {
    const my = ++seq;
    loading = 'period';
    revealDays = 3;
    expanded = new Set();
    restFailed = false;
    teamEntries = null;
    try {
      const wantsBucket = filters.bucket;
      const [act, page] = await Promise.all([fetchLogActivity(baseQuery), wantsBucket ? Promise.resolve(null) : fetchLogEntries(baseQuery)]);
      if (my !== seq) return;
      activity = act;
      let first = page;
      if (wantsBucket) {
        const b = act.buckets.find((x) => x.key === wantsBucket);
        if (!b) {
          lastBucket = null;
          filters = { ...filters, bucket: null };
        }
        first = await fetchLogEntries({ ...baseQuery, window: b ? { from: b.from, to: b.to } : null });
        if (my !== seq) return;
      }
      entries = first?.entries ?? [];
      nextCursor = first?.nextCursor ?? null;
    } catch {
      if (my === seq) toast.error(m.lgj_load_failed());
    } finally {
      if (my === seq) loading = null;
    }
  }

  async function loadBucket() {
    const my = ++seq;
    loading = 'period';
    revealDays = 3;
    expanded = new Set();
    restFailed = false;
    try {
      const page = await fetchLogEntries(entryQuery);
      if (my !== seq) return;
      entries = page.entries;
      nextCursor = page.nextCursor;
    } catch {
      if (my === seq) toast.error(m.lgj_load_failed());
    } finally {
      if (my === seq) loading = null;
    }
  }

  async function moreDays() {
    if (loading) return;
    if (hiddenDays >= 2 || !nextCursor) {
      revealDays += 2;
      return;
    }
    const my = seq;
    loading = 'more';
    try {
      const page = await fetchLogEntries(entryQuery, nextCursor);
      if (my !== seq) return;
      entries = [...entries, ...page.entries];
      nextCursor = page.nextCursor;
      revealDays += 2;
    } catch {
      toast.error(m.lgj_load_failed());
    } finally {
      if (my === seq) loading = null;
    }
  }

  function noteMore() {
    if (allShown || hurryAsked) return;
    const now = Date.now();
    moreClicks.push(now);
    if (isExpandBurst(moreClicks, now)) hurryOpen = hurryAsked = true;
  }

  // Tout déployer : les pages restantes s'enchaînent, une par passage.
  // shortcut: arrêt à 3000 entrées (au-delà le bouton reste), virtualiser la liste si ça ne suffit plus.
  $effect(() => {
    if (!allShown || mode !== 'time' || loading || restFailed || !nextCursor || entries.length >= 3000) return;
    untrack(() => void loadRest());
  });

  async function loadRest() {
    const my = seq;
    loading = 'more';
    try {
      const page = await fetchLogEntries(entryQuery, nextCursor);
      if (my !== seq) return;
      entries = [...entries, ...page.entries];
      nextCursor = page.nextCursor;
    } catch {
      restFailed = true;
      toast.error(m.lgj_load_failed());
    } finally {
      if (my === seq) loading = null;
    }
  }

  $effect(() => {
    const key = JSON.stringify([source, period, filters.who, filters.mod, filters.chan, filters.q, filters.preset]);
    const bucket = filters.bucket;
    untrack(() => {
      if (source !== lastSource) {
        lastSource = source;
        lastKey = '';
        currentViewId = null;
        selectedId = null;
        if (hasActiveFilters(filters) || filters.bucket) {
          filters = { ...EMPTY_FILTERS };
          search = '';
          lastBucket = null;
          return; // le changement de filtres relance l'effet
        }
      }
      if (key !== lastKey) {
        lastKey = key;
        lastBucket = bucket;
        void loadAll();
      } else if (bucket !== lastBucket) {
        lastBucket = bucket;
        void loadBucket();
      }
    });
  });

  // La recherche attend la fin de la frappe avant de relancer le chargement.
  $effect(() => {
    const value = search;
    const t = setTimeout(() => {
      if (value.trim() !== filters.q) filters = { ...filters, q: value.trim() };
    }, 250);
    return () => clearTimeout(t);
  });

  // Vue « Par membre » : toutes les entrées de la période, pas seulement la première page.
  $effect(() => {
    if (mode !== 'team' || teamEntries || teamLoading) return;
    teamLoading = true;
    untrack(() => {
      void fetchAllLogEntries({ ...baseQuery, window: null }, 3000)
        .then((r) => (teamEntries = r.entries))
        .catch(() => toast.error(m.lgj_load_failed()))
        .finally(() => (teamLoading = false));
    });
  });

  // L'adresse suit la vue : copier le lien de l'onglet suffit à la partager.
  $effect(() => {
    const params = viewToParams(viewState);
    untrack(() => {
      const search = params.toString();
      const url = `${window.location.pathname}${search ? `?${search}` : ''}`;
      if (url !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(window.history.state, '', url);
    });
  });

  void fetchLogViews().then((r) => {
    views = r.views;
    sharing = r.shared;
  });
  const viewToken = untrack(() => initialViewToken);
  if (viewToken) {
    void fetchSharedLogView(viewToken).then((v) => {
      if (!v) return toast.error(m.lgj_view_not_found());
      applyView(v);
      if (!views.some((x) => x.id === v.id)) currentViewId = null;
    });
  }

  roleCardModal.onSeeActions = (role) => {
    onsource('staff');
    search = role.name;
    filters = { ...EMPTY_FILTERS, q: role.name };
    currentViewId = null;
  };
  roleCardModal.onOpenEntry = (id) => {
    selectedId = id;
  };
  onDestroy(() => {
    roleCardModal.onSeeActions = null;
    roleCardModal.onOpenEntry = null;
  });

  // ── Actions ───────────────────────────────────────────────────────────
  const setFilter = (patch: Partial<LogFilters>) => {
    filters = { ...filters, ...patch };
    selectedId = null;
  };
  const toggleIn = (key: 'who' | 'mod' | 'chan', value: string) =>
    setFilter({ [key]: filters[key].includes(value) ? filters[key].filter((x) => x !== value) : [...filters[key], value] });
  /** Depuis « Par membre » : une case garde la période ; la personne seule ouvre son historique sur 90 jours, le maximum. */
  function pickMember(who: string, bucket: string | null) {
    if (!bucket) period = { key: '90' };
    filters = { ...filters, who: [who], bucket };
    mode = 'time';
    selectedId = null;
  }
  function clearAll() {
    search = '';
    filters = { ...EMPTY_FILTERS };
    currentViewId = null;
    selectedId = null;
  }
  function changePeriod(next: LogPeriod) {
    period = next;
    filters = { ...filters, bucket: null };
    selectedId = null;
  }
  function applyView(v: LogSavedView) {
    period = v.period;
    search = v.filters.q;
    filters = { ...EMPTY_FILTERS, ...v.filters };
    currentViewId = v.id;
    selectedId = null;
    if (v.source !== source) onsource(v.source);
  }

  const baseUrl = () => `${window.location.origin}${window.location.pathname}`;
  async function copy(url: string, message: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.success(message);
    } catch {
      toast.error(m.lgj_copy_failed());
    }
  }
  const viewLink = (state: LogViewState) => {
    const p = viewToParams(state).toString();
    return `${baseUrl()}${p ? `?${p}` : ''}`;
  };
  const copyCurrentLink = () => copy(viewLink(viewState), m.lgj_link_copied());
  function reload() {
    clearRecords();
    lastKey = '';
    void loadAll();
    void dashboardStore.refresh();
  }
  // Sous 34rem de liste + 22rem de volet + l'écart, le volet passerait sous la liste : il s'ouvre en fenêtre.
  let rowWidth = $state(0);
  const stacked = $derived(rowWidth > 0 && rowWidth < 912);
  const filterCount = $derived(filters.who.length + filters.mod.length + filters.chan.length + (filters.preset !== 'all' ? 1 : 0));
  const copyViewLink = (v: LogSavedView) =>
    copy(v.shareToken ? `${baseUrl()}?view=${encodeURIComponent(v.shareToken)}` : viewLink({ source: v.source, period: v.period, filters: v.filters }), m.lgj_view_link_copied({ name: v.name }));
  function copyEntryLink(e: LogEntry) {
    const p = viewToParams(viewState);
    p.set('entry', e.id);
    void copy(`${baseUrl()}?${p}`, m.lgj_link_copied());
  }

  async function saveView(v: { name: string; visibility: 'me' | 'team' | 'link'; keepDay: boolean }) {
    saveBusy = true;
    try {
      const saved = await saveLogView({ name: v.name, visibility: sharing ? v.visibility : 'me', source, period, filters: { ...viewState.filters, bucket: v.keepDay ? filters.bucket : null } });
      views = [...views.filter((x) => x.id !== saved.id), saved];
      currentViewId = saved.id;
      saveOpen = false;
      toast.success(m.lgj_view_saved({ name: v.name }));
    } catch {
      toast.error(m.lgj_view_save_failed());
    } finally {
      saveBusy = false;
    }
  }
  async function updateView() {
    if (!currentView) return;
    try {
      const saved = await saveLogView({ name: currentView.name, visibility: currentView.visibility, source, period, filters: viewState.filters }, currentView.id);
      views = views.map((x) => (x.id === saved.id ? saved : x));
      toast.success(m.lgj_view_updated({ name: currentView.name }));
    } catch {
      toast.error(m.lgj_view_save_failed());
    }
  }

  function openExport(format: 'csv' | 'json', auto: boolean) {
    exportFormat = format;
    exportAuto = auto;
    exportOpen = true;
  }

  function transcribe(initial: TranscriptCreateInitial) {
    transcriptInitial = initial;
    transcriptOpen = true;
  }
  function transcribeFromView() {
    const times = entries.map((e) => new Date(e.at).getTime());
    transcribe(
      times.length
        ? { from: new Date(Math.min(...times)).toISOString(), to: new Date(Math.max(...times) + 1000).toISOString(), ...(filters.chan.length === 1 ? { channelId: filters.chan[0] } : {}) }
        : {},
    );
  }
  function transcribeAround(e: LogEntry) {
    const t = new Date(e.at).getTime();
    transcribe({
      from: new Date(t - 30 * 60_000).toISOString(),
      to: new Date(t + 30 * 60_000).toISOString(),
      ...(e.channelId ? { channelId: e.channelId } : {}),
      ...(e.actor.userId ? { memberId: e.actor.userId, memberName: e.actor.name } : {}),
    });
  }

  const chips = $derived([
    // Téléphone : les raccourcis vivent dans la feuille des filtres, l'actif doit rester visible.
    ...($isPhone && filters.preset !== 'all' ? [{ label: PRESET_LABEL[filters.preset]?.() ?? '', remove: () => setFilter({ preset: 'all' }) }] : []),
    ...filters.who.map((v) => ({ label: m.lgj_chip_who({ value: v }), remove: () => toggleIn('who', v) })),
    ...filters.mod.map((v) => ({ label: m.lgj_chip_module({ value: v }), remove: () => toggleIn('mod', v) })),
    ...filters.chan.map((v) => ({ label: m.lgj_chip_channel({ value: channelLabel(v) ?? v }), remove: () => toggleIn('chan', v) })),
    ...(search.trim() ? [{ label: `« ${search.trim()} »`, remove: () => { search = ''; filters = { ...filters, q: '' }; } }] : []),
  ]);
  const dayLabelForSave = $derived.by(() => {
    const b = activity?.buckets.find((x) => x.key === filters.bucket);
    return b ? new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(b.from) : null;
  });
  const saveContext = $derived([...chips.map((c) => c.label), !$isPhone && filters.preset !== 'all' ? PRESET_LABEL[filters.preset]?.() : ''].filter(Boolean).join(' · ') || m.lgj_no_filter());

  function onkeydown(event: KeyboardEvent) {
    if (!$isPhone && event.key === 'Escape' && selectedId && !event.defaultPrevented) selectedId = null;
  }
</script>

<svelte:window {onkeydown} />

    {#snippet detail(entry: LogEntry, inSheet: boolean)}
        <LogDetailPane
          {entry}
          {inSheet}
          {related}
          {channelLabel}
          canTranscribe={canWriteTranscripts}
          onclose={() => (selectedId = null)}
          onselect={(id) => (selectedId = id)}
          onfilter={(kind, value) => { if (kind === 'module') setFilter({ mod: [value] }); else setFilter({ who: [value] }); }}
          ontranscribe={transcribeAround}
          oncopylink={copyEntryLink}
          onopenrole={(id, name) => roleCardModal.show(id, { name })}
        />
    {/snippet}

{#snippet exportMenu()}
      <LogPopover bind:open={exportMenuOpen} label={m.lgj_export_menu()} align="end">
        {#snippet trigger({ toggle, open })}
          <button type="button" class={$isPhone ? ROUND : 'inline-flex h-10 items-center justify-center gap-2 rounded-full border border-outline-variant bg-surface-container-lowest px-4 text-sm font-semibold text-on-surface'} aria-haspopup="menu" aria-expanded={open} data-tip={m.lgj_export_tip()} data-tip-pos="bend" onclick={toggle}>
            <Papicon icon="download" size={16} /><span class={$isPhone ? 'sr-only' : ''}>{m.lgj_export()}</span>
          </button>
        {/snippet}
        {#snippet children({ close })}
          <div class="min-w-64">
            <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); openExport('csv', false); }}><Papicon icon="sliders-horizontal" size={16} /><span class="flex-1">{m.lgj_export_configure()}</span></button>
            {#if canWriteTranscripts}
              <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); transcribeFromView(); }}><Papicon icon="file-text" size={16} /><span class="flex-1">{m.lgj_export_transcript()}</span></button>
            {/if}
            <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); openExport('csv', true); }}><Papicon icon="download" size={16} /><span class="flex-1">{m.lgj_export_quick()}</span><span class="text-xs text-on-surface-variant">{m.lgj_export_quick_hint()}</span></button>
            <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); void copyCurrentLink(); }}><Papicon icon="link" size={16} /><span class="flex-1">{m.lgj_view_copy_link()}</span></button>
            {#if $isPhone}
              <button type="button" role="menuitem" class="lgj-item" onclick={() => { close(); reload(); }}><Papicon icon="refresh-cw" size={16} /><span class="flex-1">{m.common_refresh()}</span></button>
            {/if}
          </div>
        {/snippet}
      </LogPopover>
{/snippet}

{#snippet viewsMenu()}
  <LogViewsMenu
    {views}
    current={currentView}
    {dirty}
    {unsaved}
    onpick={applyView}
    oncopy={copyViewLink}
    onsave={() => (saveOpen = true)}
    onupdate={updateView}
    oncopycurrent={copyCurrentLink}
    onreset={clearAll}
  />
{/snippet}

{#snippet filterMenus(inline: boolean)}
  <LogFilterMenu {inline} label={m.lgj_filter_who()} tip={m.lgj_filter_who_tip()} options={withSelected(feedOptions.who, filters.who, (v) => v)} selected={filters.who} ontoggle={(v) => toggleIn('who', v)} />
  <LogFilterMenu {inline} label={source === 'automod' ? m.dam_col_rule() : m.lgj_filter_module()} tip={source === 'automod' ? m.dam_col_rule() : m.lgj_filter_module_tip()} options={withSelected(feedOptions.mod, filters.mod, (v) => v)} selected={filters.mod} ontoggle={(v) => toggleIn('mod', v)} />
  {#if source !== 'staff'}
    <LogFilterMenu {inline} label={m.lgj_filter_channel()} tip={m.lgj_filter_channel_tip()} options={withSelected(feedOptions.chan, filters.chan, (v) => channelLabel(v) ?? v)} selected={filters.chan} ontoggle={(v) => toggleIn('chan', v)} />
  {/if}
{/snippet}

{#snippet modeToggle()}
  <div class="lgj-views" role="group" aria-label={m.lgj_display_label()}>
    <button type="button" aria-pressed={mode === 'time'} aria-label={m.lgj_display_timeline()} data-tip={m.lgj_display_timeline()} data-tip-pos="b" onclick={() => (mode = 'time')}><Papicon icon="list" size={18} /></button>
    <button type="button" aria-pressed={mode === 'team'} aria-label={m.lgj_display_team()} data-tip={m.lgj_display_team()} data-tip-pos="b" onclick={() => (mode = 'team')}><Papicon icon="users" size={18} /></button>
  </div>
{/snippet}

<div class="flex flex-col gap-3.5">
  <p class="lgj-sr" role="status" aria-live="polite">{statusText}</p>

  {#if !$isPhone}
  <!-- Déplacés dans l'en-tête de la page ; le parent reste là pour que Svelte sache les retirer. -->
  <div class="contents">
    <div use:intoHeader={toolsSlot} class="flex flex-wrap items-center gap-2">
      {@render modeToggle()}
      {@render exportMenu()}
    </div>
  </div>
  {/if}

  <div class="relative flex flex-wrap items-center gap-2.5">
    {#if !$isPhone}{@render viewsMenu()}{/if}
    <div class="flex h-10 min-w-10 flex-1" bind:clientWidth={searchWidth}>
      <label class={['group flex h-10 cursor-text items-center rounded-full border border-outline-variant bg-surface-container-lowest focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary', searchCompact ? 'w-10 justify-center focus-within:absolute focus-within:inset-x-0 focus-within:z-20 focus-within:w-auto focus-within:justify-start focus-within:gap-2 focus-within:pl-3.5 focus-within:pr-2' : 'w-full gap-2 pl-3.5 pr-2']}>
        <Papicon icon="search" size={16} class="text-on-surface-variant" />
        <input type="search" class={['h-9 min-w-0 border-0 bg-transparent text-base md:text-sm font-medium focus-visible:outline-none', searchCompact ? 'w-0 p-0 opacity-0 group-focus-within:flex-1 group-focus-within:px-1 group-focus-within:opacity-100' : 'flex-1 px-1']} aria-label={m.lgj_search_label()} placeholder={m.lgj_search_ph()} bind:value={search} />
      </label>
    </div>
    {#if $isPhone}
      <button type="button" class={ROUND} aria-haspopup="dialog" aria-label={m.lgj_filters()} onclick={() => (filtersOpen = true)}>
        <Papicon icon="sliders-horizontal" size={18} />
        {#if filterCount}<span class="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-2xs font-bold text-on-primary">{filterCount}</span>{/if}
      </button>
      {@render exportMenu()}
      {#if canManageSettings}<a class={ROUND} href="/logs/settings" aria-label={m.lgj_settings()}><Papicon icon="settings" size={18} /></a>{/if}
    {:else}
      {@render filterMenus(false)}
    <LogSegmented
        label={m.lgj_presets_label()}
        value={filters.preset}
        onchange={(v) => setFilter({ preset: v })}
        options={PRESETS[source].map((p) => ({ value: p.id, label: PRESET_LABEL[p.id]() }))}
      />
    {/if}
  </div>

  {#if source === 'audit' && captureOff}
    <Callout variant="warning">{m.audit_disabled_notice()}</Callout>
  {/if}

  {#if chips.length}
    <div class="flex flex-wrap items-center gap-2">
      {#each chips as c (c.label)}
        <button type="button" class="inline-flex h-8 items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-lowest pl-3 pr-2 text-sm" aria-label={m.lgj_chip_remove({ label: c.label })} data-tip={m.lgj_chip_remove_tip()} data-tip-pos="b" onclick={c.remove}>
          {c.label}<Papicon icon="x" size={14} />
        </button>
      {/each}
      <button type="button" class="px-1.5 text-sm font-semibold text-primary" onclick={clearAll}>{m.lgj_clear_all()}</button>
    </div>
  {/if}

  <LogActivityStrip {period} {activity} selected={filters.bucket} unitSource={source} loading={loading === 'period'} onperiod={changePeriod} onselect={(key) => setFilter({ bucket: key })} extra={$isPhone ? modeToggle : undefined} />

  <div class="flex flex-wrap items-start gap-4" bind:clientWidth={rowWidth}>
    <div class="flex min-w-0 flex-[999_1_34rem] flex-col gap-2.5">
      {#if liveCount > 0 && mode === 'time'}
        <button type="button" class="lgj-arrive inline-flex h-10 items-center gap-2 self-center rounded-full bg-primary px-4 text-sm font-semibold text-on-primary" onclick={() => { lastKey = ''; void loadAll(); }}>
          <Papicon icon="arrow-up" size={16} />{liveCount === 1 ? m.lgj_new_one() : m.lgj_new_many({ n: liveCount })}
        </button>
      {/if}

      <LogPullMore enabled={$isPhone && mode === 'time' && canLoadMore && !loading && !selected} onmore={moreDays}>
      {#key `${source}:${mode}:${filters.preset}`}
      <div class="lgj-enter flex flex-col gap-2.5">
      {#if mode === 'team'}
        {#if teamEntries && activity}
          {#if teamEntries.length}
            <LogTeamGrid rows={teamRows(teamEntries, activity.buckets)} buckets={activity.buckets} granularity={activity.granularity} onpick={pickMember} />
          {:else}
            <div class="rounded-2xl border border-outline-variant bg-surface-container-lowest"><EmptyState icon="list" title={m.lgj_empty_title()} description={m.lg_no_events_hint()} reason="nothing-matches" /></div>
          {/if}
        {:else}
          <LogSkeleton rows={5} />
        {/if}
      {:else if loading === 'period'}
        <LogSkeleton />
      {:else}
        <div class="overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest">
          <LogTimeline
            groups={shownGroups}
            selectedId={selectedId}
            {expanded}
            expandAll={allShown}
            {channelLabel}
            unitSource={source}
            onselect={(id) => (selectedId = selectedId === id ? null : id)}
            onexpand={(key) => { expanded = new Set([...expanded, key]); noteMore(); }}
          />
          {#if entries.length === 0}
            <div class="flex flex-col items-center gap-3 px-4 py-12">
              <b class="text-on-surface">{m.lgj_empty_title()}</b>
              {#if hasActiveFilters(viewState.filters) || filters.bucket}<Button onclick={clearAll}>{m.lgj_clear_filters()}</Button>{:else}<p class="text-sm text-on-surface-variant">{m.lgj_empty_period()}</p>{/if}
            </div>
          {/if}
        </div>

        {#if loading === 'more'}<LogSkeleton />{/if}

        {#if canLoadMore}
          <Button variant="primary" class="my-1.5 self-center" disabled={!!loading} aria-busy={loading === 'more'} onclick={() => { noteMore(); void moreDays(); }}>
            {#if loading === 'more'}<span class="lgj-spin" aria-hidden="true"></span>{m.common_loading()}{:else}<Papicon icon="chevron-down" size={16} />{hiddenDays > 0 ? m.lgj_more_days({ n: hiddenDays }) : m.lgj_more_days_unknown()}{/if}
          </Button>
        {/if}

        {#if atEnd && (period.key === '7' || period.key === '30')}
          <div class="mb-1 mt-2 flex flex-col items-center gap-2">
            <span class="text-xs text-on-surface-variant">{m.lgj_end_note({ period: period.key === '7' ? m.lgj_period_7() : m.lgj_period_30() })}</span>
            <Button disabled={!!loading} onclick={() => changePeriod({ key: period.key === '7' ? '30' : '90' })}>
              <Papicon icon="calendar" size={16} />{period.key === '7' ? m.lgj_see_30() : m.lgj_see_90()}
            </Button>
          </div>
        {/if}
      {/if}
      </div>
      {/key}
      </LogPullMore>
    </div>

    {#if selected && !$isPhone && !stacked}
      <div class="min-w-0 flex-[1_1_22rem] self-stretch lg:max-w-[26rem]">{@render detail(selected, false)}</div>
    {/if}
  </div>
</div>

{#if $isPhone}
  <BottomSheet open={filtersOpen} title={m.lgj_filters()} onclose={() => (filtersOpen = false)}>
    <div class="lgj-sheet flex flex-col gap-1 pb-3">
      <div class="lgj-menu-title">{m.lgj_presets_label()}</div>
      <div class="flex flex-wrap gap-2 px-2.5">
        {#each PRESETS[source] as p (p.id)}
          <button type="button" aria-pressed={filters.preset === p.id} class="min-h-11 rounded-full border px-4 text-sm font-bold {filters.preset === p.id ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant text-on-surface'}" onclick={() => setFilter({ preset: p.id })}>{PRESET_LABEL[p.id]()}</button>
        {/each}
      </div>
      <div class="lgj-menu-title">{m.lgj_views_menu()}</div>
      <div class="px-2.5">{@render viewsMenu()}</div>
      {@render filterMenus(true)}
    </div>
    {#snippet footer()}
      <div class="flex gap-2">
        <Button onclick={clearAll}>{m.lgj_clear_all()}</Button>
        <Button variant="primary" class="flex-1" onclick={() => (filtersOpen = false)}>{m.lgj_see_results({ n: viewTotal })}</Button>
      </div>
    {/snippet}
  </BottomSheet>
  <BottomSheet open={!!selected} title={m.lgj_detail_label()} onclose={() => (selectedId = null)}>
    {#if selected}{@render detail(selected, true)}{/if}
  </BottomSheet>
{/if}

{#if stacked && !$isPhone}
  <Modal open={!!selected} title={m.lgj_detail_label()} onClose={() => (selectedId = null)}>
    {#if selected}{@render detail(selected, true)}{/if}
  </Modal>
{/if}

<Modal bind:open={hurryOpen} title={m.lgj_hurry_title()} size="sm">
  <p class="text-sm text-on-surface-variant">{m.lgj_hurry_text()}</p>
  <div class="mt-3 flex items-center justify-between gap-3">
    <span class="text-sm font-semibold text-on-surface">{m.lgj_expand_always()}</span>
    <ToggleSwitch checked={userPrefs.prefs.logsExpandAll} onToggle={(v: boolean) => userPrefs.set('logsExpandAll', v)} ariaLabel={m.lgj_expand_always()} />
  </div>
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button onclick={() => (hurryOpen = false)}>{m.common_close()}</Button>
      <Button variant="primary" onclick={() => { showAll = true; hurryOpen = false; }}>{m.lgj_hurry_all()}</Button>
    </div>
  {/snippet}
</Modal>

<LogSaveViewModal bind:open={saveOpen} context={saveContext} dayLabel={dayLabelForSave} {sharing} busy={saveBusy} onsave={saveView} />
<LogExportModal bind:open={exportOpen} query={entryQuery} viewCount={viewTotal} loaded={entries} {channelLabel} initialFormat={exportFormat} autoRun={exportAuto} />
{#if canWriteTranscripts}
  <TranscriptCreateModal bind:open={transcriptOpen} initial={transcriptInitial} oncreated={(id) => (transcriptViewId = id)} />
  <TranscriptViewer transcriptId={transcriptViewId} canWrite onclose={() => (transcriptViewId = null)} onopen={(id) => (transcriptViewId = id)} />
{/if}
