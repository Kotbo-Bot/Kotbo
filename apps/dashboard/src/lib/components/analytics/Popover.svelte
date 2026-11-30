<!--
  Menu déroulant de la barre d'Analytics : un bouton à chevron et son panneau.
  Il se ferme à Échap ou au clic dehors ; sur téléphone, le panneau prend la largeur sous le bouton.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import Papicon from '../Papicon.svelte';

  const {
    label,
    triggerClass = 'btn btn-tonal',
    align = 'right',
    children,
  }: {
    label: string;
    triggerClass?: string;
    align?: 'left' | 'right';
    children: Snippet<[() => void]>;
  } = $props();

  let open = $state(false);
  let root = $state<HTMLDivElement | null>(null);
  const close = () => (open = false);
  /** Bas du bouton dans la barre : sur téléphone le panneau s'y accroche. */
  let below = $state(0);

  function toggle(e: MouseEvent) {
    const button = e.currentTarget as HTMLButtonElement;
    below = button.offsetTop + button.offsetHeight;
    open = !open;
  }

  $effect(() => {
    if (!open) return;
    // composedPath et non contains : un choix peut retirer son bouton du DOM avant que l'on regarde.
    const onDown = (e: Event) => {
      if (root && !e.composedPath().includes(root)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  });
</script>

<div class="popover" bind:this={root}>
  <button type="button" class={triggerClass} aria-expanded={open} onclick={toggle}>
    <span class="truncate">{label}</span>
    <span class="popover__chevron" class:popover__chevron--open={open} aria-hidden="true">
      <Papicon icon="chevron-down" size={14} />
    </span>
  </button>
  {#if open}
    <div class="popover__panel popover__panel--{align}" style="--popover-below: {below}px;">
      {@render children(close)}
    </div>
  {/if}
</div>

<style>
  .popover {
    position: relative;
    display: flex;
    min-width: 0;
  }

  .popover > button {
    width: 100%;
    min-width: 0;
  }

  .popover__chevron {
    display: inline-flex;
    flex-shrink: 0;
    transition: transform 220ms cubic-bezier(0.34, 1.4, 0.64, 1);
  }

  .popover__chevron--open {
    transform: rotate(180deg);
  }

  .popover__panel {
    position: absolute;
    top: calc(100% + 0.375rem);
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    width: max-content;
    min-width: 13rem;
    max-width: min(22rem, calc(100vw - 2rem));
    padding: 0.625rem;
    border-radius: 1.25rem;
    corner-shape: superellipse(1.3);
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface-container-lowest, var(--color-surface));
    box-shadow: 0 18px 40px -16px rgba(0, 0, 0, 0.45);
    animation: popover-in 320ms cubic-bezier(0.34, 1.45, 0.5, 1);
    transform-origin: top;
  }

  .popover__panel--left {
    left: 0;
  }

  .popover__panel--right {
    right: 0;
  }

  @keyframes popover-in {
    from {
      opacity: 0;
      transform: translateY(-0.5rem) scale(0.94);
    }
  }

  /* Téléphone : le repère devient la barre (positionnée), le panneau ne sort donc jamais de l'écran. */
  @media (max-width: 639px) {
    .popover {
      position: static;
    }

    .popover__panel {
      top: calc(var(--popover-below) + 0.375rem);
      right: 0;
      left: 0;
      width: auto;
      max-width: none;
      max-height: 60dvh;
      overflow-y: auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .popover__chevron {
      transition: none;
    }
    .popover__panel {
      animation: none;
    }
  }
</style>
