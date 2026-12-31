<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import type { BotRoleAccess } from '@kotbo/contracts';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import { seasonPreviewLines } from '../lib/clanSeasonPreview';
  import { m } from '../lib/i18n';
  import InlineFeedback from '../lib/components/InlineFeedback.svelte';
  import LoadingHint from '../lib/components/LoadingHint.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import { Button, Callout, EmptyState, Tabs, type TabItem } from '../lib/components/ui';
  import ClanBetsTab from '../lib/components/clans/ClanBetsTab.svelte';
  import ClanDangerTab from '../lib/components/clans/ClanDangerTab.svelte';
  import ClanEditorModal from '../lib/components/clans/ClanEditorModal.svelte';
  import ClanListTab from '../lib/components/clans/ClanListTab.svelte';
  import ClanPointsTab from '../lib/components/clans/ClanPointsTab.svelte';
  import ClanRebalanceModal from '../lib/components/clans/ClanRebalanceModal.svelte';
  import ClanSeasonsTab from '../lib/components/clans/ClanSeasonsTab.svelte';
  import type { ClanChannel, ClanDiscord, ClanRole } from '../lib/components/clans/clanOptions';
  import {
    fetchClanSeasonPreview,
    fetchClansData,
    fetchDiscordChannels,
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
    type ClanEntry,
    type ClansDataResult,
  } from '../lib/api';
  import {
    DEFAULT_CLAN_SETTINGS,
    clanSettingsDirty,
    clanSettingsFrom,
    clanSettingsPayload,
    clanTabDirty,
    keepEdits,
    seasonPlanningFrom,
    seasonPlanningIso,
    type ClanSettingsForm,
    type SeasonPlanning,
  } from '../lib/clanSettingsForm';

  type ClanTab = 'clans' | 'seasons' | 'points' | 'bets' | 'admin';

  const actionState = createAsyncActionState();
  let loading = $state(true);
  /** Premier chargement raté : la page ne montre pas de réglages par défaut, qu'on enregistrerait par erreur. */
  let loadFailed = $state(false);
  let activeTab = $state<ClanTab>('clans');

  // `clansEnabled` n'est plus un interrupteur de la page : c'est la colonne du
  // module Clans, que le menu de ModulePage bascule. On la garde en lecture,
  // parce que la reinitialisation complete l'eteint sans toucher a la ligne du
  // module : la page dit alors « actif » quand /clan refuse de repondre.
  let clansEnabled = $state(false);
  let clansLoaded = $state(false);
  const clansModuleActive = $derived(
    (dashboardStore.state.modules as { id: string; status: string }[]).find((mod) => mod.id === 'clans')?.status === 'active'
  );

  let clans = $state<ClanEntry[]>([]);
  let currentClanSeason = $state(1);
  let lastWinningClanId = $state<string | null>(null);
  let taskInProgress = $state<ClansDataResult['taskInProgress']>(null);
  let botRoleAccess = $state<BotRoleAccess | null>(null);
  /**
   * Une opération de masse peut recréer les rôles de clan : jusqu'au rechargement
   * de la liste Discord, les nouveaux passeraient pour des rôles introuvables.
   */
  let rolesOutdated = $state(false);
  let channels = $state<ClanChannel[]>([]);

  let settings = $state<ClanSettingsForm>({ ...DEFAULT_CLAN_SETTINGS });
  let savedSettings = $state<ClanSettingsForm>({ ...DEFAULT_CLAN_SETTINGS });

  let clanSeasonStartsAt = $state<string | null>(null);
  let clanSeasonEndsAt = $state<string | null>(null);
  let planning = $state<SeasonPlanning>(seasonPlanningFrom(null, null));
  let savedPlanning = $state<SeasonPlanning>(seasonPlanningFrom(null, null));

  /** Fenêtre du clan : `null` fermée, `{ clan: null }` pour une création. */
  let editor = $state<{ clan: ClanEntry | null } | null>(null);
  let showRebalanceModal = $state(false);

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.clans?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  const discord = $derived<ClanDiscord>({
    // @everyone porte l'id du serveur : il ne peut être ni un clan ni un chef.
    roles: ((dashboardStore.state.discordRoles || []) as ClanRole[]).filter((role) => role.id !== authStore.selectedGuildId),
    channels,
    botRoleAccess: rolesOutdated ? null : botRoleAccess,
  });

  // Des clans à égalité gagnent ensemble : l'API joint leurs identifiants par des virgules.
  const lastWinners = $derived(
    clans.filter((clan) => lastWinningClanId?.split(',').includes(clan.id)).map((clan) => clan.name).join(', ') || null,
  );

  const publicUrl = $derived(
    authStore.selectedGuildId ? `${window.location.origin}/${authStore.selectedGuildId}/clan-rpg` : ''
  );

  const planningDirty = $derived(JSON.stringify(planning) !== JSON.stringify(savedPlanning));
  const modifiedBadge = (dirty: boolean) => (dirty ? m.bdy_tab_modified() : undefined);

  const tabItems = $derived<TabItem[]>([
    { id: 'clans', label: m.clan_tab_clans(), icon: 'Swords', badge: modifiedBadge(clanTabDirty('clans', settings, savedSettings)) },
    { id: 'seasons', label: m.clan_tab_seasons(), icon: 'Calendar', badge: modifiedBadge(planningDirty || clanTabDirty('seasons', settings, savedSettings)) },
    { id: 'points', label: m.clan_tab_points(), icon: 'Award', badge: modifiedBadge(clanTabDirty('points', settings, savedSettings)) },
    { id: 'bets', label: m.clan_tab_bets(), icon: 'Coins', badge: modifiedBadge(clanTabDirty('bets', settings, savedSettings)) },
    { id: 'admin', label: m.clan_tab_admin(), icon: 'AlertTriangle' },
  ]);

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
    if (taskInProgress) {
      rolesOutdated = true;
    } else if (taskWasRunning) {
      void dashboardStore.refresh().finally(() => { rolesOutdated = !!taskInProgress; });
    }
    taskWasRunning = !!taskInProgress;
  });

  onDestroy(() => {
    unsubscribeRealtime?.();
    unsavedChanges.release('clans');
    if (pollInterval) clearInterval(pollInterval);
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
        lastWinningClanId = res.lastWinningClanId;
        botRoleAccess = res.botRoleAccess ?? null;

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
      reasons: ['clans_updated'],
      onUpdate: () => void refreshData(true),
    });
    await dashboardStore.refresh();
    await refreshData();
    channels = (await fetchDiscordChannels().catch(() => null))?.textChannels ?? [];
  });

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

  function openEditor(clan: ClanEntry | null) {
    // La fenêtre montre l'erreur de son enregistrement, pas celle d'une action d'avant.
    actionState.clearFeedback();
    editor = { clan };
  }

  function closeEditor() {
    actionState.clearFeedback();
    editor = null;
  }

  async function handleSaveClan(payload: Parameters<typeof createClan>[0]) {
    if (!canManageSettings || !editor) return;
    const edited = editor.clan;

    await actionState.run(async () => {
      const res = edited ? await updateClan(edited.id, payload) : await createClan(payload);
      if (!res) throw new Error(edited ? m.clan_err_edit() : m.clan_err_create());
      editor = null;
      await refreshData(true);
      return true;
    }, { successMessage: edited ? m.clan_success_edited() : m.clan_success_created() });
  }

  async function handleDeleteClan(clan: ClanEntry) {
    if (!canManageSettings) return;
    if (!(await confirmDialog.danger(m.clan_confirm_delete({ name: clan.name }), m.clan_confirm_delete_desc()))) return;

    await actionState.run(async () => {
      const success = await deleteClan(clan.id);
      if (!success) throw new Error(m.clan_err_delete());
      clans = clans.filter((entry) => entry.id !== clan.id);
      return true;
    }, { successMessage: m.clan_success_deleted() });
  }

  type ClanBulkAction = 'clear' | 'reset' | 'distribute' | 'reset-all' | 'rollback';

  // Actions de masse : un mot à recopier avant de lancer, puis l'appel.
  const bulkActions: Record<ClanBulkAction, { word: () => string; description: () => string; impacts?: () => Promise<string[]>; success: () => string; run: () => Promise<void> }> = {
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
      impacts: async () => seasonPreviewLines(await fetchClanSeasonPreview().catch(() => null)),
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
      description: () => m.clan_confirm_desc_resetall(),
      success: () => m.clan_success_reset_all(),
      run: async () => {
        if (!(await resetAllClans())) throw new Error(m.clan_err_reset_all());
        clansEnabled = false;
        currentClanSeason = 1;
      },
    },
    rollback: {
      word: () => m.clan_confirm_word_rollback(),
      description: () => m.clan_confirm_desc_rollback({ prev: currentClanSeason - 1, current: currentClanSeason }),
      success: () => m.clan_success_rollback(),
      run: async () => {
        const res = await rollbackClanSeason();
        if (!res) throw new Error(m.clan_err_rollback());
        currentClanSeason = res.currentClanSeason;
      },
    },
  };

  /** Aperçu en cours de calcul, avant d'ouvrir la confirmation. */
  let preparing = $state(false);

  async function openConfirmation(type: ClanBulkAction) {
    if (!canManageSettings || preparing) return;
    const action = bulkActions[type];
    preparing = true;
    const impacts = await action.impacts?.();
    preparing = false;
    const confirmed = await confirmDialog.ask({
      title: m.clan_validation_required_title(),
      description: action.description(),
      confirmLabel: m.clan_confirm_btn(),
      cancelLabel: m.clan_cancel_btn(),
      variant: 'danger',
      requireInput: action.word(),
      impacts,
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
</script>

<ModulePage
  title={m.clan_page_title()}
  description={m.clan_page_desc()}
  icon="Swords"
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

  <Tabs label={m.clan_tabs_label()} tabs={tabItems} active={activeTab} onchange={(id) => (activeTab = id as ClanTab)} class="mb-6" />

  {#if loading}
    <div class="space-y-6">
      <Skeleton height="80px" />
      <Skeleton height="300px" />
    </div>
    <div class="flex justify-center mt-4">
      <LoadingHint context="clans" />
    </div>
  {:else if loadFailed}
    <EmptyState icon="Swords" title={m.clan_load_error()} actionLabel={m.common_retry()} actionIcon="Refresh" onAction={() => void refreshData()} />
  {:else if activeTab === 'clans'}
    <ClanListTab
      bind:form={settings}
      {clans}
      {discord}
      {publicUrl}
      task={taskInProgress}
      {canManageSettings}
      onCreate={() => openEditor(null)}
      onEdit={openEditor}
      onDelete={handleDeleteClan}
      onDistribute={() => openConfirmation('distribute')}
      onRebalance={() => (showRebalanceModal = true)}
      onClear={() => openConfirmation('clear')}
    />
  {:else if activeTab === 'seasons'}
    <ClanSeasonsTab
      bind:form={settings}
      bind:planning
      season={currentClanSeason}
      startsAt={clanSeasonStartsAt}
      endsAt={clanSeasonEndsAt}
      lastWinner={lastWinners}
      {discord}
      saving={actionState.state.loading}
      {canManageSettings}
      closing={preparing}
      onCloseSeason={() => openConfirmation('reset')}
      onSavePlanning={handleSaveSeasonPlanning}
      onClearPlanning={handleClearSeasonPlanning}
    />
  {:else if activeTab === 'points'}
    <ClanPointsTab bind:form={settings} {clans} {discord} {canManageSettings} onAdjusted={() => refreshData(true)} />
  {:else if activeTab === 'bets'}
    <ClanBetsTab bind:form={settings} {discord} {clansEnabled} {canManageSettings} />
  {:else}
    <ClanDangerTab
      season={currentClanSeason}
      taskRunning={!!taskInProgress}
      {canManageSettings}
      onRollback={() => openConfirmation('rollback')}
      onResetAll={() => openConfirmation('reset-all')}
    />
  {/if}
</ModulePage>

{#if editor}
  <ClanEditorModal
    clan={editor.clan}
    takenRoleIds={clans.filter((clan) => clan.id !== editor?.clan?.id).map((clan) => clan.roleId)}
    {discord}
    saving={actionState.state.loading}
    error={actionState.state.error}
    onclose={closeEditor}
    onsave={handleSaveClan}
  />
{/if}

{#if showRebalanceModal}
  <ClanRebalanceModal
    {clans}
    onclose={() => (showRebalanceModal = false)}
    onlaunched={handleRebalanceLaunched}
  />
{/if}
