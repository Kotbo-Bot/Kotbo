<script lang="ts">
  /** Bibliothèque d'icônes (Lucide, et aplats `disco-*` et Papicons) : recherche, catégories, défilement continu. */
  import { m } from '../../i18n';
  import { ICON_CATEGORIES, filterIcons, isFlatIcon, type IconSet } from '@kotbo/shared/studio';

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
    papicons: () => 'Papicons',
    illustrated: m.studio_catname_illustrated, gaming: m.studio_catname_gaming, discord: m.studio_catname_discord, nature: m.studio_catname_nature, animal: m.studio_catname_animal,
    food: m.studio_catname_food, tech: m.studio_catname_tech, design: m.studio_catname_design, sport: m.studio_catname_sport,
    sign: m.studio_catname_sign, shape: m.studio_catname_shape,
  };

  const BATCH = 96;
  let query = $state('');
  let category = $state('popular');
  let limit = $state(BATCH);
  let scroller = $state<HTMLDivElement>();

  const names = $derived(icons ? Object.keys(icons) : []);
  // « Populaires » ne limite pas la recherche : taper un nom cherche dans tout le jeu.
  const found = $derived(
    category === 'popular' && !query.trim() ? POPULAR.filter((n) => icons?.[n]) : filterIcons(names, query, category === 'popular' || category === 'all' ? '' : category),
  );
  const shown = $derived(found.slice(0, limit));

  // Une nouvelle recherche repart du haut de la liste.
  $effect(() => {
    void query;
    void category;
    limit = BATCH;
    if (scroller) scroller.scrollTop = 0;
  });

  function loadMore(node: HTMLElement) {
    const observer = new IntersectionObserver(([entry]) => entry.isIntersecting && (limit += BATCH), { root: scroller, rootMargin: '200px' });
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }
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
    <p class="text-xs text-on-surface-variant" aria-live="polite">{m.studio_icon_count({ count: found.length })}</p>
    <!-- Hauteur bornée : la recherche et les catégories restent à l'écran pendant qu'on parcourt les icônes. -->
    <div bind:this={scroller} class="max-h-[max(18rem,calc(100dvh-30rem))] overflow-y-auto p-0.5">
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
            <svg viewBox="0 0 24 24" class="size-full" fill={isFlatIcon(name) ? 'currentColor' : 'none'} stroke={isFlatIcon(name) ? 'none' : 'currentColor'} stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html icons[name]}</svg>
          </button>
        {/each}
      </div>
      {#if shown.length < found.length}
        <!-- Recréé à chaque lot : s'il reste visible, l'observateur se redéclenche. -->
        {#key limit}<div class="h-px" use:loadMore></div>{/key}
      {/if}
    </div>
  {/if}
</div>
