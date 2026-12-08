<script lang="ts" module>
  export type NavItem = { id: string; label: string; badge?: string };
  export type NavSpace = { key: string; label: string; items: NavItem[] };
</script>

<!--
  Navigation de la configuration des tickets : même rendu que la barre latérale
  du dashboard. Des espaces repliables (un seul ouvert à la fois), un fil
  vertical et une pastille sur la section courante.
-->
<script lang="ts">
  import Papicon from '../../Papicon.svelte';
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

  // La section courante garde son espace ouvert ; ouvrir un autre le referme.
  $effect(() => {
    openSpace = activeSpace;
  });
</script>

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
      <div id="tkc-space-{space.key}" class="tkc-thread">
        {#each space.items as item (item.id)}
          {@const isActive = item.id === active}
          <div class="tkc-row" class:is-active={isActive}>
            {#if isActive}<span class="tkc-knob" aria-hidden="true"></span>{/if}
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

  .tkc-thread {
    position: relative;
    margin: 1px 0 0.5rem 1.1rem;
    padding-left: 0.5rem;
  }

  /* Le fil relie les sections de l'espace ouvert à son titre. */
  .tkc-thread::before {
    content: '';
    position: absolute;
    left: 0;
    top: 0.25rem;
    bottom: 0.25rem;
    width: 1px;
    background: var(--outline-variant);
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
    padding: 0 0.625rem 0 0.75rem;
    border-radius: 0.75rem;
    color: var(--on-surface-variant);
    font-size: 0.8125rem;
    text-align: left;
    transition: background-color 150ms ease, color 150ms ease;
  }

  .tkc-row--flat button {
    padding-left: 0.625rem;
  }

  .tkc-row button:hover {
    background: var(--surface-container);
    color: var(--on-surface);
  }

  .tkc-row.is-active button {
    color: var(--primary-color);
    font-weight: 600;
  }

  .tkc-row--flat.is-active button {
    background: color-mix(in srgb, var(--primary-color) 10%, transparent);
  }

  .tkc-row__label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tkc-knob {
    position: absolute;
    z-index: 1;
    left: -0.8125rem;
    top: 50%;
    width: 0.625rem;
    height: 0.625rem;
    margin-top: -0.3125rem;
    border-radius: 9999px;
    background: var(--primary-color);
    box-shadow: 0 0 0 2px var(--surface-container-lowest);
    animation: tkc-pop 200ms ease;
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

  @keyframes tkc-pop {
    from {
      transform: scale(0.4);
      opacity: 0;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tkc-chevron,
    .tkc-row button,
    .tkc-space {
      transition: none;
    }
    .tkc-knob {
      animation: none;
    }
  }
</style>
