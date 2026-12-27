<!--
  Recherche « focus » : le champ dans la section n'est qu'une porte. Un clic
  l'amène tout en haut de l'écran, les filtres dessous et les résultats qui se
  filtrent au fil de la frappe.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { portal } from '../../actions/portal';
  import { scrollLock } from '../../scrollLock';
  import { dialogFocus } from '../../actions/dialogFocus';
  import { Button } from '../ui';
  import Papicon from '../Papicon.svelte';
  import { m } from '../../i18n';

  let {
    value = $bindable(''),
    placeholder,
    oninput,
    filters,
    results,
  }: {
    value?: string;
    placeholder: string;
    oninput?: () => void;
    filters: Snippet;
    results: Snippet;
  } = $props();

  let open = $state(false);

  /** Le focus part dans la foulée du clic : sinon le téléphone n'ouvre pas son clavier. */
  function grab(node: HTMLInputElement) {
    // Après le portail, qui déplace la fenêtre et ferait perdre un focus posé plus tôt.
    queueMicrotask(() => node.focus({ preventScroll: true }));
  }

  function onkeydown(event: KeyboardEvent) {
    // Entrée referme : les résultats restent filtrés dans la section.
    if (event.key === 'Enter') open = false;
  }
</script>

<button type="button" class="input trigger" onclick={() => (open = true)}>
  <Papicon icon="search" size={15} />
  <span class="truncate" class:trigger__empty={!value}>{value || placeholder}</span>
</button>

{#if open}
  <div use:portal use:scrollLock class="focus" role="presentation">
    <div use:dialogFocus={{ onEscape: () => (open = false) }} class="focus__panel" role="dialog" aria-modal="true" aria-label={placeholder} tabindex="-1">
      <div class="focus__bar">
        <label class="focus__field">
          <Papicon icon="search" size={16} />
          <input use:grab data-autofocus type="search" enterkeyhint="search" {placeholder} aria-label={placeholder} bind:value {oninput} {onkeydown} />
        </label>
        <Button size="sm" variant="ghost" onclick={() => (open = false)}>{m.common_close()}</Button>
      </div>
      <div class="focus__filters">{@render filters()}</div>
      <div class="focus__results" aria-live="polite">{@render results()}</div>
    </div>
  </div>
{/if}

<style>
  .trigger {
    display: flex;
    width: 100%;
    min-height: 2.75rem;
    align-items: center;
    gap: 0.625rem;
    text-align: left;
    cursor: text;
  }
  .trigger__empty {
    color: var(--on-surface-variant);
  }
  .focus {
    position: fixed;
    inset: 0;
    z-index: calc(var(--layer-popover) + 10);
    display: flex;
    justify-content: center;
    background: rgb(0 0 0 / 0.6);
    animation: focus-fade 0.18s ease-out;
  }
  .focus__panel {
    display: flex;
    width: 100%;
    height: 100dvh;
    flex-direction: column;
    gap: 0.75rem;
    padding: calc(0.75rem + env(safe-area-inset-top)) 0.75rem 0;
    background: var(--surface);
    animation: focus-rise 0.26s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .focus__panel:focus-visible {
    outline: none;
  }
  @media (min-width: 768px) {
    .focus__panel {
      max-width: 48rem;
      height: calc(100dvh - 4rem);
      margin-top: 2rem;
      padding: 1rem 1rem 0;
      border: 1px solid var(--outline-variant);
      border-radius: 1.25rem;
    }
  }
  .focus__bar {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .focus__field {
    display: flex;
    min-width: 0;
    flex: 1;
    min-height: 3rem;
    align-items: center;
    gap: 0.625rem;
    padding: 0 1rem;
    border: 1px solid var(--primary-color);
    border-radius: 999px;
    background: var(--surface-container-lowest);
    color: var(--on-surface-variant);
  }
  .focus__field:focus-within {
    box-shadow: 0 0 0 1px var(--primary-color);
  }
  .focus__field input {
    min-width: 0;
    flex: 1;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--on-surface);
    font-size: 1rem;
  }
  .focus__filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  /* Deux filtres par ligne sur téléphone plutôt qu’une pile qui repousse les résultats. */
  .focus__filters > :global(select) {
    flex: 1 1 40%;
    width: auto;
    min-width: 0;
  }
  .focus__results {
    min-height: 0;
    flex: 1;
    padding-bottom: 1.5rem;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .focus__results > :global(* + *) {
    margin-top: 0.75rem;
  }
  @keyframes focus-fade {
    from {
      opacity: 0;
    }
  }
  @keyframes focus-rise {
    from {
      opacity: 0;
      transform: translateY(3rem);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .focus,
    .focus__panel {
      animation: none;
    }
  }
</style>
