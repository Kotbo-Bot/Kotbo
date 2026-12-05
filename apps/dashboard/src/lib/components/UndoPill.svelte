<script lang="ts">
  import { toast, type Toast } from '../stores/toast.svelte';

  const { item }: { item: Toast } = $props();
  let held = $state(false);

  /** Seul le focus clavier suspend le décompte : un clic ou un survol ne le fige pas. */
  function onfocus(event: FocusEvent) {
    if (!(event.currentTarget as HTMLElement).matches(':focus-visible')) return;
    held = true;
    toast.pause(item.id);
  }

  function onblur() {
    if (!held) return;
    held = false;
    toast.resume(item.id);
  }

  async function undo() {
    await item.action?.onClick();
    toast.remove(item.id);
  }
</script>

<div class="pill">
  <span class="text">{item.message}</span>
  <button type="button" class="btn btn-tonal undo" onclick={undo} {onfocus} {onblur}>
    {item.action?.label}
    <svg aria-hidden="true" viewBox="0 0 94 40">
      <path
        d="M47 1H74A19 19 0 0 1 74 39H20A19 19 0 0 1 20 1Z"
        pathLength="100"
        style="animation-duration: {item.duration}ms; animation-play-state: {held ? 'paused' : 'running'}"
      />
    </svg>
  </button>
</div>

<style>
  .pill {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.875rem;
    max-width: 100%;
    padding: 0.5rem 0.5rem 0.5rem 1.125rem;
    border: 1px solid var(--outline-variant);
    border-radius: 9999px;
    background: var(--surface-container-lowest);
    color: var(--on-surface);
    font-size: 0.8125rem;
    box-shadow: 0 14px 34px -12px color-mix(in srgb, black 35%, transparent);
    pointer-events: auto;
    animation: pill-in 0.42s cubic-bezier(0.3, 1.4, 0.5, 1);
  }
  .text {
    min-width: 0;
    overflow: hidden;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .pill .undo {
    position: relative;
    width: 5.75rem;
    height: 2.375rem;
    padding: 0;
    border-color: transparent;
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
    .pill {
      width: 100%;
    }
  }
  @keyframes drain {
    to {
      stroke-dashoffset: -100;
    }
  }
  @keyframes pill-in {
    from {
      opacity: 0;
      transform: translateY(28px) scale(0.9);
    }
  }
  /* La règle globale ramènerait le décompte à un liseré vide : on le garde plein. */
  @media (prefers-reduced-motion: reduce) {
    .pill {
      animation: none;
    }
    path {
      animation-name: none !important;
    }
  }
</style>
