<!--
  Gabarit commun des fiches de modération : fenêtre à colonne d'identité sur
  ordinateur, feuille aimantée (plein écran, mi-hauteur, fermée) sur téléphone.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { Modal, Button } from '../ui';
  import { portal } from '../../actions/portal';
  import { scrollLock } from '../../scrollLock';
  import { dialogFocus } from '../../actions/dialogFocus';
  import type { SwipeOptions } from '../analytics/swipe';
  import FichePager from './FichePager.svelte';
  import { nextDetent, sheetClaims, type Detent } from '../../fiche/sheet';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';

  const {
    open,
    onClose,
    title,
    subtitle = '',
    avatar,
    rail,
    nav,
    tools,
    footer,
    children,
    swipe = { index: 0, count: 1, onselect: () => {} },
    sectionKey = '',
    pages = [],
    aboveCase = false,
  }: {
    open: boolean;
    onClose: (event?: unknown) => void;
    title: string;
    subtitle?: string;
    /** Image de l'en-tête compact du téléphone. */
    avatar?: Snippet;
    /** Identité, faits et actions : colonne de gauche, « Informations » sur téléphone. */
    rail: Snippet;
    nav?: Snippet;
    /** Réglages de la section (période…). */
    tools?: Snippet;
    /** Actions principales en bas d'écran, sur téléphone. */
    footer?: Snippet;
    children: Snippet<[section: string, preview: boolean]>;
    swipe?: SwipeOptions;
    /** Sections dans l'ordre du balayage, sur téléphone. */
    pages?: string[];
    /** Change avec la section : le contenu repart du haut. */
    sectionKey?: string;
    aboveCase?: boolean;
  } = $props();

  const phone = new MediaQuery('max-width: 767px');

  let detent = $state<Detent>('full');
  let info = $state(false);
  let dragHeight = $state<number | null>(null);
  let panel = $state<HTMLElement>();
  let body = $state<HTMLElement>();

  $effect(() => {
    if (open) {
      detent = 'full';
      info = false;
      dragHeight = null;
    }
  });

  $effect(() => {
    void sectionKey;
    info = false;
    body?.scrollTo({ top: 0 });
  });

  const sizes = () => ({ full: window.innerHeight - 40, half: Math.round(window.innerHeight * 0.58) });

  function release(height: number, velocity: number) {
    const { full, half } = sizes();
    const next = nextDetent(height, velocity, full, half);
    dragHeight = null;
    if (next === 'closed') onClose();
    else detent = next;
  }

  /** La feuille suit le doigt (ou la souris) puis s'aimante au cran le plus proche. */
  function magnet(node: HTMLElement) {
    let start: { x: number; y: number; base: number; handle: boolean; scrolled: boolean; claimed: boolean; last: number; at: number; v: number } | null = null;

    function begin(x: number, y: number, target: EventTarget | null, time: number) {
      const el = target as HTMLElement;
      if (el.closest('input, textarea, select, [contenteditable="true"], [data-no-swipe]')) return;
      let scrolled = false;
      for (let up: HTMLElement | null = el; up && up !== node; up = up.parentElement) if (up.scrollTop > 0) scrolled = true;
      start = { x, y, base: node.getBoundingClientRect().height, handle: !!el.closest('[data-grab]'), scrolled, claimed: false, last: y, at: time, v: 0 };
    }

    function follow(x: number, y: number, time: number, event: Event) {
      if (!start) return;
      const dx = x - start.x;
      const dy = y - start.y;
      if (!start.claimed) {
        if (Math.hypot(dx, dy) < 6) return;
        if (!sheetClaims(detent, dx, dy, start.handle, start.scrolled)) {
          start = null;
          return;
        }
        start.claimed = true;
      }
      if (event.cancelable) event.preventDefault();
      start.v = (y - start.last) / Math.max(1, time - start.at);
      start.last = y;
      start.at = time;
      const { full } = sizes();
      const height = start.base - dy;
      dragHeight = height > full ? full + (height - full) / 5 : Math.max(0, height);
    }

    function end(time: number) {
      if (start?.claimed && dragHeight !== null) release(dragHeight, time - start.at > 90 ? 0 : start.v);
      start = null;
    }

    const touchstart = (e: TouchEvent) => (e.touches.length === 1 ? begin(e.touches[0]!.clientX, e.touches[0]!.clientY, e.target, e.timeStamp) : (start = null));
    // Non passif : sans preventDefault au premier mouvement, le navigateur garde le geste pour son défilement.
    const touchmove = (e: TouchEvent) => follow(e.touches[0]!.clientX, e.touches[0]!.clientY, e.timeStamp, e);
    const touchend = (e: TouchEvent) => end(e.timeStamp);

    function mousedown(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !(e.target as HTMLElement).closest('[data-grab]')) return;
      begin(e.clientX, e.clientY, e.target, e.timeStamp);
      const move = (ev: PointerEvent) => follow(ev.clientX, ev.clientY, ev.timeStamp, ev);
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        // Le clic qui suit un tiré ne doit rien activer.
        if (start?.claimed) node.addEventListener('click', swallow, { capture: true, once: true });
        end(ev.timeStamp);
        setTimeout(() => node.removeEventListener('click', swallow, { capture: true }));
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    }
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
    };

    node.addEventListener('touchstart', touchstart, { passive: true });
    node.addEventListener('touchmove', touchmove, { passive: false });
    node.addEventListener('touchend', touchend);
    node.addEventListener('touchcancel', touchend);
    node.addEventListener('pointerdown', mousedown);
    return {
      destroy() {
        node.removeEventListener('touchstart', touchstart);
        node.removeEventListener('touchmove', touchmove);
        node.removeEventListener('touchend', touchend);
        node.removeEventListener('touchcancel', touchend);
        node.removeEventListener('pointerdown', mousedown);
      },
    };
  }

  const style = $derived.by(() => {
    if (dragHeight === null) return detent === 'half' ? 'height: 58dvh' : 'height: calc(100dvh - 2.5rem)';
    const half = Math.round(window.innerHeight * 0.58);
    return `height: ${Math.max(dragHeight, half)}px; transform: translateY(${Math.max(0, half - dragHeight)}px); transition: none`;
  });
</script>

{#if phone.current}
  {#if open}
    <div use:portal use:scrollLock class="fiche-sheet" class:fiche-sheet--above={aboveCase} role="presentation">
      <button type="button" class="fiche-sheet__scrim" class:fiche-sheet__scrim--light={detent === 'half'} aria-label={m.common_close()} onclick={() => onClose()}></button>
      <div bind:this={panel} use:magnet use:dialogFocus={{ onEscape: () => onClose() }} class="fiche-sheet__panel" {style} role="dialog" aria-modal="true" aria-label={title} tabindex="-1">
        <div class="fiche-sheet__head" data-grab>
          <button type="button" class="fiche-sheet__grabber" aria-label={m.fiche_resize()} onclick={() => (detent = detent === 'full' ? 'half' : 'full')}></button>
          <div class="fiche-sheet__title">
            <button type="button" class="fiche-sheet__identity" aria-expanded={info} onclick={() => { info = !info; detent = 'full'; }}>
              {@render avatar?.()}
              <span class="min-w-0">
                <span class="fiche-sheet__name">{title}<Papicon icon={info ? 'chevron-up' : 'chevron-down'} size={14} /></span>
                {#if subtitle}<span class="fiche-sheet__sub">{subtitle}</span>{/if}
              </span>
            </button>
            <Button size="sm" variant="ghost" icon="x" aria-label={m.common_close()} onclick={() => onClose()} />
          </div>
          {@render nav?.()}
        </div>
        <div bind:this={body} class="fiche-sheet__body">
          {#if info}
            <div class="space-y-4">{@render rail()}</div>
          {:else}
            <div class="fiche-sheet__content">
              {@render tools?.()}
              <FichePager {swipe} ids={pages} active={sectionKey} {children} />
            </div>
          {/if}
        </div>
        {#if footer}
          <div class="fiche-sheet__bar">{@render footer()}</div>
        {/if}
      </div>
    </div>
  {/if}
{:else}
  <Modal flush {open} {onClose} size="screen" showCloseButton={false} ariaLabel={title} {aboveCase}>
    <div class="fiche">
      <aside class="fiche__rail">{@render rail()}</aside>
      <section class="fiche__main">
        <header class="fiche__head">
          <div class="min-w-0 flex-1">{@render nav?.()}</div>
          {@render tools?.()}
          <Button size="sm" variant="ghost" icon="x" aria-label={m.common_close()} onclick={() => onClose()} />
        </header>
        <div bind:this={body} class="fiche__body">{@render children(sectionKey, false)}</div>
      </section>
    </div>
  </Modal>
{/if}

<style>
  .fiche {
    display: grid;
    grid-template-columns: 17rem minmax(0, 1fr);
    height: 100%;
    min-height: 0;
  }
  @media (min-width: 1100px) {
    .fiche {
      grid-template-columns: 20rem minmax(0, 1fr);
    }
  }
  .fiche__rail {
    display: flex;
    min-height: 0;
    flex-direction: column;
    gap: 1rem;
    padding: 1rem;
    overflow-y: auto;
    border-right: 1px solid var(--outline-variant);
  }
  .fiche__main {
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
  }
  .fiche__head {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding: 0.75rem 1rem;
    border-bottom: 1px solid var(--outline-variant);
  }
  .fiche__body {
    min-height: 0;
    flex: 1;
    padding: 1rem;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .fiche__body > :global(* + *) {
    margin-top: 1rem;
  }

  .fiche-sheet {
    position: fixed;
    inset: 0;
    z-index: var(--layer-modal);
    display: flex;
    align-items: flex-end;
  }
  .fiche-sheet--above {
    z-index: var(--layer-popover);
  }
  .fiche-sheet__scrim {
    position: absolute;
    inset: 0;
    border: 0;
    background: rgb(0 0 0 / 0.55);
    transition: background-color 0.25s;
  }
  .fiche-sheet__scrim--light {
    background: rgb(0 0 0 / 0.35);
  }
  .fiche-sheet__panel {
    position: relative;
    display: flex;
    width: 100%;
    flex-direction: column;
    overflow: hidden;
    border-radius: 1.625rem 1.625rem 0 0;
    border: 1px solid var(--outline-variant);
    border-bottom: 0;
    background: var(--surface);
    box-shadow: 0 -18px 60px rgb(0 0 0 / 0.35);
    animation: fiche-in 0.28s cubic-bezier(0.22, 1, 0.36, 1);
    transition:
      height 0.34s cubic-bezier(0.32, 1.15, 0.5, 1),
      transform 0.34s cubic-bezier(0.32, 1.15, 0.5, 1);
  }
  .fiche-sheet__panel:focus-visible {
    outline: none;
  }
  /* La tête se saisit : le navigateur ne doit ni la faire défiler ni la surligner. */
  .fiche-sheet__head {
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0 0.75rem 0.625rem;
    border-bottom: 1px solid var(--outline-variant);
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }
  .fiche-sheet__grabber {
    align-self: center;
    width: 6rem;
    height: 1.25rem;
  }
  .fiche-sheet__grabber::after {
    content: '';
    display: block;
    width: 2.5rem;
    height: 0.3125rem;
    margin: 0 auto;
    border-radius: 999px;
    background: var(--outline);
  }
  .fiche-sheet__title {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .fiche-sheet__identity {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: center;
    gap: 0.625rem;
    text-align: left;
  }
  .fiche-sheet__name {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    overflow: hidden;
    font-size: 1.0625rem;
    font-weight: 700;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .fiche-sheet__sub {
    display: block;
    overflow: hidden;
    color: var(--on-surface-variant);
    font-size: 0.75rem;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .fiche-sheet__body {
    display: flex;
    min-height: 0;
    flex: 1;
    flex-direction: column;
    padding: 0.75rem 0.75rem 1.25rem;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .fiche-sheet__body > :global(*) {
    flex: none;
  }
  .fiche-sheet__content {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .fiche-sheet__body > .fiche-sheet__content {
    flex: 1 0 auto;
  }
  .fiche-sheet__bar {
    display: flex;
    flex-wrap: wrap;
    flex: none;
    gap: 0.5rem;
    padding: 0.625rem 0.75rem calc(0.75rem + env(safe-area-inset-bottom));
    border-top: 1px solid var(--outline-variant);
    background: var(--surface-container-lowest);
  }
  .fiche-sheet__bar > :global(*) {
    flex: 1 1 40%;
    min-width: 0;
    white-space: normal;
    min-height: 2.75rem;
  }
  @keyframes fiche-in {
    from {
      transform: translateY(100%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .fiche-sheet__panel {
      animation: none;
      transition: none;
    }
  }

  /* Chiffres, faits et lignes partagés par le contenu des fiches. */
  :global(:is(.fiche, .fiche-sheet) .sheet-kpis) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem 1.5rem;
  }
  @media (min-width: 900px) {
    :global(:is(.fiche, .fiche-sheet) .sheet-kpis) {
      grid-template-columns: repeat(var(--kpis, 4), minmax(0, 1fr));
    }
    :global(:is(.fiche, .fiche-sheet) .sheet-kpis > div + div) {
      border-left: 1px solid var(--outline-variant);
      padding-left: 1.25rem;
    }
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-kpis dt) {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-kpis dd) {
    margin: 0.125rem 0 0;
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--on-surface);
    font-variant-numeric: tabular-nums;
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-kpis span) {
    display: block;
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-facts) {
    display: flex;
    flex-direction: column;
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-facts > div) {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.5rem 0;
    border-top: 1px solid var(--outline-variant);
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-facts > div:first-child) {
    border-top: none;
    padding-top: 0;
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-facts dt) {
    font-size: 0.8125rem;
    color: var(--on-surface-variant);
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-facts dd) {
    margin: 0;
    min-width: 0;
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--on-surface);
    text-align: right;
    overflow-wrap: anywhere;
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-row) {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 0.75rem;
    padding: 0.625rem 1.25rem;
    text-align: left;
  }
  :global(:is(.fiche, .fiche-sheet) button.sheet-row:hover:not(:disabled)) {
    background: var(--surface-container-low);
  }
  :global(:is(.fiche, .fiche-sheet) button.sheet-row:disabled) {
    cursor: default;
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-bar) {
    display: block;
    height: 0.375rem;
    margin-top: 0.375rem;
    border-radius: 9999px;
    background: var(--surface-container-high);
    overflow: hidden;
  }
  :global(:is(.fiche, .fiche-sheet) .sheet-bar > span) {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--primary-color);
  }
</style>
