<script lang="ts">
  import type { Snippet } from 'svelte';
  import { portal } from '../../actions/portal';
  import { scrollLock } from '../../scrollLock';
  import { dialogFocus } from '../../actions/dialogFocus';
  import { prefersReducedMotion } from '../../stores/media.svelte';
  import { m } from '../../i18n';
  import { trackPointer } from '../../planning/drag.svelte';
  import { dismisses } from '../../planning/mobile';
  import Papicon from '../Papicon.svelte';

  type Props = {
    open: boolean;
    title: string;
    /** Rendered under the title in smaller, quieter type. */
    subtitle?: string;
    /** Fraction of the viewport the sheet may occupy. */
    maxHeight?: string;
    onclose: () => void;
    header?: Snippet;
    children: Snippet;
    footer?: Snippet;
  };

  const {
    open,
    title,
    subtitle,
    maxHeight = '88dvh',
    onclose,
    header,
    children,
    footer,
  }: Props = $props();

  let body = $state<HTMLElement | null>(null);
  let dragOffset = $state(0);
  let dragging = $state(false);

  $effect(() => {
    if (open) dragOffset = 0;
  });

  /** Tirer vers le bas depuis n'importe où ferme la feuille, tant que rien sous le doigt n'est déjà défilé. */
  function dragToDismiss(panel: HTMLElement) {
    let start: { x: number; y: number; time: number } | null = null;
    const free = (target: EventTarget | null) => {
      let node = target as HTMLElement | null;
      if (node?.closest('input, textarea, select, [contenteditable="true"]')) return false;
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
</script>

{#if open}
  <div
    use:portal
    use:scrollLock
    class="sheet"
    class:sheet--static={$prefersReducedMotion}
    role="presentation"
  >
    <button
      type="button"
      class="sheet__scrim"
      style:opacity={dragging ? Math.max(0.15, 1 - dragOffset / 320) : undefined}
      aria-label={m.common_close()}
      onclick={onclose}
    ></button>

    <div
      use:dialogFocus={{ onEscape: onclose }}
      class="sheet__panel"
      class:sheet__panel--dragging={dragging}
      style:transform={dragOffset > 0 ? `translate3d(0, ${dragOffset}px, 0)` : undefined}
      style:--sheet-max-height={maxHeight}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      tabindex="-1"
      use:dragToDismiss
    >
      <div class="sheet__grabber" aria-hidden="true"></div>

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
    background: rgb(0 0 0 / 0.45);
    inset: 0;
    animation: sheet-scrim-in 180ms ease-out;
  }

  .sheet__panel {
    position: relative;
    display: flex;
    width: 100%;
    max-width: 34rem;
    max-height: var(--sheet-max-height, 88dvh);
    flex-direction: column;
    border: 1px solid var(--outline-variant);
    border-bottom: 0;
    border-radius: 1.5rem 1.5rem 0 0;
    background: var(--surface-container-lowest);
    box-shadow: 0 -18px 60px rgb(0 0 0 / 0.32);
    animation: sheet-panel-in 260ms cubic-bezier(0.22, 1, 0.36, 1);
    padding-bottom: env(safe-area-inset-bottom);
  }

  .sheet__panel:focus-visible {
    outline: none;
  }

  /* No transition while the finger is down, so the panel tracks it exactly. */
  .sheet__panel:not(.sheet__panel--dragging) {
    transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .sheet__grabber {
    width: 2.25rem;
    height: 0.25rem;
    margin: 0.5rem auto 0;
    flex: none;
    border-radius: 999px;
    background: var(--outline-variant);
  }

  .sheet__header {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    /* Le titre s'aligne sur le contenu des lignes (16px de marge + 12px). */
    padding: 0.5rem 0.5rem 0.75rem 1.75rem;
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
    padding: 0.75rem 1rem calc(0.75rem + env(safe-area-inset-bottom));
    border-top: 1px solid var(--outline-variant);
    background: var(--surface-container-lowest);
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
