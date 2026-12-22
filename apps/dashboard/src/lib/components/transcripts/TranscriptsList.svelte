<!--
  Onglet « Transcriptions » de la page Logs : toutes les transcriptions du
  serveur (messages, tickets, logs), filtrables par type, dates et recherche.
-->
<script lang="ts">
  import { dateLocale, m } from '../../i18n';
  import { isPhone } from '../../stores/media.svelte';
  import { fetchTranscriptItems, type TranscriptItem } from '../../api';
  import { fromLocalInput } from '../../transcripts/entries';
  import { Button, Callout, EmptyState, ListGroup, ListRow } from '../ui';
  import Papicon from '../Papicon.svelte';
  import LogsTranscriptButton from './LogsTranscriptButton.svelte';
  import TranscriptViewer from './TranscriptViewer.svelte';

  const { canWrite = false }: { canWrite?: boolean } = $props();

  const PAGE_SIZE = 30;
  const KINDS = ['all', 'logs', 'messages', 'ticket'] as const;

  let items = $state<TranscriptItem[]>([]);
  let total = $state(0);
  let loading = $state(true);
  let loadingMore = $state(false);
  let failed = $state(false);
  let kind = $state<(typeof KINDS)[number]>('all');
  let query = $state('');
  let applied = $state('');
  let from = $state('');
  let to = $state('');
  let openId = $state<string | null>(null);
  // Téléphone : type et dates se déplient à la demande, la liste d'abord.
  let showFilters = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seq = 0;

  const kindLabel = (k: string) => ({ all: m.tl_kind_all(), logs: m.tl_kind_logs(), messages: m.tl_kind_messages(), ticket: m.tl_kind_ticket() } as Record<string, string>)[k] ?? k;
  const hasFilters = $derived(kind !== 'all' || !!applied || !!from || !!to);

  async function load(reset: boolean) {
    const mine = ++seq;
    if (reset) { loading = true; failed = false; } else loadingMore = true;
    try {
      const result = await fetchTranscriptItems({
        kind: kind === 'all' ? undefined : kind,
        q: applied || undefined,
        from: fromLocalInput(from) || undefined,
        to: fromLocalInput(to) || undefined,
        limit: PAGE_SIZE,
        offset: reset ? 0 : items.length,
      });
      if (mine !== seq) return;
      items = reset ? result.items : [...items, ...result.items];
      total = result.total;
    } catch {
      if (mine === seq) failed = true;
    } finally {
      if (mine === seq) { loading = false; loadingMore = false; }
    }
  }

  // Tout changement de filtre relit la liste ; la recherche attend la fin de la frappe.
  $effect(() => {
    void kind; void applied; void from; void to;
    void load(true);
  });

  function onInput(value: string) {
    query = value;
    clearTimeout(timer);
    timer = setTimeout(() => (applied = query.trim()), 300);
  }

  function reset() {
    clearTimeout(timer);
    kind = 'all';
    query = '';
    applied = '';
    from = '';
    to = '';
  }

  const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '');
  const describe = (item: TranscriptItem) =>
    [
      item.channelName ? `#${item.channelName}` : '',
      item.startTime && item.endTime ? `${day(item.startTime)} → ${day(item.endTime)}` : day(item.createdAt),
      m.tl_entry_count({ count: item.messageCount }),
    ].filter(Boolean).join(' · ');
</script>

<div class="flex flex-col gap-3">
  <div class="flex flex-wrap items-end gap-2.5">
    <label class="relative block flex-1 basis-56">
      <span class="sr-only">{m.tl_search_label()}</span>
      <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
      <input type="search" class="input w-full pl-10" placeholder={m.tl_search_ph()} value={query} oninput={(e) => onInput(e.currentTarget.value)} />
    </label>
    {#if $isPhone}
      <button type="button" class="relative flex h-11 w-11 flex-none items-center justify-center rounded-full border border-outline-variant bg-surface-container-lowest text-on-surface" aria-expanded={showFilters} aria-label={m.lgj_filters()} onclick={() => (showFilters = !showFilters)}>
        <Papicon icon="sliders-horizontal" size={18} />
        {#if kind !== 'all' || from || to}<span class="absolute right-0.5 top-0.5 h-2 w-2 rounded-full bg-primary"></span>{/if}
      </button>
    {/if}
    <div class={$isPhone && !showFilters ? 'hidden' : 'contents'}>
    <label class="flex flex-col gap-1 text-xs text-on-surface-variant">
      <span>{m.tl_kind_label()}</span>
      <select class="input w-auto min-w-36" bind:value={kind}>
        {#each KINDS as k (k)}<option value={k}>{kindLabel(k)}</option>{/each}
      </select>
    </label>
    <label class="flex flex-col gap-1 text-xs text-on-surface-variant">
      <span>{m.tl_from()}</span>
      <input type="datetime-local" class="input" bind:value={from} />
    </label>
    <label class="flex flex-col gap-1 text-xs text-on-surface-variant">
      <span>{m.tl_to()}</span>
      <input type="datetime-local" class="input" bind:value={to} />
    </label>
    </div>
    {#if hasFilters}<Button variant="ghost" size="sm" icon="rotate-ccw" onclick={reset}>{m.common_reset()}</Button>{/if}
    {#if canWrite}
      <LogsTranscriptButton variant="primary" label={m.tl_create_btn()} oncreated={() => load(true)} />
    {/if}
  </div>

  <p class="text-xs tabular-nums text-on-surface-variant" role="status" aria-live="polite">
    {#if !loading && !failed}{total === 1 ? m.tls_list_count_one() : m.tls_list_count({ count: total })}{/if}
  </p>

  {#if failed}
    <Callout variant="danger">{m.tl_err_load_list()} <Button size="sm" onclick={() => load(true)}>{m.common_retry()}</Button></Callout>
  {:else if loading}
    <div class="space-y-2" role="status" aria-label={m.common_loading()}>
      {#each [0, 1, 2, 3] as i (i)}<div class="h-14 animate-pulse rounded-xl bg-surface-container"></div>{/each}
    </div>
  {:else if items.length === 0}
    <EmptyState
      icon="file-text"
      title={hasFilters ? m.tls_list_none() : m.tl_empty_title()}
      description={hasFilters ? m.tkr2_no_results_desc() : m.tl_empty_desc()}
      reason={hasFilters ? 'nothing-matches' : canWrite ? 'accumulating' : 'read-only'}
    />
  {:else}
    <ListGroup footer={m.tl_list_total({ shown: items.length, total })}>
      {#each items as item (item.id)}
        <ListRow label={item.title || m.tl_untitled()} description={describe(item)} onclick={() => (openId = item.id)}>
          <span class="badge badge-neutral">{kindLabel(item.kind)}</span>
          {#if item.shared}<span class="badge badge-info">{m.tl_shared_badge()}</span>{/if}
        </ListRow>
      {/each}
    </ListGroup>
    {#if items.length < total}
      <div class="flex justify-center"><Button size="sm" loading={loadingMore} onclick={() => load(false)}>{m.tkr2_load_more()}</Button></div>
    {/if}
  {/if}
</div>

<TranscriptViewer
  transcriptId={openId}
  {canWrite}
  onclose={() => (openId = null)}
  onchanged={() => load(true)}
  onopen={(id) => (openId = id)}
/>
