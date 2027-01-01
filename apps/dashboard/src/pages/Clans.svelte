<script lang="ts">
  import { publicOrigin } from '../lib/publicPaths';
  import { explainDisabled } from '../lib/actions/explainDisabled';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { fade } from 'svelte/transition';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import InlineFeedback from '../lib/components/InlineFeedback.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import MemberSearchSelect from '../lib/components/MemberSearchSelect.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import LoadingHint from '../lib/components/LoadingHint.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Modal from '../lib/components/Modal.svelte';
  import ClanRebalanceModal from '../lib/components/clans/ClanRebalanceModal.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import {
    fetchClansData,
    fetchLevelingData,
    updateClanSettings,
    updateModuleStatus,
    createClan,
    updateClan,
    deleteClan,
    distributeClans,
    clearClans,
    resetClanSeason,
    resetAllClans,
    rollbackClanSeason,
    adjustClanPoints,
    fetchClanBets,
    clearClanPointDebt,
    type ClanEntry,
    type ClansDataResult,
    type ClanBetEntry,
    type ClanPointDebtEntry
  } from '../lib/api';

  import {
    computeClanLevelUpPoints,
    normalizeLevelCurve,
    DEFAULT_LEVEL_CURVE,
    MIN_CLAN_REFERENCE_LEVEL,
    BET_ACCEPT_WINDOW_HOURS_MAX,
    BET_ACCEPT_WINDOW_HOURS_MIN,
    BET_DEBT_CEILING,
    BET_OPEN_PER_MEMBER_CEILING,
    BET_PARTICIPANTS_CEILING,
    BET_PARTICIPANTS_MIN,
    BET_SEASON_REWARD_CEILING,
    BET_SIDES_CEILING,
    BET_SIDES_MIN,
    BET_STAKE_CEILING,
    BET_STAKE_FLOOR,
    type LevelCurve,
  } from '@kotbo/shared';
  import {
    DEFAULT_CLAN_SETTINGS,
    clanSettingsDirty,
    clanSettingsFrom,
    clanSettingsPayload,
    keepEdits,
    seasonPlanningFrom,
    seasonPlanningIso,
    type ClanSettingsForm,
    type SeasonPlanning,
  } from '../lib/clanSettingsForm';

  const actionState = createAsyncActionState();
  let loading = $state(true);
  /** Premier chargement raté : la page ne montre pas de réglages par défaut, qu'on enregistrerait par erreur. */
  let loadFailed = $state(false);
  let showModal = $state(false);
  let editingClan = $state<ClanEntry | null>(null);

  // States
  // `clansEnabled` n'est plus un interrupteur de la page : c'est la colonne du
  // module Clans, que le menu de ModulePage bascule. On la garde en lecture,
  // parce que la reinitialisation complete l'eteint sans toucher a la ligne du
  // module : la page dit alors « actif » quand /clan refuse de repondre.
  let clansEnabled = $state(false);
  let clansLoaded = $state(false);
  const clansModuleActive = $derived(
    (dashboardStore.state.modules as { id: string; status: string }[]).find((mod) => mod.id === 'clans')?.status === 'active'
  );

  // Relancer passe par la bascule de module : elle ecrit la colonne et la ligne
  // du module ensemble, ce que la route des reglages ne fait que sur un vrai
  // changement d'etat.
  async function resumeClans() {
    await actionState.run(async () => {
      const ok = await updateModuleStatus('clans', 'active');
      if (!ok) throw new Error(m.clan_err_save());
      await refreshData(true);
      return true;
    });
  }
  let currentClanSeason = $state(1);

  let settings = $state<ClanSettingsForm>({ ...DEFAULT_CLAN_SETTINGS });
  let savedSettings = $state<ClanSettingsForm>({ ...DEFAULT_CLAN_SETTINGS });

  // La courbe vient du module de progression : l'aperçu doit refléter le vrai
  // coût des niveaux du serveur, pas la courbe par défaut.
  let levelCurve = $state<LevelCurve>(DEFAULT_LEVEL_CURVE);

  const clanPointsPreview = $derived.by(() => {
    const reference = Math.max(MIN_CLAN_REFERENCE_LEVEL, settings.clanXpReferenceLevel || MIN_CLAN_REFERENCE_LEVEL);
    const levels = [...new Set([2, 10, reference, 50, 100])]
      .filter((level) => level >= MIN_CLAN_REFERENCE_LEVEL && (levelCurve.maxLevel === 0 || level <= levelCurve.maxLevel))
      .sort((a, b) => a - b);
    return levels.map((level) => ({
      level,
      isReference: level === reference,
      points: computeClanLevelUpPoints(level - 1, level, {
        flatPerLevelUp: settings.clanXpPerLevelUp,
        proportional: true,
        referenceLevel: reference,
      }, levelCurve),
    }));
  });
  let clans = $state<ClanEntry[]>([]);
  let taskInProgress = $state<ClansDataResult['taskInProgress']>(null);

  // Season dates states
  let clanSeasonStartsAt = $state<string | null>(null);
  let clanSeasonEndsAt = $state<string | null>(null);
  let planning = $state<SeasonPlanning>(seasonPlanningFrom(null, null));
  let savedPlanning = $state<SeasonPlanning>(seasonPlanningFrom(null, null));

  /** Clans sans QG : le bilan hebdomadaire n'a nulle part où être publié pour eux. */
  const clansWithoutHq = $derived(
    clans.filter((clan) => !clan.generalChannelId).map((clan) => clan.name),
  );

  // Tab routing
  let activeTab = $state<'clans' | 'seasons' | 'points' | 'bets' | 'admin'>('clans');

  let copySuccess = $state(false);
  const publicClanUrl = $derived(
    authStore.selectedGuildId
      ? `${publicOrigin()}/${authStore.selectedGuildId}/clan-rpg`
      : ''
  );

  async function copyPublicClanUrl() {
    if (!publicClanUrl) return;
    await navigator.clipboard.writeText(publicClanUrl);
    copySuccess = true;
    setTimeout(() => { copySuccess = false; }, 2000);
  }

  // Form states
  let formName = $state('');
  let formDescription = $state('');
  let formRoleId = $state('');
  let formGeneralChannelId = $state('');
  let formLeaderRoleId = $state('');

  let availableChannels = $state<{ id: string; name: string; type?: string }[]>([]);
  // Un forum ou un salon média ne reçoit pas de simple message : le bot ne peut rien y publier.
  const channelOptions = $derived(
    availableChannels
      .filter((channel) => channel.type !== 'forum' && channel.type !== 'media')
      .map((channel) => ({ id: channel.id, name: `#${channel.name}` })),
  );

  // Part d'un ajout manuel partie en remboursement de dette, affichée après coup.
  let lastDebtRepaid = $state(0);

  // Points Management tab states & handlers
  // Même borne que l'API : au-delà, c'est une faute de frappe.
  const MAX_MANUAL_POINTS = 1_000_000;
  let selectedClanIdForPoints = $state('');
  let manualPointsAmountClan = $state(100);
  let manualPointsMemberUserId = $state('');
  let manualPointsAmountMember = $state(100);

  // La saisie reste un montant positif : c'est le bouton choisi qui donne le
  // sens, un champ signé se prête trop facilement à un retrait involontaire.
  function isValidPointsAmount(amount: number): boolean {
    return Number.isFinite(amount) && Math.round(amount) >= 1;
  }

  function sanitizePoints(amount: number, direction: 1 | -1): number {
    return direction * Math.max(1, Math.min(MAX_MANUAL_POINTS, Math.round(amount)));
  }

  async function handleClanPoints(direction: 1 | -1) {
    if (!canManageSettings || !selectedClanIdForPoints) return;
    // Un bouton qui ne fait rien passe pour une panne : on dit ce qui manque.
    if (!isValidPointsAmount(manualPointsAmountClan)) {
      actionState.setError(m.clan_err_invalid_amount());
      return;
    }
    await actionState.run(async () => {
      const res = await adjustClanPoints({
        clanId: selectedClanIdForPoints,
        amount: sanitizePoints(manualPointsAmountClan, direction),
      });
      if (!res) throw new Error(direction < 0 ? m.clan_err_remove_clan_points() : m.clan_err_add_clan_points());
      await refreshData(true);
      manualPointsAmountClan = 100;
      return true;
    }, { successMessage: m.clan_success_points_adjusted() });
  }

  async function handleMemberPoints(direction: 1 | -1) {
    if (!canManageSettings || !manualPointsMemberUserId) return;
    if (!isValidPointsAmount(manualPointsAmountMember)) {
      actionState.setError(m.clan_err_invalid_amount());
      return;
    }
    // Remis à zéro avant chaque ajustement : la valeur survit d'un appel à
    // l'autre, et un échec ferait réafficher le remboursement du précédent.
    lastDebtRepaid = 0;

    const adjusted = await actionState.run(async () => {
      const res = await adjustClanPoints({
        clanId: null,
        userId: manualPointsMemberUserId,
        amount: sanitizePoints(manualPointsAmountMember, direction),
      });
      if (!res) throw new Error(direction < 0 ? m.clan_err_remove_member_points() : m.clan_err_add_member_points());
      await refreshData(true);
      manualPointsMemberUserId = '';
      manualPointsAmountMember = 100;
      // Un ajout qui rembourse une dette n'arrive pas entier au classement :
      // sans ce message, la page annoncerait un succès muet et l'écart passerait
      // pour un bug.
      lastDebtRepaid = res.debtRepaid ?? 0;
      return true;
    }, { successMessage: m.clan_success_member_points_adjusted() });

    // Seulement après un succès : `setMessage` efface l'erreur posée par un
    // échec, et l'admin lirait un remboursement à la place de ce qui a raté.
    if (adjusted && lastDebtRepaid > 0) {
      actionState.setMessage(m.clan_points_debt_repaid({ amount: lastDebtRepaid.toLocaleString(dateLocale()) }));
    }
  }

  // ── Onglet Paris ────────────────────────────────────────────────────────────
  // Sélecteur d'ajout de rôle : le composant n'expose pas de callback de
  // changement, on réagit donc à la valeur puis on la vide pour qu'il redevienne
  // un bouton « ajouter » plutôt que d'afficher le dernier rôle choisi.
  let roleToAdd = $state<string | null>('');
  $effect(() => {
    const roleId = roleToAdd;
    if (!roleId) return;
    untrack(() => {
      if (!settings.betResolverRoleIds.includes(roleId)) {
        settings.betResolverRoleIds = [...settings.betResolverRoleIds, roleId];
      }
      roleToAdd = '';
    });
  });

  const betManagerRoles = $derived(
    settings.betResolverRoleIds
      .map((id) => availableRoles.find((role: { id: string }) => role.id === id) ?? { id, name: id })
  );

  function removeBetManagerRole(roleId: string) {
    settings.betResolverRoleIds = settings.betResolverRoleIds.filter((id) => id !== roleId);
  }

  let bets = $state<ClanBetEntry[]>([]);
  let debts = $state<ClanPointDebtEntry[]>([]);
  // Totaux en base : les deux listes s'arrêtent aux 50 premières lignes, et sans
  // eux rien ne dirait qu'il en existe d'autres.
  let betCount = $state(0);
  let debtCount = $state(0);
  let betsLoading = $state(false);
  const betsAction = createAsyncActionState();

  // Dérivé plutôt que constant : les libellés suivent la langue choisie, qui
  // peut changer sans rechargement de la page.
  const betStatusLabels = $derived<Record<string, string>>({
    PENDING: m.clan_bet_status_pending(),
    LOCKED: m.clan_bet_status_locked(),
    ACTIVE: m.clan_bet_status_active(),
    RESOLVED: m.clan_bet_status_resolved(),
    REFUNDED: m.clan_bet_status_refunded(),
    DECLINED: m.clan_bet_status_declined(),
    CANCELLED: m.clan_bet_status_cancelled(),
    EXPIRED: m.clan_bet_status_expired(),
  });

  function betStatusClass(status: string): string {
    if (status === 'ACTIVE') return 'bg-primary/15 text-primary';
    if (status === 'RESOLVED') return 'bg-success/15 text-on-success-container';
    if (status === 'PENDING' || status === 'LOCKED') return 'bg-warning/15 text-on-warning-container';
    return 'bg-surface-container-high/60 text-on-surface-variant';
  }

  // `silent` : un rafraîchissement déclenché par le serveur ne doit pas
  // remplacer la liste par un squelette sous les yeux de qui la lit.
  async function refreshBets(silent = false) {
    if (!silent) betsLoading = true;
    try {
      const res = await fetchClanBets();
      bets = res?.bets ?? [];
      debts = res?.debts ?? [];
      betCount = res?.betCount ?? bets.length;
      debtCount = res?.debtCount ?? debts.length;
    } finally {
      betsLoading = false;
    }
  }

  // Les paris ne sont chargés qu'à l'ouverture de l'onglet : la page est déjà
  // lourde, et la plupart des visites n'y passent jamais.
  $effect(() => {
    if (activeTab === 'bets') {
      untrack(() => { void refreshBets(); });
    }
  });

  // Effacement d'une dette : la part ferme part toujours, le crédit engagé dans
  // des paris en cours seulement si on le demande. Un pari toujours en jeu a été
  // misé en connaissance de cause, l'effacer le rendrait gratuit.
  let debtToClear = $state<ClanPointDebtEntry | null>(null);
  let clearEngagedDebt = $state(false);

  function openDebtClear(debt: ClanPointDebtEntry) {
    if (!canManageSettings) return;
    debtToClear = debt;
    clearEngagedDebt = false;
  }

  async function handleClearDebt() {
    if (!canManageSettings || !debtToClear) return;
    const target = debtToClear;
    const includeEngaged = clearEngagedDebt;
    debtToClear = null;
    let left = 0;
    const done = await betsAction.run(async () => {
      const ok = await clearClanPointDebt(target.userId, includeEngaged);
      if (!ok) return false;
      await refreshBets(true);
      // Ce qui reste dû est relu sur le serveur plutôt que repris du chiffre
      // affiché avant le clic : un pari réglé entre-temps l'aurait démenti.
      left = debts.find((debt) => debt.userId === target.userId)?.amount ?? 0;
      return true;
    }, { successMessage: m.clan_bets_debt_cleared() });

    if (done && left > 0) {
      betsAction.setMessage(m.clan_bets_debt_cleared_partial({ amount: left.toLocaleString(dateLocale()) }));
    }
  }

  let showRebalanceModal = $state(false);

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.clans?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  const availableRoles = $derived(dashboardStore.state.discordRoles || []);

  // Sync state changes with the unsaved changes bar
  $effect(() => {
    const dirty = clanSettingsDirty(settings, savedSettings);

    if (dirty && canManageSettings) {
      untrack(() => {
        unsavedChanges.register({
          id: 'clans',
          label: m.clan_unsaved_label(),
          onSave: () => handleSaveSettings(),
          onReset: () => { settings = { ...savedSettings }; },
        });
      });
    } else if (!dirty) {
      untrack(() => {
        unsavedChanges.release('clans');
      });
    }
  });

  let unsubscribeRealtime: (() => void) | null = null;

  // Polling mechanism while a background operation is active (kept as fallback)
  let pollInterval: ReturnType<typeof setInterval> | null = null;
  let taskWasRunning = false;
  $effect(() => {
    if (taskInProgress && !pollInterval) {
      pollInterval = setInterval(() => {
        void refreshData(true);
      }, 5000); // Polling plus espacé car doublé par les WebSockets
    } else if (!taskInProgress && pollInterval) {
      clearInterval(pollInterval);
      pollInterval = null;
    }

    // « Retirer à tous » recrée les rôles de clan : sans recharger la liste des
    // rôles Discord, la colonne Rôle afficherait un identifiant brut jusqu'au
    // prochain rafraîchissement de la page.
    if (taskWasRunning && !taskInProgress) {
      void dashboardStore.refresh();
    }
    taskWasRunning = !!taskInProgress;
  });

  onDestroy(() => {
    unsubscribeRealtime?.();
    unsavedChanges.release('clans');
    if (pollInterval) {
      clearInterval(pollInterval);
    }
  });

  // Countdown helper
  let timeRemaining = $state('');
  $effect(() => {
    if (clanSeasonEndsAt) {
      const target = new Date(clanSeasonEndsAt).getTime();
      const update = () => {
        const diff = target - Date.now();
        if (diff <= 0) {
          timeRemaining = m.clan_season_ended();
          return;
        }
        const days = Math.floor(diff / (1000 * 60 * 60 * 24));
        const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        timeRemaining = m.clan_season_ends_in({ days, hours, minutes });
      };
      update();
      const interval = setInterval(update, 60000);
      return () => clearInterval(interval);
    } else {
      timeRemaining = m.clan_season_unplanned();
    }
  });

  // Deux chargements peuvent se croiser, ou croiser un enregistrement : une réponse
  // plus ancienne que ce qui est affiché remettrait les valeurs d'avant.
  let lastRequest = 0;
  let lastApplied = 0;

  /** Après un enregistrement : les chargements déjà partis sont périmés, un nouveau les remplace. */
  function reloadAfterSave() {
    lastApplied = ++lastRequest;
    void refreshData(true);
  }

  async function refreshData(silent = false) {
    const request = ++lastRequest;
    if (!silent) loading = true;
    try {
      const res = await fetchClansData();
      if (res && request > lastApplied) {
        lastApplied = request;
        clansEnabled = res.clansEnabled;
        clansLoaded = true;
        currentClanSeason = res.currentClanSeason;
        clanSeasonStartsAt = res.clanSeasonStartsAt;
        clanSeasonEndsAt = res.clanSeasonEndsAt;
        clans = res.clans;
        taskInProgress = res.taskInProgress;

        const loadedSettings = clanSettingsFrom(res);
        settings = keepEdits(settings, savedSettings, loadedSettings);
        savedSettings = loadedSettings;

        const loadedPlanning = seasonPlanningFrom(res.clanSeasonStartsAt, res.clanSeasonEndsAt);
        planning = keepEdits(planning, savedPlanning, loadedPlanning);
        savedPlanning = loadedPlanning;
      }
    } catch (err) {
      console.error(err);
    } finally {
      loadFailed = !clansLoaded;
      if (!silent) loading = false;
    }
  }

  onMount(async () => {
    unsubscribeRealtime = subscribeRealtime({
      reasons: ['clans_updated', 'clan_bets_updated'],
      onUpdate: (event) => {
        const reason = event?.reason;
        if (!reason || reason === 'clans_updated') {
          void refreshData(true);
        }
        // Les paris et les dettes vivent sur leur propre annonce : ils bougent à
        // chaque clic sur Discord, bien plus souvent que les clans, et ne sont
        // rechargés que si l'onglet qui les montre est ouvert.
        if (
          (!reason || reason === 'clan_bets_updated' || reason === 'clans_updated')
          && activeTab === 'bets'
        ) {
          void refreshBets(true);
        }
      },
    });
    await dashboardStore.refresh();
    await refreshData();
    const channelsData = await fetchDiscordChannels().catch(() => null);
    if (channelsData) {
      availableChannels = channelsData.textChannels || [];
    }

    // Sert uniquement à l'aperçu du barème proportionnel, qui dépend du coût
    // réel des niveaux : sans cette lecture il afficherait la courbe par défaut.
    const levelingData = await fetchLevelingData().catch(() => null);
    if (levelingData?.config) {
      levelCurve = normalizeLevelCurve({
        baseXp: levelingData.config.curveBaseXp,
        linearXp: levelingData.config.curveLinearXp,
        exponent: levelingData.config.curveExponent,
        maxLevel: levelingData.config.maxLevel,
      });
    }
  });

  // Dynamically import channels fetch
  import { fetchDiscordChannels } from '../lib/api';

  // Les dates de saison ne passent volontairement pas par ici : elles ont leur
  // propre enregistrement, avec sa validation. Les joindre à chaque sauvegarde
  // de réglage rognait leur seconde au passage, et une plage incohérente encore
  // en cours de saisie faisait échouer la sauvegarde d'un simple interrupteur.
  async function handleSaveSettings(): Promise<boolean> {
    if (!canManageSettings) return false;
    let success = false;
    await actionState.run(async () => {
      const sent = clanSettingsPayload(settings);
      const res = await updateClanSettings(sent);
      if (!res) throw new Error(m.clan_err_save());

      // L'API borne et réordonne certaines valeurs : le formulaire repart de ce qui a
      // réellement été enregistré, sauf pour ce qui a été modifié pendant l'envoi.
      const stored = clanSettingsFrom(res);
      settings = keepEdits(settings, sent, stored);
      savedSettings = stored;
      reloadAfterSave();
      success = true;
      return true;
    }, { successMessage: m.clan_success_settings_saved() });
    return success;
  }

  /** Dates tout juste enregistrées : les champs repartent d'elles. */
  function applySeasonDates(startsAt: string | null, endsAt: string | null) {
    clanSeasonStartsAt = startsAt;
    clanSeasonEndsAt = endsAt;
    savedPlanning = seasonPlanningFrom(startsAt, endsAt);
    planning = { ...savedPlanning };
    reloadAfterSave();
  }

  async function handleSaveSeasonPlanning() {
    if (!canManageSettings) return;
    
    const { startsAt: startsAtIso, endsAt: endsAtIso } = seasonPlanningIso(planning);
    
    if (!startsAtIso || !endsAtIso) {
      actionState.setError(m.clan_err_invalid_dates());
      return;
    }
    
    if (new Date(startsAtIso) >= new Date(endsAtIso)) {
      actionState.setError(m.clan_err_end_before_start());
      return;
    }

    await actionState.run(async () => {
      const res = await updateClanSettings({
        clanSeasonStartsAt: startsAtIso,
        clanSeasonEndsAt: endsAtIso
      });
      if (!res) throw new Error(m.clan_err_save_planning());
      
      applySeasonDates(res.clanSeasonStartsAt, res.clanSeasonEndsAt);
      return true;
    }, { successMessage: m.clan_success_planning_saved() });
  }

  // Remplit les champs date/heure à partir de deux objets Date (heure locale)
  function applyDateRange(start: Date, end: Date) {
    planning = seasonPlanningFrom(start.toISOString(), end.toISOString());
  }

  // Presets de remplissage rapide : début = maintenant, fin = maintenant + N mois
  function applyQuickRange(months: number) {
    const start = new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + months);
    applyDateRange(start, end);
  }

  // Enchaîne la prochaine saison juste après la saison actuelle planifiée,
  // en conservant la même durée (fallback 3 mois si la durée est indéterminée).
  const canChainNextSeason = $derived(!!clanSeasonEndsAt);
  function applyChainAfterCurrent() {
    if (!clanSeasonEndsAt) return;
    const start = new Date(clanSeasonEndsAt);
    let durationMs = 1000 * 60 * 60 * 24 * 90; // ~3 mois par défaut
    if (clanSeasonStartsAt) {
      const d = new Date(clanSeasonEndsAt).getTime() - new Date(clanSeasonStartsAt).getTime();
      if (d > 0) durationMs = d;
    }
    const end = new Date(start.getTime() + durationMs);
    applyDateRange(start, end);
  }

  async function handleClearSeasonPlanning() {
    if (!canManageSettings) return;
    if (!(await confirmDialog.ask({ title: m.clan_confirm_cancel_planning(), variant: 'warning' }))) return;

    await actionState.run(async () => {
      const res = await updateClanSettings({
        clanSeasonStartsAt: null,
        clanSeasonEndsAt: null
      });
      if (!res) throw new Error(m.clan_err_cancel_planning());
      
      applySeasonDates(null, null);
      return true;
    }, { successMessage: m.clan_success_planning_reset() });
  }

  function openCreateModal() {
    editingClan = null;
    formName = '';
    formDescription = '';
    formRoleId = '';
    formGeneralChannelId = '';
    formLeaderRoleId = '';
    actionState.clearFeedback();
    showModal = true;
  }

  function openEditModal(clan: ClanEntry) {
    editingClan = clan;
    formName = clan.name;
    formDescription = clan.description || '';
    formRoleId = clan.roleId;
    formGeneralChannelId = clan.generalChannelId || '';
    formLeaderRoleId = clan.leaderRoleId || '';
    actionState.clearFeedback();
    showModal = true;
  }

  async function handleSaveClan() {
    if (!canManageSettings || !formName || !formRoleId) return;

    await actionState.run(async () => {
      const payload = {
        name: formName,
        description: formDescription || undefined,
        roleId: formRoleId,
        generalChannelId: formGeneralChannelId || null,
        leaderRoleId: formLeaderRoleId || null
      };

      if (editingClan) {
        const res = await updateClan(editingClan.id, payload);
        if (!res) throw new Error(m.clan_err_edit());
        clans = clans.map(c => c.id === editingClan!.id ? { ...res.clan, memberCount: editingClan!.memberCount, totalXp: editingClan!.totalXp } : c);
      } else {
        const res = await createClan(payload);
        if (!res) throw new Error(m.clan_err_create());
        clans = [...clans, { ...res.clan, memberCount: 0, totalXp: 0 }];
      }
      showModal = false;
      await refreshData(true);
      return true;
    }, { successMessage: editingClan ? m.clan_success_edited() : m.clan_success_created() });
  }

  async function handleDeleteClan(clan: ClanEntry) {
    if (!canManageSettings) return;
    if (!(await confirmDialog.danger(m.clan_confirm_delete({ name: clan.name })))) return;

    await actionState.run(async () => {
      const success = await deleteClan(clan.id);
      if (!success) throw new Error(m.clan_err_delete());
      clans = clans.filter(c => c.id !== clan.id);
      return true;
    }, { successMessage: m.clan_success_deleted() });
  }

  type ClanBulkAction = 'clear' | 'reset' | 'distribute' | 'reset-all' | 'rollback';

  // Actions de masse : un mot à recopier avant de lancer, puis l'appel.
  const bulkActions: Record<ClanBulkAction, { word: () => string; description: () => string; success: () => string; run: () => Promise<void> }> = {
    clear: {
      word: () => m.clan_confirm_word_clear(),
      description: () => m.clan_confirm_desc_clear(),
      success: () => m.clan_success_clear_started(),
      run: async () => {
        if (!(await clearClans())) throw new Error(m.clan_err_clear());
      },
    },
    reset: {
      word: () => m.clan_confirm_word_reset(),
      description: () => m.clan_confirm_desc_reset(),
      success: () => m.clan_success_season_started(),
      run: async () => {
        const res = await resetClanSeason();
        if (!res) throw new Error(m.clan_err_reset());
        currentClanSeason = res.currentClanSeason;
      },
    },
    distribute: {
      word: () => m.clan_confirm_word_distribute(),
      description: () => m.clan_confirm_desc_distribute(),
      success: () => m.clan_success_distribute_started(),
      run: async () => {
        if (!(await distributeClans())) throw new Error(m.clan_err_distribute());
      },
    },
    'reset-all': {
      word: () => m.clan_confirm_word_resetall(),
      description: () => `${m.clan_confirm_desc_resetall_warning()} ${m.clan_confirm_desc_resetall()}`,
      success: () => m.clan_success_reset_all(),
      run: async () => {
        if (!(await resetAllClans())) throw new Error(m.clan_err_reset_all());
        clansEnabled = false;
        currentClanSeason = 1;
      },
    },
    rollback: {
      word: () => m.clan_confirm_word_rollback(),
      description: () => m.clan_confirm_desc_rollback({ prev: currentClanSeason - 1, current: currentClanSeason, prevprev: currentClanSeason - 2 }),
      success: () => m.clan_success_rollback(),
      run: async () => {
        const res = await rollbackClanSeason();
        if (!res) throw new Error(m.clan_err_rollback());
        currentClanSeason = res.currentClanSeason;
      },
    },
  };

  async function openConfirmation(type: ClanBulkAction) {
    if (!canManageSettings) return;
    const action = bulkActions[type];
    const confirmed = await confirmDialog.ask({
      title: m.clan_validation_required_title(),
      description: action.description(),
      confirmLabel: m.clan_confirm_btn(),
      cancelLabel: m.clan_cancel_btn(),
      variant: 'danger',
      requireInput: action.word(),
    });
    if (!confirmed) return;

    await actionState.run(async () => {
      await action.run();
      await refreshData(true);
      return true;
    }, { successMessage: action.success() });
  }

  async function handleRebalanceLaunched(message: string) {
    showRebalanceModal = false;
    actionState.setMessage(message);
    await refreshData(true);
  }

  function handleDistribute() {
    if (!canManageSettings) return;
    if (clans.length === 0) {
      toast.error(m.clan_err_no_clan_for_distribute());
      return;
    }
    openConfirmation('distribute');
  }
</script>

<ModulePage
  title={m.clan_page_title()}
  description={m.clan_page_desc()}
  icon="Shield"
  featureKey="clans"
>
  <InlineFeedback state={actionState} />

  {#if clansLoaded && clansModuleActive && !clansEnabled}
    <Callout variant="warning" title={m.clan_paused_title()}>
      {m.clan_paused_desc()}
      {#snippet actions()}
        {#if canManageSettings}
          <Button variant="primary" size="sm" icon="power" loading={actionState.state.loading} onclick={resumeClans}>
            {m.clan_paused_action()}
          </Button>
        {/if}
      {/snippet}
    </Callout>
  {/if}

  <!-- Navigation par Onglets -->
  <div class="flex border-b border-outline-variant/15 mb-6">
    <button aria-pressed={activeTab === 'clans'}
      class="px-5 py-3 text-sm font-semibold border-b-2 transition-all cursor-pointer inline-flex items-center gap-2 {activeTab === 'clans' ? 'border-primary text-primary font-bold bg-primary/5 rounded-t-lg' : 'border-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/30'}"
      onclick={() => activeTab = 'clans'}
    >
      <Papicon icon="Shield" size={15} /> {m.clan_tab_clans()}
    </button>
    <button aria-pressed={activeTab === 'seasons'}
      class="px-5 py-3 text-sm font-semibold border-b-2 transition-all cursor-pointer inline-flex items-center gap-2 {activeTab === 'seasons' ? 'border-primary text-primary font-bold bg-primary/5 rounded-t-lg' : 'border-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/30'}"
      onclick={() => activeTab = 'seasons'}
    >
      <Papicon icon="Calendar" size={15} /> {m.clan_tab_seasons()}
    </button>
    <button aria-pressed={activeTab === 'points'}
      class="px-5 py-3 text-sm font-semibold border-b-2 transition-all cursor-pointer inline-flex items-center gap-2 {activeTab === 'points' ? 'border-primary text-primary font-bold bg-primary/5 rounded-t-lg' : 'border-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/30'}"
      onclick={() => activeTab = 'points'}
    >
      <Papicon icon="Sparkles" size={15} /> {m.clan_tab_points()}
    </button>
    <button aria-pressed={activeTab === 'bets'}
      class="px-5 py-3 text-sm font-semibold border-b-2 transition-all cursor-pointer inline-flex items-center gap-2 {activeTab === 'bets' ? 'border-primary text-primary font-bold bg-primary/5 rounded-t-lg' : 'border-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/30'}"
      onclick={() => activeTab = 'bets'}
    >
      <Papicon icon="Coins" size={15} /> {m.clan_tab_bets()}
    </button>
    <button aria-pressed={activeTab === 'admin'}
      class="px-5 py-3 text-sm font-semibold border-b-2 transition-all cursor-pointer inline-flex items-center gap-2 {activeTab === 'admin' ? 'border-primary text-primary font-bold bg-primary/5 rounded-t-lg' : 'border-transparent text-on-surface-variant hover:text-on-surface hover:bg-surface-container-low/30'}"
      onclick={() => activeTab = 'admin'}
    >
      <Papicon icon="Settings" size={15} /> {m.clan_tab_admin()}
    </button>
  </div>

  {#if loading}
    <div class="space-y-6">
      <Skeleton height="80px" />
      <Skeleton height="300px" />
    </div>
    <div class="flex justify-center mt-4">
      <LoadingHint context="clans" />
    </div>
  {:else if loadFailed}
    <EmptyState icon="Shield" title={m.clan_load_error()} actionLabel={m.common_retry()} actionIcon="Refresh" onAction={() => void refreshData()} />
  {:else}
    {#if activeTab === 'clans'}
    <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-linear-to-r from-tertiary/10 to-secondary/10 border border-tertiary/20 rounded-xl p-6 px-8 shadow-xs relative overflow-hidden group mb-8">
      <div class="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-700" style="background: radial-gradient(circle, color-mix(in srgb, var(--color-tertiary) 5%, transparent) 0%, transparent 70%);"></div>
      <div class="flex items-center gap-4 relative z-10">
        <div class="w-12 h-12 rounded-lg bg-tertiary/10 border border-tertiary/20 flex items-center justify-center text-tertiary shadow-inner transition-transform duration-350">
          <Papicon icon="Globe" size={22} />
        </div>
        <div>
          <p class="text-sm font-semibold text-on-surface">{m.clan_public_banner_title()}</p>
          <p class="text-xs text-on-surface-variant font-medium">{m.clan_public_page_desc()}</p>
        </div>
      </div>
      <div class="flex items-center gap-3 shrink-0 relative z-10 w-full sm:w-auto">
        <a
          href={publicClanUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="flex items-center justify-center gap-2 px-5 py-3 bg-tertiary/20 text-tertiary border border-tertiary/25 rounded-lg text-xs font-semibold hover:bg-tertiary/30 transition-all hover:scale-103 w-full sm:w-auto text-center"
        >
          <Papicon icon="ExternalLink" size={14} />
          {m.clan_public_page_view()}
        </a>
        <button
          onclick={copyPublicClanUrl}
          class="flex items-center justify-center gap-2 px-5 py-3 rounded-lg text-xs font-semibold transition-all hover:scale-103 w-full sm:w-auto {copySuccess ? 'bg-success/15 text-success border border-success/20' : 'bg-surface-container-high/40 text-on-surface-variant border border-outline-variant/10 hover:bg-surface-container-high/60'}"
        >
          {#if copySuccess}
            <Papicon icon="Check" size={14} />
            {m.clan_public_page_copied()}
          {:else}
            <Papicon icon="Copy" size={14} />
            {m.clan_public_page_copy()}
          {/if}
        </button>
      </div>
    </div>
    <div class="grid grid-cols-1 xl:grid-cols-3 gap-8">
      
      <!-- Left side: General Settings -->
      <div class="xl:col-span-1 space-y-6">
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <h3 class="text-lg font-semibold border-b border-outline-variant/15 pb-2 flex items-center gap-2"><Papicon icon="Settings" size={18} /> {m.clan_config_heading()}</h3>

          <div class="space-y-4">
            <div class="flex items-center justify-between">
              <div>
                <span class="text-sm font-medium text-on-surface">{m.clan_autoassign_title()}</span>
                <p class="text-xs text-on-surface-variant">{m.clan_autoassign_desc()}</p>
              </div>
              <ToggleSwitch checked={settings.clanAutoAssignOnJoin} onToggle={(v) => settings.clanAutoAssignOnJoin = v} disabled={!canManageSettings} />
            </div>

            <div class="flex items-center justify-between pt-4 border-t border-outline-variant/10">
              <div>
                <span class="text-sm font-medium text-on-surface">{m.clan_digest_title()}</span>
                <p class="text-xs text-on-surface-variant">{m.clan_digest_desc()}</p>
              </div>
              <ToggleSwitch checked={settings.clanWeeklyDigest} onToggle={(v) => settings.clanWeeklyDigest = v} disabled={!canManageSettings} />
            </div>

            <!-- Le bilan est publie dans le QG : sans salon, un clan n'en recevra jamais,
                 et rien ne le dirait sans ce rappel. -->
            {#if settings.clanWeeklyDigest && clansWithoutHq.length > 0}
              <div class="flex items-start gap-2.5 rounded-xl bg-warning/8 border border-warning/25 px-4 py-3">
                <Papicon icon="Warning" size={14} class="text-warning shrink-0 mt-0.5" />
                <p class="text-xs text-on-surface-variant leading-relaxed">
                  {m.clan_digest_missing_hq({ clans: clansWithoutHq.join(', ') })}
                </p>
              </div>
            {/if}

            <div class="space-y-1.5 pt-4 border-t border-outline-variant/10">
              <label for="clan-points-feed-channel" class="text-sm font-medium text-on-surface">{m.clan_points_feed_title()}</label>
              <p class="text-xs text-on-surface-variant">{m.clan_points_feed_desc()}</p>
              <SearchableSelect
                id="clan-points-feed-channel"
                bind:value={settings.clanPointsFeedChannelId}
                options={channelOptions}
                placeholder={m.clan_points_feed_none()}
                disabled={!canManageSettings}
              />
            </div>
          </div>
        </section>
 
        <!-- Season Rewards / Advantages -->
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <h3 class="text-lg font-semibold border-b border-outline-variant/15 pb-2 flex items-center gap-2"><Papicon icon="Trophy" size={18} class="text-warning" /> {m.clan_rewards_heading()}</h3>

          <div class="space-y-4">
            <div class="space-y-1.5">
              <label for="clan-announcement-channel" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_announcement_channel_label()}</label>
              <SearchableSelect
                id="clan-announcement-channel"
                bind:value={settings.clanAnnouncementChannelId}
                options={[{ id: '', name: m.clan_option_none_disabled() }, ...channelOptions]}
                placeholder={m.clan_select_channel_placeholder()}
                disabled={!canManageSettings}
              />
              <p class="text-2xs text-on-surface-variant mt-1">{m.clan_announcement_channel_desc()}</p>
            </div>

            <div class="space-y-4 pt-2 border-t border-outline-variant/10">
              <div class="flex items-center justify-between">
                <div>
                  <span class="text-sm font-medium text-on-surface">{m.clan_boost_giveaways_title()}</span>
                  <p class="text-xs text-on-surface-variant">{m.clan_boost_giveaways_desc()}</p>
                </div>
                <ToggleSwitch checked={settings.clanRewardGiveaway} onToggle={(v) => settings.clanRewardGiveaway = v} disabled={!canManageSettings} />
              </div>

              <div class="flex items-center justify-between">
                <div>
                  <span class="text-sm font-medium text-on-surface">{m.clan_leader_role_reward_title()}</span>
                  <p class="text-xs text-on-surface-variant">{m.clan_leader_role_reward_desc()}</p>
                </div>
                <ToggleSwitch checked={settings.clanRewardLeaderRole} onToggle={(v) => settings.clanRewardLeaderRole = v} disabled={!canManageSettings} />
              </div>
            </div>
          </div>
        </section>

        <!-- Seasons control -->
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <div class="flex items-center justify-between border-b border-outline-variant/15 pb-2">
            <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Calendar" size={18} /> {m.clan_current_season_heading()}</h3>
            <span class="px-3 py-1 bg-warning/10 text-on-warning-container text-xs font-bold rounded-full">{m.clan_season_badge({ n: currentClanSeason })}</span>
          </div>

          <div class="space-y-4">
            <p class="text-xs text-on-surface-variant">
              {m.clan_season_reset_desc()}
            </p>
            {#if canManageSettings}
              <button
                onclick={() => openConfirmation('reset')}
                class="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-700 hover:bg-amber-800 text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
              >
                <Papicon icon="Refresh" size={14} /> {m.clan_reset_season_btn()}
              </button>
            {/if}
          </div>
        </section>

        <!-- Bulk Task Progress Bar -->
        {#if taskInProgress}
          <section class="bg-primary/5 border border-primary/20 p-6 rounded-xl space-y-4 animate-pulse">
            <h3 class="text-sm font-semibold text-primary flex items-center gap-2">
              <svg aria-hidden="true" class="animate-spin h-4 w-4 text-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
              {m.clan_bg_task_active()}
            </h3>

            <div class="space-y-2">
              <div class="flex justify-between text-xs font-medium text-on-surface-variant">
                <span>{taskInProgress.type === 'distribute' ? m.clan_task_type_distribute() : taskInProgress.type === 'dedupe' ? m.clan_task_type_dedupe() : taskInProgress.type === 'rebalance' ? m.clan_task_type_rebalance() : m.clan_task_type_clear()}</span>
                <span>{taskInProgress.processed} / {taskInProgress.total}</span>
              </div>
              <div class="w-full bg-surface-container-high rounded-full h-2">
                <div class="bg-primary h-2 rounded-full transition-all duration-300" style="width: {taskInProgress.total > 0 ? (taskInProgress.processed / taskInProgress.total) * 100 : 0}%"></div>
              </div>
            </div>
          </section>
        {/if}
      </div>

      <!-- Right side: Clans List & Leaderboard -->
      <div class="xl:col-span-2 space-y-6">
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <div class="flex items-center justify-between border-b border-outline-variant/15 pb-3">
            <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Shield" size={18} /> {m.clan_list_heading()}</h3>
            <div class="flex gap-2">
              {#if canManageSettings}
                <button
                  onclick={() => openConfirmation('clear')}
                  disabled={!!taskInProgress}
                  class="flex items-center gap-1.5 px-3 py-1.5 border border-error/30 hover:bg-error/10 text-error font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                  title={taskInProgress ? m.clan_task_running_hint() : m.clan_clear_all_title()}
                >
                  <Papicon icon="Trash" size={12} /> {m.clan_clear_all_btn()}
                </button>
                <button
                  onclick={handleDistribute}
                  disabled={!!taskInProgress}
                  class="flex items-center gap-1.5 px-3 py-1.5 bg-secondary/15 hover:bg-secondary/25 text-secondary font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-secondary/15"
                  title={taskInProgress ? m.clan_task_running_hint() : m.clan_distribute_title()}
                >
                  <Papicon icon="Users" size={12} /> {m.clan_distribute_btn()}
                </button>
                {#if clans.length > 1}
                  <button
                    onclick={() => showRebalanceModal = true}
                    disabled={!!taskInProgress}
                    class="flex items-center gap-1.5 px-3 py-1.5 border border-outline-variant/30 hover:bg-surface-container-high/60 text-on-surface-variant font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                    title={taskInProgress ? m.clan_task_running_hint() : m.clan_rebalance_btn_title()}
                  >
                    <Papicon icon="ArrowLeftRight" size={12} /> {m.clan_rebalance_btn()}
                  </button>
                {/if}
                <button
                  onclick={openCreateModal}
                  class="btn btn-primary btn-sm"
                >
                  <Papicon icon="Add" size={12} /> {m.clan_new_btn()}
                </button>
              {/if}
            </div>
          </div>

          {#if clans.length === 0}
            <div class="flex flex-col items-center justify-center py-12 text-center">
              <p class="text-sm text-on-surface-variant font-medium">{m.clan_empty_title()}</p>
              <p class="text-xs text-on-surface-variant">{m.clan_empty_desc()}</p>
            </div>
          {:else}
            <!-- Clans table -->
            <div class="overflow-x-auto">
              <table aria-label={m.clan_list_heading()} class="w-full text-left border-collapse">
                <thead>
                  <tr class="border-b border-outline-variant/10 text-xs font-semibold text-on-surface-variant">
                    <th scope="col" class="pb-3">{m.clan_col_name()}</th>
                    <th scope="col" class="pb-3">{m.clan_col_role()}</th>
                    <th scope="col" class="pb-3">{m.clan_col_general_channel()}</th>
                    <th scope="col" class="pb-3">{m.clan_col_leader_role()}</th>
                    <th scope="col" class="pb-3 text-center">{m.clan_col_members()}</th>
                    <th scope="col" class="pb-3 text-right">{m.clan_col_total_xp()}</th>
                    {#if canManageSettings}
                      <th scope="col" class="pb-3 text-right">{m.clan_col_actions()}</th>
                    {/if}
                  </tr>
                </thead>
                <tbody class="divide-y divide-outline-variant/10">
                  {#each clans as clan}
                    <tr class="hover:bg-surface-container-low/20 transition-colors">
                      <td class="py-4">
                        <span class="font-bold text-sm text-on-surface">{clan.name}</span>
                        {#if clan.description}
                          <p class="text-xs text-on-surface-variant max-w-[200px] truncate">{clan.description}</p>
                        {/if}
                      </td>
                      <td class="py-4">
                        <span class="px-2 py-1 bg-surface-container-high rounded text-xs text-on-surface-variant">
                          {availableRoles.find(r => r.id === clan.roleId)?.name || m.clan_id_fallback({ id: clan.roleId })}
                        </span>
                      </td>
                      <td class="py-4">
                        {#if clan.generalChannelId}
                          <span class="text-xs text-on-surface-variant">
                            #{availableChannels.find(ch => ch.id === clan.generalChannelId)?.name || m.clan_id_fallback({ id: clan.generalChannelId })}
                          </span>
                        {:else}
                          <span class="text-xs text-on-surface-variant italic">{m.clan_none_label()}</span>
                        {/if}
                      </td>
                      <td class="py-4">
                        {#if clan.leaderRoleId}
                          <span class="px-2 py-1 bg-primary/10 rounded text-xs text-primary font-medium">
                            {availableRoles.find(r => r.id === clan.leaderRoleId)?.name || m.clan_id_fallback({ id: clan.leaderRoleId })}
                          </span>
                        {:else}
                          <span class="text-xs text-on-surface-variant italic">{m.clan_none_label()}</span>
                        {/if}
                      </td>
                      <td class="py-4 text-center font-medium text-xs text-on-surface">
                        {clan.memberCount ?? 0}
                      </td>
                      <td class="py-4 text-right font-bold text-xs text-warning">
                        {(clan.totalXp ?? 0).toLocaleString(dateLocale())} XP
                      </td>
                      {#if canManageSettings}
                        <td class="py-4 text-right space-x-2">
                          <button
                            onclick={() => openEditModal(clan)}
                            class="p-1.5 hover:bg-surface-container-high rounded-lg text-on-surface-variant transition-colors cursor-pointer inline-flex"
                            title={m.clan_edit_title()}
                          >
                            <Papicon icon="Edit" size={14} />
                          </button>
                          <button
                            onclick={() => handleDeleteClan(clan)}
                            disabled={!!taskInProgress}
                            class="p-1.5 hover:bg-error/10 text-error rounded-lg transition-colors cursor-pointer inline-flex"
                            title={taskInProgress ? m.clan_task_running_hint() : m.clan_delete_title()}
                          >
                            <Papicon icon="Trash" size={14} />
                          </button>
                        </td>
                      {/if}
                    </tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
        </section>
      </div>
    </div>

    {:else if activeTab === 'seasons'}
      <div class="grid grid-cols-1 xl:grid-cols-3 gap-8">
        
        <!-- Left Column: Current Season Status Card -->
        <div class="xl:col-span-1 space-y-6">
          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
            <div class="flex items-center justify-between border-b border-outline-variant/15 pb-3">
              <h3 class="text-lg font-semibold flex items-center gap-2">
                <Papicon icon="calendar" size={16} class="text-primary" />
                {m.clan_current_season_heading()}
              </h3>
              <span class="px-3 py-1 bg-warning/10 text-on-warning-container text-xs font-bold rounded-full">{m.clan_season_badge({ n: currentClanSeason })}</span>
            </div>

            <div class="space-y-4">
              <div class="p-4 bg-surface-container-high/20 rounded-xl border border-outline-variant/10 space-y-3">
                <span class="text-xs font-semibold text-on-surface-variant block">{m.clan_time_remaining_label()}</span>
                <div class="flex items-center gap-2">
                  <span class="text-xl font-extrabold text-on-surface">{timeRemaining}</span>
                </div>
                {#if clanSeasonStartsAt && clanSeasonEndsAt}
                  <p class="text-2xs text-on-surface-variant leading-relaxed">
                    {m.clan_season_start_label({ date: new Date(clanSeasonStartsAt).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) })}
                    <br />
                    {m.clan_season_end_label({ date: new Date(clanSeasonEndsAt).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) })}
                  </p>
                {/if}
              </div>

              <p class="text-xs text-on-surface-variant leading-relaxed">
                {m.clan_season_close_desc()}
              </p>

              {#if canManageSettings}
                <button
                  type="button"
                  onclick={() => openConfirmation('reset')}
                  class="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-700 hover:bg-amber-800 text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                >
                  <Papicon icon="Refresh" size={14} /> {m.clan_close_season_btn()}
                </button>
              {/if}
            </div>
          </section>
        </div>

        <!-- Right Column: Schedule / Planning Form -->
        <div class="xl:col-span-2 space-y-6">
          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
            <h3 class="text-lg font-semibold border-b border-outline-variant/15 pb-2 flex items-center gap-2">
              <Papicon icon="flag" size={16} class="text-secondary" />
              {m.clan_plan_season_heading()}
            </h3>

            {#if canManageSettings}
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-xs font-semibold text-on-surface-variant mr-1">{m.clan_quick_fill_label()}</span>
                <button type="button" onclick={() => applyQuickRange(1)} class="px-2.5 py-1 bg-surface-container-high/50 hover:bg-primary/15 hover:text-primary text-on-surface-variant text-2xs font-semibold rounded-md transition-colors cursor-pointer">{m.clan_month_1()}</button>
                <button type="button" onclick={() => applyQuickRange(3)} class="px-2.5 py-1 bg-surface-container-high/50 hover:bg-primary/15 hover:text-primary text-on-surface-variant text-2xs font-semibold rounded-md transition-colors cursor-pointer">{m.clan_quarter()}</button>
                <button type="button" onclick={() => applyQuickRange(6)} class="px-2.5 py-1 bg-surface-container-high/50 hover:bg-primary/15 hover:text-primary text-on-surface-variant text-2xs font-semibold rounded-md transition-colors cursor-pointer">{m.clan_month_6()}</button>
                <button type="button" onclick={() => applyQuickRange(12)} class="px-2.5 py-1 bg-surface-container-high/50 hover:bg-primary/15 hover:text-primary text-on-surface-variant text-2xs font-semibold rounded-md transition-colors cursor-pointer">{m.clan_year_1()}</button>
                {#if canChainNextSeason}
                  <button type="button" onclick={applyChainAfterCurrent} class="px-2.5 py-1 bg-secondary/15 hover:bg-secondary/25 text-secondary text-2xs font-semibold rounded-md transition-colors cursor-pointer flex items-center gap-1" title={m.clan_chain_title()}>
                    <Papicon icon="Refresh" size={11} /> {m.clan_chain_btn()}
                  </button>
                {/if}
              </div>
            {/if}

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <!-- Début de saison -->
              <div class="space-y-2">
                <span class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_start_date_label()}</span>
                <div class="grid grid-cols-3 gap-2">
                  <input aria-label={m.clan_start_date_label()}
                    type="date"
                    bind:value={planning.startDate}
                    class="col-span-2 bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-medium"
                    disabled={!canManageSettings}
                  />
                  <input aria-label={m.clan_start_time()}
                    type="time"
                    bind:value={planning.startTime}
                    class="col-span-1 bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-medium"
                    disabled={!canManageSettings}
                  />
                </div>
              </div>

              <!-- Fin de saison -->
              <div class="space-y-2">
                <span class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_end_date_label()}</span>
                <div class="grid grid-cols-3 gap-2">
                  <input aria-label={m.clan_end_date_label()}
                    type="date"
                    bind:value={planning.endDate}
                    class="col-span-2 bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-medium"
                    disabled={!canManageSettings}
                  />
                  <input aria-label={m.clan_end_time()}
                    type="time"
                    bind:value={planning.endTime}
                    class="col-span-1 bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-medium"
                    disabled={!canManageSettings}
                  />
                </div>
              </div>
            </div>

            <div class="p-4 bg-primary/5 border border-primary/20 rounded-xl text-xs text-primary leading-relaxed space-y-1">
              <p class="font-bold flex items-center gap-1.5"><Papicon icon="Lightbulb" size={13} /> {m.clan_auto_renew_title()}</p>
              <p>{m.clan_auto_renew_desc()}</p>
              {#if clanSeasonStartsAt && clanSeasonEndsAt}
                <p class="pt-1 flex items-center gap-1.5 text-primary/90">
                  <Papicon icon="Refresh" size={12} /> {m.clan_auto_renew_active()}
                </p>
              {:else}
                <p class="pt-1 text-primary/70">{m.clan_auto_renew_inactive()}</p>
              {/if}
            </div>

            {#if canManageSettings}
              <div class="flex items-center justify-end gap-3 pt-4 border-t border-outline-variant/10">
                <button
                  type="button"
                  onclick={handleClearSeasonPlanning}
                  class="px-4 py-2 border border-outline-variant/30 text-on-surface hover:bg-surface-container-high/40 font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                  disabled={!clanSeasonStartsAt && !clanSeasonEndsAt && !planning.startDate && !planning.endDate}
                >
                  {m.clan_cancel_planning_btn()}
                </button>
                <button
                  type="button"
                  onclick={handleSaveSeasonPlanning}
                  class="btn btn-primary btn-sm"
                  use:explainDisabled={(!planning.startDate) ? m.common_reason_fill_field() : (!planning.endDate) ? m.common_reason_fill_field() : ''}
                >
                  {m.clan_save_planning_btn()}
                </button>
              </div>
            {/if}
          </section>
        </div>

      </div>

    {:else if activeTab === 'points'}
      <div class="grid grid-cols-1 xl:grid-cols-3 gap-8">
        
        <!-- Left Column: Points Configuration (Module Toggle) -->
        <div class="xl:col-span-1 space-y-6">
          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
            <h3 class="text-lg font-semibold border-b border-outline-variant/15 pb-2 flex items-center gap-2">
              <Papicon icon="Settings" size={16} class="text-primary" />
              {m.clan_points_config_heading()}
            </h3>

            <div class="space-y-4">
              <div class="flex items-center justify-between">
                <div>
                  <span class="text-sm font-medium text-on-surface">{m.clan_levelup_gain_title()}</span>
                  <p class="text-xs text-on-surface-variant">{m.clan_levelup_gain_desc()}</p>
                </div>
                <ToggleSwitch checked={settings.clanXpFromLevelUp} onToggle={(v) => settings.clanXpFromLevelUp = v} disabled={!canManageSettings} />
              </div>

              {#if settings.clanXpFromLevelUp}
                <div class="space-y-1.5 pt-2 border-t border-outline-variant/10 animate-in slide-in-from-top-2 duration-200">
                  <label for="clan-xp-levelup-amount" class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_levelup_points_label()}</label>
                  <div class="flex items-center gap-2">
                    <input
                      id="clan-xp-levelup-amount"
                      type="number"
                      bind:value={settings.clanXpPerLevelUp}
                      min="0"
                      class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                      disabled={!canManageSettings}
                    />
                    <span class="text-xs text-on-surface-variant font-semibold shrink-0">{m.clan_xp_per_level_unit()}</span>
                  </div>
                </div>

                <div class="flex items-center justify-between pt-3 border-t border-outline-variant/10">
                  <div>
                    <span class="text-sm font-medium text-on-surface">{m.clan_proportional_title()}</span>
                    <p class="text-xs text-on-surface-variant">{m.clan_proportional_desc()}</p>
                  </div>
                  <ToggleSwitch checked={settings.clanXpLevelUpProportional} onToggle={(v) => settings.clanXpLevelUpProportional = v} disabled={!canManageSettings} />
                </div>

                {#if settings.clanXpLevelUpProportional}
                  <div class="space-y-3 pt-2 animate-in slide-in-from-top-2 duration-200">
                    <div class="space-y-1.5">
                      <label for="clan-xp-reference-level" class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_reference_level_label()}</label>
                      <input
                        id="clan-xp-reference-level"
                        type="number"
                        bind:value={settings.clanXpReferenceLevel}
                        min={MIN_CLAN_REFERENCE_LEVEL}
                        max="1000"
                        class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                        disabled={!canManageSettings}
                      />
                      <!-- Un champ vidé vaut `null` le temps de la saisie. -->
                      {#if settings.clanXpReferenceLevel && settings.clanXpPerLevelUp}
                        <p class="text-2xs text-on-surface-variant ml-1">{m.clan_reference_level_hint({ level: settings.clanXpReferenceLevel, points: settings.clanXpPerLevelUp })}</p>
                      {/if}
                    </div>

                    <div class="rounded-lg border border-outline-variant/10 bg-surface-container-high/20 overflow-hidden">
                      <table aria-label={m.a11y_tbl_level_points()} class="w-full text-left">
                        <thead>
                          <tr class="border-b border-outline-variant/10">
                            <th scope="col" class="px-4 py-2 text-xs font-semibold text-on-surface-variant">{m.clan_preview_level()}</th>
                            <th scope="col" class="px-4 py-2 text-right text-xs font-semibold text-on-surface-variant">{m.clan_preview_points()}</th>
                          </tr>
                        </thead>
                        <tbody class="divide-y divide-outline-variant/5">
                          {#each clanPointsPreview as row}
                            <tr class:font-bold={row.isReference}>
                              <td class="px-4 py-2 text-xs text-on-surface-variant">{m.clan_preview_level_n({ level: row.level })}</td>
                              <td class="px-4 py-2 text-right text-xs text-primary font-semibold">{row.points.toLocaleString()}</td>
                            </tr>
                          {/each}
                        </tbody>
                      </table>
                    </div>
                  </div>
                {/if}
              {/if}

              <div class="flex items-center justify-between pt-4 border-t border-outline-variant/10">
                <div>
                  <span class="text-sm font-medium text-on-surface">{m.clan_boost_gain_title()}</span>
                  <p class="text-xs text-on-surface-variant">{m.clan_boost_gain_desc()}</p>
                </div>
                <ToggleSwitch checked={settings.clanXpFromBoost} onToggle={(v) => settings.clanXpFromBoost = v} disabled={!canManageSettings} />
              </div>

              {#if settings.clanXpFromBoost}
                <div class="space-y-1.5 pt-2 border-t border-outline-variant/10 animate-in slide-in-from-top-2 duration-200">
                  <label for="clan-xp-boost-amount" class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_boost_points_label()}</label>
                  <div class="flex items-center gap-2">
                    <input
                      id="clan-xp-boost-amount"
                      type="number"
                      bind:value={settings.clanXpPerBoost}
                      min="0"
                      class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                      disabled={!canManageSettings}
                    />
                    <span class="text-xs text-on-surface-variant font-semibold shrink-0">{m.clan_boost_points_unit()}</span>
                  </div>
                </div>
              {/if}
            </div>
          </section>

        </div>

        <!-- Right Column: Manual Points Adjustments -->
        <div class="xl:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-6 items-start">

          <!-- Card 1: Add points to a Clan -->
          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
            <h3 class="text-lg font-semibold border-b border-outline-variant/15 pb-2 flex items-center gap-2">
              <Papicon icon="Shield" size={16} class="text-warning" />
              {m.clan_points_clan_heading()}
            </h3>

            <div class="space-y-4">
              <div class="space-y-1.5">
                <label for="manual-points-clan-select" class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_select_clan_label()}</label>
                <SearchableSelect
                  id="manual-points-clan-select"
                  bind:value={selectedClanIdForPoints}
                  options={clans.map(c => ({ id: c.id, name: c.name }))}
                  placeholder={m.clan_choose_clan_placeholder()}
                  disabled={!canManageSettings}
                />
              </div>

              <div class="space-y-1.5">
                <label for="manual-points-clan-amount" class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_xp_amount_label()}</label>
                <input
                  id="manual-points-clan-amount"
                  type="number"
                  step="1"
                  min="1"
                  max={MAX_MANUAL_POINTS}
                  bind:value={manualPointsAmountClan}
                  class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                  disabled={!canManageSettings}
                />
              </div>

              {#if canManageSettings}
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onclick={() => handleClanPoints(1)}
                    class="btn btn-primary btn-sm w-full"
                    disabled={!selectedClanIdForPoints}
                  >
                    <Papicon icon="Sparkles" size={14} /> {m.clan_adjust_clan_points_btn()}
                  </button>
                  <button
                    type="button"
                    onclick={() => handleClanPoints(-1)}
                    class="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-error/10 hover:bg-error/20 text-on-error-container border border-error/20 font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                    disabled={!selectedClanIdForPoints}
                  >
                    <Papicon icon="Minus" size={14} /> {m.clan_remove_clan_points_btn()}
                  </button>
                </div>
              {/if}
            </div>
          </section>

          <!-- Card 2: Add points to a Member -->
          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
            <h3 class="text-lg font-semibold border-b border-outline-variant/15 pb-2 flex items-center gap-2">
              <Papicon icon="user" size={16} class="text-secondary" />
              {m.clan_points_member_heading()}
            </h3>

            <div class="space-y-4">
              <div class="space-y-1.5">
                <label for="manual-points-member-user-id" class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_member_id_label()}</label>
                <MemberSearchSelect
                  id="manual-points-member-user-id"
                  bind:value={manualPointsMemberUserId}
                  placeholder={m.clan_id_placeholder()}
                  disabled={!canManageSettings}
                />
              </div>

              <div class="space-y-1.5">
                <label for="manual-points-member-amount" class="text-xs font-semibold text-on-surface-variant block ml-1">{m.clan_xp_amount_label()}</label>
                <input
                  id="manual-points-member-amount"
                  type="number"
                  step="1"
                  min="1"
                  max={MAX_MANUAL_POINTS}
                  bind:value={manualPointsAmountMember}
                  class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                  disabled={!canManageSettings}
                />
              </div>

              {#if canManageSettings}
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onclick={() => handleMemberPoints(1)}
                    class="btn btn-primary btn-sm w-full"
                    use:explainDisabled={(!manualPointsMemberUserId) ? m.common_reason_fill_field() : ''}
                  >
                    <Papicon icon="Sparkles" size={14} /> {m.clan_adjust_member_points_btn()}
                  </button>
                  <button
                    type="button"
                    onclick={() => handleMemberPoints(-1)}
                    class="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-error/10 hover:bg-error/20 text-on-error-container border border-error/20 font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                    use:explainDisabled={(!manualPointsMemberUserId) ? m.common_reason_fill_field() : ''}
                  >
                    <Papicon icon="Minus" size={14} /> {m.clan_remove_member_points_btn()}
                  </button>
                </div>
              {/if}
            </div>
          </section>

        </div>
      </div>
    {:else if activeTab === 'bets'}
      <div class="space-y-6" transition:fade={{ duration: 150 }}>
        <InlineFeedback state={betsAction} />

        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <div class="flex items-start justify-between gap-4 border-b border-outline-variant/15 pb-3">
            <div>
              <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Coins" size={18} /> {m.clan_bets_heading()}</h3>
              <p class="text-xs text-on-surface-variant mt-1">{m.clan_bets_desc()}</p>
            </div>
            <ToggleSwitch checked={settings.betsEnabled} onToggle={(v) => settings.betsEnabled = v} disabled={!canManageSettings} />
          </div>

          {#if !clansEnabled}
            <p class="text-xs text-on-warning-container bg-warning/10 border border-warning/20 rounded-lg px-4 py-3">
              {m.clan_bets_requires_clans()}
            </p>
          {/if}

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div class="space-y-1.5">
              <label for="bet-channel" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_channel_label()}</label>
              <SearchableSelect
                id="bet-channel"
                bind:value={settings.betChannelId}
                options={[{ id: '', name: m.clan_option_none_disabled() }, ...channelOptions]}
                placeholder={m.clan_select_channel_placeholder()}
                disabled={!canManageSettings}
              />
              <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_channel_desc()}</p>
            </div>

            <div class="space-y-1.5">
              <label for="bet-announcement-channel" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_announcement_label()}</label>
              <SearchableSelect
                id="bet-announcement-channel"
                bind:value={settings.betAnnouncementChannelId}
                options={[{ id: '', name: m.clan_option_none_disabled() }, ...channelOptions]}
                placeholder={m.clan_select_channel_placeholder()}
                disabled={!canManageSettings}
              />
              <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_announcement_desc()}</p>
            </div>
          </div>

          <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-outline-variant/10">
            <div class="space-y-1.5">
              <label for="bet-min-stake" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_min_stake_label()}</label>
              <input
                id="bet-min-stake"
                type="number"
                bind:value={settings.betMinStake}
                min={BET_STAKE_FLOOR}
                max={BET_STAKE_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings}
              />
            </div>
            <div class="space-y-1.5">
              <label for="bet-max-stake" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_max_stake_label()}</label>
              <input
                id="bet-max-stake"
                type="number"
                bind:value={settings.betMaxStake}
                min={BET_STAKE_FLOOR}
                max={BET_STAKE_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings}
              />
            </div>
            <div class="space-y-1.5">
              <label for="bet-max-open" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_max_open_label()}</label>
              <input
                id="bet-max-open"
                type="number"
                bind:value={settings.betMaxOpenPerMember}
                min="1"
                max={BET_OPEN_PER_MEMBER_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings}
              />
            </div>
            <div class="space-y-1.5">
              <label for="bet-window" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_window_label()}</label>
              <input
                id="bet-window"
                type="number"
                bind:value={settings.betAcceptWindowHours}
                min={BET_ACCEPT_WINDOW_HOURS_MIN}
                max={BET_ACCEPT_WINDOW_HOURS_MAX}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings}
              />
            </div>
          </div>

        </section>

        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
          <div class="border-b border-outline-variant/15 pb-3">
            <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Shield" size={18} /> {m.clan_bets_managers_heading()}</h3>
            <p class="text-xs text-on-surface-variant mt-1">{m.clan_bets_managers_desc()}</p>
          </div>

          <ul class="text-xs text-on-surface-variant space-y-1 list-disc list-inside">
            <li>{m.clan_bets_managers_scope_winner()}</li>
            <li>{m.clan_bets_managers_scope_cancel()}</li>
          </ul>

          {#if betManagerRoles.length > 0}
            <div class="flex flex-wrap gap-2">
              {#each betManagerRoles as role (role.id)}
                <span class="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-primary/15 border border-primary/40 text-primary">
                  @{role.name}
                  <button
                    type="button"
                    class="cursor-pointer hover:text-on-surface disabled:opacity-40"
                    aria-label={m.clan_bets_managers_remove({ role: role.name })}
                    use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                    onclick={() => removeBetManagerRole(role.id)}
                  >
                    ×
                  </button>
                </span>
              {/each}
            </div>
          {:else}
            <p class="text-xs text-on-warning-container bg-warning/10 border border-warning/20 rounded-lg px-4 py-3">
              {m.clan_bets_managers_empty()}
            </p>
          {/if}

          <div class="space-y-1.5">
            <label for="bet-manager-add" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_managers_add_label()}</label>
            <SearchableSelect
              id="bet-manager-add"
              bind:value={roleToAdd}
              options={availableRoles
                .filter((role: { id: string }) => !settings.betResolverRoleIds.includes(role.id))
                .map((role: { id: string; name: string }) => ({ id: role.id, name: `@${role.name}` }))}
              placeholder={m.clan_bets_managers_add_placeholder()}
              disabled={!canManageSettings}
            />
            <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_managers_admin_note()}</p>
          </div>
        </section>

        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <div class="border-b border-outline-variant/15 pb-3">
            <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Users" size={18} /> {m.clan_bets_shapes_heading()}</h3>
            <p class="text-xs text-on-surface-variant mt-1">{m.clan_bets_shapes_desc()}</p>
          </div>

          <div class="space-y-4">
            <div class="flex items-center justify-between gap-4">
              <div>
                <span class="text-sm font-medium text-on-surface">{m.clan_bets_allow_pool_title()}</span>
                <p class="text-xs text-on-surface-variant">{m.clan_bets_allow_pool_desc()}</p>
              </div>
              <ToggleSwitch checked={settings.betAllowPool} onToggle={(v) => settings.betAllowPool = v} disabled={!canManageSettings} />
            </div>

            <div class="flex items-center justify-between gap-4">
              <div>
                <span class="text-sm font-medium text-on-surface">{m.clan_bets_allow_teams_title()}</span>
                <p class="text-xs text-on-surface-variant">{m.clan_bets_allow_teams_desc()}</p>
              </div>
              <ToggleSwitch checked={settings.betAllowTeams} onToggle={(v) => settings.betAllowTeams = v} disabled={!canManageSettings} />
            </div>

            <div class="flex items-center justify-between gap-4">
              <div>
                <span class="text-sm font-medium text-on-surface">{m.clan_bets_allow_open_title()}</span>
                <p class="text-xs text-on-surface-variant">{m.clan_bets_allow_open_desc()}</p>
              </div>
              <ToggleSwitch checked={settings.betAllowOpen} onToggle={(v) => settings.betAllowOpen = v} disabled={!canManageSettings} />
            </div>
          </div>

          <div class="space-y-1.5">
            <label for="bet-stake-mode" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_stake_mode_label()}</label>
            <select
              id="bet-stake-mode"
              bind:value={settings.betStakeMode}
              class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all"
              disabled={!canManageSettings}
            >
              <option value="PER_MEMBER">{m.clan_bets_stake_mode_per_member()}</option>
              <option value="PER_SIDE">{m.clan_bets_stake_mode_per_side()}</option>
            </select>
            <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_stake_mode_desc()}</p>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div class="space-y-1.5">
              <label for="bet-max-participants" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_max_participants_label()}</label>
              <input
                id="bet-max-participants"
                type="number"
                bind:value={settings.betMaxParticipants}
                min={BET_PARTICIPANTS_MIN}
                max={BET_PARTICIPANTS_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings}
              />
              <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_max_participants_desc()}</p>
            </div>

            <div class="space-y-1.5">
              <label for="bet-max-sides" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_max_sides_label()}</label>
              <input
                id="bet-max-sides"
                type="number"
                bind:value={settings.betMaxSides}
                min={BET_SIDES_MIN}
                max={BET_SIDES_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings || !settings.betAllowTeams}
              />
              <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_max_sides_desc()}</p>
            </div>
          </div>
        </section>

        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <div class="flex items-start justify-between gap-4 border-b border-outline-variant/15 pb-3">
            <div>
              <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="Trophy" size={18} /> {m.clan_bets_reward_heading()}</h3>
              <p class="text-xs text-on-surface-variant mt-1">{m.clan_bets_reward_desc()}</p>
            </div>
            <ToggleSwitch checked={settings.betSeasonRewardEnabled} onToggle={(v) => settings.betSeasonRewardEnabled = v} disabled={!canManageSettings} />
          </div>

          <div class="space-y-1.5">
            <label for="bet-reward-role" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_reward_role_label()}</label>
            <SearchableSelect
              id="bet-reward-role"
              bind:value={settings.betSeasonRewardRoleId}
              options={availableRoles.map((role: { id: string; name: string }) => ({ id: role.id, name: `@${role.name}` }))}
              placeholder={m.clan_bets_reward_role_placeholder()}
              disabled={!canManageSettings || !settings.betSeasonRewardEnabled}
            />
            <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_reward_role_desc()}</p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div class="space-y-1.5">
              <label for="bet-reward-1" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_reward_top1_label()}</label>
              <input
                id="bet-reward-1"
                type="number"
                bind:value={settings.betRewardTop1}
                min="0"
                max={BET_SEASON_REWARD_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings || !settings.betSeasonRewardEnabled}
              />
            </div>
            <div class="space-y-1.5">
              <label for="bet-reward-2" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_reward_top2_label()}</label>
              <input
                id="bet-reward-2"
                type="number"
                bind:value={settings.betRewardTop2}
                min="0"
                max={BET_SEASON_REWARD_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings || !settings.betSeasonRewardEnabled}
              />
            </div>
            <div class="space-y-1.5">
              <label for="bet-reward-3" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_reward_top3_label()}</label>
              <input
                id="bet-reward-3"
                type="number"
                bind:value={settings.betRewardTop3}
                min="0"
                max={BET_SEASON_REWARD_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings || !settings.betSeasonRewardEnabled}
              />
            </div>
          </div>
          <p class="text-2xs text-on-surface-variant">{m.clan_bets_reward_amounts_desc()}</p>
        </section>

        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-6">
          <div class="flex items-start justify-between gap-4 border-b border-outline-variant/15 pb-3">
            <div>
              <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon icon="AlertTriangle" size={18} class="text-warning" /> {m.clan_bets_debt_heading()}</h3>
              <p class="text-xs text-on-surface-variant mt-1">{m.clan_bets_debt_desc()}</p>
            </div>
            <ToggleSwitch checked={settings.betAllowDebt} onToggle={(v) => settings.betAllowDebt = v} disabled={!canManageSettings} />
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div class="space-y-1.5">
              <label for="bet-max-debt" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_bets_max_debt_label()}</label>
              <input
                id="bet-max-debt"
                type="number"
                bind:value={settings.betMaxDebt}
                min="0"
                max={BET_DEBT_CEILING}
                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30 transition-all font-bold"
                disabled={!canManageSettings || !settings.betAllowDebt}
              />
              <p class="text-2xs text-on-surface-variant mt-1">{m.clan_bets_max_debt_desc()}</p>
            </div>

            <div class="flex items-center justify-between gap-4">
              <div>
                <span class="text-sm font-medium text-on-surface">{m.clan_bets_debt_reset_title()}</span>
                <p class="text-xs text-on-surface-variant">{m.clan_bets_debt_reset_desc()}</p>
              </div>
              <ToggleSwitch checked={settings.betDebtResetOnSeason} onToggle={(v) => settings.betDebtResetOnSeason = v} disabled={!canManageSettings || !settings.betAllowDebt} />
            </div>
          </div>

          {#if debts.length > 0}
            <div class="space-y-2 pt-2 border-t border-outline-variant/10">
              <p class="text-xs font-semibold text-on-surface-variant">{m.clan_bets_debt_list_label()}</p>
              {#each debts as debt (debt.userId)}
                <div class="flex items-center justify-between gap-4 bg-surface-container-high/30 rounded-lg px-4 py-2.5">
                  <span class="text-sm text-on-surface truncate">{debt.displayName ?? debt.userId}</span>
                  <div class="flex items-center gap-3 shrink-0">
                    <span class="text-sm font-bold text-warning text-right">
                      {debt.amount.toLocaleString(dateLocale())} pts
                      {#if debt.engaged > 0}
                        <span class="block text-2xs font-medium text-on-surface-variant">
                          {m.clan_bets_debt_engaged_hint({ amount: debt.engaged.toLocaleString(dateLocale()) })}
                        </span>
                      {/if}
                    </span>
                    <button
                      type="button"
                      class="text-xs font-semibold text-error hover:underline cursor-pointer disabled:opacity-40"
                      use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                      onclick={() => openDebtClear(debt)}
                    >
                      {m.clan_bets_debt_clear()}
                    </button>
                  </div>
                </div>
              {/each}
              {#if debtCount > debts.length}
                <p class="text-2xs text-on-surface-variant italic pt-1">
                  {m.clan_bets_list_truncated({ shown: debts.length, total: debtCount })}
                </p>
              {/if}
            </div>
          {:else}
            <p class="text-xs text-on-surface-variant pt-2 border-t border-outline-variant/10">{m.clan_bets_debt_empty()}</p>
          {/if}
        </section>

        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
          <h3 class="text-lg font-semibold border-b border-outline-variant/15 pb-2 flex items-center gap-2"><Papicon icon="Calendar" size={18} /> {m.clan_bets_history_heading()}</h3>

          {#if betsLoading}
            <Skeleton height="160px" />
          {:else if bets.length === 0}
            <p class="text-xs text-on-surface-variant">{m.clan_bets_history_empty()}</p>
          {:else}
            <div class="space-y-2">
              {#each bets as bet (bet.id)}
                <div class="bg-surface-container-high/30 rounded-lg px-4 py-3 space-y-1.5">
                  <div class="flex items-start justify-between gap-4">
                    <span class="text-sm font-medium text-on-surface">{bet.subject}</span>
                    <span class="px-2 py-0.5 rounded-full text-2xs font-bold shrink-0 {betStatusClass(bet.status)}">
                      {betStatusLabels[bet.status] ?? bet.status}
                    </span>
                  </div>
                  <div class="text-xs text-on-surface-variant space-y-0.5">
                    {#each bet.sides as side (side.id)}
                      <p class:font-semibold={side.won} class:text-primary={side.won}>
                        {#if side.won}<Papicon icon="Crown" size={12} class="inline-block align-[-0.2em] mr-0.5" />{/if}{side.label}{side.capacity ? ` (${side.members.length}/${side.capacity})` : ''} ·
                        {#if side.members.length === 0}
                          <span>-</span>
                        {:else}
                          {side.members
                            .map((entry) => (entry.displayName ?? entry.userId) + (entry.clanName ? ` (${entry.clanName})` : ''))
                            .join(', ')}
                        {/if}
                      </p>
                    {/each}
                  </div>
                  <p class="text-2xs text-on-surface-variant">
                    {m.clan_bets_history_line({
                      stake: bet.stake.toLocaleString(dateLocale()),
                      pot: bet.pot.toLocaleString(dateLocale()),
                      season: bet.season,
                    })}
                    {#if bet.creditUsed > 0}· <Papicon icon="Card" size={11} class="inline-block align-[-0.2em] mr-0.5" />{m.clan_bets_history_credit({ amount: bet.creditUsed.toLocaleString(dateLocale()) })}{/if}
                  </p>
                </div>
              {/each}
              {#if betCount > bets.length}
                <p class="text-2xs text-on-surface-variant italic pt-1">
                  {m.clan_bets_list_truncated({ shown: bets.length, total: betCount })}
                </p>
              {/if}
            </div>
          {/if}
        </section>
      </div>
    {:else if activeTab === 'admin'}
        <div class="grid grid-cols-1 md:grid-cols-2 gap-6" transition:fade={{ duration: 150 }}>
          
          <!-- Card 1: Recommencer à la Saison 1 (Reset All) -->
          <section class="bg-surface-container-low/40 border border-error/20 p-6 rounded-xl space-y-6 flex flex-col justify-between">
            <div class="space-y-4">
              <h3 class="text-lg font-semibold border-b border-error/10 pb-2 flex items-center gap-2 text-error">
                <Papicon icon="AlertTriangle" size={16} />
                {m.clan_reset_all_heading()}
              </h3>

              <p class="text-xs text-on-surface-variant leading-relaxed">
                {m.clan_reset_all_desc()}
              </p>

              <div class="p-3 bg-error/10 rounded-lg border border-error/10 text-on-error-container text-xs flex gap-2">
                <Papicon icon="Info" size={16} class="shrink-0 mt-0.5" />
                <span><strong>{m.clan_reset_all_warning_prefix()}</strong> {m.clan_reset_all_warning({ tab: m.clan_tab_seasons() })}</span>
              </div>
            </div>

            {#if canManageSettings}
              <button
                type="button"
                onclick={() => openConfirmation('reset-all')}
                disabled={!!taskInProgress}
                title={taskInProgress ? m.clan_task_running_hint() : undefined}
                class="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-rose-700 hover:bg-rose-800 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer mt-4"
              >
                <Papicon icon="Trash" size={14} /> {m.clan_reset_all_btn()}
              </button>
            {/if}
          </section>

          <!-- Card 2: Annuler la dernière saison (Rollback) -->
          <section class="bg-surface-container-low/40 border border-orange-500/20 p-6 rounded-xl space-y-6 flex flex-col justify-between">
            <div class="space-y-4">
              <h3 class="text-lg font-semibold border-b border-orange-500/10 pb-2 flex items-center gap-2 text-on-warning-container">
                <Papicon icon="RotateCcw" size={16} />
                {m.clan_rollback_heading()}
              </h3>

              <p class="text-xs text-on-surface-variant leading-relaxed">
                {m.clan_rollback_desc1({ current: currentClanSeason, prev: currentClanSeason - 1 })}
              </p>

              <p class="text-xs text-on-surface-variant leading-relaxed">
                {m.clan_rollback_desc2({ current: currentClanSeason, prevprev: currentClanSeason - 2 })}
              </p>
            </div>

            {#if canManageSettings}
              <button
                type="button"
                onclick={() => openConfirmation('rollback')}
                class="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-orange-700 hover:bg-orange-800 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer mt-4"
                disabled={currentClanSeason <= 1}
              >
                <Papicon icon="RotateCcw" size={14} /> {m.clan_rollback_heading()}
              </button>
            {/if}
          </section>

        </div>
      {/if}
    {/if}
</ModulePage>

<Modal bind:open={showModal} title={editingClan ? m.clan_modal_edit_title() : m.clan_modal_create_title()} subtitle={m.clan_modal_desc()} size="md" closeOnBackdropClick={false}>
  <form id="clan-form" onsubmit={(e) => { e.preventDefault(); handleSaveClan(); }} class="space-y-4">
    <!-- La page affiche déjà ce refus, mais derrière la fenêtre. -->
    {#if actionState.state.error}<Callout variant="danger">{actionState.state.error}</Callout>{/if}
    <div class="space-y-1.5">
      <label for="clan-name" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_name_label()}</label>
      <input
        id="clan-name"
        type="text"
        bind:value={formName}
        placeholder={m.clan_name_placeholder()}
        class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
        required
        disabled={!canManageSettings}
      />
    </div>

    <div class="space-y-1.5">
      <label for="clan-desc" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_desc_label()}</label>
      <textarea
        id="clan-desc"
        bind:value={formDescription}
        placeholder={m.clan_desc_placeholder()}
        class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none h-20"
        disabled={!canManageSettings}
      ></textarea>
    </div>

    <div class="space-y-1.5">
      <label for="clan-role" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_role_label()}</label>
      <SearchableSelect
        id="clan-role"
        bind:value={formRoleId}
        options={availableRoles.map(r => ({ id: r.id, name: r.name }))}
        placeholder={m.clan_role_placeholder()}
        disabled={!canManageSettings}
      />
    </div>

    <div class="space-y-1.5">
      <label for="clan-channel" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_general_channel_label()}</label>
      <SearchableSelect
        id="clan-channel"
        bind:value={formGeneralChannelId}
        options={[{ id: '', name: m.clan_option_none_disabled() }, ...channelOptions]}
        placeholder={m.clan_general_channel_placeholder()}
        disabled={!canManageSettings}
      />
    </div>

    <div class="space-y-1.5">
      <label for="clan-leader-role" class="text-xs font-semibold text-on-surface-variant ml-1">{m.clan_leader_role_label()}</label>
      <SearchableSelect
        id="clan-leader-role"
        bind:value={formLeaderRoleId}
        options={[{ id: '', name: m.clan_option_none_disabled() }, ...availableRoles.map(r => ({ id: r.id, name: `@${r.name}` }))]}
        placeholder={m.clan_leader_role_placeholder()}
        disabled={!canManageSettings}
      />
    </div>
  </form>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (showModal = false)}>{m.clan_cancel_btn()}</Button>
    <Button variant="primary" type="submit" form="clan-form" disabled={!canManageSettings}>{m.clan_save_btn()}</Button>
  {/snippet}
</Modal>

{#if showRebalanceModal}
  <ClanRebalanceModal
    {clans}
    onclose={() => showRebalanceModal = false}
    onlaunched={handleRebalanceLaunched}
  />
{/if}

<Modal open={debtToClear !== null} onClose={() => (debtToClear = null)} title={m.clan_bets_debt_clear_title()} size="sm">
  {#if debtToClear}
    {@const target = debtToClear}
    <div class="space-y-4">
      <p class="text-sm font-bold text-warning">
        {target.displayName ?? target.userId} · {target.amount.toLocaleString(dateLocale())} pts
      </p>
      <p class="text-xs text-on-surface-variant">{m.clan_bets_debt_clear_desc()}</p>
      {#if target.engaged > 0}
        <div class="space-y-3 bg-surface-container-high/40 rounded-lg p-4">
          <p class="text-xs text-on-surface-variant">
            {m.clan_bets_debt_clear_engaged_note({ amount: target.engaged.toLocaleString(dateLocale()) })}
          </p>
          <label class="flex items-center gap-3 text-sm text-on-surface cursor-pointer">
            <input type="checkbox" bind:checked={clearEngagedDebt} class="w-4 h-4 accent-rose-500 cursor-pointer" />
            {m.clan_bets_debt_clear_include_engaged()}
          </label>
        </div>
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (debtToClear = null)}>{m.clan_cancel_btn()}</Button>
    <Button
      variant="danger"
      onclick={handleClearDebt}
      disabled={!debtToClear || (debtToClear.firm <= 0 && !clearEngagedDebt)}
    >
      {m.clan_bets_debt_clear()}
    </Button>
  {/snippet}
</Modal>

