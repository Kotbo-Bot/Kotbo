<!-- Les messages restent en bas à droite ; une action annulable s'affiche en bas au centre, le décompte autour d'« Annuler ». -->
<script lang="ts">
  import { Toast } from '@kotbo/ui';
  import { toast } from '../stores/toast.svelte';
  import UndoPill from './UndoPill.svelte';

  const undoable = $derived(toast.toasts.filter((t) => t.undoable && t.action && t.duration));
  const others = $derived(toast.toasts.filter((t) => !undoable.includes(t)));
</script>

<div class="stack" aria-live="polite" aria-relevant="additions">
  {#each others as item (item.id)}
    <Toast {item} />
  {/each}
</div>

<div class="zone" role="status">
  {#each undoable as item (item.id)}
    <UndoPill {item} />
  {/each}
</div>

<style>
  .stack {
    position: fixed;
    right: 1.5rem;
    bottom: 1.5rem;
    z-index: var(--layer-confirm);
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    width: calc(100% - 3rem);
    max-width: 24rem;
    pointer-events: none;
  }
  .stack > :global(*) {
    pointer-events: auto;
  }
  .zone {
    position: fixed;
    right: 0.75rem;
    bottom: 1.25rem;
    left: 0.75rem;
    z-index: var(--layer-confirm);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    pointer-events: none;
  }
  @media (max-width: 767px) {
    .stack,
    .zone {
      bottom: calc(var(--mobile-tabbar-clearance) + 0.5rem);
    }
    .stack {
      margin-bottom: 4.25rem;
    }
  }
</style>
