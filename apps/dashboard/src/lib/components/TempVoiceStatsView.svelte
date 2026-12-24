<script lang="ts">
  import { onMount } from 'svelte';
  import type { TempVoiceStats } from '@kotbo/shared';
  import { fetchTempVoiceStats } from '../api';
  import { m } from '../i18n';
  import BarList from './analytics/BarList.svelte';
  import KpiTile from './analytics/KpiTile.svelte';
  import TimeSeriesChart from './analytics/TimeSeriesChart.svelte';
  import UserDisplay from './UserDisplay.svelte';

  let stats = $state<TempVoiceStats | null>(null);
  let failed = $state(false);

  onMount(async () => {
    try {
      stats = await fetchTempVoiceStats();
    } catch (err) {
      console.error('Error fetching temp voice stats:', err);
      failed = true;
    }
  });

  const duration = (minutes: number) =>
    minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`;
  const day = (date: string) => `${date.slice(8)}/${date.slice(5, 7)}`;
</script>

<section class="bg-surface-container-low/30 border border-outline-variant/10 p-5 lg:p-6 rounded-xl space-y-6">
  {#if failed}
    <p role="alert" class="text-sm text-on-surface/70">{m.cm_tv_stats_error()}</p>
  {:else if !stats}
    <div class="h-40 animate-pulse rounded-lg bg-surface-container-low" aria-busy="true"></div>
  {:else}
    <p class="text-sm text-on-surface/70">{m.cm_tv_stats_period({ days: stats.days })}</p>
    <div class="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <KpiTile label={m.cm_tv_stats_created()} value={String(stats.created)} />
      <KpiTile label={m.cm_tv_stats_creators()} value={String(stats.creators)} />
      <KpiTile label={m.cm_tv_stats_avg()} value={stats.avgMinutes === null ? '-' : duration(stats.avgMinutes)} />
      <KpiTile label={m.cm_tv_stats_voice()} value={duration(stats.voiceMinutes)} />
    </div>

    {#if stats.created === 0}
      <p class="text-sm text-on-surface/70">{m.cm_tv_stats_empty()}</p>
    {:else}
      <div class="space-y-2">
        <h3 class="text-sm font-semibold">{m.cm_tv_stats_per_day()}</h3>
        <TimeSeriesChart
          labels={stats.perDay.map((d) => day(d.date))}
          mode="bar"
          main={{ label: m.cm_tv_stats_created(), values: stats.perDay.map((d) => d.count), color: 'var(--series-1)' }}
          height={220}
        />
      </div>
      <div class="grid md:grid-cols-2 gap-6">
        <div class="space-y-2">
          <h3 class="text-sm font-semibold">{m.cm_tv_stats_top()}</h3>
          <BarList items={stats.topCreators.map((c) => ({ id: c.id, label: '', value: c.count, name: c.name }))}>
            {#snippet leading(item)}
              <UserDisplay userId={item.id} name={item.name} size="sm" />
            {/snippet}
          </BarList>
        </div>
        <div class="space-y-2">
          <h3 class="text-sm font-semibold">{m.cm_tv_stats_categories()}</h3>
          <BarList items={stats.categories.map((c) => ({ id: c.name ?? '', label: c.name ?? m.cm_tv_stats_no_category(), value: c.count }))} />
        </div>
      </div>
    {/if}
  {/if}
</section>
