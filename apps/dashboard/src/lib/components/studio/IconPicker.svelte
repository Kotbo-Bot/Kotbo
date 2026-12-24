<script lang="ts">
  /** Bibliothèque d'icônes (Lucide et aplats `disco-*`) : recherche, catégories, pagination. */
  import { m } from '../../i18n';
  import { ICON_CATEGORIES, filterIcons, type IconSet } from '@kotbo/shared/studio';

  let { icons, selected = '', onpick }: { icons: IconSet | null; selected?: string; onpick: (name: string) => void } = $props();

  /** Les glyphes les plus utiles pour un rôle ou un badge, montrés avant toute recherche. */
  const POPULAR = [
    'crown', 'trophy', 'star', 'gem', 'swords', 'shield', 'shield-check', 'rocket', 'flame', 'lightbulb', 'gamepad-2', 'skull',
    'ghost', 'music', 'heart', 'zap', 'sun', 'moon', 'mic', 'headphones', 'bell', 'settings', 'bot', 'users',
    'globe', 'compass', 'sparkles', 'gift', 'hammer', 'wrench', 'medal', 'award', 'target', 'puzzle', 'castle', 'wand-sparkles',
    'megaphone', 'video', 'palette', 'brush', 'code', 'terminal', 'server', 'lock', 'key', 'bomb', 'axe', 'anchor',
    'cat', 'dog', 'paw-print', 'bird', 'fish', 'leaf', 'flower-2', 'snowflake', 'coffee', 'pizza', 'cake', 'flag',
  ];
  const categoryLabels: Record<string, () => string> = {
    illustrated: m.studio_catname_illustrated, gaming: m.studio_catname_gaming, discord: m.studio_catname_discord, nature: m.studio_catname_nature, animal: m.studio_catname_animal,
    food: m.studio_catname_food, tech: m.studio_catname_tech, design: m.studio_catname_design, sport: m.studio_catname_sport,
    sign: m.studio_catname_sign, shape: m.studio_catname_shape,
  };

  const PAGE = 48;
  let query = $state('');
  let category = $state('popular');
  let page = $state(0);

  const names = $derived(icons ? Object.keys(icons) : []);
  // « Populaires » ne limite pas la recherche : taper un nom cherche dans tout le jeu.
  const found = $derived(
    category === 'popular' && !query.trim() ? POPULAR.filter((n) => icons?.[n]) : filterIcons(names, query, category === 'popular' || category === 'all' ? '' : category),
  );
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
  <div class="flex flex-wrap gap-1.5" role="group" aria-label={m.studio_icon_categories()}>
    {#each [['popular', m.studio_cat_popular()], ...Object.keys(ICON_CATEGORIES).map((k) => [k, categoryLabels[k]?.() ?? k]), ['all', m.studio_cat_all()]] as [key, label] (key)}
      <button
        type="button"
        class="rounded-full border px-3 py-1 text-sm font-semibold"
        class:bg-on-surface={category === key}
        class:text-surface={category === key}
        aria-pressed={category === key}
        onclick={() => (category = key)}
      >{label}</button>
    {/each}
  </div>

  {#if !icons}
    <p class="text-sm text-on-surface-variant">{m.studio_icon_loading()}</p>
  {:else if shown.length === 0}
    <p class="py-6 text-center text-sm text-on-surface-variant">{m.studio_icon_none()}</p>
  {:else}
    <div class="grid grid-cols-[repeat(auto-fill,minmax(3.5rem,1fr))] gap-2">
      {#each shown as name (name)}
        <button
          type="button"
          title={name}
          aria-label={name}
          aria-pressed={selected === name}
          class="flex aspect-square items-center justify-center rounded-xl border p-3.5 hover:bg-surface-hover"
          class:border-primary={selected === name}
          class:bg-surface-selection={selected === name}
          onclick={() => onpick(name)}
        >
          <!-- eslint-disable-next-line svelte/no-at-html-tags -- tracés du JSON embarqué, jamais saisis par un utilisateur -->
          <svg viewBox="0 0 24 24" class="size-full" fill={name.startsWith('disco-') ? 'currentColor' : 'none'} stroke={name.startsWith('disco-') ? 'none' : 'currentColor'} stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html icons[name]}</svg>
        </button>
      {/each}
    </div>
    {#if pages > 1}
      <div class="flex items-center justify-between text-xs text-on-surface-variant">
        <button type="button" class="underline disabled:no-underline disabled:opacity-40" disabled={page === 0} onclick={() => page--}>{m.studio_prev()}</button>
        <span>{m.studio_page({ page: page + 1, pages, count: found.length })}</span>
        <button type="button" class="underline disabled:no-underline disabled:opacity-40" disabled={page >= pages - 1} onclick={() => page++}>{m.studio_next()}</button>
      </div>
    {/if}
  {/if}
</div>
