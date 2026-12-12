<!--
  Téléphone : une mesure à la fois. Un sélecteur à plat choisit la mesure, le grand chiffre
  dessous se balaie pour passer à la voisine. C'est le même rendu que la carte d'Analytics,
  sans les tuiles empilées qui faisaient une carte dans une carte.
-->
<script lang="ts" module>
  export interface HeroMetric {
    id: string;
    label: string;
    value: string;
    /** Écart relatif en % ; `invert` : une hausse est une mauvaise nouvelle. */
    delta?: number | null;
    invert?: boolean;
    previous?: string;
  }
</script>

<script lang="ts">
  import { swipeable } from './swipe';
  import { fmtNumber } from './analyticsFormat';
  import { m } from '../../i18n';

  const {
    metrics,
    active,
    onchange,
    days,
    compare = false,
    label,
  }: {
    metrics: HeroMetric[];
    active: string;
    onchange: (id: string) => void;
    days: number;
    compare?: boolean;
    label: string;
  } = $props();

  const metric = $derived(metrics.find((item) => item.id === active) ?? metrics[0]);
  const swipe = $derived({
    index: Math.max(0, metrics.findIndex((item) => item.id === metric?.id)),
    count: metrics.length,
    onselect: (i: number) => onchange(metrics[i]!.id),
  });
  const flat = $derived(metric?.delta !== undefined && metric.delta !== null && Math.abs(metric.delta) < 0.05);
</script>

{#if metric}
  <div class="hero-clip">
    {#key metric.id}
      <div class="hero" use:swipeable={swipe}>
        <span class="hero__value">{metric.value}</span>
        <span class="hero__label">{metric.label} · {m.anx_hero_days({ count: days })}</span>
        {#if metric.delta !== undefined && metric.delta !== null}
          <span class="hero__delta hero__delta--pill {flat ? '' : (metric.delta > 0) !== Boolean(metric.invert) ? 'text-success' : 'text-error'}">
            {flat ? '=' : metric.delta > 0 ? '▲' : '▼'}
            {m.anx_hero_delta({ delta: `${fmtNumber(Math.round(Math.abs(metric.delta) * 10) / 10)} %` })}
          </span>
        {:else if compare && metric.previous !== undefined}
          <span class="hero__delta">{m.anx_previous_period({ value: metric.previous })}</span>
        {/if}
      </div>
    {/key}
  </div>
  <!-- Les points disent combien de mesures il y a et laquelle est affichée : on balaie, ou on touche un point. -->
  <div class="hero-dots" role="radiogroup" aria-label={label}>
    {#each metrics as item (item.id)}
      <button type="button" role="radio" class="hero-dots__btn" aria-checked={item.id === metric.id} aria-label={item.label} onclick={() => onchange(item.id)}></button>
    {/each}
  </div>
{/if}

<style>
  .hero-dots {
    display: flex;
    justify-content: center;
  }
  .hero-dots__btn {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
  }
  .hero-dots__btn::before {
    content: '';
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 999px;
    background: var(--color-on-surface-variant);
    opacity: 0.4;
    transition: width 250ms ease, opacity 250ms ease;
  }
  .hero-dots__btn[aria-checked='true']::before {
    width: 1.25rem;
    opacity: 1;
    background: var(--color-on-surface);
  }
  .hero-clip {
    overflow-x: clip;
  }
  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.125rem;
    padding-block: 0.5rem;
    animation: hero-in 350ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  @keyframes hero-in {
    from {
      opacity: 0;
      transform: translateX(2rem);
    }
  }
  .hero__value {
    font-size: 3rem;
    font-weight: 700;
    line-height: 1.1;
    font-variant-numeric: tabular-nums;
    color: var(--color-on-surface);
  }
  .hero__label,
  .hero__delta {
    font-size: 0.8125rem;
    color: var(--color-on-surface-variant);
  }
  .hero__delta--pill {
    margin-top: 0.25rem;
    padding: 0.25rem 0.75rem;
    border-radius: 999px;
    background: color-mix(in srgb, currentColor 12%, transparent);
    font-weight: 600;
  }
  @media (prefers-reduced-motion: reduce) {
    .hero {
      animation: none;
    }
  }
</style>
