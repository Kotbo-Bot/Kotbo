<!-- Les quatre états d'une liste de cartes : chargement, vide, aucun résultat, grille. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { EmptyState } from '../../ui';

  let {
    loading,
    total,
    shown,
    emptyIcon,
    emptyTitle,
    emptyDescription,
    newLabel,
    onnew,
    noResultTitle,
    noResultDescription,
    resetLabel,
    onreset,
    children,
  }: {
    loading: boolean;
    /** Éléments au total, filtre ignoré. */
    total: number;
    /** Éléments après filtre. */
    shown: number;
    emptyIcon: string;
    emptyTitle: string;
    emptyDescription: string;
    newLabel: string;
    onnew: () => void;
    noResultTitle: string;
    noResultDescription: string;
    resetLabel: string;
    onreset: () => void;
    children: Snippet;
  } = $props();
</script>

{#if loading && total === 0}
  <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
    {#each Array(3) as _}
      <div class="h-44 animate-pulse rounded-xl bg-surface-container/40"></div>
    {/each}
  </div>
{:else if total === 0}
  <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} actionLabel={newLabel} onAction={onnew} />
{:else if shown === 0}
  <EmptyState icon="search" title={noResultTitle} description={noResultDescription} actionLabel={resetLabel} actionIcon="x" onAction={onreset} />
{:else}
  <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
    {@render children()}
  </div>
{/if}
