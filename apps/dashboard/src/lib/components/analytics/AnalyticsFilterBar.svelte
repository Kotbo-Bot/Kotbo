<!--
  Filtres globaux de la page Analytics, ouverts depuis sa barre : la période et
  la comparaison d’un côté, le salon, le rôle, le staff et les bots de l’autre.
  Ces derniers ne valent que là où les données le permettent ; chaque bloc qui
  les ignore le dit.
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { Button, FilterPills, type FilterOption } from '../ui';
  import SearchableSelect from '../SearchableSelect.svelte';
  import { fetchAnalyticsFilterOptions, type AnalyticsFilterOptions } from '../../api';
  import { m } from '../../i18n';
  import { analyticsFilters as filters, type PeriodPreset } from './analyticsFilters.svelte';

  const { part }: { part: 'period' | 'scope' } = $props();

  let options = $state<AnalyticsFilterOptions | null>(null);

  onMount(async () => {
    options = await fetchAnalyticsFilterOptions().catch(() => null);
  });

  const periodOptions: FilterOption<PeriodPreset>[] = $derived([
    { value: '1' as PeriodPreset, label: m.an_period_24h() },
    { value: '7' as PeriodPreset, label: m.an_period_7d() },
    { value: '30' as PeriodPreset, label: m.an_period_30d() },
    { value: '90' as PeriodPreset, label: m.an_period_90d() },
    { value: '365' as PeriodPreset, label: m.an_period_365d() },
    { value: 'custom' as PeriodPreset, label: m.an_period_custom() },
  ].filter((option) => !filters.limitDays || (option.value !== 'custom' && Number(option.value) <= filters.limitDays)));

  const channelOptions = $derived(
    (options?.categories ?? []).flatMap((cat) => [
      ...(cat.id ? [{ id: cat.id, name: m.anx_filter_category_option({ name: cat.name ?? '' }), icon: 'folder' }] : []),
      ...cat.channels.map((c) => ({
        id: c.id,
        name: c.kind === 'voice' ? c.name : `#${c.name}`,
        icon: c.kind === 'voice' ? 'Microphone' : undefined,
      })),
    ]),
  );

  const roleOptions = $derived(
    (options?.roles ?? []).map((r) => ({
      id: r.id,
      name: m.anx_filter_role_option({ name: r.name, count: String(r.members) }),
      color: r.color === '#000000' ? null : r.color,
    })),
  );

  /** Filtres à choix courts : un second toucher sur le choix actif le retire. */
  const choices = $derived([
    {
      label: m.anx_filter_channel_type(),
      value: filters.channelType,
      set: (v: string | null) => (filters.channelType = v),
      options: [{ value: 'text', label: m.anx_filter_type_text() }, { value: 'voice', label: m.anx_filter_type_voice() }, { value: 'forum', label: m.anx_filter_type_forum() }],
    },
    {
      label: m.anx_filter_tenure(),
      value: filters.tenure,
      set: (v: string | null) => (filters.tenure = v),
      options: [{ value: '7d', label: m.anx_filter_tenure_7d() }, { value: '30d', label: m.anx_filter_tenure_30d() }, { value: '6m', label: m.anx_filter_tenure_6m() }, { value: 'older', label: m.anx_filter_tenure_older() }],
    },
    {
      label: m.anx_filter_tag(),
      value: filters.tag,
      set: (v: string | null) => (filters.tag = v),
      options: options?.tags?.length ? [...options.tags.map((t) => ({ value: t.tag, label: `${t.tag} (${t.members})` })), { value: 'none', label: m.anx_filter_tag_none() }] : [],
    },
  ]);
</script>

<div class="filter-bar">
  {#if part === 'period'}
  <div class="flex flex-wrap items-center gap-2">
    <FilterPills
      label={m.anx_filter_period_label()}
      options={periodOptions}
      value={filters.period}
      onchange={(v) => filters.setPeriod(v)}
    />
    <Button
      size="sm"
      variant={filters.compare ? 'primary' : 'secondary'}
      icon="GitCompare"
      aria-pressed={filters.compare}
      onclick={() => filters.toggleCompare()}
    >
      {m.anx_filter_compare()}
    </Button>
  </div>

  {#if filters.period === 'custom'}
    <div class="flex flex-wrap items-end gap-2">
      <label class="flex flex-col gap-1 text-2xs text-on-surface-variant">
        {m.anx_filter_from()}
        <input type="datetime-local" class="input" bind:value={filters.customStart} />
      </label>
      <label class="flex flex-col gap-1 text-2xs text-on-surface-variant">
        {m.anx_filter_to()}
        <input type="datetime-local" class="input" bind:value={filters.customEnd} />
      </label>
      <Button size="sm" variant="primary" onclick={() => filters.applyCustom()}>{m.an_apply()}</Button>
    </div>
  {/if}

  {/if}

  {#if filters.limitDays}
    <p class="text-body-sm text-on-surface-variant">
      {m.afb_free_limit({ days: filters.limitDays })}
      <a href="/billing" class="font-medium text-primary hover:underline">{m.afb_see_plus()}</a>
    </p>
  {:else if part === 'scope'}
  <div class="flex flex-col gap-3">
    <div class="filter-bar__select">
      <label for="filter-channel" class="sr-only">{m.anx_filter_channel_all()}</label>
      <SearchableSelect
        id="filter-channel"
        bind:value={filters.channel}
        options={channelOptions}
        placeholder={m.anx_filter_channel_all()}
        showId={false}
      />
    </div>
    <div class="filter-bar__select">
      <label for="filter-role" class="sr-only">{m.anx_filter_role_all()}</label>
      <SearchableSelect
        id="filter-role"
        bind:value={filters.role}
        options={roleOptions}
        placeholder={m.anx_filter_role_all()}
        showId={false}
      />
    </div>
    {#each choices as choice (choice.label)}
      {#if choice.options.length > 0}
        <div class="flex flex-col gap-1" role="group" aria-label={choice.label}>
          <span class="text-2xs font-semibold text-on-surface-variant">{choice.label}</span>
          <div class="flex flex-wrap gap-1.5">
            {#each choice.options as option (option.value)}
              <button type="button" class="filter-pill" aria-pressed={choice.value === option.value} onclick={() => choice.set(choice.value === option.value ? null : option.value)}>{option.label}</button>
            {/each}
          </div>
        </div>
      {/if}
    {/each}
    <label class="inline-flex items-center gap-2 text-body-sm text-on-surface">
      <input type="checkbox" class="h-4 w-4 rounded accent-primary" bind:checked={filters.excludeStaff} />
      {m.anx_filter_exclude_staff()}
    </label>
    <label class="inline-flex items-center gap-2 text-body-sm text-on-surface" title={m.anx_filter_bots_hint()}>
      <input type="checkbox" class="h-4 w-4 rounded accent-primary" bind:checked={filters.includeBots} />
      {m.anx_filter_include_bots()}
    </label>
    {#if filters.activeScopeFilters > 0}
      <Button size="sm" variant="ghost" icon="x" onclick={() => filters.clearScope()}>{m.anx_filter_clear()}</Button>
    {/if}
  </div>
  {/if}

</div>

<style>
  .filter-bar {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: min(18rem, calc(100vw - 2.25rem));
    max-height: 70vh;
  }

  .filter-bar__select {
    width: 100%;
  }

  @media (max-width: 639px) {
    .filter-bar {
      width: 100%;
    }
  }
</style>
