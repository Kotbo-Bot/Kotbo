<script lang="ts">
  /** Journal des paiements : recherche, filtre et lignes groupées par jour, comme les journaux. */
  import Papicon from '../Papicon.svelte';
  import { Button, Segmented } from '../ui';
  import { downloadCsv } from './csv';
  import { typeLabel } from './format';
  import { m, dateLocale } from '../../i18n';
  import type { HelloAssoPayment } from '../../api';
  import PaymentRow from './PaymentRow.svelte';

  const {
    payments,
    selected,
    onopen,
    onshown,
  }: {
    payments: HelloAssoPayment[];
    selected: string | null;
    onopen: (id: string) => void;
    onshown: (ids: string[]) => void;
  } = $props();

  let query = $state('');
  let filter = $state<'all' | 'membership' | 'donation' | 'unlinked'>('all');

  const shown = $derived.by(() => {
    const wanted = query.trim().toLowerCase();
    return payments.filter(
      (p) =>
        (filter === 'all' || (filter === 'unlinked' ? !p.member : p.type === filter)) &&
        (!wanted ||
          [p.orderId, p.payerName, p.payerEmail, p.member?.name, p.member?.username].some((value) => value?.toLowerCase().includes(wanted))),
    );
  });
  $effect(() => onshown(shown.map((p) => p.id)));

  /** Ce qui est affiché, filtre et recherche compris. */
  function exportCsv() {
    downloadCsv('helloasso.csv', [
      [m.ha_date(), m.ha_order({ number: '' }).trim(), m.ha_type(), m.ha_campaign(), m.ha_amount(), m.ha_name(), m.ha_email(), 'Discord'],
      ...shown.map((p) => [
        new Date(p.createdAt).toLocaleDateString(dateLocale()),
        p.orderId,
        typeLabel(p.type),
        p.campaign,
        p.amount.toLocaleString(dateLocale(), { minimumFractionDigits: 2 }),
        p.payerName ?? '',
        p.payerEmail ?? '',
        p.member?.username ?? p.member?.userId ?? '',
      ]),
    ]);
  }

  const dayOf = (p: HelloAssoPayment) => new Date(p.createdAt).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
</script>

<div class="space-y-3">
  <div class="flex flex-wrap items-center gap-2">
    <label class="flex h-10 min-w-56 flex-1 items-center gap-2 rounded-full border border-outline-variant bg-surface-container-lowest px-4 text-on-surface-variant">
      <Papicon icon="search" size={16} />
      <input type="search" class="min-w-0 flex-1 bg-transparent text-body-sm text-on-surface outline-none focus-visible:ring-2 focus-visible:ring-primary" placeholder={m.ha_search()} aria-label={m.ha_search()} bind:value={query} />
    </label>
    <Segmented
      label={m.ha_tab_payments()}
      value={filter}
      onchange={(value) => (filter = value)}
      options={[
        { value: 'all', label: m.ha_all() },
        { value: 'membership', label: m.ha_memberships_count() },
        { value: 'donation', label: m.ha_donations() },
        { value: 'unlinked', label: m.ha_unlinked_filter({ count: payments.filter((p) => !p.member).length }) },
      ]}
    />
    <Button size="sm" icon="download" disabled={!shown.length} onclick={exportCsv}>{m.ha_export()}</Button>
  </div>

  <div class="section-card-flush">
    {#each shown as payment, i (payment.id)}
      {#if i === 0 || dayOf(payment) !== dayOf(shown[i - 1]!)}
        <h3 class="px-4 pb-1 pt-3 text-2xs font-semibold text-on-surface-variant first-letter:uppercase">{dayOf(payment)}</h3>
      {/if}
      <PaymentRow {payment} active={payment.id === selected} onclick={() => onopen(payment.id)} />
    {:else}
      <p class="p-4 text-body-sm text-on-surface-variant">{m.ha_none()}</p>
    {/each}
  </div>
</div>
