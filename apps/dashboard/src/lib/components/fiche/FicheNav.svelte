<!-- Navigation d'une fiche : un sélecteur de groupes, puis les sections du groupe, toutes visibles. -->
<script lang="ts">
  import SlidingTabs from '../planning/SlidingTabs.svelte';
  import { Tabs } from '../ui';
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
    <div class="fiche-nav__subs" style="--columns: {current.tabs.length > 4 ? 3 : current.tabs.length === 4 ? 2 : current.tabs.length}">
      <Tabs {label} tabs={current.tabs.map(({ id, label, badge }) => ({ id, label, badge }))} {active} {onchange} />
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
    min-width: 0;
  }
  .fiche-nav__subs :global([role='tablist']) {
    flex-wrap: wrap;
    padding: 0;
    border: 0;
    background: transparent;
  }
  @media (max-width: 767px) {
    .fiche-nav__groups {
      max-width: none;
    }
    .fiche-nav__subs :global([role='tablist']) {
      display: grid;
      width: 100%;
      grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
      overflow: visible;
    }
    .fiche-nav__subs :global([role='tab']) {
      justify-content: center;
      min-height: 2.5rem;
      padding-inline: 0.25rem;
      overflow: hidden;
      font-size: 0.75rem;
    }
  }
</style>
