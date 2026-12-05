<!-- Courbe d'une fiche : la carte d'Analytics elle-même (grand chiffre et balayage sur téléphone). -->
<script lang="ts">
  import ActivityChartCard from '../analytics/ActivityChartCard.svelte';
  import type { Aggregate } from '../analytics/timeSeries';

  type Metric = {
    id: string;
    label: string;
    color: string;
    format: (value: number) => string;
    value: string;
    delta?: number | null;
    invert?: boolean;
    aggregate?: Aggregate;
    values: number[];
    previousValues?: number[];
  };

  let {
    metrics,
    dates,
    active = $bindable(''),
  }: {
    metrics: Metric[];
    /** Clés des jours (AAAA-MM-JJ), alignées sur les valeurs. */
    dates: string[];
    active?: string;
  } = $props();

  let compare = $state(true);

  const chartMetrics = $derived(
    metrics.map(({ values, previousValues, aggregate = 'sum', ...metric }) => ({
      ...metric,
      aggregate,
      daily: values,
      prevDaily: previousValues ?? [],
      forecast: true,
    })),
  );
</script>

<div data-no-swipe>
  <ActivityChartCard
    metrics={chartMetrics}
    active={active || (metrics[0]?.id ?? '')}
    onchange={(id) => (active = id)}
    {dates}
    days={dates.length}
    {compare}
    onToggleCompare={() => (compare = !compare)}
    loadHourly={async () => null}
    loadBreakdown={async () => null}
    reloadKey={dates.join()}
  />
</div>
