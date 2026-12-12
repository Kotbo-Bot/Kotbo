<!--
  Colonne de droite d'un ticket : deux onglets, « Ticket » (responsable,
  priorité, étiquettes, échéances, puis les actions rares) et « Membre »
  (profil, casier, ses autres tickets). Une seule chose à la fois, sans
  défilement interminable.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Segmented } from '../ui';
  import Papicon from '../Papicon.svelte';
  import { m, dateLocale } from '../../i18n';
  import { memberAvatarSrc } from '../../discordMedia';
  import { fetchMemberCase } from '../../api';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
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
      userAvatar?: string | null;
      status: string;
      /** Description saisie à l'ouverture (le titre du ticket est son motif). */
      description?: string | null;
      ticketTypeLabel?: string | null;
      channelName?: string | null;
      mode?: string;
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

  /**
   * Au doigt, vers la gauche : « Membre » ; vers la droite : « Ticket ». Sur « Ticket », un balayage
   * vers la droite n'est pas pour nous : il ferme le panneau (actions/swipeBack, posée par la page),
   * qui ignore justement les gestes partis de « Membre » (data-no-swipe).
   */
  function swipeTabs(node: HTMLElement) {
    let start: { x: number; y: number; id: number } | null = null;
    node.style.touchAction = 'pan-y';
    const down = (event: PointerEvent) => {
      if (event.pointerType !== 'touch' || (event.target as Element).closest('input, textarea, select')) return;
      start = { x: event.clientX, y: event.clientY, id: event.pointerId };
    };
    const move = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return;
      const dx = event.clientX - start.x;
      if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(event.clientY - start.y) * 1.4) return;
      if (dx < 0 && tab === 'ticket') tab = 'member';
      else if (dx > 0 && tab === 'member') tab = 'ticket';
      start = null;
    };
    const end = () => (start = null);
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
    return {
      destroy() {
        node.removeEventListener('pointerdown', down);
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', end);
        node.removeEventListener('pointercancel', end);
      },
    };
  }

  // Ancienneté du demandeur dans l'en-tête : le dossier n'est lisible qu'avec l'accès « Membres ».
  let displayName = $state('');
  let joinedAt = $state<string | null>(null);
  $effect(() => {
    const id = ticket.userId;
    displayName = '';
    joinedAt = null;
    if (!memberCaseModal.canOpen) return;
    void fetchMemberCase(id)
      .then((res) => {
        if (id !== ticket.userId) return;
        displayName = res?.profile?.displayName || res?.profile?.globalName || '';
        joinedAt = res?.profile?.guildJoinedAt ?? null;
      })
      .catch(() => {});
  });
  const name = $derived(displayName || ticket.username);
  const since = $derived(
    joinedAt ? new Date(joinedAt).toLocaleDateString(dateLocale(), { month: 'short', year: 'numeric' }) : null,
  );

  const MODE_LABEL: Record<string, () => string> = {
    DM: () => m.e1_tickets_mode_dm(),
    THREAD: () => m.e1_tickets_mode_thread(),
  };

  // Description longue : repliée au-delà de quelques lignes, « Voir plus » la déroule.
  let expanded = $state(false);
  $effect(() => {
    void ticket.id;
    expanded = false;
  });
  const LONG = 220;
</script>

<div class="flex flex-col h-full min-h-0">
  <div class="shrink-0 flex items-center gap-3 px-4 pt-4 pb-3">
    {@render back?.()}
    <img class="size-11 shrink-0 rounded-full object-cover bg-surface-container" src={memberAvatarSrc(ticket.userAvatar, name, ticket.userId)} alt="" />
    <div class="min-w-0">
      <p class="truncate text-sm font-bold text-on-surface leading-tight">{name}</p>
      <p class="truncate text-xs text-on-surface-variant">@{ticket.username}{#if since}{' · '}{m.tkt2_member_since({ date: since })}{/if}</p>
    </div>
  </div>
  <div class="shrink-0 px-4 pb-3">
    <div class="min-w-0">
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

  <div class="flex-1 min-h-0 overflow-y-auto border-t border-outline-variant/40" use:swipeTabs data-no-swipe={tab === 'member' ? '' : undefined}>
    {#key tab}
      <div class="side-in">
        {#if tab === 'ticket'}
          <TicketProperties {ticket} {knownTags} {onchange} />
          {#if ticket.description || ticket.ticketTypeLabel || ticket.channelName}
            <dl class="border-t border-outline-variant/40 px-4 py-3 space-y-3 text-sm">
              {#if ticket.ticketTypeLabel}
                <div class="flex items-start justify-between gap-3"><dt class="text-on-surface-variant shrink-0">{m.tkt2_field_type()}</dt><dd class="text-right font-medium text-on-surface">{ticket.ticketTypeLabel}</dd></div>
              {/if}
              {#if ticket.channelName}
                <div class="flex items-start justify-between gap-3">
                  <dt class="text-on-surface-variant shrink-0">{m.tkt2_field_channel()}</dt>
                  <dd class="min-w-0 text-right font-medium text-on-surface break-all"><Papicon icon="hash" size={12} class="inline -mt-0.5" /> {ticket.channelName}{#if ticket.mode && ticket.mode !== 'CHANNEL'} <span class="text-on-surface-variant font-normal">· {MODE_LABEL[ticket.mode]?.() ?? ticket.mode}</span>{/if}</dd>
                </div>
              {/if}
              {#if ticket.description}
                <div>
                  <dt class="text-on-surface-variant">{m.tkt2_field_description()}</dt>
                  <dd class="mt-1 whitespace-pre-wrap break-words text-on-surface {expanded || ticket.description.length <= LONG ? '' : 'line-clamp-4'}">{ticket.description}</dd>
                  {#if ticket.description.length > LONG}
                    <button type="button" class="mt-1 text-xs font-semibold text-primary hover:underline" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>{expanded ? m.tkt2_see_less() : m.tkt2_see_more()}</button>
                  {/if}
                </div>
              {/if}
            </dl>
          {/if}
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
