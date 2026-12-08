<!--
  Colonne de droite d'un ticket : deux onglets, « Ticket » (responsable,
  priorité, étiquettes, échéances, puis les actions rares) et « Membre »
  (profil, casier, ses autres tickets). Une seule chose à la fois, sans
  défilement interminable.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Segmented } from '../ui';
  import { m } from '../../i18n';
  import TicketProperties from './TicketProperties.svelte';
  import TicketMemberPanel from './TicketMemberPanel.svelte';
  import type { TicketPriority, TicketSla } from '../../api';

  type PanelTab = 'ticket' | 'member';

  const {
    ticket,
    knownTags = [],
    statusLabel,
    onchange,
    onopencase,
    onopenticket,
    actions,
    back,
  }: {
    ticket: {
      id: string;
      userId: string;
      username: string;
      status: string;
      priority?: TicketPriority;
      tags?: string[];
      claimedById: string | null;
      claimedByName: string | null;
      createdAt?: string;
      sla?: TicketSla | null;
    };
    knownTags?: string[];
    statusLabel: (status: string) => string;
    onchange: (patch: Record<string, unknown>) => void;
    onopencase: (userId: string, name: string) => void;
    onopenticket: (ticketId: string) => void;
    /** Actions rares du ticket (transfert, liste de suivi, restauration, renommage…). */
    actions?: Snippet;
    /** Bouton de retour (mobile). */
    back?: Snippet;
  } = $props();

  let tab = $state<PanelTab>('ticket');
</script>

<div class="flex flex-col h-full min-h-0">
  <div class="shrink-0 flex items-center gap-2 px-4 pt-4 pb-3">
    {@render back?.()}
    <div class="flex-1 min-w-0">
      <Segmented
        stretch
        label={m.tkt2_side_label()}
        value={tab}
        onchange={(next) => (tab = next)}
        options={[
          { value: 'ticket', label: m.tkt2_tab_ticket() },
          { value: 'member', label: m.tkt2_tab_member() },
        ]}
      />
    </div>
  </div>

  <div class="flex-1 min-h-0 overflow-y-auto border-t border-outline-variant/40">
    {#key tab}
      <div class="side-in">
        {#if tab === 'ticket'}
          <TicketProperties {ticket} {knownTags} {onchange} />
          {#if actions}
            <div class="border-t border-outline-variant/40 p-4 flex flex-col items-stretch gap-2">
              {@render actions()}
            </div>
          {/if}
        {:else}
          <TicketMemberPanel userId={ticket.userId} fallbackName={ticket.username} currentTicketId={ticket.id} {statusLabel} {onopencase} {onopenticket} />
        {/if}
      </div>
    {/key}
  </div>
</div>

<style>
  .side-in {
    animation: side-in 220ms ease-out both;
  }
  @keyframes side-in {
    from { opacity: 0; transform: translateY(6px); }
  }
  @media (prefers-reduced-motion: reduce) {
    .side-in { animation: none; }
  }
</style>
