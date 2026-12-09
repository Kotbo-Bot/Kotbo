<!--
  Recherche sur téléphone, la même partout : une feuille qui s'ouvre à mi-hauteur (cran « aimant »),
  passe en plein écran dès qu'on touche le champ, et se ferme en la tirant vers le bas.
  La feuille ne fait que cadrer ; les résultats sont ceux que la page lui donne.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import BottomSheet from './BottomSheet.svelte';
  import Papicon from '../Papicon.svelte';
  import { m } from '../../i18n';

  let {
    open,
    title,
    query,
    placeholder,
    oninput,
    onkeydown,
    onclose,
    children,
  }: {
    open: boolean;
    title: string;
    query: string;
    placeholder: string;
    oninput: (value: string) => void;
    onkeydown?: (event: KeyboardEvent) => void;
    onclose: () => void;
    children: Snippet;
  } = $props();
</script>

<BottomSheet {open} {title} start="half" {onclose}>
  <div class="sticky top-0 z-10 bg-surface-container-lowest pb-2 pt-1">
    <label class="relative block">
      <span class="sr-only">{title}</span>
      <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
      <input
        type="search"
        enterkeyhint="search"
        class="input w-full rounded-full pl-10 pr-10 [&::-webkit-search-cancel-button]:appearance-none"
        {placeholder}
        value={query}
        oninput={(event) => oninput(event.currentTarget.value)}
        {onkeydown}
      />
      {#if query}
        <button type="button" class="absolute inset-y-0 right-3 my-auto grid size-6 place-items-center rounded-full text-on-surface-variant" aria-label={m.common_cancel()} onclick={() => oninput('')}><Papicon icon="x" size={12} /></button>
      {/if}
    </label>
  </div>
  {@render children()}
</BottomSheet>
