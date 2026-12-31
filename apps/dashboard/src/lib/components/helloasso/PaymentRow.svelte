<script lang="ts">
  /** Une ligne du journal : qui a payé, et si la commande est reliée à un compte Discord. */
  import { m, dateLocale } from '../../i18n';
  import type { HelloAssoPayment } from '../../api';
  import PayerAvatar from './PayerAvatar.svelte';
  import { money, typeLabel } from './format';

  const {
    payment,
    active = false,
    roles = '',
    onclick,
  }: { payment: HelloAssoPayment; active?: boolean; roles?: string; onclick: () => void } = $props();
</script>

<button type="button" class="flex w-full items-center gap-3 px-4 py-2.5 text-left {active ? 'bg-surface-selection' : 'hover:bg-surface-container'}" aria-current={active} {onclick}>
  <span class="hidden w-11 shrink-0 text-2xs tabular-nums text-on-surface-variant sm:block">
    {new Date(payment.createdAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}
  </span>
  <PayerAvatar name={payment.payerName} member={payment.member} />
  <span class="min-w-0 flex-1">
    <span class="block truncate text-sm font-medium text-on-surface">{payment.member?.name ?? payment.payerName ?? m.ha_unknown_payer()}</span>
    <span class="block truncate text-2xs text-on-surface-variant">{[payment.member ? null : payment.payerEmail, typeLabel(payment.type), payment.campaign].filter(Boolean).join(' · ')}</span>
  </span>
  {#if roles}
    <span class="hidden max-w-40 truncate rounded-full bg-surface-container px-2.5 py-0.5 text-2xs text-on-surface-variant md:block">{roles}</span>
  {/if}
  <span class="rounded-full px-2.5 py-0.5 text-2xs font-semibold {payment.member ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}">
    {payment.member ? m.ha_linked() : m.ha_unlinked()}
  </span>
  <span class="w-16 shrink-0 text-right text-sm font-semibold tabular-nums text-on-surface">{money(payment.amount)}</span>
</button>
