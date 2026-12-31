<script lang="ts">
  import AiAssist from '../lib/components/AiAssist.svelte';
  import { dialogFocus } from '../lib/actions/dialogFocus';
  import { explainDisabled } from '../lib/actions/explainDisabled';
  import { m, dateLocale } from '../lib/i18n';
  import { onMount, onDestroy, untrack, type ComponentProps } from 'svelte';
  import type { SanctionReportItem, SanctionTable } from '@kotbo/contracts';
  import { router } from 'tinro';
  import { resolveTabFromUrl, gotoTab } from '../lib/tabRouting';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { Tabs, Button, Callout } from '../lib/components/ui';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { canModerateFeature } from '../lib/permissions.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import { portal } from '../lib/actions/portal';
  import { authStore } from '../lib/stores/auth.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import SanctionOverview from '../lib/components/sanctions/SanctionOverview.svelte';
  import Menu, { type MenuItem } from '../lib/components/ui/Menu.svelte';
  import SanctionActionBadge from '../lib/components/sanctions/SanctionActionBadge.svelte';
  import UserDisplay from '../lib/components/UserDisplay.svelte';
  import { formatRelative } from '../lib/components/staff/format';
  import { activeTemporary, dayKey, sanctionKind, type SanctionKind } from '../lib/sanctions/overview';
  import ActiveSanctions from '../lib/components/sanctions/ActiveSanctions.svelte';
  import ActionButton from '../lib/components/ActionButton.svelte';
  import OriginBadge from '../lib/components/ui/OriginBadge.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import FormInput from '../lib/components/FormInput.svelte';
  import SanctionDossier from '../lib/components/sanctions/SanctionDossier.svelte';
  import SanctionReportView from '../lib/components/sanctions/SanctionReportView.svelte';
  import ColumnSortFilter, { type ColumnFilterOption } from '../lib/components/sanctions/ColumnSortFilter.svelte';
  import MemberCaseModal from '../lib/components/LazyMemberCaseModal.svelte';
  import { MemberCaseState } from '../lib/memberCase.svelte';
  import { createSanctionReport, deleteSanction, updateSanctionReport, updateGlobalSettings, fetchFeatureConfigurations, updateSanctionTables, dashboardFetch } from '../lib/api';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import { channelDisplayName } from '../lib/channelUtils';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import RolePermissionSettings from '../lib/components/RolePermissionSettings.svelte';
  import { buildBrokenRulesPayload, buildReportRuleOptions, getRuleIdsFromBrokenRules, getRulesFromBrokenRules } from '../lib/sanctions/reportRules';
  import EvidenceInputList from '../lib/components/sanctions/EvidenceInputList.svelte';
  import DeletedSanctions from '../lib/components/sanctions/DeletedSanctions.svelte';
  import ImportSanctionsModal from '../lib/components/sanctions/ImportSanctionsModal.svelte';
  import { normalizeEvidenceLinks, sanitizeEvidenceLinks } from '../lib/sanctions/evidenceLinks';
  import { toLocalInputValue } from '../lib/datetimeLocal';
  import { durationLabel, statusLabel, toDateTimeLocal, typeLabel } from '../lib/sanctions/formatters';
  import { DEFAULT_TIER_DURATION_SECONDS, MAX_TIER_REPEAT, actionPatch, groupTiers, patchGroup, removeGroup, resizeGroup, type TierLike } from '../lib/sanctions/tierGroups';
  import { filterAndSortSanctions, type SanctionFilters, type SortField, type SortOption, type Sanction } from '../lib/sanctions/filterSort';
  import { collapseSanctionGroups } from '@kotbo/shared';
  import { Timeline, type TimelineItem } from '@kotbo/ui';
  import { liftSanction } from '../lib/api';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { downloadSingleSheetXlsx } from '../lib/xlsxExport';
  import { exportRows } from '../lib/exportData';
  import ExportDropdown from '../lib/components/analytics/ExportDropdown.svelte';
import DiscordAutomodEvents from '../lib/components/automod/DiscordAutomodEvents.svelte';

  // « appeals » est rendu par la page enveloppe (security/Sanctions) : il figure ici pour que l'onglet existe.
  const sanctionTabs = ['sanctions', 'active', 'settings', 'appeals', 'automod'] as const;
  let activeTab = $state('sanctions');

  $effect(() => {
    const _path = $router.path;
    activeTab = resolveTabFromUrl('/security/sanctions', sanctionTabs, 'sanctions');
  });

  const saveAction = createAsyncActionState();

  // Config partagée avec le module Appels de bannissement (BanAppealConfig.notifyOnBanDM) :
  // même valeur, éditable depuis les deux écrans.
  let banAppealNotifyOnBanDM = $state(false);
  let banAppealNotifySaving = $state(false);

  async function loadBanAppealNotifyConfig() {
    try {
      const res = await dashboardFetch(`/appeals/config`);
      if (res.ok) {
        const data = await res.json();
        banAppealNotifyOnBanDM = data.config?.notifyOnBanDM ?? false;
      }
    } catch { /* ignore */ }
  }

  async function toggleBanAppealNotify(value: boolean) {
    const previous = banAppealNotifyOnBanDM;
    banAppealNotifyOnBanDM = value;
    banAppealNotifySaving = true;
    try {
      const res = await dashboardFetch(`/appeals/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notifyOnBanDM: value })
      });
      if (!res.ok) throw new Error();
    } catch {
      banAppealNotifyOnBanDM = previous;
      toast.error(m.sc_update_error());
    } finally {
      banAppealNotifySaving = false;
    }
  }

  let selectedTableIndex = $state(0);
  let newTableName = $state('');
  let showAddTableField = $state(false);

  function addSanctionTable() {
    const name = newTableName.trim();
    if (!name) return;
    if (guildSettings.sanctionTables.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      toast.error(m.sc_scale_exists());
      return;
    }

    guildSettings.sanctionTables.push({
      id: '',
      name,
      tiers: [
        {
          id: '',
          level: 1,
          action: 'WARN',
          durationSeconds: null,
          weight: 1,
          customReason: m.sc_auto_warn_reason({ name })
        }
      ]
    });
    newTableName = '';
    showAddTableField = false;
    selectedTableIndex = guildSettings.sanctionTables.length - 1;
  }

  async function deleteSanctionTable(index: number) {
    if (!(await confirmDialog.danger(m.sc_delete_table_q(), m.sc_delete_table_warn()))) {
      return;
    }
    guildSettings.sanctionTables.splice(index, 1);
    if (selectedTableIndex >= guildSettings.sanctionTables.length) {
      selectedTableIndex = Math.max(0, guildSettings.sanctionTables.length - 1);
    }
  }

  function addTier(tableIndex: number) {
    const table = guildSettings.sanctionTables[tableIndex];
    if (!table) return;
    const nextLevel = table.tiers.length + 1;
    
    let defaultAction = 'WARN';
    let defaultDuration = null;
    if (table.tiers.length > 0) {
      const prevTier = table.tiers[table.tiers.length - 1];
      defaultAction = prevTier.action === 'WARN' ? 'TIMEOUT' : prevTier.action === 'TIMEOUT' ? 'KICK' : 'BAN';
      defaultDuration = defaultAction === 'TIMEOUT' ? DEFAULT_TIER_DURATION_SECONDS : null;
    }

    table.tiers.push({
      id: '',
      level: nextLevel,
      action: defaultAction,
      durationSeconds: defaultDuration,
      weight: 1,
      customReason: m.sc_repeat_reason({ name: table.name, level: nextLevel })
    });
  }

  // Une ligne de l'éditeur couvre un groupe de paliers identiques qui se suivent (« × N ») :
  // chaque modification s'applique à tout le groupe, qui reste ainsi regroupé.
  function removeTierGroup(tableIndex: number, start: number, count: number) {
    const table = guildSettings.sanctionTables[tableIndex];
    if (!table) return;
    table.tiers = removeGroup(table.tiers, start, count);
  }

  function patchTierGroup(tableIndex: number, start: number, count: number, patch: Partial<TierLike>) {
    const table = guildSettings.sanctionTables[tableIndex];
    if (!table) return;
    table.tiers = patchGroup(table.tiers, start, count, patch);
  }

  function setTierRepeat(tableIndex: number, start: number, count: number, nextCount: number) {
    const table = guildSettings.sanctionTables[tableIndex];
    if (!table) return;
    table.tiers = resizeGroup(table.tiers, start, count, nextCount);
  }

  const TIER_ACTION_LABELS: Record<string, () => string> = {
    TIMEOUT: () => m.sc_action_timeout(),
    KICK: () => m.sc_action_kick(),
    TEMP_BAN: () => m.sc_action_temp_ban(),
    BAN: () => m.sc_action_ban(),
    SOFTBAN: () => m.sc_action_softban(),
  };

  /** Libellé d'un palier dans le résumé : « Rappel », « Timeout 1h »… */
  function tierSummaryLabel(tier: TierLike): string {
    const base = tier.action === 'WARN' ? typeLabel('WARN', tier.weight) : (TIER_ACTION_LABELS[tier.action]?.() ?? tier.action);
    return ['TIMEOUT', 'TEMP_BAN'].includes(tier.action) && tier.durationSeconds ? `${base} ${formatSeconds(tier.durationSeconds)}` : base;
  }

  function getDurationValue(seconds: number | null): number {
    if (!seconds) return 1;
    if (seconds % 86400 === 0) return seconds / 86400;
    if (seconds % 3600 === 0) return seconds / 3600;
    if (seconds % 60 === 0) return seconds / 60;
    return seconds;
  }

  function getDurationUnit(seconds: number | null): 'm' | 'h' | 'd' {
    if (!seconds) return 'h';
    if (seconds % 86400 === 0) return 'd';
    if (seconds % 3600 === 0) return 'h';
    return 'm';
  }

  function tierWeightLabel(weight: number): string {
    if (weight === 0) return m.da_automod_warn_weight_0();
    if (weight === 3) return m.aegis_weight_3();
    if (weight === 2) return m.aegis_weight_2();
    return m.aegis_weight_1();
  }

  function updateTierDuration(tableIndex: number, start: number, count: number, value: number, unit: 'm' | 'h' | 'd') {
    let multiplier = 60;
    if (unit === 'h') multiplier = 3600;
    if (unit === 'd') multiplier = 86400;

    patchTierGroup(tableIndex, start, count, { durationSeconds: value * multiplier });
  }

  function exportTableToImage(table: SanctionTable) {
    if (!table) return;

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = 600;
    const headerHeight = 140;
    const tierHeight = 110;
    const footerHeight = 60;
    const height = headerHeight + (table.tiers.length * tierHeight) + footerHeight;

    const scale = window.devicePixelRatio || 2;
    canvas.width = width * scale;
    canvas.height = height * scale;
    ctx.scale(scale, scale);

    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#0a192f');
    bgGrad.addColorStop(0.5, '#020c1b');
    bgGrad.addColorStop(1, '#001a33');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const glow1 = ctx.createRadialGradient(100, 100, 50, 200, 200, 500);
    glow1.addColorStop(0, 'rgba(79, 70, 229, 0.25)');
    glow1.addColorStop(1, 'rgba(79, 70, 229, 0)');
    ctx.fillStyle = glow1;
    ctx.fillRect(0, 0, width, height);

    const glow2 = ctx.createRadialGradient(width - 100, height - 100, 50, width - 200, height - 200, 400);
    glow2.addColorStop(0, 'rgba(0, 229, 255, 0.2)');
    glow2.addColorStop(1, 'rgba(0, 229, 255, 0)');
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, width, height);

    ctx.font = 'bold 32px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(table.name, 40, 65);

    ctx.font = '900 10px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#00E5FF';
    ctx.fillText(m.sc_canvas_title(), 40, 95);
    
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(40, 115);
    ctx.lineTo(width - 40, 115);
    ctx.stroke();

    let y = 140;
    table.tiers.forEach((tier, index) => {
      const cardX = 40;
      const cardY = y;
      const cardW = width - 80;
      const cardH = 80;
      const radius = 16;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.6)';
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, radius);
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const badgeX = cardX + 20;
      const badgeY = cardY + 20;
      const badgeW = 40;
      const badgeH = 40;
      const badgeRadius = 10;

      let badgeColor = 'rgba(79, 70, 229, 0.2)';
      let badgeTextColor = '#818cf8';
      let badgeStroke = 'rgba(79, 70, 229, 0.4)';

      if (tier.action === 'WARN') {
        badgeColor = 'rgba(245, 158, 11, 0.1)';
        badgeTextColor = '#fbbf24';
        badgeStroke = 'rgba(245, 158, 11, 0.3)';
      } else if (tier.action === 'TIMEOUT') {
        badgeColor = 'rgba(59, 130, 246, 0.1)';
        badgeTextColor = '#60a5fa';
        badgeStroke = 'rgba(59, 130, 246, 0.3)';
      } else if (['KICK', 'BAN', 'TEMP_BAN', 'SOFTBAN'].includes(tier.action)) {
        badgeColor = 'rgba(239, 68, 68, 0.1)';
        badgeTextColor = '#f87171';
        badgeStroke = 'rgba(239, 68, 68, 0.3)';
      }

      ctx.fillStyle = badgeColor;
      ctx.beginPath();
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, badgeRadius);
      ctx.fill();
      ctx.strokeStyle = badgeStroke;
      ctx.stroke();

      ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = badgeTextColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`T${tier.level}`, badgeX + badgeW / 2, badgeY + badgeH / 2);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = '#ffffff';
      
      let actionLabel = tier.action;
      if (tier.action === 'WARN') actionLabel = tier.weight === 0 ? m.fmt_type_reminder() : `${m.sc_action_warn()} (${tierWeightLabel(tier.weight)})`;
      else if (tier.action === 'TIMEOUT') actionLabel = `TIMEOUT (${formatSeconds(tier.durationSeconds)})`;
      else if (tier.action === 'TEMP_BAN') actionLabel = m.sc_action_temp_ban({ d: formatSeconds(tier.durationSeconds) });
      else if (tier.action === 'KICK') actionLabel = m.sc_action_kick();
      else if (tier.action === 'BAN') actionLabel = m.sc_action_ban();
      else if (tier.action === 'SOFTBAN') actionLabel = 'SOFTBAN';

      ctx.fillText(actionLabel, cardX + 80, cardY + 20);

      ctx.font = '13px system-ui, -apple-system, sans-serif';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
      const reason = tier.customReason || m.sc_default_reason();
      ctx.fillText(reason, cardX + 80, cardY + 45);

      if (index < table.tiers.length - 1) {
        ctx.strokeStyle = 'rgba(0, 229, 255, 0.3)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.setLineDash([4, 4]);
        ctx.moveTo(width / 2, cardY + cardH);
        ctx.lineTo(width / 2, cardY + cardH + 30);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = 'rgba(0, 229, 255, 0.6)';
        ctx.beginPath();
        ctx.moveTo(width / 2 - 5, cardY + cardH + 25);
        ctx.lineTo(width / 2 + 5, cardY + cardH + 25);
        ctx.lineTo(width / 2, cardY + cardH + 30);
        ctx.fill();
      }

      y += tierHeight;
    });

    ctx.font = 'bold 11px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.textAlign = 'center';
    ctx.fillText(m.sc_canvas_footer(), width / 2, height - 35);

    const link = document.createElement('a');
    link.download = `kotbo_tableau_${table.name.toLowerCase()}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  function formatSeconds(secs: number | null): string {
    if (!secs) return m.sc_not_applicable();
    if (secs < 60) return `${secs}s`;
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h`;
    const days = Math.floor(hrs / 24);
    return m.home_short_days({ n: days });
  }

  async function exportTableToXlsx(table: SanctionTable) {
    if (!table) return;
    const data = table.tiers.map((tier) => ({
      [m.sc_xlsx_table()]: table.name,
      [m.sc_xlsx_tier()]: `T${tier.level}`,
      [m.sc_xlsx_action()]: tier.action,
      [m.sc_xlsx_duration()]: tier.durationSeconds || 'N/A',
      [m.sc_xlsx_custom_reason()]: tier.customReason || ''
    }));
    await downloadSingleSheetXlsx(
      `kotbo_tableau_${table.name.toLowerCase()}.xlsx`,
      `${m.sc_xlsx_table()} ${table.name}`,
      data,
    );
  }

  function exportTableToCsv(table: SanctionTable) {
    if (!table) return;
    const headers = [m.sc_xlsx_table(), m.sc_xlsx_tier(), m.sc_xlsx_action(), m.sc_xlsx_duration(), m.sc_xlsx_custom_reason()];
    const rows = [headers.join(",")];
    for (const tier of table.tiers) {
      const row = [
        `"${table.name.replace(/"/g, '""')}"`,
        `"T${tier.level}"`,
        `"${tier.action}"`,
        `"${tier.durationSeconds || ''}"`,
        `"${(tier.customReason || '').replace(/"/g, '""')}"`
      ];
      rows.push(row.join(","));
    }
    const blob = new Blob(["\uFEFF" + rows.join("\n")], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `kotbo_tableau_${table.name.toLowerCase()}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  function exportTableToJson(table: SanctionTable) {
    if (!table) return;
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(table, null, 2));
    const link = document.createElement("a");
    link.href = dataStr;
    link.download = `kotbo_tableau_${table.name.toLowerCase()}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  function exportSanctionsList(format: 'csv' | 'json') {
    const rows = filteredAndSortedSanctions ?? [];
    exportRows(format, 'kotbo_sanctions', rows, [
      { label: 'ID', value: (s) => s.id },
      { label: m.sc_col_date(), value: (s) => s.createdAt },
      { label: m.sc_col_type(), value: (s) => typeLabel(s.type, s.weight) },
      { label: m.sc_col_status(), value: (s) => statusLabel(s.status) },
      { label: m.sc_col_target(), value: (s) => s.targetTag ?? s.targetUserId ?? '' },
      { label: m.export_col_target_id(), value: (s) => s.targetUserId ?? '' },
      { label: m.sc_import_row_moderator(), value: (s) => s.moderatorTag ?? s.moderatorUserId ?? '' },
      { label: m.sc_import_row_reason(), value: (s) => s.reason ?? '' },
      { label: m.sc_col_duration(), value: (s) => durationLabel(s.durationSeconds) },
    ]);
  }

  let creatingReport = $state(false);
  let reportMessage = $state('');
  let reportMessageIsError = $state(false);
  let deletingSanctionId = $state<string | null>(null);
  let deletionMessage = $state('');
  let deletionMessageIsError = $state(false);
  let deleteModalOpen = $state(false);
  let pendingDeletion = $state<{ id: string; type: string; targetTag: string; weight?: number } | null>(null);
  let deleteConfirmationText = $state('');

  let modalOpen = $state(false);
  let modalMode = $state<'create' | 'view'>('create');
  let searchQuery = $state('');
  let overviewKind = $state<SanctionKind | null>(null);
  let overviewDay = $state<string | null>(null);
  let onlyReportsToWrite = $state(false);

  // Filter and sort state
  let filters = $state<SanctionFilters>({
    statuses: [],
    types: [],
    moderators: [],
    targets: [],
  });

  let sortOptions = $state<SortOption[]>([
    { field: 'date', direction: 'desc' },
  ]);

  let selectedSanctionId = $state('');
  let incidentAt = $state(toLocalInputValue(new Date()));
  let sanctionDurationLabel = $state('');
  let brokenRules = $state('');
  let selectedRuleIds = $state<string[]>([]);
  let detailedReason = $state('');
  let evidenceLinks = $state<string[]>(['']);
  let additionalNotes = $state('');

  let isEditing = $state(false);
  // Date, durée et note viennent de la sanction : on ne les montre à la saisie que sur demande.
  let editWhen = $state(false);
  let showNotes = $state(false);
  let updateReportBusy = $state(false);

  // Fiche propre à la page : une sanction lancée depuis la fiche propose la raison par défaut
  // de cette page.
  const memberCase = new MemberCaseState();

  function openCaseModal(userId: string, userName: string) {
    void memberCase.show(userId, userName, m.sc_member_action_reason());
  }

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.settings?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  let guildSettings = $state({
    moderatorRoleId: '',
    sanctionAlertChannelId: '',
    propagateSanctions: false,
    sanctionReportEnabled: true,
    sanctionReportSkipBots: false,
    sanctionTables: [] as SanctionTable[]
  });

  let savedSettings = $state({
    moderatorRoleId: '',
    sanctionAlertChannelId: '',
    propagateSanctions: false,
    sanctionReportEnabled: true,
    sanctionReportSkipBots: false,
    sanctionTables: [] as SanctionTable[]
  });

  let unsubscribeRealtime: (() => void) | null = null;

  onMount(async () => {
    void dashboardStore.ensureFullState();
    unsubscribeRealtime = subscribeRealtime({
      reasons: [
        'sanctions_updated',
        'member_banned',
        'member_warned',
        'member_kicked',
        'member_timeout',
        'sanction_report_required',
      ],
      onUpdate: () => {
        void dashboardStore.refresh({ full: true });
      },
    });

    try {
      const configs = await fetchFeatureConfigurations();
      featureConfig = configs?.features?.find((c: FeatureConfig) => c.featureKey === 'sanctions') || null;
    } catch (err) {
      console.error('Error fetching sanctions config:', err);
    }
    await loadBanAppealNotifyConfig();
  });

  $effect(() => {
    if (dashboardStore.state.moderatorRoleId !== undefined) {
      const loaded = {
        moderatorRoleId: dashboardStore.state.moderatorRoleId || '',
        sanctionAlertChannelId: dashboardStore.state.sanctionAlertChannelId || '',
        propagateSanctions: dashboardStore.state.propagateSanctions || false,
        sanctionReportEnabled: dashboardStore.state.sanctionReportEnabled ?? true,
        sanctionReportSkipBots: dashboardStore.state.sanctionReportSkipBots ?? false,
        sanctionTables: JSON.parse(JSON.stringify(dashboardStore.state.sanctionTables || []))
      };
      guildSettings = { ...loaded };
      savedSettings = JSON.parse(JSON.stringify(loaded));
    }
  });

  $effect(() => {
    const dirty = JSON.stringify(guildSettings) !== JSON.stringify(savedSettings);
    if (dirty && canManageSettings) {
      untrack(() => {
        unsavedChanges.register({
          id: 'sanctions',
          label: m.sc_unsaved_label(),
          onSave: () => handleSaveSettings(),
          onReset: () => {
            guildSettings = JSON.parse(JSON.stringify(savedSettings));
          }
        });
      });
    } else if (!dirty) {
      untrack(() => {
        unsavedChanges.release('sanctions');
      });
    }
  });

  onDestroy(() => {
    unsubscribeRealtime?.();
    unsavedChanges.release('sanctions');
  });

  type FeatureConfig = { featureKey: string; roleAccessByRole?: ComponentProps<typeof RolePermissionSettings>['roleAccess'] };
  let featureConfig = $state<FeatureConfig | null>(null);

  async function handleSaveSettings(): Promise<boolean> {
    let success = false;
    await saveAction.run(async () => {
      const ok1 = await updateGlobalSettings({
        moderatorRoleId: guildSettings.moderatorRoleId,
        sanctionAlertChannelId: guildSettings.sanctionAlertChannelId || null,
        propagateSanctions: guildSettings.propagateSanctions,
        sanctionReportEnabled: guildSettings.sanctionReportEnabled,
        sanctionReportSkipBots: guildSettings.sanctionReportSkipBots
      });
      if (!ok1) throw new Error(m.sc_api_error_general());

      const ok2 = await updateSanctionTables(guildSettings.sanctionTables);
      if (!ok2) throw new Error(m.sc_api_error_tables());

      await dashboardStore.refresh();
      savedSettings = JSON.parse(JSON.stringify(guildSettings));
      success = true;
      return true;
    }, { successMessage: m.sc_settings_saved() });
    return success;
  }

  const availableRoles = $derived(dashboardStore.state.discordRoles || []);
  const currentTierGroups = $derived(groupTiers(guildSettings.sanctionTables[selectedTableIndex]?.tiers ?? []));

  function toggleRuleSelection(ruleId: string, checked: boolean) {
    if (checked) {
      selectedRuleIds = [...new Set([...selectedRuleIds, ruleId])];
      return;
    }
    selectedRuleIds = selectedRuleIds.filter((entry) => entry !== ruleId);
  }

  // Filter and sort helper functions
  function toggleFilter(filterType: keyof SanctionFilters, value: string) {
    const filterList = filters[filterType];
    if (filterList.includes(value)) {
      filters[filterType] = filterList.filter((v) => v !== value);
    } else {
      filters[filterType] = [...filterList, value];
    }
  }

  function toggleSort(field: SortField) {
    const existingIndex = sortOptions.findIndex((opt) => opt.field === field);

    if (existingIndex >= 0) {
      // Toggle direction if already sorting by this field
      const option = sortOptions[existingIndex];
      const newDirection = option.direction === 'asc' ? 'desc' : 'asc';
      sortOptions[existingIndex] = { field: option.field, direction: newDirection };
    } else {
      // Add new sort if not already sorting
      sortOptions = [...sortOptions, { field, direction: 'asc' }];
    }
  }

  function sortDirectionFor(field: SortField) {
    return sortOptions.find((entry) => entry.field === field)?.direction ?? null;
  }

  function resetFiltersAndSort() {
    filters = {
      statuses: [],
      types: [],
      moderators: [],
      targets: [],
    };
    sortOptions = [{ field: 'date', direction: 'desc' }];
    overviewKind = null;
    overviewDay = null;
    onlyReportsToWrite = false;
  }

  const regulationRules = $derived(dashboardStore.state.regulationRules || []);
  const reportRuleOptions = $derived(buildReportRuleOptions(regulationRules));
  const sanctions = $derived((dashboardStore.state.sanctions || []) as Sanction[]);
  const sanctionReports = $derived(dashboardStore.state.sanctionReports || []);
  const showSanctionsSkeleton = $derived(dashboardStore.state.loading && sanctions.length === 0);

  let pendingSanctionId = $state(
    typeof window === 'undefined' ? '' : (new URLSearchParams(window.location.search).get('sanction') ?? '')
  );

  $effect(() => {
    if (!pendingSanctionId || sanctions.length === 0) return;
    const target = sanctions.find((entry) => entry.id === pendingSanctionId);
    if (!target) return;
    pendingSanctionId = '';
    untrack(() => openReportModal(target));
  });

  // Get unique values for filter options
  const uniqueStatuses = $derived([...new Set(sanctions.map((s) => s.status))].sort());
  const uniqueTypes = $derived([...new Set(sanctions.map((s) => s.type))].sort());
  const uniqueModerators = $derived(
    [...new Set(sanctions.map((s) => s.moderatorUserId))].sort((a, b) => {
      const tagA = sanctions.find((s) => s.moderatorUserId === a)?.moderatorTag || a;
      const tagB = sanctions.find((s) => s.moderatorUserId === b)?.moderatorTag || b;
      return tagA.localeCompare(tagB);
    })
  );
  const uniqueTargets = $derived(
    [...new Set(sanctions.map((s) => s.targetUserId))].sort((a, b) => {
      const tagA = sanctions.find((s) => s.targetUserId === a)?.targetTag || a;
      const tagB = sanctions.find((s) => s.targetUserId === b)?.targetTag || b;
      return tagA.localeCompare(tagB);
    })
  );

  const hasActiveFiltersOrSort = $derived(
    searchQuery.trim().length > 0 ||
    overviewKind !== null ||
    overviewDay !== null ||
    onlyReportsToWrite ||
    filters.statuses.length > 0 ||
      filters.types.length > 0 ||
      filters.moderators.length > 0 ||
      filters.targets.length > 0 ||
      sortOptions.length > 1 ||
      (sortOptions.length === 1 && (sortOptions[0].field !== 'date' || sortOptions[0].direction !== 'desc'))
  );

  const statusFilterOptions = $derived<ColumnFilterOption[]>(
    uniqueStatuses.map((status) => ({ value: status, label: statusLabel(status) }))
  );
  const typeFilterOptions = $derived<ColumnFilterOption[]>(
    uniqueTypes.map((type) => ({ value: type, label: typeLabel(type) }))
  );
  const moderatorFilterOptions = $derived<ColumnFilterOption[]>(
    uniqueModerators.map((moderatorId) => ({
      value: moderatorId,
      label: sanctions.find((entry) => entry.moderatorUserId === moderatorId)?.moderatorTag || moderatorId,
    }))
  );
  const targetFilterOptions = $derived<ColumnFilterOption[]>(
    uniqueTargets.map((targetId) => ({
      value: targetId,
      label: sanctions.find((entry) => entry.targetUserId === targetId)?.targetTag || targetId,
    }))
  );

  const searchedSanctions = $derived.by(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return sanctions;

    return sanctions.filter((entry) => {
      return [
        entry.type,
        entry.targetTag,
        entry.moderatorTag,
        entry.reason,
        statusLabel(entry.status),
      ]
        .map((value) => (value || '').toLowerCase())
        .some((value) => value.includes(query));
    });
  });

  // Apply filters and sorting
  // Une sanction de groupe (comptes liés) tient sur une seule ligne ; les actions valent pour tout le groupe.
  const reportedIds = $derived(new Set(sanctionReports.map((report) => report.sanctionId)));
  const reportsToWrite = $derived(sanctions.filter((entry) => entry.moderatorUserId === authStore.user?.id && !reportedIds.has(entry.id)));

  const filteredAndSortedSanctions = $derived(collapseSanctionGroups(filterAndSortSanctions(
    searchedSanctions.filter((entry) => (!onlyReportsToWrite || reportsToWrite.some((todo) => todo.id === entry.id)) && (!overviewKind || sanctionKind(entry.type) === overviewKind) && (!overviewDay || dayKey(entry.createdAt) === overviewDay)),
    filters,
    sortOptions,
  )));

  const selectedSanction = $derived(sanctions.find((entry) => entry.id === selectedSanctionId) || null);
  const selectedReport = $derived(sanctionReports.find((entry) => entry.sanctionId === selectedSanctionId) || null);
  const selectedReportRules = $derived(selectedReport ? getRulesFromBrokenRules(selectedReport.brokenRules, reportRuleOptions) : []);
  const selectedDraftRules = $derived(
    selectedRuleIds
      .map((ruleId) => reportRuleOptions.find((rule) => rule.id === ruleId))
      .filter((rule): rule is (typeof reportRuleOptions)[number] => Boolean(rule))
  );
  const canDeleteSanctions = $derived(dashboardStore.state.access?.level === 'admin');

  // ── Sélection multiple et actions groupées ────────────────────────────────
  // Archiver = désactiver en gardant la trace, verrouiller = retirer le droit
  // de contester, supprimer = purger. Les trois passent par la même route.
  let selectedIds = $state<string[]>([]);
  let bulkBusy = $state(false);

  const selectedCount = $derived(selectedIds.length);
  const allVisibleSelected = $derived(
    filteredAndSortedSanctions.length > 0 &&
    filteredAndSortedSanctions.every((entry) => selectedIds.includes(entry.id))
  );

  function toggleSelection(id: string) {
    selectedIds = selectedIds.includes(id)
      ? selectedIds.filter((entry) => entry !== id)
      : [...selectedIds, id];
  }

  function toggleSelectAllVisible() {
    selectedIds = allVisibleSelected ? [] : filteredAndSortedSanctions.map((entry) => entry.id);
  }

  const BULK_CONFIRMS: Record<string, { title: string; description: string; confirmLabel: string; danger: boolean }> = $derived({
    archive: { title: m.sc_bulk_archive_title(), description: m.sc_bulk_archive_desc(), confirmLabel: m.sc_bulk_archive(), danger: false },
    unarchive: { title: m.sc_bulk_unarchive_title(), description: m.sc_bulk_unarchive_desc(), confirmLabel: m.sc_bulk_unarchive(), danger: false },
    lock: { title: m.sc_bulk_lock_title(), description: m.sc_bulk_lock_desc(), confirmLabel: m.sc_bulk_lock(), danger: false },
    unlock: { title: m.sc_bulk_unlock_title(), description: m.sc_bulk_unlock_desc(), confirmLabel: m.sc_bulk_unlock(), danger: false },
    delete: { title: m.sc_bulk_delete_title(), description: m.sc_bulk_delete_desc(), confirmLabel: m.sc_bulk_delete(), danger: true },
  });

  async function runBulkAction(action: 'archive' | 'unarchive' | 'lock' | 'unlock' | 'delete') {
    if (selectedIds.length === 0) return;
    const meta = BULK_CONFIRMS[action];
    const confirmed = await confirmDialog.ask({
      title: meta.title,
      description: `${meta.description} (${m.sc_bulk_selected({ count: selectedIds.length })})`,
      confirmLabel: meta.confirmLabel,
      variant: meta.danger ? 'danger' : 'default',
    });
    if (!confirmed) return;

    bulkBusy = true;
    try {
      const res = await dashboardFetch(`/sanctions/bulk`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, sanctionIds: selectedIds })
      });
      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(payload.error || m.sc_update_error());
        return;
      }
      toast.success(m.sc_bulk_done({ count: payload.count ?? selectedIds.length }));
      selectedIds = [];
      await dashboardStore.refresh();
    } catch {
      toast.error(m.sc_update_error());
    } finally {
      bulkBusy = false;
    }
  }
  /**
   * Ecrire une sanction ou son rapport demande le droit « Sanctions » du
   * centre de gestion, et plus seulement la moderation Discord : sans lui, un
   * role reduit a la lecture gardait ses boutons de creation et d'import.
   */
  const canModerateSanctions = $derived(canModerateFeature('sanctions'));
  const canImportSanctions = $derived(canModerateSanctions);
  let importModalOpen = $state(false);
  const canCreateSelectedReport = $derived(
    Boolean(canModerateSanctions && selectedSanction && !selectedReport && selectedSanction.moderatorUserId === authStore.user?.id && reportRuleOptions.length > 0)
  );
  // Les trois étapes du rapport : une coche dès que l'étape est remplie.
  const reportSteps = $derived([
    { title: m.so_step_facts(), done: detailedReason.trim().length > 0 },
    { title: m.so_step_rule(), done: selectedRuleIds.length > 0 },
    { title: m.so_step_proof(), done: sanitizeEvidenceLinks(evidenceLinks).length > 0 },
  ].map((step, index) => ({ id: String(index), title: step.title, done: step.done, marker: step.done ? '✓' : String(index + 1), tone: step.done ? 'primary' as const : 'neutral' as const })));
  const missingSteps = $derived(reportSteps.filter((step) => !step.done).map((step) => step.title.toLowerCase()));
  const nextToWrite = $derived(reportsToWrite.find((entry) => entry.id !== selectedSanctionId));
  const canEditSelectedReport = $derived(
    Boolean(canModerateSanctions && selectedReport && (selectedReport.createdByUserId === authStore.user?.id || authStore.isAdmin))
  );

  type SanctionListItem = {
    id: string;
    moderatorUserId: string;
  };

  type ReportActionState = {
    label: string;
    icon: string;
    disabled: boolean;
    variant: 'primary' | 'success' | 'muted' | 'warning';
    hint: string;
  };

  function getReportActionState(entry: SanctionListItem, linkedReport: SanctionReportItem | null | undefined): ReportActionState {
    const canCreate = entry.moderatorUserId === authStore.user?.id;

    if (linkedReport) {
      const isMissingProof = !linkedReport.evidenceLinks || linkedReport.evidenceLinks.length === 0;
      if (isMissingProof) {
        return {
          label: m.sc_add_proof(),
          icon: 'alert-triangle',
          disabled: false,
          variant: 'warning',
          hint: m.sc_add_proof_hint(),
        };
      }
      return {
        label: m.sc_view_report(),
        icon: 'paper',
        disabled: false,
        variant: 'success',
        hint: m.sc_view_report_hint(),
      };
    }

    if (canCreate) {
      return {
        label: m.sc_create_report(),
        icon: 'plus',
        disabled: false,
        variant: 'primary',
        hint: m.sc_create_report_hint(),
      };
    }

    return {
      label: m.sc_report_reserved(),
      icon: 'lock',
      disabled: true,
      variant: 'muted',
      hint: m.sc_report_reserved_hint(),
    };
  }

  function prepareDraftFromSanction(sanction: { id: string; createdAt: string; reason: string; durationSeconds: number | null }) {
    selectedSanctionId = sanction.id;
    editWhen = false;
    showNotes = false;
    incidentAt = toDateTimeLocal(sanction.createdAt);
    sanctionDurationLabel = durationLabel(sanction.durationSeconds);
    brokenRules = '';
    selectedRuleIds = [];
    detailedReason = sanction.reason;
    evidenceLinks = [''];
    additionalNotes = sanction.reason ? m.sc_initial_reason({ reason: sanction.reason }) : '';
    reportMessage = '';
    reportMessageIsError = false;
    isEditing = false;
  }

  function startEditing() {
    if (!selectedReport) return;
    
    incidentAt = toDateTimeLocal(selectedReport.incidentAt);
    sanctionDurationLabel = selectedReport.sanctionDurationLabel || '';
    selectedRuleIds = getRuleIdsFromBrokenRules(selectedReport.brokenRules);
    detailedReason = selectedReport.detailedReason;
    evidenceLinks = normalizeEvidenceLinks(selectedReport.evidenceLinks, true);
    additionalNotes = selectedReport.additionalNotes || '';
    isEditing = true;
  }

  function openReportModal(sanction: Parameters<typeof prepareDraftFromSanction>[0] & { moderatorUserId: string }) {
    prepareDraftFromSanction(sanction);
    const linkedReport = sanctionReports.find((entry) => entry.sanctionId === sanction.id);
    modalOpen = true;
    if (linkedReport) {
      const isMissingProof = !linkedReport.evidenceLinks || linkedReport.evidenceLinks.length === 0;
      if (isMissingProof && (sanction.moderatorUserId === authStore.user?.id || canManageSettings)) {
        modalMode = 'view';
        startEditing();
      } else {
        modalMode = 'view';
      }
    } else {
      modalMode = 'create';
    }
  }

  /** Sanction voisine dans la liste affichée, pour les flèches du panneau. */
  function neighbour(step: 1 | -1): Sanction | undefined {
    const index = filteredAndSortedSanctions.findIndex((entry) => entry.id === selectedSanctionId);
    return index < 0 ? undefined : filteredAndSortedSanctions[index + step];
  }

  function liftFromDossier(entry: Sanction) {
    const guildId = authStore.selectedGuildId;
    if (!guildId) return;
    closeModal();
    toast.undoable(m.so_lift_toast({ name: entry.targetTag }), {
      commit: async () => {
        await liftSanction(entry.id, guildId);
        await dashboardStore.refresh();
      },
    });
  }

  function closeModal() {
    modalOpen = false;
    isEditing = false;
    reportMessage = '';
    reportMessageIsError = false;
  }

  async function submitReport(next?: Sanction) {
    reportMessage = '';
    reportMessageIsError = false;

    if (!selectedSanction) {
      reportMessage = m.sc_select_sanction_first();
      reportMessageIsError = true;
      return;
    }

    if (selectedReport) {
      reportMessage = m.sc_report_exists();
      reportMessageIsError = true;
      return;
    }

    if (reportRuleOptions.length === 0) {
      reportMessage = m.sc_no_rules_configured();
      reportMessageIsError = true;
      return;
    }

    if (selectedRuleIds.length === 0) {
      reportMessage = m.sc_select_rule();
      reportMessageIsError = true;
      return;
    }

    if (selectedSanction.moderatorUserId !== authStore.user?.id) {
      reportMessage = m.sc_report_reserved_hint();
      reportMessageIsError = true;
      return;
    }

    if (!sanctionDurationLabel.trim()) {
      reportMessage = m.sc_enter_duration();
      reportMessageIsError = true;
      return;
    }

    const sanitizedLinks = sanitizeEvidenceLinks(evidenceLinks);
    if (sanitizedLinks.length === 0) {
      reportMessage = m.sc_add_proof_link();
      reportMessageIsError = true;
      return;
    }

    brokenRules = buildBrokenRulesPayload(selectedRuleIds, reportRuleOptions, selectedReportRules);

    if (!brokenRules.trim() || !detailedReason.trim()) {
      reportMessage = m.sc_fill_required();
      reportMessageIsError = true;
      return;
    }

    if (!canModerateSanctions) return;

    creatingReport = true;
    try {
      const ok = await createSanctionReport({
        sanctionId: selectedSanction.id,
        incidentAt: new Date(incidentAt).toISOString(),
        sanctionDurationLabel: sanctionDurationLabel.trim(),
        brokenRules: brokenRules.trim(),
        detailedReason: detailedReason.trim(),
        evidenceLinks: sanitizedLinks,
        additionalNotes: additionalNotes || null,
      });

      if (!ok) {
        reportMessage = m.sc_create_report_error();
        reportMessageIsError = true;
        return;
      }

      await dashboardStore.refresh();
      toast.success(m.so_report_saved());
      if (next) openReportModal(next);
      else closeModal();
    } finally {
      creatingReport = false;
    }
  }

  async function handleUpdateReport() {
    if (!selectedReport || !canModerateSanctions) return;
    
    const sanitizedLinks = sanitizeEvidenceLinks(evidenceLinks);
    if (sanitizedLinks.length === 0) {
      reportMessage = m.sc_add_proof_link();
      reportMessageIsError = true;
      return;
    }

    if (selectedRuleIds.length === 0) {
      reportMessage = m.sc_select_rule();
      reportMessageIsError = true;
      return;
    }

    updateReportBusy = true;
    reportMessage = '';
    reportMessageIsError = false;

    try {
      const ok = await updateSanctionReport(selectedReport.id, {
        incidentAt: new Date(incidentAt).toISOString(),
        sanctionDurationLabel: sanctionDurationLabel.trim(),
        brokenRules: buildBrokenRulesPayload(selectedRuleIds, reportRuleOptions, selectedReportRules),
        detailedReason: detailedReason.trim(),
        evidenceLinks: sanitizedLinks,
        additionalNotes: additionalNotes || null,
      });

      if (!ok) {
        reportMessage = m.sc_update_report_error();
        reportMessageIsError = true;
        return;
      }

      await dashboardStore.refresh();
      toast.success(m.sc_report_updated());
      closeModal();
    } catch (e) {
      reportMessage = m.sc_update_error_generic();
      reportMessageIsError = true;
    } finally {
      updateReportBusy = false;
    }
  }

  function openDeleteModal(entry: { id: string; type: string; targetTag: string }) {
    deletionMessage = '';
    deletionMessageIsError = false;

    if (!canDeleteSanctions) {
      deletionMessage = m.sc_only_admins_delete();
      deletionMessageIsError = true;
      return;
    }

    pendingDeletion = entry;
    deleteConfirmationText = '';
    deleteModalOpen = true;
  }

  function closeDeleteModal() {
    deleteModalOpen = false;
    pendingDeletion = null;
    deleteConfirmationText = '';
  }

  async function confirmDeleteSanction() {
    if (!pendingDeletion) return;

    if (deleteConfirmationText.trim().toUpperCase() !== m.sc_delete_keyword()) {
      deletionMessage = m.sc_delete_cancelled();
      deletionMessageIsError = true;
      return;
    }

    const sanctionToDelete = pendingDeletion;
    deletingSanctionId = sanctionToDelete.id;
    closeDeleteModal();
    try {
      const ok = await deleteSanction(sanctionToDelete.id);
      if (!ok) {
        deletionMessage = m.sc_delete_infraction_error();
        deletionMessageIsError = true;
        return;
      }

      if (selectedSanctionId === sanctionToDelete.id) {
        closeModal();
      }

      await dashboardStore.refresh();
      deletionMessage = m.sc_infraction_deleted();
      deletionMessageIsError = false;
    } finally {
      deletingSanctionId = null;
    }
  }
  const fullDate = (value: string) => new Date(value).toLocaleString(dateLocale(), { dateStyle: 'long', timeStyle: 'medium' });

  /** La ligne entière ouvre le dossier, sauf sur ses propres boutons et cases. */
  function openFromRow(event: MouseEvent, entry: Parameters<typeof openReportModal>[0]) {
    if (!(event.target as HTMLElement).closest('button, input, a, label')) openReportModal(entry);
  }

  const openMember = $derived(memberCase.canOpen);
</script>

{#snippet dossierActions()}
  {#if modalMode === 'view' && selectedReport && !isEditing}
    {#if canEditSelectedReport}
      <Button variant="primary" icon="edit-3" onclick={startEditing}>{m.sc_edit_report()}</Button>
    {/if}
  {:else if isEditing}
    <Button variant="primary" loading={updateReportBusy} onclick={handleUpdateReport}>{updateReportBusy ? m.sc_saving() : m.sc_update_report()}</Button>
    <Button variant="ghost" onclick={() => (isEditing = false)}>{m.common_cancel()}</Button>
  {:else}
    <div class="mr-auto min-w-44 space-y-1.5">
      <p class="text-xs text-on-surface-variant">{missingSteps.length ? m.so_report_missing({ steps: missingSteps.join(', ') }) : m.so_report_complete()}</p>
      <div class="h-1 w-44 overflow-hidden rounded-full bg-surface-container" aria-hidden="true">
        <div class="h-full rounded-full bg-primary transition-[width] duration-300" style:width="{(3 - missingSteps.length) / 3 * 100}%"></div>
      </div>
    </div>
    <Button variant={nextToWrite ? 'secondary' : 'primary'} loading={creatingReport} disabled={!canCreateSelectedReport} disabledReason={m.sc_report_reserved_hint()} onclick={() => submitReport()}>{creatingReport ? m.sc_creating() : m.common_save()}</Button>
    {#if canCreateSelectedReport && nextToWrite}
      <Button variant="primary" disabled={creatingReport} onclick={() => submitReport(nextToWrite)}>{m.so_report_next({ count: reportsToWrite.length - 1 })}</Button>
    {/if}
  {/if}
{/snippet}

{#snippet dossierSide()}
  {#if selectedSanction}
    {#if memberCase.canOpen}
      <Button fullWidth icon="gavel" onclick={() => openCaseModal(selectedSanction!.targetUserId, selectedSanction!.targetTag)}>{m.so_sanction_again()}</Button>
    {/if}
    {#if canModerateSanctions && activeTemporary([selectedSanction]).length > 0}
      <Button fullWidth icon="clock" onclick={() => liftFromDossier(selectedSanction!)}>{m.so_lift()}</Button>
    {/if}
    {#if canDeleteSanctions}
      <Button fullWidth variant="danger" icon="trash-2" onclick={() => { const target = selectedSanction!; closeModal(); openDeleteModal(target); }}>{m.fiche_sanction_delete()}</Button>
    {/if}
  {/if}
{/snippet}

<ModulePage title={m.sc_page_title()} icon="alert-triangle" featureKey="sanctions" headless>
  {#snippet children({ pageMenu, menuLabel }: { pageMenu: MenuItem[]; menuLabel: string })}
  <div class="space-y-6">
    <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
      <p class="text-2xl font-semibold tracking-tight text-on-surface font-headline" aria-hidden="true">{m.sc_page_title()}</p>
      <Tabs
        label={m.sc_page_title()}
        tabs={pageTabItems('/security/sanctions', (id) =>
          id === 'settings' ? canManageSettings : id !== 'active' || activeTab === 'active' || activeTemporary(sanctions).length > 0)}
        active={activeTab}
        onchange={(id) => gotoTab('/security/sanctions', id, 'sanctions')}
      />
      <div class="ml-auto flex flex-wrap items-center gap-2">
        {#if canImportSanctions}
          <ActionButton onClick={() => (importModalOpen = true)} variant="neutral" icon="upload" label={m.sc_import_sanctions()} />
        {/if}
        <ExportDropdown onExportCSV={() => exportSanctionsList('csv')} onExportJSON={() => exportSanctionsList('json')} />
        {#if pageMenu.length > 0}<Menu items={pageMenu} label={menuLabel} />{/if}
      </div>
    </div>

    {#if activeTab === 'automod'}
      <DiscordAutomodEvents />
    {/if}

    {#if activeTab === 'active'}
      <ActiveSanctions {sanctions} canLift={canModerateSanctions} onOpen={openReportModal} />
    {/if}

    {#if activeTab === 'sanctions'}
      {#if !showSanctionsSkeleton}
        <SanctionOverview {sanctions} bind:kind={overviewKind} bind:day={overviewDay} onOpen={openReportModal} />
      {/if}
      <div class="flex flex-wrap items-center gap-3">
        <label class="relative block min-w-56 flex-1">
          <Papicon icon="search" size={18} class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant" />
          <FormInput
            type="search"
            ariaLabel={m.sc_search_ph()}
            bind:value={searchQuery}
            placeholder={m.sc_search_ph()}
            className="w-full rounded-full border border-field-border bg-surface-container-low pl-10 pr-4 py-2 text-sm text-on-surface outline-none transition focus:border-primary/40 focus:ring-2 focus:ring-primary/10"
          />
        </label>
        <button type="button" class="btn btn-tonal btn-sm" aria-pressed={onlyReportsToWrite} onclick={() => (onlyReportsToWrite = !onlyReportsToWrite)}>
          {m.so_reports_todo()}
          <span class="rounded-full bg-on-surface/8 px-1.5 {reportsToWrite.length ? 'text-warning' : ''}">{reportsToWrite.length}</span>
        </button>
        <span class="text-xs font-semibold text-on-surface-variant">{m.sc_entries_count({ a: filteredAndSortedSanctions.length, b: sanctions.length })}</span>
        {#if hasActiveFiltersOrSort}
          <button type="button" onclick={resetFiltersAndSort} class="text-xs font-bold text-primary hover:text-primary/80 transition">{m.sc_reset_filters()}</button>
        {/if}
      </div>

      <section class="section-card-flush font-inter" data-tour="sanctions-list">
        {#if deletionMessage}
          <div class="px-6 pt-4 text-sm font-semibold {deletionMessageIsError ? 'text-error' : 'text-success'}">{deletionMessage}</div>
        {/if}
        {#if selectedCount > 0}
          <div class="px-6 py-3 flex flex-wrap items-center gap-2">
            <span class="text-xs font-bold text-on-surface-variant mr-1">{m.sc_bulk_selected({ count: selectedCount })}</span>
            <ActionButton onClick={() => runBulkAction('archive')} disabled={bulkBusy} icon="inbox" label={m.sc_bulk_archive()} title={m.sc_bulk_archive_desc()} />
            <ActionButton onClick={() => runBulkAction('unarchive')} disabled={bulkBusy} icon="undo" label={m.sc_bulk_unarchive()} title={m.sc_bulk_unarchive_desc()} />
            <ActionButton onClick={() => runBulkAction('lock')} disabled={bulkBusy} icon="lock" label={m.sc_bulk_lock()} title={m.sc_bulk_lock_desc()} />
            <ActionButton onClick={() => runBulkAction('unlock')} disabled={bulkBusy} icon="unlock" label={m.sc_bulk_unlock()} title={m.sc_bulk_unlock_desc()} />
            {#if canDeleteSanctions}
              <ActionButton onClick={() => runBulkAction('delete')} disabled={bulkBusy} variant="danger" icon="trash" label={m.sc_bulk_delete()} title={m.sc_bulk_delete_desc()} />
            {/if}
            <button onclick={() => (selectedIds = [])} class="text-xs font-bold text-primary hover:text-primary/80 transition">
              {m.sc_bulk_clear()}
            </button>
          </div>
        {/if}
        <div class="overflow-x-auto">
          <table class="w-full min-w-225 text-left border-collapse">
            <caption class="sr-only">{m.sc_tab_history()}</caption>
            <thead>
        <tr class="bg-surface-container-low dark:bg-white/5">
          <th scope="col" class="px-4 py-3 w-10">
            <input type="checkbox" checked={allVisibleSelected} onchange={toggleSelectAllVisible}
              aria-label={m.sc_bulk_select_all()} class="accent-primary w-4 h-4" />
          </th>
          <th scope="col" class="px-4 py-3">
            <ColumnSortFilter
              label={m.sc_col_type()}
              sortField="type"
              sortDirection={sortDirectionFor('type')}
              onToggleSort={() => toggleSort('type')}
              options={typeFilterOptions}
              selectedValues={filters.types}
              onToggleValue={(value) => toggleFilter('types', value)}
            />
          </th>
          <th scope="col" class="px-4 py-3">
            <ColumnSortFilter
              label={m.sc_col_target()}
              sortField="target"
              sortDirection={sortDirectionFor('target')}
              onToggleSort={() => toggleSort('target')}
              options={targetFilterOptions}
              selectedValues={filters.targets}
              onToggleValue={(value) => toggleFilter('targets', value)}
              searchable={true}
            />
          </th>
          <th scope="col" class="px-4 py-3 text-body-sm font-bold text-on-surface-variant">{m.sc_import_row_reason()}</th>
          <th scope="col" class="px-4 py-3">
            <ColumnSortFilter
              label={m.sc_col_staff()}
              sortField="moderator"
              sortDirection={sortDirectionFor('moderator')}
              onToggleSort={() => toggleSort('moderator')}
              options={moderatorFilterOptions}
              selectedValues={filters.moderators}
              onToggleValue={(value) => toggleFilter('moderators', value)}
              searchable={true}
            />
          </th>
          <th scope="col" class="px-4 py-3">
            <ColumnSortFilter
              label={m.sc_col_date()}
              sortField="date"
              sortDirection={sortDirectionFor('date')}
              onToggleSort={() => toggleSort('date')}
            />
          </th>
          <th scope="col" class="px-4 py-3">
            <ColumnSortFilter
              label={m.sc_col_status()}
              sortField="status"
              sortDirection={sortDirectionFor('status')}
              onToggleSort={() => toggleSort('status')}
              options={statusFilterOptions}
              selectedValues={filters.statuses}
              onToggleValue={(value) => toggleFilter('statuses', value)}
            />
          </th>
          <th scope="col" class="px-4 py-3 text-body-sm font-bold text-on-surface-variant">{m.sc_col_report()}</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-outline-variant">
        {#if showSanctionsSkeleton}
          {#each Array(6) as _, index (index)}
            <tr class="animate-pulse">
              {#each Array(8) as _cell, column (column)}
                <td class="px-4 py-4"><div class="h-3.5 w-20 rounded-full bg-surface-container-high"></div></td>
              {/each}
            </tr>
          {/each}
        {:else}
          {#each filteredAndSortedSanctions as entry (entry.id)}
            {@const linkedReport = sanctionReports.find((report) => report.sanctionId === entry.id)}
            {@const reportAction = getReportActionState(entry, linkedReport)}
            <tr class="cursor-pointer hover:bg-on-surface/4 transition-colors {entry.archivedAt ? 'opacity-70' : ''}" onclick={(event) => openFromRow(event, entry)}>
              <td class="px-4 py-3">
                <input type="checkbox" checked={selectedIds.includes(entry.id)} onchange={() => toggleSelection(entry.id)}
                  aria-label={m.sc_bulk_select_row()} class="accent-primary w-4 h-4" />
              </td>
              <td class="px-4 py-3">
                <button type="button" class="text-left" onclick={() => openReportModal(entry)}>
                  <SanctionActionBadge type={entry.type} weight={entry.weight} seconds={entry.durationSeconds} />
                </button>
                {#if entry.archivedAt}
                  <span class="mt-1 block text-2xs font-bold text-on-success-container" title={entry.archiveReason || ''}>{m.sc_badge_archived()}</span>
                {/if}
                {#if entry.appealable === false}
                  <span class="mt-1 block text-2xs font-bold text-on-error-container" title={entry.appealLockReason || ''}>{m.sc_badge_locked()}</span>
                {/if}
              </td>
              <td class="px-4 py-3 text-xs">
                <UserDisplay userId={entry.targetUserId} name={entry.targetTag} size="sm" onClick={openMember ? () => openCaseModal(entry.targetUserId, entry.targetTag) : null} />
                <OriginBadge guildId={entry.originGuildId} />
                {#if entry.groupId}
                  <span class="mt-1 block text-2xs font-semibold text-on-surface-variant"
                    title={entry.groupTargets.map((t) => `@${t.tag ?? t.userId}`).join(', ')}>
                    {m.sanction_group_badge()}{entry.groupTargets.length > 0 ? ` · ${m.sanction_group_more({ count: entry.groupTargets.length })}` : ''}
                  </span>
                {/if}
              </td>
              <td class="px-4 py-3 text-xs"><span class="line-clamp-2 max-w-72" title={entry.reason}>{entry.reason}</span></td>
              <td class="px-4 py-3 text-xs">
                <UserDisplay userId={entry.moderatorUserId} name={entry.moderatorTag} size="xs" boost={false} onClick={openMember ? () => openCaseModal(entry.moderatorUserId, entry.moderatorTag) : null} />
              </td>
              <td class="px-4 py-3 text-xs">
                <span class="whitespace-nowrap rounded-md bg-on-surface/6 px-2 py-1" title={fullDate(entry.createdAt)}>{formatRelative(entry.createdAt)}</span>
              </td>
              <td class="px-4 py-3 text-xs">
                <span class="inline-flex items-center gap-2 whitespace-nowrap">
                  <span class="h-2.5 w-2.5 rounded-full border-2 {entry.status === 'ACTIVE' ? 'border-success' : entry.status === 'RESOLVED' ? 'border-outline' : 'border-error'}" aria-hidden="true"></span>
                  {statusLabel(entry.status)}
                </span>
              </td>
              <td class="px-4 py-3 text-xs">
                <button type="button" title={reportAction.hint} onclick={() => openReportModal(entry)}
                  class="whitespace-nowrap font-semibold {reportAction.variant === 'success' ? 'text-on-surface-variant' : reportAction.variant === 'muted' ? 'text-on-surface-variant/70' : 'text-warning'}">
                  {reportAction.label}
                </button>
              </td>
            </tr>
          {/each}
        {/if}
        {#if !showSanctionsSkeleton && sanctions.length === 0}
          <tr>
            <td colspan="8" class="px-6 py-14 text-center text-on-surface-variant">{m.sc_no_sanctions()}</td>
          </tr>
        {:else if !showSanctionsSkeleton && filteredAndSortedSanctions.length === 0}
          <tr>
            <td colspan="8" class="px-6 py-14 text-center text-on-surface-variant">
              {m.sc_no_match_filters()}
            </td>
          </tr>
        {/if}
      </tbody>
    </table>
  </div>
</section>
      {#if canDeleteSanctions}
        <DeletedSanctions />
      {/if}
    {/if}

    {#if activeTab === 'settings'}
      <section class="space-y-8 animate-in fade-in duration-500">
        <div class="premium-card p-10 rounded-xl space-y-8">
          <div class="grid grid-cols-1 md:grid-cols-2 gap-8">
            <div class="space-y-4" data-guide="sanctions-moderator-role">
              <div>
                <p class="text-sm font-semibold text-on-surface">{m.sc_mod_role()}</p>
                <p class="text-xs text-on-surface-variant mt-1">{m.sc_mod_role_desc()}</p>
              </div>
              <SearchableSelect bind:value={guildSettings.moderatorRoleId} options={availableRoles.map(r => ({ id: r.id, name: `@${r.name}` }))} placeholder={m.sc_no_role_ph()} className="w-full" />
            </div>

            <div class="space-y-4" data-guide="sanctions-alert-channel">
              <div>
                <p class="text-sm font-semibold text-on-surface">{m.sc_alert_channel()}</p>
                <p class="text-xs text-on-surface-variant mt-1">{m.sc_alert_channel_desc()}</p>
              </div>
              <SearchableSelect bind:value={guildSettings.sanctionAlertChannelId} options={(dashboardStore.state.discordChannels || []).map(c => ({ id: c.id, name: channelDisplayName(c) }))} placeholder={m.sc_alert_channel_ph()} className="w-full" />
            </div>

            <div class="space-y-4">
              <div class="flex items-center justify-between">
                <div>
                  <p class="text-sm font-semibold text-on-surface">{m.sc_propagation()}</p>
                  <p class="text-xs text-on-surface-variant mt-1">{m.sc_propagation_desc()}</p>
                </div>
                 <ToggleSwitch
                  checked={guildSettings.propagateSanctions}
                  onToggle={(v: boolean) => {
                    guildSettings.propagateSanctions = v;
                  }}
                />
              </div>
            </div>

            <div class="space-y-4">
              <div class="flex items-center justify-between">
                <div>
                  <p class="text-sm font-semibold text-on-surface">{m.sc_reports()}</p>
                  <p class="text-xs text-on-surface-variant mt-1">{m.sc_reports_desc()}</p>
                </div>
                <ToggleSwitch
                  checked={guildSettings.sanctionReportEnabled}
                  onToggle={(v: boolean) => {
                    guildSettings.sanctionReportEnabled = v;
                  }}
                />
              </div>

              <div class="flex items-center justify-between">
                <div>
                  <p class="text-sm font-semibold text-on-surface">{m.sc_skip_bots()}</p>
                  <p class="text-xs text-on-surface-variant mt-1">
                    {m.sc_skip_bots_desc()}
                  </p>
                </div>
                <ToggleSwitch
                  checked={guildSettings.sanctionReportSkipBots}
                  onToggle={(v: boolean) => {
                    guildSettings.sanctionReportSkipBots = v;
                  }}
                />
              </div>
            </div>

            <div class="space-y-4">
              <div class="flex items-center justify-between">
                <div>
                  <p class="text-sm font-semibold text-on-surface">{m.sc_dm_appeal()}</p>
                  <p class="text-xs text-on-surface-variant mt-1">
                    {m.sc_dm_appeal_desc()}
                    {m.sc_same_setting()}
                  </p>
                </div>
                <ToggleSwitch
                  checked={banAppealNotifyOnBanDM}
                  disabled={banAppealNotifySaving}
                  onToggle={(v: boolean) => toggleBanAppealNotify(v)}
                />
              </div>
            </div>
          </div>

          {#if featureConfig}
          <div class="pt-8 border-t border-outline-variant/10">
            <RolePermissionSettings 
              featureKey="sanctions" 
              roleAccess={featureConfig.roleAccessByRole} 
            />
          </div>
          {/if}

          <!-- Save button removed since global bottom bar handles saving -->
          {#if saveAction.state.message}
            <p class="text-xs font-bold text-success text-center">{saveAction.state.message}</p>
          {/if}
          {#if saveAction.state.error}
            <p class="text-xs font-bold text-error text-center">{saveAction.state.error}</p>
          {/if}
        </div>
      </section>

      <!-- Échelles de Sanctions Progressives -->
      <section class="section-card-flush font-inter mt-8">
        <div class="px-6 py-5 border-b border-outline-variant">
          <h3 class="text-lg font-semibold">{m.sc_scales_title()}</h3>
          <p class="text-xs text-on-surface-variant mt-1">{m.sc_scales_desc()}</p>
        </div>

        <div class="premium-card p-10 rounded-xl">
          <div class="flex flex-col lg:flex-row gap-10">
            <!-- Left panel: scales list -->
            <div class="w-full lg:w-1/3 space-y-4 border-r border-outline-variant/10 lg:pr-8">
              <div class="flex items-center justify-between">
                <span class="text-xs font-semibold text-on-surface-variant">{m.sc_my_scales()}</span>
                {#if !showAddTableField}
                  <button 
                    onclick={() => showAddTableField = true}
                    class="text-xs font-semibold text-primary hover:text-primary/80 transition"
                  >
                    {m.sc_add()}
                  </button>
                {/if}
              </div>

              {#if showAddTableField}
                <div class="flex gap-2 p-2 bg-surface-container-high/40 rounded-lg border border-outline-variant/10">
                  <FormInput ariaLabel={m.sc_scale_name_ph()} 
                    bind:value={newTableName} 
                    placeholder={m.sc_scale_name_ph()} 
                    className="flex-1 text-xs px-3 py-2 bg-transparent outline-none border-none text-on-surface"
                  />
                  <button 
                    onclick={addSanctionTable}
                    class="btn btn-primary btn-sm"
                  >
                    {m.sc_ok()}
                  </button>
                  <button 
                    onclick={() => { showAddTableField = false; newTableName = ''; }}
                    class="px-2 text-on-surface-variant text-xs"
                  >
                    {m.common_cancel()}
                  </button>
                </div>
              {/if}

              <div class="space-y-2 max-h-[300px] overflow-y-auto pr-2">
                {#each guildSettings.sanctionTables as table, i}
                  <button aria-pressed={selectedTableIndex === i}
                    type="button"
                    class="flex items-center justify-between w-full text-left p-4 rounded-lg transition-all cursor-pointer {selectedTableIndex === i ? 'bg-primary/10 border border-primary/20 text-primary' : 'bg-surface-container-high/30 border border-transparent text-on-surface hover:bg-surface-container-high/60'}"
                    onclick={() => selectedTableIndex = i}
                  >
                    <span class="text-sm font-bold truncate">{table.name}</span>
                    <div class="flex items-center gap-3">
                      <span class="text-2xs font-semibold bg-on-surface/5 px-2 py-0.5 rounded-md text-on-surface-variant">{m.sc_tier_count({ count: table.tiers.length })}</span>
                      <span
                        role="button"
                        tabindex="0"
                        onclick={(e) => { e.stopPropagation(); deleteSanctionTable(i); }}
                        onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); deleteSanctionTable(i); } }}
                        class="text-on-surface-variant/40 hover:text-error transition-colors cursor-pointer"
                      >
                        <Papicon icon="trash" size={14} />
                      </span>
                    </div>
                  </button>
                {/each}
              </div>
            </div>

            <!-- Right panel: scale editor -->
            <div class="flex-1 space-y-6">
              {#if guildSettings.sanctionTables.length === 0}
                <div class="h-full min-h-[200px] flex flex-col items-center justify-center text-center space-y-2">
                  <Papicon icon="alert-triangle" size={32} class="text-on-surface-variant/40 animate-pulse" />
                  <p class="text-sm font-bold text-on-surface-variant">{m.sc_no_scales()}</p>
                  <p class="text-xs text-on-surface-variant">{m.sc_add_scale_hint()}</p>
                </div>
              {:else}
                {@const currentTable = guildSettings.sanctionTables[selectedTableIndex]}
                {#if currentTable}
                  <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-outline-variant/10 pb-4">
                    <div class="flex items-center gap-4">
                      <FormInput ariaLabel={m.sc_table_name()} 
                        bind:value={currentTable.name} 
                        className="text-lg font-semibold bg-transparent border-none text-on-surface focus:ring-0 px-0 py-0 w-60"
                      />
                      <span class="text-xs text-on-surface-variant italic font-medium">{m.sc_click_rename()}</span>
                    </div>

                    <!-- Exporter -->
                    <div class="flex items-center gap-2">
                      <span class="text-xs font-semibold text-on-surface-variant mr-2">{m.sc_export_scale()}</span>
                      <button 
                        onclick={() => exportTableToImage(currentTable)}
                        class="p-2 rounded-xl bg-surface-container-high/40 hover:bg-primary/10 hover:text-primary transition-all text-on-surface-variant flex items-center justify-center cursor-pointer"
                        title={m.sc_export_image_title()}
                      >
                        <Papicon icon="image" size={16} />
                      </button>
                      <button 
                        onclick={() => exportTableToXlsx(currentTable)}
                        class="p-2 rounded-xl bg-surface-container-high/40 hover:bg-success/10 hover:text-success transition-all text-on-surface-variant flex items-center justify-center cursor-pointer"
                        title={m.sc_export_xlsx_title()}
                      >
                        <Papicon icon="file-spreadsheet" size={16} />
                      </button>
                      <button 
                        onclick={() => exportTableToCsv(currentTable)}
                        class="p-2 rounded-xl bg-surface-container-high/40 hover:bg-warning/10 hover:text-warning transition-all text-on-surface-variant flex items-center justify-center cursor-pointer"
                        title={m.sc_export_csv_title()}
                      >
                        <Papicon icon="file-text" size={16} />
                      </button>
                      <button 
                        onclick={() => exportTableToJson(currentTable)}
                        class="p-2 rounded-xl bg-surface-container-high/40 hover:bg-primary/10 hover:text-primary transition-all text-on-surface-variant flex items-center justify-center cursor-pointer"
                        title={m.sc_export_json_title()}
                      >
                        <Papicon icon="code" size={16} />
                      </button>
                    </div>
                  </div>

                  <!-- Grille éditable de Tiers (Style Google Sheets) -->
                  <div class="max-h-[500px] overflow-y-auto pr-2">
                    <div class="overflow-x-auto rounded-lg border border-outline-variant/10 bg-surface-container-low/20">
                      <table class="w-full text-left border-collapse font-inter text-xs">
                        <caption class="sr-only">{currentTable.name || m.sc_scales_title()}</caption>
                        <thead>
                          <tr class="bg-surface-container-high/40 text-xs font-semibold text-on-surface-variant border-b border-outline-variant/15 select-none">
                            <th scope="col" class="py-3 px-4 w-20 text-center border-r border-outline-variant/10">{m.sc_col_tier()}</th>
                            <th scope="col" class="py-3 px-4 w-48 border-r border-outline-variant/10">{m.sc_col_action()}</th>
                            <th scope="col" class="py-3 px-4 w-48 border-r border-outline-variant/10">{m.sc_col_duration_weight()}</th>
                            <th scope="col" class="py-3 px-4 border-r border-outline-variant/10">{m.sc_col_custom_reason()}</th>
                            <td class="py-3 px-2 w-12 text-center"></td>
                          </tr>
                        </thead>
                        <tbody class="divide-y divide-outline-variant/10">
                          {#each currentTierGroups as group (group.start)}
                            {@const tier = group.tier}
                            <tr class="group hover:bg-surface-hover/10 transition-colors">
                              <!-- Palier, et nombre de fois de suite -->
                              <td class="py-2 px-3 font-semibold text-center text-primary/80 bg-surface-container-high/15 border-r border-outline-variant/10">
                                <div class="select-none">T{group.start + 1}{#if group.count > 1}–T{group.start + group.count}{/if}</div>
                                <label class="mt-1 flex items-center justify-center gap-1 text-2xs font-semibold text-on-surface-variant" title={m.sc_tier_repeat_hint()}>
                                  <span aria-hidden="true">×</span>
                                  <input
                                    type="number"
                                    min="1"
                                    max={MAX_TIER_REPEAT}
                                    value={group.count}
                                    onchange={(e) => setTierRepeat(selectedTableIndex, group.start, group.count, Number((e.target as HTMLInputElement).value))}
                                    aria-label={m.sc_tier_repeat()}
                                    class="w-12 text-center py-0.5 px-1 rounded-md bg-surface-container-high/30 text-on-surface border border-field-border focus:border-primary/40 outline-hidden text-2xs font-bold"
                                  />
                                </label>
                              </td>
                              
                              <!-- Action -->
                              <td class="py-2 px-3 border-r border-outline-variant/10">
                                <select 
                                  value={tier.action}
                                  onchange={(e) => patchTierGroup(selectedTableIndex, group.start, group.count, actionPatch(tier, (e.target as HTMLSelectElement).value))}
                                  class="w-full bg-transparent font-bold py-1.5 px-2 rounded-lg cursor-pointer outline-hidden focus:bg-surface-container-high/40 border border-transparent focus:border-primary/20 transition-all
 {tier.action === 'WARN' ? 'text-warning' : ''}
                                    {tier.action === 'TIMEOUT' ? 'text-on-info-container' : ''}
                                    {tier.action === 'KICK' ? 'text-error' : ''}
                                    {tier.action === 'TEMP_BAN' ? 'text-error font-semibold' : ''}
                                    {tier.action === 'BAN' ? 'text-error font-semibold' : ''}
                                    {tier.action === 'SOFTBAN' ? 'text-purple-800 dark:text-purple-300' : ''}"
                                >
                                  <option value="WARN" class="text-on-surface bg-surface-container-lowest">{m.sc_action_warn()}</option>
                                  <option value="TIMEOUT" class="text-on-surface bg-surface-container-lowest">{m.sc_action_timeout()}</option>
                                  <option value="KICK" class="text-on-surface bg-surface-container-lowest">{m.sc_action_kick()}</option>
                                  <option value="TEMP_BAN" class="text-on-surface bg-surface-container-lowest">{m.sc_action_temp_ban()}</option>
                                  <option value="BAN" class="text-on-surface bg-surface-container-lowest font-bold">{m.sc_action_ban()}</option>
                                  <option value="SOFTBAN" class="text-on-surface bg-surface-container-lowest">{m.sc_action_softban()}</option>
                                </select>
                              </td>

                              <!-- Durée -->
                              <td class="py-2 px-3 border-r border-outline-variant/10">
                                {#if ['TIMEOUT', 'TEMP_BAN'].includes(tier.action)}
                                  {@const initialVal = getDurationValue(tier.durationSeconds)}
                                  {@const initialUnit = getDurationUnit(tier.durationSeconds)}
                                  <div class="flex items-center gap-1.5 w-full">
                                    <input 
                                      type="number" 
                                      value={initialVal} 
                                      oninput={(e) => updateTierDuration(selectedTableIndex, group.start, group.count, Number((e.target as HTMLInputElement).value), initialUnit)}
                                      class="w-16 text-center py-1 px-1.5 rounded-lg bg-surface-container-high/30 text-on-surface border border-field-border focus:border-primary/40 focus:bg-surface-container-high/60 outline-hidden transition-all text-xs font-bold"
                                      min="1"
                                    />
                                    <select 
                                      value={initialUnit}
                                      onchange={(e) => updateTierDuration(selectedTableIndex, group.start, group.count, initialVal, (e.target as HTMLSelectElement).value as ReturnType<typeof getDurationUnit>)}
                                      class="flex-1 bg-transparent py-1 px-1.5 rounded-lg border border-transparent hover:border-outline-variant/10 focus:border-primary/30 outline-hidden transition-all text-xs font-semibold cursor-pointer"
                                    >
                                      <option value="m" class="text-on-surface bg-surface-container-lowest">{m.sc_unit_minutes()}</option>
                                      <option value="h" class="text-on-surface bg-surface-container-lowest">{m.sc_unit_hours()}</option>
                                      <option value="d" class="text-on-surface bg-surface-container-lowest">{m.sc_unit_days()}</option>
                                    </select>
                                  </div>
                                {:else if tier.action === 'WARN'}
                                  <select
                                    value={tier.weight}
                                    onchange={(e) => patchTierGroup(selectedTableIndex, group.start, group.count, { weight: Number((e.target as HTMLSelectElement).value) })}
                                    aria-label={m.sc_tier_weight()}
                                    class="w-full bg-transparent py-1 px-1.5 rounded-lg border border-transparent hover:border-outline-variant/10 focus:border-primary/30 outline-hidden transition-all text-xs font-semibold cursor-pointer"
                                  >
                                    {#each [0, 1, 2, 3] as weight}
                                      <option value={weight} class="text-on-surface bg-surface-container-lowest">{tierWeightLabel(weight)}</option>
                                    {/each}
                                  </select>
                                {:else}
                                  <div class="h-7 flex items-center justify-center text-2xs font-semibold tracking-wider text-on-surface-variant select-none bg-linear-to-br from-outline-variant/5 to-transparent rounded-lg">
                                    {m.sc_not_applicable()}
                                  </div>
                                {/if}
                              </td>

                              <!-- Raison Personnalisée -->
                              <td class="py-2 px-3 border-r border-outline-variant/10">
                                <input 
                                  type="text"
                                  value={tier.customReason ?? ''}
                                  onchange={(e) => patchTierGroup(selectedTableIndex, group.start, group.count, { customReason: (e.target as HTMLInputElement).value })}
                                  placeholder={m.sc_reason_ph()}
                                  class="w-full bg-transparent py-1.5 px-2 rounded-lg border border-transparent hover:border-outline-variant/10 focus:border-primary/30 focus:bg-surface-container-high/30 outline-hidden transition-all text-xs text-on-surface"
                                />
                              </td>

                              <!-- Supprimer -->
                              <td class="py-2 px-2 text-center">
                                {#if currentTable.tiers.length > group.count}
                                  <button 
                                    onclick={() => removeTierGroup(selectedTableIndex, group.start, group.count)}
                                    class="text-on-surface-variant hover:text-error active:scale-95 transition-all p-1.5 rounded-lg hover:bg-error/10 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 cursor-pointer flex items-center justify-center mx-auto"
                                    title={m.sc_delete_tier()}
                                  >
                                    <Papicon icon="trash" size={13} />
                                  </button>
                                {/if}
                              </td>
                            </tr>
                          {/each}
                          
                          <!-- Insérer une ligne -->
                          <tr class="bg-surface-container-low/10">
                            <td colspan="5" class="p-0">
                              <button 
                                onclick={() => addTier(selectedTableIndex)}
                                class="w-full py-2.5 text-center text-xs font-semibold text-primary hover:text-primary/80 hover:bg-primary/5 transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Papicon icon="plus" size={12} />
                                {m.sc_insert_tier()}
                              </button>
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <!-- Résumé en phrases, dont ce qui se passe au-delà du dernier palier -->
                  {#if currentTierGroups.length > 0}
                    <div class="rounded-lg border border-outline-variant/10 bg-surface-container-low/20 px-4 py-3">
                      <p class="text-xs font-semibold text-on-surface-variant">{m.sc_summary_title()}</p>
                      <ul class="mt-1.5 space-y-0.5 text-xs text-on-surface">
                        {#each currentTierGroups as group (group.start)}
                          <li>
                            {group.count > 1
                              ? m.sc_summary_range({ from: group.start + 1, to: group.start + group.count, action: tierSummaryLabel(group.tier) })
                              : m.sc_summary_single({ n: group.start + 1, action: tierSummaryLabel(group.tier) })}
                          </li>
                        {/each}
                        <li class="text-on-surface-variant">{m.sc_summary_after({ action: tierSummaryLabel(currentTierGroups[currentTierGroups.length - 1].tier) })}</li>
                      </ul>
                    </div>
                  {/if}
                {/if}
              {/if}
            </div>
          </div>
        </div>
      </section>
    {/if}
  </div>

{#if modalOpen && selectedSanction}
  <SanctionDossier
    open
    onClose={closeModal}
    sanction={selectedSanction}
    onOpenMember={memberCase.canOpen ? openCaseModal : undefined}
    actions={dossierActions}
    side={dossierSide}
    history={sanctions.filter((entry) => entry.targetUserId === selectedSanction!.targetUserId && entry.id !== selectedSanction!.id)}
    onOpenHistory={(entry) => openReportModal(entry as Sanction)}
    onPrev={neighbour(-1) ? () => openReportModal(neighbour(-1)!) : undefined}
    onNext={neighbour(1) ? () => openReportModal(neighbour(1)!) : undefined}
  >
    {#if modalMode === 'view' && selectedReport && !isEditing}
      <SanctionReportView report={selectedReport} rules={selectedReportRules} onOpenMember={memberCase.canOpen ? openCaseModal : undefined} />
      {#if reportMessage}
        <Callout variant={reportMessageIsError ? 'danger' : 'success'}>{reportMessage}</Callout>
      {/if}
    {:else}
      <div class="space-y-4">
        {#if !canCreateSelectedReport && !isEditing}
          <Callout variant="warning" icon="lock">{m.sc_report_reserved_hint()}</Callout>
        {/if}
        <Timeline items={reportSteps}>
          {#snippet children(_step: TimelineItem, index: number)}
            <div class="mt-2 space-y-3 pb-4">
              {#if index === 0}
                <textarea aria-label={m.sc_detailed_reason()} bind:value={detailedReason} rows={4} placeholder={m.sc_describe_facts_ph()} class="w-full rounded-xl bg-surface-container-high px-4 py-3 text-sm text-on-surface border border-field-border focus:border-primary/50 outline-hidden resize-y"></textarea>
                <div class="flex flex-wrap items-center gap-2">
                  {#each [m.so_phrase_repeated(), m.so_phrase_warned(), m.so_phrase_reported()] as phrase (phrase)}
                    <Button size="sm" variant="ghost" icon="plus" onclick={() => (detailedReason = [detailedReason.trim(), `${phrase}.`].filter(Boolean).join(' '))}>{phrase}</Button>
                  {/each}
                </div>
                <AiAssist
                  task="sanction_report"
                  names={[selectedSanction?.targetTag ?? '', selectedSanction?.moderatorTag ?? '']}
                  context={() => [
                    selectedSanction && `Sanction : ${selectedSanction.type}, membre ${selectedSanction.targetTag}`,
                    selectedDraftRules.length && m.sc_ai_targeted_rules({ rules: selectedDraftRules.map((rule) => rule.label).join(', ') }),
                    detailedReason && `Brouillon : ${detailedReason}`,
                    additionalNotes && `Contexte : ${additionalNotes}`,
                  ].filter(Boolean).join('\n')}
                  onuse={(text) => (detailedReason = text)}
                />
                <p class="flex flex-wrap items-center gap-2 text-xs text-on-surface-variant">
                  {m.so_report_when({ date: incidentAt ? new Date(incidentAt).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : '-', duration: sanctionDurationLabel || '-' })}
                  <button type="button" class="font-semibold text-primary hover:underline" aria-expanded={editWhen} onclick={() => (editWhen = !editWhen)}>{m.so_edit()}</button>
                </p>
                {#if editWhen}
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <label class="space-y-1.5">
                      <span class="field-label">{m.sc_incident_datetime()}</span>
                      <input type="datetime-local" bind:value={incidentAt} class="w-full rounded-lg bg-surface-container-high px-4 py-2.5 text-sm text-on-surface border border-field-border focus:border-primary/50 outline-hidden" />
                    </label>
                    <label class="space-y-1.5">
                      <span class="field-label">{m.sc_applied_duration()}</span>
                      <input type="text" bind:value={sanctionDurationLabel} placeholder={m.sc_duration_ph()} class="w-full rounded-lg bg-surface-container-high px-4 py-2.5 text-sm text-on-surface border border-field-border focus:border-primary/50 outline-hidden" />
                    </label>
                  </div>
                {/if}
              {:else if index === 1}
                <div class="flex max-h-56 flex-wrap gap-2 overflow-y-auto" role="group" aria-label={m.so_step_rule()}>
                  {#each reportRuleOptions as rule (rule.id)}
                    {@const on = selectedRuleIds.includes(rule.id)}
                    <button type="button" aria-pressed={on} title={rule.details}
                      class="rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors {on ? 'border-primary bg-primary/15 text-primary' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'}"
                      onclick={() => toggleRuleSelection(rule.id, !on)}>{rule.label}</button>
                  {:else}
                    <p class="text-xs text-on-surface-variant">{m.sc_no_rules_configured()}</p>
                  {/each}
                </div>
              {:else}
                <p id="report-evidence-label" class="sr-only">{m.sc_evidence_urls()}</p>
                <EvidenceInputList
                  bind:links={evidenceLinks}
                  labelId="report-evidence-label"
                  inputIdPrefix="report-evidence"
                  sanctionId={selectedSanctionId}
                />
              {/if}
            </div>
          {/snippet}
        </Timeline>

        {#if showNotes || additionalNotes}
          <label class="block space-y-1.5">
            <span class="field-label">{m.sc_context_notes()}</span>
            <textarea bind:value={additionalNotes} rows={2} placeholder={m.sc_context_ph()} class="w-full rounded-lg bg-surface-container-high px-4 py-2.5 text-sm text-on-surface border border-field-border focus:border-primary/50 outline-hidden resize-y"></textarea>
          </label>
        {:else}
          <button type="button" class="text-xs font-semibold text-primary hover:underline" onclick={() => (showNotes = true)}>{m.so_add_note()}</button>
        {/if}

        {#if reportMessage}
          <Callout variant={reportMessageIsError ? 'danger' : 'success'}>{reportMessage}</Callout>
        {/if}
      </div>
    {/if}
  </SanctionDossier>
{/if}

{#if deleteModalOpen && pendingDeletion}
  <div 
    use:portal
    class="modal-backdrop" 
    onclick={closeDeleteModal}
    onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && closeDeleteModal()}
    aria-label={m.sc_close_modal()}
    role="button"
    tabindex="-1"
  >
    <div 
      class="modal-panel max-w-lg space-y-4 font-inter" 
      onclick={(e) => e.stopPropagation()}
      onkeydown={(e) => e.stopPropagation()}
      use:dialogFocus={{ onEscape: closeDeleteModal }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-sanction-title"
      tabindex="-1"
    >
      <div>
        <p class="text-xs font-semibold text-error">{m.sc_sensitive_action()}</p>
        <h3 id="delete-sanction-title" class="mt-1 text-xl font-semibold text-on-surface">{m.sc_confirm_deletion()}</h3>
        <p class="mt-2 text-sm text-on-surface-variant">
          {m.sc_delete_confirm_pre()} <span class="font-bold text-on-surface">{typeLabel(pendingDeletion.type, pendingDeletion.weight)}</span>
          {m.sc_for_target()} <span class="font-bold text-on-surface">{pendingDeletion.targetTag}</span>. {m.sc_irreversible()}
        </p>
      </div>

      <div>
        <label for="delete-confirmation" class="field-label">{m.sc_type_delete({ word: m.sc_delete_keyword() })}</label>
        <FormInput
          id="delete-confirmation"
          type="text"
          bind:value={deleteConfirmationText}
          autocomplete="off"
          className="mt-1 w-full rounded-xl px-3 py-2.5 bg-surface-container-low border border-field-border text-sm focus:ring-2 focus:ring-error/40 focus:border-error transition-all"
          placeholder={m.sc_delete_keyword()}
        />
      </div>

      <div class="flex flex-wrap items-center justify-end gap-2">
        <ActionButton onClick={closeDeleteModal} variant="neutral" label={m.common_cancel()} />
        <ActionButton
          onClick={confirmDeleteSanction}
          variant="danger"
          label={deletingSanctionId ? m.sc_deleting() : m.sc_delete_permanently()}
          disabled={Boolean(deletingSanctionId) || deleteConfirmationText.trim().toUpperCase() !== m.sc_delete_keyword()}
        />
      </div>
    </div>
  </div>
{/if}

<ImportSanctionsModal bind:open={importModalOpen} />

<!-- Fiche de la cible ou du modérateur d'une sanction, ouverte par-dessus son détail. -->
{#if memberCase.open}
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
{/if}
  {/snippet}
</ModulePage>
