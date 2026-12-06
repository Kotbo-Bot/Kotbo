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
  /**
   * Lecteur de stories plein écran (9:16 centré sur ordinateur, plein écran sur téléphone).
   *
   * Barre de progression segmentée, avance automatique, tap gauche/droite, appui long ou espace = pause,
   * flèches, Échap. Transition circulaire entre slides, entrées décalées, respect de `prefers-reduced-motion`.
   * Le contenu des slides vient du snippet `slide` ; le lecteur ne connaît que ce que dit `StoryItem`.
   */
  import { onDestroy, onMount } from 'svelte';
  import { Button } from '../ui';
  import { m } from '../../i18n';
  import { WrappedAudio } from '../../wrapped/audio';
  import { listeningPlan } from '../../wrapped/music';
  import { barProgress, nextIndex, prevIndex, slideDuration, tapDirection, type StoryRoute } from '../../wrapped/stories';
  import './wrapped.css';

  const {
    items,
    route,
    who,
    logo = null,
    startSound = true,
    paused: externalPause = false,
    sharing = true,
    slide,
    overlay,
    onfinish,
    onclose,
    onshare,
    oncredits,
  }: {
    items: StoryItem[];
    route: StoryRoute;
    /** Ligne de contexte en haut (« Les Nerds · 2026 »). */
    who: string;
    logo?: string | null;
    startSound?: boolean;
    /** Suspend l'avance (une feuille de partage est ouverte). */
    paused?: boolean;
    sharing?: boolean;
    slide: SlideSnippet;
    /** Posé par-dessus chaque slide, dans ses couleurs (la barre de réactions). */
    overlay?: SlideSnippet;
    onfinish: () => void;
    onclose: () => void;
    onshare?: (index: number) => void;
    /** Ouvre les crédits de la musique (panneau latéral du grand écran). */
    oncredits?: () => void;
  } = $props();

  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let index = $state(0);
  let elapsed = $state(0);
  let paused = $state(false);
  let unlocked = $state<Set<string>>(new Set());
  let soundOn = $state(true);
  let layers = $state<Array<{ uid: number; index: number; item: StoryItem; on: boolean; out: boolean }>>([]);
  let uid = 0;
  // Grand écran : panneau des slides, ouvert d'office sur les très larges fenêtres.
  let panelOpen = $state(typeof innerWidth === 'number' && innerWidth >= 1500);

  const current = $derived(items[index]);
  const duration = $derived(current ? slideDuration(current) : 0);
  const locked = $derived(Boolean(current && ((current.locked && !unlocked.has(current.key)) || duration === 0)));
  const halted = $derived(paused || externalPause);

  // ---- son ----
  const audio = new WrappedAudio();
  const plan = listeningPlan(route, items.map((item) => item.mood));
  const played = new Set<string>();
  let segment = -1;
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
  const jump = (i: number) => { if (i !== index) show(i); };

  function unlock() {
    if (!current) return;
    unlocked = new Set(unlocked).add(current.key);
    elapsed = Math.max(elapsed, 2500);
  }

  // ---- horloge ----
  let raf = 0;
  let last = 0;
  function tick(now: number) {
    const dt = now - last;
    last = now;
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

  function onpointerdown(event: PointerEvent) {
    if (interactive(event.target)) return;
    held = false;
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { held = true; paused = true; }, 230);
  }
  function onpointerup(event: PointerEvent) {
    if (interactive(event.target)) return;
    clearTimeout(holdTimer);
    if (held) { held = false; paused = false; return; }
    const rect = stage!.getBoundingClientRect();
    if (tapDirection(event.clientX, rect.left, rect.width) === 'prev') prev();
    else next();
  }
  function onpointercancel() {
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
    else if ((event.key === 'm' || event.key === 'M') && audio.available && !from?.closest('button')) { event.preventDefault(); toggleSound(); }
    else if (event.key === 'Escape') { event.preventDefault(); onclose(); }
  }

  function toggleSound() {
    soundOn = !soundOn;
    audio.setEnabled(soundOn);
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
    audio.dispose();
  });

  /** Avancer en dehors du lecteur : le récap rejoue la dernière piste. */
  export function finishAudio() {
    playSegment(Math.max(0, plan.tracks.length - 1));
  }
</script>

<svelte:window {onkeydown} />

<div class="wr-overlay" role="presentation" data-accent={current?.accent} class:is-cine={current?.cine}>
  <div class="wr-desk">
  {#if panelOpen}
    <aside class="wr-panel" aria-label={m.wr_panel_title()}>
      <h2 class="wr-panel-h">{m.wr_panel_title()}</h2>
      <ol class="wr-thumbs">
        {#each items as item, i (item.key)}
          <li><button type="button" class="wr-thumb wr-acc a-{item.accent}" aria-current={i === index ? 'step' : undefined} aria-label={m.wr_slide_of({ n: i + 1, total: items.length })} onclick={() => jump(i)}><b>{i + 1}</b></button></li>
        {/each}
      </ol>
      <div class="wr-panel-actions">
        {#if sharing && onshare}<Button size="sm" icon="share" onclick={() => onshare(index)}>{m.wr_share()}</Button>{/if}
        {#if oncredits}<Button size="sm" variant="ghost" onclick={oncredits}>{m.wr_credits_open()}</Button>{/if}
      </div>
    </aside>
  {/if}
  <button type="button" class="wr-side wr-prev" disabled={index === 0} aria-label={m.wr_prev()} onclick={prev}>
    {#if index > 0}<span class="wr-ghost wr-acc a-{items[index - 1].accent}" aria-hidden="true">{index}</span>{/if}
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
  </button>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    bind:this={stage}
    class="wr-stage"
    class:is-cine={current?.cine}
    role="region"
    aria-roledescription="stories"
    aria-label={m.wr_player_label()}
    tabindex="0"
    {onpointerdown}
    {onpointerup}
    {onpointercancel}
    oncontextmenu={(event) => event.preventDefault()}
  >
    <div class="wr-bars" aria-hidden="true">
      {#each items as item, i (item.key)}
        <span><i style="width:{barProgress(i, index, elapsed, duration) * 100}%"></i></span>
      {/each}
    </div>
    <div class="wr-bar">
      <div class="wr-who">{#if logo}<img src={logo} alt="" />{/if}<span>{who}</span></div>
      {#if sharing && onshare}
        <Button variant="secondary" size="sm" icon="share" aria-label={m.wr_share()} onclick={() => onshare(index)} />
      {/if}
      {#if audio.available}
        <button type="button" class="btn btn-tonal btn-icon btn-sm" aria-pressed={soundOn} aria-label={soundOn ? m.wr_sound_off() : m.wr_sound_on()} onclick={toggleSound}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M4 9v6h4l5 4V5L8 9z" />{#if soundOn}<path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />{:else}<path d="M17 9l5 6M22 9l-5 6" />{/if}
          </svg>
        </button>
      {/if}
      <Button variant="secondary" size="sm" icon="x" aria-label={m.wr_close()} onclick={onclose} />
    </div>
    {#if halted}<span class="badge wr-paused">{m.wr_paused()}</span>{/if}
    <div class="wr-scene">
      {#each layers as layer (layer.uid)}
        <div class="sc a-{layer.item.accent}" class:up={layer.item.up} class:cine={layer.item.cine} class:on={layer.on} class:out={layer.out} aria-hidden={layer.out}>
          {@render slide({ item: layer.item, index: layer.index, unlock })}
          {#if overlay}{@render overlay({ item: layer.item, index: layer.index, unlock })}{/if}
        </div>
      {/each}
    </div>
    <p class="wr-sr" aria-live="polite">{announce}</p>
  </div>
  <button type="button" class="wr-side wr-next" aria-label={m.wr_next()} onclick={next}>
    {#if index < items.length - 1}<span class="wr-ghost wr-acc a-{items[index + 1].accent}" aria-hidden="true">{index + 2}</span>{/if}
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
  </button>
  </div>
  <button type="button" class="btn btn-tonal btn-sm wr-panel-toggle" aria-expanded={panelOpen} onclick={() => (panelOpen = !panelOpen)}>{panelOpen ? m.wr_panel_hide() : m.wr_panel_show()}</button>
  <p class="wr-keys" aria-hidden="true">{m.wr_keys_hint()}</p>
</div>
