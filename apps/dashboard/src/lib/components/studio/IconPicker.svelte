<script lang="ts">
  /** Bibliothèque d'icônes (Lucide) : recherche, catégories, pagination. */
  import { m } from '../../i18n';
  import { ICON_CATEGORIES, filterIcons, type IconSet } from '../../studio/roleIcon';

  let { icons, selected = '', onpick }: { icons: IconSet | null; selected?: string; onpick: (name: string) => void } = $props();

  const PAGE = 60;
  let query = $state('');
  let category = $state('');
  let page = $state(0);

  const names = $derived(icons ? Object.keys(icons) : []);
  const found = $derived(filterIcons(names, query, category));
  const pages = $derived(Math.max(1, Math.ceil(found.length / PAGE)));
  const shown = $derived(found.slice(page * PAGE, page * PAGE + PAGE));

  // Une nouvelle recherche repart de la première page, sinon on atterrit sur une page vide.
  $effect(() => {
    void query;
    void category;
    page = 0;
  });
</script>

<div class="grid gap-3">
  <input class="input w-full" type="search" placeholder={m.studio_icon_search()} aria-label={m.studio_icon_search()} bind:value={query} />
  <div class="flex flex-wrap gap-1" role="group" aria-label={m.studio_icon_categories()}>
    <button type="button" class="rounded-full border px-2 py-0.5 text-xs" aria-pressed={category === ''} class:bg-primary-container={category === ''} onclick={() => (category = '')}>{m.studio_cat_all()}</button>
    {#each Object.keys(ICON_CATEGORIES) as key (key)}
      <button type="button" class="rounded-full border px-2 py-0.5 text-xs" aria-pressed={category === key} class:bg-primary-container={category === key} onclick={() => (category = key)}>{key}</button>
    {/each}
  </div>

  {#if !icons}
    <p class="text-sm text-on-surface-variant">{m.studio_icon_loading()}</p>
  {:else if shown.length === 0}
    <p class="text-sm text-on-surface-variant">{m.studio_icon_none()}</p>
  {:else}
    <div class="grid grid-cols-6 gap-1 sm:grid-cols-8 lg:grid-cols-10">
      {#each shown as name (name)}
        <button
          type="button"
          title={name}
          aria-label={name}
          aria-pressed={selected === name}
          class="flex aspect-square items-center justify-center rounded-md border border-transparent p-1.5 hover:border-outline"
          class:bg-primary-container={selected === name}
          onclick={() => onpick(name)}
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- tracés Lucide du JSON embarqué, jamais saisis par un utilisateur -->
          <svg viewBox="0 0 24 24" class="size-full" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html icons[name]}</svg>
        </button>
      {/each}
    </div>
    <div class="flex items-center justify-between text-xs text-on-surface-variant">
      <button type="button" class="underline disabled:no-underline disabled:opacity-40" disabled={page === 0} onclick={() => page--}>{m.studio_prev()}</button>
      <span>{m.studio_page({ page: page + 1, pages, count: found.length })}</span>
      <button type="button" class="underline disabled:no-underline disabled:opacity-40" disabled={page >= pages - 1} onclick={() => page++}>{m.studio_next()}</button>
    </div>
  {/if}
</div>
