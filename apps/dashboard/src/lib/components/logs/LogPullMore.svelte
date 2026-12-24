<!--
  Tirage élastique en bas de liste (doigt seul) : le contenu remonte avec
  résistance, une pastille s'anime, et au-delà du seuil on charge la suite.
  Le bouton « jours précédents » reste l'équivalent au clavier.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { swipeAxis } from '@kotbo/ui';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import { PULL_THRESHOLD, stretch } from '../../logs/pull';

  let { enabled, onmore, children }: { enabled: boolean; onmore: () => void; children: Snippet } = $props();

  let root = $state<HTMLDivElement>();
  let pull = $state(0);
  let start: { x: number; y: number; axis: 'x' | 'y' | null } | null = null;
  const ready = $derived(pull >= PULL_THRESHOLD);

  // Le bas de la liste est visible : rien à faire défiler avant de tirer.
  const atBottom = () => !!root && root.getBoundingClientRect().bottom <= window.innerHeight - 8;

  function down(event: TouchEvent) {
    const t = event.touches[0];
    start = enabled && event.touches.length === 1 && root?.contains(event.target as Node) && atBottom() ? { x: t.clientX, y: t.clientY, axis: null } : null;
  }
  function move(event: TouchEvent) {
    if (!start) return;
    const t = event.touches[0];
    start.axis ??= swipeAxis(t.clientX - start.x, t.clientY - start.y);
    if (start.axis === 'y') pull = stretch(start.y - t.clientY);
  }
  function up() {
    if (start && ready) onmore();
    start = null;
    pull = 0;
  }
</script>

<svelte:window ontouchstart={down} ontouchmove={move} ontouchend={up} ontouchcancel={up} />

<div bind:this={root} class="flex flex-col gap-2.5 motion-safe:transition-transform {pull ? '!duration-0' : 'duration-300'}" style:transform={pull ? `translateY(${-pull}px)` : null}>
  {@render children()}
</div>

{#if pull}
  <div class="pointer-events-none fixed inset-x-0 bottom-20 z-20 flex flex-col items-center gap-1" style:opacity={Math.min(1, pull / 40)} aria-hidden="true">
    <span class="flex h-9 w-9 items-center justify-center rounded-full {ready ? 'bg-primary text-on-primary' : 'bg-surface-container text-primary'}" style:transform="scale({0.6 + Math.min(1, pull / PULL_THRESHOLD) * 0.4}) rotate({ready ? 180 : pull * 2.4}deg)">
      <Papicon icon="chevron-down" size={18} />
    </span>
    <span class="text-xs font-bold text-primary">{ready ? m.lgj_pull_release() : m.lgj_pull_hint()}</span>
  </div>
{/if}
