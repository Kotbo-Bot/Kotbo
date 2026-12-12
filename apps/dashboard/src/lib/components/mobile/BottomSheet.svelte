<script lang="ts">
  import type { Snippet } from 'svelte';
  import { portal } from '../../actions/portal';
  import { scrollLock } from '../../scrollLock';
  import { dialogFocus } from '../../actions/dialogFocus';
  import { prefersReducedMotion } from '../../stores/media.svelte';
  import { m } from '../../i18n';
  import { trackPointer } from '../../planning/drag.svelte';
  import { dismisses } from '../../planning/mobile';
  import { magnet, sheetStyle, type Detent } from '../../fiche/sheet';
  import Papicon from '../Papicon.svelte';

  type Props = {
    open: boolean;
    title: string;
    /** Rendered under the title in smaller, quieter type. */
    subtitle?: string;
    /** Cran à l'ouverture : « half » pour les listes courtes. */
    start?: 'full' | 'half';
    /** Plein écran sans en-tête, calé au-dessus du clavier : le temps d'une recherche. */
    immersive?: boolean;
    onclose: () => void;
    header?: Snippet;
    children: Snippet;
    footer?: Snippet;
  };

  const {
    open,
    title,
    subtitle,
    start = 'full',
    immersive = false,
    onclose,
    header,
    children,
    footer,
  }: Props = $props();

  let body = $state<HTMLElement | null>(null);
  let dragOffset = $state(0);
  let dragging = $state(false);
  let detent = $state<Detent>('full');
  let dragHeight = $state<number | null>(null);

  $effect(() => {
    if (open) {
      detent = start;
      dragHeight = null;
      dragOffset = 0;
    }
  });

  // Le clavier ne réduit que la fenêtre visuelle : `100dvh` laisserait le bas de la liste dessous.
  let viewport = $state<{ height: number; top: number } | null>(null);
  $effect(() => {
    const vv = window.visualViewport;
    if (!immersive || !vv) return;
    const read = () => (viewport = { height: vv.height, top: vv.offsetTop });
    read();
    vv.addEventListener('resize', read);
    vv.addEventListener('scroll', read);
    return () => {
      vv.removeEventListener('resize', read);
      vv.removeEventListener('scroll', read);
      viewport = null;
    };
  });

  /** Tirer vers le bas depuis n'importe où ferme la feuille, tant que rien sous le doigt n'est déjà défilé. */
  function dragToDismiss(panel: HTMLElement) {
    let start: { x: number; y: number; time: number } | null = null;
    const free = (target: EventTarget | null) => {
      let node = target as HTMLElement | null;
      if (node?.closest('input, textarea, select, [contenteditable="true"], [data-grab]')) return false;
      for (; node && node !== panel; node = node.parentElement) if (node.scrollTop > 0) return false;
      return true;
    };
    const release = (elapsed: number) => {
      dragging = false;
      if (dismisses(dragOffset, elapsed)) onclose();
      else dragOffset = 0;
    };

    function touchstart(e: TouchEvent) {
      const t = e.touches[0];
      start = e.touches.length === 1 && free(e.target) ? { x: t.clientX, y: t.clientY, time: e.timeStamp } : null;
    }
    // Non passif : sans preventDefault au premier mouvement, le navigateur garde le geste pour son défilement.
    function touchmove(e: TouchEvent) {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!dragging && (dy <= 0 || Math.abs(dx) > dy)) {
        if (Math.hypot(dx, dy) > 6) start = null;
        return;
      }
      dragging = true;
      if (e.cancelable) e.preventDefault();
      dragOffset = Math.max(0, dy);
    }
    function touchend(e: TouchEvent) {
      if (start && dragging) release(e.timeStamp - start.time);
      start = null;
    }
    // À la souris, tirer fait aussi défiler le contenu.
    function mousedown(e: PointerEvent) {
      if (e.pointerType !== 'mouse' || e.button !== 0 || !free(e.target)) return;
      const y = e.clientY;
      trackPointer(
        e,
        {
          move: (move) => {
            const dy = move.clientY - y;
            dragging = dy > 0;
            dragOffset = Math.max(0, dy);
            if (body) body.scrollTop = -dy;
          },
          end: (up, moved) => {
            if (moved) release(up ? up.timeStamp - e.timeStamp : Infinity);
          },
        },
        7,
      );
    }

    panel.addEventListener('touchstart', touchstart, { passive: true });
    panel.addEventListener('touchmove', touchmove, { passive: false });
    panel.addEventListener('touchend', touchend);
    panel.addEventListener('touchcancel', touchend);
    panel.addEventListener('pointerdown', mousedown);
    return {
      destroy() {
        panel.removeEventListener('touchstart', touchstart);
        panel.removeEventListener('touchmove', touchmove);
        panel.removeEventListener('touchend', touchend);
        panel.removeEventListener('touchcancel', touchend);
        panel.removeEventListener('pointerdown', mousedown);
      },
    };
  }

  const gesture = {
    detent: () => detent,
    drag: (height: number | null) => (dragHeight = height),
    release: (next: Detent) => (next === 'closed' ? onclose() : (detent = next)),
  };
</script>

{#if open}
  <div
    use:portal
    use:scrollLock
    class="sheet"
    class:sheet--static={$prefersReducedMotion}
    class:sheet--immersive={immersive}
    role="presentation"
  >
    <button
      type="button"
      class="sheet__scrim"
      class:sheet__scrim--light={detent === 'half'}
      aria-label={m.common_close()}
      onclick={onclose}
    ></button>

    <!-- Un champ saisi à mi-hauteur finirait sous le clavier : la feuille remonte. -->
    <div
      use:magnet={gesture}
      use:dialogFocus={{ onEscape: onclose }}
      class="sheet__panel"
      class:sheet__panel--dragging={dragging}
      style={immersive ? `height: ${viewport ? `${viewport.height}px` : '100dvh'}; margin-top: ${viewport?.top ?? 0}px` : sheetStyle(detent, dragHeight)}
      style:transform={dragOffset > 0 ? `translate3d(0, ${dragOffset}px, 0)` : undefined}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabindex="-1"
      use:dragToDismiss
      onfocusin={(event) => { if ((event.target as HTMLElement).matches('input, textarea')) detent = 'full'; }}
    >
      <div class="sheet__head" data-grab>
        <button type="button" class="sheet__grabber" aria-label={m.fiche_resize()} onclick={() => (detent = detent === 'full' ? 'half' : 'full')}></button>

        <header class="sheet__header">
          <div class="sheet__heading">
            <h2 class="sheet__title">{title}</h2>
            {#if subtitle}
              <p class="sheet__subtitle">{subtitle}</p>
            {/if}
          </div>

          {#if header}
            {@render header()}
          {/if}

          <button type="button" class="sheet__close" onclick={onclose} aria-label={m.common_close()}>
            <Papicon icon="x" size={18} />
          </button>
        </header>
      </div>

      <div bind:this={body} class="sheet__body">
        {@render children()}
      </div>

      {#if footer}
        <footer class="sheet__footer">
          {@render footer()}
        </footer>
      {/if}
    </div>
  </div>
{/if}

<style>
  .sheet {
    position: fixed;
    z-index: 90;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    inset: 0;
  }

  .sheet__scrim {
    position: absolute;
    border: 0;
    background: rgb(0 0 0 / 0.55);
    inset: 0;
    animation: sheet-scrim-in 180ms ease-out;
    transition: background-color 250ms ease;
  }

  .sheet__scrim--light {
    background: rgb(0 0 0 / 0.35);
  }

  .sheet__panel {
    position: relative;
    display: flex;
    width: 100%;
    max-width: 34rem;
    flex-direction: column;
    border: 1px solid var(--outline-variant);
    border-bottom: 0;
    overflow: hidden;
    border-radius: 1.625rem 1.625rem 0 0;
    background: var(--surface-container-lowest);
    box-shadow: 0 -18px 60px rgb(0 0 0 / 0.32);
    animation: sheet-panel-in 280ms cubic-bezier(0.22, 1, 0.36, 1);
    padding-bottom: env(safe-area-inset-bottom);
    transition:
      height 340ms cubic-bezier(0.32, 1.15, 0.5, 1),
      transform 340ms cubic-bezier(0.32, 1.15, 0.5, 1);
  }

  .sheet__panel:focus-visible {
    outline: none;
  }

  .sheet__panel.sheet__panel--dragging {
    transition: none;
  }

  /* La tête se saisit : le navigateur ne doit ni la faire défiler ni la surligner. */
  .sheet__head {
    display: flex;
    flex: none;
    flex-direction: column;
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
  }

  .sheet__grabber {
    width: 6rem;
    height: 1.25rem;
    align-self: center;
  }

  .sheet__grabber::after {
    display: block;
    width: 2.5rem;
    height: 0.3125rem;
    margin: 0 auto;
    content: '';
    border-radius: 999px;
    background: var(--outline);
  }

  .sheet__header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    /* Le titre s'aligne sur le contenu des lignes (16px de marge + 12px). */
    padding: 0 0.5rem 0.75rem 1.75rem;
  }

  .sheet__heading {
    min-width: 0;
    flex: 1 1 auto;
  }

  .sheet__title {
    overflow: hidden;
    color: var(--on-surface);
    font-family: var(--font-headline);
    font-size: 1.0625rem;
    font-weight: 700;
    letter-spacing: -0.015em;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sheet__subtitle {
    margin-top: 0.25rem;
    overflow: hidden;
    color: var(--on-surface-variant);
    font-size: 0.75rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sheet__close {
    display: grid;
    width: 2.75rem;
    height: 2.75rem;
    flex: none;
    place-items: center;
    border-radius: 999px;
    color: var(--on-surface-variant);
    transition: background-color 150ms ease;
  }

  .sheet__close:hover {
    background: var(--surface-container);
    color: var(--on-surface);
  }

  .sheet__body {
    min-height: 0;
    flex: 1 1 auto;
    padding: 0 1rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
  }

  .sheet__footer {
    flex: none;
    padding: 0.75rem 1rem;
    border-top: 1px solid var(--outline-variant);
    background: var(--surface-container-lowest);
  }

  .sheet--immersive {
    align-items: flex-start;
  }

  .sheet--immersive .sheet__panel {
    padding-top: env(safe-area-inset-top);
    border: 0;
    border-radius: 0;
    transition: none;
  }

  .sheet--immersive .sheet__head {
    display: none;
  }

  .sheet--immersive .sheet__body {
    padding-top: 0.75rem;
  }

  @keyframes sheet-scrim-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  @keyframes sheet-panel-in {
    from { transform: translate3d(0, 100%, 0); }
    to { transform: translate3d(0, 0, 0); }
  }

  .sheet--static .sheet__scrim,
  .sheet--static .sheet__panel {
    animation: none;
  }

  .sheet--static .sheet__panel {
    transition: none;
  }
</style>
