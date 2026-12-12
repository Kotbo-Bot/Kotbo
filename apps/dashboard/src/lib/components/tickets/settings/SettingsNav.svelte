<script lang="ts" module>
  export type NavItem = { id: string; label: string; badge?: string; icon?: string };
  export type NavSpace = { key: string; label: string; items: NavItem[] };
</script>

<!--
  Navigation de la configuration des tickets : même rendu que la barre latérale
  du dashboard. Des espaces repliables (un seul ouvert à la fois), un fil
  vertical et une pastille sur la section courante.
-->
<script lang="ts">
  import { fade } from 'svelte/transition';
  import Papicon from '../../Papicon.svelte';
  import { ListGroup, ListRow } from '../../ui';
  import { isMobile } from '../../../stores/media.svelte';
  import { slideToActive } from '../../../actions/slideToActive';
  import { m } from '../../../i18n';

  const {
    spaces,
    extra = [],
    active,
    onselect,
    onimport,
  }: {
    spaces: NavSpace[];
    /** Entrées sans espace (Types de tickets). */
    extra?: NavItem[];
    active: string;
    onselect: (id: string) => void;
    /** Absent : la ligne « Importer » n'est pas proposée. */
    onimport?: () => void;
  } = $props();

  const activeSpace = $derived(spaces.find((space) => space.items.some((item) => item.id === active))?.key ?? null);
  let openSpace = $state<string | null>(null);

  /** Rangee couverte par la pastille pendant la glissade : son icone la suit. */
  let sliderHref = $state<string | null>(null);
  const sliderIcon = $derived(
    spaces.flatMap((space) => space.items).find((item) => item.id === (sliderHref ?? active))?.icon ?? 'circle',
  );

  // La section courante garde son espace ouvert ; ouvrir un autre le referme.
  $effect(() => {
    openSpace = activeSpace;
  });
</script>

{#if $isMobile}
  <!-- Téléphone : une liste à plat, une ligne par section ; toucher une ligne ouvre la section en feuille. -->
  <nav class="flex flex-col gap-4" aria-label={m.tkc2_nav_label()}>
    {#each spaces as space (space.key)}
      <ListGroup title={space.label}>
        {#each space.items as item (item.id)}
          {#if item.badge}
            <ListRow icon={item.icon} label={item.label} onclick={() => onselect(item.id)}>
              <span class="tkc-badge">{item.badge}</span>
              <Papicon icon="chevron-right" size={14} class="ml-2 shrink-0 text-on-surface-variant" />
            </ListRow>
          {:else}
            <ListRow icon={item.icon} label={item.label} onclick={() => onselect(item.id)} />
          {/if}
        {/each}
      </ListGroup>
    {/each}
    {#if extra.length > 0 || onimport}
      <ListGroup>
        {#each extra as item (item.id)}
          {#if item.badge}
            <ListRow label={item.label} onclick={() => onselect(item.id)}>
              <span class="tkc-badge">{item.badge}</span>
              <Papicon icon="chevron-right" size={14} class="ml-2 shrink-0 text-on-surface-variant" />
            </ListRow>
          {:else}
            <ListRow label={item.label} onclick={() => onselect(item.id)} />
          {/if}
        {/each}
        {#if onimport}<ListRow label={m.tkc2_nav_import()} onclick={onimport} />{/if}
      </ListGroup>
    {/if}
  </nav>
{:else}
<nav class="tkc-nav" aria-label={m.tkc2_nav_label()}>
  {#each spaces as space (space.key)}
    {@const open = openSpace === space.key}
    {@const current = activeSpace === space.key}
    <button
      type="button"
      class="tkc-space"
      class:is-current={current}
      aria-expanded={open}
      aria-controls="tkc-space-{space.key}"
      onclick={() => (openSpace = open ? null : space.key)}
    >
      <span class="tkc-space__label">{space.label}</span>
      <span class="tkc-chevron" class:is-open={open} aria-hidden="true"><Papicon icon="chevron-down" size={12} /></span>
    </button>
    {#if open}
      <div
        id="tkc-space-{space.key}"
        class="nav-thread"
        use:slideToActive={{ href: current ? active : null, ontrack: (href) => (sliderHref = href) }}
      >
        {#if current}
          <span class="nav-slider" aria-hidden="true">
            {#key sliderIcon}
              <span class="nav-slider__icon" in:fade={{ duration: 120 }}>
                <Papicon icon={sliderIcon} size={12} />
              </span>
            {/key}
          </span>
        {/if}
        {#each space.items as item (item.id)}
          {@const isActive = item.id === active}
          <div class="nav-row" class:is-active={isActive} data-href={item.id}>
            <span class="nav-row__node" aria-hidden="true"><Papicon icon={item.icon ?? 'circle'} size={12} /></span>
            <button type="button" aria-current={isActive ? 'page' : undefined} onclick={() => onselect(item.id)}>
              <span class="tkc-row__label">{item.label}</span>
              {#if item.badge}<span class="tkc-badge">{item.badge}</span>{/if}
            </button>
          </div>
        {/each}
      </div>
    {/if}
  {/each}

  {#if extra.length > 0 || onimport}
    <div class="tkc-sep" aria-hidden="true"></div>
  {/if}
  {#each extra as item (item.id)}
    {@const isActive = item.id === active}
    <div class="tkc-row tkc-row--flat" class:is-active={isActive}>
      <button type="button" aria-current={isActive ? 'page' : undefined} onclick={() => onselect(item.id)}>
        <span class="tkc-row__label">{item.label}</span>
        {#if item.badge}<span class="tkc-badge">{item.badge}</span>{/if}
      </button>
    </div>
  {/each}
  {#if onimport}
    <div class="tkc-row tkc-row--flat">
      <button type="button" onclick={onimport}>
        <span class="tkc-row__label">{m.tkc2_nav_import()}</span>
        <Papicon icon="arrow-right" size={12} />
      </button>
    </div>
  {/if}
</nav>
{/if}

<style>
  .tkc-nav {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 0.5rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1rem;
    background: var(--surface-container-lowest);
  }

  .tkc-space {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-height: 2.25rem;
    padding: 0 0.625rem;
    border-radius: 0.75rem;
    color: var(--on-surface-variant);
    font-size: 0.8125rem;
    font-weight: 600;
    text-align: left;
    transition: background-color 150ms ease, color 150ms ease;
  }

  .tkc-space:hover {
    background: var(--surface-container);
    color: var(--on-surface);
  }

  .tkc-space.is-current {
    color: var(--on-surface);
  }

  .tkc-space__label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tkc-chevron {
    display: inline-flex;
    transform: rotate(-90deg);
    transition: transform 150ms ease;
  }

  .tkc-chevron.is-open {
    transform: none;
  }

  /* Le fil de l'espace ouvert : une ligne fine relie ses sections a son
     titre. La section courante porte une pastille ronde avec son icone, qui
     glisse le long du fil d'une section a l'autre (meme rendu que la barre
     laterale) ; survoler une autre section fait paraitre la sienne. */
  .nav-thread {
    position: relative;
    margin: 1px 0 0.5rem 1.1rem;
    padding-left: 0.5rem;
  }

  .nav-thread::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0.25rem;
    bottom: 0.25rem;
    width: 1px;
    background: var(--outline-variant);
  }

  .nav-row {
    position: relative;
    color: var(--on-surface-variant);
  }

  .nav-row button {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-height: 2.125rem;
    padding: 0 0.625rem 0 0.75rem;
    border-radius: 0.75rem;
    color: inherit;
    font-size: 0.8125rem;
    text-align: left;
    transition: background-color 150ms ease, color 150ms ease;
  }

  .nav-row button:hover {
    background: var(--surface-container);
    color: var(--on-surface);
  }

  .nav-row.is-active button {
    color: var(--primary-color);
    font-weight: 600;
  }

  .nav-row.is-active button:hover {
    background: var(--surface-container);
  }

  /* Centree sur le fil : la ligne est a 0.5rem a gauche de la rangee. */
  .nav-row__node {
    position: absolute;
    left: calc(-0.5rem - 10px);
    top: 50%;
    width: 20px;
    height: 20px;
    margin-top: -10px;
    display: grid;
    place-items: center;
    border-radius: 9999px;
    background: color-mix(in srgb, var(--primary-color) 18%, var(--surface-container-lowest));
    color: var(--primary-color);
    box-shadow: 0 0 0 2px var(--surface-container-lowest);
    opacity: 0;
    transform: scale(0.6);
    transition: opacity 150ms ease, transform 150ms ease;
    pointer-events: none;
  }

  .nav-row:hover .nav-row__node,
  .nav-row:focus-within .nav-row__node {
    opacity: 1;
    transform: scale(1);
  }

  /* La pastille de la section courante passe par-dessus : celle de la rangee
     ne doit pas se montrer dessous pendant la glissade. */
  .nav-row.is-active .nav-row__node {
    opacity: 0;
  }

  /* Une seule pastille par espace ; `--slider-y` est le milieu de la rangee active. */
  .nav-slider {
    position: absolute;
    z-index: 1;
    left: -10px;
    top: 0;
    width: 20px;
    height: 20px;
    display: grid;
    place-items: center;
    border-radius: 9999px;
    background: var(--primary-color);
    color: var(--on-primary-color);
    box-shadow: 0 0 0 2px var(--surface-container-lowest);
    transform: translateY(calc(var(--slider-y, 0px) - 10px));
    transition: transform 280ms cubic-bezier(0.34, 1.3, 0.64, 1);
    opacity: 0;
    pointer-events: none;
  }

  .nav-slider:global(.is-placed) {
    opacity: 1;
  }

  .nav-slider__icon {
    display: grid;
    place-items: center;
  }

  .tkc-row {
    position: relative;
  }

  .tkc-row button {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-height: 2.125rem;
    padding: 0 0.625rem;
    border-radius: 0.75rem;
    color: var(--on-surface-variant);
    font-size: 0.8125rem;
    text-align: left;
    transition: background-color 150ms ease, color 150ms ease;
  }

  .tkc-row button:hover {
    background: var(--surface-container);
    color: var(--on-surface);
  }

  .tkc-row.is-active button {
    background: color-mix(in srgb, var(--primary-color) 10%, transparent);
    color: var(--primary-color);
    font-weight: 600;
  }

  .tkc-row__label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tkc-badge {
    flex: none;
    padding: 0 0.4rem;
    border-radius: 9999px;
    background: color-mix(in srgb, var(--primary-color) 14%, transparent);
    color: var(--primary-color);
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1.25rem;
    white-space: nowrap;
  }

  .tkc-sep {
    height: 1px;
    margin: 0.375rem 0.5rem;
    background: var(--outline-variant);
  }

  @media (prefers-reduced-motion: reduce) {
    .tkc-chevron,
    .tkc-row button,
    .nav-row button,
    .tkc-space,
    .nav-row__node,
    .nav-slider {
      transition: none;
    }
    .nav-row__node {
      transform: none;
    }
  }
</style>
