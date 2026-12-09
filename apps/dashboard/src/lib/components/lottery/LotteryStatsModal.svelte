<!--
  Statistiques de vente d'une loterie, en lecture seule : quand les tickets se vendent,
  quelles offres marchent, qui achète le plus et ce que la loterie a rapporté. En bas, la
  fiche d'un participant pour répondre au support.
-->
<script lang="ts">
  import { lotteryWinChance, type LotteryOffer } from '@kotbo/shared';
  import { fetchLotteryStats, type Lottery, type LotteryStats } from '../../api/lottery';
  import { salesByHourOfDay, salesOverTime } from '../../lotterySalesView';
  import { m, dateLocale } from '../../i18n';
  import Modal from '../Modal.svelte';
  import BarChart from '../BarChart.svelte';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import { StatTile } from '../ui';
  import Callout from '../ui/Callout.svelte';
  import LotteryMemberLookup from './LotteryMemberLookup.svelte';

  let {
    open = $bindable(false),
    lottery,
    currencyLabel,
    offerLabel,
    itemLabel,
  }: {
    open?: boolean;
    lottery: Lottery | null;
    currencyLabel: string;
    offerLabel: (offer: LotteryOffer) => string;
    itemLabel: (itemId: string, quantity: number) => string;
  } = $props();

  let stats = $state<LotteryStats | null>(null);
  let loading = $state(false);
  let failed = $state(false);

  // Rechargées à chaque ouverture : les ventes continuent tant que la loterie est ouverte.
  $effect(() => {
    if (!open || !lottery) return;
    const lotteryId = lottery.id;
    let stale = false;
    stats = null;
    failed = false;
    loading = true;
    fetchLotteryStats(lotteryId)
      .then((result) => { if (!stale) { stats = result; failed = !result; } })
      .catch(() => { if (!stale) failed = true; })
      .finally(() => { if (!stale) loading = false; });
    return () => { stale = true; };
  });

  const formatNumber = (value: number) => value.toLocaleString(dateLocale());

  const overTime = $derived(stats ? salesOverTime(stats.timeline) : null);
  const timeChart = $derived(
    (overTime?.points ?? []).map((point) => ({
      label: overTime?.by === 'day'
        ? new Date(`${point.at}T12:00:00`).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })
        : new Date(point.at).toLocaleString(dateLocale(), { weekday: 'short', hour: '2-digit', minute: '2-digit' }),
      value: point.tickets,
    })),
  );
  /** Le point le plus vendu ; à égalité, le premier. */
  const peak = $derived(timeChart.reduce<{ label: string; value: number } | null>((best, point) => (point.value > (best?.value ?? 0) ? point : best), null));

  const hours = $derived(stats ? salesByHourOfDay(stats.timeline) : []);
  const hourChart = $derived(hours.map((value, hour) => ({ label: m.lot_stats_hour({ hour }), value })));
  const bestHour = $derived(hours.length > 0 && Math.max(...hours) > 0 ? hours.indexOf(Math.max(...hours)) : null);
</script>

<Modal bind:open title={m.lot_stats_title()} subtitle={lottery?.title ?? ''} size="lg">
  {#if loading}
    <div class="space-y-4">
      <Skeleton height="88px" />
      <Skeleton height="200px" />
    </div>
  {:else if failed || !stats}
    <Callout variant="danger"><p>{m.lot_stats_error()}</p></Callout>
  {:else if stats.tickets === 0}
    <p class="text-sm text-on-surface-variant">{m.lot_stats_empty()}</p>
  {:else}
    <div class="space-y-6">
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatTile icon="Ticket" tone="bg-primary/10 text-primary" value={formatNumber(stats.tickets)} label={m.lot_stat_tickets()} />
        <StatTile icon="ShoppingCart" tone="bg-secondary/10 text-secondary" value={formatNumber(stats.purchases)} label={m.lot_stats_purchases()} />
        <StatTile icon="Users" tone="bg-success/10 text-on-success-container" value={formatNumber(stats.participants)} label={m.lot_stat_participants()} />
        <StatTile icon="Coins" tone="bg-warning/10 text-on-warning-container" value={formatNumber(stats.revenue.coins)} label={m.lot_stats_coins({ currency: currencyLabel })} />
      </div>

      <section class="space-y-2">
        <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="BarChart3" size={15} /> {overTime?.by === 'day' ? m.lot_stats_by_day() : m.lot_stats_by_hour()}</h3>
        {#if peak}<p class="text-xs text-on-surface-variant">{m.lot_stats_peak({ moment: peak.label, tickets: formatNumber(peak.value) })}</p>{/if}
        <BarChart data={timeChart} height={180} />
      </section>

      <section class="space-y-2">
        <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Clock" size={15} /> {m.lot_stats_hours_heading()}</h3>
        {#if bestHour !== null}<p class="text-xs text-on-surface-variant">{m.lot_stats_best_hour({ hour: bestHour })}</p>{/if}
        <BarChart data={hourChart} height={140} />
      </section>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section class="space-y-2">
          <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Ticket" size={15} /> {m.lot_stats_offers_heading()}</h3>
          <ul class="space-y-2">
            {#each stats.offers as row, index (index)}
              {@const share = Math.round((row.tickets / stats.tickets) * 100)}
              <li class="space-y-1">
                <div class="flex items-baseline justify-between gap-2 text-xs">
                  <span class="truncate">{offerLabel(row.offer)}</span>
                  <span class="shrink-0 text-on-surface-variant">{m.lot_stats_offer_line({ tickets: formatNumber(row.tickets), purchases: formatNumber(row.purchases), share })}</span>
                </div>
                <div class="h-1.5 rounded-full bg-surface-container-high/50 overflow-hidden">
                  <div class="h-full rounded-full bg-primary" style="width: {share}%"></div>
                </div>
              </li>
            {/each}
          </ul>
        </section>

        <section class="space-y-2">
          <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Crown" size={15} /> {m.lot_stats_buyers_heading()}</h3>
          <ol class="space-y-1">
            {#each stats.topBuyers as buyer, index (buyer.userId)}
              <li class="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-surface-container-high/10 text-sm">
                <span class="w-4 shrink-0 text-2xs font-bold text-on-surface-variant">{index + 1}</span>
                <UserDisplay userId={buyer.userId} name={buyer.name ?? buyer.userId} avatarUrl={buyer.avatarUrl} size="xs" class="min-w-0 flex-1" />
                <span class="shrink-0 text-xs text-on-surface-variant">{m.lot_stats_buyer_line({ tickets: formatNumber(buyer.tickets), chance: formatNumber(lotteryWinChance(buyer.tickets, stats.tickets)) })}</span>
              </li>
            {/each}
          </ol>
        </section>
      </div>

      {#if stats.revenue.items.length > 0}
        <section class="space-y-2">
          <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Package" size={15} /> {m.lot_stats_items_heading()}</h3>
          <ul class="flex flex-wrap gap-2">
            {#each stats.revenue.items as item (item.itemId)}
              <li class="text-xs px-2.5 py-1 rounded-full bg-surface-container-high/40 border border-outline-variant/20">{itemLabel(item.itemId, item.quantity)}</li>
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  {/if}
  {#if lottery && !loading}
    {#key lottery.id}
      <div class="mt-6 pt-6 border-t border-outline-variant/30">
        <LotteryMemberLookup lotteryId={lottery.id} {offerLabel} />
      </div>
    {/key}
  {/if}
</Modal>
