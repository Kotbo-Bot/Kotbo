<!--
  La mer entière, à déplacer et agrandir. Le brouillard de guerre est toujours là à l'ouverture :
  un admin qui joue ne doit pas découvrir la carte sans l'avoir voulu.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import type { ArchipelagoChartArea, ArchipelagoLife } from '@kotbo/shared';
  import { fetchArchipelagoChart, fetchArchipelagoLife } from '../../api';
  import { m } from '../../i18n';
  import Skeleton from '../Skeleton.svelte';
  import { Button } from '../ui';
  import ArchipelagoLifeLayer from './ArchipelagoLife.svelte';
  import { WHOLE_CHART, ZOOM_MAX, ZOOM_MIN, coversView, detailArea, pan, zoomAt, type ChartView } from './chartView';

  const { canReveal }: { canReveal: boolean } = $props();

  const ZOOM_STEP = 1.5;
  /** Part du cadre parcourue à chaque flèche. */
  const KEY_STEP = 0.1;
  const CENTER = { x: 0.5, y: 0.5 };

  /** La carte suit les joueurs tant que la page est regardée. */
  const REFRESH_MS = 20_000;
  /** Le détail attend que le geste se pose. */
  const DETAIL_DELAY_MS = 300;

  type Detail = { url: string; area: ArchipelagoChartArea };

  let frame = $state<HTMLDivElement>();
  let view = $state<ChartView>(WHOLE_CHART);
  let foggy = $state(true);
  let attempt = $state(0);
  let life = $state<ArchipelagoLife | null>(null);
  let url = $state<string | null>(null);
  let detail = $state<Detail | null>(null);
  let failed = $state(false);

  $effect(() => {
    void attempt;
    const fog = foggy;
    let ground: string | null = null;
    let stale = false;
    life = null;
    url = null;
    failed = false;

    /** Les bateaux bougent souvent ; le fond, plus lourd, ne se recharge que s'il a changé. */
    async function refresh() {
      const next = await fetchArchipelagoLife(fog);
      if (stale || (!next && ground)) return;
      const image = next && (!ground || next.revision !== life?.revision) ? await fetchArchipelagoChart(fog) : null;
      if (stale) {
        if (image) URL.revokeObjectURL(image);
        return;
      }
      if (image) {
        if (ground) URL.revokeObjectURL(ground);
        ground = url = image;
      }
      if (!next || !ground) failed = true;
      // Fond en échec : l'ancienne révision reste, il sera redemandé au tour suivant.
      else life = image || next.revision === life?.revision ? next : { ...next, revision: life?.revision ?? '' };
    }

    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden && ground) void refresh();
    }, REFRESH_MS);
    return () => {
      stale = true;
      clearInterval(timer);
      if (ground) URL.revokeObjectURL(ground);
    };
  });

  function dropDetail() {
    if (detail) URL.revokeObjectURL(detail.url);
    detail = null;
  }

  // Un nouveau fond périme le détail. Sans lui, la vue reste celle du fond agrandi.
  $effect(() => {
    void url;
    return () => untrack(dropDetail);
  });

  $effect(() => {
    const area = url ? detailArea(view) : null;
    const fog = foggy;
    if (!area || (detail && coversView(detail.area, view))) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const image = await fetchArchipelagoChart(fog, area);
      if (!image) return;
      if (stale) return URL.revokeObjectURL(image);
      dropDetail();
      detail = { url: image, area };
    }, DETAIL_DELAY_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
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
  {:else if !url || !life}
    <Skeleton height="min(60vw, 520px)" />
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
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
      style:aspect-ratio={life.ratio}
    >
      <div class="absolute" style="left:{view.x * 100}%;top:{view.y * 100}%;width:{view.zoom * 100}%;height:{view.zoom * 100}%">
        <img src={url} alt={foggy ? m.arcp_chart_alt() : m.arcp_chart_alt_revealed()} class="absolute inset-0 size-full max-w-none" draggable="false" />
        {#if detail}
          <img
            src={detail.url}
            alt=""
            class="absolute max-w-none"
            draggable="false"
            style="left:{detail.area.x * 100}%;top:{detail.area.y * 100}%;width:{100 / detail.area.zoom}%;height:{100 / detail.area.zoom}%"
          />
        {/if}
        <ArchipelagoLifeLayer {life} />
      </div>
    </div>
  {/if}
</div>
