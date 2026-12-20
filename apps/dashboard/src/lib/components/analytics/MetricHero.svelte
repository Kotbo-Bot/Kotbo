<!--
  Téléphone : une mesure à la fois, le grand chiffre se balaie pour passer à la voisine.
  `rail` : le sélecteur à plat au-dessus (Analytics, accueil) ; sinon des points en dessous.
-->
<script lang="ts" module>
  export interface HeroMetric {
    id: string;
    label: string;
    /** Libellé court du sélecteur `rail`. */
    short?: string;
    value: string;
    /** Écart relatif en % ; `invert` : une hausse est une mauvaise nouvelle. */
    delta?: number | null;
    invert?: boolean;
    previous?: string;
  }
</script>

<script lang="ts">
  import { swipeable } from '@kotbo/ui';
  import { fmtNumber } from './analyticsFormat';
  import { m } from '../../i18n';

  const {
    metrics,
    active,
    onchange,
    days,
    compare = false,
    label,
    rail = false,
  }: {
    metrics: HeroMetric[];
    active: string;
    onchange: (id: string) => void;
    days: number;
    compare?: boolean;
    label: string;
    rail?: boolean;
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
  {#if rail}
    <div class="hero-rail" role="radiogroup" aria-label={label}>
      {#each metrics as item (item.id)}
        <button type="button" role="radio" class="hero-rail__btn" aria-checked={item.id === metric.id} onclick={() => onchange(item.id)}>{item.short ?? item.label}</button>
      {/each}
    </div>
  {/if}
  <div class="hero-clip">
    {#key metric.id}
      <div class="hero" class:hero--rail={rail} use:swipeable={swipe}>
        <span class="hero__value">{metric.value}</span>
        <span class="hero__label">{metric.label} · {days === 1 ? m.an_period_24h() : m.anx_hero_days({ count: days })}</span>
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
  {#if !rail}
  <!-- Les points disent combien de mesures il y a et laquelle est affichée : on balaie, ou on touche un point. -->
  <div class="hero-dots" role="radiogroup" aria-label={label}>
    {#each metrics as item (item.id)}
      <button type="button" role="radio" class="hero-dots__btn" aria-checked={item.id === metric.id} aria-label={item.label} onclick={() => onchange(item.id)}></button>
    {/each}
  </div>
  {/if}
{/if}

<style>
  .hero-rail {
    display: flex;
    gap: 0.125rem;
    padding: 0.1875rem;
    border-radius: 1.25rem;
    background: var(--color-surface-container);
  }
  .hero-rail__btn {
    flex: 1 1 0;
    min-width: 0;
    min-height: 2.25rem;
    padding: 0 0.25rem;
    border-radius: 999px;
    font-size: 0.8125rem;
    line-height: 1.15;
    color: var(--color-on-surface-variant);
    transition: background-color 250ms ease;
  }
  .hero-rail__btn[aria-checked='true'] {
    background: var(--color-surface-container-highest, var(--color-surface-container-high));
    font-weight: 600;
    color: var(--color-on-surface);
  }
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
  .hero--rail {
    padding-block: 0;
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
