<!--
  Bilan des dernières loteries tirées, en lecture seule : ce qu'elles ont pris et rendu à
  l'économie, l'évolution de la participation d'une loterie à l'autre et les habitués.
  Les lots à remettre et les billets en attente restent dans le panneau d'état de la page.
-->
<script lang="ts">
  import { LOTTERY_OVERVIEW_LOTTERIES } from '@kotbo/shared';
  import { fetchLotteryOverview, type LotteryOverviewData } from '../../api/lottery';
  import { m, dateLocale } from '../../i18n';
  import BarChart from '../BarChart.svelte';
  import EmptyState from '../EmptyState.svelte';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import { StatTile } from '../ui';
  import Callout from '../ui/Callout.svelte';

  let { currencyLabel }: { currencyLabel: string } = $props();

  let overview = $state<LotteryOverviewData | null>(null);
  let loading = $state(true);

  // Rechargé à chaque ouverture de l'onglet : un tirage a pu avoir lieu entre-temps.
  $effect(() => {
    let stale = false;
    fetchLotteryOverview()
      .then((result) => { if (!stale) overview = result; })
      .catch(() => { if (!stale) overview = null; })
      .finally(() => { if (!stale) loading = false; });
    return () => { stale = true; };
  });

  const formatNumber = (value: number) => value.toLocaleString(dateLocale());
  const formatDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });

  const net = $derived(overview ? overview.coins.spent - overview.coins.awarded : 0);
  const trendChart = $derived((overview?.trend ?? []).map((row) => ({ label: formatDate(row.drawnAt), value: row.tickets })));
</script>

{#if loading}
  <div class="space-y-4">
    <Skeleton height="88px" />
    <Skeleton height="200px" />
  </div>
{:else if !overview}
  <Callout variant="danger"><p>{m.lot_overview_error()}</p></Callout>
{:else if overview.lotteries === 0}
  <EmptyState icon="clock" title={m.lot_overview_empty_title()} description={m.lot_overview_empty_desc()} reason="accumulating" />
{:else}
  <div class="space-y-6">
    <p class="text-xs text-on-surface-variant">{m.lot_overview_scope({ count: LOTTERY_OVERVIEW_LOTTERIES })}</p>

    <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
      <StatTile icon="Gift" tone="bg-primary/10 text-primary" value={formatNumber(overview.lotteries)} label={m.lot_overview_lotteries()} />
      <StatTile icon="Ticket" tone="bg-secondary/10 text-secondary" value={formatNumber(overview.tickets)} label={m.lot_stat_tickets()} />
      <StatTile icon="Users" tone="bg-success/10 text-on-success-container" value={formatNumber(overview.participants)} label={m.lot_stat_participants()} />
      <StatTile icon="Coins" tone="bg-warning/10 text-on-warning-container" value={formatNumber(overview.coins.spent)} label={m.lot_stats_coins({ currency: currencyLabel })} />
    </div>

    <section class="space-y-1">
      <p class="text-sm">
        {#if net > 0}
          {m.lot_overview_net_removed({ amount: formatNumber(net), currency: currencyLabel })}
        {:else if net < 0}
          {m.lot_overview_net_added({ amount: formatNumber(-net), currency: currencyLabel })}
        {:else}
          {m.lot_overview_net_even({ currency: currencyLabel })}
        {/if}
      </p>
      <p class="text-xs text-on-surface-variant">{m.lot_overview_coins_detail({ awarded: formatNumber(overview.coins.awarded), currency: currencyLabel })}</p>
    </section>

    <section class="space-y-2">
      <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="BarChart3" size={15} /> {m.lot_overview_trend_heading()}</h3>
      <BarChart data={trendChart} height={180} />
      <ol class="space-y-1">
        {#each [...overview.trend].reverse() as row (row.lotteryId)}
          <li class="flex flex-wrap items-baseline justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-surface-container-high/10 text-sm">
            <span class="truncate min-w-0">{row.title}</span>
            <span class="shrink-0 text-xs text-on-surface-variant">{m.lot_overview_trend_line({ date: formatDate(row.drawnAt), tickets: formatNumber(row.tickets), participants: formatNumber(row.participants) })}</span>
          </li>
        {/each}
      </ol>
    </section>

    {#if overview.regulars.length > 0}
      <section class="space-y-2">
        <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Crown" size={15} /> {m.lot_overview_regulars_heading()}</h3>
        <ol class="space-y-1">
          {#each overview.regulars as regular, index (regular.userId)}
            <li class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-surface-container-high/10 text-sm">
              <span class="w-4 shrink-0 text-2xs font-bold text-on-surface-variant">{index + 1}</span>
              <UserDisplay userId={regular.userId} name={regular.name ?? regular.userId} avatarUrl={regular.avatarUrl} size="xs" class="min-w-0 flex-1" />
              <span class="shrink-0 text-xs text-on-surface-variant">{m.lot_overview_regular_line({ lotteries: formatNumber(regular.lotteries), tickets: formatNumber(regular.tickets), wins: formatNumber(regular.wins) })}</span>
            </li>
          {/each}
        </ol>
      </section>
    {/if}
  </div>
{/if}
