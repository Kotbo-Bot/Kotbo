<script lang="ts">
  import { dialogFocus } from '../lib/actions/dialogFocus';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { router } from 'tinro';
  import { resolveTabFromUrl, gotoTab } from '../lib/tabRouting';
  import { pageTabItems } from '../lib/config/pageTabs';
import DiscordAutomodEvents from '../lib/components/automod/DiscordAutomodEvents.svelte';
  import { Tabs, FilterPills, Button } from '../lib/components/ui';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { fetchLinkedAccounts, updateLinkedAccountStatus, deleteLinkedAccount, fetchFeatureConfigurations, updateFeatureConfiguration, scanSuspectedDetections, fetchSuspectedDetections, fetchDetectionEvidence, linkDetectedAccount, dismissDetection, restoreDetection, fetchMessageLogStats, updateMessageLogConfig } from '../lib/api';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import { memberCaseModal } from '../lib/stores/memberCaseModal.svelte';
  import IdentityVerificationPanel from '../lib/components/security/IdentityVerificationPanel.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import RolePermissionSettings from '../lib/components/RolePermissionSettings.svelte';
  import RefreshButton from '../lib/components/RefreshButton.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import LinkedSanctionSettings, { defaultLinkedSanctions, readLinkedSanctions } from '../lib/components/security/LinkedSanctionSettings.svelte';
  import LinkedGroupsPanel from '../lib/components/security/LinkedGroupsPanel.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import LoadingHint from '../lib/components/LoadingHint.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';

  import { errorMessage } from '@kotbo/shared';
  // ── Tabs ──
  type Tab = 'links' | 'detections' | 'network' | 'verification' | 'config' | 'automod';
  const daTabs = ['links', 'detections', 'network', 'verification', 'config', 'automod'] as const;
  let activeTab = $state<Tab>('links');

  $effect(() => {
    const _path = $router.path;
    activeTab = resolveTabFromUrl('/security/accounts', daTabs, 'links') as Tab;
  });

  // ── Scanning ──
  let scanning = $state(false);
  let thresholdDays = $state(3);

  async function triggerRescan() {
    if (!authStore.selectedGuildId) return;
    scanning = true;
    try {
      const res = await scanSuspectedDetections(thresholdDays, authStore.selectedGuildId);
      if (res?.success) {
        toast.success(m.da_scan_done({ scanned: res.scannedCount, flagged: res.flaggedCount }));
      }
      await Promise.all([loadData(), loadDetections()]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.da_scan_error());
    } finally {
      scanning = false;
    }
  }

  // ── Détection intelligente : opt-in logging des messages (télémétrie) ──
  let messageLoggingEnabled = $state<boolean | null>(null);
  let showLoggingModal = $state(false);
  let loggingBusy = $state(false);

  async function checkMessageLogging() {
    if (!authStore.selectedGuildId) return;
    try {
      const stats = await fetchMessageLogStats(authStore.selectedGuildId);
      messageLoggingEnabled = stats?.enabled ?? false;
      // Propose l'activation une seule fois (par serveur) si c'est désactivé.
      const dismissKey = `dc_logging_prompt_dismissed_${authStore.selectedGuildId}`;
      if (!messageLoggingEnabled && !localStorage.getItem(dismissKey)) {
        showLoggingModal = true;
      }
    } catch {
      messageLoggingEnabled = null;
    }
  }

  async function enableMessageLogging() {
    if (!authStore.selectedGuildId) return;
    loggingBusy = true;
    try {
      const res = await updateMessageLogConfig({ enabled: true }, authStore.selectedGuildId);
      if (res?.enabled) {
        messageLoggingEnabled = true;
        showLoggingModal = false;
        toast.success(m.da_telemetry_on());
      } else {
        toast.error(m.da_logging_error());
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.da_logging_error());
    } finally {
      loggingBusy = false;
    }
  }

  function dismissLoggingModal() {
    showLoggingModal = false;
    try {
      if (authStore.selectedGuildId) {
        localStorage.setItem(`dc_logging_prompt_dismissed_${authStore.selectedGuildId}`, '1');
      }
    } catch { /* localStorage indisponible */ }
  }

  // ── Linked Accounts ──
  type LinkedRow = {
    id: string;
    status: string;
    type: string;
    reason: string | null;
    createdAt: string;
    user1Id: string;
    user2Id: string;
    user1: { tag: string; avatar: string | null };
    user2: { tag: string; avatar: string | null };
  };
  let linkedAccounts = $state<LinkedRow[]>([]);
  let loading = $state(true);
  let error = $state('');
  let filterStatus = $state<'ALL' | 'PENDING' | 'VALIDATED' | 'REJECTED'>('ALL');
  let reviewQueueShown = false;

  const filteredAccounts = $derived(
    Array.isArray(linkedAccounts)
      ? filterStatus === 'ALL' ? linkedAccounts : linkedAccounts.filter(a => a.status === filterStatus)
      : []
  );

  async function loadData() {
    loading = true;
    error = '';
    try {
      const res = await fetchLinkedAccounts();
      linkedAccounts = res?.data ?? [];
      // File de revue : à la première ouverture, les liens à confirmer passent devant.
      if (!reviewQueueShown) {
        reviewQueueShown = true;
        if (linkedAccounts.some((a) => a.status === 'PENDING')) filterStatus = 'PENDING';
      }
    }
    catch (err) { error = errorMessage(err) || m.da_error_load(); }
    finally { loading = false; }
  }

  // ── Detections ──
  type DetectionReason = { type: string; label: string; score: number; matchedUserId?: string; detail?: string };
  type SuspectedAlt = { userId: string; username: string | null; avatarUrl: string | null };
  type DetectionItem = {
    id: string; userId: string; username: string | null; displayName: string | null; avatarUrl: string | null;
    isBot: boolean; accountCreatedAt: string | null; guildJoinedAt: string | null;
    guildLeftAt: string | null; lastSeenAt: string | null; messageCount: number;
    isOnServer: boolean; presenceStatus: string | null; accountAgeMs: number | null; accountAgeLabel: string;
    suspectedAlts: SuspectedAlt[];
    evidence: { reasons: DetectionReason[]; totalScore: number } | null;
  };

  let detections = $state<DetectionItem[]>([]);
  let loadingDetections = $state(true);
  let detectionsError = $state('');
  let loadingMoreDetections = $state(false);
  let detectionsLoad = 0; // un rechargement abandonne les lots du précédent
  let reportModalDetection = $state<DetectionItem | null>(null);
  let loadingReportEvidence = $state(false);

  // La liste ne porte que les preuves légères : le rapport charge l'analyse
  // complète (messages, vocal, technique) du seul membre ouvert.
  async function openReport(detection: DetectionItem) {
    reportModalDetection = detection;
    loadingReportEvidence = true;
    try {
      const res = await fetchDetectionEvidence(detection.id);
      if (res && reportModalDetection?.id === detection.id) {
        reportModalDetection = { ...detection, evidence: res.evidence, suspectedAlts: res.suspectedAlts };
      }
    } catch {
      // Le rapport garde les preuves légères de la liste.
    } finally {
      if (reportModalDetection?.id === detection.id) loadingReportEvidence = false;
    }
  }

  // Lien « Voir le rapport » de la fiche membre : ?report=<userId>.
  $effect(() => {
    void $router.url;
    const userId = new URLSearchParams(window.location.search).get('report');
    if (!userId || loadingDetections || loadingMoreDetections) return;
    untrack(() => {
      const detection = detections.find((d) => d.id === userId);
      if (detection) openReport(detection);
      else if (!detectionsError) toast.info(m.da_report_unavailable());
      router.goto('/security/accounts/detections', true);
    });
  });

  const detectionStats = $derived({
    total: detections.length,
    onServer: detections.filter(d => d.isOnServer).length,
    left: detections.filter(d => !d.isOnServer).length,
  });

  function scoreColor(score: number): string {
    if (score >= 60) return 'text-error';
    if (score >= 30) return 'text-warning';
    return 'text-warning';
  }

  function scoreBg(score: number): string {
    if (score >= 60) return 'bg-error/10 border-error/20';
    if (score >= 30) return 'bg-warning/10 border-warning/20';
    return 'bg-warning/10 border-warning/20';
  }

  async function handleLinkDetection(detection: DetectionItem, altUserId: string) {
    await saveAction.run(async () => {
      const ok = await linkDetectedAccount(detection.id, altUserId);
      if (!ok) throw new Error(m.da_error());
      await Promise.all([loadData(), loadDetections()]);
      return true;
    }, { successMessage: m.da_linked_success() });
  }

  async function handleDismissDetection(detection: DetectionItem) {
    const index = detections.findIndex(d => d.id === detection.id);
    const done = await saveAction.run(async () => {
      const ok = await dismissDetection(detection.id);
      if (!ok) throw new Error(m.da_error());
      detections = detections.filter(d => d.id !== detection.id);
      return true;
    }, { successMessage: '' });
    if (!done) return;

    // Toast de confirmation avec possibilité d'annuler (durée allongée).
    toast.success(m.da_detection_dismissed(), 10000, {
      label: m.da_undo(),
      onClick: async () => {
        const ok = await restoreDetection(detection.id);
        if (!ok) {
          toast.error(m.da_undo_error());
          return;
        }
        // Réinsère la détection à sa position d'origine si elle a disparu.
        if (!detections.some(d => d.id === detection.id)) {
          const at = Math.min(index < 0 ? detections.length : index, detections.length);
          detections = [...detections.slice(0, at), detection, ...detections.slice(at)];
        }
        toast.info(m.da_detection_restored());
      },
    });
  }

  async function loadDetections() {
    if (!authStore.selectedGuildId) return;
    const load = ++detectionsLoad;
    const guildId = authStore.selectedGuildId;
    loadingDetections = true;
    loadingMoreDetections = false;
    detectionsError = '';
    try {
      const res = await fetchSuspectedDetections(guildId);
      if (load !== detectionsLoad) return;
      detections = res?.detections ?? [];
      loadingDetections = false;
      const pending: string[] = res?.pendingIds ?? [];
      loadingMoreDetections = pending.length > 0;
      for (let start = 0; start < pending.length; start += 50) {
        const next = await fetchSuspectedDetections(guildId, pending.slice(start, start + 50));
        if (load !== detectionsLoad) return;
        detections = [...detections, ...(next?.detections ?? [])];
      }
    } catch (err) {
      if (load !== detectionsLoad) return;
      // Un lot suivant qui échoue ne retire pas ce qui est déjà affiché.
      if (loadingDetections) {
        detections = [];
        detectionsError = errorMessage(err) || m.da_error_load();
      } else {
        toast.error(errorMessage(err) || m.da_error_load());
      }
    }
    loadingDetections = false;
    loadingMoreDetections = false;
  }

  // ── Filtres et tri des détections ──
  // Le serveur renvoie au plus 200 suspects : tout se filtre ici, sans aller-retour.
  type PresenceFilter = 'all' | 'present' | 'left';
  type RiskFilter = 'all' | 'high' | 'medium' | 'low';
  type SignalFamily = 'arrival' | 'identity' | 'invites' | 'history' | 'behavior' | 'technical';
  type DetectionSort = 'score' | 'accountAge' | 'joined' | 'lastSeen' | 'messages' | 'name';

  const SIGNAL_FAMILY: Record<string, SignalFamily> = {
    young_account: 'arrival', creation_proximity: 'arrival', join_proximity: 'arrival',
    sequential_ids: 'arrival', repeat_rejoiner: 'arrival', no_profile_picture: 'arrival',
    username_similarity: 'identity', username_numeric_suffix: 'identity', shared_avatar: 'identity', shared_locale: 'identity',
    invite_link: 'invites', invite_loop: 'invites', inviter_is_suspected_dc: 'invites', same_inviter_multiple: 'invites',
    banned_alt: 'history', shared_sanction_history: 'history', cross_server_alt: 'history', cross_server_link: 'history',
    stylometry_match: 'behavior', ngram_match: 'behavior', activity_heatmap: 'behavior', temporal_exclusivity: 'behavior',
    cadence_match: 'behavior', daily_pattern: 'behavior', mention_network: 'behavior', never_interact: 'behavior',
    voice_alternation: 'behavior', low_activity_pair: 'behavior', role_pattern: 'behavior',
    shared_ip: 'technical', ip_subnet: 'technical', device_fingerprint: 'technical', oauth_connections: 'technical',
  };

  const SIGNAL_FAMILY_LABEL: Record<SignalFamily, () => string> = {
    arrival: m.da_signal_family_arrival,
    identity: m.da_signal_family_identity,
    invites: m.da_signal_family_invites,
    history: m.da_signal_family_history,
    behavior: m.da_signal_family_behavior,
    technical: m.da_signal_family_technical,
  };

  /** Sens naturel de chaque tri : le plus inquiétant ou le plus récent d'abord. */
  const SORT_DEFAULT_DIR: Record<DetectionSort, 'asc' | 'desc'> = {
    score: 'desc', accountAge: 'asc', joined: 'desc', lastSeen: 'desc', messages: 'desc', name: 'asc',
  };

  let detectionQuery = $state('');
  let presenceFilter = $state<PresenceFilter>('all');
  let riskFilter = $state<RiskFilter>('all');
  let signalFilter = $state<SignalFamily | 'all'>('all');
  let altsOnly = $state(false);
  let detectionSort = $state<DetectionSort>('score');
  let detectionSortDir = $state<'asc' | 'desc'>('desc');

  function detectionScore(d: DetectionItem): number {
    return d.evidence?.totalScore ?? 0;
  }

  function riskOf(d: DetectionItem): Exclude<RiskFilter, 'all'> {
    const score = detectionScore(d);
    if (score >= 60) return 'high';
    if (score >= 30) return 'medium';
    return 'low';
  }

  function familiesOf(d: DetectionItem): Set<SignalFamily> {
    return new Set((d.evidence?.reasons ?? []).map((r) => SIGNAL_FAMILY[r.type]).filter(Boolean));
  }

  function detectionName(d: DetectionItem): string {
    return (d.displayName || d.username || d.id).toLowerCase();
  }

  function timeOf(value: string | null): number | null {
    if (!value) return null;
    const ts = new Date(value).getTime();
    return Number.isNaN(ts) ? null : ts;
  }

  function sortValue(d: DetectionItem, key: DetectionSort): number | string | null {
    switch (key) {
      case 'score': return detectionScore(d);
      case 'accountAge': return d.accountAgeMs;
      case 'joined': return timeOf(d.guildJoinedAt);
      case 'lastSeen': return timeOf(d.lastSeenAt);
      case 'messages': return d.messageCount;
      case 'name': return detectionName(d);
    }
  }

  /** Familles de signaux présentes, pour ne proposer que des filtres qui ramènent quelque chose. */
  const signalFamilyCounts = $derived.by(() => {
    const counts = new Map<SignalFamily, number>();
    for (const d of detections) {
      for (const family of familiesOf(d)) counts.set(family, (counts.get(family) ?? 0) + 1);
    }
    return counts;
  });

  const detectionFiltersActive = $derived(
    detectionQuery.trim() !== '' || presenceFilter !== 'all' || riskFilter !== 'all' || signalFilter !== 'all' || altsOnly,
  );

  const visibleDetections = $derived.by(() => {
    const query = detectionQuery.trim().toLowerCase();
    const filtered = detections.filter((d) => {
      if (presenceFilter === 'present' && !d.isOnServer) return false;
      if (presenceFilter === 'left' && d.isOnServer) return false;
      if (riskFilter !== 'all' && riskOf(d) !== riskFilter) return false;
      if (signalFilter !== 'all' && !familiesOf(d).has(signalFilter)) return false;
      if (altsOnly && !d.suspectedAlts?.length) return false;
      if (query) {
        const haystack = [
          d.displayName, d.username, d.id,
          ...(d.suspectedAlts ?? []).flatMap((alt) => [alt.username, alt.userId]),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });

    const direction = detectionSortDir === 'asc' ? 1 : -1;
    return filtered.sort((a, b) => {
      const va = sortValue(a, detectionSort);
      const vb = sortValue(b, detectionSort);
      // Une valeur inconnue reste en bas, quel que soit le sens.
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const diff = typeof va === 'string' ? va.localeCompare(vb as string, 'fr') : va - (vb as number);
      return diff * direction || detectionScore(b) - detectionScore(a);
    });
  });

  function changeDetectionSort(key: DetectionSort) {
    detectionSort = key;
    detectionSortDir = SORT_DEFAULT_DIR[key];
  }

  function resetDetectionFilters() {
    detectionQuery = '';
    presenceFilter = 'all';
    riskFilter = 'all';
    signalFilter = 'all';
    altsOnly = false;
  }

  function formatRelative(value: string | null) {
    if (!value) return m.mcm_unknown_f();
    const diffMs = Date.now() - new Date(value).getTime();
    if (Number.isNaN(diffMs)) return m.mcm_unknown_f();
    const minutes = Math.max(1, Math.floor(diffMs / 60000));
    if (minutes < 60) return m.iv_ago_min({ n: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return m.iv_ago_hours({ n: hours });
    const days = Math.floor(hours / 24);
    if (days < 30) return m.iv_ago_days({ n: days });
    return new Date(value).toLocaleDateString(dateLocale(), { day: '2-digit', month: 'short', year: 'numeric' });
  }

  // ── Config ──
  type DoubleAccountsFeature = {
    featureKey: string;
    channelId: string | null;
    secondaryChannelId: string | null;
    notificationRoleId: string | null;
    notifyViaDiscordChannel: boolean;
    notifyViaDM: boolean;
    metadata?: { validationRoleId?: string; sanctionRoleId?: string; dsRoleId?: string; autoDetectionEnabled?: boolean } | null;
    roleAccessByRole?: Array<{ roleId: string; canView: boolean; canModerate: boolean; canConfigure: boolean; canDelete: boolean }>;
  };
  let doubleAccountsConfig = $state<DoubleAccountsFeature | null>(null);
  let workflowDraft = $state({ validationRoleId: '', sanctionRoleId: '', dsRoleId: '', autoDetectionEnabled: true, linkedSanctions: defaultLinkedSanctions() });
  let savedConfig = $state({ validationRoleId: '', sanctionRoleId: '', dsRoleId: '', autoDetectionEnabled: true, linkedSanctions: defaultLinkedSanctions() });
  const saveAction = createAsyncActionState();

  $effect(() => {
    if (!doubleAccountsConfig) return;
    const current = JSON.stringify({ ...workflowDraft });
    const saved = JSON.stringify(savedConfig);
    if (current !== saved) {
      untrack(() => {
        unsavedChanges.register({
          id: 'double-accounts',
          label: m.da_unsaved_label(),
          onSave: () => saveConfig(),
          onReset: () => {
            workflowDraft = JSON.parse(JSON.stringify(savedConfig));
          }
        });
      });
    } else {
      untrack(() => { unsavedChanges.release('double-accounts'); });
    }
  });

  onDestroy(() => { unsavedChanges.release('double-accounts'); });

  async function loadConfig() {
    try {
      const configs = await fetchFeatureConfigurations();
      doubleAccountsConfig = configs?.features?.find((c: DoubleAccountsFeature) => c.featureKey === 'double_accounts') || null;
      if (doubleAccountsConfig) {
        // `meta` et non `m` : ce nom masquait les messages i18n dans toute la
        // fonction, et le premier `m.xxx()` ajoute ici aurait lu la metadonnee.
        const meta = doubleAccountsConfig.metadata || {};
        workflowDraft = { validationRoleId: meta.validationRoleId || '', sanctionRoleId: meta.sanctionRoleId || '', dsRoleId: meta.dsRoleId || '', autoDetectionEnabled: meta.autoDetectionEnabled ?? true, linkedSanctions: readLinkedSanctions(meta) };
        savedConfig = JSON.parse(JSON.stringify(workflowDraft));
      }
    } catch {}
  }

  async function saveConfig(): Promise<boolean> {
    if (!doubleAccountsConfig) return false;
    let success = false;
    await saveAction.run(async () => {
      // Le marche/arret du module n'est plus ici : c'est la meme ligne que
      // l'interrupteur du menu de ModulePage, qui passe par la bascule de module
      // (cascade des dependances, offre, cache d'etats). La route de
      // configuration ne recoit que les reglages.
      const ok = await updateFeatureConfiguration('double_accounts', {
        channelId: doubleAccountsConfig.channelId, secondaryChannelId: doubleAccountsConfig.secondaryChannelId,
        notificationRoleId: doubleAccountsConfig.notificationRoleId,
        notifyViaDiscordChannel: doubleAccountsConfig.notifyViaDiscordChannel, notifyViaDM: doubleAccountsConfig.notifyViaDM,
        metadata: workflowDraft,
      });
      if (!ok) throw new Error(m.da_error_api());
      await loadConfig();
      success = true;
      return true;
    }, { successMessage: m.da_config_updated() });
    return success;
  }

  async function handleUpdateStatus(id: string, status: 'VALIDATED' | 'REJECTED') {
    await saveAction.run(async () => {
      const updated = await updateLinkedAccountStatus(id, status);
      if (!updated) return false;
      await loadData();
      return true;
    }, { successMessage: m.da_status_updated() });
  }

  async function handleDelete(id: string) {
    if (!(await confirmDialog.danger(m.da_delete_link_confirm()))) return;
    await saveAction.run(async () => {
      const ok = await deleteLinkedAccount(id);
      if (!ok) return false;
      linkedAccounts = linkedAccounts.filter(a => a.id !== id);
      return true;
    }, { successMessage: m.da_link_deleted() });
  }
  // ── Network Graph states ──
  type GraphNode = { id: string; label: string; avatar: string | null; score: number; type: 'suspect' | 'alt'; x: number; y: number; vx: number; vy: number };
  type GraphLink = { source: string; target: string; reasons: DetectionReason[]; score: number };

  let graphNodes = $state<GraphNode[]>([]);
  let graphLinks = $state<GraphLink[]>([]);
  let draggedNode = $state<GraphNode | null>(null);
  let hoveredLink = $state<GraphLink | null>(null);
  let hoveredNode = $state<GraphNode | null>(null);
  let simulationActive = $state(false);
  let svgElement = $state<SVGElement | null>(null);

  function initNetworkGraph() {
    const nodesMap = new Map<string, GraphNode>();
    const linksList: GraphLink[] = [];

    // 1. Collect nodes
    for (const d of detections) {
      if (!nodesMap.has(d.userId)) {
        nodesMap.set(d.userId, {
          id: d.userId,
          label: d.displayName || d.username || d.userId,
          avatar: d.avatarUrl,
          score: d.evidence?.totalScore || 0,
          type: 'suspect',
          x: 200 + Math.random() * 400,
          y: 150 + Math.random() * 200,
          vx: 0,
          vy: 0
        });
      }

      if (d.suspectedAlts) {
        for (const alt of d.suspectedAlts) {
          if (!nodesMap.has(alt.userId)) {
            nodesMap.set(alt.userId, {
              id: alt.userId,
              label: alt.username || alt.userId,
              avatar: alt.avatarUrl,
              score: 0,
              type: 'alt',
              x: 200 + Math.random() * 400,
              y: 150 + Math.random() * 200,
              vx: 0,
              vy: 0
            });
          }

          // 2. Build link if not exists
          const exists = linksList.some(l => 
            (l.source === d.userId && l.target === alt.userId) || 
            (l.source === alt.userId && l.target === d.userId)
          );
          if (!exists) {
            const reasonsForAlt = d.evidence?.reasons.filter(r => r.matchedUserId === alt.userId) || [];
            linksList.push({
              source: d.userId,
              target: alt.userId,
              reasons: reasonsForAlt,
              score: d.evidence?.totalScore || 0
            });
          }
        }
      }
    }

    graphNodes = Array.from(nodesMap.values());
    graphLinks = linksList;

    // Start simulation
    if (graphNodes.length > 0) {
      simulationActive = true;
      runSimulation();
    }
  }

  function runSimulation() {
    if (!simulationActive) return;
    
    // Simple force layout
    const cx = 400;
    const cy = 250;
    const kAttraction = 0.04; // Spring constant
    const targetDist = 140; // Target distance

    // 1. Node repulsion
    for (let i = 0; i < graphNodes.length; i++) {
      for (let j = i + 1; j < graphNodes.length; j++) {
        const n1 = graphNodes[i];
        const n2 = graphNodes[j];
        const dx = n2.x - n1.x;
        const dy = n2.y - n1.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        if (dist < 180) {
          const force = (180 - dist) * 0.05;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          n1.vx -= fx;
          n1.vy -= fy;
          n2.vx += fx;
          n2.vy += fy;
        }
      }
    }

    // 2. Link attraction
    for (const link of graphLinks) {
      const s = graphNodes.find(n => n.id === link.source);
      const t = graphNodes.find(n => n.id === link.target);
      if (s && t) {
        const dx = t.x - s.x;
        const dy = t.y - s.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (dist - targetDist) * kAttraction;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        s.vx += fx;
        s.vy += fy;
        t.vx -= fx;
        t.vy -= fy;
      }
    }

    // 3. Gravity to center & bounds clamp
    for (const n of graphNodes) {
      if (n === draggedNode) continue;
      
      const dx = cx - n.x;
      const dy = cy - n.y;
      n.vx += dx * 0.008;
      n.vy += dy * 0.008;

      n.x += n.vx;
      n.y += n.vy;
      n.vx *= 0.82; // friction
      n.vy *= 0.82;

      // Boundaries
      n.x = Math.max(30, Math.min(770, n.x));
      n.y = Math.max(30, Math.min(470, n.y));
    }

    if (activeTab === 'network' && simulationActive) {
      requestAnimationFrame(runSimulation);
    }
  }

  function handleSvgMouseMove(e: MouseEvent) {
    if (draggedNode && svgElement) {
      const rect = svgElement.getBoundingClientRect();
      draggedNode.x = e.clientX - rect.left;
      draggedNode.y = e.clientY - rect.top;
      draggedNode.vx = 0;
      draggedNode.vy = 0;
    }
  }

  function handleNodeDragStart(node: GraphNode) {
    draggedNode = node;
  }

  function handleNodeDragEnd() {
    draggedNode = null;
  }

  $effect(() => {
    if (activeTab === 'network') {
      untrack(() => {
        initNetworkGraph();
      });
    } else {
      simulationActive = false;
    }
  });

  onMount(() => {
    loadData(); loadDetections(); loadConfig(); checkMessageLogging();
  });
</script>

<ModulePage
  title={m.da_page_title()}
  description={m.da_page_desc()}
  icon="shield"
  featureKey="double_accounts"
>
  {#snippet actions()}
    <div class="flex items-center gap-2">
      <Button variant="primary" size="sm" icon="ShieldAlert" onclick={triggerRescan} loading={scanning} disabled={loading} aria-label={m.da_rescan()}>
        <span class="hidden sm:inline">{m.da_rescan()}</span>
      </Button>
      <RefreshButton onClick={() => { loadData(); loadDetections(); }} loading={loading} label={m.da_refresh()} />
    </div>
  {/snippet}

  <!-- Tab Navigation -->
  <Tabs
    label={m.da_page_title()}
    class="mb-6"
    tabs={pageTabItems('/security/accounts').map((item) => item.id === 'detections' && detections.length ? { ...item, badge: detections.length } : item)}
    active={activeTab}
    onchange={(id) => gotoTab('/security/accounts', id, 'links')}
  />

  <!-- ═══ TAB: Liaisons ═══ -->
  {#if activeTab === 'links'}
    <div class="flex flex-wrap items-center gap-2 mb-6">
      {#each [
        { key: 'ALL' as const, label: m.da_filter_all(), color: 'text-primary' },
        { key: 'PENDING' as const, label: m.da_filter_pending(), color: 'text-warning' },
        { key: 'VALIDATED' as const, label: m.da_filter_validated(), color: 'text-success' },
        { key: 'REJECTED' as const, label: m.da_filter_rejected(), color: 'text-error' },
      ] as f (f.key)}
        <button aria-pressed={filterStatus === f.key}
          onclick={() => filterStatus = f.key}
          class="rounded-lg px-3 py-1.5 text-xs font-bold transition-all {filterStatus === f.key ? `bg-surface ${f.color} shadow-sm` : 'text-on-surface-variant hover:text-on-surface'}"
        >
          {f.label}
        </button>
      {/each}
    </div>

    {#if loading}
      <div class="flex flex-col items-center py-20 gap-3">
        <div class="h-8 w-8 animate-spin rounded-full border-3 border-primary border-t-transparent"></div>
        <p class="text-xs text-on-surface-variant">{m.da_loading()}</p>
        <LoadingHint context="data" />
      </div>
    {:else if error}
      <div class="rounded-lg border border-error/20 bg-error/5 p-6 text-center">
        <p class="text-error font-bold text-sm">{error}</p>
        <button onclick={loadData} class="mt-3 text-xs font-semibold text-primary">{m.da_retry()}</button>
      </div>
    {:else if filteredAccounts.length === 0}
      <div class="flex flex-col items-center py-20 text-center">
        <div class="h-14 w-14 rounded-xl bg-surface-container-low flex items-center justify-center text-on-surface-variant/20">
          <Papicon icon="link-2-off" size={28} />
        </div>
        <h3 class="mt-5 text-base font-bold text-on-surface">{m.da_no_link()}</h3>
        <p class="mt-1 text-xs text-on-surface-variant max-w-xs">
          {filterStatus === 'ALL' ? m.da_no_linked_account() : m.da_no_link_filtered({ status: filterStatus })}
        </p>
      </div>
    {:else}
      <div class="space-y-3">
        {#each filteredAccounts as link (link.id)}
          <div class="rounded-xl border border-outline-variant/10 bg-surface-container-low/40 p-4 transition-all hover:border-primary/20">
            <!-- Header: status + date -->
            <div class="flex items-center justify-between mb-3">
              <span class="px-2 py-0.5 rounded text-xs font-medium
 {link.status === 'VALIDATED' ? 'bg-success/10 text-on-success-container' : link.status === 'PENDING' ? 'bg-warning/10 text-on-warning-container' : 'bg-error/10 text-on-error-container'}">
                {link.status === 'VALIDATED' ? m.da_link_validated() : link.status === 'PENDING' ? m.da_link_pending() : m.da_link_rejected()}
              </span>
              <span class="text-2xs text-on-surface-variant">{new Date(link.createdAt).toLocaleDateString(dateLocale())}</span>
            </div>

            <!-- Users link -->
            <div class="flex items-center gap-2 bg-surface-container-low/50 rounded-lg p-3 mb-3">
              <button disabled={!memberCaseModal.canOpen} onclick={() => memberCaseModal.show(link.user1Id, link.user1.tag)} class="flex items-center gap-1.5 flex-1 min-w-0 text-sm font-semibold text-on-surface enabled:hover:text-primary transition-colors">
                {#if link.user1.avatar}<img src={link.user1.avatar} alt="" class="w-5 h-5 rounded-full shrink-0" />{/if}
                <span class="truncate">@{link.user1.tag}</span>
              </button>
              <Papicon icon="ArrowLeftRight" size={14} class="text-on-surface-variant/20 shrink-0" />
              <button disabled={!memberCaseModal.canOpen} onclick={() => memberCaseModal.show(link.user2Id, link.user2.tag)} class="flex items-center justify-end gap-1.5 flex-1 min-w-0 text-sm font-semibold text-on-surface enabled:hover:text-primary transition-colors">
                <span class="truncate">@{link.user2.tag}</span>
                {#if link.user2.avatar}<img src={link.user2.avatar} alt="" class="w-5 h-5 rounded-full shrink-0" />{/if}
              </button>
            </div>

            {#if link.reason}
              <p class="text-2xs text-on-surface-variant italic mb-3 px-1">"{link.reason}"</p>
            {/if}

            <!-- Actions -->
            <div class="flex items-center gap-2 pt-3 border-t border-outline-variant/5">
              {#if link.status === 'PENDING'}
                <button onclick={() => handleUpdateStatus(link.id, 'VALIDATED')} disabled={saveAction.state.loading}
                  class="flex-1 py-2 rounded-lg bg-success/10 text-on-success-container text-xs font-medium hover:bg-emerald-700 hover:text-white transition-all flex items-center justify-center gap-1.5 disabled:opacity-50">
                  <Papicon icon="Check" size={12} /> {m.da_validate()}
                </button>
                <button onclick={() => handleUpdateStatus(link.id, 'REJECTED')} disabled={saveAction.state.loading}
                  class="flex-1 py-2 rounded-lg bg-error/10 text-on-error-container text-xs font-medium hover:bg-rose-700 hover:text-white transition-all flex items-center justify-center gap-1.5 disabled:opacity-50">
                  <Papicon icon="X" size={12} /> {m.da_reject()}
                </button>
              {:else}
                <span class="flex-1 text-xs font-medium text-on-surface-variant">{link.type}</span>
                <button onclick={() => handleDelete(link.id)} disabled={saveAction.state.loading}
                  class="p-2 rounded-lg text-error hover:bg-error/10 transition-colors disabled:opacity-50" title={m.da_delete()}>
                  <Papicon icon="Trash2" size={14} />
                </button>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}

  <!-- ═══ TAB: Détections ═══ -->
  {:else if activeTab === 'detections'}
    <!-- Stats -->
    <div class="grid grid-cols-3 gap-3 mb-6">
      <div class="rounded-lg border border-outline-variant/10 bg-surface-container-low/40 p-4 text-center">
        <p class="text-xs font-medium text-on-surface-variant">{m.da_suspects()}</p>
        <p class="mt-1 text-xl font-bold text-on-surface">{detectionStats.total}</p>
      </div>
      <div class="rounded-lg border border-outline-variant/10 bg-surface-container-low/40 p-4 text-center">
        <p class="text-xs font-medium text-on-surface-variant">{m.da_present()}</p>
        <p class="mt-1 text-xl font-bold text-success">{detectionStats.onServer}</p>
      </div>
      <div class="rounded-lg border border-outline-variant/10 bg-surface-container-low/40 p-4 text-center">
        <p class="text-xs font-medium text-on-surface-variant">{m.da_left()}</p>
        <p class="mt-1 text-xl font-bold text-warning">{detectionStats.left}</p>
      </div>
    </div>

    {#if loadingMoreDetections}
      <div class="mb-6"><LoadingHint context="data" /></div>
    {/if}

    <!-- Scan controls -->
    <div class="flex flex-wrap items-center gap-3 mb-6 p-4 rounded-lg border border-outline-variant/10 bg-surface-container-low/30">
      <div class="flex items-center gap-2">
        <Papicon icon="SlidersHorizontal" size={14} class="text-on-surface-variant/40" />
        <label for="threshold" class="text-xs font-bold text-on-surface-variant">{m.da_threshold()}</label>
        <select id="threshold" bind:value={thresholdDays} class="bg-transparent border-none text-xs font-bold text-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer">
          {#each Array.from({ length: 30 }, (_, i) => i + 1) as day}
            <option value={day} class="bg-surface">{day > 1 ? m.da_day_other({ n: day }) : m.da_day_one({ n: day })}</option>
          {/each}
        </select>
      </div>
      <Button variant="primary" size="sm" icon="ShieldAlert" onclick={triggerRescan} loading={scanning}>
        {scanning ? m.da_scanning() : m.da_rescan()}
      </Button>

      <!-- Statut de la détection intelligente (télémétrie) -->
      {#if messageLoggingEnabled === true}
        <span class="flex items-center gap-1.5 text-xs font-bold text-success">
          <Papicon icon="Sparkles" size={13} /> {m.da_smart_detection_active()}
        </span>
      {:else if messageLoggingEnabled === false}
        <Button variant="secondary" size="sm" icon="Sparkles" onclick={() => showLoggingModal = true}>{m.da_enable_advanced()}</Button>
      {/if}
    </div>

    {#if loadingDetections}
      <div class="space-y-3">
        {#each Array.from({ length: 4 }) as _, i (i)}
          <div class="rounded-xl border border-outline-variant/10 bg-surface-container-low/40 p-4">
            <div class="flex items-start gap-3">
              <Skeleton width="w-10" height="h-10" rounded="rounded-lg" class="shrink-0" />
              <div class="min-w-0 flex-1 space-y-2">
                <div class="flex items-center gap-1.5">
                  <Skeleton width="w-32" height="h-4" />
                  <Skeleton width="w-12" height="h-4" rounded="rounded" />
                  <Skeleton width="w-14" height="h-4" rounded="rounded" />
                </div>
                <Skeleton width="w-48" height="h-3" />
                <Skeleton width="w-24" height="h-3" />
                <div class="flex items-center gap-1.5 pt-1">
                  <Skeleton width="w-16" height="h-4" rounded="rounded" />
                  <Skeleton width="w-20" height="h-4" rounded="rounded" />
                </div>
              </div>
            </div>
            <div class="flex gap-2 mt-3 pt-3 border-t border-outline-variant/5">
              <Skeleton width="w-full" height="h-8" class="flex-1" />
              <Skeleton width="w-full" height="h-8" class="flex-1" />
              <Skeleton width="w-16" height="h-8" />
            </div>
          </div>
        {/each}
      </div>
    {:else if detectionsError}
      <div class="rounded-lg border border-error/20 bg-error/5 p-6 text-center">
        <p class="text-error font-bold text-sm">{detectionsError}</p>
        <button onclick={loadDetections} class="mt-3 text-xs font-semibold text-primary">{m.da_retry()}</button>
      </div>
    {:else if detections.length === 0}
      <div class="flex flex-col items-center py-20 text-center rounded-lg border border-outline-variant/10 bg-surface-container-low/30">
        <div class="h-14 w-14 rounded-xl bg-success/10 flex items-center justify-center text-on-success-container">
          <Papicon icon="ShieldCheck" size={28} />
        </div>
        <h3 class="mt-5 text-base font-bold text-on-surface">{m.da_no_detection()}</h3>
        <p class="mt-1 text-xs text-on-surface-variant max-w-sm">{m.da_no_suspect()}</p>
      </div>
    {:else}
      <!-- Filtres et tri -->
      <div class="mb-4 space-y-3">
        <div class="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div class="relative min-w-0 flex-1">
            <Papicon icon="Search" size={14} class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
            <input
              type="search"
              bind:value={detectionQuery}
              placeholder={m.da_detection_search_placeholder()}
              aria-label={m.da_detection_search_placeholder()}
              class="input"
              style="padding-left: 2.25rem"
            />
          </div>
          <FilterPills
            label={m.da_filter_presence_label()}
            value={presenceFilter}
            onchange={(value) => presenceFilter = value}
            options={[
              { value: 'all', label: m.da_filter_all(), count: detectionStats.total },
              { value: 'present', label: m.da_present(), count: detectionStats.onServer },
              { value: 'left', label: m.da_left(), count: detectionStats.left },
            ]}
          />
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 lg:items-center">
          <select bind:value={riskFilter} aria-label={m.da_filter_risk_label()} class="input">
            <option value="all">{m.da_filter_risk_all()}</option>
            <option value="high">{m.da_filter_risk_high()}</option>
            <option value="medium">{m.da_filter_risk_medium()}</option>
            <option value="low">{m.da_filter_risk_low()}</option>
          </select>
          <select bind:value={signalFilter} aria-label={m.da_filter_signal_label()} class="input">
            <option value="all">{m.da_filter_signal_all()}</option>
            {#each [...signalFamilyCounts] as [family, count] (family)}
              <option value={family}>{SIGNAL_FAMILY_LABEL[family]()} ({count})</option>
            {/each}
          </select>
          <div class="flex items-center gap-2">
            <select
              value={detectionSort}
              onchange={(e) => changeDetectionSort(e.currentTarget.value as DetectionSort)}
              aria-label={m.da_sort_label()}
              class="input"
            >
              <option value="score">{m.da_sort_score()}</option>
              <option value="accountAge">{m.da_sort_account_age()}</option>
              <option value="joined">{m.da_sort_joined()}</option>
              <option value="lastSeen">{m.da_sort_last_seen()}</option>
              <option value="messages">{m.da_sort_messages()}</option>
              <option value="name">{m.da_sort_name()}</option>
            </select>
            <Button
              size="sm"
              variant="ghost"
              icon={detectionSortDir === 'asc' ? 'arrow-up' : 'arrow-down'}
              aria-label={detectionSortDir === 'asc' ? m.da_sort_asc() : m.da_sort_desc()}
              title={detectionSortDir === 'asc' ? m.da_sort_asc() : m.da_sort_desc()}
              onclick={() => detectionSortDir = detectionSortDir === 'asc' ? 'desc' : 'asc'}
            />
          </div>
          <label class="flex items-center gap-2 text-sm text-on-surface-variant cursor-pointer">
            <input type="checkbox" bind:checked={altsOnly} class="w-4 h-4 rounded accent-(--primary-color)" />
            {m.da_filter_alts_only()}
          </label>
        </div>

        <div class="flex min-h-8 items-center justify-between gap-3 text-xs text-on-surface-variant">
          <span>{m.da_detection_count({ shown: visibleDetections.length, total: detections.length })}</span>
          {#if detectionFiltersActive}
            <Button size="sm" variant="ghost" icon="X" onclick={resetDetectionFilters}>{m.da_filter_reset()}</Button>
          {/if}
        </div>
      </div>

      {#if visibleDetections.length === 0}
        <div class="flex flex-col items-center py-16 text-center rounded-lg border border-outline-variant/10 bg-surface-container-low/30">
          <Papicon icon="SearchX" size={28} class="text-on-surface-variant" />
          <h3 class="mt-4 text-base font-bold text-on-surface">{m.da_no_detection_filtered()}</h3>
          <p class="mt-1 text-xs text-on-surface-variant max-w-sm">{m.da_no_detection_filtered_hint()}</p>
          <Button size="sm" variant="secondary" class="mt-4" onclick={resetDetectionFilters}>{m.da_filter_reset()}</Button>
        </div>
      {/if}

      <div class="space-y-3">
        {#each visibleDetections as d (d.id)}
          <article class="rounded-xl border border-outline-variant/10 bg-surface-container-low/40 p-4 transition-all hover:border-primary/20">
            <div class="flex items-start gap-3">
              {#if d.avatarUrl}
                <img src={d.avatarUrl} alt="" class="h-10 w-10 rounded-lg object-cover shrink-0" />
              {:else}
                <div class="h-10 w-10 rounded-lg bg-surface-container-high flex items-center justify-center text-on-surface-variant/30 shrink-0">
                  <Papicon icon="User" size={18} />
                </div>
              {/if}
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <h4 class="text-sm font-bold text-on-surface truncate">{d.displayName || d.username || d.id}</h4>
                  {#if d.evidence}
                    <span class="px-1.5 py-0.5 rounded text-2xs font-bold border {scoreBg(d.evidence.totalScore)} {scoreColor(d.evidence.totalScore)}">
                      {d.evidence.totalScore}/100
                    </span>
                  {/if}
                  <span class="px-1.5 py-0.5 rounded text-2xs font-bold uppercase {d.isOnServer ? 'bg-success/10 text-success' : 'bg-zinc-500/10 text-on-surface-variant'}">
                    {d.isOnServer ? m.da_member_present() : m.da_member_left()}
                  </span>
                </div>
                <p class="text-2xs text-on-surface-variant mt-0.5">@{d.username || m.da_unknown()} · {d.id}</p>
                <p class="text-xs text-warning font-bold mt-1.5">{d.accountAgeLabel}</p>

                <!-- Suspected alts inline -->
                {#if d.suspectedAlts && d.suspectedAlts.length > 0}
                  <div class="flex flex-wrap items-center gap-1.5 mt-2">
                    <Papicon icon="Link2" size={11} class="text-on-surface-variant/30" />
                    <span class="text-2xs font-bold text-on-surface-variant">Alt(s) :</span>
                    {#each d.suspectedAlts as alt}
                      <button disabled={!memberCaseModal.canOpen} onclick={() => memberCaseModal.show(alt.userId, alt.username || alt.userId)}
                        class="flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-container-high/50 text-2xs font-bold text-on-surface enabled:hover:text-primary transition-colors">
                        {#if alt.avatarUrl}<img src={alt.avatarUrl} alt="" class="w-3.5 h-3.5 rounded-full" />{/if}
                        @{alt.username || alt.userId}
                      </button>
                    {/each}
                  </div>
                {/if}

                <!-- Top reasons preview -->
                {#if d.evidence && d.evidence.reasons.length > 0}
                  <div class="mt-2 space-y-0.5">
                    {#each d.evidence.reasons.slice(0, 2) as r}
                      <p class="text-2xs text-on-surface-variant"><span class="font-mono {scoreColor(r.score)}">{r.score}pts</span> {r.label.replace(/<@\d+>/g, (m) => { const alt = d.suspectedAlts?.find(a => m.includes(a.userId)); return alt?.username ? `@${alt.username}` : m; })}</p>
                    {/each}
                    {#if d.evidence.reasons.length > 2}
                      <p class="text-2xs text-on-surface-variant">{m.da_more_signals({ count: d.evidence.reasons.length - 2 })}</p>
                    {/if}
                  </div>
                {/if}
              </div>
            </div>

            <!-- Actions -->
            <div class="flex flex-wrap gap-2 mt-3 pt-3 border-t border-outline-variant/5">
              {#if d.suspectedAlts && d.suspectedAlts.length > 0}
                <button onclick={() => { const alt = d.suspectedAlts?.[0]; if (alt) handleLinkDetection(d, alt.userId); }}
                  disabled={saveAction.state.loading}
                  class="flex-1 py-2 rounded-lg bg-success/10 text-on-success-container text-xs font-medium hover:bg-emerald-700 hover:text-white transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 min-w-25">
                  <Papicon icon="Link2" size={12} /> {m.da_link()}
                </button>
              {/if}
              <button onclick={() => openReport(d)}
                class="flex-1 py-2 rounded-lg bg-primary/10 text-primary text-xs font-medium hover:bg-primary hover:text-on-primary transition-all flex items-center justify-center gap-1.5 min-w-25">
                <Papicon icon="FileSearch" size={12} /> {m.da_report()}
              </button>
              <button onclick={() => handleDismissDetection(d)}
                disabled={saveAction.state.loading}
                class="py-2 px-3 rounded-lg border border-outline-variant/10 text-xs font-medium text-on-surface-variant hover:text-on-surface hover:border-primary/20 transition-all flex items-center justify-center gap-1.5 disabled:opacity-50">
                <Papicon icon="X" size={12} /> {m.da_ignore()}
              </button>
            </div>
          </article>
        {/each}
      </div>
    {/if}

  <!-- ═══ TAB: Réseau Visuel ═══ -->
  {:else if activeTab === 'network'}
    <div class="rounded-lg border border-outline-variant/10 bg-surface-container-low/20 p-4 mb-6">
      <div class="flex items-center justify-between mb-4">
        <div>
          <h3 class="text-sm font-bold text-on-surface">{m.da_suspicious_network()}</h3>
          <p class="text-xs text-on-surface-variant">{m.da_graph_hint()}</p>
        </div>
        <Button variant="secondary" size="sm" icon="RefreshCw" onclick={initNetworkGraph}>{m.da_reorganize()}</Button>
      </div>

      <div class="relative w-full aspect-[8/5] bg-surface-container-lowest/80 rounded-lg overflow-hidden border border-outline-variant/10">
        <!-- SVG container -->
        <!-- Le deplacement des noeuds est une commodite souris ; la meme
             information est disponible dans le tableau ci-dessous. -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <svg
          bind:this={svgElement}
          role="img"
          aria-label={m.da_graph_aria()}
          class="w-full h-full cursor-grab active:cursor-grabbing"
          onmousemove={handleSvgMouseMove}
          onmouseup={handleNodeDragEnd}
          onmouseleave={handleNodeDragEnd}
        >
          <!-- Grid lines background -->
          <defs>
            <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(255,255,255,0.02)" stroke-width="1"/>
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#grid)" />

          <!-- Link lines -->
          {#each graphLinks as link}
            {@const sourceNode = graphNodes.find(n => n.id === link.source)}
            {@const targetNode = graphNodes.find(n => n.id === link.target)}
            {#if sourceNode && targetNode}
              {@const isHovered = hoveredLink === link}
              <line
                role="img"
                aria-label={m.da_link_aria({ source: sourceNode.label, target: targetNode.label })}
                x1={sourceNode.x}
                y1={sourceNode.y}
                x2={targetNode.x}
                y2={targetNode.y}
                stroke={isHovered ? '#5865F2' : 'rgba(88, 101, 242, 0.2)'}
                stroke-width={isHovered ? 3 : 1.5}
                class="transition-all duration-150 cursor-pointer"
                onmouseenter={() => hoveredLink = link}
                onmouseleave={() => hoveredLink = null}
              />
            {/if}
          {/each}

          <!-- Nodes -->
          {#each graphNodes as node}
            {@const isHovered = hoveredNode === node}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <g
              transform="translate({node.x}, {node.y})"
              class="cursor-pointer select-none"
              onmousedown={() => handleNodeDragStart(node)}
              onmouseenter={() => hoveredNode = node}
              onmouseleave={() => hoveredNode = null}
            >
              <!-- Outer Glow ring -->
              <circle
                r={node.type === 'suspect' ? 24 : 18}
                fill="none"
                stroke={node.type === 'suspect' ? '#ED4245' : '#3ba55d'}
                stroke-width={isHovered ? 4 : 2}
                class="transition-all duration-150"
                style="filter: drop-shadow(0 0 {isHovered ? 8 : 3}px {node.type === 'suspect' ? 'rgba(237,66,69,0.4)' : 'rgba(59,165,93,0.4)'});"
              />
              <!-- Circle background -->
              <circle r={node.type === 'suspect' ? 22 : 16} fill="#0f1219" />
              
              <!-- Avatar image if available, else letter -->
              {#if node.avatar}
                <clipPath id="clip-{node.id}">
                  <circle r={node.type === 'suspect' ? 22 : 16} />
                </clipPath>
                <image
                  href={node.avatar}
                  x={node.type === 'suspect' ? -22 : -16}
                  y={node.type === 'suspect' ? -22 : -16}
                  width={node.type === 'suspect' ? 44 : 32}
                  height={node.type === 'suspect' ? 44 : 32}
                  clip-path="url(#clip-{node.id})"
                />
              {:else}
                <text
                  text-anchor="middle"
                  dy=".3em"
                  fill="#ffffff"
                  font-size={node.type === 'suspect' ? '12' : '9'}
                  font-weight="bold"
                >
                  {node.label.slice(0, 2).toUpperCase()}
                </text>
              {/if}

              <!-- Label text -->
              <text
                y={node.type === 'suspect' ? 36 : 28}
                text-anchor="middle"
                fill={isHovered ? '#ffffff' : 'rgba(255,255,255,0.7)'}
                font-size="10"
                font-weight="600"
                class="transition-colors duration-150"
              >
                {node.label}
              </text>
            </g>
          {/each}
        </svg>

        <!-- Hover Link Tooltip overlay -->
        {#if hoveredLink}
          {@const sourceNode = graphNodes.find(n => n.id === hoveredLink.source)}
          {@const targetNode = graphNodes.find(n => n.id === hoveredLink.target)}
          {#if sourceNode && targetNode}
            <div class="absolute bottom-4 left-4 p-4 rounded-lg bg-surface-container-high/95 border border-outline-variant/20 shadow-xl max-w-sm pointer-events-none backdrop-blur-md">
              <p class="text-xs font-bold text-primary mb-1">{m.da_suspicion_proof()}</p>
              <p class="text-xs text-on-surface font-semibold mb-2">{m.da_link_label()} {sourceNode.label} ↔ {targetNode.label}</p>
              {#if hoveredLink.reasons && hoveredLink.reasons.length > 0}
                <ul class="space-y-1.5">
                  {#each hoveredLink.reasons as reason}
                    <li class="text-2xs text-on-surface-variant leading-relaxed">
                      <span class="font-bold text-warning">[{reason.score}pts]</span> {reason.label}
                      {#if reason.detail}
                        <br/><span class="text-on-surface-variant text-2xs">{reason.detail}</span>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="text-2xs text-on-surface-variant italic">{m.da_no_detail({ score: hoveredLink.score })}</p>
              {/if}
            </div>
          {/if}
        {/if}

        <!-- Hover Node Tooltip overlay -->
        {#if hoveredNode}
          <div class="absolute top-4 right-4 p-3 rounded-lg bg-surface-container-high/95 border border-outline-variant/20 shadow-xl pointer-events-none backdrop-blur-md">
            <div class="flex items-center gap-2">
              {#if hoveredNode.avatar}
                <img src={hoveredNode.avatar} alt={hoveredNode.label} class="h-8 w-8 rounded-full border border-outline-variant/20" />
              {/if}
              <div>
                <p class="text-xs font-bold text-on-surface">{hoveredNode.label}</p>
                <p class="text-2xs text-on-surface-variant">ID: {hoveredNode.id}</p>
                <p class="text-2xs mt-0.5 font-bold {hoveredNode.type === 'suspect' ? 'text-error' : 'text-success'}">
                  {hoveredNode.type === 'suspect' ? m.da_suspect_score({ score: hoveredNode.score }) : m.da_alt_suspected()}
                </p>
              </div>
            </div>
          </div>
        {/if}
      </div>
    </div>

  <!-- ═══ TAB: Vérification ═══ -->
  {:else if activeTab === 'automod'}
    <DiscordAutomodEvents />
  {:else if activeTab === 'verification'}
    <IdentityVerificationPanel />

  <!-- ═══ TAB: Configuration ═══ -->
  {:else if activeTab === 'config'}
    {#if doubleAccountsConfig}
      <div class="space-y-6">
        <!-- Roles -->
        <div class="grid gap-4 grid-cols-1 sm:grid-cols-3">
          <label class="space-y-1.5">
            <span class="text-xs font-medium text-on-surface-variant">{m.da_validation_role()}</span>
            <SearchableSelect bind:value={workflowDraft.validationRoleId} options={dashboardStore.state.discordRoles.map(r => ({ id: r.id, name: `@${r.name}` }))} placeholder={m.da_no_role()} className="w-full" />
          </label>
          <label class="space-y-1.5">
            <span class="text-xs font-medium text-on-surface-variant">{m.da_sanction_role()}</span>
            <SearchableSelect bind:value={workflowDraft.sanctionRoleId} options={dashboardStore.state.discordRoles.map(r => ({ id: r.id, name: `@${r.name}` }))} placeholder={m.da_no_role()} className="w-full" />
          </label>
          <label class="space-y-1.5">
            <span class="text-xs font-medium text-on-surface-variant">{m.da_ds_role()}</span>
            <SearchableSelect bind:value={workflowDraft.dsRoleId} options={dashboardStore.state.discordRoles.map(r => ({ id: r.id, name: `@${r.name}` }))} placeholder={m.da_no_role()} className="w-full" />
          </label>
        </div>

        <!-- Auto detection toggle -->
        <div class="flex items-center justify-between gap-4 p-4 rounded-lg border border-outline-variant/10 bg-surface-container-high/30">
          <div>
            <p class="font-bold text-on-surface text-sm">{m.da_auto_detection()}</p>
            <p class="text-xs text-on-surface-variant">{m.da_auto_detection_desc()}</p>
          </div>
          <ToggleSwitch
            checked={workflowDraft.autoDetectionEnabled}
            onToggle={(v) => (workflowDraft.autoDetectionEnabled = v)}
          />
        </div>

        <LinkedSanctionSettings bind:settings={workflowDraft.linkedSanctions} />

        <LinkedGroupsPanel />

        <!-- Role permissions -->
        <div class="rounded-xl border border-outline-variant/10 bg-surface-container-low/30 p-5">
          <RolePermissionSettings
            featureKey="double_accounts"
            roleAccess={doubleAccountsConfig.roleAccessByRole}
          />
        </div>
      </div>
    {:else}
      <div class="flex flex-col items-center py-20 gap-3">
        <div class="h-8 w-8 animate-spin rounded-full border-3 border-primary border-t-transparent"></div>
        <p class="text-xs text-on-surface-variant">{m.da_loading()}</p>
      </div>
    {/if}
  {/if}
</ModulePage>

<!-- Detection Report Modal -->
{#if reportModalDetection}
  {@const det = reportModalDetection}
  <div class="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/60" onclick={(e) => { if (e.target === e.currentTarget) reportModalDetection = null; }} role="presentation">
    <div use:dialogFocus={{ onEscape: () => { reportModalDetection = null; } }} role="dialog" aria-modal="true" aria-labelledby="da-report-title" tabindex="-1" class="bg-surface border border-outline-variant/20 rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[85vh] overflow-y-auto shadow-xl animate-in slide-in-from-bottom-4 duration-300">
      <!-- Header -->
      <div class="sticky top-0 bg-surface border-b border-outline-variant/10 px-5 py-4 flex items-center justify-between z-10">
        <div class="flex items-center gap-3">
          {#if det.avatarUrl}
            <img src={det.avatarUrl} alt="" class="h-8 w-8 rounded-lg" />
          {:else}
            <div class="h-8 w-8 rounded-lg bg-surface-container-high flex items-center justify-center text-on-surface-variant/30">
              <Papicon icon="User" size={16} />
            </div>
          {/if}
          <div>
            <h3 id="da-report-title" class="text-sm font-bold text-on-surface">{m.da_detection_report()}</h3>
            <p class="text-2xs text-on-surface-variant">@{det.username || det.id}</p>
          </div>
        </div>
        <button aria-label={m.common_close()} onclick={() => reportModalDetection = null} class="p-1.5 rounded-lg hover:bg-surface-container-high transition-colors text-on-surface-variant">
          <Papicon icon="X" size={16} />
        </button>
      </div>

      <div class="p-5 space-y-5">
        <!-- Score -->
        {#if det.evidence}
          <div class="flex items-center gap-3 p-4 rounded-xl border {scoreBg(det.evidence.totalScore)}">
            <div class="text-2xl font-bold {scoreColor(det.evidence.totalScore)}">{det.evidence.totalScore}</div>
            <div>
              <p class="text-xs font-bold text-on-surface">{m.da_trust_score()}</p>
              <p class="text-2xs text-on-surface-variant">{det.evidence.totalScore >= 60 ? m.da_risk_high() : det.evidence.totalScore >= 30 ? m.da_risk_medium() : m.da_risk_low()} - {det.evidence.reasons.length > 1 ? m.da_signal_other({ count: det.evidence.reasons.length }) : m.da_signal_one({ count: det.evidence.reasons.length })}</p>
            </div>
          </div>
        {/if}
        {#if loadingReportEvidence}
          <p class="flex items-center gap-2 text-2xs text-on-surface-variant" role="status">
            <span class="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent"></span>
            {m.da_deep_analysis_loading()}
          </p>
        {/if}

        <!-- Suspected alts -->
        {#if det.suspectedAlts && det.suspectedAlts.length > 0}
          <div>
            <h4 class="text-xs font-medium text-on-surface-variant mb-2">{m.da_associated_alts()}</h4>
            <div class="space-y-2">
              {#each det.suspectedAlts as alt}
                <div class="flex items-center justify-between gap-2 p-3 rounded-lg bg-surface-container-low/50 border border-outline-variant/5">
                  <button disabled={!memberCaseModal.canOpen} onclick={() => { memberCaseModal.show(alt.userId, alt.username || alt.userId); reportModalDetection = null; }}
                    class="flex items-center gap-2 text-sm font-semibold text-on-surface enabled:hover:text-primary transition-colors min-w-0">
                    {#if alt.avatarUrl}<img src={alt.avatarUrl} alt="" class="w-6 h-6 rounded-full shrink-0" />{/if}
                    <span class="truncate">@{alt.username || alt.userId}</span>
                  </button>
                  <button onclick={() => { handleLinkDetection(det, alt.userId); reportModalDetection = null; }}
                    disabled={saveAction.state.loading}
                    class="shrink-0 px-3 py-1.5 rounded-lg bg-success/10 text-on-success-container text-xs font-medium hover:bg-emerald-700 hover:text-white transition-all disabled:opacity-50 flex items-center gap-1">
                    <Papicon icon="Link2" size={11} /> {m.da_link()}
                  </button>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Heuristics detail -->
        {#if det.evidence && det.evidence.reasons.length > 0}
          <div>
            <h4 class="text-xs font-medium text-on-surface-variant mb-2">{m.da_heuristics_detail()}</h4>
            <div class="space-y-1.5">
              {#each [...det.evidence.reasons].sort((a, b) => b.score - a.score) as reason}
                <div class="p-3 rounded-lg bg-surface-container-low/40 border border-outline-variant/5">
                  <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0 flex-1">
                      <p class="text-xs font-bold text-on-surface">{reason.label.replace(/<@\d+>/g, (m) => { const alt = det.suspectedAlts?.find(a => m.includes(a.userId)); return alt?.username ? `@${alt.username}` : m; })}</p>
                      {#if reason.detail}
                        <p class="text-2xs text-on-surface-variant mt-0.5">{reason.detail}</p>
                      {/if}
                    </div>
                    <span class="shrink-0 px-2 py-0.5 rounded text-2xs font-bold {scoreColor(reason.score)} {scoreBg(reason.score)}">{reason.score}pts</span>
                  </div>
                  <div class="mt-1.5">
                    <span class="px-1.5 py-0.5 rounded text-xs font-semibold bg-surface-container-high text-on-surface-variant">{reason.type.replace(/_/g, ' ')}</span>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/if}

        <!-- Member info -->
        <div>
          <h4 class="text-xs font-medium text-on-surface-variant mb-2">{m.da_information()}</h4>
          <div class="grid grid-cols-2 gap-2 text-2xs">
            <div class="p-2.5 rounded-lg bg-surface-container-low/40">
              <span class="text-on-surface-variant">{m.da_created()}</span>
              <p class="font-bold text-on-surface">{formatRelative(det.accountCreatedAt)}</p>
            </div>
            <div class="p-2.5 rounded-lg bg-surface-container-low/40">
              <span class="text-on-surface-variant">{m.da_joined()}</span>
              <p class="font-bold text-on-surface">{formatRelative(det.guildJoinedAt)}</p>
            </div>
            <div class="p-2.5 rounded-lg bg-surface-container-low/40">
              <span class="text-on-surface-variant">{m.da_account_age()}</span>
              <p class="font-bold text-warning">{det.accountAgeLabel}</p>
            </div>
            <div class="p-2.5 rounded-lg bg-surface-container-low/40">
              <span class="text-on-surface-variant">{m.da_messages()}</span>
              <p class="font-bold text-on-surface">{det.messageCount}</p>
            </div>
          </div>
        </div>

        <!-- Bottom actions -->
        <div class="flex flex-wrap gap-2 pt-2">
          <!-- Sans accès à « Membres », pas de dossier à ouvrir : le bouton n'est pas proposé. -->
          {#if memberCaseModal.canOpen}
            <button onclick={() => { memberCaseModal.show(det.id, det.displayName || det.username || m.da_member_fallback()); reportModalDetection = null; }}
              class="flex-1 py-2.5 rounded-lg bg-primary/10 text-primary text-xs font-bold hover:bg-primary hover:text-on-primary transition-all flex items-center justify-center gap-1.5">
              <Papicon icon="FileText" size={13} /> {m.da_open_case()}
            </button>
          {/if}
          <button onclick={() => { handleDismissDetection(det); reportModalDetection = null; }}
            disabled={saveAction.state.loading}
            class="py-2.5 px-4 rounded-lg border border-outline-variant/10 text-xs font-bold text-on-surface-variant hover:text-on-surface transition-all flex items-center justify-center gap-1.5 disabled:opacity-50">
            <Papicon icon="X" size={13} /> {m.da_false_positive()}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}

<!-- Modal : activer le logging des messages (télémétrie pour la détection intelligente) -->
{#if showLoggingModal}
  <div class="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
    use:dialogFocus={{}} role="dialog" aria-modal="true" aria-labelledby="dc-logging-title"
    onclick={(e) => { if (e.target === e.currentTarget) dismissLoggingModal(); }}
    onkeydown={(e) => { if (e.key === 'Escape') dismissLoggingModal(); }}
    tabindex="-1">
    <div class="w-full max-w-md rounded-2xl border border-outline-variant/15 bg-surface-container shadow-2xl overflow-hidden">
      <!-- En-tête -->
      <div class="relative p-6 bg-gradient-to-br from-primary/15 to-transparent">
        <div class="h-12 w-12 rounded-xl bg-primary/15 flex items-center justify-center text-primary mb-3">
          <Papicon icon="Sparkles" size={22} />
        </div>
        <h2 id="dc-logging-title" class="text-lg font-bold text-on-surface">{m.da_modal_title()}</h2>
        <p class="text-xs text-on-surface-variant mt-1">
          {m.da_modal_subtitle()}
        </p>
      </div>

      <!-- Corps -->
      <div class="px-6 pb-2 space-y-3">
        <p class="text-sm text-on-surface-variant">
          {m.da_modal_body_1()} <strong>{m.da_telemetry()}</strong> {m.da_modal_body_2()}
        </p>
        <ul class="text-xs text-on-surface-variant space-y-1.5">
          <li class="flex items-start gap-2"><Papicon icon="Check" size={13} class="text-success shrink-0 mt-0.5" /> {m.da_modal_bullet_1()}</li>
          <li class="flex items-start gap-2"><Papicon icon="Check" size={13} class="text-success shrink-0 mt-0.5" /> {m.da_modal_bullet_2()}</li>
          <li class="flex items-start gap-2"><Papicon icon="Check" size={13} class="text-success shrink-0 mt-0.5" /> {m.da_modal_bullet_3()}</li>
        </ul>
        <div class="flex items-start gap-2 p-3 rounded-lg bg-warning/5 border border-warning/15 text-2xs text-on-warning-container">
          <Papicon icon="Info" size={13} class="shrink-0 mt-0.5" />
          <span>{m.da_modal_retention()}</span>
        </div>
      </div>

      <!-- Actions -->
      <div class="flex items-center justify-end gap-2 p-4">
        <button onclick={dismissLoggingModal} disabled={loggingBusy}
          class="px-4 py-2 rounded-lg text-xs font-bold text-on-surface-variant hover:bg-surface-container-high/50 transition-all disabled:opacity-50">
          {m.da_later()}
        </button>
        <button onclick={enableMessageLogging} disabled={loggingBusy}
          class="btn btn-primary btn-sm">
          {#if loggingBusy}
            <div class="h-3 w-3 animate-spin rounded-full border-2 border-white border-t-transparent"></div>
            {m.da_enabling()}
          {:else}
            <Papicon icon="Sparkles" size={13} /> {m.da_enable_telemetry()}
          {/if}
        </button>
      </div>
    </div>
  </div>
{/if}
