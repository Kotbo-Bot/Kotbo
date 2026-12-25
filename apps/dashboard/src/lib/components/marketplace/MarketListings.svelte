<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { fetchMarketListings, withdrawMarketListing, type MarketListing, type MarketSort } from '../../api';
  import { marketCoins, marketItemLabel, type OpenMember } from '../../marketplace/marketLabels';
  import { MarketPage } from '../../marketplace/marketPage.svelte';
  import { m } from '../../i18n';
  import { Button, FilterPills } from '../ui';
  import Modal from '../Modal.svelte';
  import Papicon from '../Papicon.svelte';
  import MarketMember from './MarketMember.svelte';
  import MarketPagedList from './MarketPagedList.svelte';

  const { canModerate, onOpenMember, onWithdrawn }: { canModerate: boolean; onOpenMember: OpenMember; onWithdrawn: () => void } = $props();

  const REASON_MAX = 300;
  const SORTS: Record<MarketSort, () => string> = {
    recent: m.mar_sort_recent,
    ending: m.mar_sort_ending,
    price_asc: m.mar_sort_price_asc,
    price_desc: m.mar_sort_price_desc,
  };

  let type = $state<MarketListing['type'] | 'all'>('all');
  let sort = $state<MarketSort>('recent');
  const list = new MarketPage<MarketListing>((query) => fetchMarketListings({ ...query, type, sort }));

  let target = $state<MarketListing | null>(null);
  let reason = $state('');
  let withdrawing = $state(false);

  function typeLabel(listing: MarketListing): string {
    return listing.type === 'AUCTION' ? m.mar_type_auction() : m.mar_type_buy_now();
  }

  function timeLeft(expiresAt: string): string {
    const minutes = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 60_000);
    if (minutes <= 0) return m.mar_expired();
    if (minutes < 60) return m.mar_minutes_left({ minutes });
    const hours = Math.floor(minutes / 60);
    return hours > 24 ? m.mar_days_left({ days: Math.floor(hours / 24) }) : m.mar_hours_left({ hours });
  }

  function askWithdraw(listing: MarketListing) {
    reason = '';
    target = listing;
  }

  async function withdraw() {
    if (!target) return;
    withdrawing = true;
    // Une erreur est déjà affichée par le client de l'API ; l'annonce a pu partir entre-temps, on relit dans tous les cas.
    await withdrawMarketListing(target.id, reason.trim()).catch(() => null);
    withdrawing = false;
    target = null;
    await list.load(list.page);
    onWithdrawn();
  }

  onMount(() => void list.load());
  onDestroy(() => list.stop());
</script>

<MarketPagedList {list} emptyTitle={m.mar_empty_listings_title()} emptyDescription={m.mar_empty_listings_desc()} listClass="grid grid-cols-1 lg:grid-cols-2 gap-4">
  {#snippet filters()}
    <FilterPills
      label={m.mar_filter_type()}
      value={type}
      options={[
        { value: 'all', label: m.mar_type_all() },
        { value: 'FIXED_PRICE', label: m.mar_type_buy_now() },
        { value: 'AUCTION', label: m.mar_type_auction() },
      ]}
      onchange={(next) => { type = next; void list.load(); }}
    />
    <select class="input lg:w-auto" aria-label={m.mar_sort_label()} bind:value={sort} onchange={() => void list.load()}>
      {#each Object.entries(SORTS) as [value, label] (value)}
        <option {value}>{label()}</option>
      {/each}
    </select>
  {/snippet}

  {#snippet row(listing)}
    <article class="bg-surface-container-low/30 border border-outline-variant/10 rounded-xl p-5 space-y-3">
      <div class="flex justify-between items-start gap-3">
        <h3 class="text-sm font-semibold text-on-surface min-w-0 break-words">{marketItemLabel(listing)} <span class="text-xs font-medium text-on-surface-variant">x{listing.quantity}</span></h3>
        <span class="px-2 py-0.5 rounded-lg text-xs font-medium bg-surface-container-high/40 text-on-surface-variant shrink-0">{typeLabel(listing)}</span>
      </div>

      <p class="text-base font-bold text-warning">{marketCoins(listing.price)}</p>
      {#if listing.currentBid}
        <div class="flex flex-wrap items-center gap-2 text-xs text-primary font-medium">
          <span>{m.mar_current_bid({ amount: marketCoins(listing.currentBid) })}</span>
          {#if listing.bidderId}<MarketMember userId={listing.bidderId} members={list.members} onOpen={onOpenMember} />{/if}
        </div>
      {/if}
      {#if listing.buyoutPrice}
        <p class="text-xs text-on-surface-variant">{m.mar_buyout({ amount: marketCoins(listing.buyoutPrice) })}</p>
      {/if}
      <p class="flex items-center gap-1 text-xs text-on-surface-variant"><Papicon icon="clock" size={12} /> {timeLeft(listing.expiresAt)}</p>

      <div class="pt-3 border-t border-outline-variant/10 flex items-center justify-between gap-3">
        <MarketMember userId={listing.sellerId} members={list.members} onOpen={onOpenMember} />
        {#if canModerate}
          <Button size="sm" variant="danger" onclick={() => askWithdraw(listing)}>{m.mar_withdraw()}</Button>
        {/if}
      </div>
    </article>
  {/snippet}
</MarketPagedList>

{#if target}
  <Modal open title={m.mar_withdraw_title({ item: marketItemLabel(target) })} size="sm" onClose={() => (target = null)}>
    <div class="space-y-4">
      <p class="text-sm text-on-surface-variant">{target.currentBid ? m.mar_withdraw_desc_bid() : m.mar_withdraw_desc()}</p>
      <div>
        <label class="field-label" for="market-withdraw-reason">{m.mar_withdraw_reason()}</label>
        <textarea id="market-withdraw-reason" class="input w-full" rows="3" maxlength={REASON_MAX} bind:value={reason}></textarea>
      </div>
      <div class="flex justify-end gap-2">
        <Button disabled={withdrawing} onclick={() => (target = null)}>{m.common_cancel()}</Button>
        <Button variant="danger" loading={withdrawing} onclick={withdraw}>{m.mar_withdraw()}</Button>
      </div>
    </div>
  </Modal>
{/if}
