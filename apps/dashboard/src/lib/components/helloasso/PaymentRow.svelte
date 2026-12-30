<script lang="ts">
  /** Une ligne du journal : qui a payé, et si la commande est reliée à un compte Discord. */
  import UserDisplay from '../UserDisplay.svelte';
  import { m, dateLocale } from '../../i18n';
  import type { HelloAssoPayment } from '../../api';
  import PayerAvatar from './PayerAvatar.svelte';
  import { money, typeLabel } from './format';

  const { payment, active = false, onclick }: { payment: HelloAssoPayment; active?: boolean; onclick: () => void } = $props();
</script>

<button type="button" class="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-surface-container {active ? 'bg-surface-container' : ''}" aria-current={active} {onclick}>
  <span class="hidden w-11 shrink-0 text-2xs tabular-nums text-on-surface-variant sm:block">
    {new Date(payment.createdAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}
  </span>
  {#if payment.member}
    <UserDisplay userId={payment.member.userId} name={payment.member.name} avatarUrl={payment.member.avatarUrl} avatar tag={false} onClick={null} class="min-w-0 flex-1" subtitle={`${typeLabel(payment.type)} · ${payment.campaign}`} />
  {:else}
    <PayerAvatar name={payment.payerName} />
    <span class="min-w-0 flex-1">
      <span class="block truncate text-sm font-medium text-on-surface">{payment.payerName ?? m.ha_unknown_payer()}</span>
      <span class="block truncate text-2xs text-on-surface-variant">{[payment.payerEmail, typeLabel(payment.type), payment.campaign].filter(Boolean).join(' · ')}</span>
    </span>
  {/if}
  <span class="rounded-full px-2.5 py-0.5 text-2xs font-semibold {payment.member ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}">
    {payment.member ? m.ha_linked() : m.ha_unlinked()}
  </span>
  <span class="w-16 shrink-0 text-right text-sm font-semibold tabular-nums text-on-surface">{money(payment.amount)}</span>
</button>
