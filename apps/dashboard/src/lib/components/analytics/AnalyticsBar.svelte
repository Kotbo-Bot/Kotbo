<!--
  La seule barre de la page Analytics : les catégories (les moins consultées
  sous « Plus »), puis la période, les filtres et les actions. Une catégorie à
  plusieurs vues les affiche à la place des catégories ; quand elles ne tiennent
  pas sur une ligne (téléphone compris), le nom de la vue ouverte en est le menu.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { AdaptivePopover, DrillNav } from '@kotbo/ui';
  import AnalyticsFilterBar from './AnalyticsFilterBar.svelte';
  import Papicon from '../Papicon.svelte';
  import { m } from '../../i18n';
  import { analyticsFilters as filters } from './analyticsFilters.svelte';

  export interface BarCategory {
    id: string;
    label: string;
    /** « more » : toujours rangée sous « Plus » ; les autres n'y vont que si la place manque. */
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

<div class="anx-bar">
  <DrillNav
    categories={categories.map((c) => ({ ...c, more: c.place === 'more' }))}
    {active}
    {onselect}
    {views}
    {view}
    {onview}
    label={m.anx_nav_label()}
    moreLabel={m.anx_nav_more()}
    backLabel={(section) => m.anx_nav_back({ section })}
    lockedLabel={m.anx_plus_plan()}
  >
    {#snippet footer()}
      <span class="anx-bar__elsewhere">{m.anx_nav_elsewhere()}</span>
      <a class="anx-bar__item" href="/pulse">{m.nav_pulse()}</a>
      <a class="anx-bar__item" href="/invitations">{m.nav_invitations()}</a>
    {/snippet}
  </DrillNav>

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
    .anx-bar {
      transition: none;
    }
  }

  @media (max-width: 639px) {
    .anx-bar__controls {
      width: 100%;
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
