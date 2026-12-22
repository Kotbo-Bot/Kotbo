<!--
  La mer entière, à déplacer et agrandir. Le brouillard de guerre est toujours là à l'ouverture :
  un admin qui joue ne doit pas découvrir la carte sans l'avoir voulu.
-->
<script lang="ts">
  import { fetchArchipelagoChart } from '../../api';
  import { m } from '../../i18n';
  import Skeleton from '../Skeleton.svelte';
  import { Button } from '../ui';
  import { WHOLE_CHART, ZOOM_MAX, ZOOM_MIN, pan, zoomAt, type ChartView } from './chartView';

  const { canReveal }: { canReveal: boolean } = $props();

  const ZOOM_STEP = 1.5;
  /** Part du cadre parcourue à chaque flèche. */
  const KEY_STEP = 0.1;
  const CENTER = { x: 0.5, y: 0.5 };

  let frame = $state<HTMLDivElement>();
  let view = $state<ChartView>(WHOLE_CHART);
  let foggy = $state(true);
  let attempt = $state(0);
  let url = $state<string | null>(null);
  let failed = $state(false);

  $effect(() => {
    void attempt;
    const fog = foggy;
    let current: string | null = null;
    let stale = false;
    url = null;
    failed = false;
    void fetchArchipelagoChart(fog).then((loaded) => {
      if (stale) {
        if (loaded) URL.revokeObjectURL(loaded);
        return;
      }
      current = url = loaded;
      failed = !loaded;
    });
    return () => {
      stale = true;
      if (current) URL.revokeObjectURL(current);
    };
  });

  const pointOf = (event: { clientX: number; clientY: number }) => {
    const rect = frame!.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
  };

  function zoomCenter(factor: number) {
    view = zoomAt(view, factor, CENTER);
  }

  /** En bout de course, la molette rend la main à la page. */
  function onWheel(event: WheelEvent) {
    const next = zoomAt(view, Math.exp(-event.deltaY * 0.002), pointOf(event));
    if (next.zoom === view.zoom) return;
    event.preventDefault();
    view = next;
  }

  // Un doigt ou la souris déplace, deux doigts agrandissent.
  // `ondragstart` est neutralisé : une sélection de texte dans la page couperait le geste.
  const pointers = new Map<number, { x: number; y: number }>();

  function onPointerDown(event: PointerEvent) {
    pointers.set(event.pointerId, pointOf(event));
    frame!.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent) {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    const now = pointOf(event);
    const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
    pointers.set(event.pointerId, now);
    if (!other) {
      view = pan(view, now.x - before.x, now.y - before.y);
      return;
    }
    const spread = (point: { x: number; y: number }) => Math.max(1, Math.hypot(point.x - other.x, point.y - other.y));
    view = zoomAt(view, spread(now) / spread(before), { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 });
  }

  const onPointerEnd = (event: PointerEvent) => pointers.delete(event.pointerId);

  function onKeydown(event: KeyboardEvent) {
    // Ctrl et + agrandit la page, pas la carte.
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const move = { ArrowLeft: [KEY_STEP, 0], ArrowRight: [-KEY_STEP, 0], ArrowUp: [0, KEY_STEP], ArrowDown: [0, -KEY_STEP] }[event.key];
    if (move) view = pan(view, move[0], move[1]);
    else if (event.key === '+') zoomCenter(ZOOM_STEP);
    else if (event.key === '-') zoomCenter(1 / ZOOM_STEP);
    else return;
    event.preventDefault();
  }
</script>

<div class="space-y-2">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <p class="text-xs text-on-surface-variant">{foggy ? m.arcp_chart_hint() : m.arcp_chart_revealed()}</p>
    <div class="flex items-center gap-2">
      {#if canReveal}
        <Button size="sm" variant="ghost" icon={foggy ? 'Eye' : 'EyeOff'} onclick={() => (foggy = !foggy)}>
          {foggy ? m.arcp_chart_reveal() : m.arcp_chart_cover()}
        </Button>
      {/if}
      <Button size="sm" icon="Minus" aria-label={m.d6_gig_zoom_out()} title={m.d6_gig_zoom_out()} disabled={!url || view.zoom <= ZOOM_MIN} onclick={() => zoomCenter(1 / ZOOM_STEP)} />
      <Button size="sm" icon="Plus" aria-label={m.d6_gig_zoom_in()} title={m.d6_gig_zoom_in()} disabled={!url || view.zoom >= ZOOM_MAX} onclick={() => zoomCenter(ZOOM_STEP)} />
    </div>
  </div>

  {#if failed}
    <div class="flex flex-col items-center justify-center gap-3 rounded-xl border border-outline-variant/30 p-10 text-sm text-on-surface-variant">
      <p>{m.arcp_chart_error()}</p>
      <Button size="sm" icon="Refresh" onclick={() => attempt++}>{m.arcp_retry()}</Button>
    </div>
  {:else if !url}
    <Skeleton height="min(60vw, 520px)" />
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      bind:this={frame}
      class="relative overflow-hidden rounded-xl border border-outline-variant/30 select-none focus-visible:outline-2 focus-visible:outline-primary {view.zoom > ZOOM_MIN ? 'cursor-grab active:cursor-grabbing' : ''}"
      style:touch-action={view.zoom > ZOOM_MIN ? 'none' : 'pan-y'}
      role="group"
      aria-label={m.arcp_chart_label()}
      tabindex="0"
      onwheel={onWheel}
      ondragstart={(event) => event.preventDefault()}
      onpointerdown={onPointerDown}
      onpointermove={onPointerMove}
      onpointerup={onPointerEnd}
      onpointercancel={onPointerEnd}
      onkeydown={onKeydown}
    >
      <img
        src={url}
        alt={foggy ? m.arcp_chart_alt() : m.arcp_chart_alt_revealed()}
        class="block w-full origin-top-left"
        draggable="false"
        style:transform="translate({view.x * 100}%, {view.y * 100}%) scale({view.zoom})"
      />
    </div>
  {/if}
</div>
