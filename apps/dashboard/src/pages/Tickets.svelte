<script lang="ts">
  import { dialogFocus } from '../lib/actions/dialogFocus';
  import { m, dateLocale } from '../lib/i18n';
  import { MemberCaseState } from '../lib/memberCase.svelte';
  import { onMount, onDestroy } from 'svelte';
  import { router } from 'tinro';
  import { resolveTabFromUrl, gotoTab } from '../lib/tabRouting';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { Button, Callout, Modal, Tabs } from '../lib/components/ui';
  import { authStore } from '../lib/stores/auth.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import { dashboardFetch } from '../lib/api';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Menu, { type MenuItem } from '../lib/components/ui/Menu.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import FormInput from '../lib/components/FormInput.svelte';
  import FormTextarea from '../lib/components/FormTextarea.svelte';
  import FormSelect from '../lib/components/FormSelect.svelte';

  import { errorMessage } from '@kotbo/shared';
  import TicketInboxList from '../lib/components/tickets/TicketInboxList.svelte';
  import TicketSidePanel from '../lib/components/tickets/TicketSidePanel.svelte';
  import TicketComposer from '../lib/components/tickets/TicketComposer.svelte';
  import DoingListPin from '../lib/components/doingLists/DoingListPin.svelte';
  import TicketPerformance from '../lib/components/tickets/TicketPerformance.svelte';
  import TicketBlacklist from '../lib/components/tickets/TicketBlacklist.svelte';
  import TicketTranscripts from '../lib/components/tickets/TicketTranscripts.svelte';
  import TicketSatisfactionTab from '../lib/components/tickets/TicketSatisfactionTab.svelte';
  import TicketLibrary from '../lib/components/tickets/TicketLibrary.svelte';
  import TicketSettings from '../lib/components/tickets/TicketSettings.svelte';
  import TicketWellbeingTransfer from '../lib/components/tickets/TicketWellbeingTransfer.svelte';
  import type { InboxTicket, InboxView } from '../lib/api';
  import { resolveUserAvatarSrc } from '../lib/discordMedia';
  import { MessageList } from '@arcscord/discord-ui-svelte';
  import DiscordScope from '../lib/components/discord/DiscordScope.svelte';
  import { themeStore } from '../lib/stores/theme.svelte';
  import { isPhone } from '../lib/stores/media.svelte';
  import TicketSections from '../lib/components/tickets/TicketSections.svelte';
  import { TICKET_SECTIONS, sectionOf, tabForSection } from '../lib/ticketSections';
  import { swipeBack } from '../lib/actions/swipeBack';
  import { swipeable } from '@kotbo/ui';
  import { conversationOf, conversationViews, EMPTY_CONVERSATION, type DiscordApiMessage, type DiscordConversation } from '../lib/discordConversation';
  // Navigation & Tabs
  const ticketsTabs = ['tickets', 'performance', 'transcripts', 'satisfaction', 'macros', 'blacklist', 'config'] as const;
  const DEFAULT_TICKETS_TAB = 'tickets';
  let activeTab = $state<'tickets' | 'performance' | 'transcripts' | 'satisfaction' | 'macros' | 'blacklist' | 'config'>(DEFAULT_TICKETS_TAB);

  $effect(() => {
    const _path = $router.path;
    activeTab = resolveTabFromUrl('/tickets', ticketsTabs, DEFAULT_TICKETS_TAB) as typeof activeTab;
  });

  const TICKETS_PAGE_SIZE = 75;
  let ticketsOffset = $state(0);
  let ticketsHasMore = $state(false);
  let loadingMoreTickets = $state(false);

  // Centre de support : la file affichée est une vue (non attribués, mes
  // tickets, en attente du staff...), plus un simple filtre de statut.
  let inboxView = $state<InboxView>('open');
  let inboxQuery = $state('');
  let inboxSort = $state<'newest' | 'oldest'>('newest');
  let viewCounts = $state<Partial<Record<InboxView, number>>>({});

  function inboxParams(params: URLSearchParams) {
    params.set('view', inboxView);
    params.set('sort', inboxSort);
    if (inboxQuery) params.set('q', inboxQuery);
  }

  function changeInbox(patch: { view?: InboxView; query?: string; sort?: 'newest' | 'oldest' }) {
    if (patch.view !== undefined) inboxView = patch.view;
    if (patch.query !== undefined) inboxQuery = patch.query;
    if (patch.sort !== undefined) inboxSort = patch.sort;
    void loadTicketsAndConfig(true);
  }
  
  // Data State
  let tickets = $state<InboxTicket[]>([]);
  type TicketsPageConfig = {
    ticketSlaFirstResponseMinutes?: number | null;
    ticketSlaResolutionHours?: number | null;
    ticketAllowOverclaim?: boolean | null;
    ticketOverclaimPermission?: string | null;
    ticketTypes?: unknown;
    ticketReplyProfiles?: { id: string; name: string; avatarUrl: string | null }[] | null;
  };
  let config = $state<TicketsPageConfig>({});
  /** Profil d'équipe choisi pour répondre ; vide = à mon nom. */
  let replyProfileId = $state('');
  /** Détail d'un ticket (`GET /tickets/:id`) : la ligne de la boîte, sans l'échéance. */
  type TicketDetail = Omit<InboxTicket, 'sla'> & {
    mode?: string;
    ticketTypeId?: string | null;
    channelId?: string | null;
    channelName?: string | null;
    source?: 'DISCORD' | 'WEB' | 'EMAIL';
    reviewedByName?: string | null;
    rejectionReason?: string | null;
    restoreCount?: number;
    /** `null` : réouvertures non plafonnées. */
    reopenMax?: number | null;
    deletionLocked?: boolean;
    deletionLockedUntil?: string | null;
    deletionLockReason?: string | null;
    deletionLockedByName?: string | null;
  };
  let selectedTicketId = $state<string | null>(null);
  let selectedTicketDetail = $state<TicketDetail | null>(null);
  /** Messages du ticket au format de l'API Discord, rendus par @arcscord/discord-ui. */
  let conversation = $state<DiscordConversation>(EMPTY_CONVERSATION);
  const messages = $derived(conversation.messages);
  const chatMessages = $derived(conversationViews(conversation));
  
  // Loading & Error State
  let loading = $state(true);
  let loadingDetail = $state(false);
  let error = $state('');
  
  // Forms & Actions State
  let chatInput = $state('');
  let closeReason = $state('');
  let ticketRenameName = $state('');
  let showCloseModal = $state(false);
  let showDeleteConfirmModal = $state(false);
  let chatScrollContainer = $state<HTMLDivElement | null>(null);
  let unsubscribeRealtime: (() => void) | null = null;
  
  /** Volet affiché quand la place manque : la liste, la conversation ou les infos du ticket. */
  let pane = $state<'list' | 'conv' | 'info'>('list');

  // Une colonne : la conversation et les infos sont des feuilles posées sur la liste, qu'on retire au doigt.
  let shellWidth = $state(0);
  let shellEl = $state<HTMLElement | null>(null);
  let listEl = $state<HTMLElement | null>(null);
  let convEl = $state<HTMLElement | null>(null);
  /** Même seuil que la mise en page à une colonne (39,999 rem). */
  const narrow = $derived(shellWidth > 0 && shellWidth < 640);
  /** Dans une conversation sur téléphone, les onglets s'effacent : l'écran est à elle, comme dans une messagerie. */
  const immersive = $derived(activeTab === 'tickets' && narrow && pane !== 'list');
  // Entrer dans une conversation ramène l'écran en haut de la boîte : elle remplit alors exactement l'espace entre les barres.
  $effect(() => {
    if (immersive) shellEl?.scrollIntoView({ block: 'start' });
  });
  const backFromConv = $derived({ enabled: narrow && pane === 'conv', onback: () => (pane = 'list'), under: () => listEl });
  const backFromInfo = $derived({ enabled: narrow && pane === 'info', onback: () => (pane = 'conv'), under: () => convEl });

  const EMPTY_SLA = { firstResponse: null, resolution: null, worst: null } as const;

  /**
   * Un ticket que l'on vient de fermer, d'archiver ou de prendre peut sortir de la vue
   * affichée : il reste en tête de liste, sélectionné, jusqu'au prochain choix. Seule la
   * suppression le retire.
   */
  const displayTickets = $derived.by(() => {
    if (!selectedTicketId || tickets.some((t) => t.id === selectedTicketId)) return tickets;
    const detail = selectedTicketDetail;
    if (!detail || detail.id !== selectedTicketId) return tickets;
    return [{ ...detail, sla: EMPTY_SLA } as InboxTicket, ...tickets];
  });

  function pickTicket(ticketId: string) {
    selectTicket(ticketId);
    pane = 'conv';
  }

  /** Variables de macro que le tableau de bord sait résoudre à la place du bot. */
  const macroVariables = $derived({
    user: selectedTicketDetail?.userId ? `<@${selectedTicketDetail.userId}>` : '',
    staff: authStore.user?.username ?? '',
    ticket_id: selectedTicketDetail?.id ?? '',
    ticket_type: selectedTicketDetail?.ticketTypeLabel ?? '',
    ticket_channel: selectedTicketDetail?.channelId ? `<#${selectedTicketDetail.channelId}>` : '',
    server: authStore.guilds.find((g) => g.id === authStore.selectedGuildId)?.name ?? '',
  });

  /** Sur téléphone, balayer change de section — sauf si une feuille (conversation, infos) est ouverte. */
  let settingsSheetOpen = $state(false);
  /** Côté du balayage en cours : la page voisine est alors rendue pour de vrai à côté de la courante. */
  let peekSide = $state<1 | -1 | null>(null);
  const peekTab = $derived(peekSide === null ? null : tabForSection(sectionOf(activeTab) + peekSide));
  const tabSwipe = $derived({
    index: sectionOf(activeTab),
    count: $isPhone && !(activeTab === 'tickets' && pane !== 'list') && !settingsSheetOpen ? TICKET_SECTIONS.length : 1,
    onselect: (i: number) => void changeTab(tabForSection(i)),
    peek: (side: 1 | -1 | null) => (peekSide = side),
  });

  async function changeTab(tab: typeof activeTab) {
    if (unsavedChanges.isDirty && unsavedChanges.ownerId === 'tickets') {
      const confirmLeave = await confirmDialog.ask({
        title: m.e1_tickets_unsaved_title(),
        description: m.e1_tickets_unsaved_desc(),
        confirmLabel: m.e1_tickets_unsaved_confirm(),
        variant: 'warning',
      });
      if (!confirmLeave) return;
      unsavedChanges.clear();
    }
    gotoTab('/tickets', tab, DEFAULT_TICKETS_TAB);
  }

  const renameAction = createAsyncActionState();

  // Fetch all tickets and config
  async function loadTicketsAndConfig(reset = true) {
    if (!authStore.selectedGuildId) return;
    if (reset) {
      loading = true;
      ticketsOffset = 0;
    } else {
      loadingMoreTickets = true;
    }
    error = '';
    try {
      const params = new URLSearchParams({
        limit: String(TICKETS_PAGE_SIZE),
        offset: String(reset ? 0 : ticketsOffset),
      });
      inboxParams(params);

      const res = await dashboardFetch(`/tickets?${params}`);
      if (!res.ok) throw new Error(m.e1_tickets_err_load_system());
      const data = await res.json();
      const incomingTickets = data.tickets || [];
      tickets = reset ? incomingTickets : [...tickets, ...incomingTickets];
      ticketsHasMore = data.pagination?.hasMore === true;
      ticketsOffset = data.pagination?.nextOffset ?? ticketsOffset;
      if (data.views) viewCounts = data.views;
      config = data.config || {};
      
    } catch (err) {
      error = errorMessage(err) || m.common_error_occurred();
    } finally {
      loading = false;
      loadingMoreTickets = false;
    }
  }

  async function refreshTicketsOnly() {
    if (!authStore.selectedGuildId || !authStore.token) return;
    try {
      const params = new URLSearchParams({
        limit: String(Math.max(TICKETS_PAGE_SIZE, tickets.length || TICKETS_PAGE_SIZE)),
        offset: '0',
      });
      inboxParams(params);

      const res = await dashboardFetch(`/tickets?${params}`);
      if (!res.ok) return;
      const data = await res.json();
      tickets = data.tickets || [];
      if (data.views) viewCounts = data.views;
      ticketsHasMore = data.pagination?.hasMore === true;
      ticketsOffset = data.pagination?.nextOffset ?? tickets.length;

      if (selectedTicketId) {
        const found = tickets.find((t) => t.id === selectedTicketId);
        if (found && selectedTicketDetail) {
          selectedTicketDetail = { ...selectedTicketDetail, ...found };
        }
      }
    } catch {
      // Échec silencieux pour un rafraîchissement d'arrière-plan
    }
  }

  /** Relecture des onglets devenus composants : ils écoutent ce compteur. */
  let refreshToken = $state(0);

  // Fetch details & messages for selected ticket
  const selectedInboxRow = $derived(tickets.find((t) => t.id === selectedTicketId) as InboxTicket | undefined);
  const knownTags = $derived([...new Set(tickets.flatMap((t) => (t as InboxTicket).tags ?? []))].sort());

  /** Reporte une modification de propriétés sur la liste et le détail. */
  function patchSelectedTicket(patch: Record<string, unknown>) {
    tickets = tickets.map((t) => (t.id === selectedTicketId ? { ...t, ...patch } : t));
    if (selectedTicketDetail) selectedTicketDetail = { ...selectedTicketDetail, ...patch };
    void refreshTicketsOnly();
  }

  // Comme refreshTicketMessages, une reponse arrivee apres un changement de
  // ticket ou un chargement plus recent est ignoree.
  let detailLoadSeq = 0;
  async function loadTicketDetail(ticketId: string, autoScroll = true) {
    if (!authStore.selectedGuildId) return;
    const seq = ++detailLoadSeq;
    loadingDetail = true;
    try {
      const res = await dashboardFetch(`/tickets/${ticketId}`);
      if (!res.ok) throw new Error(m.e1_tickets_err_load_detail());
      const data = await res.json();
      if (seq !== detailLoadSeq || selectedTicketId !== ticketId) return;
      selectedTicketDetail = data.ticket;
      conversation = conversationOf(data);
      ticketRenameName = data.ticket?.channelName || '';

      if (autoScroll) {
        setTimeout(scrollToBottom, 50);
      }
    } catch (err) {
      if (seq === detailLoadSeq) toast.error(errorMessage(err) || m.e1_tickets_err_load_detail());
    } finally {
      if (seq === detailLoadSeq) loadingDetail = false;
    }
  }

  // L'evenement temps reel ne porte que l'identifiant du ticket : on relit ses
  // messages par l'API. Seuls les messages sont remplaces, pour ne pas ecraser
  // un renommage en cours de saisie, et une reponse arrivee apres une plus
  // recente est ignoree.
  let messagesRefreshSeq = 0;
  async function refreshTicketMessages(ticketId: string) {
    const seq = ++messagesRefreshSeq;
    try {
      const res = await dashboardFetch(`/tickets/${ticketId}`);
      if (!res.ok) return;
      const data = await res.json();
      if (seq !== messagesRefreshSeq || selectedTicketId !== ticketId) return;
      conversation = conversationOf(data);
      setTimeout(scrollToBottom, 50);
    } catch {
      // Le prochain message ou un rafraichissement manuel rattrapera
    }
  }

  function selectTicket(ticketId: string) {
    // Sans cela, un chargement raté laisse le ticket précédent à l'écran.
    if (ticketId !== selectedTicketId) {
      selectedTicketDetail = null;
      conversation = EMPTY_CONVERSATION;
    }
    selectedTicketId = ticketId;
    void loadTicketDetail(ticketId, true);
  }

  // Scroll chat window to bottom
  function scrollToBottom() {
    if (chatScrollContainer) {
      chatScrollContainer.scrollTop = chatScrollContainer.scrollHeight;
    }
  }

  // Send message from Svelte Panel to Discord
  async function sendMessage() {
    if (!chatInput.trim() || !selectedTicketId || !authStore.selectedGuildId) return;
    const textToSend = chatInput;
    chatInput = '';
    
    // Add locally immediately with a temp ID for high responsiveness
    // Identifiant numérique : la lib en dérive l'avatar par défaut.
    const authorId = authStore.user?.id ?? '0';
    const authorName = authStore.user?.username || 'Staff';
    const tempMsg = {
      id: `temp-${Date.now()}`,
      channel_id: selectedTicketId,
      type: 0,
      author: { id: authorId, username: authorName, global_name: authorName, discriminator: '0', avatar: null },
      content: textToSend,
      timestamp: new Date().toISOString(),
      edited_timestamp: null,
      tts: false,
      mention_everyone: false,
      mentions: [],
      mention_roles: [],
      attachments: [],
      embeds: [],
      pinned: false,
    } as DiscordApiMessage;
    conversation = {
      ...conversation,
      messages: [...conversation.messages, tempMsg],
      authors: {
        ...conversation.authors,
        [authorId]: conversation.authors[authorId]
          ?? { displayName: authorName, avatarUrl: resolveUserAvatarSrc(authStore.user?.id, authStore.user?.avatar) ?? '', bot: false, verified: false },
      },
    };
    setTimeout(scrollToBottom, 30);

    try {
      const res = await dashboardFetch(`/tickets/${selectedTicketId}/message`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ content: textToSend, profileId: replyProfileId || undefined })
      });
      if (!res.ok) throw new Error(m.e1_tickets_err_send_message());
      // Reload actual messages
      await loadTicketDetail(selectedTicketId, false);
    } catch (err) {
      toast.error(errorMessage(err) || m.e1_tickets_err_generic());
    }
  }

  // Claim Ticket
  async function claimTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    try {
      const res = await dashboardFetch(`/tickets/${selectedTicketId}/claim`, {
        method: 'POST'
        });
      if (!res.ok) throw new Error(m.e1_tickets_err_claim());
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  // Close Ticket
  async function closeTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    try {
      const res = await dashboardFetch(`/tickets/${selectedTicketId}/close`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ reason: closeReason })
      });
      if (!res.ok) throw new Error(m.e1_tickets_err_close());
      showCloseModal = false;
      closeReason = '';
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  // Rename Ticket
  async function renameTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId || !ticketRenameName.trim()) return;
    const ticketId = selectedTicketId;
    await renameAction.run(async () => {
      const res = await dashboardFetch(`/tickets/${ticketId}/rename`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ name: ticketRenameName.trim() })
      });
      if (!res.ok) throw new Error(m.e1_tickets_err_rename());
      const data = await res.json().catch(() => null);
      if (data?.channelName) {
        ticketRenameName = data.channelName;
      }
      await loadTicketDetail(ticketId, false);
      await loadTicketsAndConfig();
      return true;
    }, { successMessage: m.e1_tickets_renamed_toast() });
  }

  // Reopen Ticket
  async function reopenTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    try {
      const res = await dashboardFetch(`/tickets/${selectedTicketId}/reopen`, {
        method: 'POST'
        });
      if (!res.ok) throw new Error(m.e1_tickets_err_reopen());
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  // Restore Ticket
  let showRestoreModal = $state(false);
  let restoring = $state(false);

  async function restoreTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    restoring = true;
    try {
      const res = await dashboardFetch(`/tickets/${selectedTicketId}/restore`, {
        method: 'POST'
        });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || m.e1_tickets_err_restore());
      }
      showRestoreModal = false;
      toast.success(m.e1_tickets_restored_toast());
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      restoring = false;
    }
  }

  // ─── Archivage et verrou anti-suppression ──────────────────────────────────

  /**
   * Le verrou peut porter une échéance : un ticket dont la date est passée n'est
   * plus protégé, même si le drapeau est resté à vrai en base. On le recalcule
   * ici plutôt que de se fier au seul booléen, comme le fait le bot.
   */
  const deletionLock = $derived.by(() => {
    const t = selectedTicketDetail;
    if (!t?.deletionLocked) return null;
    const until = t.deletionLockedUntil ? new Date(t.deletionLockedUntil) : null;
    if (until && until.getTime() <= Date.now()) return null;
    return { until, reason: t.deletionLockReason ?? null, byName: t.deletionLockedByName ?? null };
  });

  // Transfert vers une autre catégorie (un autre type de ticket).
  let showTransferModal = $state(false);
  let transferTypeId = $state('');
  let transferReason = $state('');
  let transferBusy = $state(false);
  const transferTargets = $derived(
    (Array.isArray(config.ticketTypes) ? (config.ticketTypes as Array<{ id: string; label: string }>) : []).filter((type) => type.id !== selectedTicketDetail?.ticketTypeId),
  );

  let showLockModal = $state(false);
  let lockDuration = $state<'7d' | '30d' | '90d' | 'permanent'>('30d');
  let lockReason = $state('');
  let lockBusy = $state(false);

  const LOCK_DURATION_MS: Record<string, number | null> = {
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
    '90d': 90 * 24 * 60 * 60 * 1000,
    permanent: null,
  };

  async function postTicketAction(action: string, body?: unknown): Promise<unknown> {
    const res = await dashboardFetch(`/tickets/${selectedTicketId}/${action}`, {
        method: 'POST',
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || m.e1_tickets_action_failed());
    return data;
  }

  // ─── Demandes en attente de validation ──────────────────────────────────────
  // Mêmes gestes que les boutons « Valider » et « Refuser » de la carte posée
  // dans le salon de validation sur Discord.
  let reviewBusy = $state(false);
  let showRejectModal = $state(false);
  let rejectReason = $state('');

  async function approvePendingTicket() {
    if (!selectedTicketId) return;
    reviewBusy = true;
    try {
      await postTicketAction('approve');
      toast.success(m.tr_approved());
      await refreshTicketsOnly();
      await loadTicketDetail(selectedTicketId);
    } catch (err) {
      toast.error(errorMessage(err) || m.e1_tickets_action_failed());
    } finally {
      reviewBusy = false;
    }
  }

  async function rejectPendingTicket() {
    if (!selectedTicketId) return;
    reviewBusy = true;
    try {
      await postTicketAction('reject', { reason: rejectReason.trim() || null });
      toast.success(m.tr_rejected());
      showRejectModal = false;
      rejectReason = '';
      await refreshTicketsOnly();
      await loadTicketDetail(selectedTicketId);
    } catch (err) {
      toast.error(errorMessage(err) || m.e1_tickets_action_failed());
    } finally {
      reviewBusy = false;
    }
  }

  async function archiveTicket(unarchive = false) {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    try {
      await postTicketAction(unarchive ? 'unarchive' : 'archive');
      toast.success(unarchive ? m.e1_tickets_unarchived_toast() : m.e1_tickets_archived_toast());
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err) || m.e1_tickets_err_archive());
    }
  }

  async function transferTicket() {
    if (!selectedTicketId || !transferTypeId) return;
    transferBusy = true;
    try {
      await postTicketAction('transfer', { typeId: transferTypeId, reason: transferReason.trim() || null });
      showTransferModal = false;
      transferReason = '';
      toast.success(m.tkx_transferred_toast());
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err) || m.tkx_err_transfer());
    } finally {
      transferBusy = false;
    }
  }

  async function lockTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    lockBusy = true;
    try {
      await postTicketAction('lock', {
        durationMs: LOCK_DURATION_MS[lockDuration],
        reason: lockReason.trim() || null,
      });
      showLockModal = false;
      lockReason = '';
      toast.success(m.e1_tickets_locked_toast());
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err) || m.e1_tickets_err_lock());
    } finally {
      lockBusy = false;
    }
  }

  async function unlockTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    try {
      await postTicketAction('unlock');
      toast.success(m.e1_tickets_unlocked_toast());
      await loadTicketDetail(selectedTicketId, false);
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err) || m.e1_tickets_err_lock());
    }
  }

  // Delete Ticket
  async function deleteTicket() {
    if (!selectedTicketId || !authStore.selectedGuildId) return;
    try {
      const res = await dashboardFetch(`/tickets/${selectedTicketId}/delete`, {
        method: 'POST'
        });
      if (!res.ok) throw new Error(m.e1_tickets_err_delete());
      showDeleteConfirmModal = false;
      pane = 'list';
      selectedTicketId = null;
      selectedTicketDetail = null;
      conversation = EMPTY_CONVERSATION;
      await loadTicketsAndConfig();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  // Fiche propre à la page : une sanction lancée depuis un ticket propose sa raison par défaut.
  const memberCase = new MemberCaseState();

  function openMemberCase(userId: string, userName: string) {
    void memberCase.show(userId, userName, m.e1_tickets_member_action_default_reason());
  }

  function getStatusLabel(status: string) {
    switch (status) {
      case 'PENDING': return m.e1_tickets_status_pending();
      case 'QUEUED': return m.e1_tickets_status_queued();
      case 'OPEN': return m.e1_tickets_status_open();
      case 'CLAIMED': return m.e1_tickets_status_claimed();
      case 'CLOSED': return m.e1_tickets_status_closed();
      case 'ARCHIVED': return m.e1_tickets_status_archived();
      case 'REJECTED': return m.e1_tickets_status_rejected();
      case 'ORPHANED': return m.e1_tickets_status_orphaned();
      default: return status;
    }
  }

  function getStatusColor(status: string) {
    switch (status) {
      case 'PENDING': return 'bg-sky-500/10 text-on-info-container border-sky-500/20';
      // Même teinte que l'attente de validation : le ticket n'a pas encore de salon.
      case 'QUEUED': return 'bg-sky-500/10 text-on-info-container border-sky-500/20';
      case 'OPEN': return 'bg-success/10 text-on-success-container border-success/20';
      case 'CLAIMED': return 'bg-warning/10 text-on-warning-container border-warning/20';
      case 'CLOSED': return 'bg-error/10 text-on-error-container border-error/20';
      case 'ARCHIVED': return 'bg-slate-500/10 text-on-surface-variant border-slate-500/20';
      case 'REJECTED': return 'bg-error/10 text-on-error-container border-error/20';
      // Orange et non rouge : ce n'est pas une decision du staff, c'est un accident.
      case 'ORPHANED': return 'bg-orange-500/10 text-on-warning-container border-orange-500/20';
      default: return 'bg-outline-variant/10 text-on-surface-variant border-outline-variant/20';
    }
  }

  const INBOX_VIEWS: InboxView[] = ['open', 'unassigned', 'mine', 'waiting_staff', 'breached', 'pending', 'closed', 'all'];

  onMount(async () => {
    // Lien depuis Performance (« Voir la file ») : /tickets?view=unassigned.
    const linkedView = new URLSearchParams(window.location.search).get('view') as InboxView | null;
    if (linkedView && INBOX_VIEWS.includes(linkedView)) inboxView = linkedView;
    await loadTicketsAndConfig();
    // Lien profond depuis une liste de suivi : /tickets?ticket=<id>.
    const linkedTicketId = new URLSearchParams(window.location.search).get('ticket');
    if (linkedTicketId) selectTicket(linkedTicketId);

    unsubscribeRealtime = subscribeRealtime({
      reasons: ['tickets_updated'],
      types: ['new_ticket_message'],
      onUpdate: (event) => {
        if (!event) {
          void refreshTicketsOnly();
          return;
        }

        if (event.type === 'new_ticket_message' && selectedTicketId && event.ticketId === selectedTicketId) {
          void refreshTicketMessages(selectedTicketId);
          return;
        }

        if (event.reason === 'tickets_updated') {
          void refreshTicketsOnly();
        }
      },
    });
  });

  onDestroy(() => {
    unsubscribeRealtime?.();
  });
</script>

<ModulePage 
  title={m.e1_tickets_page_title()}
  icon="message-square"
  featureKey="tickets"
  headless
>
  {#snippet children({ pageMenu, menuLabel }: { pageMenu: MenuItem[]; menuLabel: string })}
  <!-- Pas d'en-tête de page : le menu du module (désactiver…) rejoint la barre des onglets. -->
  <div class="mb-6 flex gap-2" class:items-center={!$isPhone} class:items-start={$isPhone} class:hidden={immersive}>
    {#if $isPhone}
      <div class="min-w-0 flex-1">
        <TicketSections active={activeTab} onchange={(tab) => changeTab(tab)} />
      </div>
    {:else}
      <Tabs
        label={m.e1_tickets_page_title()}
        class="min-w-0 flex-1"
        tabs={pageTabItems('/tickets')}
        active={activeTab}
        onchange={(id) => changeTab(id as typeof activeTab)}
      />
    {/if}
    {#if pageMenu.length > 0}
      <!-- Sur téléphone, les trois points restent à hauteur de la rangée des sections, pas centrés sur les deux. -->
      <div class={$isPhone ? 'flex h-12 items-center' : ''}>
        <Menu items={pageMenu} label={menuLabel} />
      </div>
    {/if}
  </div>

  <div class="tk-tabclip">
  <div class="tk-tabpage" use:swipeable={tabSwipe}>
  {#if activeTab === 'tickets'}
    {#if error}
      <Callout variant="danger" class="mb-4">{error}</Callout>
    {/if}
    <!-- La mise en page suit la largeur de la zone, pas celle de la fenêtre : trois colonnes
         quand il y a la place, deux quand le panneau de droite devient le bouton « Infos »,
         une seule (liste → conversation → infos) sur téléphone. Les colonnes ont une largeur
         fixe : changer de ticket ne déplace rien. -->
    <div class="tk-shell" data-pane={pane} data-immersive={immersive} bind:clientWidth={shellWidth} bind:this={shellEl}>
      <div class="tk-grid">

        <!-- Colonne de gauche : la boîte de réception -->
        <section data-tour="tickets-list" class="tk-pane tk-list" bind:this={listEl}>
          <TicketInboxList
            tickets={displayTickets}
            view={inboxView}
            counts={viewCounts}
            sort={inboxSort}
            {loading}
            loadingMore={loadingMoreTickets}
            hasMore={ticketsHasMore}
            selectedId={selectedTicketId}
            slaConfigured={!!(config.ticketSlaFirstResponseMinutes || config.ticketSlaResolutionHours)}
            onview={(view) => { selectedTicketId = null; selectedTicketDetail = null; conversation = EMPTY_CONVERSATION; changeInbox({ view }); }}
            onsearch={(query) => changeInbox({ query })}
            onsort={(sort) => changeInbox({ sort })}
            onselect={pickTicket}
            onloadmore={() => loadTicketsAndConfig(false)}
          />
        </section>

        <!-- Colonne centrale : la conversation -->
        <section data-tour="tickets-chat" class="tk-pane tk-conv" bind:this={convEl} use:swipeBack={backFromConv}>
          {#if !selectedTicketId}
            <div class="flex-1 flex flex-col items-start justify-center gap-1 px-8 py-16">
              <h3 class="text-lg font-semibold text-on-surface">{m.e1_tickets_no_selection_title()}</h3>
              <p class="text-body-sm text-on-surface-variant">{m.e1_tickets_no_selection_desc()}</p>
            </div>
          {:else}
            <div class="shrink-0 border-b border-outline-variant/40 bg-surface-container/20">
              <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
                <div class="flex items-center gap-2 min-w-0 flex-1 basis-56">
                  <button type="button" onclick={() => (pane = 'list')} class="tk-back -ml-2 p-2 rounded-lg hover:bg-surface-container transition-colors" aria-label={m.tkt2_back_list()}>
                    <Papicon icon="arrow-left" size={18} />
                  </button>
                  <div class="min-w-0">
                    <div class="flex items-center gap-2 flex-wrap">
                      <h3 class="text-base font-semibold text-on-surface break-words">{selectedTicketDetail?.reason || selectedTicketDetail?.ticketTypeLabel || `@${selectedTicketDetail?.username ?? m.e1_tickets_user_fallback()}`}</h3>
                      <span class="px-2 py-0.5 rounded-full text-xs font-semibold border {getStatusColor(selectedTicketDetail?.status)}">
                        {getStatusLabel(selectedTicketDetail?.status)}
                      </span>
                      {#if selectedTicketDetail?.mode && selectedTicketDetail.mode !== 'CHANNEL'}
                        <span class="px-2 py-0.5 rounded-full text-xs font-semibold bg-blue-500/10 text-on-info-container border border-blue-500/20">
                          {selectedTicketDetail.mode === 'DM' ? m.e1_tickets_mode_dm() : m.e1_tickets_mode_thread()}
                        </span>
                      {/if}
                    </div>
                    {#if deletionLock}
                      <p class="mt-0.5 text-2xs text-on-warning-container">
                        {m.e1_tickets_lock_banner()}
                        · {deletionLock.until ? m.e1_tickets_lock_until({ date: new Date(deletionLock.until).toLocaleDateString(dateLocale()) }) : m.e1_tickets_lock_permanent()}
                        {#if deletionLock.byName}· {m.e1_tickets_lock_by({ name: deletionLock.byName })}{/if}
                      </p>
                    {/if}
                  </div>
                </div>

                <!-- Les actions sont à droite, sur la même ligne que le titre. -->
                <div class="flex flex-wrap items-center justify-end gap-2 ml-auto">
                  {#if selectedTicketDetail?.status === 'OPEN'}
                    <Button size="sm" variant="primary" icon="user-check" onclick={claimTicket}>{m.e1_tickets_btn_claim()}</Button>
                  {/if}
                  {#if selectedTicketDetail?.status === 'CLAIMED' && selectedTicketDetail.claimedById !== authStore.user?.id && (config.ticketAllowOverclaim ?? true) && config.ticketOverclaimPermission !== 'NONE'}
                    <Button size="sm" icon="user-check" onclick={claimTicket}>{m.e1_tickets_btn_overclaim()}</Button>
                  {/if}
                  {#if (selectedTicketDetail?.status === 'OPEN' || selectedTicketDetail?.status === 'CLAIMED') && transferTargets.length > 0 && selectedTicketDetail?.mode !== 'DM'}
                    <Button size="sm" icon="refresh" onclick={() => { transferTypeId = transferTargets[0]!.id; showTransferModal = true; }}>{m.tkx_btn_transfer()}</Button>
                  {/if}
                  {#if selectedTicketDetail?.status === 'OPEN' || selectedTicketDetail?.status === 'CLAIMED'}
                    <Button size="sm" icon="x-circle" onclick={() => (showCloseModal = true)}>{m.e1_tickets_btn_close()}</Button>
                  {/if}
                  {#if (selectedTicketDetail?.status === 'CLOSED' || selectedTicketDetail?.status === 'ARCHIVED') && selectedTicketDetail.channelId}
                    <Button size="sm" variant="primary" icon="refresh" onclick={reopenTicket}>{m.e1_tickets_btn_reopen()}</Button>
                    <!-- Archiver conserve tout : le salon passe en lecture seule au lieu d'être détruit. -->
                    {#if selectedTicketDetail.status === 'ARCHIVED'}
                      <Button size="sm" icon="upload" onclick={() => archiveTicket(true)}>{m.e1_tickets_btn_unarchive()}</Button>
                    {:else}
                      <Button size="sm" icon="archive" onclick={() => archiveTicket(false)}>{m.e1_tickets_btn_archive()}</Button>
                    {/if}
                    {#if deletionLock}
                      <Button size="sm" icon="unlock" onclick={unlockTicket}>{m.e1_tickets_btn_unlock()}</Button>
                    {:else}
                      <Button size="sm" icon="lock" onclick={() => (showLockModal = true)}>{m.e1_tickets_btn_lock()}</Button>
                    {/if}
                    <!-- Sous verrou le bouton reste visible mais inerte : le masquer laisserait croire que la suppression n'existe pas. -->
                    <Button size="sm" variant="danger" icon="delete" disabled={!!deletionLock} disabledReason={m.e1_tickets_delete_locked_hint()} onclick={() => (showDeleteConfirmModal = true)}>{m.e1_tickets_btn_delete()}</Button>
                  {:else if (selectedTicketDetail?.status === 'CLOSED' || selectedTicketDetail?.status === 'ARCHIVED') && selectedTicketDetail.source && selectedTicketDetail.source !== 'DISCORD'}
                    <Button size="sm" variant="danger" icon="delete" disabled={!!deletionLock} disabledReason={m.e1_tickets_delete_locked_hint()} onclick={() => (showDeleteConfirmModal = true)}>{m.e1_tickets_btn_delete()}</Button>
                  {/if}
                  {#if selectedTicketDetail?.userId}
                    <Button size="sm" class="tk-infos" icon="sliders" onclick={() => (pane = 'info')}>{m.tkt2_infos()}</Button>
                  {/if}
                </div>
              </div>

              <!-- Demande en attente ou refusée : aucun salon n'existe, l'écran
                   doit dire pourquoi plutôt que rester vide. -->
              {#if selectedTicketDetail?.status === 'PENDING'}
                <div class="mx-4 mb-3 flex items-start gap-2 p-3 rounded-xl bg-sky-500/5 border border-sky-500/20">
                  <Papicon icon="clock" size={14} class="text-sky-400 shrink-0 mt-0.5" />
                  <div class="flex-1 min-w-0">
                    <p class="text-2xs text-on-surface-variant">{m.e1_tickets_pending_notice()}</p>
                    <div class="flex flex-wrap gap-2 mt-2">
                      <Button size="sm" variant="primary" icon="check" loading={reviewBusy} onclick={approvePendingTicket}>{m.tr_approve()}</Button>
                      <Button size="sm" variant="danger" icon="x" disabled={reviewBusy} onclick={() => { rejectReason = ''; showRejectModal = true; }}>{m.tr_reject()}</Button>
                    </div>
                  </div>
                </div>
              {:else if selectedTicketDetail?.status === 'REJECTED'}
                <div class="mx-4 mb-3 flex items-start gap-2 p-3 rounded-xl bg-error/5 border border-error/20">
                  <Papicon icon="x-circle" size={14} class="text-error shrink-0 mt-0.5" />
                  <p class="text-2xs text-on-surface-variant">
                    {m.e1_tickets_rejected_notice({ name: selectedTicketDetail.reviewedByName || '-' })}
                    {#if selectedTicketDetail.rejectionReason}<br />{m.e1_tickets_rejected_reason({ reason: selectedTicketDetail.rejectionReason })}{/if}
                  </p>
                </div>
              {/if}
            </div>

            <!-- Messages : le fondu rejoue à chaque changement de ticket. -->
            <div
              bind:this={chatScrollContainer}
              class="flex flex-1 flex-col overflow-y-auto bg-surface-container-lowest scrollbar-hide"
            >
              {#key selectedTicketId}
                <div class="tk-fade flex min-h-full flex-1 flex-col">
                  {#if loadingDetail && messages.length === 0}
                    <div class="flex items-center justify-center h-full min-h-40">
                      <div class="w-8 h-8 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
                    </div>
                  {:else if messages.length === 0}
                    <div class="flex flex-col items-center justify-center h-full min-h-40 {themeStore.mode === 'light' ? 'text-black/70' : 'text-white/70'}">
                      <Papicon icon="forum" size={28} class="opacity-50 mb-2" />
                      <p class="text-xs">{m.e1_tickets_no_message()}</p>
                    </div>
                  {:else}
                    <DiscordScope class="ticket-chat" entities={conversation.entities}>
                      <MessageList messages={chatMessages} />
                    </DiscordScope>
                  {/if}
                </div>
              {/key}
            </div>

            {#if selectedTicketDetail?.status === 'OPEN' || selectedTicketDetail?.status === 'CLAIMED'}
              <TicketComposer
                bind:value={chatInput}
                bind:profileId={replyProfileId}
                profiles={config.ticketReplyProfiles ?? []}
                variables={macroVariables}
                onsend={sendMessage}
              />
            {:else if selectedTicketDetail?.status === 'CLOSED' || selectedTicketDetail?.status === 'ARCHIVED'}
              <div class="flex items-center justify-between gap-3 px-4 py-3 border-t border-outline-variant/40 text-body-sm text-on-surface-variant">
                <span class="flex items-center gap-2"><Papicon icon="lock" size={14} /> {m.e1_tickets_closed_banner()}</span>
                {#if selectedTicketDetail.channelId}
                  <Button size="sm" onclick={reopenTicket}>{m.e1_tickets_btn_reopen()}</Button>
                {/if}
              </div>
            {/if}
          {/if}
        </section>

        <!-- Colonne de droite : le ticket et son auteur, en deux onglets. -->
        {#if selectedTicketDetail?.userId}
          <aside class="tk-pane tk-side" aria-label={m.tmp_label()} use:swipeBack={backFromInfo}>
            <TicketSidePanel
              ticket={{ ...(selectedInboxRow ?? {}), ...selectedTicketDetail, sla: selectedInboxRow?.sla ?? null }}
              knownTags={knownTags}
              statusLabel={getStatusLabel}
              onchange={patchSelectedTicket}
              onopencase={(id, name) => openMemberCase(id, name)}
              onopenticket={pickTicket}
            >
              {#snippet back()}
                <button type="button" onclick={() => (pane = 'conv')} class="tk-back p-2 -ml-2 rounded-lg hover:bg-surface-container transition-colors" aria-label={m.tkt2_back_conv()}>
                  <Papicon icon="arrow-left" size={18} />
                </button>
              {/snippet}
              {#snippet actions()}
                {#if selectedTicketDetail?.id && (selectedTicketDetail.status === 'OPEN' || selectedTicketDetail.status === 'CLAIMED' || selectedTicketDetail.status === 'CLOSED')}
                  <TicketWellbeingTransfer ticketId={selectedTicketDetail.id}
                    ticketOpen={selectedTicketDetail.status !== 'CLOSED'}
                    ontransferred={() => void loadTicketsAndConfig()} />
                {/if}
                {#if selectedTicketId}
                  <DoingListPin module="tickets" sourceId={selectedTicketId} />
                {/if}
                {#if selectedTicketDetail?.transcriptId && (selectedTicketDetail.status === 'CLOSED' || selectedTicketDetail.status === 'ARCHIVED')}
                  {@const restoreMax = selectedTicketDetail.reopenMax === undefined ? 3 : selectedTicketDetail.reopenMax}
                  {@const restoresLeft = restoreMax === null ? Infinity : restoreMax - (selectedTicketDetail.restoreCount ?? 0)}
                  <Button
                    size="sm"
                    icon="refresh-ccw"
                    disabled={restoresLeft <= 0}
                    disabledReason={restoreMax === null ? '' : m.e1_tickets_restore_limit_tooltip({ max: restoreMax })}
                    onclick={() => (showRestoreModal = true)}
                  >{restoreMax === null ? m.e1_tickets_btn_restore_unlimited() : m.e1_tickets_btn_restore({ left: restoresLeft, max: restoreMax })}</Button>
                {/if}
                {#if selectedTicketDetail?.transcriptId}
                  <Button size="sm" icon="external-link" href={`/transcripts/${selectedTicketDetail.transcriptId}`} target="_blank">{m.e1_tickets_original_transcript()}</Button>
                {/if}
                {#if selectedTicketDetail?.channelId && selectedTicketDetail.mode !== 'DM'}
                  <div class="flex gap-2 items-center pt-1">
                    <FormInput ariaLabel={m.e1_tickets_rename_ph()} type="text" bind:value={ticketRenameName} placeholder={m.e1_tickets_rename_ph()} className="flex-1" />
                    <Button size="sm" icon="edit" loading={renameAction.state.loading} disabled={!ticketRenameName.trim()} disabledReason={m.common_reason_fill_field()} onclick={renameTicket}>{m.e1_tickets_rename_btn()}</Button>
                  </div>
                {/if}
              {/snippet}
            </TicketSidePanel>
          </aside>
        {/if}
      </div>
    </div>
  {:else if activeTab === 'performance'}
    <TicketPerformance />
  {:else if activeTab === 'config'}
    <TicketSettings {refreshToken} bind:sheetOpen={settingsSheetOpen} onsaved={() => loadTicketsAndConfig()} />
  {:else if activeTab === 'transcripts'}
    <TicketTranscripts {refreshToken} />
  {:else if activeTab === 'satisfaction'}
    <TicketSatisfactionTab {refreshToken} onopenmember={memberCase.canOpen ? openMemberCase : undefined} />
  {:else if activeTab === 'macros'}
    <TicketLibrary {refreshToken} ticketTypes={(Array.isArray(config.ticketTypes) ? config.ticketTypes : []).map((type: { id: string; label: string }) => ({ id: type.id, label: type.label }))} />
  {:else if activeTab === 'blacklist'}
    <TicketBlacklist {refreshToken} />
  {/if}
  {#if peekTab}
    <div class="tk-peek" style:left="{(peekSide ?? 1) * 100}%" aria-hidden="true" inert>
      {#if peekTab === 'performance'}
        <TicketPerformance />
      {:else if peekTab === 'config'}
        <TicketSettings {refreshToken} />
      {:else if peekTab === 'transcripts'}
        <TicketTranscripts {refreshToken} />
      {:else if peekTab === 'satisfaction'}
        <TicketSatisfactionTab {refreshToken} />
      {:else if peekTab === 'macros'}
        <TicketLibrary {refreshToken} ticketTypes={(Array.isArray(config.ticketTypes) ? config.ticketTypes : []).map((type: { id: string; label: string }) => ({ id: type.id, label: type.label }))} />
      {:else if peekTab === 'blacklist'}
        <TicketBlacklist {refreshToken} />
      {:else}
        <!-- La boîte de réception ne se rend qu'une fois (références de colonnes) : un titre en attendant. -->
        <p class="py-8 text-center text-body-sm font-semibold text-on-surface-variant">{TICKET_SECTIONS[0].label()}</p>
      {/if}
    </div>
  {/if}
  </div>
  </div>
  {/snippet}
</ModulePage>

<!-- ============================================== -->
<!-- MODALS -->
<!-- ============================================== -->

<!-- Refus d'une demande en attente -->
<Modal bind:open={showRejectModal} title={m.tr_reject_title()} subtitle={m.tr_reject_desc()} size="md" closeOnBackdropClick={!reviewBusy}>
  <label class="block">
    <span class="text-xs font-semibold text-on-surface-variant mb-2 block">{m.tr_reject_reason()}</span>
    <textarea class="input h-28" maxlength="500" bind:value={rejectReason} placeholder={m.tr_reject_reason_ph()}></textarea>
  </label>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (showRejectModal = false)}>{m.common_cancel()}</Button>
    <Button variant="danger" loading={reviewBusy} onclick={rejectPendingTicket}>{m.tr_reject_confirm()}</Button>
  {/snippet}
</Modal>

<!-- Ticket Close Modal -->
{#if showCloseModal}
  <div class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/60">
    <div use:dialogFocus={{ onEscape: () => { showCloseModal = false; } }} role="dialog" aria-modal="true" aria-labelledby="tk-close-title" tabindex="-1" class="bg-surface border border-outline-variant/30 rounded-xl w-full max-w-lg shadow-sm p-10 animate-in zoom-in-95 duration-300">
      <div class="flex items-center gap-4 mb-2 text-error">
        <Papicon icon="x-circle" size={36} />
        <h3 id="tk-close-title" class="text-2xl font-semibold">{m.e1_tickets_close_modal_title()}</h3>
      </div>
      <p class="text-sm text-on-surface-variant mb-6">{m.e1_tickets_close_modal_desc()}</p>
      
      <div>
        <label for="close-reason-input" class="field-label">{m.e1_tickets_close_reason_label()}</label>
        <textarea id="close-reason-input" bind:value={closeReason} class="w-full h-32 bg-surface-container rounded-lg p-4 focus:outline-hidden border-2 border-transparent focus:border-primary/50 text-sm" placeholder={m.e1_tickets_close_reason_ph()}></textarea>
      </div>
      
      <div class="flex gap-4 mt-8 pt-6 border-t border-outline-variant/20">
        <button onclick={() => showCloseModal = false} class="flex-1 py-4 rounded-xl font-bold bg-surface-container hover:bg-surface-container-high transition-colors">{m.common_cancel()}</button>
        <button 
          onclick={closeTicket} 
          class="flex-1 py-4 rounded-xl font-bold bg-rose-700 text-white active:scale-[0.98] transition-transform shadow-sm"
        >
          {m.e1_tickets_close_confirm()}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Ticket Delete Confirm Modal -->
{#if showDeleteConfirmModal}
  <div class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/60">
    <div use:dialogFocus={{ onEscape: () => { showDeleteConfirmModal = false; } }} role="dialog" aria-modal="true" aria-labelledby="tk-delete-title" tabindex="-1" class="bg-surface border border-outline-variant/30 rounded-xl w-full max-w-md shadow-sm p-10 animate-in zoom-in-95 duration-300">
      <div class="flex items-center gap-4 mb-2 text-error">
        <Papicon icon="delete" size={36} />
        <h3 id="tk-delete-title" class="text-2xl font-semibold">{m.e1_tickets_delete_modal_title()}</h3>
      </div>
      <p class="text-sm text-on-surface-variant mb-6">{selectedTicketDetail?.channelId ? m.e1_tickets_delete_modal_desc() : m.tickets_delete_web_desc()}</p>
      
      <div class="flex gap-4 mt-8 pt-6 border-t border-outline-variant/20">
        <button onclick={() => showDeleteConfirmModal = false} class="flex-1 py-4 rounded-xl font-bold bg-surface-container hover:bg-surface-container-high transition-colors">{m.common_cancel()}</button>
        <button 
          onclick={deleteTicket} 
          class="flex-1 py-4 rounded-xl font-bold bg-rose-700 text-white active:scale-[0.98] transition-transform shadow-sm"
        >
          {m.e1_tickets_delete_confirm()}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Transfert vers une autre catégorie -->
{#if showTransferModal}
  <div class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/60">
    <div use:dialogFocus={{ onEscape: () => { showTransferModal = false; } }} role="dialog" aria-modal="true" aria-labelledby="tk-transfer-title" tabindex="-1" class="bg-surface border border-outline-variant/30 rounded-xl w-full max-w-md shadow-sm p-10 animate-in zoom-in-95 duration-300">
      <h3 id="tk-transfer-title" class="text-2xl font-semibold mb-2">{m.tkx_modal_title()}</h3>
      <p class="text-sm text-on-surface-variant mb-6">{m.tkx_modal_intro()}</p>

      <label class="block mb-4">
        <span class="text-xs font-bold text-on-surface-variant ml-1 mb-2 block">{m.tkx_field_category()}</span>
        <FormSelect ariaLabel={m.tkx_field_category()} bind:value={transferTypeId} className="w-full">
          {#each transferTargets as type (type.id)}
            <option value={type.id}>{type.label}</option>
          {/each}
        </FormSelect>
      </label>

      <label class="block">
        <span class="text-xs font-bold text-on-surface-variant ml-1 mb-2 block">{m.tkx_field_reason()}</span>
        <FormTextarea bind:value={transferReason} placeholder={m.tkx_field_reason_ph()} rows={3} className="w-full" />
      </label>

      <div class="flex gap-4 mt-8 pt-6 border-t border-outline-variant/20">
        <button onclick={() => showTransferModal = false} class="flex-1 py-4 rounded-xl font-bold bg-surface-container hover:bg-surface-container-high transition-colors">{m.common_cancel()}</button>
        <button onclick={transferTicket} disabled={transferBusy || !transferTypeId} class="flex-1 py-4 rounded-xl font-bold bg-primary text-on-primary active:scale-[0.98] transition-transform shadow-sm disabled:opacity-50">
          {transferBusy ? '…' : m.tkx_confirm()}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Ticket Deletion Lock Modal -->
{#if showLockModal}
  <div class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/60">
    <div use:dialogFocus={{ onEscape: () => { showLockModal = false; } }} role="dialog" aria-modal="true" aria-labelledby="tk-lock-title" tabindex="-1" class="bg-surface border border-outline-variant/30 rounded-xl w-full max-w-md shadow-sm p-10 animate-in zoom-in-95 duration-300">
      <div class="flex items-center gap-4 mb-2 text-warning">
        <Papicon icon="lock" size={36} />
        <h3 id="tk-lock-title" class="text-2xl font-semibold">{m.e1_tickets_lock_modal_title()}</h3>
      </div>
      <p class="text-sm text-on-surface-variant mb-6">{m.e1_tickets_lock_modal_intro()}</p>

      <label class="block text-xs font-semibold text-on-surface-variant mb-2" for="ticket-lock-duration">
        {m.e1_tickets_lock_duration()}
      </label>
      <div id="ticket-lock-duration" class="grid grid-cols-2 gap-2 mb-6">
        {#each [['7d', m.e1_tickets_lock_duration_7d()], ['30d', m.e1_tickets_lock_duration_30d()], ['90d', m.e1_tickets_lock_duration_90d()], ['permanent', m.e1_tickets_lock_duration_permanent()]] as [value, label]}
          <button aria-pressed={lockDuration === value}
            type="button"
            onclick={() => lockDuration = value as typeof lockDuration}
            class="py-2.5 rounded-lg text-xs font-semibold transition-all border {lockDuration === value ? 'bg-amber-700 text-white border-warning' : 'bg-surface-container border-outline-variant/20 text-on-surface-variant hover:bg-surface-container-high'}"
          >
            {label}
          </button>
        {/each}
      </div>

      <label class="block">
        <span class="text-xs font-bold text-on-surface-variant ml-1 mb-2 block">{m.e1_tickets_lock_reason()}</span>
        <FormTextarea bind:value={lockReason} placeholder={m.e1_tickets_lock_reason_ph()} rows={3} className="w-full" />
      </label>

      <div class="flex gap-4 mt-8 pt-6 border-t border-outline-variant/20">
        <button onclick={() => showLockModal = false} class="flex-1 py-4 rounded-xl font-bold bg-surface-container hover:bg-surface-container-high transition-colors">{m.common_cancel()}</button>
        <button
          onclick={lockTicket}
          disabled={lockBusy}
          class="flex-1 py-4 rounded-xl font-bold bg-amber-700 text-white active:scale-[0.98] transition-transform shadow-sm disabled:opacity-50"
        >
          {lockBusy ? '…' : m.e1_tickets_lock_confirm()}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Ticket Restore Modal -->
{#if showRestoreModal}
  {@const rc = selectedTicketDetail?.restoreCount ?? 0}
  {@const maxRestores = selectedTicketDetail?.reopenMax === undefined ? 3 : selectedTicketDetail.reopenMax}
  <div class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/60">
    <div use:dialogFocus={{ onEscape: () => { if (!restoring) showRestoreModal = false; } }} role="dialog" aria-modal="true" aria-labelledby="tk-restore-title" tabindex="-1" class="bg-surface border border-outline-variant/30 rounded-xl w-full max-w-lg shadow-sm p-10 animate-in zoom-in-95 duration-300">
      <div class="flex items-center gap-4 mb-2 text-purple-800 dark:text-purple-300">
        <Papicon icon="refresh-ccw" size={36} />
        <h3 id="tk-restore-title" class="text-2xl font-semibold">{m.e1_tickets_restore_modal_title()}</h3>
      </div>
      <p class="text-sm text-on-surface-variant mb-4">{m.e1_tickets_restore_modal_intro()}</p>
      <ul class="text-sm text-on-surface-variant mb-6 space-y-2 list-disc ml-5">
        <li>{m.e1_tickets_restore_step1_pre()}<strong>{m.e1_tickets_restore_step1_strong()}</strong>{m.e1_tickets_restore_step1_post()}</li>
        <li>{m.e1_tickets_restore_step2_pre()}<strong>{m.e1_tickets_restore_step2_strong()}</strong>{m.e1_tickets_restore_step2_post()}</li>
        <li>{m.e1_tickets_restore_step3_pre()}<strong>{m.e1_tickets_restore_step3_strong()}</strong></li>
      </ul>

      <div class="flex items-start gap-2 p-3 rounded-lg bg-purple-500/5 border border-purple-500/15 mb-4">
        <Papicon icon="info" size={14} class="text-purple-400 mt-0.5 shrink-0" />
        <div class="text-2xs text-purple-800 dark:text-purple-300 leading-relaxed">
          {#if maxRestores !== null}<p class="font-semibold mb-1">{m.e1_tickets_restore_limits_title({ remaining: maxRestores - rc, max: maxRestores })}</p>{/if}
          <p>{m.e1_tickets_restore_limits_desc()}</p>
        </div>
      </div>

      <div class="flex items-start gap-2 p-3 rounded-lg bg-warning/5 border border-warning/15 mb-6">
        <Papicon icon="alert-triangle" size={14} class="text-warning mt-0.5 shrink-0" />
        <p class="text-2xs text-warning/80 leading-relaxed">{m.e1_tickets_restore_warning()}</p>
      </div>

      <div class="flex gap-4 mt-8 pt-6 border-t border-outline-variant/20">
        <button onclick={() => showRestoreModal = false} disabled={restoring} class="flex-1 py-4 rounded-xl font-bold bg-surface-container hover:bg-surface-container-high transition-colors disabled:opacity-50">{m.common_cancel()}</button>
        <button
          onclick={restoreTicket}
          disabled={restoring}
          class="flex-1 py-4 rounded-xl font-bold bg-purple-700 text-white active:scale-[0.98] transition-transform shadow-sm disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {#if restoring}
            <div class="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin"></div>
            {m.e1_tickets_restoring()}
          {:else}
            {m.e1_tickets_restore_confirm()}
          {/if}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Member Case Modal -->
{#if memberCase.open}
  {#await import('../lib/components/MemberCaseModal.svelte') then module}
    {@const MemberCaseModal = module.default}
    <MemberCaseModal
      open={memberCase.open}
      userId={memberCase.userId}
      userName={memberCase.userName}
      caseData={memberCase.caseData}
      loading={memberCase.loading}
      error={memberCase.error}
      actionReason={memberCase.actionReason}
      onClose={() => memberCase.close()}
      onSelectUser={(userId) => memberCase.showFromGraph(userId)}
    />
  {/await}
{/if}

<style>
  /* La conversation occupe tout le panneau ; les messages ont leur propre marge. */
  :global(.arcscord-discord-ui.ticket-chat) {
    /* Remplit toute la zone : sinon le fond de la lib s'arrête au dernier message. */
    flex: 1 1 auto;
    padding: 1rem 0;
  }
  /* Le dernier message apparaît en montant : l'arrivée d'un nouveau se remarque. */
  :global(.arcscord-discord-ui.ticket-chat > :last-child) {
    animation: tk-rise 260ms ease-out both;
  }
  .scrollbar-hide::-webkit-scrollbar { display: none; }
  .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }

  /* ── Mise en page : suit la largeur de la zone, pas celle de la fenêtre ── */
  .tk-shell {
    container-type: inline-size;
    /* La barre du haut ne doit pas masquer le début de la boîte quand on y revient. */
    scroll-margin-top: calc(3.25rem + env(safe-area-inset-top, 0px));
  }
  .tk-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
    /* Barre du haut 3.5rem + marges de la page + onglets : la grille tient dans l'écran, sans défilement de page. */
    height: calc(100dvh - 14.5rem);
    min-height: 32rem;
  }
  .tk-pane {
    display: none;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border: 1px solid color-mix(in srgb, var(--outline-variant) 60%, transparent);
    border-radius: 0.75rem;
    background: color-mix(in srgb, var(--surface-container-low) 60%, transparent);
  }

  /* Une colonne : liste → conversation → infos, avec un glissement entre les écrans. */
  .tk-shell[data-pane='list'] .tk-list,
  .tk-shell[data-pane='conv'] .tk-conv,
  .tk-shell[data-pane='info'] .tk-side {
    display: flex;
  }
  /*
   * Une colonne, façon pile d'écrans iPhone : la conversation puis les infos sont des
   * feuilles posées sur la liste. Les trois restent rendues : en glissant, on voit
   * l'écran du dessous (décalé d'un quart de largeur, assombri). Le geste est dans
   * actions/swipeBack.ts ; ici, seuls les états de repos.
   */
  @container (max-width: 39.999rem) {
    .tk-grid {
      position: relative;
      overflow: hidden;
    }
    .tk-shell .tk-pane {
      display: flex;
      /* Opaque : les feuilles se recouvrent, la liste ne doit pas transparaître dessous. */
      background: var(--surface-container-low);
    }
    .tk-shell[data-immersive='true'] .tk-grid {
      /* Sans la barre d'onglets : sa hauteur et sa marge reviennent à la conversation. */
      height: calc(100dvh - calc(3.25rem + env(safe-area-inset-top, 0px)) - var(--mobile-tabbar-clearance, 3.8125rem));
      min-height: 0;
    }
    .tk-shell .tk-list {
      transition: transform 300ms cubic-bezier(0.32, 0.72, 0, 1), filter 300ms cubic-bezier(0.32, 0.72, 0, 1);
    }
    .tk-shell .tk-conv,
    .tk-shell .tk-side {
      position: absolute;
      inset: 0;
      z-index: 2;
      visibility: hidden;
      transform: translate3d(100%, 0, 0);
      box-shadow: -14px 0 40px rgb(0 0 0 / 0.45);
      /* La visibilité attend la fin de la glissade : la feuille ne disparaît pas avant d'être sortie. */
      transition: transform 300ms cubic-bezier(0.32, 0.72, 0, 1), filter 300ms cubic-bezier(0.32, 0.72, 0, 1), visibility 0s linear 300ms;
    }
    .tk-shell .tk-side {
      z-index: 3;
    }
    .tk-shell[data-pane='conv'] .tk-conv,
    .tk-shell[data-pane='info'] .tk-side {
      visibility: visible;
      transform: none;
      transition-delay: 0s;
    }
    .tk-shell[data-pane='info'] .tk-conv {
      visibility: visible;
      transform: translate3d(-25%, 0, 0);
      filter: brightness(0.7);
      transition-delay: 0s;
    }
    .tk-shell[data-pane='conv'] .tk-list,
    .tk-shell[data-pane='info'] .tk-list {
      transform: translate3d(-25%, 0, 0);
      filter: brightness(0.7);
    }
  }
  .tk-back {
    display: inline-flex;
  }
  .tk-shell :global(.tk-infos) {
    display: inline-flex;
  }

  /* Deux colonnes : la liste reste là, le panneau de droite devient « Infos ». */
  @container (min-width: 40rem) {
    .tk-grid {
      grid-template-columns: 18.75rem minmax(0, 1fr);
    }
    .tk-shell .tk-list {
      display: flex;
    }
    .tk-shell .tk-conv {
      display: flex;
    }
    .tk-shell[data-pane='info'] .tk-conv {
      display: none;
    }
    .tk-shell .tk-side {
      display: none;
    }
    .tk-shell[data-pane='info'] .tk-side {
      display: flex;
    }
    .tk-shell .tk-back {
      display: none;
    }
    .tk-shell .tk-side .tk-back {
      display: inline-flex;
    }
  }
  /* Trois colonnes. */
  @container (min-width: 66.25rem) {
    .tk-grid {
      grid-template-columns: 18.75rem minmax(0, 1fr) 20rem;
    }
    .tk-shell .tk-conv,
    .tk-shell[data-pane='info'] .tk-conv {
      display: flex;
    }
    .tk-shell .tk-side {
      display: flex;
    }
    .tk-shell :global(.tk-infos),
    .tk-shell .tk-side .tk-back {
      display: none;
    }
  }

  .tk-fade {
    animation: tk-rise 260ms ease-out both;
  }
  @keyframes tk-rise {
    from { opacity: 0; transform: translateY(6px); }
  }
  /* Balayer entre onglets : la voisine arrive collée à côté, sans faire défiler la page de côté. */
  /* Le rognage se fait sur l'enveloppe : sur la page elle-même, il couperait la voisine qui arrive à côté. */
  .tk-tabclip {
    overflow-x: clip;
  }
  .tk-tabpage {
    position: relative;
  }
  .tk-peek {
    position: absolute;
    top: 0;
    width: 100%;
    max-height: 100%;
    overflow: hidden;
  }
  .tk-tabpage :global(.swipe-ghost) {
    position: absolute;
    top: 0;
    width: 100%;
    height: 100%;
  }
  .tk-tabpage :global(.swipe-ghost)::before {
    content: attr(data-label);
    font-weight: 600;
    color: var(--color-on-surface-variant);
  }
  @media (prefers-reduced-motion: reduce) {
    .tk-fade,
    :global(.arcscord-discord-ui.ticket-chat > :last-child) {
      animation: none !important;
    }
    .tk-pane {
      animation: none !important;
      transition: none !important;
    }
  }
</style>
