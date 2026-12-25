<!--
  Transcriptions des tickets fermés (et des /transcript) : recherche dans les noms
  de salon ET dans les messages, lecture sur place et, pour qui gère les réglages,
  suppression. Onglet autonome de la page Tickets.
-->
<script lang="ts">
  import { modKey } from '../../platform';
  import SearchSheet from '../mobile/SearchSheet.svelte';
  import { isPhone } from '../../stores/media.svelte';
  import { focusSearchOnShortcut } from '../../searchShortcut';
  import { onDestroy, onMount } from 'svelte';
  import { m, dateLocale } from '../../i18n';
  import { authStore } from '../../stores/auth.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { dashboardFetch, deleteTranscript, type TranscriptSummary } from '../../api';
  import { errorMessage } from '@kotbo/shared';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import TranscriptHits from './TranscriptHits.svelte';
  import TranscriptReader from './TranscriptReader.svelte';

  /** Incrémenté par la page (bouton Actualiser) pour relire la liste. */
  const { refreshToken = 0 }: { refreshToken?: number } = $props();

  const PAGE_SIZE = 50;
  /** Sous ce nombre de caractères, le serveur ne cherche que dans le nom du salon. */
  const CONTENT_MIN = 3;

  type TypeFilter = 'all' | 'ticket' | 'other';

  let transcripts = $state<TranscriptSummary[]>([]);
  let loading = $state(true);
  let loadingMore = $state(false);
  let hasMore = $state(false);
  let error = $state('');
  let query = $state('');
  let searchOpen = $state(false);
  // Lire une transcription ferme la feuille de recherche, sinon elle resterait dessus.
  $effect(() => {
    if (reading) searchOpen = false;
  });
  /** Recherche envoyée au serveur : la saisie, un peu après la dernière frappe. */
  let applied = $state('');
  let typeFilter = $state<TypeFilter>('all');
  let reading = $state<TranscriptSummary | null>(null);
  let searchInput = $state<HTMLInputElement | null>(null);
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let loadSeq = 0;

  // La page « Transcriptions » autonome a ete fondue dans cet onglet : il
  // reprend sa suppression, reservee a qui gere les reglages.
  const canDeleteTranscripts = $derived(dashboardStore.state.access?.canManageSettings === true);

  const isTicket = (t: TranscriptSummary) => /^(ticket|fermé|fermer)-/.test(t.channelName);
  const visible = $derived(transcripts.filter((t) => typeFilter === 'all' || (typeFilter === 'ticket') === isTicket(t)));
  const counts = $derived({ all: transcripts.length, ticket: transcripts.filter(isTicket).length, other: transcripts.filter((t) => !isTicket(t)).length });
  const contentSearch = $derived(applied.length >= CONTENT_MIN);

  async function load(reset: boolean) {
    if (!authStore.selectedGuildId) return;
    const seq = ++loadSeq;
    if (reset) {
      loading = true;
      error = '';
    } else {
      loadingMore = true;
    }
    try {
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(reset ? 0 : transcripts.length), includeTotal: 'false' });
      if (applied) params.set('q', applied);
      const res = await dashboardFetch(`/tickets/transcripts?${params}`);
      if (!res.ok) throw new Error(m.e1_tickets_err_load_transcripts());
      const data = await res.json();
      if (seq !== loadSeq) return;
      const incoming: TranscriptSummary[] = data.transcripts || [];
      transcripts = reset ? incoming : [...transcripts, ...incoming];
      hasMore = incoming.length === PAGE_SIZE;
    } catch (err) {
      if (seq === loadSeq) error = errorMessage(err) || m.common_error_occurred();
    } finally {
      if (seq === loadSeq) {
        loading = false;
        loadingMore = false;
      }
    }
  }

  function onInput(value: string) {
    query = value;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      applied = query.trim();
      void load(true);
    }, 300);
  }

  function clearSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    query = '';
    applied = '';
    void load(true);
  }

  function onSearchKey(event: KeyboardEvent) {
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      clearSearch();
    } else if (event.key === 'Enter' && visible[0]) {
      event.preventDefault();
      reading = visible[0];
    }
  }

  /** Ctrl/Cmd + F ouvre la recherche (comme la boîte de réception des tickets). */
  function onKeydown(event: KeyboardEvent) {
    focusSearchOnShortcut(event, searchInput);
  }

  onMount(() => window.addEventListener('keydown', onKeydown));
  onDestroy(() => {
    if (searchTimer) clearTimeout(searchTimer);
    window.removeEventListener('keydown', onKeydown);
  });

  async function removeTranscript(transcript: TranscriptSummary) {
    const confirmed = await confirmDialog.danger(
      m.e1_tickets_transcript_delete_title({ channel: transcript.channelName }),
      m.e1_tickets_transcript_delete_desc(),
      m.common_delete(),
    );
    if (!confirmed) return;
    if (await deleteTranscript(transcript.id)) {
      transcripts = transcripts.filter((t) => t.id !== transcript.id);
      if (reading?.id === transcript.id) reading = null;
    }
  }

  const day = (iso: string) => new Date(iso).toLocaleDateString(dateLocale());
  const period = (t: TranscriptSummary) => (t.startTime && t.endTime ? `${day(t.startTime)} → ${day(t.endTime)}` : '');

  $effect(() => {
    void refreshToken;
    void load(true);
  });
</script>

<div class="flex flex-col gap-3">
  <!-- Barre d'outils commune aux onglets : recherche, filtre, pas de boutons dispersés. -->
  <div class="flex flex-wrap items-center gap-2.5">
    <label class="relative block flex-1 basis-64">
      <span class="sr-only">{m.tkr2_search_label()}</span>
      <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
      <input
        bind:this={searchInput}
        type="search"
        class="input w-full pl-10 pr-20"
        placeholder={m.tkr2_search_ph()}
        aria-keyshortcuts="/"
        value={query}
        readonly={$isPhone}
        onclick={() => { if ($isPhone) searchOpen = true; }}
        oninput={(event) => onInput(event.currentTarget.value)}
        onkeydown={onSearchKey}
      />
      {#if query}
        <span class="absolute inset-y-0 right-2 flex items-center gap-1.5">
          <kbd class="kbd-key hidden lg:inline-flex">{m.tkr2_esc()}</kbd>
          <button type="button" class="flex size-6 items-center justify-center rounded-full bg-surface-container-high text-on-surface-variant hover:text-on-surface" aria-label={m.tkr2_clear()} onclick={clearSearch}><Papicon icon="x" size={12} /></button>
        </span>
      {:else}
        <kbd class="kbd-key pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 lg:inline-flex" aria-hidden="true">{modKey} F</kbd>
      {/if}
    </label>
    <select class="input w-auto min-w-40" aria-label={m.tkr2_type_label()} bind:value={typeFilter}>
      <option value="all">{m.tkr2_type_all({ count: counts.all })}</option>
      <option value="ticket">{m.tkr2_type_ticket({ count: counts.ticket })}</option>
      <option value="other">{m.tkr2_type_other({ count: counts.other })}</option>
    </select>
  </div>
  {#if contentSearch}
    <p class="text-2xs text-on-surface-variant">{m.tkr2_search_scope()}</p>
  {/if}

  <section class="overflow-hidden rounded-xl border border-outline-variant/40 bg-surface-container-low/40">
    {#if error}
      <div class="p-4"><Callout variant="danger">{error}</Callout></div>
    {:else if loading}
      <div class="divide-y divide-outline-variant/30" role="status" aria-label={m.common_loading()}>
        {#each Array(5) as _}
          <div class="flex items-center justify-between gap-4 px-4 py-3.5">
            <span class="flex items-center gap-3"><span class="size-9 rounded-xl bg-surface-container animate-pulse"></span><span class="block h-3 w-40 rounded-full bg-surface-container animate-pulse"></span></span>
            <span class="h-7 w-24 rounded-full bg-surface-container animate-pulse"></span>
          </div>
        {/each}
      </div>
    {:else if visible.length === 0}
      <div class="flex flex-col items-start gap-2 px-5 py-8">
        <Papicon icon="inbox" size={28} class="text-on-surface-variant" />
        {#if transcripts.length === 0 && !applied}
          <p class="text-sm font-semibold text-on-surface">{m.e1_tickets_transcripts_empty()}</p>
          <p class="text-xs text-on-surface-variant">{m.tkr2_empty_desc()}</p>
        {:else}
          <p class="text-sm font-semibold text-on-surface">{m.tkr2_no_results_title()}</p>
          <p class="text-xs text-on-surface-variant">{m.tkr2_no_results_desc()}</p>
          {#if applied}<Button size="sm" onclick={clearSearch}>{m.tkr2_clear()}</Button>{/if}
        {/if}
      </div>
    {:else}
      <div class="hidden md:grid md:grid-cols-[minmax(0,2.2fr)_7.5rem_minmax(0,1.4fr)_7rem_9rem] gap-4 border-b border-outline-variant/40 px-4 py-2.5 text-xs font-medium text-on-surface-variant">
        <span>{m.e1_tickets_th_channel()}</span>
        <span>{m.e1_tickets_th_type()}</span>
        <span>{m.e1_tickets_th_period()}</span>
        <span>{m.e1_tickets_th_generated()}</span>
        <span class="text-right">{m.e1_tickets_th_action()}</span>
      </div>
      {@render transcriptRows()}
      {#if hasMore}
        <div class="flex justify-center border-t border-outline-variant/30 p-3">
          <Button size="sm" loading={loadingMore} onclick={() => load(false)}>{m.tkr2_load_more()}</Button>
        </div>
      {/if}
    {/if}
  </section>
</div>

{#snippet transcriptRows()}
  <ul class="divide-y divide-outline-variant/30">
    {#each visible as t (t.id)}
      <li class="px-4 py-3 hover:bg-surface-container/40 transition-colors animate-in fade-in duration-200 motion-reduce:animate-none">
        <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 md:grid-cols-[minmax(0,2.2fr)_7.5rem_minmax(0,1.4fr)_7rem_9rem]">
          <button type="button" class="flex min-w-0 items-center gap-3 text-left" onclick={() => (reading = t)}>
            <span class="grid size-9 shrink-0 place-items-center rounded-xl bg-surface-container font-mono text-xs font-bold text-primary/80" aria-hidden="true">#</span>
            <span class="min-w-0">
              <span class="block truncate font-mono text-sm font-bold text-on-surface">#{t.channelName}</span>
            </span>
          </button>
          <span class="justify-self-end md:justify-self-start">
            {#if isTicket(t)}
              <span class="px-2 py-0.5 rounded-full text-2xs font-semibold uppercase bg-blue-500/10 text-blue-800 dark:text-blue-300 border border-blue-500/20">{m.e1_tickets_badge_ticket()}</span>
            {:else}
              <span class="px-2 py-0.5 rounded-full text-2xs font-semibold uppercase bg-success/10 text-on-success-container border border-success/20">/transcript</span>
            {/if}
          </span>
          <span class="col-start-1 text-xs text-on-surface-variant md:col-start-auto">
            {#if period(t)}{period(t)}{:else}<span class="italic text-on-surface-variant">{m.e1_tickets_period_all()}</span>{/if}
          </span>
          <span class="text-xs text-on-surface-variant justify-self-end md:justify-self-start">{day(t.createdAt)}</span>
          <span class="col-span-2 flex items-center gap-2 md:col-span-1 md:justify-end">
            <Button size="sm" onclick={() => (reading = t)}>{m.e1_tickets_view_btn()}</Button>
            {#if canDeleteTranscripts}
              <Button variant="danger" size="sm" icon="trash" aria-label={m.common_delete()} onclick={() => removeTranscript(t)} />
            {/if}
          </span>
        </div>
        {#if t.hits && contentSearch}
          <div class="mt-2.5">
            <TranscriptHits hits={t.hits} query={applied} channel={t.channelName} onopen={() => (reading = t)} />
          </div>
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#if $isPhone}
  <SearchSheet open={searchOpen} title={m.tkr2_search_label()} {query} placeholder={m.tkr2_search_ph()} oninput={onInput} onkeydown={onSearchKey} onclose={() => (searchOpen = false)}>
    {#if visible.length === 0}
      <p class="px-2 py-8 text-body-sm text-on-surface-variant">{loading ? m.common_loading() : m.tkr2_no_results_title()}</p>
    {:else}
      {@render transcriptRows()}
    {/if}
  </SearchSheet>
{/if}

<TranscriptReader
  transcript={reading}
  query={contentSearch ? applied : ''}
  canDelete={canDeleteTranscripts}
  onclose={() => (reading = null)}
  ondelete={removeTranscript}
/>
