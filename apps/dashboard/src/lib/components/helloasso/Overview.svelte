<script lang="ts">
  /** Aperçu façon Analytics v3 : les chiffres pilotent la courbe, puis les classements. */
  import MetricTabs from '../analytics/MetricTabs.svelte';
  import TimeSeriesChart from '../analytics/TimeSeriesChart.svelte';
  import BarList from '../analytics/BarList.svelte';
  import { router } from 'tinro';
  import { Button, ListGroup, Segmented } from '../ui';
  import { m, dateLocale } from '../../i18n';
  import type { HelloAssoPayment } from '../../api';
  import PaymentRow from './PaymentRow.svelte';
  import { money } from './format';

  const { payments, onopen }: { payments: HelloAssoPayment[]; onopen: (id: string) => void } = $props();

  const DAY = 86_400_000;
  let period = $state<'7' | '30' | '90'>('30');
  let metric = $state('collected');

  const days = $derived(Number(period));
  /** Nombre de jours calendaires écoulés depuis le paiement. */
  const age = (payment: HelloAssoPayment) =>
    Math.round((new Date().setHours(0, 0, 0, 0) - new Date(payment.createdAt).setHours(0, 0, 0, 0)) / DAY);
  const current = $derived(payments.filter((p) => age(p) < days));
  const before = $derived(payments.filter((p) => age(p) >= days && age(p) < days * 2));

  const METRICS = [
    { id: 'collected', label: () => m.ha_collected(), of: (list: HelloAssoPayment[]) => list.reduce((sum, p) => sum + p.amount, 0), format: money },
    { id: 'payments', label: () => m.ha_payments(), of: (list: HelloAssoPayment[]) => list.length, format: String },
    { id: 'memberships', label: () => m.ha_memberships_count(), of: (list: HelloAssoPayment[]) => list.filter((p) => p.type === 'membership').length, format: String },
    { id: 'donations', label: () => m.ha_donations(), of: (list: HelloAssoPayment[]) => list.filter((p) => p.type === 'donation').length, format: String },
  ];
  const series = (of: (list: HelloAssoPayment[]) => number) =>
    Array.from({ length: days }, (_, i) => of(current.filter((p) => age(p) === days - 1 - i)));

  const tabs = $derived(
    METRICS.map(({ id, label, of, format }) => {
      const previous = of(before);
      return {
        id,
        label: label(),
        value: format(of(current)),
        delta: previous ? ((of(current) - previous) / previous) * 100 : null,
        spark: series(of),
      };
    }),
  );
  const selected = $derived(METRICS.find((entry) => entry.id === metric) ?? METRICS[0]!);
  const labels = $derived(
    Array.from({ length: days }, (_, i) => new Date(Date.now() - (days - 1 - i) * DAY).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })),
  );

  function ranking(key: (p: HelloAssoPayment) => string) {
    const totals = new Map<string, number>();
    for (const p of current) totals.set(key(p), (totals.get(key(p)) ?? 0) + p.amount);
    return [...totals]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([label, value]) => ({ id: label, label, value, display: money(value) }));
  }
</script>

<div class="space-y-4">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <Segmented
      label={m.ha_period()}
      value={period}
      onchange={(value) => (period = value)}
      options={(['7', '30', '90'] as const).map((value) => ({ value, label: m.ha_days({ count: value }) }))}
    />
    <Button size="sm" icon="plus" onclick={() => router.goto('/?widgets=1')}>{m.ha_add_home()}</Button>
  </div>

  <MetricTabs label={m.ha_indicators()} metrics={tabs} active={metric} onchange={(id) => (metric = id)} />
  <div class="section-card p-4">
    <TimeSeriesChart {labels} mode="line" main={{ label: selected.label(), values: series(selected.of), color: 'var(--series-1)' }} format={selected.format} height={220} />
  </div>

  <div class="grid gap-4 lg:grid-cols-2">
    <ListGroup title={m.ha_campaigns()}>
      <div class="section-card p-3"><BarList items={ranking((p) => p.campaign)} empty={m.ha_none()} /></div>
    </ListGroup>
    <ListGroup title={m.ha_supporters()}>
      <div class="section-card p-3"><BarList items={ranking((p) => p.member?.name ?? p.payerName ?? m.ha_unknown_payer())} empty={m.ha_none()} /></div>
    </ListGroup>
  </div>

  <ListGroup title={m.ha_latest()}>
    <div class="section-card-flush divide-y divide-outline-variant">
      {#each payments.slice(0, 5) as payment (payment.id)}
        <PaymentRow {payment} onclick={() => onopen(payment.id)} />
      {:else}
        <p class="p-4 text-body-sm text-on-surface-variant">{m.ha_none()}</p>
      {/each}
    </div>
  </ListGroup>
</div>
