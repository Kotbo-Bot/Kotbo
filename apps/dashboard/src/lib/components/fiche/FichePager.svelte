<!-- Sections balayables : la voisine est réellement rendue à côté, les deux pages glissent ensemble. -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { swipeable, type SwipeOptions } from '../analytics/swipe';

  const {
    swipe,
    ids,
    active,
    children,
  }: {
    swipe: SwipeOptions;
    /** Sections dans l'ordre du balayage. */
    ids: string[];
    active: string;
    /** `preview` : voisine montrée pendant le geste, qui ne doit rien charger. */
    children: Snippet<[id: string, preview: boolean]>;
  } = $props();

  let node = $state<HTMLElement>();
  let side = $state<1 | -1 | null>(null);
  let offset = $state(0);

  function peek(next: 1 | -1 | null) {
    // La voisine s'aligne sur ce qui est visible, pas sur le haut d'une section défilée.
    if (next !== null && side === null && node?.parentElement) {
      offset = Math.max(0, node.parentElement.getBoundingClientRect().top - node.getBoundingClientRect().top);
    }
    side = next;
  }

  const panes = $derived.by(() => {
    const index = ids.indexOf(active);
    const neighbour = side === null || index < 0 ? undefined : ids[index + side];
    if (neighbour === undefined) return [{ id: active, at: 0 }];
    const both = [{ id: active, at: 0 }, { id: neighbour, at: side! }];
    return side === 1 ? both : both.reverse();
  });
</script>

<div bind:this={node} class="pager" use:swipeable={{ ...swipe, peek }}>
  {#each panes as pane (pane.id)}
    <div class="pager__pane" class:pager__pane--side={pane.at !== 0} style={pane.at === 0 ? '' : `left: ${pane.at * 100}%; top: ${offset}px`} inert={pane.at !== 0}>
      {@render children(pane.id, pane.at !== 0)}
    </div>
  {/each}
</div>

<style>
  .pager {
    position: relative;
    flex: 1 0 auto;
    min-height: 60vh;
  }
  .pager__pane > :global(* + *) {
    margin-top: 0.75rem;
  }
  .pager__pane--side {
    position: absolute;
    width: 100%;
    padding-left: 0;
  }
</style>
