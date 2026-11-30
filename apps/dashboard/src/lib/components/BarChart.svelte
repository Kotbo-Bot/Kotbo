<script lang="ts">
  import Chart from './charts/Chart.svelte';
  import { m } from '../i18n';

  const { data = [], labelKey = 'label', valueKey = 'value', color = '#6366f1', height = 200 }: {
    data: object[]; labelKey?: string; valueKey?: string; color?: string; height?: number;
  } = $props();

  function getResolvedColor(c: string) {
    if (typeof window === 'undefined') return c;
    if (c.startsWith('var(')) {
      const match = c.match(/var\((--[^)]+)\)/);
      if (match) return getComputedStyle(document.documentElement).getPropertyValue(match[1]).trim();
    }
    return c;
  }

  const resolvedColor = $derived(getResolvedColor(color));

  // Les colonnes lues sont choisies par labelKey et valueKey.
  const rows = $derived(data as Record<string, unknown>[]);

  const chartData = $derived({
    labels: rows.map(d => d[labelKey]),
    datasets: [{
      label: m.e5_bar_chart_volume(),
      data: rows.map(d => d[valueKey] as number),
      backgroundColor: resolvedColor,
      borderRadius: 6,
      borderSkipped: false,
      hoverBackgroundColor: resolvedColor + 'dd',
      gradient: {
        backgroundColor: {
          axis: 'y' as const,
          colors: {
            0: resolvedColor + '44',
            100: resolvedColor
          }
        }
      }
    }]
  });

  const options = $derived({
    scales: {
      x: { display: data.length <= 15 },
      // Des volumes se comptent : pas de graduation 0,2 ou 0,4 quand le maximum est petit.
      y: { display: true, beginAtZero: true, ticks: { precision: 0 } }
    }
  });
</script>

<div class="w-full" style="height: {height}px">
  <Chart data={chartData} type="bar" {height} {options} />
</div>


