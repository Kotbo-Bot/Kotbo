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

<div class="flex flex-col gap-2">
  <Segmented
    stretch
    label={m.e1_tickets_page_title()}
    value={section.id}
    options={TICKET_SECTIONS.map((s) => ({ value: s.id, label: s.label() }))}
    onchange={(id) => onchange(tabForSection(TICKET_SECTIONS.findIndex((s) => s.id === id)))}
  />
  {#if section.tabs.length > 1}
    <Segmented
      stretch
      label={section.label()}
      value={active}
      options={section.tabs.map((tab) => ({ value: tab, label: tabLabels.get(tab) ?? tab }))}
      onchange={(tab) => onchange(tab)}
    />
  {/if}
</div>
