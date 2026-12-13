<!--
  Barre d'outils commune aux réponses types et aux articles : une recherche
  (Ctrl/Cmd + F), un filtre de catégorie, puis les actions de la page.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { modKey } from '../../../platform';
  import { focusSearchOnShortcut } from '../../../searchShortcut';
  import Papicon from '../../Papicon.svelte';
  import FormSelect from '../../FormSelect.svelte';

  let {
    query = $bindable(''),
    category = $bindable(''),
    categories = [],
    searchLabel,
    searchPlaceholder,
    clearLabel,
    categoryLabel,
    allLabel,
    onenter,
    actions,
  }: {
    query?: string;
    category?: string;
    categories?: string[];
    searchLabel: string;
    searchPlaceholder: string;
    clearLabel: string;
    categoryLabel: string;
    allLabel: string;
    /** Entrée dans la recherche : ouvre le premier résultat. */
    onenter?: () => void;
    actions?: Snippet;
  } = $props();

  let searchEl = $state<HTMLInputElement | null>(null);

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (query) {
        event.stopPropagation();
        query = '';
      } else {
        searchEl?.blur();
      }
    } else if (event.key === 'Enter') {
      onenter?.();
    }
  }
</script>

<svelte:window onkeydown={(event) => focusSearchOnShortcut(event, searchEl)} />

<div class="flex flex-wrap items-center gap-2.5">
  <label class="relative block min-w-52 flex-1 basis-72">
    <span class="sr-only">{searchLabel}</span>
    <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
    <input
      bind:this={searchEl}
      bind:value={query}
      type="search"
      class="input w-full library-search"
      placeholder={searchPlaceholder}
      aria-keyshortcuts="/"
      onkeydown={onSearchKeydown}
    />
    {#if query}
      <button
        type="button"
        class="absolute inset-y-0 right-2 my-auto flex h-6 w-6 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
        aria-label={clearLabel}
        onclick={() => { query = ''; searchEl?.focus(); }}
      >
        <Papicon icon="x" size={12} />
      </button>
    {:else}
      <kbd class="kbd-key pointer-events-none absolute inset-y-0 right-3 my-auto hidden h-5 items-center sm:inline-flex" aria-hidden="true">{modKey} F</kbd>
    {/if}
  </label>

  {#if categories.length > 0}
    <FormSelect ariaLabel={categoryLabel} bind:value={category} className="w-auto min-w-44">
      <option value="">{allLabel}</option>
      {#each categories as name (name)}<option value={name}>{name}</option>{/each}
    </FormSelect>
  {/if}

  {@render actions?.()}
</div>

<style>
  /* `.input` fixe son propre retrait gauche : sans cette règle, plus précise, le texte passait sous la loupe. */
  .library-search {
    padding-left: 2.5rem;
    padding-right: 2.75rem;
    border-radius: 9999px;
  }
</style>
