<!-- Contenu de la bulle de choix de date : jours, puis mois, puis années. Le parent la place. -->
<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { fly } from 'svelte/transition';
  import Papicon from '../Papicon.svelte';
  import { m, dateLocale } from '../../i18n';
  import { trackPointer } from '../../planning/drag.svelte';
  import { swipeDirection } from '../../planning/mobile';
  import { isSameDay, mondayOf, monthCells, yearsPage } from '../../planning/picker';
  import { prefersReducedMotion } from '../../stores/media.svelte';

  const { date, onpick, onclose }: { date: Date; onpick: (date: Date) => void; onclose: () => void } = $props();

  type Level = 'days' | 'months' | 'years';
  let level = $state<Level>('days');
  let year = $state(untrack(() => date.getFullYear()));
  let month = $state(untrack(() => date.getMonth()));
  let slideDir = $state(0);
  let navTick = $state(0);
  let swiped = false;
  let root = $state<HTMLDivElement>();
  const today = new Date();

  const format = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString(dateLocale(), options);
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

  const years = $derived(yearsPage(year));
  const title = $derived(
    level === 'days'
      ? capital(format(new Date(year, month, 1), { month: 'long', year: 'numeric' }))
      : level === 'months'
        ? String(year)
        : `${years[0]} – ${years[11]}`,
  );
  // 5 janvier 2026 : un lundi.
  const weekdays = $derived(Array.from({ length: 7 }, (_, i) => format(new Date(2026, 0, 5 + i), { weekday: 'narrow' })));
  const weekStart = $derived(mondayOf(date));

  function move(step: number) {
    slideDir = step;
    navTick += 1;
    if (level !== 'days') {
      year += step * (level === 'months' ? 1 : 12);
      return;
    }
    const next = new Date(year, month + step, 1);
    year = next.getFullYear();
    month = next.getMonth();
  }

  function swipeGrid(event: PointerEvent) {
    if (event.button !== 0) return;
    let axis: 'x' | 'y' | null = null;
    let last = 0;
    swiped = false;
    trackPointer(
      event,
      {
        move: (e) => {
          const mx = e.clientX - event.clientX;
          const my = e.clientY - event.clientY;
          axis ??= Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
          if (axis === 'x') {
            swiped = true;
            last = mx;
          }
        },
        end: () => {
          if (axis === 'x') {
            const dir = swipeDirection(last, 45);
            if (dir) move(dir);
          }
          if (swiped) setTimeout(() => { swiped = false; }, 60);
        },
      },
      8,
    );
  }

  function guardClick(event: MouseEvent) {
    if (!swiped) return;
    event.stopPropagation();
    event.preventDefault();
    swiped = false;
  }

  /** Les cases changent avec le niveau : le focus suit, sinon il retombe sur la page. */
  async function show(next: Level) {
    level = next;
    await tick();
    (root?.querySelector<HTMLElement>('.grid [aria-pressed="true"]') ?? root?.querySelector<HTMLElement>('.grid button'))?.focus();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onclose();
  }
</script>

<svelte:window onkeydowncapture={onkeydown} />

<div bind:this={root} class="picker">
  <div class="head">
    <button
      type="button"
      class="title"
      disabled={level === 'years'}
      title={level === 'days' ? m.pln_a_choose_month() : level === 'months' ? m.pln_a_choose_year() : undefined}
      onclick={() => show(level === 'days' ? 'months' : 'years')}
    >
      <span aria-live="polite">{title}</span>
    </button>
    <button type="button" class="btn btn-tonal nav" aria-label={m.cal_prev()} onclick={() => move(-1)}>
      <Papicon icon="chevron-left" size={15} />
    </button>
    <button type="button" class="btn btn-tonal nav" aria-label={m.cal_next()} onclick={() => move(1)}>
      <Papicon icon="chevron-right" size={15} />
    </button>
  </div>

  <div class="picker-body" role="presentation" onpointerdown={swipeGrid} onclickcapture={guardClick}>
    {#key `${level}-${navTick}`}
      <div in:fly={{ x: $prefersReducedMotion || !slideDir ? 0 : slideDir * 36, duration: $prefersReducedMotion ? 0 : 200 }}>
        {#if level === 'days'}
          <div class="grid days weekdays" aria-hidden="true">
            {#each weekdays as letter, i (i)}<span>{letter}</span>{/each}
          </div>
          <div class="grid days zoom">
            {#each monthCells(year, month) as day, i (day.getTime())}
              {@const week = isSameDay(mondayOf(day), weekStart)}
              {@const on = isSameDay(day, date)}
              {@const full = format(day, { day: 'numeric', month: 'long', year: 'numeric' })}
              <button
                type="button"
                class="cell"
                class:week
                class:first={i % 7 === 0}
                class:last={i % 7 === 6}
                class:dim={!week && day.getMonth() !== month}
                class:now={isSameDay(day, today)}
                aria-pressed={on}
                aria-current={isSameDay(day, today) ? 'date' : undefined}
                aria-label={week ? m.pln_a_week_shown({ date: full }) : full}
                onclick={() => { onpick(day); onclose(); }}
              >{day.getDate()}</button>
            {/each}
          </div>
        {:else if level === 'months'}
          <div class="grid track zoom">
            {#each { length: 12 }, i (i)}
              {@const first = new Date(year, i, 1)}
              <button
                type="button"
                class="cell"
                class:now={year === today.getFullYear() && i === today.getMonth()}
                aria-pressed={year === date.getFullYear() && i === date.getMonth()}
                aria-label={format(first, { month: 'long', year: 'numeric' })}
                onclick={() => { month = i; slideDir = 0; void show('days'); }}
              >{capital(format(first, { month: 'short' }))}</button>
            {/each}
          </div>
        {:else}
          <div class="grid track zoom">
            {#each years as y (y)}
              <button
                type="button"
                class="cell"
                class:now={y === today.getFullYear()}
                aria-pressed={y === date.getFullYear()}
                onclick={() => { year = y; slideDir = 0; void show('months'); }}
              >{y}</button>
            {/each}
          </div>
        {/if}
      </div>
    {/key}
  </div>
</div>

<style>
  .picker {
    width: 18.75rem;
    max-width: 100%;
    padding: 0.875rem;
    color: var(--on-surface);
  }
  .picker-body {
    overflow: hidden;
    touch-action: pan-y;
    user-select: none;
  }
  @media (max-width: 767px) {
    .picker {
      width: 100%;
      padding: 0.25rem 0;
    }
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding-bottom: 0.5rem;
  }
  .title {
    margin-right: auto;
    padding: 0.375rem 0.6875rem;
    border-radius: 9999px;
    font-size: 0.9375rem;
    font-weight: 800;
    cursor: pointer;
  }
  .title:hover:not(:disabled) {
    background: var(--surface-container);
  }
  .title:disabled {
    cursor: default;
  }
  .picker .nav {
    width: 1.875rem;
    height: 1.875rem;
    padding: 0;
  }
  .grid {
    display: grid;
    text-align: center;
  }
  .days {
    grid-template-columns: repeat(7, 1fr);
    gap: 0.1875rem 0;
  }
  .weekdays {
    padding-bottom: 0.1875rem;
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }
  .track {
    grid-template-columns: repeat(3, 1fr);
    gap: 0.1875rem;
    padding: 0.3125rem;
    border-radius: 1.25rem;
    background: var(--surface-container);
    box-shadow: inset 0 1px 2px color-mix(in srgb, black 8%, transparent);
  }
  .cell {
    position: relative;
    isolation: isolate;
    height: 2.25rem;
    border-radius: 9999px;
    font-size: 0.8125rem;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.15s, color 0.15s, transform 0.12s;
  }
  .track .cell {
    height: 2.875rem;
  }
  .cell::before {
    content: '';
    position: absolute;
    inset: 3px;
    z-index: -1;
    border-radius: 9999px;
    transition: background-color 0.15s, box-shadow 0.15s;
  }
  .cell:active {
    transform: scale(0.93);
  }
  .days .cell:hover:not(.week) {
    background: var(--surface-container);
  }
  .week {
    border-radius: 0;
    background: var(--surface-container);
  }
  .week.first {
    border-radius: 9999px 0 0 9999px;
  }
  .week.last {
    border-radius: 0 9999px 9999px 0;
  }
  .week:hover::before,
  .track .cell:hover::before {
    background: color-mix(in srgb, var(--surface-container-lowest) 65%, transparent);
  }
  .dim {
    opacity: 0.38;
  }
  .now {
    color: var(--primary-color);
    font-weight: 800;
  }
  .now::after {
    content: '';
    position: absolute;
    bottom: 5px;
    left: 50%;
    width: 5px;
    height: 5px;
    margin-left: -2.5px;
    border-radius: 9999px;
    background: var(--primary-color);
  }
  .cell[aria-pressed='true'] {
    font-weight: 800;
  }
  .cell[aria-pressed='true']::before,
  .cell[aria-pressed='true']:hover::before {
    inset: 1px 3px;
    background: var(--surface-container-lowest);
    box-shadow: 0 0 0 1px var(--glass-quiet-outer), 0 1px 3px color-mix(in srgb, black 14%, transparent);
    animation: pop 0.22s ease;
  }
  .week[aria-pressed='true']::before,
  .week[aria-pressed='true']:hover::before {
    inset: 3px;
  }
  :global(:root.dark) .cell[aria-pressed='true']::before {
    background: var(--surface-container-highest);
  }
  .zoom {
    animation: zoom 0.22s ease;
  }
  @keyframes zoom {
    from { opacity: 0; transform: scale(0.9); }
  }
  @keyframes pop {
    from { opacity: 0; transform: scale(0.96) translateY(-4px); }
  }
  /* Dans une feuille sur téléphone : toute la largeur, cibles de 44 px. */
  @media (max-width: 767px) {
    .picker {
      width: 100%;
      padding: 0;
    }
    .title,
    .cell {
      min-height: 2.75rem;
    }
    .picker .nav {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .zoom,
    .cell::before {
      animation: none;
    }
    .cell {
      transition: none;
    }
  }
</style>
