<!-- Navigation d'une fiche : un sélecteur de groupes, puis les sections du groupe, toutes visibles. -->
<script lang="ts">
  import SlidingTabs from '../planning/SlidingTabs.svelte';
  import type { FicheGroup } from '../../fiche/groups';

  const {
    groups,
    active,
    onchange,
    label,
  }: {
    groups: FicheGroup[];
    active: string;
    onchange: (id: string) => void;
    label: string;
  } = $props();

  const current = $derived(groups.find((group) => group.tabs.some((tab) => tab.id === active)) ?? groups[0]);

  function openGroup(id: string) {
    const group = groups.find((g) => g.id === id);
    if (group && group !== current) onchange(group.tabs[0]!.id);
  }
</script>

<nav class="fiche-nav" aria-label={label}>
  {#if groups.length > 1}
    <div class="fiche-nav__groups">
      <SlidingTabs stretch {label} options={groups.map((g) => ({ value: g.id, label: g.label }))} value={current?.id ?? ''} onchange={openGroup} />
    </div>
  {/if}
  {#if current && current.tabs.length > 1}
    <div class="fiche-nav__subs" style="--columns: {current.tabs.length > 4 ? 3 : current.tabs.length}">
      {#each current.tabs as tab (tab.id)}
        <button type="button" class="tab-button" class:active={tab.id === active} aria-current={tab.id === active ? 'page' : undefined} onclick={() => onchange(tab.id)}>
          {tab.label}
        </button>
      {/each}
    </div>
  {/if}
</nav>

<style>
  .fiche-nav {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 0.5rem;
  }
  .fiche-nav__groups {
    max-width: 30rem;
  }
  .fiche-nav__subs {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  .fiche-nav__subs .tab-button.active {
    background: var(--surface-container);
  }
  @media (max-width: 767px) {
    .fiche-nav__groups {
      max-width: none;
    }
    .fiche-nav__subs {
      display: grid;
      grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
      gap: 0.125rem;
    }
    .fiche-nav__subs .tab-button {
      justify-content: center;
      min-height: 2.5rem;
      padding-inline: 0.25rem;
      overflow: hidden;
      font-size: 0.75rem;
      text-overflow: ellipsis;
    }
  }
</style>
