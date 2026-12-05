<script lang="ts">
  import { untrack } from 'svelte';
  import MemberTag from './MemberTag.svelte';
  import BoosterBadge from './BoosterBadge.svelte';
  import HintTip from './economy/HintTip.svelte';
  import { Button, Callout, SectionCard, EmptyState, Field, FilterPills } from './ui';
  import FicheShell from './fiche/FicheShell.svelte';
  import FicheNav from './fiche/FicheNav.svelte';
  import FicheCard, { type FicheFact, type FichePicture } from './fiche/FicheCard.svelte';
  import FicheChart from './fiche/FicheChart.svelte';
  import { flatTabs, groupTabs } from '../fiche/groups';
  import { Markdown, Message } from '@arcscord/discord-ui-svelte';
  import DiscordScope from './discord/DiscordScope.svelte';
  import { mergeEntities, toPreviewMarkdown } from './discord/previewEntities.svelte';
  import { buildGuildEntities, buildUserEntities, toLoggedMessageView } from '../loggedMessageView';
  import { memberIdentities } from '../stores/memberIdentities.svelte';
  import { memberAvatarSrc } from '../discordMedia';
  import MemberContentPanel from './analytics/MemberContentPanel.svelte';
  import TimeSeriesChart from './analytics/TimeSeriesChart.svelte';
  import { fmtMinutes, fmtNumber, shortDate, SERIES } from './analytics/analyticsFormat';
  import { relativeDelta } from './analytics/analyticsFilters.svelte';
  import type { MemberCaseResponse } from '@kotbo/contracts';
  import { dashboardStore } from '../stores/dashboard.svelte';
  import { canModerateFeature, canViewFeature } from '../permissions.svelte';
  import { authStore } from '../stores/auth.svelte';
  import { toast } from '../stores/toast.svelte';
  import { confirmDialog } from '../stores/confirmDialog.svelte';
  import Papicon from './Papicon.svelte';
  import { inviteDetailsModal } from '../stores/inviteDetailsModal.svelte';
  import { channelDetailsModal } from '../stores/channelDetailsModal.svelte';
  import { serverDetailsModal } from '../stores/serverDetailsModal.svelte';
  import MemberWellbeingPanel from './MemberWellbeingPanel.svelte';
  import { MEMBER_CASE_LAYOUT_SETTINGS_PATH, MEMBER_CASE_LAYOUT_TABS, arrangeTabs } from '../memberCaseLayout';
  import StaffCaseTab from './staff/StaffCaseTab.svelte';
  import { staff } from './staff/staffStore.svelte';
  import { dashboardFetch, fetchMemberCase, fetchMemberDetailedAnalytics, updateSanctionReport, linkMemberAccount, unlinkMemberAccount, updateMemberNote, runMemberCaseAction, searchMessages, formatMessageSearchTotal, fetchMessageLogChannels } from '../api';
  import type { MessageLogEntry } from '../api/messageLogs';
  import { toDateTimeLocal, typeLabel as formatTypeLabel } from '../sanctions/formatters';
  import { buildReportRuleOptions, getRuleIdsFromBrokenRules, getRulesFromBrokenRules, buildBrokenRulesPayload } from '../sanctions/reportRules';
  import SelectedRuleChips from './sanctions/SelectedRuleChips.svelte';
  import EvidenceInputList from './sanctions/EvidenceInputList.svelte';
  import ReportRuleSelector from './sanctions/ReportRuleSelector.svelte';
  import { normalizeEvidenceLinks, sanitizeEvidenceLinks } from '../sanctions/evidenceLinks';
  import InteractionTree from './charts/InteractionTree.svelte';
  import Modal from './Modal.svelte';
  import { m, dateLocale, getLocale } from '../i18n';

  // « en-US » → « anglais (États-Unis) » dans la langue du dashboard.
  function languageName(locale: string | null | undefined): string {
    if (!locale) return m.mcm_unknown_f();
    try {
      return new Intl.DisplayNames([getLocale()], { type: 'language' }).of(locale) ?? locale;
    } catch {
      return locale;
    }
  }
  import LogDetails from './logs/LogDetails.svelte';
  import MemberReputationCard from './members/MemberReputationCard.svelte';

  import { errorMessage } from '@kotbo/shared';
  type MemberCaseTab = 'extra' | 'resume' | 'identite' | 'activite' | 'messages' | 'logs' | 'sanctions' | 'invites' | 'connexions' | 'analytics' | 'contenu' | 'candidatures' | 'linked_accounts' | 'notes' | 'wellbeing';

  type MemberAnalyticsResponse = {
    totalMessages: number;
    totalVoiceMinutes: number;
    activeDays: number;
    period: number;
    dailyTrend: Array<{ dateKey: string; messages: number; voiceMinutes: number }>;
  };

  let {
    open = $bindable(false),
    userName = '',
    userId = null as string | null,
    caseData = null as MemberCaseResponse | null,
    loading = false,
    error = '',
    actionReason = $bindable(''),
    actionDuration = $bindable('30m'),
    actionBusy = false,
    actionFeedback = '',
    actionIsError = false,
    onClose = () => {},
    onSelectUser = (_userId: string) => {},
    initialTab = 'resume' as MemberCaseTab,
    showProfileLink = true,
    extraTab = null,
    caseGuildId = null,
  } = $props<{
    open?: boolean;
    userName?: string;
    userId?: string | null;
    caseData?: MemberCaseResponse | null;
    loading?: boolean;
    error?: string;
    actionReason?: string;
    actionDuration?: string;
    actionBusy?: boolean;
    actionFeedback?: string;
    actionIsError?: boolean;
    onClose?: (e: MouseEvent) => void;
    onSelectUser?: (userId: string) => void;
    /** Serveur du dossier quand ce n'est pas le serveur sélectionné (serveur du staff). */
    caseGuildId?: string | null;
    /** Onglet affiché à l'ouverture : la fiche complète ouvre directement les actions. */
    initialTab?: MemberCaseTab;
    /** Lien vers la fiche complète, masqué quand le dossier s'ouvre depuis elle. */
    showProfileLink?: boolean;
    /**
     * Onglet propre a la page qui ouvre le dossier, place en tete : la gestion
     * du staff y montre grade, discipline et parcours. `initialTab: 'extra'`
     * l'ouvre directement.
     */
    extraTab?: { label: string; icon: string; content: import('svelte').Snippet } | null;
  }>();

  let activeTab = $state<MemberCaseTab>('resume');
  // Disposition des onglets propre au rôle du lecteur (réglée par les admins).
  let layout = $state<{ tabOrder: string[]; hiddenTabs: string[] } | null>(null);
  async function loadLayout() {
    layout = null;
    if (!open || caseGuildId) return;
    try {
      const res = await dashboardFetch('/member-case-layout');
      if (res.ok) layout = (await res.json()).mine ?? null;
    } catch { /* disposition par défaut */ }
  }
  $effect(() => { void open; untrack(loadLayout); });

  const staffGuildId = $derived(caseGuildId || authStore.selectedGuildId);
  const hasStaffAccess = $derived(staff.isAdmin || !!staff.directoryAccess.canView || !!staff.rolesAccess.canView);
  const isStaffMember = $derived(
    hasStaffAccess && !!userId && (!!staff.memberByUserId(userId) || !!caseData?.profile?.staffGrade)
  );
  $effect(() => {
    if (!open || !userId || !staffGuildId || !hasStaffAccess) return;
    void staff.ensureLoaded(staffGuildId);
  });

  // Onglet Suivi confidentiel : seulement pour la cellule, et sur le serveur sélectionné.
  let wellbeingAccess = $state(false);
  // Sous accès d'urgence, l'onglet se lit sans permettre d'écrire.
  let wellbeingCanWrite = $state(false);
  $effect(() => {
    const id = userId;
    wellbeingAccess = false;
    wellbeingCanWrite = false;
    if (!open || !id || caseGuildId) return;
    dashboardFetch('/wellbeing/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((st) => {
        if (userId !== id) return;
        wellbeingAccess = !!st?.hasCaseAccess;
        wellbeingCanWrite = !!st?.canWriteCases;
      })
      .catch(() => {});
  });
  let analyticsData = $state<MemberAnalyticsResponse | null>(null);
  /** Les 30 jours d'avant, jour par jour : la courbe les montre en pointilles, comme Analytics. */
  let previousTrend = $state<Array<{ dateKey: string; messages: number; voiceMinutes: number }>>([]);
  let analyticsLoading = $state(false);
  let trendMetric = $state('messages');

  // --- NOUVEAUX ÉTATS POUR L'ONGLET MESSAGES ---
  let messageQuery = $state('');
  let messageChannelId = $state('');
  let messageIncludeDeleted = $state(true);
  const messageLimit = $state(20);
  let messageOffset = $state(0);
  let messageFrom = $state('');
  let messageTo = $state('');

  let messagesList = $state<MessageLogEntry[]>([]);
  let messagesTotalCount = $state(0);
  let messagesTotalCapped = $state(false);
  let messagesHasMore = $state(false);
  let messagesLoading = $state(false);
  let messagesChannels = $state<Awaited<ReturnType<typeof fetchMessageLogChannels>>>([]);

  // --- FILTRES DE L'HISTORIQUE D'IDENTITÉ ---
  let historyFilter = $state<string>('all');
  const historyList = $derived(caseData?.history ?? []);
  const filteredHistory = $derived.by(() => {
    if (historyFilter === 'all') return historyList;
    return historyList.filter((item) => item.field === historyFilter);
  });
  const historyCounts = $derived.by(() => {
    const counts: Record<string, number> = {
      all: historyList.length,
      username: 0,
      displayName: 0,
      avatar: 0,
      bio: 0,
      tag: 0,
      pronouns: 0,
    };
    for (const item of historyList) {
      if (item.field in counts) {
        counts[item.field] = (counts[item.field] ?? 0) + 1;
      }
    }
    return counts;
  });

  function historyFieldIcon(field: string): string {
    switch (field) {
      case 'username': return 'user';
      case 'displayName': return 'badge-check';
      case 'avatar': return 'image';
      case 'bio': return 'align-left';
      case 'tag': return 'tag';
      case 'pronouns': return 'heart';
      default: return 'edit';
    }
  }

  function historyFieldLabel(field: string): string {
    switch (field) {
      case 'username': return m.mcm_history_username();
      case 'displayName': return m.mcm_history_displayName();
      case 'avatar': return m.mcm_history_avatar();
      case 'bio': return m.mcm_history_bio();
      case 'tag': return m.mcm_history_tag();
      case 'pronouns': return m.mcm_history_pronouns();
      default: return field;
    }
  }

  // --- FILTRES DE L'ONGLET LOGS ---
  // Les logs arrivent deja entiers dans caseData (le serveur en plafonne le
  // nombre), le filtrage est donc local et instantane : pas d'aller-retour.
  let logQuery = $state('');
  let logModule = $state('');
  let logSource = $state('');
  let logFrom = $state('');
  let logTo = $state('');
  let logOrder = $state<'desc' | 'asc'>('desc');

  const logModules = $derived(
    [...new Set((caseData?.logs ?? []).map((log) => log.module).filter(Boolean))].sort(
      (a, b) => String(a).localeCompare(String(b), 'fr'),
    ),
  );
  const logSources = $derived(
    [...new Set((caseData?.logs ?? []).map((log) => log.source).filter(Boolean))].sort(
      (a, b) => String(a).localeCompare(String(b), 'fr'),
    ),
  );

  const filteredLogs = $derived.by(() => {
    const query = logQuery.trim().toLowerCase();
    // Bornes inclusives : `to` couvre la journee entiere.
    const from = logFrom ? new Date(`${logFrom}T00:00:00`).getTime() : null;
    const to = logTo ? new Date(`${logTo}T23:59:59.999`).getTime() : null;

    const matching = (caseData?.logs ?? []).filter((log) => {
      if (logModule && log.module !== logModule) return false;
      if (logSource && log.source !== logSource) return false;
      if (from !== null || to !== null) {
        const at = new Date(log.dateIso).getTime();
        if (Number.isNaN(at)) return false;
        if (from !== null && at < from) return false;
        if (to !== null && at > to) return false;
      }
      if (!query) return true;
      return [log.action, log.module, log.source, log.details]
        .some((field) => String(field ?? '').toLowerCase().includes(query));
    });

    return matching.toSorted(
      (a, b) => {
        const delta = new Date(a.dateIso).getTime() - new Date(b.dateIso).getTime();
        return logOrder === 'asc' ? delta : -delta;
      },
    );
  });

  // --- CALCUL DES STATISTIQUES RICHES DÉRIVÉES ---
  const moderationRiskScore = $derived.by(() => {
    let score = 0;
    if (!caseData) return 0;
    if (caseData.isSuspectedDC || caseData.profile?.isSuspectedDC) score += 30;
    const activeSanctions = caseData.sanctions?.filter(s => s.status === 'ACTIVE') || [];
    const pastSanctions = caseData.sanctions?.filter(s => s.status !== 'ACTIVE') || [];
    score += activeSanctions.length * 25;
    score += pastSanctions.length * 10;
    if (caseData.linkedAccounts && caseData.linkedAccounts.length > 0) {
      score += caseData.linkedAccounts.length * 15;
    }
    return Math.min(100, score);
  });

  const memberSeniority = $derived.by(() => {
    if (!caseData?.profile?.guildJoinedAt) return m.mcm_seniority_newcomer();
    const joined = new Date(caseData.profile.guildJoinedAt).getTime();
    const ageDays = (Date.now() - joined) / (1000 * 60 * 60 * 24);
    if (ageDays > 365) return m.mcm_seniority_veteran();
    if (ageDays > 180) return m.mcm_seniority_old();
    if (ageDays > 30) return m.mcm_seniority_regular();
    if (ageDays > 7) return m.mcm_seniority_recent();
    return m.mcm_seniority_newcomer();
  });

  /** Tuiles d'Analytics : messages et vocal sur 30 jours, avec l'ecart a la periode d'avant. */
  const memberMetrics = $derived.by(() => {
    if (!analyticsData) return [];
    const cur = analyticsData.dailyTrend;
    const prev = previousTrend;
    const sum = (rows: typeof cur, key: 'messages' | 'voiceMinutes') => rows.reduce((total, d) => total + d[key], 0);
    return [
      {
        id: 'messages',
        label: m.mcm_messages(),
        color: SERIES[0]!,
        format: fmtNumber,
        value: fmtNumber(sum(cur, 'messages')),
        delta: relativeDelta(sum(cur, 'messages'), sum(prev, 'messages')),
        spark: cur.map((d) => d.messages),
        daily: cur.map((d) => d.messages),
        prevDaily: prev.map((d) => d.messages),
      },
      {
        id: 'voice',
        label: m.mcm_voice(),
        color: SERIES[2]!,
        format: fmtMinutes,
        value: fmtMinutes(sum(cur, 'voiceMinutes')),
        delta: relativeDelta(sum(cur, 'voiceMinutes'), sum(prev, 'voiceMinutes')),
        spark: cur.map((d) => d.voiceMinutes),
        daily: cur.map((d) => d.voiceMinutes),
        prevDaily: prev.map((d) => d.voiceMinutes),
      },
    ];
  });
  const selectedMetric = $derived(memberMetrics.find((metric) => metric.id === trendMetric) ?? memberMetrics[0]);
  const trendLabels = $derived(analyticsData?.dailyTrend.map((d) => shortDate(d.dateKey)) ?? []);
  const hasTrend = $derived(!!analyticsData && analyticsData.dailyTrend.some((d) => d.messages > 0 || d.voiceMinutes > 0));

  const topChannels = $derived.by(() => {
    if (!caseData?.messagesByChannel) return [];
    return [...caseData.messagesByChannel]
      .sort((a, b) => b.count - a.count)
      .slice(0, 3);
  });

  // --- FONCTIONS DE CHARGEMENT ET D'ACTION ---
  // Un filtre change ou un autre membre s'ouvre pendant un chargement : seule la dernière
  // requête de chaque sorte s'affiche, une réponse arrivée après elle est ignorée.
  let messagesRequestId = 0;
  /** Texte de la dernière recherche de messages lancée, pour n'attendre que la frappe. */
  let lastMessageQuery = '';
  let messageChannelsRequestId = 0;
  let analyticsRequestId = 0;

  async function loadMemberMessages() {
    if (!userId) return;
    const currentId = ++messagesRequestId;
    messagesLoading = true;
    try {
      const data = await searchMessages({
        authorId: userId,
        q: messageQuery.trim() || undefined,
        channelId: messageChannelId || undefined,
        includeDeleted: messageIncludeDeleted,
        from: messageFrom || undefined,
        to: messageTo || undefined,
        limit: messageLimit,
        offset: messageOffset,
        order: 'desc'
      });
      if (currentId !== messagesRequestId) return;
      messagesList = data.messages || [];
      messagesTotalCount = data.total || 0;
      messagesTotalCapped = data.totalCapped;
      messagesHasMore = data.hasMore;
    } catch (e) {
      if (currentId === messagesRequestId) console.error('Failed to load member messages:', e);
    } finally {
      if (currentId === messagesRequestId) messagesLoading = false;
    }
  }

  async function loadMemberMessageChannels() {
    if (!userId) return;
    const currentId = ++messageChannelsRequestId;
    try {
      const channels = await fetchMessageLogChannels(undefined, userId);
      if (currentId !== messageChannelsRequestId) return;
      messagesChannels = channels;
    } catch (e) {
      if (currentId === messageChannelsRequestId) console.error('Failed to load member message channels:', e);
    }
  }

  function parseDurationToMs(durationStr: string): number {
    const match = durationStr.match(/^(\d+)([smhd])$/i);
    if (!match) return 30 * 60 * 1000;
    const value = parseInt(match[1], 10);
    const unit = match[2].toLowerCase();
    switch (unit) {
      case 's': return value * 1000;
      case 'm': return value * 60 * 1000;
      case 'h': return value * 60 * 60 * 1000;
      case 'd': return value * 24 * 60 * 60 * 1000;
      default: return value * 60 * 1000;
    }
  }

  /**
   * Droit de consulter un dossier membre.
   *
   * Douze pages ouvrent ce dossier - giveaways, journaux, sanctions, reunions,
   * tickets... - et chacune verifiait le droit pour son propre compte, ou pas
   * du tout. Le test vit ici : la fenetre ne s'ouvre pas, quel que soit le
   * chemin emprunte, et l'API refuse de toute facon la fiche.
   */
  const canViewMembers = $derived(canViewFeature('members'));

  /**
   * Le dossier montrait ses boutons de sanction, sa note et son formulaire de
   * liaison a quiconque pouvait l'ouvrir : un role a qui le centre de gestion
   * n'accorde que la lecture de « Membres » les voyait tous, et n'apprenait le
   * refus qu'en cliquant.
   */
  const canModerateMembers = $derived(canModerateFeature('members'));

  /** L'edition d'un rapport appartient a « Sanctions », pas a « Membres ». */
  const canModerateSanctions = $derived(canModerateFeature('sanctions'));

  /**
   * Relit le dossier après une action. Le membre affiché a pu changer entre-temps (un clic
   * dans le graphe) : son dossier ne reçoit pas celui du membre visé par l'action.
   */
  async function reloadCase(id: string) {
    const updatedCase = await fetchMemberCase(id);
    if (updatedCase && userId === id) caseData = updatedCase;
  }

  async function executeModerationAction(action: 'WARN' | 'KICK' | 'TIMEOUT' | 'BAN') {
    if (!userId || !canModerateMembers) return;
    // La confirmation est une attente : l'action vise le membre qu'elle nomme, même si un
    // autre s'ouvre pendant qu'elle est affichée.
    const memberId = userId;
    
    const reasonText = actionReason.trim() || m.mcm_default_reason();
    actionBusy = true;
    actionFeedback = '';
    actionIsError = false;
    
    try {
      const payload: { reason: string; durationMs?: number | null } = {
        reason: reasonText
      };
      
      if (action === 'TIMEOUT') {
        payload.durationMs = parseDurationToMs(actionDuration);
      }
      
      const res = await runMemberCaseAction(memberId, action, payload);
      if (res?.ok) {
        // Sanction appliquée sur Discord mais absente du casier : surtout pas un échec,
        // le modérateur la relancerait.
        if (res.recordFailed) toast.warning(m.mcm_action_record_failed({ action }), 10000);
        else toast.success(m.mcm_action_done({ action }));
        actionReason = '';
        pendingAction = null;
        await reloadCase(memberId);
      } else {
        throw new Error(res?.error || m.mcm_action_error());
      }
    } catch (err) {
      actionIsError = true;
      actionFeedback = errorMessage(err) || m.mcm_action_error_generic();
      toast.error(actionFeedback);
    } finally {
      actionBusy = false;
    }
  }
  let viewingReportSanctionId = $state<string | null>(null);
  let isEditingReport = $state(false);
  let updateReportBusy = $state(false);
  let editReportData = $state({
    incidentAt: '',
    sanctionDurationLabel: '',
    selectedRuleIds: [] as string[],
    detailedReason: '',
    evidenceLinks: [] as string[],
    additionalNotes: ''
  });

  let requestVerificationBusy = $state(false);

  // Historique des vérifications : un modérateur doit voir d'un coup d'oeil
  // qu'un collègue en a déjà demandé une, et depuis quand (issue #216).
  const verifications = $derived(caseData?.verifications ?? null);
  const verificationEntries = $derived(verifications?.entries ?? []);
  const verificationCount = $derived(verifications?.total ?? 0);
  const verificationPending = $derived(verifications?.hasPending ?? false);
  const verificationCooldownUntil = $derived(
    verifications?.cooldownUntil ? new Date(verifications.cooldownUntil) : null
  );
  // Recalculé à chaque rendu du modal : suffisant ici, le staff rouvre la fiche
  // plutôt que de fixer le bouton en attendant la fin du délai.
  const verificationBlocked = $derived(
    verificationPending
    || (verificationCooldownUntil !== null && verificationCooldownUntil.getTime() > Date.now())
  );

  function formatVerificationDate(value: string | null | undefined): string {
    if (!value) return m.mcm_verif_never();
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return m.mcm_verif_never();
    return date.toLocaleString(dateLocale(), {
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }

  const VERIFICATION_STATUS_STYLES: Record<string, string> = {
    VERIFIED: 'badge-success',
    PENDING: 'badge-warning',
    FLAGGED: 'badge-danger',
    EXPIRED: 'badge-neutral',
  };

  function verificationStatusLabel(status: string): string {
    switch (status) {
      case 'VERIFIED': return m.mcm_verif_status_verified();
      case 'PENDING': return m.mcm_verif_status_pending();
      case 'FLAGGED': return m.mcm_verif_status_flagged();
      default: return m.mcm_verif_status_expired();
    }
  }

  async function handleRequestVerification() {
    if (!userId || !canModerateMembers) return;
    const memberId = userId;
    if (verificationBlocked) {
      toast.error(verificationPending ? m.mcm_verif_already_pending() : m.mcm_verif_cooldown());
      return;
    }
    if (!(await confirmDialog.ask({ title: m.mcm_verif_title(), description: m.mcm_verif_desc(), confirmLabel: m.mcm_verif_confirm(), variant: 'warning' }))) return;
    requestVerificationBusy = true;
    try {
      await runMemberCaseAction(memberId, 'REQUEST_VERIFICATION', {
        reason: m.mcm_verif_reason()
      });
      toast.success(m.mcm_verif_sent());
      await reloadCase(memberId);
    } catch (err) {
      toast.error(errorMessage(err) || m.mcm_error_request());
    } finally {
      requestVerificationBusy = false;
    }
  }

  let targetAccountId = $state('');
  let linkReason = $state('');
  let linkBusy = $state(false);
  let linkFeedback = $state('');
  let linkIsError = $state(false);

  async function handleLinkAccount() {
    if (!userId || !canModerateMembers) return;
    const memberId = userId;
    if (!targetAccountId.trim()) {
      linkIsError = true;
      linkFeedback = m.mcm_error_id_required();
      return;
    }

    linkBusy = true;
    linkFeedback = '';
    linkIsError = false;

    try {
      const success = await linkMemberAccount(memberId, targetAccountId, linkReason);
      if (success) {
        linkIsError = false;
        linkFeedback = m.mcm_link_success();
        targetAccountId = '';
        linkReason = '';
        await reloadCase(memberId);
      } else {
        linkIsError = true;
        linkFeedback = m.mcm_link_error();
      }
    } catch (e) {
      linkIsError = true;
      linkFeedback = errorMessage(e) || m.mcm_error_unexpected_long();
    } finally {
      linkBusy = false;
    }
  }

  /**
   * Suggestions « ce compte est déjà lié à X sur d'autres serveurs ».
   * Les liens déjà reproduits ici restent affichés (en confirmation), mais ne
   * proposent plus de bouton d'action.
   */
  const crossServerLinks = $derived(caseData?.crossServerLinks ?? null);
  const crossServerLinkSuggestions = $derived(crossServerLinks?.suggestions ?? []);
  const pendingCrossServerLinks = $derived(crossServerLinkSuggestions.filter((s) => !s.alreadyLinkedHere));

  let applyingSuggestionId = $state<string | null>(null);

  /** Reproduit ici un lien déjà posé ailleurs, en traçant sa provenance dans la raison. */
  async function handleApplySuggestedLink(suggestion: { userId: string; serverCount: number; guilds: { guildName: string }[] }) {
    if (!userId || applyingSuggestionId || !canModerateMembers) return;
    const memberId = userId;
    applyingSuggestionId = suggestion.userId;

    const servers = suggestion.guilds.map((g) => g.guildName).join(', ');
    try {
      const success = await linkMemberAccount(
        memberId,
        suggestion.userId,
        m.mcm_xlink_apply_reason({ count: suggestion.serverCount, servers }),
      );
      if (success) {
        toast.success(m.mcm_link_success());
        await reloadCase(memberId);
      } else {
        toast.error(m.mcm_link_error());
      }
    } catch (e) {
      toast.error(errorMessage(e) || m.mcm_error_unexpected_long());
    } finally {
      applyingSuggestionId = null;
    }
  }

  let unlinkingAccountId = $state<string | null>(null);

  async function handleUnlinkAccount(targetId: string) {
    if (!userId) return;
    const memberId = userId;
    if (!(await confirmDialog.ask({ title: m.mcm_unlink_title(), confirmLabel: m.mcm_unlink_confirm(), variant: 'warning' }))) return;
    unlinkingAccountId = targetId;

    try {
      const success = await unlinkMemberAccount(memberId, targetId);
      if (success) {
        await reloadCase(memberId);
      } else {
        toast.error(m.mcm_error_unlink());
      }
    } catch (e) {
      toast.error(errorMessage(e) || m.mcm_error_unexpected());
    } finally {
      unlinkingAccountId = null;
    }
  }

  let moderatorNote = $state('');
  let noteBusy = $state(false);
  let noteFeedback = $state('');

  $effect(() => {
    if (caseData?.profile?.moderatorNote !== undefined) {
      moderatorNote = caseData?.profile?.moderatorNote ?? '';
    }
  });

  async function handleSaveNote() {
    if (!userId || !canModerateMembers) return;
    const memberId = userId;
    noteBusy = true;
    noteFeedback = '';
    try {
      const result = await updateMemberNote(memberId, moderatorNote);
      if (result?.ok) {
        noteFeedback = m.mcm_note_saved();
        // La note n'est reportée que sur le dossier du membre à qui elle a été écrite.
        if (userId === memberId && caseData?.profile) {
          caseData.profile.moderatorNote = moderatorNote;
        }
      } else {
        noteFeedback = m.mcm_error_save();
      }
    } catch (e) {
      noteFeedback = m.mcm_error_save();
    } finally {
      noteBusy = false;
    }
  }

  function startEditingReport(report: NonNullable<typeof selectedReport>) {
    if (!canModerateSanctions) return;
    editReportData = {
      incidentAt: toDateTimeLocal(report.incidentAt),
      sanctionDurationLabel: report.sanctionDurationLabel || '',
      selectedRuleIds: getRuleIdsFromBrokenRules(report.brokenRules),
      detailedReason: report.detailedReason,
      evidenceLinks: normalizeEvidenceLinks(report.evidenceLinks, true),
      additionalNotes: report.additionalNotes || ''
    };
    isEditingReport = true;
  }

  async function handleUpdateReport() {
    if (!viewingReportSanctionId || !selectedReport || !canModerateSanctions) return;
    updateReportBusy = true;

    try {
      const success = await updateSanctionReport(selectedReport.id, {
        incidentAt: new Date(editReportData.incidentAt).toISOString(),
        sanctionDurationLabel: editReportData.sanctionDurationLabel.trim(),
        brokenRules: buildBrokenRulesPayload(editReportData.selectedRuleIds, reportRuleOptions),
        detailedReason: editReportData.detailedReason,
        evidenceLinks: sanitizeEvidenceLinks(editReportData.evidenceLinks),
        additionalNotes: editReportData.additionalNotes.trim() || null
      });

      if (success) {
        // We rely on broadcastDashboardStateChange to refresh the data
        // But for immediate feedback, we can close the edit mode
        isEditingReport = false;
        // Optionally, update the local caseData if we want to be fast
        if (caseData?.sanctionReports) {
          const idx = caseData.sanctionReports.findIndex(r => r.id === selectedReport.id);
          if (idx !== -1) {
            caseData.sanctionReports[idx] = {
              ...caseData.sanctionReports[idx],
              incidentAt: new Date(editReportData.incidentAt).toISOString(),
              sanctionDurationLabel: editReportData.sanctionDurationLabel.trim(),
              brokenRules: buildBrokenRulesPayload(editReportData.selectedRuleIds, reportRuleOptions),
              detailedReason: editReportData.detailedReason,
              evidenceLinks: sanitizeEvidenceLinks(editReportData.evidenceLinks),
              additionalNotes: editReportData.additionalNotes.trim() || null
            };
          }
        }
      }
    } catch {
      // Un échec de l'API a déjà son message : on n'arrive ici que sur une erreur locale,
      // une date d'incident vidée par exemple, qui ne doit pas passer sous silence.
      toast.error(m.mcm_error_save());
    } finally {
      updateReportBusy = false;
    }
  }


  const sanctions = $derived(
    caseData?.sanctions
      ? [...caseData.sanctions].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      : []
  );

  const crossServer = $derived(caseData?.crossServerSanctions ?? null);
  const crossServerBreakdown = $derived(
    crossServer
      ? Object.entries(crossServer.breakdown).filter(([, count]) => (count as number) > 0)
      : []
  );

  // Icône Papicon + classes de couleur (statiques pour Tailwind) par type de sanction.
  function getSanctionTypeStyle(type: string): { icon: string; tile: string; dot: string } {
    switch (type.toUpperCase()) {
      case 'WARN': return { icon: 'alert-triangle', tile: 'bg-warning/10 text-on-warning-container', dot: 'bg-warning' };
      case 'TIMEOUT': return { icon: 'clock', tile: 'bg-primary/10 text-primary', dot: 'bg-primary' };
      case 'KICK': return { icon: 'log-out', tile: 'bg-warning/10 text-on-warning-container', dot: 'bg-warning' };
      case 'TEMP_BAN': return { icon: 'ban', tile: 'bg-error/10 text-on-error-container', dot: 'bg-error' };
      case 'BAN': return { icon: 'gavel', tile: 'bg-error/10 text-on-error-container', dot: 'bg-error' };
      case 'SOFTBAN': return { icon: 'eraser', tile: 'bg-surface-container-high text-on-surface-variant', dot: 'bg-on-surface-variant' };
      case 'JAIL': return { icon: 'lock', tile: 'bg-warning/10 text-on-warning-container', dot: 'bg-warning' };
      default: return { icon: 'shield', tile: 'bg-surface-container-high text-on-surface-variant', dot: 'bg-on-surface-variant' };
    }
  }

  const reportRuleOptions = $derived(buildReportRuleOptions(dashboardStore.state.regulationRules || []));
  const selectedSanctionForReport = $derived(sanctions.find(s => s.id === viewingReportSanctionId) || null);
  const selectedReport = $derived(
    viewingReportSanctionId 
      ? [...(dashboardStore.state.sanctionReports || []), ...(caseData?.sanctionReports || [])].find(r => r.sanctionId === viewingReportSanctionId) || null
      : null
  );
  const selectedReportRules = $derived(
    selectedReport ? getRulesFromBrokenRules(selectedReport.brokenRules, reportRuleOptions) : []
  );
  const editDraftRules = $derived(
    editReportData.selectedRuleIds
      .map(id => reportRuleOptions.find(r => r.id === id))
      .filter((r): r is NonNullable<typeof r> => !!r)
  );

  // Compteurs affichés en pastille sur les onglets qui en ont un.
  const tabCounts: Partial<Record<MemberCaseTab, () => number>> = {
    messages: () => caseData?.recentMessageCount ?? 0,
    logs: () => caseData?.recentLogCount ?? 0,
    sanctions: () => sanctions.length,
    candidatures: () => caseData?.candidatures?.length ?? 0,
    invites: () => caseData?.createdInvites?.length ?? 0,
    linked_accounts: () => (caseData?.linkedAccounts?.length ?? 0) + pendingCrossServerLinks.length,
  };
  const tabs: { id: MemberCaseTab; label: string; icon: string; count?: () => number }[] = $derived([
    ...(extraTab
      ? [{ id: 'extra' as const, label: extraTab.label, icon: extraTab.icon }]
      : isStaffMember
        ? [{ id: 'extra' as const, label: m.sx_case_tab(), icon: 'shield' }]
        : []),
    ...MEMBER_CASE_LAYOUT_TABS
      .filter((tab) => tab.id !== 'wellbeing' || wellbeingAccess)
      .map((tab) => ({ id: tab.id, label: tab.label(), icon: tab.icon, count: tabCounts[tab.id] })),
  ]);

  const displayName = $derived(caseData?.profile?.displayName || caseData?.profile?.globalName || userName);
  const guildEntities = $derived(buildGuildEntities({
    roles: dashboardStore.state.discordRoles,
    channels: dashboardStore.state.discordChannels,
  }));
  const mentionName = (id: string) => memberIdentities.get(id)?.displayName;
  const openMention = (target: { kind: string; id: string }) => {
    if (target.kind === 'user') onSelectUser(target.id);
  };
  const activeSanctionCount = $derived(sanctions.filter((s) => s.status === 'ACTIVE').length);
  const riskTone = $derived(moderationRiskScore < 30 ? 'success' : moderationRiskScore < 70 ? 'warning' : 'error');
  const visibleTabs = $derived.by(() =>
    arrangeTabs(tabs, layout).map((tab) => {
      const count = tab.count && caseData ? tab.count() : 0;
      return { id: tab.id, label: tab.label, icon: tab.icon, badge: count > 0 ? count : undefined };
    }),
  );
  // Un onglet masqué par la règle ne doit pas rester affiché.
  $effect(() => {
    if (visibleTabs.length && !visibleTabs.some((tab) => tab.id === activeTab)) activeTab = visibleTabs[0].id as MemberCaseTab;
  });

  const groups = $derived(
    groupTabs(visibleTabs, [
      { id: 'summary', label: m.mcm_tab_summary(), tabs: ['resume'] },
      { id: 'activity', label: m.mcm_tab_activity(), tabs: ['activite', 'analytics', 'messages', 'contenu'] },
      { id: 'record', label: m.fiche_group_record(), tabs: ['sanctions', 'notes', 'logs', 'wellbeing'] },
      { id: 'profile', label: m.fiche_group_profile(), tabs: ['identite', 'connexions', 'linked_accounts', 'invites', 'candidatures', 'extra'] },
    ]),
  );
  const sections = $derived(flatTabs(groups));
  const swipe = $derived({
    index: sections.findIndex((t) => t.id === activeTab),
    count: caseData && !loading && !error ? sections.length : 1,
    onselect: (i: number) => (activeTab = sections[i]!.id as MemberCaseTab),
    label: (i: number) => sections[i]?.label ?? '',
  });
  const hasNotes = $derived(visibleTabs.some((tab) => tab.id === 'notes'));

  const avatarSrc = $derived(memberAvatarSrc(caseData?.profile?.avatarUrl, displayName, userId));
  const pictures: FichePicture[] = $derived([{ src: avatarSrc, alt: m.mcm_avatar_alt() }]);
  const handle = $derived(
    [`@${caseData?.profile?.username || userName}`, getPresenceLabel(caseData?.profile?.presenceStatus), caseData?.profile?.pronouns]
      .filter(Boolean)
      .join(' · '),
  );

  const identityFacts: FicheFact[] = $derived.by(() => {
    if (!caseData) return [];
    const invite = caseData.invite;
    const inviterId = invite?.inviterId;
    const code = invite?.code;
    const top = topChannels[0];
    return [
      { label: m.mcm_server_presence(), value: getDurationSince(caseData.profile?.guildJoinedAt) },
      { label: m.mcm_account_age(), value: getDurationSince(caseData.profile?.accountCreatedAt) },
      { label: m.mcm_last_pass(), value: formatRelative(caseData.profile?.lastSeenAt) },
      ...(invite?.inviterTag
        ? [{
            label: m.mcm_invited_by(),
            value: invite.inviterTag,
            image: inviterId ? memberAvatarSrc(memberIdentities.get(inviterId)?.avatarUrl, invite.inviterTag, inviterId) : null,
            onclick: inviterId ? () => onSelectUser(inviterId) : undefined,
          }]
        : []),
      ...(code ? [{ label: m.mcm_invite_code(), value: code, onclick: () => inviteDetailsModal.show(code) }] : []),
      ...(top ? [{ label: m.fiche_top_channel(), value: `#${top.channelName}`, onclick: () => channelDetailsModal.show(top.channelId, top.channelName) }] : []),
    ];
  });

  const chartMetrics = $derived(memberMetrics.map((metric) => ({ ...metric, values: metric.daily, previousValues: metric.prevDaily })));

  type ModerationAction = 'WARN' | 'TIMEOUT' | 'KICK' | 'BAN';
  let pendingAction = $state<ModerationAction | null>(null);
  const actionLabels: Record<ModerationAction, () => string> = {
    WARN: () => m.mcm_action_warn(),
    TIMEOUT: () => m.mcm_action_exclude(),
    KICK: () => m.mcm_action_kick(),
    BAN: () => m.mcm_action_ban(),
  };
  const pendingText = $derived.by(() => {
    const reason = actionReason.trim() || m.mcm_default_reason();
    switch (pendingAction) {
      case 'TIMEOUT': return { title: m.mcm_confirm_timeout_title({ name: displayName }), description: m.mcm_confirm_timeout_desc({ duration: actionDuration, reason }) };
      case 'KICK': return { title: m.mcm_confirm_kick_title({ name: displayName }), description: m.mcm_confirm_kick_desc({ reason }) };
      case 'BAN': return { title: m.mcm_confirm_ban_title({ name: displayName }), description: m.mcm_confirm_ban_desc({ reason }) };
      default: return { title: m.mcm_confirm_warn_title({ name: displayName }), description: m.mcm_confirm_warn_desc({ reason }) };
    }
  });

  let noteOpen = $state(false);
  let noteDraft = $state('');

  function editNote() {
    noteDraft = moderatorNote;
    noteFeedback = '';
    noteOpen = true;
  }

  async function submitNote() {
    const previous = moderatorNote;
    moderatorNote = noteDraft;
    await handleSaveNote();
    if (noteFeedback === m.mcm_note_saved()) {
      noteOpen = false;
      toast.success(m.mcm_note_saved());
    } else {
      moderatorNote = previous;
    }
  }

  // Une fenêtre ouverte sur un membre ne doit pas viser le suivant.
  $effect(() => {
    void userId;
    void open;
    pendingAction = null;
    noteOpen = false;
  });

  function formatDateTime(value: string | null | undefined) {
    if (!value) return 'Inconnu';
    return new Date(value).toLocaleString(dateLocale());
  }

  function formatDateShort(value: string | null | undefined) {
    if (!value) return '-';
    return new Date(value).toLocaleDateString(dateLocale(), { day: '2-digit', month: 'short', year: 'numeric' });
  }


  function formatDurationFromSeconds(seconds: number | null | undefined) {
    if (!seconds || seconds <= 0) return '0s';
    const totalSeconds = Math.floor(seconds);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const parts: string[] = [];
    if (days) parts.push(`${days}j`);
    if (hours) parts.push(`${hours}h`);
    if (minutes) parts.push(`${minutes}m`);
    if (parts.length === 0) parts.push(`${totalSeconds}s`);
    return parts.join(' ');
  }

  function formatRelative(value: string | null | undefined) {
    if (!value) return m.mcm_never();
    const date = new Date(value);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const seconds = Math.floor(diff / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (seconds < 60) return m.mcm_just_now();
    if (minutes < 60) return m.mcm_ago_minutes({ n: minutes });
    if (hours < 24) return m.mcm_ago_hours({ n: hours });
    if (days < 7) return m.mcm_ago_days({ n: days });
    return date.toLocaleDateString(dateLocale(), { day: '2-digit', month: 'short' });
  }

  function getDurationSince(value: string | null | undefined) {
    if (!value) return m.mcm_unknown();
    const start = new Date(value);
    const now = new Date();
    let years = now.getFullYear() - start.getFullYear();
    let months = now.getMonth() - start.getMonth();
    
    if (months < 0) {
      years--;
      months += 12;
    }

    const parts: string[] = [];
    if (years > 0) parts.push(years > 1 ? m.mcm_years_other({ n: years }) : m.mcm_years_one({ n: years }));
    if (months > 0) parts.push(m.mcm_months({ n: months }));

    if (parts.length === 0) {
       const days = Math.floor((now.getTime() - start.getTime()) / 86400000);
       if (days <= 0) return m.mcm_today();
       return days > 1 ? m.mcm_days_other({ n: days }) : m.mcm_days_one({ n: days });
    }
    
    return parts.join(', ');
  }


  function getPresenceColor(status: string | null | undefined) {
    const s = status?.toLowerCase();
    if (s === 'online') return 'bg-success';
    if (s === 'idle') return 'bg-warning';
    if (s === 'dnd' || s === 'left') return 'bg-error';
    return 'bg-on-surface-variant/50';
  }

  function getPresenceLabel(status: string | null | undefined) {
    if (!status) return m.mcm_presence_offline();
    const s = status.toLowerCase();
    if (s === 'left') return m.mcm_presence_left();
    if (s === 'online') return m.mcm_presence_online();
    if (s === 'idle') return m.mcm_presence_idle();
    if (s === 'dnd') return m.mcm_presence_dnd();
    return m.mcm_presence_offline();
  }

  /**
   * Les mentions des journaux ne portent que des identifiants : on nomme celles
   * des contacts deja connus du dossier, les autres restent `@utilisateur`.
   */
  const logUserNames = $derived(Object.fromEntries(
    (caseData?.interactionGraph?.nodes ?? []).map((node: { id: string; label: string }) => [node.id, node.label]),
  ));

  function getConnectionIcon(type: string) {
    const t = type.toLowerCase();
    if (t === 'youtube') return 'video';
    if (t === 'twitch') return 'tv';
    if (t === 'twitter' || t === 'x') return 'twitter';
    if (t === 'spotify') return 'music';
    if (t === 'github') return 'github';
    if (t === 'steam') return 'gamepad';
    if (t === 'reddit') return 'message-square';
    if (t === 'instagram') return 'instagram';
    if (t === 'facebook') return 'facebook';
    if (t === 'tiktok') return 'play';
    if (t === 'playstation' || t === 'xbox' || t === 'battlenet' || t === 'epicgames' || t === 'riotgames') return 'gamepad';
    return 'link';
  }


  function getSanctionStatusLabel(status: string) {
    const s = status.toUpperCase();
    if (s === 'ACTIVE') return m.mcm_status_active();
    if (s === 'RESOLVED') return m.mcm_status_resolved();
    if (s === 'EXPIRED') return m.mcm_status_expired();
    return status;
  }

  async function loadMemberAnalytics() {
    if (!userId || !authStore.selectedGuildId) return;
    const currentId = ++analyticsRequestId;
    analyticsLoading = true;
    try {
      // 60 jours d'un coup, coupes en deux fenetres de 30 : la periode et celle
      // d'avant. L'API ne renvoie que les jours actifs, on remet les jours vides.
      const raw = await fetchMemberDetailedAnalytics(userId, 60) as MemberAnalyticsResponse | null;
      if (currentId !== analyticsRequestId) return;
      const byDay = new Map((raw?.dailyTrend ?? []).map((d) => [d.dateKey, d]));
      const lastDays = (offset: number) => Array.from({ length: 30 }, (_, i) => {
        const day = new Date();
        day.setDate(day.getDate() - offset - (29 - i));
        const dateKey = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
        const hit = byDay.get(dateKey);
        return { dateKey, messages: hit?.messages ?? 0, voiceMinutes: hit?.voiceMinutes ?? 0 };
      });
      const current = lastDays(0);
      previousTrend = lastDays(30);
      analyticsData = raw ? {
        ...raw,
        period: 30,
        dailyTrend: current,
        totalMessages: current.reduce((sum, d) => sum + d.messages, 0),
        totalVoiceMinutes: current.reduce((sum, d) => sum + d.voiceMinutes, 0),
        activeDays: current.filter((d) => d.messages > 0 || d.voiceMinutes > 0).length,
      } : null;
    } catch (e) {
      if (currentId === analyticsRequestId) console.error('Failed to load member analytics:', e);
    } finally {
      if (currentId === analyticsRequestId) analyticsLoading = false;
    }
  }

  $effect(() => {
    if (open) {
      activeTab = initialTab;
      messageQuery = '';
      messageChannelId = '';
      messageIncludeDeleted = true;
      messageOffset = 0;
      messageFrom = '';
      messageTo = '';
      messagesList = [];
      messagesTotalCount = 0;
      messagesTotalCapped = false;
      messagesHasMore = false;
      // Rien du membre précédent ne reste affiché pendant le chargement du suivant.
      messagesChannels = [];
      analyticsData = null;
      previousTrend = [];
      void loadMemberAnalytics();
    }
  });

  $effect(() => {
    if (open && activeTab === 'messages' && userId) {
      void loadMemberMessageChannels();
    }
  });

  $effect(() => {
    if (open && activeTab === 'messages' && userId) {
      // dependances reactives pour forcer la mise a jour
      const _q = messageQuery;
      const _c = messageChannelId;
      const _d = messageIncludeDeleted;
      const _f = messageFrom;
      const _t = messageTo;
      const _o = messageOffset;
      const _l = messageLimit;
      // Une recherche par frappe saturait l'API : le texte attend la fin de la saisie, les
      // autres filtres et la pagination relancent tout de suite.
      const delay = _q === lastMessageQuery ? 0 : 300;
      lastMessageQuery = _q;
      const timer = setTimeout(() => void loadMemberMessages(), delay);
      return () => clearTimeout(timer);
    }
  });
</script>

<!-- Vide qui est une bonne nouvelle ou un simple constat : pas de bouton a inventer. -->
{#snippet quietEmpty(icon: string, title: string, description = '')}
  <div class="section-card flex flex-col items-center gap-1.5 px-6 py-12 text-center">
    <span class="mb-2 flex h-11 w-11 items-center justify-center rounded-full bg-surface-container text-on-surface-variant"><Papicon {icon} size={20} /></span>
    <p class="text-sm font-medium text-on-surface">{title}</p>
    {#if description}<p class="max-w-sm text-sm text-on-surface-variant">{description}</p>{/if}
  </div>
{/snippet}

{#snippet facts(rows: Array<{ label: string; value: string; tone?: string }>)}
  <dl class="mc-facts">
    {#each rows as row (row.label)}
      <div>
        <dt>{row.label}</dt>
        <dd class={row.tone ?? ''}>{row.value}</dd>
      </div>
    {/each}
  </dl>
{/snippet}

{#snippet inviter(compact = false)}
  {#if caseData?.invite?.inviterTag}
    {@const tag = caseData.invite.inviterTag}
    {#if caseData.invite.inviterId}
      <button
        type="button"
        class="mc-person"
        onclick={() => caseData?.invite?.inviterId && onSelectUser(caseData.invite.inviterId)}
        title={m.mcm_open_inviter()}
      >
        <img src={memberAvatarSrc(caseData.invite.inviterAvatarUrl, tag, caseData.invite.inviterId)} alt="" class="{compact ? 'h-5 w-5' : 'h-6 w-6'} rounded-full object-cover" />
        <span class="truncate">@{tag}</span>
        <MemberTag userId={caseData.invite.inviterId} />
      </button>
    {:else}
      <span class="mc-person mc-person--static">
        <img src={memberAvatarSrc(caseData.invite.inviterAvatarUrl, tag, null)} alt="" class="{compact ? 'h-5 w-5' : 'h-6 w-6'} rounded-full object-cover" />
        <span class="truncate">@{tag}</span>
      </span>
    {/if}
  {:else}
    <span class="text-sm text-on-surface-variant">{m.mcm_unknown_origin()}</span>
  {/if}
{/snippet}

{#snippet inviteCode()}
  {#if caseData?.invite?.code}
    <button type="button" class="mc-code" onclick={() => inviteDetailsModal.show(caseData.invite.code)} title={m.mcm_open_invites_view()}>
      {caseData.invite.code}
    </button>
  {:else}
    <span class="text-sm text-on-surface-variant">-</span>
  {/if}
{/snippet}

{#snippet roleChip(role: { name: string; color?: string | null })}
  <span class="mc-role">
    <span class="h-2 w-2 shrink-0 rounded-full" style="background: {role.color && role.color !== '#000000' ? role.color : 'var(--outline-variant)'}"></span>
    {role.name}
  </span>
{/snippet}

{#snippet toolbarSelect(value: string, onchange: (v: string) => void, options: Array<{ value: string; label: string }>, label: string)}
  <select class="input mc-select" aria-label={label} {value} onchange={(e) => onchange((e.currentTarget as HTMLSelectElement).value)}>
    {#each options as option (option.value)}
      <option value={option.value}>{option.label}</option>
    {/each}
  </select>
{/snippet}

{#snippet identityBadges()}
            {#if caseData?.profile?.staffGrade}
              <span class="badge badge-info"><Papicon icon="star" size={11} />{caseData.profile.staffGrade}</span>
            {/if}
            {#if caseData?.profile?.isTutor}
              <span class="badge badge-info"><Papicon icon="user-check" size={11} />{m.mcm_tutor_badge()}</span>
            {/if}
            {#if caseData?.profile?.isBot}
              <span class="badge badge-neutral">Bot</span>
            {/if}
            {#if verificationPending}
              <span class="badge badge-warning"><Papicon icon="clock" size={11} />{m.mcm_verif_badge_pending()}</span>
            {:else if verifications?.lastVerifiedAt}
              <span class="badge badge-success"><Papicon icon="check-circle" size={11} />{m.mcm_verif_badge_done()}</span>
            {/if}
            {#if caseData?.serverTag?.tag}
              <button
                type="button"
                class="badge badge-neutral cursor-pointer hover:border-primary/40 hover:text-primary"
                title={m.mcm_open_server_details()}
                onclick={() => {
                  const st = caseData?.serverTag;
                  if (st?.guildId) serverDetailsModal.show(st.guildId, st.guildName ?? undefined);
                }}
              >
                {#if caseData.serverTag.badgeUrl}
                  <img src={caseData.serverTag.badgeUrl} alt="" class="h-3.5 w-3.5 shrink-0 object-contain" />
                {:else}
                  <Papicon icon="tag" size={11} />
                {/if}
                <span>{caseData.serverTag.tag}</span>
              </button>
            {/if}
            {#if caseData?.boost?.boostingSince}
              <BoosterBadge since={caseData.boost.boostingSince} size={15} />
            {/if}
{/snippet}

<FicheShell
  open={open && canViewMembers}
  onClose={(event) => onClose(event as MouseEvent)}
  title={displayName}
  subtitle={handle}
  sectionKey={activeTab}
  {swipe}
>
  {#snippet avatar()}
    <img src={avatarSrc} alt="" class="h-11 w-11 shrink-0 rounded-full object-cover" />
  {/snippet}
  {#snippet rail()}
    <FicheCard banner={caseData?.profile?.bannerUrl} {pictures} title={displayName} subtitle={handle} badges={caseData ? identityBadges : undefined} facts={identityFacts} />

    {#if canModerateMembers && caseData}
      <section class="section-card space-y-2 p-4" aria-labelledby="mc-actions">
        <h3 id="mc-actions" class="text-sm font-semibold text-on-surface">{m.mcm_mod_actions()}</h3>
        <div class="grid grid-cols-2 gap-2">
          <Button size="sm" icon="alert-triangle" disabled={actionBusy} onclick={() => (pendingAction = 'WARN')}>{m.mcm_action_warn()}</Button>
          <Button size="sm" icon="clock" disabled={actionBusy} onclick={() => (pendingAction = 'TIMEOUT')}>{m.mcm_action_exclude()}</Button>
          <Button size="sm" variant="danger" icon="log-out" disabled={actionBusy} onclick={() => (pendingAction = 'KICK')}>{m.mcm_action_kick()}</Button>
          <Button size="sm" variant="danger" icon="gavel" disabled={actionBusy} onclick={() => (pendingAction = 'BAN')}>{m.mcm_action_ban()}</Button>
        </div>
        {#if hasNotes}
          <Button size="sm" variant="primary" fullWidth icon="edit-3" onclick={editNote}>{moderatorNote ? m.fiche_note_edit() : m.fiche_note_add()}</Button>
        {/if}
        {#if actionFeedback && !pendingAction}
          <p class="flex items-center gap-2 text-sm {actionIsError ? 'text-error' : 'text-success'}" aria-live="polite">
            <Papicon icon={actionIsError ? 'alert-circle' : 'check-circle'} size={14} />{actionFeedback}
          </p>
        {/if}
      </section>
    {/if}

    {#if userId}
      <div class="flex flex-wrap items-center gap-2">
          {#if userId && canModerateMembers}
            <Button
              size="sm"
              icon="shield-alert"
              loading={requestVerificationBusy}
              disabled={verificationBlocked}
              disabledReason={verificationPending ? m.mcm_verif_already_pending() : m.mcm_verif_cooldown()}
              title={verifications?.lastRequestedAt ? m.mcm_verif_requested_on({ date: formatVerificationDate(verifications.lastRequestedAt) }) : undefined}
              onclick={handleRequestVerification}
            >{requestVerificationBusy ? m.mcm_sending() : m.mcm_request_verification()}</Button>
            <HintTip text={m.mcm_verif_info()} />
          {/if}
        {#if showProfileLink}
          <Button size="sm" variant="ghost" icon="maximize-2" href={`/members/${userId}`}>{m.mcm_open_profile()}</Button>
        {/if}
      </div>
    {/if}

    {#if caseData}
      <section class="section-card p-5" aria-labelledby="mc-risk">
              <div class="flex items-baseline justify-between gap-2">
                <h3 id="mc-risk" class="text-sm font-semibold text-on-surface">{m.mcm_risk_score()}</h3>
                <span class="text-xs text-on-surface-variant">{memberSeniority}</span>
              </div>
              <div class="mt-3 flex items-baseline gap-2">
                <span class="text-2xl font-semibold tabular-nums tracking-tight {riskTone === 'success' ? 'text-success' : riskTone === 'warning' ? 'text-warning' : 'text-error'}">{moderationRiskScore}</span>
                <span class="text-sm text-on-surface-variant">/100</span>
                <span class="ml-auto badge {riskTone === 'success' ? 'badge-success' : riskTone === 'warning' ? 'badge-warning' : 'badge-danger'}">
                  {moderationRiskScore < 30 ? m.mcm_risk_low() : moderationRiskScore < 70 ? m.mcm_risk_high() : m.mcm_risk_critical()}
                </span>
              </div>
              <div class="mc-meter mt-2" aria-hidden="true"><span class={riskTone === 'success' ? 'bg-success' : riskTone === 'warning' ? 'bg-warning' : 'bg-error'} style="width: {moderationRiskScore}%"></span></div>
              <p class="mt-2 text-xs leading-relaxed text-on-surface-variant">{m.mcm_risk_desc()}</p>
            </section>
      {#if topChannels.length > 0}
              <section class="section-card p-5" aria-labelledby="mc-channels">
                <h3 id="mc-channels" class="text-sm font-semibold text-on-surface">{m.mcm_top_channels()}</h3>
                <ul class="mt-3 space-y-3">
                  {#each topChannels as chan, ci (ci)}
                    {@const pct = Math.round((chan.count / (caseData?.profile?.messageCount || 1)) * 100)}
                    <li>
                      <button type="button" class="mc-bar-row" onclick={() => channelDetailsModal.show(chan.channelId, chan.channelName)} title={m.mcm_open_channel_details()}>
                        <span class="flex items-center justify-between gap-2 text-sm">
                          <span class="truncate text-on-surface">#{chan.channelName}</span>
                          <span class="shrink-0 tabular-nums text-xs text-on-surface-variant">{chan.count} · {pct} %</span>
                        </span>
                        <span class="mc-bar"><span style="width: {pct}%"></span></span>
                      </button>
                    </li>
                  {/each}
                </ul>
              </section>
            {/if}
    {/if}

    {#if authStore.isAdmin && !caseGuildId}
      <!-- Le réglage vit dans Réglages du serveur ; la fiche garde un raccourci. -->
      <a class="text-xs text-on-surface-variant underline" href={MEMBER_CASE_LAYOUT_SETTINGS_PATH} onclick={onClose}>{m.mcl_settings_link()}</a>
    {/if}
  {/snippet}
  {#snippet nav()}
    <FicheNav {groups} active={activeTab} onchange={(id) => (activeTab = id as MemberCaseTab)} label={m.nav_members()} />
  {/snippet}
  {#snippet footer()}
    {#if canModerateMembers && caseData}
      <Button variant="danger" icon="gavel" onclick={() => (pendingAction = 'WARN')}>{m.fiche_sanction()}</Button>
      {#if hasNotes}
        <Button variant="primary" icon="edit-3" onclick={editNote}>{moderatorNote ? m.fiche_note_edit() : m.fiche_note_add()}</Button>
      {/if}
    {/if}
  {/snippet}

      {#if !userId}
        {@render quietEmpty('user-x', m.mcm_user_not_found(), m.mcm_user_not_found_desc())}
      {:else if loading}
        <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]" aria-busy="true">
          <div class="space-y-4">
            <div class="section-card h-28 animate-pulse"></div>
            <div class="grid gap-4 md:grid-cols-2">
              <div class="section-card h-48 animate-pulse"></div>
              <div class="section-card h-48 animate-pulse"></div>
            </div>
          </div>
          <div class="section-card h-80 animate-pulse"></div>
        </div>
      {:else if error}
        <Callout variant="danger" title={m.mcm_load_error()}>{error}</Callout>
      {:else if !caseData}
        {@render quietEmpty('user-x', m.mcm_no_data(), m.mcm_no_data_desc())}
      {:else}
          <div class="min-w-0 space-y-4">
            {#if caseData?.isSuspectedDC}
              <Callout variant="danger" icon="alert-octagon" title={m.mcm_dc_title()}>{m.mcm_dc_desc()}</Callout>
            {/if}

            {#if activeTab === 'extra'}
              {#if extraTab}
                {@render extraTab.content()}
              {:else if userId && isStaffMember}
                <StaffCaseTab {userId} />
              {/if}

            {:else if activeTab === 'resume'}
              <!-- Chiffres -->
              <section class="section-card p-5" aria-label={m.mcm_tab_summary()}>
                <dl class="mc-kpis">
                  <div>
                    <dt><Papicon icon="calendar" size={13} />{m.mcm_server_presence()}</dt>
                    <dd>{getDurationSince(caseData?.profile?.guildJoinedAt)}</dd>
                    <span>{m.mcm_joined_on({ date: formatDateShort(caseData?.profile?.guildJoinedAt) })}</span>
                  </div>
                  <div>
                    <dt><Papicon icon="user" size={13} />{m.mcm_account_age()}</dt>
                    <dd>{getDurationSince(caseData?.profile?.accountCreatedAt)}</dd>
                    <span>{m.mcm_created_on({ date: formatDateShort(caseData?.profile?.accountCreatedAt) })}</span>
                  </div>
                  <div>
                    <dt><Papicon icon="message-square" size={13} />{m.mcm_messages()}</dt>
                    <dd class="tabular-nums">{caseData?.profile?.messageCount?.toLocaleString(dateLocale()) ?? 0}</dd>
                    <span>{m.mcm_voice()} : {formatDurationFromSeconds(caseData?.profile?.voiceTimeSeconds)}</span>
                  </div>
                  <div>
                    <dt><Papicon icon="hammer" size={13} />{m.mcm_sanctions()}</dt>
                    <dd class="tabular-nums {activeSanctionCount ? 'text-error' : ''}">{sanctions.length}</dd>
                    <span class={activeSanctionCount ? 'text-error' : ''}>{m.mcm_active_sanctions({ count: activeSanctionCount })}</span>
                  </div>
                </dl>
              </section>

              <!-- Activite -->
              <SectionCard title={m.mcm_activity_trend()} description={m.mcx_trend_desc()}>
                {#snippet actions()}
                  <Button size="sm" variant="ghost" iconRight="arrow-right" onclick={() => (activeTab = 'analytics')}>{m.mcm_tab_analytics()}</Button>
                {/snippet}
                {#if analyticsLoading && !analyticsData}
                  <div class="space-y-3" aria-busy="true">
                    <div class="h-[5.25rem] animate-pulse rounded-xl bg-surface-container"></div>
                    <div class="h-[180px] animate-pulse rounded-lg bg-surface-container"></div>
                  </div>
                {:else if hasTrend && selectedMetric}
                  <FicheChart metrics={chartMetrics} labels={trendLabels} bind:active={trendMetric} height={190} />
                {:else}
                  <p class="py-6 text-center text-sm text-on-surface-variant">{m.mcm_stats_unavailable()} {m.mcm_low_activity()}</p>
                {/if}
              </SectionCard>

              <div class="grid gap-4 md:grid-cols-2">
                <SectionCard title={m.mcx_arrival()}>
                  <dl class="mc-facts">
                    <div><dt>{m.mcm_invited_by()}</dt><dd>{@render inviter(true)}</dd></div>
                    <div><dt>{m.mcm_invite_code()}</dt><dd>{@render inviteCode()}</dd></div>
                    <div><dt>{m.mcm_last_pass()}</dt><dd>{formatRelative(caseData?.profile?.lastSeenAt)}</dd></div>
                  </dl>
                </SectionCard>

                <SectionCard title={m.mcm_roles_count({ count: caseData?.roles.length })}>
                  {#if caseData?.roles.length}
                    <div class="flex flex-wrap gap-1.5">
                      {#each caseData.roles.slice(0, 12) as role, ri (ri)}
                        {@render roleChip(role)}
                      {/each}
                      {#if caseData.roles.length > 12}
                        <button type="button" class="mc-role text-primary" onclick={() => (activeTab = 'identite')}>+{caseData.roles.length - 12}</button>
                      {/if}
                    </div>
                  {:else}
                    <p class="text-sm text-on-surface-variant">{m.mcm_no_role()}</p>
                  {/if}
                  {#if caseData?.effectivePermissions?.length}
                    <p class="mt-4 text-xs text-on-surface-variant">{m.mcm_key_permissions()}</p>
                    <p class="mt-1 text-sm text-on-surface">{caseData.effectivePermissions.slice(0, 4).join(' · ')}</p>
                  {/if}
                </SectionCard>
              </div>

              <div class="grid gap-4 md:grid-cols-2">
                <SectionCard title={m.mcm_last_messages()} flush>
                  {#snippet actions()}
                    <Button size="sm" variant="ghost" iconRight="arrow-right" onclick={() => (activeTab = 'messages')}>{m.mcm_tab_messages()}</Button>
                  {/snippet}
                  {@const recent = caseData?.messagesByChannel.slice(0, 3).flatMap((c) => c.recentMessages.slice(0, 1)) ?? []}
                  {#if recent.length}
                    <ul class="divide-y divide-outline-variant">
                      {#each recent as msg, i (i)}
                        <li class="px-5 py-3 space-y-1.5">
                          <div class="flex items-center justify-between gap-2 text-xs text-on-surface-variant">
                            <span class="font-medium text-primary">#{msg.channelName}</span>
                            <span>{formatRelative(msg.dateIso)}</span>
                          </div>
                          {#if msg.content}
                            <DiscordScope
                              class="mcm-discord-snippet"
                              entities={mergeEntities([guildEntities, buildUserEntities(msg.content, mentionName), toPreviewMarkdown(msg.content, { mentions: false }).entities])}
                            >
                              <Markdown content={msg.content} onMentionClick={openMention} />
                            </DiscordScope>
                          {:else}
                            <p class="mt-1 text-sm text-on-surface-variant italic">{m.mcm_empty_content()}</p>
                          {/if}
                        </li>
                      {/each}
                    </ul>
                  {:else}
                    <p class="px-5 py-6 text-sm text-on-surface-variant">{m.mcm_no_recent_message()}</p>
                  {/if}
                </SectionCard>

                <SectionCard title={m.mcm_last_logs()} flush>
                  {#snippet actions()}
                    <Button size="sm" variant="ghost" iconRight="arrow-right" onclick={() => (activeTab = 'logs')}>{m.mcm_see_all_logs()}</Button>
                  {/snippet}
                  {#if caseData?.logs.length}
                    <ul class="divide-y divide-outline-variant">
                      {#each caseData.logs.slice(0, 4) as log, i (i)}
                        <li class="px-5 py-3">
                          <p class="text-sm text-on-surface">{log.action}</p>
                          <p class="text-xs text-on-surface-variant">{log.module} · {formatRelative(log.dateIso)}</p>
                        </li>
                      {/each}
                    </ul>
                  {:else}
                    <p class="px-5 py-6 text-sm text-on-surface-variant">{m.mcm_no_log()}</p>
                  {/if}
                </SectionCard>
              </div>

              <SectionCard title={m.mcm_discord_profile()}>
                <div class="grid gap-6 {caseData?.profile?.bannerUrl || caseData?.profile?.accentColor ? 'md:grid-cols-[minmax(0,1fr)_16rem]' : 'max-w-xl'}">
                  {@render facts([
                    { label: m.mcm_username(), value: `@${caseData?.profile?.username ?? m.mcm_unknown()}` },
                    { label: m.mcm_global_name(), value: caseData?.profile?.globalName ?? m.mcm_unknown() },
                    { label: m.mcm_server_display(), value: caseData?.profile?.displayName ?? m.mcm_unknown() },
                    { label: m.mcm_language(), value: languageName(caseData?.profile?.locale) },
                    { label: m.mcm_pronouns(), value: caseData?.profile?.pronouns ?? m.mcm_not_specified_plural() },
                  ])}
                  {#if caseData?.profile?.bannerUrl || caseData?.profile?.accentColor}
                    <div class="space-y-3">
                      {#if caseData?.profile?.bannerUrl}
                        <img src={caseData.profile.bannerUrl} alt={m.mcm_banner_alt()} class="h-20 w-full rounded-lg object-cover" />
                      {/if}
                      {#if caseData?.profile?.accentColor}
                        {@const hex = caseData.profile.accentColor.toString(16).padStart(6, '0')}
                        <p class="flex items-center gap-2 text-xs text-on-surface-variant">
                          <span class="h-4 w-4 rounded" style="background: #{hex}"></span>
                          {m.mcm_accent_color({ hex })}
                        </p>
                      {/if}
                    </div>
                  {/if}
                </div>
              </SectionCard>

            {:else if activeTab === 'identite'}
              <div class="grid gap-4 md:grid-cols-2">
                <SectionCard title={m.mcm_full_profile()}>
                  {@render facts([
                    { label: m.mcm_discord_id(), value: caseData?.profile?.userId ?? userId ?? '' },
                    { label: m.mcm_username(), value: `@${caseData?.profile?.username ?? m.mcm_unknown()}` },
                    { label: m.mcm_global_name_cap(), value: caseData?.profile?.globalName ?? m.mcm_unknown() },
                    { label: m.mcm_server_nickname(), value: caseData?.profile?.displayName ?? m.mcm_unknown() },
                    { label: m.mcm_pronouns(), value: caseData?.profile?.pronouns ?? m.mcm_not_specified_plural() },
                    { label: m.mcm_language_locale(), value: languageName(caseData?.profile?.locale) },
                  ])}
                  {#if caseData?.serverTag}
                    <div class="mt-3 flex items-center justify-between gap-2 border-t border-outline-variant pt-3 text-sm">
                      <span class="text-on-surface-variant">{m.mcm_server_tag()}</span>
                      <button
                        type="button"
                        class="inline-flex items-center gap-1.5 rounded-full border border-outline-variant bg-surface-container-low px-2.5 py-0.5 text-xs font-medium text-on-surface hover:border-primary/40 hover:text-primary"
                        title={m.mcm_open_server_details()}
                        onclick={() => {
                          const st = caseData?.serverTag;
                          if (st?.guildId) serverDetailsModal.show(st.guildId, st.guildName ?? undefined);
                        }}
                      >
                        {#if caseData.serverTag.badgeUrl}
                          <img src={caseData.serverTag.badgeUrl} alt="" class="h-3.5 w-3.5 shrink-0 object-contain" />
                        {:else}
                          <Papicon icon="tag" size={11} />
                        {/if}
                        <span>{caseData.serverTag.tag}</span>
                        {#if caseData.serverTag.guildName}
                          <span class="text-on-surface-variant">({caseData.serverTag.guildName})</span>
                        {/if}
                      </button>
                    </div>
                  {/if}
                </SectionCard>

                <SectionCard title={m.mcm_key_dates()}>
                  {@render facts([
                    { label: m.mcm_account_creation(), value: formatDateTime(caseData?.profile?.accountCreatedAt) },
                    { label: m.mcm_server_join(), value: formatDateTime(caseData?.profile?.guildJoinedAt) },
                    ...(caseData?.profile?.guildLeftAt ? [{ label: m.mcm_last_leave(), value: formatDateTime(caseData.profile.guildLeftAt), tone: 'text-error' }] : []),
                    { label: m.mcm_first_seen(), value: formatDateTime(caseData?.profile?.firstSeenAt) },
                    { label: m.mcm_last_seen(), value: formatDateTime(caseData?.profile?.lastSeenAt) },
                  ])}
                </SectionCard>

                {#if caseData?.boost}
                  {@const boost = caseData.boost}
                  <SectionCard title={m.mcm_boost_title()}>
                    {@render facts([
                      { label: m.mcm_boost_since(), value: boost.boostingSince ? formatDateTime(boost.boostingSince) : m.mcm_boost_not() },
                      { label: m.mcm_boost_total(), value: m.boost_days({ count: String(boost.totalDays) }) },
                      { label: m.mcm_boost_periods(), value: String(boost.periodCount) },
                    ])}
                    {#if boost.periods.length > 0}
                      <ul class="mt-3 flex flex-col gap-1 border-t border-outline-variant pt-3 text-xs text-on-surface-variant">
                        {#each boost.periods as period (period.start)}
                          <li class="flex justify-between gap-2">
                            <span>{formatDateTime(period.start)} → {period.end ? formatDateTime(period.end) : m.mcm_boost_ongoing()}</span>
                            <span class="shrink-0 font-medium text-on-surface">{m.boost_days({ count: String(period.days) })}</span>
                          </li>
                        {/each}
                      </ul>
                    {/if}
                  </SectionCard>
                {/if}

                <!-- Verifications : trace partagee entre moderateurs pour ne pas
                     redemander ce qu'un collegue a deja lance. -->
                <SectionCard title={m.mcm_verif_history_title()} description={m.mcm_verif_history_count({ count: verificationCount })}>
                  {#if verificationEntries.length === 0}
                    <p class="text-sm text-on-surface-variant">{m.mcm_verif_history_empty()}</p>
                  {:else}
                    {@render facts([
                      { label: m.mcm_verif_last_request(), value: formatVerificationDate(verifications?.lastRequestedAt) },
                      { label: m.mcm_verif_last_verified(), value: formatVerificationDate(verifications?.lastVerifiedAt) },
                    ])}
                    <ul class="mt-4 space-y-2">
                      {#each verificationEntries as entry (entry.id)}
                        <li class="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-container px-3 py-2.5">
                          <div class="min-w-0">
                            <p class="text-sm text-on-surface">{m.mcm_verif_requested_on({ date: formatVerificationDate(entry.requestedAt) })}</p>
                            {#if entry.verifiedAt}
                              <p class="text-xs text-on-surface-variant">{m.mcm_verif_verified_on({ date: formatVerificationDate(entry.verifiedAt) })}</p>
                            {/if}
                          </div>
                          <span class="badge {VERIFICATION_STATUS_STYLES[entry.status] ?? VERIFICATION_STATUS_STYLES.EXPIRED}">{verificationStatusLabel(entry.status)}</span>
                        </li>
                      {/each}
                    </ul>
                  {/if}
                </SectionCard>

                {#if caseData?.profile?.staffGrade}
                  <SectionCard title={m.mcm_staff_status()}>
                    {@render facts([
                      { label: m.mcm_current_grade(), value: caseData.profile.staffGrade },
                      { label: m.mcm_tutor_status(), value: caseData.profile.isTutor ? m.mcm_tutor_yes() : m.mcm_tutor_no() },
                    ])}
                  </SectionCard>
                {/if}

                <div class="md:col-span-2">
                  <SectionCard title={m.mcm_roles_count({ count: caseData?.roles.length })}>
                    {#if caseData?.roles.length}
                      <div class="flex flex-wrap gap-1.5">
                        {#each caseData.roles as role, ri (ri)}
                          {@render roleChip(role)}
                        {/each}
                      </div>
                    {:else}
                      <p class="text-sm text-on-surface-variant">{m.mcm_no_role()}</p>
                    {/if}
                  </SectionCard>
                </div>

                <div class="md:col-span-2">
                  <SectionCard title={m.mcm_identity_history()} description={m.mcm_identity_history_desc()}>
                    <!-- Filtres -->
                    <div class="mb-4 flex flex-wrap items-center gap-1.5 border-b border-outline-variant pb-3">
                      {#each [
                        { id: 'all', label: m.mcm_history_all(), icon: 'history', count: historyCounts.all },
                        { id: 'username', label: m.mcm_history_username(), icon: 'user', count: historyCounts.username },
                        { id: 'displayName', label: m.mcm_history_displayName(), icon: 'badge-check', count: historyCounts.displayName },
                        { id: 'avatar', label: m.mcm_history_avatar(), icon: 'image', count: historyCounts.avatar },
                        { id: 'bio', label: m.mcm_history_bio(), icon: 'align-left', count: historyCounts.bio },
                        { id: 'tag', label: m.mcm_history_tag(), icon: 'tag', count: historyCounts.tag },
                        { id: 'pronouns', label: m.mcm_history_pronouns(), icon: 'heart', count: historyCounts.pronouns },
                      ] as filter (filter.id)}
                        <button
                          type="button"
                          class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors {historyFilter === filter.id ? 'bg-primary text-on-primary' : 'bg-surface-container text-on-surface hover:bg-surface-container-high'}"
                          onclick={() => (historyFilter = filter.id)}
                        >
                          <Papicon icon={filter.icon} size={12} />
                          <span>{filter.label}</span>
                          {#if filter.count > 0}
                            <span class="rounded-full px-1.5 py-0.2 text-2xs {historyFilter === filter.id ? 'bg-white/20 text-white' : 'bg-surface-container-high text-on-surface-variant'}">{filter.count}</span>
                          {/if}
                        </button>
                      {/each}
                    </div>

                    {#if filteredHistory.length === 0}
                      <EmptyState
                        icon="history"
                        title={m.mcm_history_empty()}
                        description={m.mcm_history_empty_desc()}
                        reason={historyFilter === 'all' ? 'accumulating' : 'nothing-matches'}
                      />
                    {:else}
                      <ul class="space-y-3">
                        {#each filteredHistory as item (item.id)}
                          <li class="flex flex-col gap-2 rounded-xl border border-outline-variant bg-surface-container-low p-3 sm:flex-row sm:items-center sm:justify-between">
                            <div class="flex items-start gap-3 min-w-0 flex-1">
                              <span class="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant">
                                <Papicon icon={historyFieldIcon(item.field)} size={14} />
                              </span>
                              <div class="min-w-0 flex-1">
                                <div class="flex items-center gap-2">
                                  <span class="text-xs font-semibold text-on-surface-variant">{historyFieldLabel(item.field)}</span>
                                  <span class="text-2xs text-on-surface-variant">·</span>
                                  <time class="text-xs text-on-surface-variant" datetime={item.recordedAt}>{formatDateTime(item.recordedAt)}</time>
                                </div>
                                <div class="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-on-surface">
                                  {#if item.field === 'avatar'}
                                    <div class="flex items-center gap-3">
                                      {#if item.oldValue}
                                        <div class="flex flex-col items-center gap-1">
                                          <img src={item.oldValue} alt="" class="h-10 w-10 rounded-full border border-outline-variant object-cover" />
                                          <span class="text-2xs text-on-surface-variant">{m.mcm_history_old_value()}</span>
                                        </div>
                                      {:else}
                                        <span class="text-xs italic text-on-surface-variant">{m.mcm_history_old_value()} : —</span>
                                      {/if}
                                      <Papicon icon="arrow-right" size={14} class="text-on-surface-variant shrink-0" />
                                      {#if item.newValue}
                                        <div class="flex flex-col items-center gap-1">
                                          <img src={item.newValue} alt="" class="h-10 w-10 rounded-full border border-primary/40 object-cover" />
                                          <span class="text-2xs text-primary font-medium">{m.mcm_history_new_value()}</span>
                                        </div>
                                      {:else}
                                        <span class="text-xs italic text-on-surface-variant">{m.mcm_history_new_value()} : —</span>
                                      {/if}
                                    </div>
                                  {:else if item.field === 'username'}
                                    <span class="line-through text-on-surface-variant">@{item.oldValue ?? '—'}</span>
                                    <Papicon icon="arrow-right" size={12} class="text-on-surface-variant shrink-0" />
                                    <span class="font-medium text-primary">@{item.newValue ?? '—'}</span>
                                  {:else if item.field === 'bio'}
                                    <div class="w-full space-y-1">
                                      {#if item.oldValue}
                                        <p class="text-xs text-on-surface-variant line-through italic">« {item.oldValue} »</p>
                                      {/if}
                                      {#if item.newValue}
                                        <p class="text-xs text-on-surface font-medium italic">« {item.newValue} »</p>
                                      {/if}
                                    </div>
                                  {:else if item.field === 'tag'}
                                    <span class="inline-flex items-center gap-1 rounded bg-surface-container px-2 py-0.5 text-xs text-on-surface-variant line-through">{item.oldValue ?? '—'}</span>
                                    <Papicon icon="arrow-right" size={12} class="text-on-surface-variant shrink-0" />
                                    <span class="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">{item.newValue ?? '—'}</span>
                                  {:else if item.field === 'pronouns'}
                                    <span class="inline-flex rounded-full bg-surface-container px-2.5 py-0.5 text-xs text-on-surface-variant line-through">{item.oldValue ?? '—'}</span>
                                    <Papicon icon="arrow-right" size={12} class="text-on-surface-variant shrink-0" />
                                    <span class="inline-flex rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">{item.newValue ?? '—'}</span>
                                  {:else}
                                    <span class="line-through text-on-surface-variant">{item.oldValue ?? '—'}</span>
                                    <Papicon icon="arrow-right" size={12} class="text-on-surface-variant shrink-0" />
                                    <span class="font-medium text-primary">{item.newValue ?? '—'}</span>
                                  {/if}
                                </div>
                              </div>
                            </div>
                          </li>
                        {/each}
                      </ul>
                    {/if}
                  </SectionCard>
                </div>
              </div>

            {:else if activeTab === 'activite'}
              <section class="section-card p-5">
                <dl class="mc-kpis mc-kpis--3">
                  <div>
                    <dt><Papicon icon="message-square" size={13} />{m.mcm_messages()}</dt>
                    <dd class="tabular-nums">{(caseData?.profile?.messageCount ?? 0).toLocaleString(dateLocale())}</dd>
                  </div>
                  <div>
                    <dt><Papicon icon="mic" size={13} />{m.mcm_voice_time()}</dt>
                    <dd>{formatDurationFromSeconds(caseData?.profile?.voiceTimeSeconds)}</dd>
                  </div>
                  <div>
                    <dt><Papicon icon="eye" size={13} />{m.mcm_last_activity()}</dt>
                    <dd>{formatDateShort(caseData?.profile?.lastSeenAt)}</dd>
                  </div>
                </dl>
              </section>
              <!-- La carte lit le serveur sélectionné : masquée quand le dossier porte sur un autre. -->
              {#if userId && (!caseGuildId || caseGuildId === authStore.selectedGuildId)}
                <MemberReputationCard {userId} userName={displayName || userId} onLeave={() => onClose(new MouseEvent('click'))} />
              {/if}
              <SectionCard title={m.mcm_by_channel()}>
                {#if caseData?.messagesByChannel?.length}
                  {@const max = Math.max(...caseData.messagesByChannel.map((c) => c.count), 1)}
                  <ul class="space-y-3">
                    {#each caseData.messagesByChannel as channel, ci (ci)}
                      <li>
                        <button type="button" class="mc-bar-row" onclick={() => channelDetailsModal.show(channel.channelId, channel.channelName)} title={m.mcm_open_channel_details()}>
                          <span class="flex items-center justify-between gap-3 text-sm">
                            <span class="truncate text-on-surface">#{channel.channelName}</span>
                            <span class="shrink-0 tabular-nums text-on-surface-variant">{channel.count.toLocaleString(dateLocale())}</span>
                          </span>
                          <span class="mc-bar"><span style="width: {(channel.count / max) * 100}%"></span></span>
                        </button>
                      </li>
                    {/each}
                  </ul>
                {:else}
                  <p class="text-sm text-on-surface-variant">{m.mcm_no_recent_message()}</p>
                {/if}
              </SectionCard>

            {:else if activeTab === 'analytics'}
              {#if analyticsLoading}
                <div class="grid gap-4 lg:grid-cols-2">
                  <div class="section-card h-64 animate-pulse"></div>
                  <div class="section-card h-64 animate-pulse"></div>
                </div>
              {:else if hasTrend}
                <div class="grid gap-4 lg:grid-cols-2">
                  {#each memberMetrics as metric (metric.id)}
                    <SectionCard title={metric.id === 'messages' ? m.mcm_message_volume() : m.mcm_voice_activity()} description={metric.id === 'messages' ? m.mcm_last_30_days() : m.mcm_minutes_per_day()}>
                      {#snippet actions()}
                        <span class="text-right">
                          <span class="block text-lg font-semibold tabular-nums text-on-surface">{metric.value}</span>
                          {#if metric.delta !== null && metric.delta !== undefined}
                            <span class="block text-xs {metric.delta >= 0 ? 'text-success' : 'text-error'}">{metric.delta >= 0 ? '+' : ''}{Math.round(metric.delta)} %</span>
                          {/if}
                        </span>
                      {/snippet}
                      <TimeSeriesChart
                        labels={trendLabels}
                        mode="line"
                        main={{ label: metric.label, color: metric.color, values: metric.daily }}
                        previous={{ label: m.anx_trend_previous(), values: metric.prevDaily }}
                        format={metric.format}
                        height={200}
                      />
                    </SectionCard>
                  {/each}
                </div>
              {:else}
                {@render quietEmpty('bar-chart-2', m.mcm_no_analytics(), m.mcm_no_analytics_desc())}
              {/if}

            {:else if activeTab === 'contenu' && userId}
              <MemberContentPanel {userId} />

            {:else if activeTab === 'messages'}
              <div class="mc-toolbar">
                <div class="mc-search relative">
                  <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
                  <input type="search" class="input" style="padding-left: 2.25rem;" placeholder={m.mcm_search_messages()} aria-label={m.mcm_search_messages()} bind:value={messageQuery} oninput={() => { messageOffset = 0; }} />
                </div>
                {@render toolbarSelect(messageChannelId, (v) => { messageChannelId = v; messageOffset = 0; }, [
                  { value: '', label: m.mcm_all_channels() },
                  ...messagesChannels.map((c) => ({ value: c.channelId, label: `#${c.channelName} (${c.count})` })),
                ], m.mcm_all_channels())}
                <label class="mc-date">
                  <span>{m.mcm_date_from()}</span>
                  <input type="date" class="input" bind:value={messageFrom} onchange={() => { messageOffset = 0; }} />
                </label>
                <label class="mc-date">
                  <span>{m.mcm_date_to()}</span>
                  <input type="date" class="input" bind:value={messageTo} onchange={() => { messageOffset = 0; }} />
                </label>
                <label class="inline-flex cursor-pointer select-none items-center gap-2 text-sm text-on-surface-variant">
                  <input type="checkbox" class="h-4 w-4 accent-[var(--primary-color)]" bind:checked={messageIncludeDeleted} onchange={() => { messageOffset = 0; }} />
                  {m.mcm_show_deleted()}
                </label>
              </div>

              {#if messagesLoading}
                <div class="section-card divide-y divide-outline-variant overflow-hidden" aria-busy="true">
                  {#each Array(4) as _}
                    <div class="space-y-2 px-5 py-4">
                      <div class="h-3 w-1/4 animate-pulse rounded bg-surface-container-high"></div>
                      <div class="h-3 w-5/6 animate-pulse rounded bg-surface-container-high"></div>
                    </div>
                  {/each}
                </div>
              {:else if messagesList.length === 0}
                <div class="section-card">
                  <EmptyState icon="message-square" title={m.mcm_no_message_found()} description={m.mcm_no_message_found_desc()} actionLabel={m.mcx_clear_filters()} actionIcon="rotate-ccw" onAction={() => { messageQuery = ''; messageChannelId = ''; messageFrom = ''; messageTo = ''; messageIncludeDeleted = true; messageOffset = 0; }} />
                </div>
              {:else}
                <ul class="section-card divide-y divide-outline-variant overflow-hidden">
                  {#each messagesList as msg (msg.id)}
                    {@const prepared = toLoggedMessageView(
                      {
                        id: msg.id,
                        authorId: userId,
                        authorName: displayName,
                        authorAvatar: caseData?.profile?.avatarUrl ?? null,
                        isBot: Boolean(caseData?.profile?.bot),
                        content: msg.content || '',
                        createdAt: msg.createdAt,
                        editedAt: msg.editedAt,
                        attachments: Array.isArray(msg.attachments) ? msg.attachments : null,
                      },
                      {
                        roles: dashboardStore.state.discordRoles,
                        channels: dashboardStore.state.discordChannels,
                        userName: mentionName,
                      },
                    )}
                    <li class="px-5 py-4 space-y-2 {msg.deletedAt ? 'bg-error/5' : ''}">
                      <div class="flex flex-wrap items-center justify-between gap-2">
                        <div class="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
                          <span class="font-medium text-primary">#{msg.channelName}</span>
                          {#if msg.deletedAt}
                            <span class="badge badge-danger" title={m.mcm_deleted_on({ date: formatDateTime(msg.deletedAt) })}>{m.mcm_deleted()}</span>
                          {/if}
                        </div>
                        {#if !msg.deletedAt}
                          <Button size="sm" variant="ghost" icon="arrow-up-right" aria-label={m.mcx_open_in_discord()} title={m.mcx_open_in_discord()} href="https://discord.com/channels/{authStore.selectedGuildId}/{msg.channelId}/{msg.messageId}" target="_blank" />
                        {/if}
                      </div>
                      <DiscordScope class="mcm-discord-message" entities={prepared.entities}>
                        <Message message={prepared.view} onMentionClick={openMention} />
                      </DiscordScope>
                      {#if !msg.content && !(Array.isArray(msg.attachments) && msg.attachments.length > 0)}
                        <p class="text-xs italic text-on-surface-variant">
                          {msg.hasAttachment ? m.mcm_empty_with_attachments() : m.mcm_empty_content()}
                        </p>
                      {/if}
                    </li>
                  {/each}
                </ul>
                {#if messageOffset > 0 || messagesHasMore}
                  <div class="flex items-center justify-between gap-3">
                    <span class="text-xs text-on-surface-variant">
                      {m.mcm_pagination_range({ from: messageOffset + 1, to: messageOffset + messagesList.length, total: formatMessageSearchTotal({ total: messagesTotalCount, totalCapped: messagesTotalCapped }) })}
                    </span>
                    <div class="flex items-center gap-1">
                      <Button size="sm" icon="chevron-left" aria-label={m.mcx_previous()} disabled={messageOffset === 0} onclick={() => { messageOffset = Math.max(0, messageOffset - messageLimit); }} />
                      <Button size="sm" icon="chevron-right" aria-label={m.mcx_next()} disabled={!messagesHasMore} onclick={() => { messageOffset = messageOffset + messageLimit; }} />
                    </div>
                  </div>
                {/if}
              {/if}

            {:else if activeTab === 'logs'}
              <!-- Meme barre que l'onglet Messages, appliquee ici cote client :
                   les logs sont deja tous charges. -->
              <div class="mc-toolbar">
                <div class="mc-search relative">
                  <span class="pointer-events-none absolute inset-y-0 left-3 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
                  <input type="search" class="input" style="padding-left: 2.25rem;" placeholder={m.mcm_search_logs()} aria-label={m.mcm_search_logs()} bind:value={logQuery} />
                </div>
                {@render toolbarSelect(logModule, (v) => (logModule = v), [{ value: '', label: m.mcm_all_modules() }, ...logModules.map((x) => ({ value: String(x), label: String(x) }))], m.mcm_all_modules())}
                {@render toolbarSelect(logSource, (v) => (logSource = v), [{ value: '', label: m.mcm_all_sources() }, ...logSources.map((x) => ({ value: String(x), label: String(x) }))], m.mcm_all_sources())}
                <label class="mc-date"><span>{m.mcm_date_from()}</span><input type="date" class="input" bind:value={logFrom} /></label>
                <label class="mc-date"><span>{m.mcm_date_to()}</span><input type="date" class="input" bind:value={logTo} /></label>
                {@render toolbarSelect(logOrder, (v) => (logOrder = v as 'asc' | 'desc'), [{ value: 'desc', label: m.mcm_sort_newest() }, { value: 'asc', label: m.mcm_sort_oldest() }], m.mcm_sort_newest())}
              </div>
              <p class="text-xs text-on-surface-variant">{m.mcm_logs_shown({ shown: filteredLogs.length, total: caseData?.logs?.length ?? 0 })}</p>

              {#if filteredLogs.length === 0}
                <div>
                  {#if (caseData?.logs?.length ?? 0) === 0}
                    {@render quietEmpty('history', m.mcm_no_log())}
                  {:else}
                    <div class="section-card"><EmptyState icon="search" title={m.mcm_no_log_match()} actionLabel={m.mcx_clear_filters()} actionIcon="rotate-ccw" onAction={() => { logQuery = ''; logModule = ''; logSource = ''; logFrom = ''; logTo = ''; }} /></div>
                  {/if}
                </div>
              {:else}
                <ol class="section-card mc-timeline">
                  {#each filteredLogs as log, i (i)}
                    <li class="mc-event">
                      <span class="mc-event__dot" aria-hidden="true"></span>
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                          <p class="text-sm font-medium text-on-surface">{log.action}</p>
                          <time class="text-xs tabular-nums text-on-surface-variant" datetime={log.dateIso}>{formatDateTime(log.dateIso)}</time>
                        </div>
                        <p class="text-xs text-on-surface-variant">{log.module} · {log.source}</p>
                        {#if log.details}
                          <div class="mt-2 rounded-lg bg-surface-container px-3 py-2.5">
                            <LogDetails details={log.details} channelId={log.channelId} userNames={logUserNames} showChannel />
                          </div>
                        {/if}
                      </div>
                    </li>
                  {/each}
                </ol>
              {/if}

            {:else if activeTab === 'sanctions'}
              {#if crossServer?.enabled && crossServer.total > 0}
                <SectionCard
                  icon="globe"
                  title={m.mcm_cross_server_record()}
                  description="{crossServer.total > 1 ? m.mcm_cross_server_count_other({ count: crossServer.total }) : m.mcm_cross_server_count_one({ count: crossServer.total })} {crossServer.serverCount > 1 ? m.mcm_cross_server_on_other({ count: crossServer.serverCount }) : m.mcm_cross_server_on_one({ count: crossServer.serverCount })}"
                  flush
                >
                  {#snippet actions()}
                    <div class="hidden flex-wrap justify-end gap-1.5 md:flex">
                      {#each crossServerBreakdown as [type, count] (type)}
                        <span class="badge badge-neutral"><span class="h-1.5 w-1.5 rounded-full {getSanctionTypeStyle(type).dot}"></span>{formatTypeLabel(type)} {count}</span>
                      {/each}
                    </div>
                  {/snippet}
                  <ul class="divide-y divide-outline-variant">
                    {#each crossServer.recent as entry, i (i)}
                      {@const style = getSanctionTypeStyle(entry.type)}
                      <li class="flex items-center gap-3 px-5 py-3">
                        <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg {style.tile}"><Papicon icon={style.icon} size={15} /></span>
                        <div class="min-w-0 flex-1">
                          <p class="text-sm text-on-surface">
                            <span class="font-medium">{formatTypeLabel(entry.type)}</span>
                            {#if entry.durationSeconds}<span class="text-on-surface-variant"> · {formatDurationFromSeconds(entry.durationSeconds)}</span>{/if}
                          </p>
                          {#if entry.reason?.trim()}<p class="truncate text-xs text-on-surface-variant" title={entry.reason}>{entry.reason}</p>{/if}
                          <p class="truncate text-xs text-on-surface-variant" title={entry.guildName}>{entry.guildName}</p>
                        </div>
                        <span class="badge {entry.status === 'ACTIVE' ? 'badge-danger' : 'badge-success'}">{getSanctionStatusLabel(entry.status)}</span>
                        <span class="hidden w-20 shrink-0 text-right text-xs text-on-surface-variant sm:block">{formatRelative(entry.createdAt)}</span>
                      </li>
                    {/each}
                  </ul>
                  <div class="flex items-center justify-between gap-3 border-t border-outline-variant px-5 py-2.5 text-xs text-on-surface-variant">
                    <span class="inline-flex items-center gap-1.5"><Papicon icon="lock" size={12} />{m.mcm_same_instance()}</span>
                    {#if crossServer.total > crossServer.recent.length}
                      <span>{crossServer.total - crossServer.recent.length > 1 ? m.mcm_cross_server_more_other({ count: crossServer.total - crossServer.recent.length }) : m.mcm_cross_server_more_one({ count: crossServer.total - crossServer.recent.length })}</span>
                    {/if}
                  </div>
                </SectionCard>
              {/if}

              {#if sanctions.length === 0}
                {@render quietEmpty('check-circle', m.mcm_clean_record())}
              {:else}
                <div class="section-card overflow-hidden">
                  <div class="overflow-x-auto">
                    <table class="mc-table">
                      <thead>
                        <tr>
                          <th scope="col">{m.mcm_col_date()}</th>
                          <th scope="col">{m.mcm_col_action()}</th>
                          <th scope="col">{m.mcm_col_status()}</th>
                          <th scope="col">{m.mcm_col_reason()}</th>
                          <th scope="col"><span class="sr-only">{m.mcm_col_report()}</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {#each sanctions as sanction (sanction.id)}
                          {@const style = getSanctionTypeStyle(sanction.type)}
                          {@const hasReport = [...(dashboardStore.state.sanctionReports || []), ...(caseData?.sanctionReports || [])].some((r) => r.sanctionId === sanction.id)}
                          <tr>
                            <td class="whitespace-nowrap text-on-surface-variant">{formatDateShort(sanction.createdAt)}</td>
                            <td>
                              <span class="inline-flex items-center gap-2">
                                <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg {style.tile}"><Papicon icon={style.icon} size={13} /></span>
                                <span>
                                  <span class="block font-medium text-on-surface">{formatTypeLabel(sanction.type, sanction.weight)}</span>
                                  <span class="block text-xs text-on-surface-variant">{m.mcm_by_moderator({ moderator: sanction.moderatorTag })}</span>
                                </span>
                              </span>
                            </td>
                            <td><span class="badge {sanction.status === 'ACTIVE' ? 'badge-danger' : 'badge-success'}">{getSanctionStatusLabel(sanction.status)}</span></td>
                            <td class="max-w-xs"><span class="line-clamp-2 text-on-surface-variant" title={sanction.reason}>{sanction.reason}</span></td>
                            <td class="whitespace-nowrap text-right">
                              {#if hasReport}
                                <Button size="sm" icon="file-text" onclick={() => (viewingReportSanctionId = sanction.id)}>{m.mcx_report()}</Button>
                              {:else}
                                <span class="text-xs text-on-surface-variant">{m.mcm_no_report()}</span>
                              {/if}
                            </td>
                          </tr>
                        {/each}
                      </tbody>
                    </table>
                  </div>
                </div>
              {/if}

            {:else if activeTab === 'invites'}
              {@const created = caseData?.createdInvites ?? []}
              <div class="grid gap-4 md:grid-cols-2">
                <SectionCard title={m.mcm_invite_source()}>
                  <dl class="mc-facts">
                    <div><dt>{m.mcm_code_used()}</dt><dd>{@render inviteCode()}</dd></div>
                    <div><dt>{m.mcm_creator()}</dt><dd>{@render inviter(true)}</dd></div>
                    <div><dt>{m.mcm_use_date()}</dt><dd>{formatDateTime(caseData?.invite?.joinedAt ?? caseData?.profile?.guildJoinedAt)}</dd></div>
                  </dl>
                </SectionCard>
                <SectionCard title={m.mcm_server_moves()}>
                  {@render facts([
                    { label: m.mcm_last_join(), value: formatDateTime(caseData?.profile?.guildJoinedAt) },
                    { label: m.mcm_last_leave_row(), value: formatDateTime(caseData?.profile?.guildLeftAt) },
                    { label: m.mcm_first_observation(), value: formatDateTime(caseData?.profile?.firstSeenAt) },
                  ])}
                </SectionCard>
              </div>
              <SectionCard
                title={m.mcm_created_invites()}
                description={created.length ? m.mcm_created_invites_desc({ count: created.reduce((n, i) => n + i.joined, 0), left: created.reduce((n, i) => n + i.left, 0) }) : ''}
                flush={created.length > 0}
              >
                {#if created.length}
                  <div class="overflow-x-auto">
                    <table class="w-full min-w-[640px] text-sm">
                      <thead>
                        <tr class="text-left text-xs font-medium text-on-surface-variant border-b border-outline-variant/10">
                          <th class="px-4 py-3">{m.iv_col_code()}</th>
                          <th class="px-4 py-3">{m.iv_col_source()}</th>
                          <th class="px-4 py-3">{m.iv_col_status()}</th>
                          <th class="px-4 py-3 text-right">{m.iv_col_joins()}</th>
                          <th class="px-4 py-3 text-right">{m.mcm_col_left()}</th>
                          <th class="px-4 py-3 text-right">{m.iv_col_uses()}</th>
                          <th class="px-4 py-3">{m.iv_col_creation()}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {#each created as inv (inv.code)}
                          {@const expired = !!inv.expiresAt && new Date(inv.expiresAt).getTime() < Date.now()}
                          <tr class="border-b border-outline-variant/5 last:border-0">
                            <td class="px-4 py-3">
                              <button type="button" class="mc-code" onclick={() => inviteDetailsModal.show(inv.code)} title={m.mcm_open_invites_view()}>{inv.code}</button>
                            </td>
                            <td class="px-4 py-3 text-on-surface-variant">{inv.sourceLabel || '-'}</td>
                            <td class="px-4 py-3 text-on-surface-variant">
                              {inv.isDeleted ? m.iv_status_deleted() : inv.isSuspended ? m.iv_status_suspended() : expired ? m.iv_status_expired() : m.iv_status_active()}
                            </td>
                            <td class="px-4 py-3 text-right font-semibold text-success">{inv.joined}</td>
                            <td class="px-4 py-3 text-right text-on-surface-variant">{inv.left}</td>
                            <td class="px-4 py-3 text-right text-on-surface-variant">{inv.uses}</td>
                            <td class="px-4 py-3 text-on-surface-variant">{formatDateShort(inv.createdAt)}</td>
                          </tr>
                        {/each}
                      </tbody>
                    </table>
                  </div>
                {:else}
                  <p class="text-sm text-on-surface-variant">{m.mcm_no_created_invite()}</p>
                {/if}
              </SectionCard>

            {:else if activeTab === 'connexions'}
              <SectionCard title={m.mcm_interaction_graph()} description={m.mcm_top_contacts({ count: (caseData?.interactionGraph?.nodes?.length ?? 1) - 1 })} flush>
                <div class="h-[480px] w-full">
                  <InteractionTree nodes={caseData?.interactionGraph?.nodes || []} edges={caseData?.interactionGraph?.edges || []} onSelectNode={onSelectUser} />
                </div>
              </SectionCard>
              {#if caseData?.connections.length}
                <div class="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {#each caseData.connections as connection, i (i)}
                    <div class="section-card flex items-center gap-3 p-4">
                      <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-container text-on-surface-variant"><Papicon icon={getConnectionIcon(connection.type)} size={16} /></span>
                      <span class="min-w-0">
                        <span class="block truncate text-sm font-medium text-on-surface">{connection.name}</span>
                        <span class="block text-xs text-on-surface-variant">{connection.type}</span>
                      </span>
                    </div>
                  {/each}
                </div>
              {:else if (caseData?.interactionGraph?.nodes || []).length === 0}
                {@render quietEmpty('link-2', m.mcm_no_external_link())}
              {/if}

            {:else if activeTab === 'candidatures'}
              {#each (caseData?.candidatures || []) as cand, i (i)}
                <SectionCard title={formatDateShort(cand.createdAt)}>
                  {#snippet actions()}
                    <span class="badge {cand.status === 'APPROVED' ? 'badge-success' : 'badge-danger'}">{cand.status}</span>
                  {/snippet}
                  {#if cand.oralResult}
                    {@render facts([{ label: m.mcm_oral_result(), value: cand.oralResult }])}
                  {/if}
                  {#if cand.notes}
                    <p class="mt-3 rounded-lg bg-surface-container px-4 py-3 text-sm leading-relaxed text-on-surface-variant">{cand.notes}</p>
                  {/if}
                </SectionCard>
              {:else}
                <div class="section-card"><EmptyState icon="user-check" title={m.mcm_no_candidature()} actionLabel={m.mcx_see_recruitment()} actionIcon="arrow-right" actionHref="/recruitment" /></div>
              {/each}

            {:else if activeTab === 'linked_accounts'}
              {#if crossServerLinks?.enabled && crossServerLinkSuggestions.length > 0}
                <SectionCard
                  icon="globe"
                  title={m.mcm_xlink_title()}
                  description="{crossServerLinkSuggestions.length > 1 ? m.mcm_xlink_count_other({ count: crossServerLinkSuggestions.length }) : m.mcm_xlink_count_one({ count: crossServerLinkSuggestions.length })} {crossServerLinks.serverCount > 1 ? m.mcm_xlink_on_other({ count: crossServerLinks.serverCount }) : m.mcm_xlink_on_one({ count: crossServerLinks.serverCount })}"
                  flush
                >
                  <ul class="divide-y divide-outline-variant">
                    {#each crossServerLinkSuggestions as suggestion (suggestion.userId)}
                      <li class="flex flex-wrap items-center gap-3 px-5 py-3.5">
                        <img src={memberAvatarSrc(suggestion.avatarUrl, suggestion.userTag, suggestion.userId)} alt="" class="h-9 w-9 shrink-0 rounded-full object-cover" />
                        <div class="min-w-0 flex-1">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="truncate text-sm font-medium text-on-surface">{suggestion.userTag ?? m.mcm_xlink_unknown_user({ id: suggestion.userId })}</span>
                            <MemberTag userId={suggestion.userId} />
                            <span class="badge badge-neutral">{suggestion.serverCount > 1 ? m.mcm_xlink_servers_other({ count: suggestion.serverCount }) : m.mcm_xlink_servers_one({ count: suggestion.serverCount })}</span>
                            {#if !suggestion.presentOnGuild}<span class="badge badge-neutral">{m.mcm_xlink_absent()}</span>{/if}
                          </div>
                          <div class="mt-1 flex flex-wrap items-center gap-1.5">
                            {#each suggestion.guilds as guild, gi (gi)}
                              <span class="badge {guild.status === 'VALIDATED' ? 'badge-success' : 'badge-warning'}" title={guild.reason ?? ''}>
                                <span class="max-w-[14rem] truncate">{guild.guildName}</span>
                                <span class="opacity-70">· {guild.type === 'MANUAL' ? m.mcm_xlink_manual() : m.mcm_xlink_automatic()}</span>
                              </span>
                            {/each}
                          </div>
                        </div>
                        <div class="flex shrink-0 items-center gap-2">
                          <span class="badge badge-neutral" title={m.mcm_xlink_score_hint()}>{m.mcm_xlink_score({ score: suggestion.score })}</span>
                          {#if suggestion.alreadyLinkedHere}
                            <span class="badge badge-success"><Papicon icon="check" size={11} />{m.mcm_xlink_already_linked()}</span>
                          {:else if canModerateMembers}
                            <Button size="sm" variant="primary" loading={applyingSuggestionId === suggestion.userId} disabled={applyingSuggestionId !== null && applyingSuggestionId !== suggestion.userId} onclick={() => handleApplySuggestedLink(suggestion)}>{m.mcm_xlink_apply()}</Button>
                          {/if}
                        </div>
                      </li>
                    {/each}
                  </ul>
                  <div class="flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant px-5 py-2.5 text-xs text-on-surface-variant">
                    <span class="inline-flex items-center gap-1.5"><Papicon icon="lock" size={12} />{m.mcm_same_instance()}</span>
                    <span>{m.mcm_xlink_footer_hint()}</span>
                  </div>
                </SectionCard>
              {/if}

              {#if canModerateMembers}
                <SectionCard icon="link-2" title={m.mcm_link_account_manually()}>
                  <div class="grid gap-4 md:grid-cols-2">
                    <Field label={m.mcm_target_account_id()} required>
                      {#snippet children(id)}
                        <input {id} class="input" placeholder="123456789012345678" bind:value={targetAccountId} />
                      {/snippet}
                    </Field>
                    <Field label={m.mcm_link_reason_label()}>
                      {#snippet children(id)}
                        <input {id} class="input" placeholder={m.mcm_link_reason_placeholder()} bind:value={linkReason} />
                      {/snippet}
                    </Field>
                  </div>
                  {#if linkFeedback}
                    <p class="mt-3 text-sm {linkIsError ? 'text-error' : 'text-success'}">{linkFeedback}</p>
                  {/if}
                  <div class="mt-4 flex justify-end">
                    <Button variant="primary" icon="link-2" loading={linkBusy} disabled={!targetAccountId} disabledReason={m.mcm_error_id_required()} onclick={handleLinkAccount}>{m.mcm_link_accounts()}</Button>
                  </div>
                </SectionCard>
              {/if}

              {#if (caseData?.linkedAccounts || []).length > 0}
                <div class="grid gap-3 md:grid-cols-2">
                  {#each caseData?.linkedAccounts || [] as link, li (li)}
                    <div class="section-card flex items-center gap-3 p-4">
                      <img src={memberAvatarSrc(link.avatarUrl, link.userTag, link.userId)} alt="" class="h-10 w-10 shrink-0 rounded-full object-cover" />
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-2">
                          <span class="truncate text-sm font-medium text-on-surface">{link.userTag}</span>
                          <MemberTag userId={link.userId} />
                          <span class="badge {link.status === 'VALIDATED' ? 'badge-success' : 'badge-warning'}">{link.status}</span>
                        </div>
                        <p class="text-xs text-on-surface-variant">{link.type} · {link.userId}</p>
                      </div>
                      {#if dashboardStore.state.access.level === 'admin' && canModerateMembers}
                        <Button size="sm" variant="ghost" icon="trash-2" aria-label={m.mcm_unlink_account()} title={m.mcm_unlink_account()} loading={unlinkingAccountId === link.userId} onclick={() => handleUnlinkAccount(link.userId)} />
                      {/if}
                    </div>
                  {/each}
                </div>
              {:else}
                {@render quietEmpty('user-plus', m.mcm_no_linked_account())}
              {/if}

            {:else if activeTab === 'notes'}
              <SectionCard title={m.mcm_mod_notes()} description={m.mcm_mod_notes_desc()}>
                {#snippet actions()}
                  {#if canModerateMembers}
                    <Button size="sm" variant="primary" icon="edit-3" onclick={editNote}>{moderatorNote ? m.fiche_note_edit() : m.fiche_note_add()}</Button>
                  {/if}
                {/snippet}
                {#if moderatorNote}
                  <p class="whitespace-pre-wrap text-sm leading-relaxed text-on-surface">{moderatorNote}</p>
                {:else}
                  <p class="text-sm text-on-surface-variant">{m.fiche_note_empty()}</p>
                {/if}
              </SectionCard>
            {:else if activeTab === 'wellbeing' && userId}
              <MemberWellbeingPanel {userId} userName={displayName} canWrite={wellbeingCanWrite} />
            {/if}
          </div>

      {/if}
</FicheShell>

<Modal
  aboveCase
  open={open && pendingAction !== null}
  onClose={() => (pendingAction = null)}
  title={pendingText.title}
>
  <div class="space-y-4">
    <FilterPills
      label={m.mcm_mod_actions()}
      options={(['WARN', 'TIMEOUT', 'KICK', 'BAN'] as const).map((value) => ({ value, label: actionLabels[value]() }))}
      value={pendingAction ?? 'WARN'}
      onchange={(value) => (pendingAction = value)}
    />
    <Field label={m.mcm_sanction_reason()} id="mod-reason">
      {#snippet children(id)}
        <textarea {id} class="input resize-none" rows="3" placeholder={m.mcm_reason_placeholder()} bind:value={actionReason}></textarea>
      {/snippet}
    </Field>
    {#if pendingAction === 'TIMEOUT'}
      <Field label={m.mcm_duration_timeout()}>
        {#snippet children(id)}
          <select {id} class="input" bind:value={actionDuration}>
            <option value="30m">{m.mcm_duration_30m()}</option>
            <option value="1h">{m.mcm_duration_1h()}</option>
            <option value="1d">{m.mcm_duration_1d()}</option>
            <option value="7d">{m.mcm_duration_7d()}</option>
            <option value="28d">{m.mcm_duration_28d()}</option>
          </select>
        {/snippet}
      </Field>
    {/if}
    <p class="whitespace-pre-line text-sm text-on-surface-variant">{pendingText.description}</p>
    {#if actionFeedback && actionIsError}
      <p class="flex items-center gap-2 text-sm text-error" aria-live="polite"><Papicon icon="alert-circle" size={14} />{actionFeedback}</p>
    {/if}
  </div>
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" onclick={() => (pendingAction = null)}>{m.common_cancel()}</Button>
      {#if pendingAction}
        <Button variant={pendingAction === 'KICK' || pendingAction === 'BAN' ? 'danger' : 'primary'} loading={actionBusy} onclick={() => executeModerationAction(pendingAction!)}>
          {actionLabels[pendingAction]()}
        </Button>
      {/if}
    </div>
  {/snippet}
</Modal>

<Modal aboveCase open={open && noteOpen} onClose={() => (noteOpen = false)} title={m.mcm_mod_notes()} subtitle={displayName}>
  <label for="moderator-note-textarea" class="sr-only">{m.mcm_mod_notes_sr()}</label>
  <textarea id="moderator-note-textarea" class="input min-h-[200px] w-full resize-y" bind:value={noteDraft} placeholder={m.mcm_add_note_placeholder()}></textarea>
  <p class="mt-2 text-xs text-on-surface-variant">{m.mcm_mod_notes_desc()}</p>
  {#if noteFeedback && noteFeedback !== m.mcm_note_saved()}
    <p class="mt-2 text-sm text-error" aria-live="polite">{noteFeedback}</p>
  {/if}
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" onclick={() => (noteOpen = false)}>{m.common_cancel()}</Button>
      <Button variant="primary" icon="save" loading={noteBusy} onclick={submitNote}>{noteBusy ? m.mcm_saving() : m.mcm_save()}</Button>
    </div>
  {/snippet}
</Modal>

<!-- Rapport de sanction : une fenetre du dashboard, au-dessus du dossier. -->
<Modal
  aboveCase
  open={!!(viewingReportSanctionId && selectedSanctionForReport)}
  onClose={() => { viewingReportSanctionId = null; isEditingReport = false; }}
  size="lg"
  title={selectedSanctionForReport ? formatTypeLabel(selectedSanctionForReport.type, selectedSanctionForReport.weight) : m.mcm_sanction_report()}
  subtitle={selectedSanctionForReport ? m.mcm_applied_on({ date: formatDateTime(selectedSanctionForReport.createdAt), moderator: selectedSanctionForReport.moderatorTag }) : ''}
>
  <div class="space-y-5">
    {#if selectedReport}
      {#if isEditingReport}
        <div class="grid gap-4 sm:grid-cols-2">
          <Field label={m.mcm_incident_date()}>
            {#snippet children(id)}<input {id} type="datetime-local" class="input" bind:value={editReportData.incidentAt} />{/snippet}
          </Field>
          <Field label={m.mcm_applied_duration()}>
            {#snippet children(id)}<input {id} type="text" class="input" placeholder={m.mcm_duration_placeholder()} bind:value={editReportData.sanctionDurationLabel} />{/snippet}
          </Field>
        </div>
        <div class="field">
          <span class="field-label">{m.mcm_broken_rules()}</span>
          <ReportRuleSelector
            id="member-case-report-rules"
            options={reportRuleOptions}
            selectedIds={editReportData.selectedRuleIds}
            onToggle={(id, checked) => {
              editReportData.selectedRuleIds = checked
                ? [...new Set([...editReportData.selectedRuleIds, id])]
                : editReportData.selectedRuleIds.filter((v) => v !== id);
            }}
          />
          <SelectedRuleChips selectedRules={editDraftRules} />
        </div>
        <Field label={m.mcm_detailed_reason()}>
          {#snippet children(id)}<textarea {id} class="input resize-none" rows="4" placeholder={m.mcm_detailed_reason_placeholder()} bind:value={editReportData.detailedReason}></textarea>{/snippet}
        </Field>
        <div class="field">
          <span class="field-label">{m.mcm_evidence()}</span>
          <EvidenceInputList bind:links={editReportData.evidenceLinks} sanctionId={viewingReportSanctionId} />
        </div>
        <Field label={m.mcm_extra_notes()}>
          {#snippet children(id)}<textarea {id} class="input resize-none" rows="2" placeholder={m.mcm_extra_notes_placeholder()} bind:value={editReportData.additionalNotes}></textarea>{/snippet}
        </Field>
      {:else}
        {@render facts([
          { label: m.mcm_incident(), value: formatDateTime(selectedReport.incidentAt) },
          { label: m.mcm_duration(), value: selectedReport.sanctionDurationLabel || '-' },
        ])}
        <div>
          <p class="field-label">{m.mcm_broken_rules()}</p>
          <SelectedRuleChips selectedRules={selectedReportRules} />
        </div>
        <div>
          <p class="field-label">{m.mcm_detailed_reason()}</p>
          <p class="rounded-lg bg-surface-container px-4 py-3 text-sm leading-relaxed text-on-surface">{selectedReport.detailedReason}</p>
        </div>
        {#if selectedReport.evidenceLinks?.length}
          <div>
            <p class="field-label">{m.mcm_evidence()}</p>
            <div class="flex flex-wrap gap-2">
              {#each selectedReport.evidenceLinks as link, li (li)}
                <Button size="sm" icon="external-link" href={link} target="_blank">{m.mcm_evidence_link()} {li + 1}</Button>
              {/each}
            </div>
          </div>
        {/if}
        {#if selectedReport.additionalNotes}
          <div>
            <p class="field-label">{m.mcm_extra_notes()}</p>
            <p class="text-sm leading-relaxed text-on-surface-variant">{selectedReport.additionalNotes}</p>
          </div>
        {/if}
        <p class="text-xs text-on-surface-variant">{m.mcm_report_by({ author: selectedReport.createdByTag || selectedReport.createdByUserId })}</p>
      {/if}
    {:else}
      <EmptyState icon="alert-triangle" title={m.mcm_report_missing()} description={m.mcm_report_missing_desc()} actionLabel={m.mcx_open_sanctions()} actionIcon="arrow-right" actionHref="/security/sanctions" />
    {/if}
  </div>
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      {#if selectedReport && isEditingReport}
        <Button variant="ghost" onclick={() => (isEditingReport = false)}>{m.common_cancel()}</Button>
        <Button variant="primary" loading={updateReportBusy} onclick={handleUpdateReport}>{m.common_save()}</Button>
      {:else}
        {#if selectedReport && canModerateSanctions && (selectedReport.createdByUserId === authStore.user?.id || authStore.isAdmin)}
          <Button icon="edit-3" onclick={() => startEditingReport(selectedReport)}>{m.mcm_edit_report()}</Button>
        {/if}
        <Button variant="secondary" onclick={() => (viewingReportSanctionId = null)}>{m.mcm_close_details()}</Button>
      {/if}
    </div>
  {/snippet}
</Modal>

<style>


  /* Chiffres alignes, separes par un filet : le meme bandeau que l'accueil. */
  .mc-kpis {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 1rem 1.5rem;
  }
  @media (min-width: 900px) {
    .mc-kpis { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .mc-kpis--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .mc-kpis > div + div {
      border-left: 1px solid var(--outline-variant);
      padding-left: 1.25rem;
    }
  }
  .mc-kpis dt {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }
  .mc-kpis dd {
    margin-top: 0.125rem;
    font-size: 1.375rem;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--on-surface);
  }
  .mc-kpis span {
    display: block;
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }

  .mc-facts {
    display: flex;
    flex-direction: column;
  }
  .mc-facts > div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.5rem 0;
    border-top: 1px solid color-mix(in srgb, var(--outline-variant) 60%, transparent);
  }
  .mc-facts > div:first-child {
    border-top: none;
    padding-top: 0;
  }
  .mc-facts dt {
    font-size: 0.8125rem;
    color: var(--on-surface-variant);
  }
  .mc-facts dd {
    min-width: 0;
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--on-surface);
    text-align: right;
    overflow-wrap: anywhere;
  }

  .mc-person {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 100%;
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--primary-color);
  }
  .mc-person:hover:not(.mc-person--static) { text-decoration: underline; }
  .mc-person--static { color: var(--on-surface); }

  .mc-code {
    padding: 0.125rem 0.5rem;
    border-radius: 0.375rem;
    font-family: 'JetBrains Mono', ui-monospace, monospace;
    font-size: 0.8125rem;
    color: var(--primary-color);
    background: color-mix(in srgb, var(--primary-color) 10%, transparent);
  }
  .mc-code:hover { background: color-mix(in srgb, var(--primary-color) 16%, transparent); }

  .mc-role {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.1875rem 0.5rem;
    border-radius: 0.375rem;
    border: 1px solid var(--outline-variant);
    font-size: 0.75rem;
    color: var(--on-surface);
    background: var(--surface-container-lowest);
  }

  .mc-bar-row {
    display: block;
    width: 100%;
    text-align: left;
  }
  .mc-bar-row:hover .truncate { color: var(--primary-color); }
  .mc-bar {
    display: block;
    height: 0.375rem;
    margin-top: 0.375rem;
    border-radius: 9999px;
    background: var(--surface-container-high);
    overflow: hidden;
  }
  .mc-bar > span {
    display: block;
    height: 100%;
    border-radius: inherit;
    background: var(--series-1);
  }

  .mc-meter {
    height: 0.375rem;
    border-radius: 9999px;
    background: var(--surface-container-high);
    overflow: hidden;
  }
  .mc-meter > span {
    display: block;
    height: 100%;
    border-radius: inherit;
    transition: width 0.4s ease;
  }

  .mc-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .mc-toolbar .mc-select { width: auto; max-width: 14rem; }
  .mc-search { flex: 1 1 16rem; min-width: 0; }
  .mc-date {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.8125rem;
    color: var(--on-surface-variant);
  }
  .mc-date .input { width: auto; }

  .mc-timeline {
    padding: 1rem 1.25rem;
  }
  .mc-event {
    position: relative;
    display: flex;
    gap: 0.875rem;
    padding-bottom: 1rem;
  }
  .mc-event:last-child { padding-bottom: 0; }
  .mc-event:not(:last-child)::before {
    content: '';
    position: absolute;
    left: 4px;
    top: 14px;
    bottom: 0;
    width: 1px;
    background: var(--outline-variant);
  }
  .mc-event__dot {
    flex-shrink: 0;
    width: 9px;
    height: 9px;
    margin-top: 6px;
    border-radius: 9999px;
    background: var(--primary-color);
  }

  .mc-table {
    width: 100%;
    min-width: 640px;
    border-collapse: collapse;
    text-align: left;
    font-size: 0.875rem;
  }
  .mc-table th {
    padding: 0.625rem 1rem;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--on-surface-variant);
    background: var(--surface-container);
    border-bottom: 1px solid var(--outline-variant);
  }
  .mc-table td {
    padding: 0.625rem 1rem;
    vertical-align: middle;
    border-bottom: 1px solid var(--outline-variant);
  }
  .mc-table tbody tr:last-child td { border-bottom: none; }
  .mc-table tbody tr:hover { background: var(--surface-hover); }

  :global(.arcscord-discord-ui.mcm-discord-snippet) {
    border-radius: 0.5rem;
    padding: 0.5rem 0.75rem;
  }

  :global(.arcscord-discord-ui.mcm-discord-message) {
    border-radius: 0.5rem;
    padding: 0.25rem 0;
  }
</style>
