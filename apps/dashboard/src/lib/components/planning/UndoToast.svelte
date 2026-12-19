<!-- Bandeau de l'action différée en cours : le liseré du bouton « Annuler » se vide pendant le décompte. -->
<script lang="ts">
  import { portal } from '../../actions/portal';
  import { m } from '../../i18n';
  import { deferred } from '../../planning/deferred.svelte';

  /** Glisser vers le bas range la notification : l'action part tout de suite, sans être annulée. */
  let from: number | null = null;
  let drag = $state(0);
  function down(event: PointerEvent) {
    from = event.button === 0 ? event.clientY : null;
    drag = 0;
  }
  function move(event: PointerEvent) {
    if (from === null) return;
    const dy = Math.max(0, event.clientY - from);
    // Capturé seulement une fois le geste engagé : un simple appui sur « Annuler » reste un clic.
    if (dy > 8) (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = dy > 8 ? dy : 0;
  }
  function up() {
    from = null;
    if (drag > 36) void deferred.flush();
    else drag = 0;
  }
  function cancel() {
    from = null;
    drag = 0;
  }

  /** Seul le focus clavier suspend le décompte : un clic ou un survol ne le fige pas. */
  function onfocus(event: FocusEvent) {
    if ((event.currentTarget as HTMLElement).matches(':focus-visible')) deferred.hold();
  }
</script>

<svelte:window onbeforeunload={() => void deferred.flush()} />

<!-- La zone `status` reste montée, sinon la première annonce se perd. -->
<div use:portal role="status" class="zone">
  {#if deferred.current}
    {#key deferred.current.id}
      <!-- Le geste est un raccourci : au clavier, « Annuler » et le décompte suffisent. -->
      <div
        class="toast"
        role="presentation"
        class:leaving={deferred.current.leaving}
        style:translate="0 {drag}px"
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={cancel}
      >
        <span class="text">{deferred.current.text}</span>
        <button
          type="button"
          class="btn btn-tonal undo"
          disabled={deferred.current.leaving}
          onclick={() => deferred.undo()}
          {onfocus}
          onblur={() => deferred.resume()}
        >
          {m.common_cancel()}
          <svg aria-hidden="true" viewBox="0 0 94 40">
            <path
              d="M47 1H74A19 19 0 0 1 74 39H20A19 19 0 0 1 20 1Z"
              pathLength="100"
              style="animation-duration: {deferred.current.seconds}s; animation-play-state: {deferred.current.held ? 'paused' : 'running'}"
            />
          </svg>
        </button>
      </div>
    {/key}
  {/if}
</div>

<style>
  .zone {
    position: fixed;
    right: 0.75rem;
    bottom: 1.25rem;
    left: 0.75rem;
    z-index: var(--layer-confirm);
    display: flex;
    justify-content: center;
    pointer-events: none;
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 0.875rem;
    min-width: 0;
    padding: 0.5rem 0.5rem 0.5rem 1.125rem;
    border: 1px solid var(--outline-variant);
    border-radius: 9999px;
    background: var(--surface-container-lowest);
    color: var(--on-surface);
    font-size: 0.8125rem;
    box-shadow: 0 14px 34px -12px color-mix(in srgb, black 35%, transparent);
    pointer-events: auto;
    touch-action: none;
    user-select: none;
    animation: toast-in 0.42s cubic-bezier(0.3, 1.4, 0.5, 1);
  }
  .toast.leaving {
    pointer-events: none;
    animation: toast-out 0.26s ease-in forwards;
  }
  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .toast .undo {
    position: relative;
    width: 5.75rem;
    height: 2.375rem;
    padding: 0;
    border-color: transparent;
  }
  .toast .undo:disabled {
    opacity: 1;
  }
  svg {
    position: absolute;
    top: -2px;
    left: -3px;
    width: 94px;
    height: 40px;
    overflow: visible;
    pointer-events: none;
  }
  path {
    fill: none;
    stroke: var(--primary-color);
    stroke-width: 2;
    stroke-dasharray: 100 100;
    animation-name: drain;
    animation-timing-function: linear;
    animation-fill-mode: forwards;
  }
  @media (max-width: 767px) {
    .zone {
      bottom: calc(var(--mobile-tabbar-clearance) + 0.5rem);
    }
    .toast {
      width: 100%;
      justify-content: space-between;
    }
  }
  @keyframes drain {
    to { stroke-dashoffset: -100; }
  }
  @keyframes toast-in {
    from { opacity: 0; transform: translateY(28px) scale(0.9); }
  }
  @keyframes toast-out {
    to { opacity: 0; transform: translateY(22px) scale(0.94); visibility: hidden; }
  }
  /* La règle globale ramènerait le décompte à 0,01 ms, donc à un liseré vide : on le garde plein. */
  @media (prefers-reduced-motion: reduce) {
    .toast,
    .toast.leaving {
      animation: none;
    }
    .toast.leaving {
      visibility: hidden;
    }
    path {
      animation-name: none !important;
    }
  }
</style>
