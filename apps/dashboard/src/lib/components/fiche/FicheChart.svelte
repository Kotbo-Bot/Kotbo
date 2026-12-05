<!-- Courbe d'une fiche, façon Analytics v3 : mesures, période d'avant, vues Courbe/Barres/Tableau et lissage. -->
<script lang="ts">
  import { AnalyticsChartCard } from '@kotbo/ui/analytics';
  import type { AnalyticsCardMetric } from '@kotbo/ui/analytics';

  let {
    metrics,
    labels,
    active = $bindable(''),
    height = 220,
  }: {
    metrics: AnalyticsCardMetric[];
    labels: string[];
    active?: string;
    height?: number;
  } = $props();

  let compare = $state(true);
</script>

<div data-no-swipe>
  <AnalyticsChartCard {metrics} {labels} bind:active {compare} onToggleCompare={() => (compare = !compare)} {height} storageKey="kotbo.fiche.chart" />
</div>
