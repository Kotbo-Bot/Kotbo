<!--
  La seule barre de la page Analytics : les catégories (les moins consultées
  sous « Plus »), puis la période, les filtres et les actions. Une catégorie à
  plusieurs vues les affiche à la place des catégories ; quand elles ne tiennent
  pas sur une ligne (téléphone compris), le nom de la vue ouverte en est le menu.
-->
<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { prefersReducedMotion } from 'svelte/motion';
  import { AdaptivePopover } from '@kotbo/ui';
  import { Tabs } from '../ui';
  import AnalyticsFilterBar from './AnalyticsFilterBar.svelte';
  import Papicon from '../Papicon.svelte';
  import { m } from '../../i18n';
  import { analyticsFilters as filters } from './analyticsFilters.svelte';

  export interface BarCategory {
    id: string;
    label: string;
    /** Toujours visible, visible à partir de la tablette, ou rangée sous « Plus ». */
    place: 'main' | 'wide' | 'more';
    locked: boolean;
    /** Nombre de vues ouvertes : à plusieurs, elles prennent la barre. */
    views: number;
  }

  const {
    categories,
    active,
    onselect,
    views,
    view,
    onview,
    filterable = true,
    actions,
  }: {
    categories: BarCategory[];
    active: string;
    onselect: (id: string) => void;
    /** Les vues ouvertes de la catégorie affichée. */
    views: { id: string; label: string }[];
    view: string;
    onview: (id: string) => void;
    /** Faux pour une vue que les filtres de portée ne touchent pas. */
    filterable?: boolean;
    actions?: Snippet;
  } = $props();

  const phone = new MediaQuery('max-width: 639px');
  let barWidth = $state(0);
  /** Largeur que réclament les vues en onglets, gardée pour la catégorie mesurée. */
  let need = $state({ id: '', width: 0 });
  const compact = $derived(phone.current || (need.id === active && need.width > barWidth));
  const tabs = $derived(categories.filter((c) => c.place === 'main' || (c.place === 'wide' && barWidth >= 720)));
  const more = $derived(categories.filter((c) => !tabs.includes(c)));
  /** La catégorie ouverte quand elle est rangée sous « Plus », qui prend alors son nom. */
  const hidden = $derived(more.find((c) => c.id === active));

  /** « Retour » montre les catégories sans quitter la vue ; changer de vue les referme. */
  let browsing = $derived.by(() => {
    void view;
    return false;
  });
  const merged = $derived(views.length > 1 && !browsing);
  const activeLabel = $derived(categories.find((c) => c.id === active)?.label ?? '');

  const EASE = 'cubic-bezier(0.3, 1, 0.4, 1)';
  let nav = $state<HTMLElement>();
  /** La catégorie cliquée, le temps qu'elle rejoigne la gauche de la barre. */
  let leaving = $state('');

  /** La barre passe d'une largeur à l'autre sans saut. */
  async function resize(from: number) {
    await tick();
    if (!nav || prefersReducedMotion.current) return;
    nav.animate(
      [{ width: `${from}px`, overflow: 'hidden' }, { width: `${nav.offsetWidth}px`, overflow: 'hidden' }],
      { duration: 340, easing: EASE },
    );
  }

  async function select(id: string) {
    if (!nav || leaving) return;
    const tab = nav.querySelector<HTMLElement>(`.anx-bar__tabs [data-tab="${id}"]`);
    const slides = tab && !prefersReducedMotion.current && (categories.find((c) => c.id === id)?.views ?? 0) > 1;
    let slide: Animation | undefined;
    if (slides) {
      leaving = id;
      const shift = tab.getBoundingClientRect().left - nav.getBoundingClientRect().left - 5;
      slide = tab.animate([{ transform: 'none' }, { transform: `translateX(${-shift}px)` }], { duration: 340, easing: EASE, fill: 'forwards' });
      await slide.finished;
    }
    const from = nav.offsetWidth;
    browsing = false;
    if (id !== active) onselect(id);
    await resize(from);
    slide?.cancel();
    leaving = '';
  }

  function back() {
    const from = nav?.offsetWidth ?? 0;
    browsing = true;
    void resize(from);
  }

  /** Sans barre de défilement visible, la molette fait défiler les onglets qui dépassent. */
  function wheel(event: WheelEvent) {
    const list = (event.target as HTMLElement).closest<HTMLElement>('[role="tablist"]');
    if (!list || list.scrollWidth <= list.clientWidth || !event.deltaY) return;
    event.preventDefault();
    list.scrollLeft += event.deltaY;
  }

  /** La pastille de la vue active glisse de l’une à l’autre ; en défilement, elle reste centrée. */
  function pill(node: HTMLElement) {
    const list = node.querySelector<HTMLElement>('[role="tablist"]');
    if (!list) return;
    let ready = 0;
    const place = () => {
      const tab = list.querySelector<HTMLElement>('.tab-button.active');
      if (!tab) return;
      const back = node.previousElementSibling as HTMLElement | null;
      need = { id: active, width: list.scrollWidth + (back?.offsetWidth ?? 0) + 16 };
      list.style.setProperty('--pill-x', `${tab.offsetLeft}px`);
      list.style.setProperty('--pill-y', `${tab.offsetTop}px`);
      list.style.setProperty('--pill-w', `${tab.offsetWidth}px`);
      list.style.setProperty('--pill-h', `${tab.offsetHeight}px`);
      list.scrollLeft = tab.offsetLeft - (list.clientWidth - tab.offsetWidth) / 2;
      // Pas de glissade depuis le coin à la première pose.
      ready ||= requestAnimationFrame(() => (list.dataset.pill = 'ready'));
    };
    const changes = new MutationObserver(place);
    changes.observe(list, { subtree: true, childList: true, attributeFilter: ['class'] });
    const sizes = new ResizeObserver(place);
    sizes.observe(list);
    return {
      destroy() {
        cancelAnimationFrame(ready);
        changes.disconnect();
        sizes.disconnect();
      },
    };
  }

  const periodLabel = $derived(
    {
      '1': m.an_period_24h(),
      '7': m.an_period_7d(),
      '30': m.an_period_30d(),
      '90': m.an_period_90d(),
      '365': m.an_period_365d(),
      custom: m.an_period_custom(),
    }[filters.period],
  );
  const scopeCount = $derived(filters.activeScopeFilters + (filters.includeBots ? 1 : 0));
</script>

<div class="anx-bar" bind:clientWidth={barWidth}>
  <nav bind:this={nav} onwheel={wheel} class="anx-bar__nav" class:anx-bar__nav--leaving={leaving} aria-label={m.anx_nav_label()}>
    {#if merged}
      <button
        type="button"
        class="anx-bar__back"
        aria-label={m.anx_nav_back({ section: activeLabel })}
        onclick={back}
      >
        <Papicon icon="chevron-left" size={14} />
        {activeLabel}
      </button>
      {#if compact}
        <div class="anx-bar__slider">
          <div class="anx-bar__views">
            <AdaptivePopover label={views.find((v) => v.id === view)?.label ?? activeLabel} title={activeLabel} triggerClass="anx-pick" sheetStart="half">
              {#snippet children(close)}
                {#each views as item (item.id)}
                  <button
                    type="button"
                    class="anx-bar__item"
                    aria-current={item.id === view ? 'page' : undefined}
                    onclick={() => {
                      close();
                      onview(item.id);
                    }}
                  >
                    <span class="truncate">{item.label}</span>
                    {#if item.id === view}<Papicon icon="check" size={14} />{/if}
                  </button>
                {/each}
              {/snippet}
            </AdaptivePopover>
          </div>
        </div>
      {:else}
        <div class="anx-bar__slider" use:pill>
          <Tabs label={activeLabel} tabs={views} active={view} onchange={onview} class="anx-bar__views" />
        </div>
      {/if}
    {:else}
    <Tabs
      label={m.anx_nav_label()}
      tabs={tabs.map((c) => ({ id: c.id, label: c.label }))}
      active={leaving || (browsing ? '' : active)}
      onchange={select}
      class="anx-bar__tabs"
    />
    <div class="anx-bar__more">
      <AdaptivePopover label={hidden?.label ?? m.anx_nav_more()} triggerClass={hidden ? 'anx-more anx-more--on' : 'anx-more'}>
        {#snippet children(close)}
          {#each more as category (category.id)}
            <button
              type="button"
              class="anx-bar__item"
              aria-current={category.id === active ? 'page' : undefined}
              onclick={() => {
                close();
                select(category.id);
              }}
            >
              <span class="truncate">{category.label}</span>
              {#if category.locked}<span title={m.anx_plus_plan()}><Papicon icon="Lock" size={14} /></span>{/if}
            </button>
          {/each}
          <span class="anx-bar__elsewhere">{m.anx_nav_elsewhere()}</span>
          <a class="anx-bar__item" href="/pulse">{m.nav_pulse()}</a>
          <a class="anx-bar__item" href="/invitations">{m.nav_invitations()}</a>
        {/snippet}
      </AdaptivePopover>
    </div>
    {/if}
  </nav>

  <div class="anx-bar__controls">
    <AdaptivePopover label={periodLabel} align="start">
      {#snippet children()}
        <AnalyticsFilterBar part="period" />
      {/snippet}
    </AdaptivePopover>
    {#if filterable}
      <AdaptivePopover label={scopeCount > 0 ? m.anx_filters_count({ count: scopeCount }) : m.anx_filters()}>
        {#snippet children()}
          <AnalyticsFilterBar part="scope" />
        {/snippet}
      </AdaptivePopover>
    {/if}
    {@render actions?.()}
  </div>
</div>

<style>
  .anx-bar {
    position: sticky;
    top: var(--app-navbar-height);
    /* Même durée que le header mobile qui se replie. */
    transition: top 220ms ease;
    z-index: 20;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
    padding: 0.5rem 0;
    background: var(--color-surface);
    border-bottom: 1px solid var(--color-outline-variant);
  }

  /* Les onglets et « Plus » forment un seul groupe : c’est lui qui porte le fond. */
  .anx-bar__nav {
    display: flex;
    align-items: center;
    gap: 0.125rem;
    min-width: 0;
    max-width: 100%;
    padding: 0.25rem;
    border-radius: 1.25rem;
    border: 1px solid var(--color-outline-variant);
    background: var(--surface-container);
  }

  .anx-bar__nav :global(.anx-bar__tabs),
  .anx-bar__nav :global(.anx-bar__views) {
    padding: 0;
    border: 0;
    background: transparent;
    /* Une seule ligne à toutes les largeurs : ce qui dépasse défile. */
    min-width: 0;
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .anx-bar__nav :global(.tab-button) {
    flex-shrink: 0;
  }

  .anx-bar__back {
    display: inline-flex;
    flex-shrink: 0;
    align-items: center;
    gap: 0.375rem;
    align-self: stretch;
    margin-right: 0.25rem;
    padding: 0.375rem 0.75rem;
    border-right: 1px solid var(--color-outline-variant);
    border-radius: 999px 0 0 999px;
    font-size: 0.8125rem;
    font-weight: 700;
    white-space: nowrap;
    color: var(--on-surface);
  }

  .anx-bar__back:hover {
    background: var(--surface-hover);
  }

  .anx-bar__back :global(svg) {
    transition: transform 160ms ease;
  }

  .anx-bar__back:hover :global(svg) {
    transform: translateX(-3px);
  }

  /* Les vues sortent de derrière le bouton de la catégorie. */
  .anx-bar__slider {
    min-width: 0;
    overflow: hidden;
  }

  .anx-bar__nav :global(.anx-bar__views) {
    animation: anx-views-out 380ms cubic-bezier(0.3, 1, 0.4, 1) backwards;
  }

  .anx-bar__nav :global(.anx-bar__tabs) {
    animation: anx-back-in 260ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
  }

  /* Pendant que la catégorie choisie glisse, le reste s'efface. */
  .anx-bar__nav :global(.anx-bar__tabs .tab-button),
  .anx-bar__more {
    transition: opacity 200ms ease;
  }

  .anx-bar__nav--leaving :global(.anx-bar__tabs .tab-button:not(.active)),
  .anx-bar__nav--leaving .anx-bar__more {
    opacity: 0;
  }

  .anx-bar__nav--leaving :global(.anx-bar__tabs .tab-button.active) {
    z-index: 1;
  }

  @keyframes -global-anx-views-out {
    from { transform: translateX(-100%); }
  }

  @keyframes -global-anx-back-in {
    from { opacity: 0; transform: translateX(-12px); }
  }

  .anx-bar__nav :global(.anx-bar__views) {
    position: relative;
  }

  .anx-bar__nav :global(.anx-bar__views)::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    width: var(--pill-w, 0);
    height: var(--pill-h, 0);
    border-radius: 999px;
    background: var(--color-primary-container);
    transform: translate(var(--pill-x, 0), var(--pill-y, 0));
  }

  .anx-bar__nav :global(.anx-bar__views[data-pill='ready'])::before {
    transition:
      transform 360ms cubic-bezier(0.3, 1.3, 0.5, 1),
      width 360ms cubic-bezier(0.3, 1.3, 0.5, 1);
  }

  .anx-bar__nav :global(.anx-bar__views .tab-button.active) {
    background: transparent;
    box-shadow: none;
    color: var(--color-on-primary-container, var(--on-primary-container-color));
  }

  .anx-bar__nav :global(.anx-more) {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.375rem 0.875rem;
    border-radius: 999px;
    font-size: 0.8125rem;
    font-weight: 500;
    white-space: nowrap;
    color: var(--on-surface-variant);
  }

  .anx-bar__nav :global(.anx-more:hover) {
    background: var(--surface-hover);
    color: var(--on-surface);
  }

  .anx-bar__nav :global(.anx-more--on) {
    background: var(--surface-container-lowest);
    font-weight: 600;
    color: var(--on-surface);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
  }

  .anx-bar__views :global(.adaptive-popover),
  .anx-bar__views :global(.anx-pick) {
    width: 100%;
  }

  /* La vue ouverte : toute la largeur restante, à portée de pouce. */
  .anx-bar__views :global(.anx-pick) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-width: 14rem;
    gap: 0.5rem;
    min-height: 2.5rem;
    padding: 0 0.875rem;
    border-radius: 999px;
    background: var(--color-primary-container);
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--color-on-primary-container, var(--on-primary-container-color));
  }

  .anx-bar__controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .anx-bar__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    width: 100%;
    min-height: 2.5rem;
    flex-shrink: 0;
    padding: 0 0.75rem;
    border-radius: 0.75rem;
    font-size: 0.875rem;
    font-weight: 500;
    text-align: left;
    color: var(--color-on-surface);
  }

  .anx-bar__item:hover,
  .anx-bar__item[aria-current='page'] {
    background: var(--color-surface-container);
  }

  .anx-bar__elsewhere {
    padding: 0.5rem 0.75rem 0;
    border-top: 1px solid var(--color-outline-variant);
    font-size: 0.75rem;
    color: var(--color-on-surface-variant);
  }

  @media (prefers-reduced-motion: reduce) {
    .anx-bar,
    .anx-bar__back :global(svg),
    .anx-bar__nav :global(.anx-bar__tabs),
    .anx-bar__nav :global(.anx-bar__views),
    .anx-bar__nav :global(.anx-bar__views)::before {
      animation: none;
      transition: none;
    }
  }

  @media (max-width: 639px) {
    .anx-bar__nav,
    .anx-bar__controls {
      width: 100%;
    }

    .anx-bar__slider {
      flex: 1;
    }

    .anx-bar__back {
      padding-inline: 0.5rem;
    }

    /* Quatre catégories et « Plus » tiennent sans défilement. */
    .anx-bar :global(.anx-bar__tabs) {
      flex: 1;
    }

    .anx-bar :global(.anx-bar__tabs .tab-button) {
      flex: 1 1 auto;
      justify-content: center;
      padding-inline: 0.25rem;
    }

    .anx-bar__nav :global(.anx-more) {
      padding-inline: 0.5rem;
    }

    /* Période et filtres prennent la place ; les actions gardent leur taille. */
    .anx-bar__controls > :global(.popover) {
      flex: 1 1 auto;
    }

    .anx-bar__controls {
      flex-wrap: nowrap;
      gap: 0.375rem;
    }

    .anx-bar__controls :global(.btn) {
      min-width: 2.5rem;
      padding-inline: 0.625rem;
    }

    /* Vues enregistrées : le signet et son compte, le libellé reste lu par les lecteurs d’écran. */
    .anx-bar__controls :global(.views .btn) {
      gap: 0.25rem;
      font-size: 0;
    }
  }
</style>
