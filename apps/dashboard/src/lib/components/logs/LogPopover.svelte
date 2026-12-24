<!--
  Menu déroulant de la page Journaux : un déclencheur, un panneau qui se ferme
  au clic dehors et à Échap, les flèches qui parcourent les choix.
  Le panneau ne déborde jamais de l'écran : `align` le colle au bord utile.
  Sur téléphone, le même contenu s'ouvre dans une feuille basse.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { BottomSheet } from '@kotbo/ui';
  import { isPhone } from '../../stores/media.svelte';

  let {
    open = $bindable(false),
    align = 'start',
    label,
    role = 'menu',
    trigger,
    children,
  }: {
    open?: boolean;
    align?: 'start' | 'end';
    label: string;
    role?: 'menu' | 'dialog';
    trigger: Snippet<[{ toggle: () => void; open: boolean }]>;
    children: Snippet<[{ close: () => void }]>;
  } = $props();

  let root = $state<HTMLSpanElement>();
  let panel = $state<HTMLDivElement>();

  const close = () => {
    open = false;
  };
  const toggle = () => {
    open = !open;
  };

  $effect(() => {
    // La feuille est portée hors de `root` et gère son fond, Échap et le focus.
    if (!open || $isPhone) return;
    const onPointer = (event: MouseEvent) => {
      if (root && !root.contains(event.target as Node)) close();
    };
    window.addEventListener('mousedown', onPointer, true);
    // Le premier choix reçoit le focus : le menu se parcourt au clavier dès l'ouverture.
    queueMicrotask(() => panel?.querySelector<HTMLElement>('[role^="menuitem"], input, button')?.focus());
    return () => window.removeEventListener('mousedown', onPointer, true);
  });

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      root?.querySelector<HTMLElement>('[aria-haspopup]')?.focus();
      return;
    }
    if (role !== 'menu' || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    const items = [...(panel?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    if (!items.length) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
    items[next].focus();
  }
</script>

<span class="lgj-pop" bind:this={root} {onkeydown} role="presentation">
  {@render trigger({ toggle, open })}
  {#if open && !$isPhone}
    <div bind:this={panel} class="lgj-pop-panel" data-align={align} {role} aria-label={label}>
      {@render children({ close })}
    </div>
  {/if}
</span>

{#if $isPhone}
  <BottomSheet {open} title={label} start="half" onclose={close}>
    <div class="lgj-sheet" {role} aria-label={label}>
      {@render children({ close })}
    </div>
  </BottomSheet>
{/if}
