<!--
  Liste noire d'ouverture de tickets : qui ne peut plus en ouvrir, jusqu'à
  quand, et pourquoi. Onglet autonome de la page Tickets.
-->
<script lang="ts">
  import { modKey } from '../../platform';
  import { focusSearchOnShortcut } from '../../searchShortcut';
  import { m, dateLocale } from '../../i18n';
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { createAsyncActionState } from '../../asyncAction.svelte';
  import { dashboardFetch } from '../../api';
  import Papicon from '../Papicon.svelte';
  import MemberName from '../MemberName.svelte';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import Skeleton from '../Skeleton.svelte';
  import SearchSheet from '../mobile/SearchSheet.svelte';
  import { isPhone } from '../../stores/media.svelte';
  import { Button, EmptyState, Field, Modal, Segmented, StatTile, ToggleSwitch } from '../ui';
  import {
    DISCORD_ID,
    durationDays,
    entryTiming,
    expiresSoon,
    filterCounts,
    matchesFilter,
    matchesQuery,
    type BlacklistFilter,
    type TicketBlacklistEntry,
  } from './ticketBlacklistModel';

  /** Incrémenté par la page pour relire la liste. */
  const { refreshToken = 0 }: { refreshToken?: number } = $props();

  let entries = $state<TicketBlacklistEntry[]>([]);
  let loading = $state(false);
  let query = $state('');
  let searchOpen = $state(false);
  let filter = $state<BlacklistFilter>('all');
  let searchEl = $state<HTMLInputElement>();

  const counts = $derived(filterCounts(entries, query));
  const visible = $derived(entries.filter((e) => matchesFilter(e, filter) && matchesQuery(e, query)));
  const permanentCount = $derived(entries.filter((e) => !e.expiresAt).length);
  const soonCount = $derived(entries.filter((e) => expiresSoon(e)).length);

  const filterOptions = $derived<{ value: BlacklistFilter; label: string }[]>([
    { value: 'all', label: m.tkb2_filter_all() },
    { value: 'permanent', label: m.tkb2_filter_permanent() },
    { value: 'temporary', label: m.tkb2_filter_temporary() },
    { value: 'reopen', label: m.tkb2_filter_reopen() },
  ]);

  async function load() {
    if (!authStore.selectedGuildId) return;
    loading = true;
    try {
      const res = await dashboardFetch(`/tickets/blacklist`);
      if (!res.ok) throw new Error('load');
      const data = await res.json();
      entries = data.entries || [];
    } catch {
      toast.error(m.e1_tickets_bl_err_load());
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    void refreshToken;
    void load();
  });

  // ─── Recherche : Ctrl/Cmd + F la focalise, Échap l'efface, Entrée ouvre le premier résultat ───
  function onWindowKey(e: KeyboardEvent) {
    if (addOpen) return;
    focusSearchOnShortcut(e, searchEl);
  }

  function onSearchKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && query) {
      e.preventDefault();
      e.stopPropagation();
      query = '';
    } else if (e.key === 'Enter' && visible[0]) {
      void memberCaseModal.show(visible[0].userId, visible[0].username || visible[0].userId);
    }
  }

  // ─── Retrait ───
  async function remove(entry: TicketBlacklistEntry) {
    const name = entry.username || entry.userId;
    if (!(await confirmDialog.ask({
      title: m.e1_tickets_bl_remove_title(),
      description: m.e1_tickets_bl_remove_desc({ name }),
      confirmLabel: m.e1_tickets_bl_remove_confirm(),
    }))) return;
    try {
      const res = await dashboardFetch(`/tickets/blacklist/${entry.userId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('remove');
      entries = entries.filter((e) => e.id !== entry.id);
      toast.success(m.e1_tickets_bl_removed());
    } catch {
      toast.error(m.e1_tickets_bl_err_remove());
    }
  }

  // ─── Ajout ───
  type DurationChoice = 'day' | 'week' | 'month' | 'forever' | 'custom';

  let addOpen = $state(false);
  let pickedId = $state('');
  let pasteMode = $state(false);
  let pastedId = $state('');
  let duration = $state<DurationChoice>('week');
  let customDays = $state('14');
  let reason = $state('');
  let allowReopen = $state(false);
  let submitted = $state(false);
  const addAction = createAsyncActionState();

  const memberId = $derived((pasteMode ? pastedId : pickedId).trim());
  const idError = $derived(submitted && !DISCORD_ID.test(memberId) ? (pasteMode ? m.e1_tickets_bl_err_invalid_id() : m.tkb2_pick_member()) : '');
  const daysError = $derived(submitted && duration === 'custom' && durationDays('custom', customDays) === undefined ? m.tkb2_custom_invalid() : '');

  const durationOptions = $derived<{ value: DurationChoice; label: string }[]>([
    { value: 'day', label: m.tkb2_d_day() },
    { value: 'week', label: m.tkb2_d_week() },
    { value: 'month', label: m.tkb2_d_month() },
    { value: 'forever', label: m.tkb2_d_forever() },
    { value: 'custom', label: m.tkb2_d_custom() },
  ]);
  const reasonSuggestions = $derived([m.tkb2_r_spam(), m.tkb2_r_abuse(), m.tkb2_r_insults(), m.tkb2_r_ads()]);

  function openAdd() {
    pickedId = '';
    pastedId = '';
    pasteMode = false;
    duration = 'week';
    customDays = '14';
    reason = '';
    allowReopen = false;
    submitted = false;
    addAction.state.error = '';
    addOpen = true;
  }

  async function submitAdd() {
    submitted = true;
    const days = durationDays(duration, customDays);
    if (!DISCORD_ID.test(memberId) || days === undefined) return;
    const ok = await addAction.run(async () => {
      const res = await dashboardFetch(`/tickets/blacklist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: memberId, reason: reason.trim() || null, durationDays: days, allowReopen }),
      });
      if (!res.ok) throw new Error('add');
      return true;
    }, { successMessage: m.e1_tickets_bl_added(), failureMessage: m.e1_tickets_bl_err_add() });
    if (ok) {
      addOpen = false;
      await load();
    }
  }

  function timeLeft(entry: TicketBlacklistEntry) {
    const t = entryTiming(entry);
    if (t.permanent) return '';
    return t.days > 1 ? m.tkb2_days_left({ n: t.days }) : m.tkb2_hours_left({ n: t.hours });
  }

  function openAuthor(tag: string) {
    void memberCaseModal.show('', tag);
  }
</script>

<svelte:window onkeydown={onWindowKey} />

<div class="w-full space-y-4">
  <!-- Chiffres clés -->
  <div class="hidden sm:grid grid-cols-3 gap-3">
    <StatTile icon="UserCross" tone="bg-error/10 text-on-error-container" value={entries.length} label={m.tkb2_stat_blocked()} />
    <StatTile icon="Lock" tone="bg-primary/10 text-primary" value={permanentCount} label={m.tkb2_stat_permanent()} />
    <StatTile icon="Clock" tone="bg-warning/10 text-on-warning-container" value={soonCount} label={m.tkb2_stat_soon()} />
  </div>
  <!-- Téléphone : une seule carte, trois chiffres sur une ligne -->
  <div class="sm:hidden grid grid-cols-[repeat(3,minmax(0,1fr))] divide-x divide-outline-variant/40 rounded-2xl bg-surface-container-low py-3">
    {#each [[entries.length, m.tkb2_stat_blocked()], [permanentCount, m.tkb2_stat_permanent()], [soonCount, m.tkb2_stat_soon()]] as [value, label] (label)}
      <div class="px-3 min-w-0">
        <div class="text-lg font-semibold leading-none">{value}</div>
        <div class="mt-1 text-[11px] leading-tight text-on-surface-variant">{label}</div>
      </div>
    {/each}
  </div>

  <!-- Barre d'outils : recherche, filtre, ajout -->
  <div class="flex flex-wrap items-center gap-2.5">
    <div class="relative flex-1 basis-64 min-w-48">
      <Papicon icon="search" size={15} class="absolute left-3.5 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
      <input
        bind:this={searchEl}
        bind:value={query}
        onkeydown={onSearchKey}
        readonly={$isPhone}
        onclick={() => { if ($isPhone) searchOpen = true; }}
        type="search"
        aria-label={m.tkb2_search_label()}
        aria-keyshortcuts="/"
        placeholder={m.tkb2_search_ph()}
        class="input h-10 rounded-full pl-10 pr-20 [&::-webkit-search-cancel-button]:appearance-none"
      />
      {#if query}
        <span class="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          <kbd class="kbd-key hidden lg:inline-flex">Esc</kbd>
          <button
            type="button"
            class="grid size-6 place-items-center rounded-full bg-surface-container-high text-on-surface-variant hover:text-on-surface transition-colors"
            aria-label={m.common_clear_search()}
            onclick={() => { query = ''; searchEl?.focus(); }}
          ><Papicon icon="x" size={12} /></button>
        </span>
      {:else}
        <kbd class="kbd-key pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 lg:inline-flex" title={m.tkb2_search_hint({ key: `${modKey} F` })}>{modKey} F</kbd>
      {/if}
    </div>

    <select class="input h-10 w-auto min-w-44 rounded-full" aria-label={m.tkb2_filter_label()} bind:value={filter}>
      {#each filterOptions as option (option.value)}
        <option value={option.value}>{option.label} ({counts[option.value]})</option>
      {/each}
    </select>

    <Button variant="primary" icon="plus" onclick={openAdd}>{m.tkb2_add()}</Button>
  </div>

  <!-- Liste -->
  <div class="rounded-xl border border-outline-variant/10 bg-surface-container-low/40 overflow-hidden">
    {#if loading && entries.length === 0}
      <div class="divide-y divide-outline-variant/10" role="status" aria-busy="true" aria-label={m.e1_tickets_bl_loading()}>
        {#each [0, 1, 2] as i (i)}
          <div class="flex items-center gap-3 p-3.5">
            <Skeleton circle width="w-11" height="h-11" />
            <div class="flex-1 space-y-2"><Skeleton width="w-1/3" height="h-3.5" /><Skeleton width="w-3/5" height="h-3" /></div>
            <Skeleton width="w-24" height="h-7" rounded="rounded-full" />
          </div>
        {/each}
      </div>
    {:else if entries.length === 0}
      <EmptyState icon="shield" title={m.e1_tickets_bl_empty()} description={m.tkb2_empty_hint()} reason="accumulating" />
    {:else if visible.length === 0}
      <EmptyState
        icon="search"
        title={query.trim() ? m.tkb2_no_results({ q: query.trim() }) : m.tkb2_no_filter_results()}
        reason="nothing-matches"
        actionLabel={m.common_clear_search()}
        actionIcon="x"
        onAction={() => { query = ''; filter = 'all'; }}
      />
    {:else}
      {@render entryRows()}
    {/if}
  </div>
</div>

{#snippet entryRows()}
  <ul class="divide-y divide-outline-variant/10">
    {#each visible as entry (entry.id)}
      {@const timing = entryTiming(entry)}
      <li class="flex flex-wrap items-center gap-x-3.5 gap-y-2 p-3.5 motion-safe:animate-in motion-safe:fade-in">
        {#if entry.avatarUrl}
          <img src={entry.avatarUrl} alt="" class="size-11 shrink-0 rounded-full object-cover" />
        {:else}
          <div class="grid size-11 shrink-0 place-items-center rounded-full bg-surface-container text-primary font-semibold">
            {(entry.username || '?').charAt(0).toUpperCase()}
          </div>
        {/if}

        <div class="min-w-0 flex-1 basis-56">
          <p class="truncate text-sm font-semibold text-on-surface"><MemberName userId={entry.userId} name={entry.username} prefix="@" /></p>
          <p class="truncate text-xs text-on-surface-variant">{entry.reason || m.e1_tickets_bl_no_reason()}</p>
          <p class="mt-0.5 truncate text-2xs text-on-surface-variant">
            {#if entry.addedByTag}
              {m.tkb2_added_by()}
              {#if memberCaseModal.canOpen}
                <button type="button" class="font-semibold text-on-surface-variant hover:text-primary transition-colors" onclick={() => openAuthor(entry.addedByTag ?? '')}>{entry.addedByTag}</button>
              {:else}
                <span class="font-semibold">{entry.addedByTag}</span>
              {/if}
              ·
            {/if}
            {m.tkb2_added_on({ date: new Date(entry.createdAt).toLocaleDateString(dateLocale()) })}
          </p>
        </div>

        <div class="flex w-full items-center gap-2 sm:w-auto sm:flex-wrap sm:justify-end">
          {#if entry.allowReopen}
            <span class="rounded-full border border-sky-500/20 bg-sky-500/10 px-2.5 py-0.5 text-2xs font-semibold text-on-info-container">{m.e1_tickets_bl_reopen_allowed()}</span>
          {/if}
          {#if timing.permanent}
            <span class="rounded-full border border-error/20 bg-error/10 px-2.5 py-0.5 text-2xs font-semibold text-on-error-container">{m.e1_tickets_bl_permanent()}</span>
          {:else}
            <div class="w-28" title={m.e1_tickets_bl_until({ date: new Date(entry.expiresAt ?? '').toLocaleString(dateLocale()) })}>
              <span class="block rounded-full border border-warning/20 bg-warning/10 px-2.5 py-0.5 text-center text-2xs font-semibold text-on-warning-container">{timeLeft(entry)}</span>
              <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-container-high" aria-hidden="true">
                <div class="h-full rounded-full bg-warning/70" style="width: {Math.round(timing.progress * 100)}%"></div>
              </div>
            </div>
          {/if}
          <Button size="sm" variant="secondary" class="ml-auto" aria-label={m.tkb2_remove_aria({ name: entry.username || entry.userId })} onclick={() => remove(entry)}>
            {m.e1_tickets_bl_remove_confirm()}
          </Button>
        </div>
      </li>
    {/each}
  </ul>
{/snippet}

{#if $isPhone}
  <SearchSheet open={searchOpen} title={m.tkb2_search_label()} {query} placeholder={m.tkb2_search_ph()} oninput={(value) => (query = value)} onclose={() => (searchOpen = false)}>
    {#if visible.length === 0}
      <p class="px-2 py-8 text-body-sm text-on-surface-variant">{query.trim() ? m.tkb2_no_results({ q: query.trim() }) : m.tkb2_no_filter_results()}</p>
    {:else}
      {@render entryRows()}
    {/if}
  </SearchSheet>
{/if}

<!-- Ajout d'un membre -->
<Modal bind:open={addOpen} title={m.tkb2_modal_title()} subtitle={m.tkb2_modal_subtitle()} size="md">
  <div class="space-y-5">
    <Field label={m.tkb2_member()} error={idError}>
      {#snippet children(id, describedBy)}
        {#if pasteMode}
          <input {id} aria-describedby={describedBy} class="input font-mono" inputmode="numeric" autocomplete="off" placeholder="123456789012345678" bind:value={pastedId} />
        {:else}
          <MemberSearchSelect {id} bind:value={pickedId} />
        {/if}
      {/snippet}
    </Field>
    <button
      type="button"
      class="-mt-3 text-xs font-semibold text-on-surface-variant hover:text-primary transition-colors"
      onclick={() => { pasteMode = !pasteMode; submitted = false; }}
    >{pasteMode ? m.tkb2_use_search() : m.tkb2_paste_id()}</button>

    <div class="space-y-1.5">
      <p class="text-sm font-medium text-on-surface">{m.tkb2_duration()}</p>
      <Segmented options={durationOptions} value={duration} onchange={(v) => (duration = v)} label={m.tkb2_duration()} stretch />
      {#if duration === 'custom'}
        <Field label={m.tkb2_custom_days()} error={daysError}>
          {#snippet children(id, describedBy)}
            <input {id} aria-describedby={describedBy} class="input w-32" type="number" min="1" max="3650" inputmode="numeric" bind:value={customDays} />
          {/snippet}
        </Field>
      {/if}
    </div>

    <Field label={m.tkb2_reason()}>
      {#snippet children(id)}
        <div class="space-y-2">
          <div class="flex flex-wrap gap-1.5">
            {#each reasonSuggestions as suggestion (suggestion)}
              <button
                type="button"
                class="rounded-full border px-3 py-1 text-xs font-medium transition-colors {reason === suggestion ? 'border-primary/40 bg-primary/10 text-primary' : 'border-outline-variant/20 text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
                aria-pressed={reason === suggestion}
                onclick={() => (reason = reason === suggestion ? '' : suggestion)}
              >{suggestion}</button>
            {/each}
          </div>
          <input {id} class="input" maxlength="200" placeholder={m.tkb2_reason_ph()} bind:value={reason} />
        </div>
      {/snippet}
    </Field>

    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <p class="text-sm font-medium text-on-surface">{m.e1_tickets_bl_allow_reopen()}</p>
        <p class="text-xs text-on-surface-variant">{m.tkb2_reopen_hint()}</p>
      </div>
      <ToggleSwitch checked={allowReopen} onToggle={(v) => (allowReopen = v)} ariaLabel={m.e1_tickets_bl_allow_reopen()} />
    </div>

    {#if addAction.state.error}
      <p class="text-xs text-error" role="alert">{addAction.state.error}</p>
    {/if}
  </div>

  {#snippet footer()}
    <Button variant="ghost" onclick={() => (addOpen = false)}>{m.common_cancel()}</Button>
    <Button variant="primary" icon="user-minus" loading={addAction.state.loading} onclick={submitAdd}>
      {addAction.state.loading ? m.e1_tickets_bl_adding() : m.e1_tickets_bl_add()}
    </Button>
  {/snippet}
</Modal>
