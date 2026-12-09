<!--
  Boîte de réception du support.

  Un seul sélecteur de vue (menu groupé File / À surveiller / Archives, feuille
  du bas sur téléphone), une recherche (`/` pour y aller, Échap pour l'effacer),
  puis des lignes légères à hauteur fixe : avatar et point de statut, nom,
  sujet, ancienneté. `j` / `k` parcourent la liste au clavier.
-->
<script lang="ts">
  import { modKey } from '../../platform';
  import { focusSearchOnShortcut } from '../../searchShortcut';
  import { onDestroy, onMount } from 'svelte';
  import Papicon from '../Papicon.svelte';
  import BottomSheet from '../mobile/BottomSheet.svelte';
  import { m } from '../../i18n';
  import { isPhone } from '../../stores/media.svelte';
  import type { InboxTicket, InboxView } from '../../api';

  const {
    tickets,
    view,
    counts,
    sort,
    loading = false,
    loadingMore = false,
    hasMore = false,
    selectedId = null,
    slaConfigured = false,
    onview,
    onsearch,
    onsort,
    onselect,
    onloadmore,
  }: {
    tickets: InboxTicket[];
    view: InboxView;
    counts: Partial<Record<InboxView, number>>;
    sort: 'newest' | 'oldest';
    loading?: boolean;
    loadingMore?: boolean;
    hasMore?: boolean;
    selectedId?: string | null;
    slaConfigured?: boolean;
    onview: (view: InboxView) => void;
    onsearch: (query: string) => void;
    onsort: (sort: 'newest' | 'oldest') => void;
    onselect: (ticketId: string) => void;
    onloadmore: () => void;
  } = $props();

  type ViewEntry = { value: InboxView; label: string; count?: number };
  type ViewGroup = { title: string; entries: ViewEntry[] };

  const entry = (value: InboxView, label: string, count?: number): ViewEntry => ({ value, label, count });

  const groups: ViewGroup[] = $derived(
    [
      {
        title: m.tkt2_group_queue(),
        entries: [
          entry('open', m.th_view_open(), counts.open),
          entry('unassigned', m.th_view_unassigned(), counts.unassigned),
          entry('mine', m.th_view_mine(), counts.mine),
          entry('waiting_staff', m.th_view_waiting(), counts.waiting_staff),
        ],
      },
      {
        title: m.tkt2_group_watch(),
        entries: [
          ...(slaConfigured ? [entry('breached', m.th_view_breached(), counts.breached)] : []),
          ...((counts.pending ?? 0) > 0 || view === 'pending' ? [entry('pending', m.th_view_pending(), counts.pending)] : []),
        ],
      },
      {
        title: m.tkt2_group_archive(),
        entries: [entry('closed', m.th_view_closed()), entry('all', m.th_view_all())],
      },
    ].filter((group) => group.entries.length > 0),
  );

  const current = $derived(groups.flatMap((group) => group.entries).find((entry) => entry.value === view));

  // ── Sélecteur de vue ───────────────────────────────────
  let menuOpen = $state(false);
  let menuRoot = $state<HTMLDivElement | null>(null);

  function pickView(next: InboxView) {
    menuOpen = false;
    if (next !== view) onview(next);
  }

  // Téléphone : les vues sont des pastilles à faire défiler ; une pastille pleine glisse sous la vue choisie.
  let chipsRoot = $state<HTMLElement | null>(null);
  $effect(() => {
    void view;
    void counts;
    void groups;
    const root = chipsRoot;
    const on = root?.querySelector<HTMLElement>('[aria-checked="true"]');
    const pill = root?.querySelector<HTMLElement>('.inbox-chips__pill');
    if (!root || !on || !pill) return;
    pill.style.width = `${on.offsetWidth}px`;
    pill.style.transform = `translateX(${on.offsetLeft}px)`;
    root.scrollTo({ left: on.offsetLeft - 48, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });

  function onWindowPointer(event: PointerEvent) {
    if (menuOpen && menuRoot && !menuRoot.contains(event.target as Node)) menuOpen = false;
  }

  // ── Recherche, en différé ──────────────────────────────
  let query = $state('');
  let searchInput = $state<HTMLInputElement | null>(null);
  /** Téléphone : la recherche s'ouvre en plein écran, au-dessus de la boîte, clavier levé. */
  let searchOpen = $state(false);
  let sheetInput = $state<HTMLInputElement | null>(null);
  $effect(() => {
    if (searchOpen) sheetInput?.focus();
  });
  function pickFromSearch(id: string) {
    searchOpen = false;
    onselect(id);
  }
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  function updateQuery(value: string) {
    query = value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => onsearch(query.trim()), 300);
  }
  function clearQuery() {
    if (searchTimer) clearTimeout(searchTimer);
    query = '';
    onsearch('');
  }
  function onSearchKey(event: KeyboardEvent) {
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      clearQuery();
    } else if (event.key === 'Enter' && tickets[0]) {
      event.preventDefault();
      onselect(tickets[0].id);
    }
  }

  // ── Horloge des échéances ──────────────────────────────
  let now = $state(Date.now());
  let tick: ReturnType<typeof setInterval> | null = null;
  onMount(() => {
    tick = setInterval(() => (now = Date.now()), 30_000);
    window.addEventListener('keydown', onKeydown);
  });
  onDestroy(() => {
    if (tick) clearInterval(tick);
    if (searchTimer) clearTimeout(searchTimer);
    window.removeEventListener('keydown', onKeydown);
  });

  /** Ctrl/Cmd + F ouvre la recherche ; `j` / `k` (et Alt + flèches) parcourent la liste, hors saisie. */
  function onKeydown(event: KeyboardEvent) {
    if (focusSearchOnShortcut(event, searchInput)) return;
    const target = event.target as HTMLElement | null;
    if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
    if (event.ctrlKey || event.metaKey) return;
    const down = event.key === 'j' || (event.altKey && event.key === 'ArrowDown');
    const up = event.key === 'k' || (event.altKey && event.key === 'ArrowUp');
    if (!down && !up) return;
    if (tickets.length === 0) return;
    event.preventDefault();
    const index = tickets.findIndex((ticket) => ticket.id === selectedId);
    const next = index === -1 ? 0 : Math.min(tickets.length - 1, Math.max(0, index + (down ? 1 : -1)));
    onselect(tickets[next].id);
    document.getElementById(`inbox-row-${tickets[next].id}`)?.scrollIntoView({ block: 'nearest' });
  }

  function ago(iso: string | null): string {
    if (!iso) return '';
    const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
    if (minutes < 1) return m.th_now();
    if (minutes < 60) return m.th_min({ count: minutes });
    const hours = Math.round(minutes / 60);
    if (hours < 48) return m.th_hours({ count: hours });
    return m.th_days({ count: Math.round(hours / 24) });
  }

  /** Point de statut : la couleur dit où en est le ticket sans pill supplémentaire. */
  const STATUS_DOT: Record<string, string> = {
    OPEN: 'bg-success',
    CLAIMED: 'bg-warning',
    PENDING: 'bg-sky-400',
    QUEUED: 'bg-sky-400',
    CLOSED: 'bg-error',
    REJECTED: 'bg-error',
    ORPHANED: 'bg-orange-400',
    ARCHIVED: 'bg-on-surface-variant',
  };

  const STATUS_LABEL: Record<string, () => string> = {
    PENDING: m.e1_tickets_status_pending,
    QUEUED: m.e1_tickets_status_queued,
    OPEN: m.e1_tickets_status_open,
    CLAIMED: m.e1_tickets_status_claimed,
    CLOSED: m.e1_tickets_status_closed,
    ARCHIVED: m.e1_tickets_status_archived,
    REJECTED: m.e1_tickets_status_rejected,
    ORPHANED: m.e1_tickets_status_orphaned,
  };
  /** Teinte de la pastille de statut sur téléphone : la même que le point de la ligne. */
  const STATUS_PILL: Record<string, string> = {
    OPEN: 'inbox-pill--ok',
    CLAIMED: 'inbox-pill--warn',
    PENDING: 'inbox-pill--info',
    QUEUED: 'inbox-pill--info',
    CLOSED: 'inbox-pill--bad',
    REJECTED: 'inbox-pill--bad',
  };
  const isBreached = (ticket: InboxTicket) => ticket.sla.worst === 'breached';
  const subject = (ticket: InboxTicket) => [ticket.ticketTypeLabel, ticket.reason].filter(Boolean).join(' · ');
</script>

<svelte:window onpointerdown={onWindowPointer} />

{#snippet ticketRows(pick: (id: string) => void, prefix: string)}
  {#each tickets as ticket, index (ticket.id)}
    <button
      type="button"
      id={`${prefix}-${ticket.id}`}
      role="option"
      aria-selected={selectedId === ticket.id}
      class="inbox-row inbox-row--in {selectedId === ticket.id ? 'inbox-row--active' : ''}"
      style="--i: {Math.min(index, 8)};"
      onclick={() => pick(ticket.id)}
    >
      <span class="relative shrink-0">
        {#if ticket.userAvatar}
          <img src={ticket.userAvatar} alt="" class="w-9 h-9 rounded-full object-cover" />
        {:else}
          <span class="w-9 h-9 rounded-full bg-surface-container flex items-center justify-center text-body-sm font-semibold text-on-surface-variant">{ticket.username?.charAt(0).toUpperCase() || '?'}</span>
        {/if}
        <span class="inbox-dot {STATUS_DOT[ticket.status] ?? 'bg-on-surface-variant'}" title={m.tkt2_status_dot()}></span>
      </span>
      <span class="min-w-0 flex-1">
        <span class="flex items-baseline justify-between gap-2">
          <span class="text-body-sm font-semibold text-on-surface truncate">@{ticket.username}</span>
          <span class="text-2xs shrink-0 tabular-nums {isBreached(ticket) ? 'text-error font-semibold' : 'text-on-surface-variant'}" title={new Date(ticket.createdAt).toLocaleString()}>{ago(ticket.lastMemberMessageAt ?? ticket.createdAt)}</span>
        </span>
        <span class="block text-body-sm text-on-surface-variant truncate">{subject(ticket)}</span>
        {#if $isPhone}
          <span class="inbox-pills">
            <span class="inbox-pill {STATUS_PILL[ticket.status] ?? ''}">{STATUS_LABEL[ticket.status]?.() ?? ticket.status}</span>
            {#if isBreached(ticket)}<span class="inbox-pill inbox-pill--bad">{m.th_view_breached()}</span>{/if}
            {#if ticket.priority === 'URGENT'}<span class="inbox-pill inbox-pill--warn">{m.th_priority_urgent()}</span>
            {:else if ticket.priority === 'HIGH'}<span class="inbox-pill inbox-pill--warn">{m.th_priority_high()}</span>{/if}
          </span>
        {/if}
      </span>
    </button>
  {/each}
{/snippet}


<div class="flex flex-col h-full min-h-0">
  {#if $isPhone}
    <div class="inbox-chips" role="radiogroup" aria-label={m.th_views()} bind:this={chipsRoot}>
      <span class="inbox-chips__pill" aria-hidden="true"></span>
      {#each groups.flatMap((group) => group.entries) as chip (chip.value)}
        <button type="button" role="radio" aria-checked={chip.value === view} class="inbox-chip" onclick={() => pickView(chip.value)}>
          {chip.label}
          {#if chip.count !== undefined}<span class="tabular-nums opacity-70">{chip.count}</span>{/if}
        </button>
      {/each}
    </div>
  {:else}
  <div class="p-3 pb-2 relative" bind:this={menuRoot}>
    <button
      type="button"
      class="inbox-view"
      aria-haspopup="listbox"
      aria-expanded={menuOpen}
      aria-label={m.th_views()}
      onclick={() => (menuOpen = !menuOpen)}
    >
      <span class="flex items-center gap-2 min-w-0">
        <span class="truncate text-body-sm font-semibold text-on-surface">{current?.label ?? m.th_views()}</span>
        {#if current?.count !== undefined}<span class="text-body-sm tabular-nums text-on-surface-variant">{current.count}</span>{/if}
      </span>
      <Papicon icon="chevron-down" size={14} class="shrink-0 text-on-surface-variant transition-transform duration-150 {menuOpen ? 'rotate-180' : ''}" />
    </button>

    {#if menuOpen && !$isPhone}
      <div class="inbox-menu" role="listbox" aria-label={m.th_views()}>
        {#each groups as group (group.title)}
          <p class="px-3.5 pt-2.5 pb-1 text-2xs font-semibold text-on-surface-variant">{group.title}</p>
          {#each group.entries as entry (entry.value)}
            <button type="button" role="option" aria-selected={entry.value === view} class="inbox-menu__item" onclick={() => pickView(entry.value)}>
              <span class={entry.value === view ? 'font-semibold' : ''}>{entry.label}</span>
              <span class="flex items-center gap-2.5 text-on-surface-variant">
                {#if entry.count !== undefined}<span class="tabular-nums text-body-sm">{entry.count}</span>{/if}
                {#if entry.value === view}<Papicon icon="check" size={14} class="text-primary" />{/if}
              </span>
            </button>
          {/each}
        {/each}
      </div>
    {/if}
  </div>
  {/if}

  <div class="px-3 pb-2">
    <label class="relative block">
      <span class="sr-only">{m.th_search()}</span>
      <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-on-surface-variant"><Papicon icon="search" size={14} /></span>
      <input
        bind:this={searchInput}
        type="search"
        class="input w-full inbox-search"
        placeholder={m.th_search_placeholder()}
        aria-keyshortcuts="/"
        readonly={$isPhone}
        onclick={() => { if ($isPhone) searchOpen = true; }}
        value={query}
        oninput={(event) => updateQuery(event.currentTarget.value)}
        onkeydown={onSearchKey}
      />
      {#if query}
        <span class="absolute inset-y-0 right-2 flex items-center gap-1.5">
          <kbd class="kbd-key hidden lg:inline-flex">{m.tkt2_esc()}</kbd>
          <button type="button" class="inbox-clear" aria-label={m.tkt2_clear_search()} onclick={clearQuery}><Papicon icon="x" size={12} /></button>
        </span>
      {:else}
        <kbd class="kbd-key absolute right-3 top-1/2 -translate-y-1/2 hidden lg:inline-flex pointer-events-none" aria-hidden="true">{modKey} F</kbd>
      {/if}
    </label>
  </div>

  <div class="px-3.5 pb-2 flex items-center justify-between text-2xs text-on-surface-variant">
    <span class="tabular-nums">{m.tkt2_count({ count: tickets.length })}</span>
    <button type="button" class="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 -mr-1.5 hover:bg-surface-container hover:text-on-surface transition-colors" onclick={() => onsort(sort === 'oldest' ? 'newest' : 'oldest')}>
      {m.tkt2_sort({ mode: sort === 'oldest' ? m.tkt2_sort_oldest() : m.tkt2_sort_newest() })}
      <Papicon icon="chevron-down" size={11} />
    </button>
  </div>

  <div class="flex-1 overflow-y-auto border-t border-outline-variant/40" role="listbox" aria-label={m.th_views()}>
    {#if loading && tickets.length === 0}
      {#each Array(6) as _}
        <div class="inbox-row"><span class="w-9 h-9 rounded-full bg-surface-container animate-pulse"></span><span class="flex-1 space-y-2"><span class="block h-3 w-2/5 rounded-full bg-surface-container animate-pulse"></span><span class="block h-2.5 w-4/5 rounded-full bg-surface-container animate-pulse"></span></span></div>
      {/each}
    {:else if tickets.length === 0}
      <div class="flex flex-col items-start gap-1 px-4 py-8 text-on-surface-variant">
        <p class="text-body-sm font-medium text-on-surface">{view === 'open' || view === 'mine' || view === 'unassigned' || view === 'waiting_staff' || view === 'breached' ? m.th_empty_done() : m.th_empty()}</p>
        <p class="text-2xs">{m.th_empty_desc()}</p>
      </div>
    {:else}
      {@render ticketRows(onselect, 'inbox-row')}
      {#if hasMore}
        <button type="button" class="w-full py-3 text-xs text-on-surface-variant hover:bg-surface-container disabled:opacity-50" disabled={loadingMore} onclick={onloadmore}>
          {loadingMore ? m.e1_tickets_loading_more() : m.e1_tickets_load_more()}
        </button>
      {/if}
    {/if}
  </div>
</div>

{#if $isPhone}
  <BottomSheet open={searchOpen} immersive title={m.th_search()} onclose={() => (searchOpen = false)}>
    <div class="flex items-center gap-2 px-3 py-3 border-b border-outline-variant/40">
      <label class="relative block flex-1">
        <span class="sr-only">{m.th_search()}</span>
        <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-on-surface-variant"><Papicon icon="search" size={14} /></span>
        <input
          bind:this={sheetInput}
          type="search"
          class="input w-full inbox-search"
          placeholder={m.th_search_placeholder()}
          value={query}
          oninput={(event) => updateQuery(event.currentTarget.value)}
          onkeydown={onSearchKey}
        />
        {#if query}
          <button type="button" class="inbox-clear absolute inset-y-0 right-2 my-auto" aria-label={m.tkt2_clear_search()} onclick={clearQuery}><Papicon icon="x" size={12} /></button>
        {/if}
      </label>
      <button type="button" class="px-2 py-2 text-body-sm font-semibold text-on-surface" onclick={() => (searchOpen = false)}>{m.common_cancel()}</button>
    </div>
    <div role="listbox" aria-label={m.th_views()}>
      {#if tickets.length === 0 && !loading}
        <div class="flex flex-col items-start gap-1 px-4 py-8 text-on-surface-variant">
          <p class="text-body-sm font-medium text-on-surface">{m.th_empty()}</p>
          <p class="text-2xs">{m.th_empty_desc()}</p>
        </div>
      {:else}
        {@render ticketRows(pickFromSearch, 'search-row')}
      {/if}
    </div>
  </BottomSheet>
{/if}

<style>
  /* `.input` fixe son propre retrait gauche : sans cette règle, plus précise,
     le texte passait sous la loupe. */
  .inbox-search {
    padding-left: 2.25rem;
    padding-right: 4.25rem;
  }
  .inbox-chips {
    position: relative;
    display: flex;
    gap: 0.5rem;
    padding: 0.75rem;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .inbox-chips::-webkit-scrollbar {
    display: none;
  }
  .inbox-chips__pill {
    position: absolute;
    top: 0.75rem;
    left: 0;
    width: 0;
    height: 2.25rem;
    border-radius: 999px;
    background: var(--on-surface);
    pointer-events: none;
    transition: transform 360ms cubic-bezier(0.3, 1.35, 0.5, 1), width 300ms cubic-bezier(0.3, 1.35, 0.5, 1);
  }
  .inbox-chip {
    position: relative;
    z-index: 1;
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: 0.375rem;
    height: 2.25rem;
    padding: 0 0.875rem;
    border: 1px solid var(--outline-variant);
    border-radius: 999px;
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
    color: var(--on-surface-variant);
    transition: color 200ms ease, border-color 200ms ease;
  }
  .inbox-chip[aria-checked='true'] {
    border-color: transparent;
    color: var(--surface);
  }
  @media (prefers-reduced-motion: reduce) {
    .inbox-chips__pill {
      transition: none;
    }
  }
  .inbox-view {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
    height: 2.625rem;
    padding: 0 0.875rem;
    border: 1px solid var(--outline-variant);
    border-radius: 999px;
    background: var(--surface-container-low);
    transition: background-color 120ms ease, border-color 120ms ease;
  }
  .inbox-view:hover {
    background: var(--surface-container);
    border-color: var(--outline);
  }
  .inbox-menu {
    position: absolute;
    z-index: 20;
    inset-inline: 0.75rem;
    top: 3.5rem;
    padding: 0.375rem 0 0.5rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1rem;
    background: var(--surface-container-lowest);
    box-shadow: var(--glass-quiet-shadow);
    animation: inbox-pop 140ms ease-out;
  }
  .inbox-menu__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    width: 100%;
    min-height: 2.5rem;
    padding: 0.375rem 0.875rem;
    text-align: left;
    font-size: 0.875rem;
    color: var(--on-surface);
    transition: background-color 120ms ease;
  }
  .inbox-menu__item:hover {
    background: var(--surface-container);
  }
  .inbox-clear {
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 999px;
    background: var(--surface-container);
    color: var(--on-surface-variant);
  }
  .inbox-clear:hover {
    background: var(--surface-container-high);
    color: var(--on-surface);
  }
  /* Hauteur fixe : choisir un ticket ne fait jamais bouger la liste. */
  .inbox-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    margin-top: 0.375rem;
  }
  .inbox-pill {
    padding: 0.0625rem 0.5rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--on-surface) 8%, transparent);
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1.5;
    color: var(--on-surface-variant);
  }
  .inbox-pill--ok { background: color-mix(in srgb, var(--color-success) 15%, transparent); color: var(--color-success); }
  .inbox-pill--warn { background: color-mix(in srgb, var(--color-warning) 15%, transparent); color: var(--color-warning); }
  .inbox-pill--bad { background: color-mix(in srgb, var(--color-error) 15%, transparent); color: var(--color-error); }
  .inbox-pill--info { background: color-mix(in srgb, #38bdf8 15%, transparent); color: #7dd3fc; }
  .inbox-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    height: 4rem;
    flex-shrink: 0;
    padding: 0 0.875rem;
    text-align: left;
    transition: background-color 120ms ease;
  }
  /* Téléphone : la ligne grandit pour loger les pastilles. */
  @media (max-width: 767px) {
    .inbox-row {
      height: auto;
      min-height: 5.25rem;
      align-items: flex-start;
      padding-block: 0.75rem;
    }
  }
  .inbox-row + .inbox-row::before {
    content: '';
    position: absolute;
    inset: 0 0.875rem auto;
    height: 1px;
    background: color-mix(in srgb, var(--outline-variant) 70%, transparent);
  }
  .inbox-row:hover {
    background: var(--surface-container);
  }
  .inbox-row--active {
    background: color-mix(in srgb, var(--primary) 10%, transparent);
  }
  .inbox-row--in {
    animation: inbox-in 300ms ease-out both;
    animation-delay: calc(var(--i, 0) * 28ms);
  }
  .inbox-dot {
    position: absolute;
    right: -1px;
    bottom: -1px;
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 999px;
    border: 2px solid var(--surface-container-low);
  }
  @keyframes inbox-in {
    from { opacity: 0; transform: translateY(8px); }
  }
  @keyframes inbox-pop {
    from { opacity: 0; transform: translateY(-4px) scale(0.98); }
  }
  @media (prefers-reduced-motion: reduce) {
    .inbox-row--in,
    .inbox-menu {
      animation: none;
    }
  }
</style>
