<!--
  Navigation des tickets sur téléphone : quatre sections tenant dans la largeur, et
  pour Stats et Outils une seconde rangée qui choisit l'onglet. Rien ne défile de côté.
-->
<script lang="ts">
  import { Segmented } from '../ui';
  import { m } from '../../i18n';
  import { pageTabItems } from '../../config/pageTabs';
  import { TICKET_SECTIONS, rememberTab, sectionOf, tabForSection, type TicketTab } from '../../ticketSections';

  const { active, onchange }: { active: TicketTab; onchange: (tab: TicketTab) => void } = $props();

  const index = $derived(Math.max(0, sectionOf(active)));
  const section = $derived(TICKET_SECTIONS[index]);
  const tabLabels = $derived(new Map(pageTabItems('/tickets').map((tab) => [tab.id, tab.label])));

  $effect(() => rememberTab(active));
</script>

<div class="flex flex-col">
  <Segmented
    stretch
    label={m.e1_tickets_page_title()}
    value={section.id}
    options={TICKET_SECTIONS.map((s) => ({ value: s.id, label: s.label() }))}
    onchange={(id) => onchange(tabForSection(TICKET_SECTIONS.findIndex((s) => s.id === id)))}
  />
  <!-- Le second niveau est un simple soulignement : deux rangées de pilules pleines faisaient trop de menus. -->
  {#if section.tabs.length > 1}
    <div class="subtabs" role="radiogroup" aria-label={section.label()}>
      {#each section.tabs as tab (tab)}
        <button type="button" role="radio" class="subtabs__btn" aria-checked={tab === active} onclick={() => onchange(tab)}>{tabLabels.get(tab) ?? tab}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .subtabs {
    display: flex;
    gap: 1.25rem;
    padding-inline: 0.5rem;
    border-bottom: 1px solid var(--outline-variant);
  }
  .subtabs__btn {
    position: relative;
    min-height: 2.5rem;
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--on-surface-variant);
    transition: color 150ms ease;
  }
  .subtabs__btn[aria-checked='true'] {
    font-weight: 600;
    color: var(--on-surface);
  }
  .subtabs__btn[aria-checked='true']::after {
    content: '';
    position: absolute;
    inset: auto 0 -1px;
    height: 2px;
    border-radius: 2px;
    background: var(--on-surface);
  }
</style>
