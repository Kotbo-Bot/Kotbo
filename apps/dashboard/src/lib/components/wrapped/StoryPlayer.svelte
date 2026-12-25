<script lang="ts" module>
  import type { Snippet } from 'svelte';
  import type { StoryItem } from '../../wrapped/stories';

  export interface SlideContext {
    item: StoryItem;
    index: number;
    /** Débloque une slide verrouillée (le quiz) et lui laisse le temps de se lire. */
    unlock: () => void;
  }
  export type SlideSnippet = Snippet<[SlideContext]>;
</script>

<script lang="ts">
  import { userPrefs } from '../../stores/userPreferences.svelte';
  /**
   * Lecteur de stories plein écran (9:16 centré sur ordinateur, plein écran sur téléphone).
   *
   * Barre de progression segmentée, avance automatique, tap gauche/droite, appui long ou espace = pause,
   * flèches, Échap, glisser vers le bas = fermer. Transition circulaire entre slides, entrées décalées, respect de `prefers-reduced-motion`.
   * Le contenu des slides vient du snippet `slide` ; le lecteur ne connaît que ce que dit `StoryItem`.
   */
  import { onDestroy, onMount } from 'svelte';
  import { m } from '../../i18n';
  import type { WrappedAudio } from '../../wrapped/audio';
  import SoundControl from './SoundControl.svelte';
  import { listeningPlan } from '../../wrapped/music';
  import { barProgress, nextIndex, prevIndex, slideDuration, swipeCloses, tapDirection, type StoryRoute } from '../../wrapped/stories';
  import { frameMeter, lighten } from '../../wrapped/perf';
  import './wrapped.css';

  const {
    items,
    route,
    who,
    logo = null,
    startSound = true,
    audio,
    paused: externalPause = false,
    sharing = true,
    slide,
    overlay,
    onfinish,
    onclose,
    onshare,
  }: {
    items: StoryItem[];
    route: StoryRoute;
    /** Ligne de contexte en haut (« Les Nerds · 2026 »). */
    who: string;
    logo?: string | null;
    startSound?: boolean;
    /** Possédé par l'expérience : la musique continue sur le récap. */
    audio: WrappedAudio;
    /** Suspend l'avance (une feuille de partage est ouverte). */
    paused?: boolean;
    sharing?: boolean;
    slide: SlideSnippet;
    /** Posé par-dessus chaque slide, dans ses couleurs (la barre de réactions). */
    overlay?: SlideSnippet;
    onfinish: () => void;
    onclose: () => void;
    onshare?: (index: number) => void;
  } = $props();

  /** Encre des commandes, la même que celle de la slide affichée. */
  const ACCENT_HI: Record<string, string> = { violet: '#b9a2ff', blue: '#6aa8ff', green: '#3ee8a0', rose: '#ff72a6', orange: '#ffab52', cyan: '#33e6f7' };

  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let index = $state(0);
  /** Fermeture en cours : l'animation se joue, puis `onclose` est appelé. */
  let closing = $state(false);
  let elapsed = $state(0);
  let paused = $state(false);
  let unlocked = $state<Set<string>>(new Set());
  let sound = $state<{ toggle: () => void }>();
  let layers = $state<Array<{ uid: number; index: number; item: StoryItem; on: boolean; out: boolean }>>([]);
  let uid = 0;

  const current = $derived(items[index]);
  const duration = $derived(current ? slideDuration(current) : 0);
  const locked = $derived(Boolean(current && ((current.locked && !unlocked.has(current.key)) || duration === 0)));
  const halted = $derived(paused || externalPause);

  // ---- son ----
  // svelte-ignore state_referenced_locally
  const plan = listeningPlan(route, items.map((item) => item.mood));
  const played = new Set<string>();
  let segment = -1;
  // svelte-ignore state_referenced_locally
  audio.onEnded = () => {
    const next = plan.spare.find((slug) => !played.has(slug) && !plan.tracks.includes(slug));
    if (!next) return null;
    played.add(next);
    plan.tracks[segment] = next;
    return next;
  };
  function playSegment(seg: number) {
    segment = seg;
    const slug = plan.tracks[seg] ?? null;
    if (slug) played.add(slug);
    audio.play(slug);
    audio.preload(plan.tracks[seg + 1]);
  }

  function show(i: number) {
    const item = items[i];
    if (!item) return;
    index = i;
    elapsed = 0;
    // Au changement de slide seulement : en cours de route, l'entrée de la slide affichée rejouerait.
    if (struggling) lighten();
    for (const layer of layers) layer.out = true;
    layers.push({ uid: ++uid, index: i, item, on: false, out: false });
    const layer = layers[layers.length - 1];
    // Double rAF : le navigateur peint l'état de départ avant que `.on` déclenche les transitions.
    requestAnimationFrame(() => requestAnimationFrame(() => { layer.on = true; }));
    setTimeout(() => { layers = layers.filter((l) => !l.out); }, reduced ? 0 : 760);
    announce = m.wr_slide_of({ n: i + 1, total: items.length });
    playSegment(plan.segment[i] ?? 0);
  }
  let announce = $state('');

  function next() {
    const n = nextIndex(index, items.length);
    if (n === null) { onfinish(); return; }
    show(n);
  }
  const prev = () => show(prevIndex(index));

  function requestClose() {
    if (closing) return;
    closing = true;
    paused = true;
    setTimeout(onclose, reduced ? 0 : 460);
  }

  function unlock() {
    if (!current) return;
    unlocked = new Set(unlocked).add(current.key);
    elapsed = Math.max(elapsed, 2500);
  }

  // ---- horloge ----
  let raf = 0;
  let last = 0;
  let struggling = false;
  const measure = frameMeter(() => { struggling = true; });
  function tick(now: number) {
    const dt = now - last;
    last = now;
    measure(dt);
    if (!halted && !locked && !document.hidden) {
      elapsed += dt;
      if (duration > 0 && elapsed >= duration) next();
    }
    raf = requestAnimationFrame(tick);
  }

  // ---- gestes ----
  let held = false;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;
  let stage = $state<HTMLDivElement>();
  const interactive = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest('button, a, input, [role="button"]'));

  let start: { x: number; y: number; t: number } | null = null;
  let drag = $state(0);
  let dragging = $state(false);
  function endSwipe() {
    start = null;
    drag = 0;
    if (dragging) { dragging = false; paused = false; }
  }

  function onpointerdown(event: PointerEvent) {
    if (interactive(event.target)) return;
    start = event.pointerType === 'mouse' ? null : { x: event.clientX, y: event.clientY, t: event.timeStamp };
    held = false;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { held = true; paused = true; }, 230);
  }
  function onpointermove(event: PointerEvent) {
    if (!start) return;
    const dy = event.clientY - start.y;
    if (!dragging) {
      if (dy < 12 || dy < Math.abs(event.clientX - start.x)) return;
      clearTimeout(holdTimer);
      held = false;
      dragging = paused = true;
    }
    drag = Math.max(0, dy);
  }
  function onpointerup(event: PointerEvent) {
    if (dragging) {
      const close = swipeCloses(event.clientY - start!.y, event.timeStamp - start!.t);
      endSwipe();
      if (close) requestClose();
      return;
    }
    start = null;
    if (interactive(event.target)) return;
    clearTimeout(holdTimer);
    if (held) { held = false; paused = false; return; }
    const rect = stage!.getBoundingClientRect();
    if (tapDirection(event.clientX, rect.left, rect.width) === 'prev') prev();
    else next();
  }
  function onpointercancel() {
    endSwipe();
    clearTimeout(holdTimer);
    if (held) { held = false; paused = false; }
  }

  function onkeydown(event: KeyboardEvent) {
    // Une feuille ou un bouton prend ses propres touches.
    const from = event.target instanceof Element ? event.target : null;
    if (externalPause || from?.closest('input, textarea, [role="dialog"]')) return;
    if (event.key === 'ArrowRight') { event.preventDefault(); next(); }
    else if (event.key === 'ArrowLeft') { event.preventDefault(); prev(); }
    else if (event.key === ' ' && !from?.closest('button')) { event.preventDefault(); paused = !paused; }
    else if (userPrefs.prefs.singleKeyShortcuts && (event.key === 'm' || event.key === 'M') && audio.available && !from?.closest('button')) { event.preventDefault(); sound?.toggle(); }
    else if (event.key === 'Escape') { event.preventDefault(); requestClose(); }
  }

  onMount(() => {
    if (startSound) audio.init();
    stage?.focus({ preventScroll: true });
    show(0);
    last = performance.now();
    raf = requestAnimationFrame(tick);
  });
  onDestroy(() => {
    cancelAnimationFrame(raf);
    clearTimeout(holdTimer);
  });

  /** Avancer en dehors du lecteur : le récap rejoue la dernière piste. */
  export function finishAudio() {
    playSegment(Math.max(0, plan.tracks.length - 1));
  }
</script>

<svelte:window {onkeydown} />

<div class="wr-overlay" role="presentation" style:--wr-hi={current ? ACCENT_HI[current.accent] : null} class:is-cine={current?.cine} class:wr-closing={closing}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={stage}
    class="wr-stage"
    class:is-cine={current?.cine}
    role="region"
    aria-roledescription="stories"
    aria-label={m.wr_player_label()}
    tabindex="0"
    style:transform={drag ? `translateY(${drag}px) scale(${1 - Math.min(drag, 400) / 4000})` : null}
    class:is-dragging={dragging}
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    {onpointercancel}
    oncontextmenu={(event) => event.preventDefault()}
  >
    <div class="wr-top">
      <div class="wr-who">{#if logo}<img src={logo} alt="" />{/if}<span>{who}</span></div>
      <div class="wr-tools">
        {#if sharing && onshare}
          <button type="button" class="wr-sq" aria-label={m.wr_share()} onclick={() => onshare(index)}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6" /></svg>
          </button>
        {/if}
        <SoundControl bind:this={sound} {audio} />
        <button type="button" class="wr-sq" aria-label={m.wr_close()} onclick={requestClose}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
    </div>
    {#if halted}<span class="badge wr-paused">{m.wr_paused()}</span>{/if}
    <div class="wr-scene">
      {#each layers as layer (layer.uid)}
        <div class="sc a-{layer.item.accent}" class:up={layer.item.up} class:cine={layer.item.cine} class:on={layer.on} class:out={layer.out} aria-hidden={layer.out}>
          <div class="sc-in">
            {@render slide({ item: layer.item, index: layer.index, unlock })}
            {#if overlay}{@render overlay({ item: layer.item, index: layer.index, unlock })}{/if}
          </div>
        </div>
      {/each}
    </div>
    <div class="wr-bottom">
      <button type="button" class="wr-sq wr-sq--lg" disabled={index === 0} aria-label={m.wr_prev()} onclick={prev}>
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" aria-hidden="true"><path d="M20 12H5M11 5l-7 7 7 7" /></svg>
      </button>
      <ol class="wr-dots" aria-hidden="true">
        {#each items as item, i (item.key)}
          <li class:is-past={i < index} class:is-next={i > index} class:is-now={i === index} class:is-near={Math.abs(i - index) <= 1}>
            {#if i === index}<i style="width:{barProgress(i, index, elapsed, duration) * 100}%"></i>{/if}
          </li>
        {/each}
      </ol>
      <button type="button" class="wr-sq wr-sq--lg wr-sq--solid" aria-label={m.wr_next()} onclick={next}>
        <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="square" aria-hidden="true"><path d="M4 12h15M13 5l7 7-7 7" /></svg>
      </button>
    </div>
    <p class="wr-sr" aria-live="polite">{announce}</p>
  </div>
</div>
