<!-- Image d'une preuve : clic pour zoomer, molette ou pincement, glisser pour déplacer, rotation. -->
<script lang="ts">
  import { userPrefs } from '../../stores/userPreferences.svelte';
  import { onMount } from 'svelte';
  import Papicon from '../Papicon.svelte';
  import { MAX_ZOOM, clampView, zoomAbout, type ZoomView } from '../../sanctions/imageZoom';
  import { m } from '../../i18n';

  const { src, alt }: { src: string; alt: string } = $props();

  let stage: HTMLDivElement | undefined = $state();
  let img: HTMLImageElement | undefined = $state();
  let view = $state<ZoomView>({ s: 1, x: 0, y: 0 });
  let turns = $state(0);
  let moving = $state(false);
  let failed = $state(false);
  let stageW = $state(0);
  let stageH = $state(0);
  // Taille affichée au zoom 1 (avant rotation) et largeur réelle : pour le pourcentage et les bornes.
  let shownW = $state(0);
  let shownH = $state(0);
  let naturalW = $state(0);

  const sideways = $derived(turns % 2 !== 0);
  // Couchée, l'image peut dépasser de la scène : on la réduit d'autant.
  const fit = $derived(sideways && shownW && shownH ? Math.min(1, stageW / shownH, stageH / shownW) : 1);
  const box = $derived(
    sideways ? { width: shownH * fit, height: shownW * fit } : { width: shownW, height: shownH },
  );
  const percent = $derived(naturalW ? Math.round((shownW * fit * view.s * 100) / naturalW) : 100);

  const pointers = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  let travelled = 0;
  let pressedImage = false;

  function measure() {
    if (!stage || !img) return;
    stageW = stage.clientWidth;
    stageH = stage.clientHeight;
    shownW = img.offsetWidth;
    shownH = img.offsetHeight;
    naturalW = img.naturalWidth;
    view = clampView(view, box, { width: stageW, height: stageH });
  }

  function zoomAt(next: number, clientX: number, clientY: number) {
    if (!stage) return;
    const r = stage.getBoundingClientRect();
    view = zoomAbout(view, next, clientX - r.left - r.width / 2, clientY - r.top - r.height / 2, box, r);
  }

  function zoomStep(factor: number) {
    view = zoomAbout(view, view.s * factor, 0, 0, box, { width: stageW, height: stageH });
  }

  function reset() {
    view = { s: 1, x: 0, y: 0 };
  }

  function rotate() {
    reset();
    turns -= 1;
  }

  function down(e: PointerEvent) {
    // La capture renvoie ensuite la levée à la scène : on retient ce qu'on a vraiment touché.
    if (pointers.size === 0) {
      pressedImage = e.target === img;
      travelled = 0;
    }
    stage?.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moving = true;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = Math.hypot(a.x - b.x, a.y - b.y);
      travelled = Infinity; // un pincement n'est jamais un clic
    }
  }

  function move(e: PointerEvent) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    travelled += Math.abs(dx) + Math.abs(dy);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomAt(view.s * (d / pinch), (a.x + b.x) / 2, (a.y + b.y) / 2);
      pinch = d;
    } else if (view.s > 1) {
      view = clampView({ s: view.s, x: view.x + dx, y: view.y + dy }, box, { width: stageW, height: stageH });
    }
  }

  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    pinch = 0;
    moving = pointers.size > 0;
    if (e.type === 'pointerup' && pointers.size === 0 && pressedImage && travelled <= 8) {
      if (view.s > 1) reset();
      else zoomAt(2.5, e.clientX, e.clientY);
    }
  }

  function key(e: KeyboardEvent) {
    if (!userPrefs.prefs.singleKeyShortcuts || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') zoomStep(1.4);
    else if (e.key === '-') zoomStep(1 / 1.4);
    else if (e.key === '0') reset();
    else if (e.key === 'r' || e.key === 'R') rotate();
  }

  onMount(() => {
    // Molette non passive : sinon le navigateur fait défiler ou zoomer la page.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(view.s * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    };
    stage?.addEventListener('wheel', wheel, { passive: false });
    window.addEventListener('resize', measure);
    return () => {
      stage?.removeEventListener('wheel', wheel);
      window.removeEventListener('resize', measure);
    };
  });
</script>

<svelte:window onkeydown={key} />

<div
  bind:this={stage}
  class="stage"
  role="presentation"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
>
  {#if failed}
    <p class="text-sm text-white/70">{m.sef_err_details()}</p>
  {:else}
    <img
      bind:this={img}
      {src}
      {alt}
      draggable="false"
      onload={measure}
      onerror={() => (failed = true)}
      style="transform: translate({view.x}px, {view.y}px) scale({view.s * fit}) rotate({turns * 90}deg); cursor: {view.s > 1 ? 'zoom-out' : 'zoom-in'};"
      class:moving
    />
  {/if}
</div>

{#if !failed}
  <div class="bar" role="toolbar" aria-label={m.sef_tools()}>
    <button type="button" title={m.sef_zoom_out()} aria-label={m.sef_zoom_out()} disabled={view.s <= 1} onclick={() => zoomStep(1 / 1.4)}>
      <Papicon icon="minus" size={18} />
    </button>
    <button type="button" class="percent" title={m.sef_zoom_fit()} aria-label={m.sef_zoom_fit()} onclick={reset}>{percent} %</button>
    <button type="button" title={m.sef_zoom_in()} aria-label={m.sef_zoom_in()} disabled={view.s >= MAX_ZOOM} onclick={() => zoomStep(1.4)}>
      <Papicon icon="plus" size={18} />
    </button>
    <button type="button" title={m.sef_rotate()} aria-label={m.sef_rotate()} onclick={rotate}>
      <Papicon icon="undo" size={18} />
    </button>
  </div>
{/if}

<style>
  .stage {
    position: absolute;
    inset: 1rem 1rem 5rem;
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    place-items: center;
    overflow: hidden;
    touch-action: none;
    user-select: none;
  }
  img {
    display: block;
    max-width: 100%;
    max-height: 100%;
    border-radius: 0.5rem;
    transition: transform 0.32s cubic-bezier(0.16, 1, 0.3, 1);
  }
  img.moving {
    transition: none;
  }
  .bar {
    position: absolute;
    bottom: max(1rem, env(safe-area-inset-bottom));
    left: 50%;
    translate: -50% 0;
    display: flex;
    gap: 0.25rem;
    padding: 0.25rem;
    border-radius: 999px;
    background: rgb(43 45 49 / 0.92);
    box-shadow: 0 0 0 1px rgb(255 255 255 / 0.12);
  }
  button {
    display: grid;
    place-items: center;
    min-width: 2.75rem;
    height: 2.75rem;
    border-radius: 999px;
    color: #fff;
  }
  button:hover:not(:disabled) {
    background: rgb(255 255 255 / 0.1);
  }
  button:disabled {
    opacity: 0.35;
  }
  .percent {
    min-width: 4.5rem;
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
  }
  @media (prefers-reduced-motion: reduce) {
    img {
      transition: none;
    }
  }
</style>
