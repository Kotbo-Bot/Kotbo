<!--
  Fiche d'un participant, pour le support (« j'ai payé mais je n'ai pas mes tickets ») :
  on choisit un membre, on voit ses tickets en jeu et chacun de ses achats ou demandes.
-->
<script lang="ts">
  import type { LotteryOffer } from '@kotbo/shared';
  import { fetchLotteryMember, type LotteryMemberSheet } from '../../api/lottery';
  import { m, dateLocale } from '../../i18n';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import Field from '../ui/Field.svelte';

  let { lotteryId, offerLabel }: { lotteryId: string; offerLabel: (offer: LotteryOffer) => string } = $props();

  let userId = $state('');
  let sheet = $state<LotteryMemberSheet | null>(null);
  let loading = $state(false);
  let failed = $state(false);

  $effect(() => {
    const target = userId;
    sheet = null;
    failed = false;
    // Une requête abandonnée ne repasse pas par son `finally` : on repart d'ici.
    loading = false;
    if (!target) return;
    let stale = false;
    loading = true;
    fetchLotteryMember(lotteryId, target)
      .then((result) => { if (!stale) { sheet = result; failed = !result; } })
      .catch(() => { if (!stale) failed = true; })
      .finally(() => { if (!stale) loading = false; });
    return () => { stale = true; };
  });

  const STATUS: Record<LotteryMemberSheet['purchases'][number]['status'], { label: () => string; cls: string }> = {
    PAID: { label: () => m.lot_member_status_paid(), cls: 'bg-success/10 text-on-success-container border-success/20' },
    PENDING: { label: () => m.lot_member_status_pending(), cls: 'bg-warning/10 text-on-warning-container border-warning/30' },
    REJECTED: { label: () => m.lot_member_status_rejected(), cls: 'bg-error/10 text-on-error-container border-error/20' },
  };

  const formatNumber = (value: number) => value.toLocaleString(dateLocale());
  const formatDateTime = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
</script>

<section class="space-y-2">
  <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="Search" size={15} /> {m.lot_member_heading()}</h3>
  <Field id="lottery-member-lookup" label={m.lot_member_label()}>
    {#snippet children(id)}
      <MemberSearchSelect {id} bind:value={userId} placeholder={m.lot_member_placeholder()} />
    {/snippet}
  </Field>

  {#if loading}
    <Skeleton height="60px" />
  {:else if failed}
    <p class="text-xs text-error">{m.lot_member_error()}</p>
  {:else if sheet}
    {#if sheet.tickets === 0 && sheet.purchases.length === 0}
      <p class="text-xs text-on-surface-variant">{m.lot_member_none()}</p>
    {:else}
      <p class="text-sm font-semibold">{m.lot_member_tickets({ tickets: formatNumber(sheet.tickets) })}</p>
      <ul class="space-y-1">
        {#each sheet.purchases as purchase (purchase.id)}
          <li class="flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg bg-surface-container-high/10 text-xs">
            <span class="text-on-surface-variant tabular-nums">{formatDateTime(purchase.createdAt)}</span>
            <span class="min-w-0 flex-1 truncate">{purchase.offer ? offerLabel(purchase.offer) : m.lot_member_offer_unreadable({ tickets: formatNumber(purchase.tickets) })}</span>
            <span class="text-2xs px-2 py-0.5 rounded-full border {STATUS[purchase.status].cls}">{STATUS[purchase.status].label()}</span>
            {#if purchase.refunded}
              <span class="text-2xs px-2 py-0.5 rounded-full border bg-surface-container-high/40 text-on-surface-variant border-outline-variant/20">{m.lot_member_refunded()}</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</section>
