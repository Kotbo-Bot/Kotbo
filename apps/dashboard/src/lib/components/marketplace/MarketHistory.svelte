<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { fetchMarketHistory, type MarketSale } from '../../api';
  import { marketCoins, marketItemLabel, type OpenMember } from '../../marketplace/marketLabels';
  import { MarketPage } from '../../marketplace/marketPage.svelte';
  import { dateLocale, m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import MarketMember from './MarketMember.svelte';
  import MarketPagedList from './MarketPagedList.svelte';

  const { onOpenMember }: { onOpenMember: OpenMember } = $props();
  const list = new MarketPage<MarketSale>(fetchMarketHistory);

  onMount(() => void list.load());
  onDestroy(() => list.stop());
</script>

<MarketPagedList {list} emptyTitle={m.mar_empty_history_title()} emptyDescription={m.mar_empty_history_desc()} listClass="flex flex-col gap-2">
  {#snippet row(sale)}
    <div class="bg-surface-container-low/30 border border-outline-variant/10 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
      <div class="flex items-baseline gap-2 min-w-30">
        <span class="text-sm font-semibold text-on-surface">{marketItemLabel(sale)}</span>
        <span class="text-xs text-on-surface-variant">x{sale.quantity}</span>
      </div>
      <div class="flex items-center gap-2 flex-1 min-w-0">
        <MarketMember userId={sale.sellerId} members={list.members} onOpen={onOpenMember} />
        <span class="text-primary"><Papicon icon="arrow-right" size={16} /></span>
        <MarketMember userId={sale.buyerId} members={list.members} onOpen={onOpenMember} />
      </div>
      <div class="flex flex-col sm:items-end gap-0.5 shrink-0">
        <span class="text-sm font-semibold text-warning">{marketCoins(sale.price)}</span>
        {#if sale.tax}<span class="text-2xs text-on-surface-variant">{m.mar_sale_tax({ amount: marketCoins(sale.tax) })}</span>{/if}
        <span class="text-2xs text-on-surface-variant">{new Date(sale.createdAt).toLocaleDateString(dateLocale())}</span>
      </div>
    </div>
  {/snippet}
</MarketPagedList>
