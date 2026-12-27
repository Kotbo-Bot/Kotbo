<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchMarketStats, type MarketStats } from '../../api';
  import { marketCoins, marketItemLabel, marketNumber, type OpenMember } from '../../marketplace/marketLabels';
  import { dateLocale, m } from '../../i18n';
  import BarChart from '../BarChart.svelte';
  import EmptyState from '../EmptyState.svelte';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import { Segmented, StatTile } from '../ui';
  import MarketMember from './MarketMember.svelte';

  const { onOpenMember }: { onOpenMember: OpenMember } = $props();

  type Period = '7' | '30';
  let period = $state<Period>('7');
  let loading = $state(true);
  let stats = $state<MarketStats | null>(null);
  let request = 0;

  // Les jours sont découpés en UTC par le bot : les lire dans un autre fuseau décalerait les dates.
  const days = $derived((stats?.daily ?? []).map((day) => ({
    label: new Date(day.date).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    value: day.volume,
  })));

  async function load() {
    const current = ++request;
    loading = true;
    const data = await fetchMarketStats(Number(period)).catch(() => null);
    if (current !== request) return;
    stats = data;
    loading = false;
  }

  function trendLabel(percent: number | null): string {
    if (percent === null) return m.mar_trend_new();
    return m.mar_trend({ percent: `${percent > 0 ? '+' : ''}${marketNumber(percent)}` });
  }

  onMount(load);
</script>

{#snippet heading(icon: string, title: string, description: string)}
  <div class="border-b border-outline-variant/15 pb-3">
    <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon {icon} size={18} /> {title}</h3>
    <p class="text-xs text-on-surface-variant mt-1">{description}</p>
  </div>
{/snippet}

<div class="space-y-6">
  <Segmented
    label={m.mar_period()}
    value={period}
    options={[{ value: '7', label: m.mar_period_days({ days: 7 }) }, { value: '30', label: m.mar_period_days({ days: 30 }) }]}
    onchange={(next) => { period = next; void load(); }}
  />

  {#if loading && !stats}
    <Skeleton height="320px" />
  {:else if !stats}
    <EmptyState icon="alert-triangle" title={m.mar_load_error()} actionLabel={m.common_retry()} onAction={load} />
  {:else}
    {#if stats.truncated}<p class="text-xs text-on-surface-variant">{m.mar_stats_truncated({ count: marketNumber(stats.sales) })}</p>{/if}
    <div class="grid grid-cols-1 sm:grid-cols-3 gap-4" aria-busy={loading}>
      <StatTile icon="shopping-bag" tone="bg-primary/10 text-primary" value={marketNumber(stats.sales)} label={m.mar_stat_sales()} />
      <StatTile icon="trending-up" tone="bg-warning/10 text-on-warning-container" value={marketNumber(stats.volume)} label={m.mar_stat_volume()} />
      <StatTile icon="dollar-sign" tone="bg-success/10 text-on-success-container" value={marketNumber(stats.tax)} label={m.mar_stat_tax()} />
    </div>

    {#if stats.sales === 0}
      <EmptyState icon="shopping-bag" title={m.mar_stats_empty()} reason="accumulating" />
    {:else}
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
        {@render heading('bar-chart', m.mar_daily_title(), m.mar_daily_desc())}
        <BarChart data={days} />
      </section>

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
          {@render heading('shopping-bag', m.mar_top_items_title(), m.mar_top_items_desc())}
          <ol class="divide-y divide-outline-variant/20">
            {#each stats.topItems as entry (`${entry.itemId}:${entry.upgrade}`)}
              <li class="flex items-center justify-between gap-3 py-2.5">
                <div class="min-w-0">
                  <p class="text-sm font-semibold">{marketItemLabel(entry)}</p>
                  <p class="text-xs text-on-surface-variant">{m.mar_top_item_sold({ count: marketNumber(entry.quantity) })}</p>
                </div>
                <div class="text-right shrink-0">
                  <p class="text-sm font-semibold">{marketCoins(entry.unitPrice)}</p>
                  <p class="text-xs text-on-surface-variant">{trendLabel(entry.trendPercent)}</p>
                </div>
              </li>
            {/each}
          </ol>
        </section>

        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
          {@render heading('Award', m.mar_top_sellers_title(), m.mar_top_sellers_desc())}
          <ol class="divide-y divide-outline-variant/20">
            {#each stats.topSellers as seller (seller.userId)}
              <li class="flex items-center justify-between gap-3 py-2.5">
                <MarketMember userId={seller.userId} members={stats.members} onOpen={onOpenMember} />
                <div class="text-right shrink-0">
                  <p class="text-sm font-semibold">{marketCoins(seller.volume)}</p>
                  <p class="text-xs text-on-surface-variant">{m.mar_sales_count({ count: seller.sales })}</p>
                </div>
              </li>
            {/each}
          </ol>
        </section>
      </div>
    {/if}

    <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
      {@render heading('alert-triangle', m.mar_suspicious_title(), m.mar_suspicious_desc())}
      {#if stats.suspiciousPrices.length === 0 && stats.suspiciousPairs.length === 0}
        <p class="text-sm text-on-surface-variant">{m.mar_suspicious_empty()}</p>
      {:else}
        <ul class="divide-y divide-outline-variant/20">
          {#each stats.suspiciousPairs as pair (pair.memberIds.join(':'))}
            <li class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-3">
              <div class="flex flex-wrap items-center gap-2">
                <MarketMember userId={pair.memberIds[0]} members={stats.members} onOpen={onOpenMember} />
                <MarketMember userId={pair.memberIds[1]} members={stats.members} onOpen={onOpenMember} />
              </div>
              <p class="text-sm">{m.mar_suspicious_pair({ count: pair.sales, amount: marketCoins(pair.volume) })}</p>
            </li>
          {/each}
          {#each stats.suspiciousPrices as sale (sale.id)}
            <li class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 py-3">
              <div class="flex flex-wrap items-center gap-2">
                <MarketMember userId={sale.sellerId} members={stats.members} onOpen={onOpenMember} />
                <span class="text-on-surface-variant"><Papicon icon="arrow-right" size={14} /></span>
                <MarketMember userId={sale.buyerId} members={stats.members} onOpen={onOpenMember} />
              </div>
              <p class="text-sm">
                {m.mar_suspicious_price({ item: marketItemLabel(sale), price: marketCoins(sale.unitPrice), median: marketCoins(sale.medianPrice) })}
                <span class="text-xs text-on-surface-variant">{new Date(sale.createdAt).toLocaleDateString(dateLocale())}</span>
              </p>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</div>
