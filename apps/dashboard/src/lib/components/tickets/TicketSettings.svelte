<!--
  Configuration du système de tickets. Une navigation de gauche façon barre
  latérale (Fonctionnement / Messages / Au-delà du ticket, plus les types), un
  bandeau d'état en haut (les trois réglages sans lesquels un ticket ne peut
  pas s'ouvrir) et une section à la fois, de largeur constante.

  Onglet autonome de la page Tickets : il lit sa configuration complète,
  l'enregistre, et prévient la page pour qu'elle relise la liste.
-->
<script lang="ts">
  import { publicOrigin } from '../../publicPaths';
  import { untrack } from 'svelte';
  import { router } from 'tinro';
  import { TICKET_SETTING_SECTIONS, type TicketSettingSection } from '../../ticketSections';
  import { m, getLocale } from '../../i18n';
  import { channelDisplayName } from '../../channelUtils';
  import { guide } from '../../stores/guide.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { isMobile, isPhone } from '../../stores/media.svelte';
  import { swipeBack } from '../../actions/swipeBack';
  import { isMissingReference } from '../../discordReferences';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { createAsyncActionState } from '../../asyncAction.svelte';
  import { useUnsavedChanges } from '../../useUnsavedChanges.svelte';
  import { fetchStaffServerChannels, dashboardFetch } from '../../api';
  import { fetchAutoSupportHours } from '../../api/tickets';
  import { API_BASE_URL } from '../../api/client';
  import { authStore } from '../../stores/auth.svelte';
  import { errorMessage } from '@kotbo/shared';
  import Papicon from '../Papicon.svelte';
  import FormInput from '../FormInput.svelte';
  import FormTextarea from '../FormTextarea.svelte';
  import FormSelect from '../FormSelect.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import SearchableSelect from '../SearchableSelect.svelte';
  import FormColorPicker from '../FormColorPicker.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import EmojiText from '../EmojiText.svelte';
  import Modal from '../Modal.svelte';
  import { Button, Callout, ListGroup, ListRow, Segmented } from '../ui';
  import TicketRecordingNoticePreview from './TicketRecordingNoticePreview.svelte';
  import TicketImportModal from './TicketImportModal.svelte';
  import DiscordEmbedPreview from '../DiscordEmbedPreview.svelte';
  import SettingsNav, { type NavItem, type NavSpace } from './settings/SettingsNav.svelte';
  import SettingsStatusBar, { type Essential } from './settings/SettingsStatusBar.svelte';
  import TicketTypeEditor, { type TicketTypeDraft, type TypeEditorDefaults } from './settings/TicketTypeEditor.svelte';
  import TranscriptStoragePanel from './TranscriptStoragePanel.svelte';
  import TicketGithubPanel from './TicketGithubPanel.svelte';
  import { fetchAiSettings } from '../../api/ai';

  let {
    refreshToken = 0,
    onsaved,
    sheetOpen = $bindable(false),
  }: {
    /** Incrémenté par la page (bouton Actualiser) pour relire la configuration. */
    refreshToken?: number;
    /** Appelé après un enregistrement : la liste de la page en dépend. */
    onsaved?: () => void;
    /** Sur téléphone : une section est ouverte en feuille (le balayage de la page doit alors se taire). */
    sheetOpen?: boolean;
  } = $props();

  // Configuration Bindings
  let ticketCategoryId = $state('');
  let ticketLogChannelId = $state('');
  let ticketStaffRoleId = $state('');
  let ticketStaffRoleIds = $state<string[]>([]);
  let ticketSupervisorRoleIds = $state<string[]>([]);
  let ticketPingRoleIds = $state<string[]>([]);
  let ticketChannelId = $state('');
  let ticketEmbedTitle = $state('');
  let ticketEmbedDesc = $state('');
  let ticketEmbedButtonText = $state('');
  let ticketEmbedColor = $state('');
  let ticketEmbedType = $state<'BUTTONS' | 'DROPDOWN'>('BUTTONS');
  let ticketMode = $state<'CHANNEL' | 'DM' | 'THREAD'>('CHANNEL');
  let ticketDmRelayChannelId = $state('');
  let ticketAllowOverclaim = $state(true);
  /** Profils d'équipe proposés en répondant (« Pôle Communication » + avatar). */
  let ticketReplyProfiles = $state<{ id: string; name: string; avatarUrl: string | null }[]>([]);
  let ticketOverclaimPermission = $state('ANY');
  let ticketAutoClaimOnReply = $state(false);
  let ticketAutoAssignEnabled = $state(false);
  let ticketInactivityEnabled = $state(false);
  let ticketInactivityHours = $state(24);
  let ticketInactivityCloseEnabled = $state(false);
  let ticketInactivityCloseHours = $state(24);
  type SupportSlot = { day: number; from: string; to: string };
  let ticketSupportHours = $state<SupportSlot[]>([]);
  let ticketOutOfHoursMode = $state<'NOTICE' | 'BLOCK'>('NOTICE');
  let ticketOutOfHoursMessage = $state('');
  let ticketAiEnabled = $state(false);
  let ticketKbSuggestEnabled = $state(false);
  let ticketAiAutoReplyEnabled = $state(false);
  let aiHasKey = $state(false);

  // Réservé aux administrateurs : pour les autres, la réponse automatique reste grisée.
  $effect(() => {
    if (!authStore.selectedGuildId) return;
    fetchAiSettings()
      .then((ai) => (aiHasKey = !['kotbo', 'off'].includes(ai.modules.tickets)))
      .catch(() => (aiHasKey = false));
  });
  // Lundi d'abord ; le 4 janvier 2026 est un dimanche, `day` 0.
  const weekDays = [1, 2, 3, 4, 5, 6, 0];
  const dayLabel = (day: number) =>
    new Intl.DateTimeFormat(getLocale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + day)));
  const slotsOf = (day: number) => ticketSupportHours.filter((s) => s.day === day);
  function toggleDay(day: number, open: boolean) {
    ticketSupportHours = open
      ? [...ticketSupportHours, { day, from: '09:00', to: '18:00' }].sort((a, b) => a.day - b.day)
      : ticketSupportHours.filter((s) => s.day !== day);
  }
  function addSlot(day: number) {
    const last = slotsOf(day).at(-1);
    // Le nouveau créneau reprend une heure après le précédent (pause déjeuner).
    const hour = last ? (Number(last.to.slice(0, 2)) + 1) % 24 : 9;
    const at = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;
    ticketSupportHours = [...ticketSupportHours, { day, from: at(hour), to: at(hour + 3) }];
  }
  function removeSlot(slot: SupportSlot) {
    ticketSupportHours = ticketSupportHours.filter((s) => s !== slot);
  }
  function setSlot(slot: SupportSlot, key: 'from' | 'to', value: string) {
    if (value) ticketSupportHours = ticketSupportHours.map((s) => (s === slot ? { ...s, [key]: value } : s));
  }

  let autoHoursLoading = $state(false);
  async function fillHoursFromStaff() {
    autoHoursLoading = true;
    try {
      const { slots } = await fetchAutoSupportHours();
      if (slots.length === 0) toast.error(m.tkh_auto_empty());
      else {
        ticketSupportHours = slots;
        toast.success(m.tkh_auto_done());
      }
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      autoHoursLoading = false;
    }
  }

  const panelTemplates = [
    { id: 'support', label: m.tkh_tpl_support, title: m.tkh_tpl_support_title, desc: m.tkh_tpl_support_desc, button: m.tkh_tpl_support_button, color: '#5865F2' },
    { id: 'report', label: m.tkh_tpl_report, title: m.tkh_tpl_report_title, desc: m.tkh_tpl_report_desc, button: m.tkh_tpl_report_button, color: '#ED4245' },
    { id: 'recruit', label: m.tkh_tpl_recruit, title: m.tkh_tpl_recruit_title, desc: m.tkh_tpl_recruit_desc, button: m.tkh_tpl_recruit_button, color: '#57F287' },
    { id: 'shop', label: m.tkh_tpl_shop, title: m.tkh_tpl_shop_title, desc: m.tkh_tpl_shop_desc, button: m.tkh_tpl_shop_button, color: '#FEE75C' },
  ];
  function applyPanelTemplate(id: string) {
    const template = panelTemplates.find((t) => t.id === id);
    if (!template) return;
    ticketEmbedTitle = template.title();
    ticketEmbedDesc = template.desc();
    ticketEmbedButtonText = template.button();
    ticketEmbedColor = template.color;
  }
  let ticketStaffReminderEnabled = $state(false);
  let ticketStaffReminderMinutes = $state(60);
  let ticketStaffReminderTarget = $state('TICKET');
  let ticketStaffReminderChannelId = $state('');
  let ticketInactivityMessage = $state('');
  let ticketSatisfactionCommentEnabled = $state(true);
  let ticketSatisfactionCommentQuestion = $state('');
  let ticketSatisfactionCommentTimeout = $state(120);
  let ticketSatisfactionLogChannelId = $state('');
  let ticketSatisfactionLogAnonymous = $state(false);
  let ticketLockUntilClaim = $state(false);
  let ticketApprovalEnabled = $state(false);
  let ticketApprovalChannelId = $state('');
  let ticketApprovalsRequired = $state(1);
  let ticketArchiveCategoryId = $state('');
  let ticketArchiveKeepOpenerView = $state(false);
  let ticketTranscriptEnd = $state<'DELETION' | 'CLOSE'>('DELETION');
  let ticketTranscriptSkipClosed = $state(false);
  let ticketTranscriptDmOpener = $state(true);
  let ticketTranscriptDmStaff = $state(true);
  let ticketHistoryPanelEnabled = $state(true);
  let ticketPanelShowTypes = $state(true);
  let ticketSelfReopenEnabled = $state(true);
  let ticketSelfDeleteEnabled = $state(false);
  // ── Quotas tickets : chaque interrupteur commande, la valeur est un seuil.
  let ticketQuotaOpenEnabled = $state(false);
  let ticketQuotaOpenMax = $state(1);
  let ticketQuotaCooldownEnabled = $state(false);
  let ticketQuotaCooldownMinutes = $state(30);
  let ticketQuotaPeriodEnabled = $state(false);
  let ticketQuotaPeriodMax = $state(5);
  let ticketQuotaPeriodHours = $state(24);
  let ticketQuotaStaffLoadMode = $state('OFF');
  let ticketQuotaStaffLoadMax = $state(5);
  let ticketQuotaStaffLoadBypassRoleIds = $state([] as string[]);
  let ticketQuotaReopenEnabled = $state(false);
  let ticketQuotaReopenMax = $state(3);
  // Objectifs de service, en minutes et en heures ; vide = pas d'objectif.
  let ticketSlaFirstResponseMinutes = $state<number | null>(null);
  let ticketSlaResolutionHours = $state<number | null>(null);
  let ticketSlaAlertsEnabled = $state(false);
  let ticketSlaEscalatePriority = $state(true);
  // Avertissement d'enregistrement montré avant la création d'un ticket.
  let ticketRecordingNoticeEnabled = $state(true);
  let ticketRecordingNoticeSeconds = $state(10);
  let ticketRecordingNoticeText = $state('');
  let ticketWebFormEnabled = $state(false);
  let ticketWebSlug = $state('');
  let ticketInboundEmailEnabled = $state(false);
  let ticketInboundEmailAddress = $state('');
  let ticketInboundEmailSecret = $state('');
  let ticketEmbedThumbnail = $state('');
  let ticketEmbedImage = $state('');
  let ticketEmbedFooter = $state('');
  let ticketEmbedAuthorName = $state('');
  let ticketEmbedAuthorIcon = $state('');
  let ticketWelcomeTitle = $state('');
  let ticketWelcomeDesc = $state('');
  let ticketWelcomeColor = $state('');
  let ticketWelcomeThumbnail = $state('');
  let ticketWelcomeImage = $state('');
  let ticketWelcomeFooter = $state('');
  let ticketTypes = $state<TicketTypeDraft[]>([]);

  // ─── Navigation ────────────────────────────────────────────────────────────
  type SectionId = TicketSettingSection;

  let activeSection = $state<SectionId>('channels');
  /** Écrans étroits : la liste des sections, puis la section choisie. */
  let mobileView = $state<'nav' | 'detail'>('nav');
  $effect(() => {
    sheetOpen = $isMobile && mobileView === 'detail';
  });
  let navEl = $state<HTMLElement | null>(null);
  let showImportModal = $state(false);

  function selectSection(id: string) {
    activeSection = id as SectionId;
    mobileView = 'detail';
  }

  // « Me guider » depuis l'accueil vise un réglage rangé dans une section : on
  // l'ouvre pour que le champ soit visible sous la mise en évidence.
  const GUIDED_SECTIONS: Record<string, SectionId> = {
    'tickets-channels': 'channels',
    'tickets-quotas': 'quotas',
  };
  $effect(() => {
    const section = guide.target ? GUIDED_SECTIONS[guide.target] : undefined;
    if (section) {
      untrack(() => {
        activeSection = section;
        mobileView = 'detail';
      });
    }
  });

  // Arrivée depuis la recherche rapide (#hours, #external…) : on ouvre la section.
  $effect(() => {
    const target = TICKET_SETTING_SECTIONS.find((section) => section.id === $router.hash);
    if (target) untrack(() => selectSection(target.id));
  });

  let savedSettingsConfig = $state<typeof currentSettings | null>(null);

  const currentSettings = $derived({
    ticketCategoryId,
    ticketLogChannelId,
    ticketStaffRoleId,
    ticketStaffRoleIds,
    ticketSupervisorRoleIds,
    ticketPingRoleIds,
    ticketChannelId,
    ticketEmbedTitle,
    ticketEmbedDesc,
    ticketEmbedButtonText,
    ticketEmbedColor,
    ticketEmbedType,
    ticketMode,
    ticketDmRelayChannelId,
    ticketAllowOverclaim,
    ticketReplyProfiles,
    ticketOverclaimPermission,
    ticketAutoClaimOnReply,
    ticketAutoAssignEnabled,
    ticketInactivityEnabled,
    ticketInactivityHours,
    ticketInactivityCloseEnabled,
    ticketInactivityCloseHours,
    ticketSupportHours,
    ticketOutOfHoursMode,
    ticketOutOfHoursMessage,
    ticketAiEnabled,
    ticketKbSuggestEnabled,
    ticketAiAutoReplyEnabled,
    ticketInactivityMessage,
    ticketStaffReminderEnabled,
    ticketStaffReminderMinutes,
    ticketStaffReminderTarget,
    ticketStaffReminderChannelId,
    ticketSatisfactionCommentEnabled,
    ticketSatisfactionCommentQuestion,
    ticketSatisfactionCommentTimeout,
    ticketSatisfactionLogChannelId,
    ticketSatisfactionLogAnonymous,
    ticketLockUntilClaim,
    ticketApprovalEnabled,
    ticketApprovalChannelId,
    ticketApprovalsRequired,
    ticketArchiveCategoryId,
    ticketArchiveKeepOpenerView,
    ticketTranscriptEnd,
    ticketTranscriptSkipClosed,
    ticketTranscriptDmOpener,
    ticketTranscriptDmStaff,
    ticketHistoryPanelEnabled,
    ticketPanelShowTypes,
    ticketSelfReopenEnabled,
    ticketSelfDeleteEnabled,
    ticketQuotaOpenEnabled,
    ticketQuotaOpenMax,
    ticketQuotaCooldownEnabled,
    ticketQuotaCooldownMinutes,
    ticketQuotaPeriodEnabled,
    ticketQuotaPeriodMax,
    ticketQuotaPeriodHours,
    ticketQuotaStaffLoadMode,
    ticketQuotaStaffLoadMax,
    ticketQuotaStaffLoadBypassRoleIds,
    ticketQuotaReopenEnabled,
    ticketQuotaReopenMax,
    ticketSlaFirstResponseMinutes,
    ticketSlaResolutionHours,
    ticketSlaAlertsEnabled,
    ticketSlaEscalatePriority,
    ticketRecordingNoticeEnabled,
    ticketRecordingNoticeSeconds,
    ticketRecordingNoticeText,
    ticketWebFormEnabled,
    ticketWebSlug,
    ticketInboundEmailEnabled,
    ticketInboundEmailAddress,
    ticketInboundEmailSecret,
    ticketTypes,
    ticketEmbedThumbnail,
    ticketEmbedImage,
    ticketEmbedFooter,
    ticketEmbedAuthorName,
    ticketEmbedAuthorIcon,
    ticketWelcomeTitle,
    ticketWelcomeDesc,
    ticketWelcomeColor,
    ticketWelcomeThumbnail,
    ticketWelcomeImage,
    ticketWelcomeFooter
  });

  // La route n'accepte que les administrateurs : le dire avant qu'un modérateur remplisse la page.
  const readOnly = $derived(dashboardStore.state.access?.canManageSettings === false);

  useUnsavedChanges({
    id: 'tickets',
    get label() { return m.e1_tickets_config_label(); },
    getConfig: () => currentSettings,
    getSaved: () => savedSettingsConfig,
    onSave: () => saveSettings(),
    onReset: () => restoreSettingsConfig(),
    canEdit: () => savedSettingsConfig !== null && !readOnly
  });

  function restoreSettingsConfig() {
    if (!savedSettingsConfig) return;
    ticketCategoryId = savedSettingsConfig.ticketCategoryId;
    ticketLogChannelId = savedSettingsConfig.ticketLogChannelId;
    ticketStaffRoleId = savedSettingsConfig.ticketStaffRoleId;
    ticketStaffRoleIds = [...savedSettingsConfig.ticketStaffRoleIds];
    ticketSupervisorRoleIds = [...savedSettingsConfig.ticketSupervisorRoleIds];
    ticketPingRoleIds = [...savedSettingsConfig.ticketPingRoleIds];
    ticketChannelId = savedSettingsConfig.ticketChannelId;
    ticketEmbedTitle = savedSettingsConfig.ticketEmbedTitle;
    ticketEmbedDesc = savedSettingsConfig.ticketEmbedDesc;
    ticketEmbedButtonText = savedSettingsConfig.ticketEmbedButtonText;
    ticketEmbedColor = savedSettingsConfig.ticketEmbedColor;
    ticketEmbedType = savedSettingsConfig.ticketEmbedType;
    ticketMode = savedSettingsConfig.ticketMode;
    ticketDmRelayChannelId = savedSettingsConfig.ticketDmRelayChannelId;
    ticketAllowOverclaim = savedSettingsConfig.ticketAllowOverclaim;
    ticketReplyProfiles = savedSettingsConfig.ticketReplyProfiles.map((p) => ({ ...p }));
    ticketOverclaimPermission = savedSettingsConfig.ticketOverclaimPermission;
    ticketAutoClaimOnReply = savedSettingsConfig.ticketAutoClaimOnReply;
    ticketAutoAssignEnabled = savedSettingsConfig.ticketAutoAssignEnabled;
    ticketInactivityEnabled = savedSettingsConfig.ticketInactivityEnabled;
    ticketInactivityHours = savedSettingsConfig.ticketInactivityHours;
    ticketInactivityCloseEnabled = savedSettingsConfig.ticketInactivityCloseEnabled;
    ticketInactivityCloseHours = savedSettingsConfig.ticketInactivityCloseHours;
    ticketSupportHours = savedSettingsConfig.ticketSupportHours.map((s: SupportSlot) => ({ ...s }));
    ticketOutOfHoursMode = savedSettingsConfig.ticketOutOfHoursMode;
    ticketOutOfHoursMessage = savedSettingsConfig.ticketOutOfHoursMessage;
    ticketAiEnabled = savedSettingsConfig.ticketAiEnabled;
    ticketKbSuggestEnabled = savedSettingsConfig.ticketKbSuggestEnabled;
    ticketAiAutoReplyEnabled = savedSettingsConfig.ticketAiAutoReplyEnabled;
    ticketInactivityMessage = savedSettingsConfig.ticketInactivityMessage;
    ticketStaffReminderEnabled = savedSettingsConfig.ticketStaffReminderEnabled;
    ticketStaffReminderMinutes = savedSettingsConfig.ticketStaffReminderMinutes;
    ticketStaffReminderTarget = savedSettingsConfig.ticketStaffReminderTarget;
    ticketStaffReminderChannelId = savedSettingsConfig.ticketStaffReminderChannelId;
    ticketSatisfactionCommentEnabled = savedSettingsConfig.ticketSatisfactionCommentEnabled;
    ticketSatisfactionCommentQuestion = savedSettingsConfig.ticketSatisfactionCommentQuestion;
    ticketSatisfactionCommentTimeout = savedSettingsConfig.ticketSatisfactionCommentTimeout;
    ticketSatisfactionLogChannelId = savedSettingsConfig.ticketSatisfactionLogChannelId;
    ticketSatisfactionLogAnonymous = savedSettingsConfig.ticketSatisfactionLogAnonymous;
    ticketLockUntilClaim = savedSettingsConfig.ticketLockUntilClaim;
    ticketApprovalEnabled = savedSettingsConfig.ticketApprovalEnabled;
    ticketApprovalChannelId = savedSettingsConfig.ticketApprovalChannelId;
    ticketApprovalsRequired = savedSettingsConfig.ticketApprovalsRequired;
    ticketArchiveCategoryId = savedSettingsConfig.ticketArchiveCategoryId;
    ticketArchiveKeepOpenerView = savedSettingsConfig.ticketArchiveKeepOpenerView;
    ticketTranscriptEnd = savedSettingsConfig.ticketTranscriptEnd;
    ticketTranscriptSkipClosed = savedSettingsConfig.ticketTranscriptSkipClosed;
    ticketTranscriptDmOpener = savedSettingsConfig.ticketTranscriptDmOpener;
    ticketTranscriptDmStaff = savedSettingsConfig.ticketTranscriptDmStaff;
    ticketHistoryPanelEnabled = savedSettingsConfig.ticketHistoryPanelEnabled;
    ticketPanelShowTypes = savedSettingsConfig.ticketPanelShowTypes;
    ticketSelfReopenEnabled = savedSettingsConfig.ticketSelfReopenEnabled;
    ticketSelfDeleteEnabled = savedSettingsConfig.ticketSelfDeleteEnabled;
    ticketQuotaOpenEnabled = savedSettingsConfig.ticketQuotaOpenEnabled;
    ticketQuotaOpenMax = savedSettingsConfig.ticketQuotaOpenMax;
    ticketQuotaCooldownEnabled = savedSettingsConfig.ticketQuotaCooldownEnabled;
    ticketQuotaCooldownMinutes = savedSettingsConfig.ticketQuotaCooldownMinutes;
    ticketQuotaPeriodEnabled = savedSettingsConfig.ticketQuotaPeriodEnabled;
    ticketQuotaPeriodMax = savedSettingsConfig.ticketQuotaPeriodMax;
    ticketQuotaPeriodHours = savedSettingsConfig.ticketQuotaPeriodHours;
    ticketQuotaStaffLoadMode = savedSettingsConfig.ticketQuotaStaffLoadMode;
    ticketQuotaStaffLoadMax = savedSettingsConfig.ticketQuotaStaffLoadMax;
    ticketQuotaStaffLoadBypassRoleIds = savedSettingsConfig.ticketQuotaStaffLoadBypassRoleIds;
    ticketQuotaReopenEnabled = savedSettingsConfig.ticketQuotaReopenEnabled;
    ticketQuotaReopenMax = savedSettingsConfig.ticketQuotaReopenMax;
    ticketTypes = JSON.parse(JSON.stringify(savedSettingsConfig.ticketTypes));
    ticketEmbedThumbnail = savedSettingsConfig.ticketEmbedThumbnail;
    ticketEmbedImage = savedSettingsConfig.ticketEmbedImage;
    ticketEmbedFooter = savedSettingsConfig.ticketEmbedFooter;
    ticketEmbedAuthorName = savedSettingsConfig.ticketEmbedAuthorName;
    ticketEmbedAuthorIcon = savedSettingsConfig.ticketEmbedAuthorIcon;
    ticketWelcomeTitle = savedSettingsConfig.ticketWelcomeTitle;
    ticketWelcomeDesc = savedSettingsConfig.ticketWelcomeDesc;
    ticketWelcomeColor = savedSettingsConfig.ticketWelcomeColor;
    ticketWelcomeThumbnail = savedSettingsConfig.ticketWelcomeThumbnail;
    ticketWelcomeImage = savedSettingsConfig.ticketWelcomeImage;
    ticketWelcomeFooter = savedSettingsConfig.ticketWelcomeFooter;
    ticketSlaFirstResponseMinutes = savedSettingsConfig.ticketSlaFirstResponseMinutes ?? null;
    ticketSlaResolutionHours = savedSettingsConfig.ticketSlaResolutionHours ?? null;
    ticketSlaAlertsEnabled = savedSettingsConfig.ticketSlaAlertsEnabled;
    ticketSlaEscalatePriority = savedSettingsConfig.ticketSlaEscalatePriority;
    ticketRecordingNoticeEnabled = savedSettingsConfig.ticketRecordingNoticeEnabled;
    ticketRecordingNoticeSeconds = savedSettingsConfig.ticketRecordingNoticeSeconds;
    ticketRecordingNoticeText = savedSettingsConfig.ticketRecordingNoticeText;
    ticketWebFormEnabled = savedSettingsConfig.ticketWebFormEnabled ?? false;
    ticketWebSlug = savedSettingsConfig.ticketWebSlug ?? '';
    ticketInboundEmailEnabled = savedSettingsConfig.ticketInboundEmailEnabled ?? false;
    ticketInboundEmailAddress = savedSettingsConfig.ticketInboundEmailAddress ?? '';
    ticketInboundEmailSecret = savedSettingsConfig.ticketInboundEmailSecret ?? '';
  }

  // Derived values from Dashboard Store
  const discordChannels = $derived(dashboardStore.state.discordChannels || []);
  const discordCategories = $derived(dashboardStore.state.discordCategories || []);
  const discordRoles = $derived(dashboardStore.state.discordRoles || []);

  const STAFF_LOAD_MODES = [
    { value: 'OFF', get label() { return m.tq_load_off(); } },
    { value: 'WARN', get label() { return m.tq_load_warn(); } },
    { value: 'BLOCK', get label() { return m.tq_load_block(); } },
  ] as const;

  /** Badge de l'accordeon : combien de quotas imposent effectivement une limite. */
  const activeQuotaCount = $derived(
    [
      ticketQuotaOpenEnabled,
      ticketQuotaCooldownEnabled,
      ticketQuotaPeriodEnabled,
      ticketQuotaStaffLoadMode !== 'OFF',
      ticketQuotaReopenEnabled,
    ].filter(Boolean).length
  );

  const saveAction = createAsyncActionState();
  const sendEmbedAction = createAsyncActionState();
  const setupAction = createAsyncActionState();

  /**
   * Les réglages « verrouillage » et « validation » d'un type de ticket sont
   * tri-états côté bot (`true` / `false` / `null` = suivre le serveur). Un
   * une liste `select` ne manipulant que des chaînes, la conversion se fait ici, dans
   * les deux sens, plutôt que d'éparpiller des ternaires dans le balisage.
   */
  function inheritedToSelect(value: unknown): '' | 'YES' | 'NO' {
    if (value === true) return 'YES';
    if (value === false) return 'NO';
    return '';
  }

  function selectToInherited(value: '' | 'YES' | 'NO'): boolean | null {
    if (value === 'YES') return true;
    if (value === 'NO') return false;
    return null;
  }

  /**
   * Types de tickets prêts pour l'API : tri-états reconvertis en booléens et
   * questions nettoyées (choix vides ou en double écartés, Discord les refuse).
   */
  function serializeTicketTypes() {
    return ticketTypes.map((type) => ({
      ...type,
      // Premier rôle recopié : les écrans qui n'en lisent qu'un restent justes.
      staffRoleId: type.staffRoleIds[0] ?? '',
      lockUntilClaim: selectToInherited(type.lockUntilClaim),
      requireApproval: selectToInherited(type.requireApproval),
      formCustomFields: (type.formCustomFields || []).map((field) => ({
        id: field.id,
        label: (field.label || '').trim(),
        placeholder: (field.placeholder || '').trim(),
        style: field.style,
        required: field.required !== false,
        choices: field.style === 'SELECT' || field.style === 'RADIO' ? [...new Set((field.choices ?? []).map((choice) => choice.trim()).filter(Boolean))] : [],
        // Une condition incomplète (question visée sans réponse choisie) équivaut à aucune condition.
        showIf: field.showIfField && field.showIfValue ? { fieldId: field.showIfField, equals: [field.showIfValue] } : null,
      })),
    }));
  }

  /** Une question sans intitulé est refusée par Discord : on bloque avant l'envoi. */
  function findInvalidQuestion(): { typeLabel: string; index: number } | null {
    for (const type of ticketTypes) {
      if (!type.formEnabled) continue;
      const fields = type.formCustomFields || [];
      for (let index = 0; index < fields.length; index++) {
        if (!(fields[index].label || '').trim()) {
          return { typeLabel: type.label || '', index: index + 1 };
        }
      }
    }
    return null;
  }

  /** Type de ticket tel que la route le renvoie : tri-états en booléens, champs partiels. */
  type RawTicketType = Partial<Omit<TicketTypeDraft, 'lockUntilClaim' | 'requireApproval' | 'formCustomFields'>> & {
    lockUntilClaim?: unknown;
    requireApproval?: unknown;
    formCustomFields?: (Partial<TicketTypeDraft['formCustomFields'][number]> & { showIf?: { fieldId: string; equals: string[] } | null })[];
  };

  /** Réponse de GET /tickets/config. */
  type TicketConfig = Partial<Omit<typeof currentSettings, 'ticketTypes'>> & {
    ticketTypes?: RawTicketType[];
    ticketTypeId?: string;
  };

  function createTicketTypeDraft(index = 0, legacy?: TicketConfig) {
    return {
      id: legacy?.ticketTypeId || crypto.randomUUID(),
      label: legacy?.ticketEmbedButtonText || m.e1_tickets_default_ticket_label({ index: index + 1 }),
      description: legacy?.ticketEmbedDesc || '',
      emoji: '📩',
      categoryId: legacy?.ticketCategoryId || ticketCategoryId || '',
      // Sans rôle propre, le type suit les rôles de base du serveur.
      staffRoleId: '',
      staffRoleIds: [] as string[],
      supervisorRoleIds: [] as string[],
      pingRoleIds: [] as string[],
      openerRoleIds: [] as string[],
      welcomeTitle: '',
      welcomeDesc: '',
      embedColor: '',
      embedThumbnail: '',
      embedImage: '',
      embedFooter: '',
      panelChannelId: '',
      panelTitle: '',
      panelDesc: '',
      buttonStyle: 'PRIMARY' as const,
      mode: '' as '' | 'CHANNEL' | 'DM' | 'THREAD',
      anonymous: false,
      staffServerRelay: false,
      staffServerChannel: false,
      staffServerCategoryId: '',
      lockUntilClaim: '' as '' | 'YES' | 'NO',
      requireApproval: '' as '' | 'YES' | 'NO',
      quotaOpenMax: null,
      quotaCooldownMinutes: null,
      quotaPeriodMax: null,
      quotaReopenMax: null,
      formEnabled: true,
      webEnabled: true,
      formCustomFields: [] as Array<{
        id: string;
        label: string;
        placeholder: string;
        style: 'SHORT' | 'PARAGRAPH' | 'SELECT' | 'RADIO' | 'FILE';
        required: boolean;
        choices: string[];
        showIfField?: string;
        showIfValue?: string;
      }>
    };
  }

  function normalizeTicketTypes(config: TicketConfig): TicketTypeDraft[] {
    if (Array.isArray(config?.ticketTypes) && config.ticketTypes.length > 0) {
      return config.ticketTypes
        .filter((item) => item && typeof item === 'object')
        .map((item, index) => ({
          id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
          label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : m.e1_tickets_default_ticket_label({ index: index + 1 }),
          description: typeof item.description === 'string' ? item.description.trim().slice(0, 200) : '',
          emoji: typeof item.emoji === 'string' && item.emoji.trim() ? item.emoji.trim().slice(0, 64) : '📩',
          categoryId: typeof item.categoryId === 'string' ? item.categoryId : '',
          staffRoleId: typeof item.staffRoleId === 'string' ? item.staffRoleId : '',
          staffRoleIds: item.staffRoleIds?.length ? item.staffRoleIds : item.staffRoleId ? [item.staffRoleId] : [],
          supervisorRoleIds: item.supervisorRoleIds ?? [],
          pingRoleIds: item.pingRoleIds ?? [],
          openerRoleIds: item.openerRoleIds ?? [],
          welcomeTitle: item.welcomeTitle ?? '',
          welcomeDesc: item.welcomeDesc ?? '',
          embedColor: item.embedColor ?? '',
          embedThumbnail: item.embedThumbnail ?? '',
          embedImage: item.embedImage ?? '',
          embedFooter: item.embedFooter ?? '',
          panelChannelId: item.panelChannelId ?? '',
          panelTitle: item.panelTitle ?? '',
          panelDesc: item.panelDesc ?? '',
          buttonStyle: item.buttonStyle === 'SECONDARY' || item.buttonStyle === 'SUCCESS' || item.buttonStyle === 'DANGER'
            ? item.buttonStyle
            : 'PRIMARY',
          mode: item.mode === 'CHANNEL' || item.mode === 'DM' || item.mode === 'THREAD' ? item.mode : '',
          anonymous: item.anonymous === true,
          staffServerRelay: item.staffServerRelay === true,
          staffServerChannel: item.staffServerChannel === true,
          staffServerCategoryId: typeof item.staffServerCategoryId === 'string' ? item.staffServerCategoryId : '',
          lockUntilClaim: inheritedToSelect(item.lockUntilClaim),
          requireApproval: inheritedToSelect(item.requireApproval),
          quotaOpenMax: item.quotaOpenMax ?? null,
          quotaCooldownMinutes: item.quotaCooldownMinutes ?? null,
          quotaPeriodMax: item.quotaPeriodMax ?? null,
          quotaReopenMax: item.quotaReopenMax ?? null,
          formEnabled: item.formEnabled !== undefined ? item.formEnabled : true,
          webEnabled: item.webEnabled !== false,
          formCustomFields: Array.isArray(item.formCustomFields)
            ? item.formCustomFields.map((f, fieldIndex) => ({
                // Un identifiant vide ferait doublon dans le modal Discord,
                // qui refuse alors le formulaire entier.
                id: typeof f.id === 'string' && f.id.trim() ? f.id.trim() : `field_${index + 1}_${fieldIndex + 1}`,
                label: f.label || '',
                placeholder: f.placeholder || '',
                style: f.style || 'SHORT',
                required: f.required !== false,
                choices: Array.isArray(f.choices) ? f.choices : [],
                showIfField: f.showIf?.fieldId ?? '',
                showIfValue: f.showIf?.equals?.[0] ?? '',
              }))
            : [],
        }));
    }

      return [createTicketTypeDraft(0, config)];
  }


  // ─── Types de tickets ──────────────────────────────────────────────────────
  /** Index du type ouvert dans la fenêtre d'édition. */
  let editingTypeIndex = $state<number | null>(null);
  let typeModalOpen = $state(false);
  /** Copie du type à l'ouverture : « Annuler » la rétablit. `null` pour un type tout juste créé. */
  let typeSnapshot: string | null = null;
  const editingType = $derived(editingTypeIndex !== null ? (ticketTypes[editingTypeIndex] ?? null) : null);

  function openTypeEditor(index: number, fresh = false) {
    editingTypeIndex = index;
    typeSnapshot = fresh ? null : JSON.stringify($state.snapshot(ticketTypes[index]));
    typeModalOpen = true;
  }

  /** Fermer (croix, Échap, « Terminé ») garde les changements : ils attendent l'enregistrement de la page. */
  function closeTypeEditor() {
    typeModalOpen = false;
    editingTypeIndex = null;
    typeSnapshot = null;
  }

  function cancelTypeEditor() {
    const index = editingTypeIndex;
    if (index !== null) {
      if (typeSnapshot === null) {
        // Type créé pour l'occasion puis abandonné : on ne le garde pas.
        ticketTypes = ticketTypes.filter((_, i) => i !== index);
        if (ticketTypes.length === 0) ticketTypes = [createTicketTypeDraft(0)];
      } else {
        ticketTypes[index] = JSON.parse(typeSnapshot);
      }
    }
    closeTypeEditor();
  }

  function addTicketType() {
    ticketTypes = [...ticketTypes, createTicketTypeDraft(ticketTypes.length)];
    openTypeEditor(ticketTypes.length - 1, true);
  }

  function duplicateTicketType(index: number) {
    const copy: TicketTypeDraft = JSON.parse(JSON.stringify($state.snapshot(ticketTypes[index])));
    copy.id = crypto.randomUUID();
    copy.label = `${copy.label} ${m.tkc2_type_copy_suffix()}`.trim().slice(0, 80);
    ticketTypes = [...ticketTypes.slice(0, index + 1), copy, ...ticketTypes.slice(index + 1)];
  }

  function removeTicketType(index: number) {
    ticketTypes = ticketTypes.filter((_, currentIndex) => currentIndex !== index);
    if (ticketTypes.length === 0) ticketTypes = [createTicketTypeDraft(0)];
  }

  function moveTicketType(index: number, direction: 'UP' | 'DOWN') {
    const target = direction === 'UP' ? index - 1 : index + 1;
    if (target < 0 || target >= ticketTypes.length) return;
    const next = [...ticketTypes];
    [next[index], next[target]] = [next[target], next[index]];
    ticketTypes = next;
  }

  /** Valeurs du serveur héritées par un type : affichées en filigrane dans son éditeur. */
  const typeDefaults = $derived<TypeEditorDefaults>({
    ticketMode,
    lockUntilClaim: ticketLockUntilClaim,
    approvalEnabled: ticketApprovalEnabled,
    quotaOpenEnabled: ticketQuotaOpenEnabled,
    quotaOpenMax: ticketQuotaOpenMax,
    quotaCooldownEnabled: ticketQuotaCooldownEnabled,
    quotaCooldownMinutes: ticketQuotaCooldownMinutes,
    quotaPeriodEnabled: ticketQuotaPeriodEnabled,
    quotaPeriodMax: ticketQuotaPeriodMax,
    quotaReopenEnabled: ticketQuotaReopenEnabled,
    quotaReopenMax: ticketQuotaReopenMax,
    welcomeTitle: ticketWelcomeTitle,
    welcomeDesc: ticketWelcomeDesc,
    welcomeColor: ticketWelcomeColor,
    welcomeFooter: ticketWelcomeFooter,
  });

  /** Reporte la configuration lue dans les champs, puis la garde comme référence. */
  function applyConfig(config: TicketConfig) {
    // Populate config bindings
    ticketCategoryId = config.ticketCategoryId || '';
    ticketLogChannelId = config.ticketLogChannelId || '';
    ticketStaffRoleId = config.ticketStaffRoleId || '';
    ticketStaffRoleIds = config.ticketStaffRoleIds || [];
    ticketSupervisorRoleIds = config.ticketSupervisorRoleIds || [];
    ticketPingRoleIds = config.ticketPingRoleIds || [];
    ticketChannelId = config.ticketChannelId || '';
    // Laisses vides quand ils le sont : le bot compose alors le texte par
    // defaut dans la langue du serveur. Les remplir ici reviendrait a figer
    // en base la langue du dashboard de celui qui enregistre. Le champ
    // montre le defaut en filigrane.
    ticketEmbedTitle = config.ticketEmbedTitle || '';
    ticketEmbedDesc = config.ticketEmbedDesc || '';
    ticketEmbedButtonText = config.ticketEmbedButtonText || '';
    ticketEmbedColor = config.ticketEmbedColor || '#5865F2';
    ticketEmbedType = config.ticketEmbedType === 'DROPDOWN' ? 'DROPDOWN' : 'BUTTONS';
    ticketMode = config.ticketMode || 'CHANNEL';
    ticketDmRelayChannelId = config.ticketDmRelayChannelId || '';
    ticketAllowOverclaim = config.ticketAllowOverclaim !== undefined ? config.ticketAllowOverclaim : true;
    ticketReplyProfiles = Array.isArray(config.ticketReplyProfiles) ? config.ticketReplyProfiles.map((p) => ({ ...p })) : [];
    ticketOverclaimPermission = config.ticketOverclaimPermission || 'ANY';
    ticketAutoClaimOnReply = config.ticketAutoClaimOnReply === true;
    ticketAutoAssignEnabled = config.ticketAutoAssignEnabled === true;
    ticketInactivityEnabled = config.ticketInactivityEnabled !== undefined ? config.ticketInactivityEnabled : false;
    ticketInactivityHours = config.ticketInactivityHours !== undefined ? config.ticketInactivityHours : 24;
    ticketInactivityMessage = config.ticketInactivityMessage || '';
    ticketInactivityCloseEnabled = config.ticketInactivityCloseEnabled === true;
    ticketInactivityCloseHours = config.ticketInactivityCloseHours ?? 24;
    ticketSupportHours = Array.isArray(config.ticketSupportHours) ? config.ticketSupportHours : [];
    ticketOutOfHoursMode = config.ticketOutOfHoursMode === 'BLOCK' ? 'BLOCK' : 'NOTICE';
    ticketOutOfHoursMessage = config.ticketOutOfHoursMessage || '';
    ticketAiEnabled = config.ticketAiEnabled === true;
    ticketKbSuggestEnabled = config.ticketKbSuggestEnabled === true;
    ticketAiAutoReplyEnabled = config.ticketAiAutoReplyEnabled === true;
    ticketStaffReminderEnabled = config.ticketStaffReminderEnabled === true;
    ticketStaffReminderMinutes = config.ticketStaffReminderMinutes ?? 60;
    ticketStaffReminderTarget = config.ticketStaffReminderTarget ?? 'TICKET';
    ticketStaffReminderChannelId = config.ticketStaffReminderChannelId || '';
    ticketSatisfactionCommentEnabled = config.ticketSatisfactionCommentEnabled !== undefined ? config.ticketSatisfactionCommentEnabled : true;
    // Laisse vide : le bot pose alors sa question par defaut, comme pour les embeds.
    ticketSatisfactionCommentQuestion = config.ticketSatisfactionCommentQuestion || '';
    ticketSatisfactionCommentTimeout = config.ticketSatisfactionCommentTimeout !== undefined ? config.ticketSatisfactionCommentTimeout : 120;
    ticketSatisfactionLogChannelId = config.ticketSatisfactionLogChannelId || '';
    ticketSatisfactionLogAnonymous = config.ticketSatisfactionLogAnonymous === true;
    ticketLockUntilClaim = config.ticketLockUntilClaim === true;
    ticketApprovalEnabled = config.ticketApprovalEnabled === true;
    ticketApprovalChannelId = config.ticketApprovalChannelId || '';
    ticketApprovalsRequired = Number(config.ticketApprovalsRequired) || 1;
    ticketArchiveCategoryId = config.ticketArchiveCategoryId || '';
    ticketArchiveKeepOpenerView = config.ticketArchiveKeepOpenerView === true;
    ticketTranscriptEnd = config.ticketTranscriptEnd === 'CLOSE' ? 'CLOSE' : 'DELETION';
    ticketTranscriptSkipClosed = config.ticketTranscriptSkipClosed === true;
    // Envoyés par défaut côté serveur : `!== false` pour une config lue avant migration.
    ticketTranscriptDmOpener = config.ticketTranscriptDmOpener !== false;
    ticketTranscriptDmStaff = config.ticketTranscriptDmStaff !== false;
    // Actifs par defaut cote serveur : `!== false` pour qu'une config lue
    // avant migration ne les affiche pas eteints.
    ticketHistoryPanelEnabled = config.ticketHistoryPanelEnabled !== false;
    ticketPanelShowTypes = config.ticketPanelShowTypes !== false;
    ticketSelfReopenEnabled = config.ticketSelfReopenEnabled !== false;
    ticketSelfDeleteEnabled = config.ticketSelfDeleteEnabled === true;
    ticketQuotaOpenEnabled = config.ticketQuotaOpenEnabled === true;
    ticketQuotaOpenMax = config.ticketQuotaOpenMax ?? 1;
    ticketQuotaCooldownEnabled = config.ticketQuotaCooldownEnabled === true;
    ticketQuotaCooldownMinutes = config.ticketQuotaCooldownMinutes ?? 30;
    ticketQuotaPeriodEnabled = config.ticketQuotaPeriodEnabled === true;
    ticketQuotaPeriodMax = config.ticketQuotaPeriodMax ?? 5;
    ticketQuotaPeriodHours = config.ticketQuotaPeriodHours ?? 24;
    ticketQuotaStaffLoadMode = config.ticketQuotaStaffLoadMode || 'OFF';
    ticketQuotaStaffLoadMax = config.ticketQuotaStaffLoadMax ?? 5;
    ticketQuotaStaffLoadBypassRoleIds = config.ticketQuotaStaffLoadBypassRoleIds || [];
    ticketQuotaReopenEnabled = config.ticketQuotaReopenEnabled === true;
    ticketQuotaReopenMax = config.ticketQuotaReopenMax ?? 3;
    ticketSlaFirstResponseMinutes = config.ticketSlaFirstResponseMinutes ?? null;
    ticketSlaResolutionHours = config.ticketSlaResolutionHours ?? null;
    ticketSlaAlertsEnabled = config.ticketSlaAlertsEnabled === true;
    ticketSlaEscalatePriority = config.ticketSlaEscalatePriority !== false;
    // Actif par défaut côté serveur : `!== false`, comme l'historique.
    ticketRecordingNoticeEnabled = config.ticketRecordingNoticeEnabled !== false;
    ticketRecordingNoticeSeconds = config.ticketRecordingNoticeSeconds ?? 10;
    // Vide : le bot affiche son texte par défaut.
    ticketRecordingNoticeText = config.ticketRecordingNoticeText || '';
    ticketWebFormEnabled = config.ticketWebFormEnabled === true;
    ticketWebSlug = config.ticketWebSlug || '';
    ticketInboundEmailEnabled = config.ticketInboundEmailEnabled === true;
    ticketInboundEmailAddress = config.ticketInboundEmailAddress || '';
    ticketInboundEmailSecret = config.ticketInboundEmailSecret || '';
    ticketTypes = normalizeTicketTypes(config);
    ticketEmbedThumbnail = config.ticketEmbedThumbnail || '';
    ticketEmbedImage = config.ticketEmbedImage || '';
    ticketEmbedFooter = config.ticketEmbedFooter || '';
    ticketEmbedAuthorName = config.ticketEmbedAuthorName || '';
    ticketEmbedAuthorIcon = config.ticketEmbedAuthorIcon || '';
    ticketWelcomeTitle = config.ticketWelcomeTitle || '';
    ticketWelcomeDesc = config.ticketWelcomeDesc || '';
    ticketWelcomeColor = config.ticketWelcomeColor || '#5865F2';
    ticketWelcomeThumbnail = config.ticketWelcomeThumbnail || '';
    ticketWelcomeImage = config.ticketWelcomeImage || '';
    ticketWelcomeFooter = config.ticketWelcomeFooter || '';
    // Copie de `currentSettings` : une seconde liste de champs en oublie, et la page reste « modifiée ».
    savedSettingsConfig = $state.snapshot(currentSettings);
  }

  let loadError = $state('');

  /**
   * Configuration complète depuis sa route dédiée. La liste des tickets n'en
   * renvoie qu'une partie : lire les quotas, l'archivage ou l'historique depuis
   * elle affichait leurs valeurs par défaut, et un enregistrement les écrasait.
   */
  async function loadConfig() {
    loadError = '';
    try {
      const res = await dashboardFetch(`/tickets/config`);
      if (!res.ok) throw new Error(m.e1_tickets_err_load_system());
      applyConfig(await res.json());
    } catch (err) {
      loadError = errorMessage(err) || m.e1_tickets_err_load_system();
    }
  }

  // Save Settings Config
  async function saveSettings(): Promise<boolean> {
    const invalidQuestion = findInvalidQuestion();
    if (invalidQuestion) {
      toast.error(m.e1_tickets_err_empty_question({ index: invalidQuestion.index, type: invalidQuestion.typeLabel }));
      return false;
    }
    let success = false;
    await saveAction.run(async () => {
      const res = await dashboardFetch(`/tickets/config`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ticketCategoryId,
          ticketLogChannelId,
          ticketStaffRoleId,
          ticketStaffRoleIds,
          ticketSupervisorRoleIds,
          ticketPingRoleIds,
          ticketChannelId,
          ticketEmbedTitle,
          ticketEmbedDesc,
          ticketEmbedButtonText,
          ticketEmbedColor,
          ticketEmbedType,
          ticketMode,
          ticketDmRelayChannelId,
          ticketLockUntilClaim,
          ticketApprovalEnabled,
          ticketApprovalChannelId,
          ticketApprovalsRequired,
          ticketArchiveCategoryId,
          ticketArchiveKeepOpenerView,
          ticketTranscriptEnd,
          ticketTranscriptSkipClosed,
          ticketTranscriptDmOpener,
          ticketTranscriptDmStaff,
          ticketHistoryPanelEnabled,
          ticketPanelShowTypes,
          ticketSelfReopenEnabled,
          ticketSelfDeleteEnabled,
          ticketQuotaOpenEnabled,
          ticketQuotaOpenMax,
          ticketQuotaCooldownEnabled,
          ticketQuotaCooldownMinutes,
          ticketQuotaPeriodEnabled,
          ticketQuotaPeriodMax,
          ticketQuotaPeriodHours,
          ticketQuotaStaffLoadMode,
          ticketQuotaStaffLoadMax,
          ticketQuotaStaffLoadBypassRoleIds,
          ticketQuotaReopenEnabled,
          ticketQuotaReopenMax,
          ticketSlaFirstResponseMinutes: ticketSlaFirstResponseMinutes || null,
          ticketSlaResolutionHours: ticketSlaResolutionHours || null,
          ticketSlaAlertsEnabled,
          ticketSlaEscalatePriority,
          ticketRecordingNoticeEnabled,
          ticketRecordingNoticeSeconds,
          ticketRecordingNoticeText: ticketRecordingNoticeText.trim() || null,
          ticketWebFormEnabled,
          ticketWebSlug,
          ticketInboundEmailEnabled,
          ticketInboundEmailAddress: ticketInboundEmailAddress.trim() || null,
          ticketInboundEmailSecret: ticketInboundEmailSecret.trim() || null,
          ticketTypes: serializeTicketTypes(),
          ticketAllowOverclaim,
          ticketReplyProfiles: ticketReplyProfiles.filter((p) => p.name.trim()),
          ticketOverclaimPermission,
          ticketAutoClaimOnReply,
          ticketAutoAssignEnabled,
          ticketInactivityEnabled,
          ticketInactivityHours,
          ticketInactivityCloseEnabled,
          ticketInactivityCloseHours,
          ticketSupportHours,
          ticketOutOfHoursMode,
          ticketOutOfHoursMessage,
          ticketAiEnabled,
          ticketKbSuggestEnabled,
          ticketAiAutoReplyEnabled,
          ticketInactivityMessage,
          ticketStaffReminderEnabled,
          ticketStaffReminderMinutes,
          ticketStaffReminderTarget,
          ticketStaffReminderChannelId,
          ticketSatisfactionCommentEnabled,
          ticketSatisfactionCommentQuestion,
          ticketSatisfactionCommentTimeout,
          ticketSatisfactionLogChannelId,
          ticketSatisfactionLogAnonymous,
          ticketEmbedThumbnail,
          ticketEmbedImage,
          ticketEmbedFooter,
          ticketEmbedAuthorName,
          ticketEmbedAuthorIcon,
          ticketWelcomeTitle,
          ticketWelcomeDesc,
          ticketWelcomeColor,
          ticketWelcomeThumbnail,
          ticketWelcomeImage,
          ticketWelcomeFooter
        })
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || m.e1_tickets_err_save());
      await dashboardStore.refresh();
      await loadConfig();
      onsaved?.();
      success = true;
      return true;
    }, { successMessage: m.e1_tickets_config_saved() });
    return success;
  }

  async function runTicketSetup() {
    if (!(await confirmDialog.ask({
      title: m.e1_tickets_confirm_setup_title(),
      description: m.e1_tickets_confirm_setup_desc(),
      confirmLabel: m.e1_tickets_confirm_setup_btn()
    }))) return;

    // `run` range l'erreur dans son etat au lieu de la relancer, et cette page
    // n'affiche aucun InlineFeedback : sans ce relais, un refus de permission
    // ou un delai d'attente ne se verrait nulle part.
    const ok = await setupAction.run(async () => {
      const res = await dashboardFetch(`/tickets/config/setup`, {
        method: 'POST'
        });
      const payload = await res.json().catch(() => null);
      if (!res.ok) throw new Error(payload?.error || m.e1_tickets_err_setup());

      const created = (payload?.items ?? []).filter((item: { created?: boolean; name: string }) => item.created).map((item: { name: string }) => `#${item.name}`);
      toast.success(created.length > 0
        ? m.e1_tickets_setup_created({ names: created.join(', ') })
        : m.e1_tickets_setup_nothing());

      await dashboardStore.refresh();
      await loadConfig();
      onsaved?.();
      return true;
    });

    if (!ok) toast.error(setupAction.state.error || m.e1_tickets_err_setup());
  }

  // Send Panel to Discord
  async function sendEmbedPanel() {
    if (!(await confirmDialog.ask({ title: m.e1_tickets_confirm_panel_title(), description: m.e1_tickets_confirm_panel_desc(), confirmLabel: m.e1_tickets_confirm_panel_btn() }))) return;
    await publishPanel();
  }

  /** Panneau réservé à un type. */
  async function sendTypePanel(typeId: string) {
    await publishPanel(typeId);
  }

  /**
   * Le bot publie la configuration enregistrée : sans enregistrer d'abord, le
   * panneau part dans l'ancien salon, ou nulle part.
   */
  async function publishPanel(typeId?: string) {
    const dirty = JSON.stringify($state.snapshot(currentSettings)) !== JSON.stringify(savedSettingsConfig);
    if (dirty && !(await saveSettings())) {
      if (saveAction.state.error) toast.error(saveAction.state.error);
      return;
    }
    const ok = await sendEmbedAction.run(async () => {
      const res = await dashboardFetch(`/tickets/config/send-embed`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ typeId })
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || m.e1_tickets_err_send_panel());
      return true;
    }, { successMessage: m.e1_tickets_panel_sent() });
    // Aucun InlineFeedback sur cette page : sans ce relais, l'échec est muet.
    if (!ok) toast.error(sendEmbedAction.state.error || m.e1_tickets_err_send_panel());
  }

  // Serveur staff lié - pour l'option "ticket interne"
  let staffServerInfo = $state<{ staffGuildId: string | null; staffGuildName: string | null; categories: { id: string; name: string }[] }>({
    staffGuildId: null, staffGuildName: null, categories: [],
  });

  async function loadStaffServerInfo() {
    try {
      const data = await fetchStaffServerChannels();
      if (data?.staffGuildId) {
        staffServerInfo = {
          staffGuildId: data.staffGuildId,
          staffGuildName: data.staffGuildName ?? data.staffGuildId,
          categories: data.categories ?? [],
        };
      }
    } catch {
      // pas de lien staff
    }
  }

  // Au rechargement de la page, le serveur n'est sélectionné qu'après le montage.
  $effect(() => {
    void refreshToken;
    if (!authStore.selectedGuildId) return;
    untrack(() => {
      void loadConfig();
      void loadStaffServerInfo();
    });
  });

  // ─── Données de la mise en page ────────────────────────────────────────────
  const roleOptions = $derived(discordRoles.map((r) => ({ id: r.id, name: `@${r.name}` })));
  const channelOptions = $derived(discordChannels.map((c) => ({ id: c.id, name: channelDisplayName(c) })));
  const categoryOptions = $derived(discordCategories.map((c) => ({ id: c.id, name: c.name })));
  const canImport = $derived(!!dashboardStore.state.access?.canManageSettings);

  const essentials = $derived<Essential[]>([
    { key: 'category', label: m.tq_blocker_category(), ok: !!ticketCategoryId },
    { key: 'staffRole', label: m.tq_blocker_staff_role(), ok: !!ticketStaffRoleId },
    { key: 'panelChannel', label: m.tq_blocker_panel_channel(), ok: !!ticketChannelId },
  ]);

  const gatekeepingActive = $derived(ticketLockUntilClaim || ticketApprovalEnabled);
  const quotaBadge = $derived(
    activeQuotaCount > 1 ? m.tq_active_many({ count: activeQuotaCount }) : activeQuotaCount === 1 ? m.tq_active_one() : undefined
  );
  const activeBadge = $derived(m.e1_tickets_active_badge());

  const navSpaces = $derived<NavSpace[]>([
    {
      key: 'operation',
      label: m.tkc2_space_functioning(),
      items: [
        { id: 'channels', icon: 'users', label: m.e1_tickets_sec_channels_title() },
        { id: 'gatekeeping', icon: 'shield', label: m.e1_tickets_sec_gatekeeping_title(), badge: gatekeepingActive ? activeBadge : undefined },
        { id: 'quotas', icon: 'sliders', label: m.tq_title(), badge: quotaBadge },
        { id: 'sla', icon: 'clock', label: m.th_sla_section_title(), badge: ticketSlaFirstResponseMinutes || ticketSlaResolutionHours ? activeBadge : undefined },
        { id: 'inactivity', icon: 'bell', label: m.e1_tickets_sec_inactivity_title(), badge: ticketInactivityEnabled || ticketStaffReminderEnabled ? activeBadge : undefined },
        { id: 'hours', icon: 'clock', label: m.tkh_section_title(), badge: ticketSupportHours.length > 0 ? activeBadge : undefined },
        { id: 'ai', icon: 'sparkles', label: m.tkai_section_title(), badge: ticketAiEnabled || ticketAiAutoReplyEnabled ? activeBadge : undefined },
        { id: 'kb', icon: 'file-text', label: m.kbl_section_title(), badge: ticketKbSuggestEnabled ? activeBadge : undefined },
      ],
    },
    {
      key: 'messages',
      label: m.tkc2_space_messages(),
      items: [
        { id: 'embed', icon: 'message-square', label: m.e1_tickets_sec_embed_title() },
        { id: 'welcome', icon: 'sparkles', label: m.e1_tickets_sec_welcome_title() },
        { id: 'recording', icon: 'info', label: m.tn_section_title(), badge: ticketRecordingNoticeEnabled ? activeBadge : undefined },
        { id: 'satisfaction', icon: 'star', label: m.e1_tickets_sec_satisfaction_title(), badge: ticketSatisfactionCommentEnabled || ticketSatisfactionLogChannelId ? activeBadge : undefined },
      ],
    },
    {
      key: 'beyond',
      label: m.tkc2_space_beyond(),
      items: [
        { id: 'archive', icon: 'archive', label: m.e1_tickets_cfg_archive_title(), badge: ticketArchiveCategoryId || ticketHistoryPanelEnabled ? activeBadge : undefined },
        { id: 'storage', icon: 'archive', label: m.tks_section_title() },
        { id: 'github', icon: 'link', label: m.tkgh_section_title() },
        { id: 'external', icon: 'link', label: m.tkc2_external_title(), badge: ticketWebFormEnabled || ticketInboundEmailEnabled ? activeBadge : undefined },
      ],
    },
  ]);
  const navExtra = $derived<NavItem[]>([{ id: 'types', label: m.e1_tickets_sec_types_title(), badge: String(ticketTypes.length) }]);
  const activeLabel = $derived([...navSpaces.flatMap((space) => space.items), ...navExtra].find((item) => item.id === activeSection)?.label ?? '');

  const formCardClass = 'space-y-4 rounded-2xl border border-outline-variant bg-surface-container-lowest p-4';
  const labelClass = 'mb-1.5 block text-xs font-semibold text-on-surface-variant';

</script>

{#if loadError}
  <Callout variant="danger" class="mb-4">{loadError}</Callout>
{/if}

<div class="space-y-4">
  {#if readOnly}
    <Callout variant="info">{m.nset_admin_only_error()}</Callout>
  {/if}
  <SettingsStatusBar
    {essentials}
    setupLoading={setupAction.state.loading}
    sendLoading={sendEmbedAction.state.loading}
    sendDisabledReason={ticketChannelId ? '' : m.common_reason_pick_channel()}
    onsetup={runTicketSetup}
    onsend={sendEmbedPanel}
    onstep={() => selectSection('channels')}
  />

  <!-- Largeur fixe : la colonne de navigation fait 270 px, le contenu prend tout le reste, quelle que soit la section. -->
  <div class="grid gap-4 lg:grid-cols-[270px_minmax(0,1fr)] lg:items-start">
    <div class={mobileView === 'detail' ? 'hidden lg:block' : ''} bind:this={navEl}>
      <SettingsNav
        spaces={navSpaces}
        extra={navExtra}
        active={activeSection}
        onselect={selectSection}
        onimport={canImport ? () => (showImportModal = true) : undefined}
      />
    </div>

    <!-- Étroit : la section s'ouvre en feuille sur la liste, qu'on retire en glissant vers la droite. -->
    <div
      class="min-w-0 {mobileView === 'nav' ? 'hidden lg:block' : 'tkc-sheet'}"
      use:swipeBack={{ enabled: $isMobile && mobileView === 'detail', onback: () => (mobileView = 'nav'), under: () => navEl }}
    >
      <div class="tkc-sheet__bar lg:hidden">
        <button type="button" class="tkc-sheet__back" aria-label={m.tkc2_back_sections()} onclick={() => (mobileView = 'nav')}>
          <Papicon icon="arrow-left" size={18} />
        </button>
        <h2 class="truncate text-base font-semibold text-on-surface">{activeLabel}</h2>
      </div>

      {#key activeSection}
        <div class="tkc-section space-y-4">
          {#if activeSection === 'channels'}
            <div data-guide="tickets-channels" class="space-y-4">
              {@render head(m.e1_tickets_sec_channels_title(), m.e1_tickets_sec_channels_desc())}
              <div class="tkc-eq grid gap-4 md:grid-cols-2">
                <ListGroup title={m.tkc2_group_channels()}>
                  <ListRow stacked label={m.e1_tickets_field_category()}>
                    <SearchableSelect bind:value={ticketCategoryId} options={categoryOptions} placeholder={m.e1_tickets_select_ph()} className="w-full" />
                    {@render missing(ticketCategoryId, discordCategories)}
                  </ListRow>
                  <ListRow stacked label={m.e1_tickets_field_panel_channel()}>
                    <SearchableSelect bind:value={ticketChannelId} options={channelOptions} placeholder={m.e1_tickets_select_ph()} className="w-full" />
                    {@render missing(ticketChannelId, discordChannels)}
                  </ListRow>
                  <ListRow stacked label={m.e1_tickets_field_log_channel()}>
                    <SearchableSelect bind:value={ticketLogChannelId} options={channelOptions} placeholder={m.e1_tickets_select_ph()} className="w-full" />
                    {@render missing(ticketLogChannelId, discordChannels)}
                  </ListRow>
                  <ListRow stacked label={m.e1_tickets_field_dm_relay()}>
                    <SearchableSelect bind:value={ticketDmRelayChannelId} options={channelOptions} placeholder={m.e1_tickets_select_channel_ph()} className="w-full" />
                    {@render missing(ticketDmRelayChannelId, discordChannels)}
                  </ListRow>
                </ListGroup>

                <ListGroup title={m.tkc2_group_roles()}>
                  <ListRow stacked label={m.e1_tickets_field_staff_role()}>
                    <SearchableSelect bind:value={ticketStaffRoleId} options={roleOptions} placeholder={m.e1_tickets_select_ph()} className="w-full" />
                    {@render missing(ticketStaffRoleId, discordRoles)}
                  </ListRow>
                  <ListRow stacked label={m.tkr_extra_staff()} description={m.tkr_extra_staff_hint()}>
                    <MultiSelect bind:values={ticketStaffRoleIds} options={roleOptions} placeholder={m.tq_no_role()} />
                  </ListRow>
                  <ListRow stacked label={m.tkr_supervisors()} description={m.tkr_supervisors_hint()}>
                    <MultiSelect bind:values={ticketSupervisorRoleIds} options={roleOptions} placeholder={m.tq_no_role()} />
                  </ListRow>
                  <ListRow stacked label={m.tkr_ping()} description={m.tkr_ping_hint()}>
                    <MultiSelect bind:values={ticketPingRoleIds} options={roleOptions} placeholder={m.tq_no_role()} />
                  </ListRow>
                </ListGroup>
              </div>

              <div class="tkc-eq grid gap-4 md:grid-cols-2">
                <ListGroup title={m.tkc2_group_claim()}>
                  <ListRow label={m.e1_tickets_overclaim_label()} description={m.e1_tickets_overclaim_desc()}>
                    <ToggleSwitch checked={ticketAllowOverclaim} onToggle={(v) => (ticketAllowOverclaim = v)} ariaLabel={m.e1_tickets_overclaim_label()} />
                  </ListRow>
                  {#if ticketAllowOverclaim}
                    <ListRow label={m.e1_tickets_overclaim_who()}>
                      <FormSelect id="tkc-overclaim" ariaLabel={m.e1_tickets_overclaim_who()} bind:value={ticketOverclaimPermission} className="w-56">
                        <option value="ANY">{m.e1_tickets_overclaim_any()}</option>
                        <option value="SUPERIOR_OR_EQUAL">{m.e1_tickets_overclaim_superior()}</option>
                      </FormSelect>
                    </ListRow>
                  {/if}
                  <ListRow label={m.e1_tickets_autoclaim_label()} description={m.e1_tickets_autoclaim_desc()}>
                    <ToggleSwitch checked={ticketAutoClaimOnReply} onToggle={(v) => (ticketAutoClaimOnReply = v)} ariaLabel={m.e1_tickets_autoclaim_label()} />
                  </ListRow>
                  <ListRow label={m.tkaa_label()} description={m.tkaa_desc()}>
                    <ToggleSwitch checked={ticketAutoAssignEnabled} onToggle={(v) => (ticketAutoAssignEnabled = v)} ariaLabel={m.tkaa_label()} />
                  </ListRow>
                </ListGroup>

                <ListGroup title={m.tickets_reply_profiles()} footer={m.tickets_reply_profiles_hint()}>
                  {#each ticketReplyProfiles as profile, i (profile.id)}
                    <div class="flex items-center gap-2 p-3">
                      {#if profile.avatarUrl}
                        <img src={profile.avatarUrl} alt="" class="h-8 w-8 shrink-0 rounded-full object-cover" />
                      {:else}
                        <div class="h-8 w-8 shrink-0 rounded-full bg-surface-container-high"></div>
                      {/if}
                      <FormInput type="text" bind:value={profile.name} ariaLabel={m.tk_profile_name_label()} placeholder={m.tickets_reply_profile_name_ph()} className="min-w-0 flex-1" />
                      <FormInput type="url" bind:value={profile.avatarUrl} ariaLabel={m.tk_profile_avatar_label()} placeholder="https://..." className="min-w-0 flex-1" />
                      <Button variant="ghost" size="sm" icon="delete" aria-label={m.tickets_reply_profile_remove()} onclick={() => (ticketReplyProfiles = ticketReplyProfiles.filter((_, j) => j !== i))} />
                    </div>
                  {/each}
                  {#if ticketReplyProfiles.length < 10}
                    <div class="p-3">
                      <Button size="sm" icon="add" onclick={() => (ticketReplyProfiles = [...ticketReplyProfiles, { id: crypto.randomUUID().slice(0, 12), name: '', avatarUrl: null }])}>
                        {m.tickets_reply_profile_add()}
                      </Button>
                    </div>
                  {/if}
                </ListGroup>
              </div>
            </div>
          {:else if activeSection === 'gatekeeping'}
            {@render head(m.e1_tickets_sec_gatekeeping_title(), m.e1_tickets_sec_gatekeeping_desc(), gatekeepingActive ? m.e1_tickets_active_badge() : '')}
            <ListGroup footer={m.e1_tickets_gatekeeping_override_hint()}>
              <ListRow label={m.e1_tickets_lock_until_claim()} description={m.e1_tickets_lock_until_claim_desc()}>
                <ToggleSwitch checked={ticketLockUntilClaim} onToggle={(v) => (ticketLockUntilClaim = v)} ariaLabel={m.e1_tickets_lock_until_claim()} />
              </ListRow>
              <ListRow label={m.e1_tickets_approval_enable()} description={m.e1_tickets_approval_enable_desc()}>
                <ToggleSwitch checked={ticketApprovalEnabled} onToggle={(v) => (ticketApprovalEnabled = v)} ariaLabel={m.e1_tickets_approval_enable()} />
              </ListRow>
              {#if ticketApprovalEnabled}
                <ListRow stacked label={m.e1_tickets_approval_channel()} description={m.e1_tickets_approval_channel_hint()}>
                  <SearchableSelect bind:value={ticketApprovalChannelId} options={channelOptions} placeholder={m.e1_tickets_approval_channel_ph()} className="w-full" />
                  {@render missing(ticketApprovalChannelId, discordChannels)}
                </ListRow>
                <ListRow label={m.tkap_required_label()} description={m.tkap_required_desc()}>
                  <FormSelect id="tkc-approvals-required" ariaLabel={m.tkap_required_label()} value={String(ticketApprovalsRequired)} onchange={(e) => (ticketApprovalsRequired = Number((e.currentTarget as HTMLSelectElement).value))} className="w-40">
                    <option value="1">{m.tkap_option_one()}</option>
                    <option value="2">{m.tkap_option_n({ count: 2 })}</option>
                    <option value="3">{m.tkap_option_n({ count: 3 })}</option>
                  </FormSelect>
                </ListRow>
              {/if}
            </ListGroup>
          {:else if activeSection === 'quotas'}
            <div data-guide="tickets-quotas" class="space-y-4">
              {@render head(m.tq_title(), m.tq_desc(), activeQuotaCount > 0 ? (activeQuotaCount > 1 ? m.tq_active_many({ count: activeQuotaCount }) : m.tq_active_one()) : '')}
              <ListGroup title={m.tkc2_group_member_limits()} footer={m.tq_intro()}>
                <ListRow label={m.tq_open_title()} description={m.tq_open_desc()}>
                  <ToggleSwitch checked={ticketQuotaOpenEnabled} onToggle={(v) => (ticketQuotaOpenEnabled = v)} ariaLabel={m.tq_open_title()} />
                </ListRow>
                {#if ticketQuotaOpenEnabled}
                  {@render numberRow(m.tq_open_max(), 'tkc-q-open', ticketQuotaOpenMax, (v) => (ticketQuotaOpenMax = v), 1, 50)}
                {/if}
                <ListRow label={m.tq_cooldown_title()} description={m.tq_cooldown_desc()}>
                  <ToggleSwitch checked={ticketQuotaCooldownEnabled} onToggle={(v) => (ticketQuotaCooldownEnabled = v)} ariaLabel={m.tq_cooldown_title()} />
                </ListRow>
                {#if ticketQuotaCooldownEnabled}
                  {@render numberRow(m.tq_cooldown_minutes(), 'tkc-q-cooldown', ticketQuotaCooldownMinutes, (v) => (ticketQuotaCooldownMinutes = v), 1, 10080, m.tkc2_unit_min())}
                {/if}
                <ListRow label={m.tq_period_title()} description={m.tq_period_desc()}>
                  <ToggleSwitch checked={ticketQuotaPeriodEnabled} onToggle={(v) => (ticketQuotaPeriodEnabled = v)} ariaLabel={m.tq_period_title()} />
                </ListRow>
                {#if ticketQuotaPeriodEnabled}
                  {@render numberRow(m.tq_period_max(), 'tkc-q-period-max', ticketQuotaPeriodMax, (v) => (ticketQuotaPeriodMax = v), 1, 500)}
                  {@render numberRow(m.tq_period_hours(), 'tkc-q-period-hours', ticketQuotaPeriodHours, (v) => (ticketQuotaPeriodHours = v), 1, 720, m.tkc2_unit_h())}
                {/if}
                <ListRow label={m.tq_reopen_title()} description={m.tq_reopen_desc()}>
                  <ToggleSwitch checked={ticketQuotaReopenEnabled} onToggle={(v) => (ticketQuotaReopenEnabled = v)} ariaLabel={m.tq_reopen_title()} />
                </ListRow>
                {#if ticketQuotaReopenEnabled}
                  {@render numberRow(m.tq_reopen_max(), 'tkc-q-reopen', ticketQuotaReopenMax, (v) => (ticketQuotaReopenMax = v), 1, 50)}
                {/if}
              </ListGroup>

              <ListGroup title={m.tq_load_title()} footer={m.tq_load_desc()}>
                <ListRow label={m.tkc2_load_mode()}>
                  <Segmented label={m.tq_load_title()} options={STAFF_LOAD_MODES.map((mode) => ({ value: mode.value, label: mode.label }))} value={ticketQuotaStaffLoadMode as 'OFF' | 'WARN' | 'BLOCK'} onchange={(v) => (ticketQuotaStaffLoadMode = v)} />
                </ListRow>
                {#if ticketQuotaStaffLoadMode !== 'OFF'}
                  {@render numberRow(m.tq_load_max(), 'tkc-q-load', ticketQuotaStaffLoadMax, (v) => (ticketQuotaStaffLoadMax = v), 1, 200)}
                  <ListRow stacked label={m.tq_load_bypass()} description={m.tq_load_bypass_hint()}>
                    <MultiSelect bind:values={ticketQuotaStaffLoadBypassRoleIds} options={roleOptions} placeholder={m.tq_no_role()} />
                  </ListRow>
                {/if}
              </ListGroup>
            </div>
          {:else if activeSection === 'sla'}
            {@render head(m.th_sla_section_title(), m.th_sla_section_desc(), ticketSlaFirstResponseMinutes || ticketSlaResolutionHours ? m.e1_tickets_active_badge() : '')}
            <ListGroup>
              <ListRow label={m.th_sla_first_label()} description={m.th_sla_first_hint()}>
                <div class="flex items-center gap-2">
                  <input id="tkc-sla-first" aria-label={m.th_sla_first_label()} type="number" min="1" max="10080" placeholder={m.th_sla_none_placeholder()} bind:value={ticketSlaFirstResponseMinutes} class="input w-28" />
                  <span class="text-xs text-on-surface-variant">{m.tkc2_unit_min()}</span>
                </div>
              </ListRow>
              <ListRow label={m.th_sla_resolution_label()} description={m.th_sla_resolution_hint()}>
                <div class="flex items-center gap-2">
                  <input id="tkc-sla-resolution" aria-label={m.th_sla_resolution_label()} type="number" min="1" max="720" placeholder={m.th_sla_none_placeholder()} bind:value={ticketSlaResolutionHours} class="input w-28" />
                  <span class="text-xs text-on-surface-variant">{m.tkc2_unit_h()}</span>
                </div>
              </ListRow>
            </ListGroup>
            {#if ticketSlaFirstResponseMinutes || ticketSlaResolutionHours}
              <ListGroup title={m.tksla_group()}>
                <ListRow label={m.tksla_enable()} description={m.tksla_enable_desc()}>
                  <ToggleSwitch checked={ticketSlaAlertsEnabled} onToggle={(v) => (ticketSlaAlertsEnabled = v)} ariaLabel={m.tksla_enable()} />
                </ListRow>
                {#if ticketSlaAlertsEnabled}
                  <ListRow label={m.tksla_escalate()} description={m.tksla_escalate_desc()}>
                    <ToggleSwitch checked={ticketSlaEscalatePriority} onToggle={(v) => (ticketSlaEscalatePriority = v)} ariaLabel={m.tksla_escalate()} />
                  </ListRow>
                {/if}
              </ListGroup>
            {/if}
          {:else if activeSection === 'inactivity'}
            {@render head(m.e1_tickets_sec_inactivity_title(), m.e1_tickets_sec_inactivity_desc(), ticketInactivityEnabled || ticketStaffReminderEnabled ? m.e1_tickets_active_badge() : '')}
            <ListGroup title={m.tkc2_group_member_reminder()}>
              <ListRow label={m.e1_tickets_enable_reminders()} description={m.e1_tickets_reminders_desc()}>
                <ToggleSwitch checked={ticketInactivityEnabled} onToggle={(v) => (ticketInactivityEnabled = v)} ariaLabel={m.e1_tickets_enable_reminders()} />
              </ListRow>
              {#if ticketInactivityEnabled}
                {@render numberRow(m.e1_tickets_delay_hours(), 'tkc-inactivity-hours', ticketInactivityHours, (v) => (ticketInactivityHours = v), 1, 168, m.tkc2_unit_h())}
                <ListRow stacked label={m.e1_tickets_inactivity_message_label({ user: '{user}' })}>
                  <FormTextarea id="tkc-inactivity-message" ariaLabel={m.e1_tickets_inactivity_message_label({ user: '{user}' })} bind:value={ticketInactivityMessage} placeholder={m.e1_tickets_inactivity_ph({ user: '{user}' })} className="w-full h-20" />
                </ListRow>
                <ListRow label={m.tkr_close_enable()} description={m.tkr_close_desc()}>
                  <ToggleSwitch checked={ticketInactivityCloseEnabled} onToggle={(v) => (ticketInactivityCloseEnabled = v)} ariaLabel={m.tkr_close_enable()} />
                </ListRow>
                {#if ticketInactivityCloseEnabled}
                  {@render numberRow(m.tkr_close_delay(), 'tkc-inactivity-close-hours', ticketInactivityCloseHours, (v) => (ticketInactivityCloseHours = v), 1, 168, m.tkc2_unit_h())}
                {/if}
              {/if}
            </ListGroup>
            <ListGroup title={m.tkc2_group_staff_reminder()}>
              <ListRow label={m.e1_tickets_staff_reminder_enable()} description={m.e1_tickets_staff_reminder_desc()}>
                <ToggleSwitch checked={ticketStaffReminderEnabled} onToggle={(v) => (ticketStaffReminderEnabled = v)} ariaLabel={m.e1_tickets_staff_reminder_enable()} />
              </ListRow>
              {#if ticketStaffReminderEnabled}
                {@render numberRow(m.e1_tickets_staff_reminder_minutes(), 'tkc-reminder-minutes', ticketStaffReminderMinutes, (v) => (ticketStaffReminderMinutes = v), 1, 10080, m.tkc2_unit_min())}
                <ListRow label={m.e1_tickets_staff_reminder_target()}>
                  <FormSelect id="tkc-reminder-target" ariaLabel={m.e1_tickets_staff_reminder_target()} bind:value={ticketStaffReminderTarget} className="w-64">
                    <option value="TICKET">{m.e1_tickets_staff_reminder_target_ticket()}</option>
                    <option value="DASHBOARD">{m.e1_tickets_staff_reminder_target_dashboard()}</option>
                    <option value="CHANNEL">{m.e1_tickets_staff_reminder_target_channel()}</option>
                  </FormSelect>
                </ListRow>
                {#if ticketStaffReminderTarget === 'CHANNEL'}
                  <ListRow stacked label={m.e1_tickets_staff_reminder_channel()}>
                    <FormInput id="tkc-reminder-channel" ariaLabel={m.e1_tickets_staff_reminder_channel()} type="text" bind:value={ticketStaffReminderChannelId} placeholder={m.e1_tickets_staff_reminder_channel_id_ph()} className="w-full" />
                  </ListRow>
                {/if}
              {/if}
            </ListGroup>
          {:else if activeSection === 'hours'}
            {@render head(m.tkh_section_title(), m.tkh_section_desc(), ticketSupportHours.length > 0 ? m.e1_tickets_active_badge() : '')}
            <div class="mb-4 flex flex-wrap items-center gap-2">
              <button type="button" class="btn btn-secondary btn-sm" disabled={autoHoursLoading} onclick={fillHoursFromStaff}>{m.tkh_auto()}</button>
              <span class="text-xs text-on-surface-variant">{m.tkh_auto_desc()}</span>
            </div>
            <ListGroup title={m.tkh_group_days()}>
              {#each weekDays as day (day)}
                {@const slots = slotsOf(day)}
                <ListRow label={dayLabel(day)}>
                  <div class="flex flex-wrap items-center gap-2">
                    <div class="flex flex-col items-end gap-1.5">
                      {#each slots as slot, i (i)}
                        <div class="flex items-center gap-2">
                          <input type="time" class="input w-28" aria-label={m.tkh_from({ day: dayLabel(day) })} value={slot.from} onchange={(e) => setSlot(slot, 'from', e.currentTarget.value)} />
                          <input type="time" class="input w-28" aria-label={m.tkh_to({ day: dayLabel(day) })} value={slot.to} onchange={(e) => setSlot(slot, 'to', e.currentTarget.value)} />
                          {#if slots.length > 1}
                            <button type="button" class="btn btn-secondary btn-sm" aria-label={m.tkh_remove_slot({ day: dayLabel(day) })} onclick={() => removeSlot(slot)}>×</button>
                          {/if}
                        </div>
                      {/each}
                      {#if slots.length > 0 && slots.length < 12}
                        <button type="button" class="btn btn-secondary btn-sm" aria-label={m.tkh_add_slot_day({ day: dayLabel(day) })} onclick={() => addSlot(day)}>{m.tkh_add_slot()}</button>
                      {/if}
                    </div>
                    <ToggleSwitch checked={slots.length > 0} onToggle={(v) => toggleDay(day, v)} ariaLabel={m.tkh_open_day({ day: dayLabel(day) })} />
                  </div>
                </ListRow>
              {/each}
            </ListGroup>
            {#if ticketSupportHours.length > 0}
              <ListGroup title={m.tkh_group_outside()}>
                <ListRow label={m.tkh_mode_label()} description={m.tkh_mode_desc()}>
                  <FormSelect id="tkc-hours-mode" ariaLabel={m.tkh_mode_label()} bind:value={ticketOutOfHoursMode} className="w-64">
                    <option value="NOTICE">{m.tkh_mode_notice()}</option>
                    <option value="BLOCK">{m.tkh_mode_block()}</option>
                  </FormSelect>
                </ListRow>
                <ListRow stacked label={m.tkh_message_label()} description={m.tkh_message_desc({ next: '{next}', relative: '{relative}' })}>
                  <FormTextarea id="tkc-hours-message" ariaLabel={m.tkh_message_label()} bind:value={ticketOutOfHoursMessage} placeholder={m.tkh_message_ph({ next: '{next}', relative: '{relative}' })} className="w-full h-24" />
                </ListRow>
              </ListGroup>
            {/if}
          {:else if activeSection === 'ai'}
            {@render head(m.tkai_section_title(), m.tkai_section_desc(), ticketAiEnabled || ticketAiAutoReplyEnabled ? m.e1_tickets_active_badge() : '')}
            <ListGroup>
              <ListRow label={m.tkai_enable()} description={m.tkai_enable_desc()}>
                <ToggleSwitch checked={ticketAiEnabled} onToggle={(v) => (ticketAiEnabled = v)} ariaLabel={m.tkai_enable()} />
              </ListRow>
            </ListGroup>
            <ListGroup>
              <ListRow label={m.tkai_keys_label()} description={m.tkai_keys_desc()}>
                <a class="btn btn-tonal" href="/ai-features">{m.aif_open()}</a>
              </ListRow>
            </ListGroup>
            <ListGroup title={m.tkai_auto_group()}>
              <ListRow label={m.tkai_auto_enable()} description={aiHasKey ? m.tkai_auto_enable_desc() : m.tkai_auto_needs_key()}>
                <ToggleSwitch checked={ticketAiAutoReplyEnabled && aiHasKey} disabled={!aiHasKey} onToggle={(v) => (ticketAiAutoReplyEnabled = v)} ariaLabel={m.tkai_auto_enable()} />
              </ListRow>
            </ListGroup>
          {:else if activeSection === 'kb'}
            {@render head(m.kbl_section_title(), m.kbl_section_desc(), ticketKbSuggestEnabled ? m.e1_tickets_active_badge() : '')}
            <ListGroup>
              <ListRow label={m.kbl_suggest_enable()} description={m.kbl_suggest_desc()}>
                <ToggleSwitch checked={ticketKbSuggestEnabled} onToggle={(v) => (ticketKbSuggestEnabled = v)} ariaLabel={m.kbl_suggest_enable()} />
              </ListRow>
            </ListGroup>
          {:else if activeSection === 'embed'}
            {@render head(m.e1_tickets_sec_embed_title(), m.e1_tickets_sec_embed_desc())}
            <div class="mb-4 flex flex-wrap items-center gap-2">
              <span class="text-xs text-on-surface-variant">{m.tkh_tpl_label()}</span>
              {#each panelTemplates as template (template.id)}
                <button type="button" class="btn btn-secondary btn-sm" onclick={() => applyPanelTemplate(template.id)}>{template.label()}</button>
              {/each}
            </div>
            <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
              <div class={formCardClass}>
                <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_title()}</span>
                    <FormInput type="text" bind:value={ticketEmbedTitle} placeholder={m.e1_tickets_embed_title_ph()} className="w-full" />
                  </label>
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_button_text()}</span>
                    <FormInput type="text" bind:value={ticketEmbedButtonText} placeholder={m.e1_tickets_embed_button_ph()} className="w-full" />
                  </label>
                </div>
                <label class="block">
                  <span class={labelClass}>{m.e1_tickets_field_description()}</span>
                  <FormTextarea bind:value={ticketEmbedDesc} placeholder={m.e1_tickets_embed_desc_ph()} className="w-full h-20" />
                  <span class="mt-1 block text-2xs text-on-surface-variant">{m.e1_tickets_default_hint()}</span>
                </label>
                <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_thumbnail()}</span>
                    <FormInput type="text" bind:value={ticketEmbedThumbnail} placeholder="https://..." className="w-full" />
                  </label>
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_image()}</span>
                    <FormInput type="text" bind:value={ticketEmbedImage} placeholder="https://..." className="w-full" />
                  </label>
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_author_name()}</span>
                    <FormInput type="text" bind:value={ticketEmbedAuthorName} placeholder={m.e1_tickets_embed_author_ph()} className="w-full" />
                  </label>
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_author_icon()}</span>
                    <FormInput type="text" bind:value={ticketEmbedAuthorIcon} placeholder="https://..." className="w-full" />
                  </label>
                  <div>
                    <span class={labelClass}>{m.e1_tickets_field_color()}</span>
                    <FormColorPicker bind:value={ticketEmbedColor} />
                  </div>
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_footer()}</span>
                    <FormInput type="text" bind:value={ticketEmbedFooter} placeholder={m.e1_tickets_embed_footer_ph()} className="w-full" />
                  </label>
                </div>
                <div>
                  <span class={labelClass}>{m.e1_tickets_interaction_type()}</span>
                  <Segmented
                    label={m.e1_tickets_interaction_type()}
                    options={[
                      { value: 'BUTTONS', label: m.e1_tickets_interaction_buttons(), title: m.e1_tickets_interaction_buttons_desc() },
                      { value: 'DROPDOWN', label: m.e1_tickets_interaction_dropdown(), title: m.e1_tickets_interaction_dropdown_desc() },
                    ]}
                    value={ticketEmbedType}
                    onchange={(v) => (ticketEmbedType = v)}
                  />
                  <span class="mt-1.5 block text-2xs text-on-surface-variant">
                    {ticketEmbedType === 'BUTTONS' ? m.e1_tickets_interaction_buttons_desc() : m.e1_tickets_interaction_dropdown_desc()}
                  </span>
                </div>
                <div class="flex items-center justify-between gap-4">
                  <div>
                    <span class={labelClass}>{m.tkp_show_types()}</span>
                    <span class="block text-2xs text-on-surface-variant">{m.tkp_show_types_desc()}</span>
                  </div>
                  <ToggleSwitch checked={ticketPanelShowTypes} onToggle={(v) => (ticketPanelShowTypes = v)} ariaLabel={m.tkp_show_types()} />
                </div>
              </div>
              <div class="xl:sticky xl:top-20 xl:self-start">
                <span class={labelClass}>{m.tk_preview()}</span>
                <DiscordEmbedPreview
                  title={ticketEmbedTitle || m.e1_tickets_default_embed_title()}
                  body={(ticketEmbedDesc || m.e1_tickets_default_embed_desc()) +
                    (ticketPanelShowTypes ? '\n\n' + ticketTypes.map((t) => `${t.emoji || '📩'} **${t.label}** - ${t.description ?? ''}`).join('\n') : '')}
                  color={ticketEmbedColor || '#5865F2'}
                  footer={ticketEmbedFooter || undefined}
                  image={ticketEmbedImage}
                  thumbnail={ticketEmbedThumbnail}
                  author={ticketEmbedAuthorName}
                  authorIcon={ticketEmbedAuthorIcon}
                />
              </div>
            </div>
          {:else if activeSection === 'welcome'}
            {@render head(m.e1_tickets_sec_welcome_title(), m.e1_tickets_sec_welcome_desc())}
            <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
              <div class={formCardClass}>
                <label class="block">
                  <span class={labelClass}>{m.e1_tickets_welcome_title_label({ type_label: '{type_label}' })}</span>
                  <FormInput type="text" bind:value={ticketWelcomeTitle} placeholder={m.e1_tickets_welcome_title_ph({ type_label: '{type_label}' })} className="w-full" />
                </label>
                <label class="block">
                  <span class={labelClass}>{m.e1_tickets_welcome_desc_label({ user: '{user}', staff_mention: '{staff_mention}', reason: '{reason}', description: '{description}' })}</span>
                  <FormTextarea bind:value={ticketWelcomeDesc} placeholder={m.e1_tickets_welcome_desc_ph({ user: '{user}', staff_mention: '{staff_mention}' })} className="w-full h-32" />
                  <span class="mt-1 block text-2xs text-on-surface-variant">{m.e1_tickets_default_hint()}</span>
                </label>
                <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_thumbnail()}</span>
                    <FormInput type="text" bind:value={ticketWelcomeThumbnail} placeholder="https://..." className="w-full" />
                  </label>
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_image()}</span>
                    <FormInput type="text" bind:value={ticketWelcomeImage} placeholder="https://..." className="w-full" />
                  </label>
                  <div>
                    <span class={labelClass}>{m.e1_tickets_field_embed_color()}</span>
                    <FormColorPicker bind:value={ticketWelcomeColor} />
                  </div>
                  <label class="block">
                    <span class={labelClass}>{m.e1_tickets_field_footer()}</span>
                    <FormInput type="text" bind:value={ticketWelcomeFooter} placeholder={m.e1_tickets_welcome_footer_ph({ ticket_id: '{ticket_id}' })} className="w-full" />
                  </label>
                </div>
              </div>
              <div class="xl:sticky xl:top-20 xl:self-start">
                <span class={labelClass}>{m.tk_preview()}</span>
                {@render welcomePreview(null)}
              </div>
            </div>
          {:else if activeSection === 'recording'}
            {@render head(m.tn_section_title(), m.tn_section_desc(), ticketRecordingNoticeEnabled ? m.e1_tickets_active_badge() : '')}
            <div class="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
              <ListGroup>
                <ListRow label={m.tn_enable()} description={m.tn_enable_desc()}>
                  <ToggleSwitch checked={ticketRecordingNoticeEnabled} onToggle={(v) => (ticketRecordingNoticeEnabled = v)} ariaLabel={m.tn_enable()} />
                </ListRow>
                {#if ticketRecordingNoticeEnabled}
                  <ListRow label={m.tn_seconds()} description={m.tn_seconds_hint()}>
                    <div class="flex items-center gap-2">
                      <input id="tkc-notice-seconds" aria-label={m.tn_seconds()} type="number" min="5" max="30" bind:value={ticketRecordingNoticeSeconds} class="input w-24" />
                      <span class="text-xs text-on-surface-variant">{m.tkc2_unit_s()}</span>
                    </div>
                  </ListRow>
                  <ListRow stacked label={m.tn_text()} description={m.tn_text_hint()}>
                    <FormTextarea id="tkc-notice-text" ariaLabel={m.tn_text()} bind:value={ticketRecordingNoticeText} placeholder={m.tn_text_ph()} className="w-full h-28" />
                  </ListRow>
                {/if}
              </ListGroup>
              {#if ticketRecordingNoticeEnabled}
                <!-- Aperçu : ce que voit le membre, lui seul, avant la création. -->
                <div class="xl:sticky xl:top-20 xl:self-start" role="group" aria-label={m.tn_preview()}>
                  <span class={labelClass}>{m.tk_preview()}</span>
                  <TicketRecordingNoticePreview
                    text={ticketRecordingNoticeText.trim() || m.tn_default_text()}
                    seconds={Math.min(30, Math.max(5, Number(ticketRecordingNoticeSeconds) || 10))}
                  />
                </div>
              {/if}
            </div>
          {:else if activeSection === 'satisfaction'}
            {@render head(m.e1_tickets_sec_satisfaction_title(), m.e1_tickets_sec_satisfaction_desc(), ticketSatisfactionCommentEnabled || ticketSatisfactionLogChannelId ? m.e1_tickets_active_badge() : '')}
            <ListGroup title={m.tkc2_group_survey_comment()} footer={ticketSatisfactionCommentEnabled ? m.e1_tickets_sat_comment_hint() : ''}>
              <ListRow label={m.e1_tickets_sat_comment_enable()} description={m.e1_tickets_sat_comment_enable_desc()}>
                <ToggleSwitch checked={ticketSatisfactionCommentEnabled} onToggle={(v) => (ticketSatisfactionCommentEnabled = v)} ariaLabel={m.e1_tickets_sat_comment_enable()} />
              </ListRow>
              {#if ticketSatisfactionCommentEnabled}
                <ListRow stacked label={m.e1_tickets_sat_comment_question_label()}>
                  <FormInput id="tkc-sat-question" ariaLabel={m.e1_tickets_sat_comment_question_label()} type="text" bind:value={ticketSatisfactionCommentQuestion} placeholder={m.e1_tickets_sat_comment_question_ph()} className="w-full" />
                </ListRow>
                <ListRow label={m.e1_tickets_sat_comment_timeout_label()}>
                  <div class="flex items-center gap-2">
                    <input id="tkc-sat-timeout" aria-label={m.e1_tickets_sat_comment_timeout_label()} type="number" bind:value={ticketSatisfactionCommentTimeout} min={30} max={900} step={10} class="input w-24" />
                    <span class="text-xs text-on-surface-variant">{m.tkc2_unit_s()}</span>
                  </div>
                </ListRow>
              {/if}
            </ListGroup>
            <ListGroup title={m.tkc2_group_survey_log()}>
              <ListRow stacked label={m.e1_tickets_sat_log_label()} description={m.e1_tickets_sat_log_desc()}>
                <SearchableSelect bind:value={ticketSatisfactionLogChannelId} options={channelOptions} placeholder={m.e1_tickets_select_ph()} className="w-full" />
                {@render missing(ticketSatisfactionLogChannelId, discordChannels)}
              </ListRow>
              {#if ticketSatisfactionLogChannelId}
                <ListRow label={m.e1_tickets_sat_log_anonymous()} description={m.e1_tickets_sat_log_anonymous_desc()}>
                  <ToggleSwitch checked={ticketSatisfactionLogAnonymous} onToggle={(v) => (ticketSatisfactionLogAnonymous = v)} ariaLabel={m.e1_tickets_sat_log_anonymous()} />
                </ListRow>
              {/if}
            </ListGroup>
          {:else if activeSection === 'github'}
            {@render head(m.tkgh_section_title(), m.tkgh_section_desc())}
            <TicketGithubPanel />
          {:else if activeSection === 'storage'}
            {@render head(m.tks_section_title(), m.tks_section_desc())}
            <ListGroup title={m.tkt_group_range()}>
              <ListRow stacked label={m.tkt_end_label()} description={m.tkt_end_desc()}>
                <Segmented
                  label={m.tkt_end_label()}
                  options={[
                    { value: 'DELETION', label: m.tkt_end_deletion() },
                    { value: 'CLOSE', label: m.tkt_end_close() },
                  ]}
                  value={ticketTranscriptEnd}
                  onchange={(v) => (ticketTranscriptEnd = v)}
                />
              </ListRow>
              <ListRow label={m.tkt_skip_closed()} description={m.tkt_skip_closed_desc()}>
                <ToggleSwitch checked={ticketTranscriptSkipClosed} onToggle={(v) => (ticketTranscriptSkipClosed = v)} ariaLabel={m.tkt_skip_closed()} />
              </ListRow>
            </ListGroup>
            <ListGroup title={m.tkt_group_dm()} footer={m.tkt_dm_footer()}>
              <ListRow label={m.tkt_dm_opener()} description={m.tkt_dm_opener_desc()}>
                <ToggleSwitch checked={ticketTranscriptDmOpener} onToggle={(v) => (ticketTranscriptDmOpener = v)} ariaLabel={m.tkt_dm_opener()} />
              </ListRow>
              <ListRow label={m.tkt_dm_staff()} description={m.tkt_dm_staff_desc()}>
                <ToggleSwitch checked={ticketTranscriptDmStaff} onToggle={(v) => (ticketTranscriptDmStaff = v)} ariaLabel={m.tkt_dm_staff()} />
              </ListRow>
            </ListGroup>
            <TranscriptStoragePanel />
          {:else if activeSection === 'archive'}
            {@render head(m.e1_tickets_cfg_archive_title(), m.e1_tickets_cfg_archive_desc(), ticketArchiveCategoryId || ticketHistoryPanelEnabled ? m.e1_tickets_active_badge() : '')}
            <ListGroup title={m.tkc2_group_archive()}>
              <ListRow stacked label={m.e1_tickets_cfg_archive_category()} description={m.e1_tickets_cfg_archive_category_hint()}>
                <SearchableSelect bind:value={ticketArchiveCategoryId} options={categoryOptions} placeholder={m.e1_tickets_select_ph()} className="w-full" />
                {@render missing(ticketArchiveCategoryId, discordCategories)}
              </ListRow>
              <ListRow label={m.e1_tickets_cfg_archive_keep_view()} description={m.e1_tickets_cfg_archive_keep_view_desc()}>
                <ToggleSwitch checked={ticketArchiveKeepOpenerView} onToggle={(v) => (ticketArchiveKeepOpenerView = v)} ariaLabel={m.e1_tickets_cfg_archive_keep_view()} />
              </ListRow>
            </ListGroup>
            <ListGroup title={m.e1_tickets_cfg_history_title()} footer={m.e1_tickets_cfg_history_desc()}>
              <ListRow label={m.e1_tickets_cfg_history_panel()} description={m.e1_tickets_cfg_history_panel_desc()}>
                <ToggleSwitch checked={ticketHistoryPanelEnabled} onToggle={(v) => (ticketHistoryPanelEnabled = v)} ariaLabel={m.e1_tickets_cfg_history_panel()} />
              </ListRow>
              {#if ticketHistoryPanelEnabled}
                <ListRow label={m.e1_tickets_cfg_self_reopen()} description={m.e1_tickets_cfg_self_reopen_desc()}>
                  <ToggleSwitch checked={ticketSelfReopenEnabled} onToggle={(v) => (ticketSelfReopenEnabled = v)} ariaLabel={m.e1_tickets_cfg_self_reopen()} />
                </ListRow>
                <ListRow label={m.e1_tickets_cfg_self_delete()} description={m.e1_tickets_cfg_self_delete_desc()}>
                  <ToggleSwitch checked={ticketSelfDeleteEnabled} onToggle={(v) => (ticketSelfDeleteEnabled = v)} ariaLabel={m.e1_tickets_cfg_self_delete()} />
                </ListRow>
              {/if}
            </ListGroup>
          {:else if activeSection === 'external'}
            {@render head(m.tkc2_external_title(), m.tkc2_external_desc(), ticketWebFormEnabled || ticketInboundEmailEnabled ? m.e1_tickets_active_badge() : '')}
            <ListGroup title={m.tkc2_group_web()}>
              <ListRow label={m.tkc2_web_enable()} description={m.tkc2_web_enable_desc()}>
                <ToggleSwitch checked={ticketWebFormEnabled} onToggle={(v) => (ticketWebFormEnabled = v)} ariaLabel={m.tkc2_web_enable()} />
              </ListRow>
              {#if ticketWebFormEnabled && authStore.selectedGuildId}
                <ListRow stacked label={m.tickets_web_slug_label()} description={m.tickets_web_slug_hint()}>
                  <input id="tkc-web-slug" aria-label={m.tickets_web_slug_label()} type="text" bind:value={ticketWebSlug} maxlength={40} class="input w-full font-mono" placeholder="mon-serveur" autocapitalize="off" spellcheck="false" />
                </ListRow>
                <!-- Le lien affiché est celui déjà enregistré : un lien non sauvegardé ne mènerait nulle part. -->
                {@const webFormUrl = `${publicOrigin()}/support/${savedSettingsConfig?.ticketWebSlug || authStore.selectedGuildId}`}
                {@render copyRow(m.tkc2_web_link(), webFormUrl, m.toast_link_copied())}
              {/if}
            </ListGroup>
            {#if ticketWebFormEnabled}
              <ListGroup title={m.tkc2_web_types()}>
                {#each ticketTypes as ticketType (ticketType.id)}
                  <!-- Un type réservé à des rôles n'est jamais proposé à un visiteur anonyme. -->
                  {@const restricted = ticketType.openerRoleIds.length > 0}
                  <ListRow label={ticketType.label} description={restricted ? m.tkc2_web_type_restricted() : undefined}>
                    <ToggleSwitch checked={!restricted && ticketType.webEnabled} disabled={restricted} onToggle={(v) => (ticketType.webEnabled = v)} ariaLabel={ticketType.label} />
                  </ListRow>
                {/each}
              </ListGroup>
            {/if}
            <ListGroup title={m.tkc2_group_email()}>
              <ListRow label={m.tkc2_email_enable()} description={m.tkc2_email_enable_desc()}>
                <ToggleSwitch checked={ticketInboundEmailEnabled} onToggle={(v) => (ticketInboundEmailEnabled = v)} ariaLabel={m.tkc2_email_enable()} />
              </ListRow>
              {#if ticketInboundEmailEnabled}
                <ListRow stacked label={m.tkc2_email_address()}>
                  <input id="tkc-email-address" aria-label={m.tkc2_email_address()} type="email" autocomplete="off" bind:value={ticketInboundEmailAddress} class="input w-full" placeholder="support@domaine.fr" />
                </ListRow>
                <ListRow stacked label={m.tkc2_email_secret()}>
                  <input id="tkc-email-secret" aria-label={m.tkc2_email_secret()} type="text" bind:value={ticketInboundEmailSecret} class="input w-full font-mono" placeholder="secret_..." />
                </ListRow>
                {#if authStore.selectedGuildId}
                  {@const hookUrl = `${API_BASE_URL}/api/public/tickets/${authStore.selectedGuildId}/inbound-email`}
                  {@render copyRow(m.tkc2_email_webhook(), hookUrl, m.toast_webhook_url_copied())}
                {/if}
              {/if}
            </ListGroup>
          {:else if activeSection === 'types'}
            <header class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <h3 class="text-lg font-semibold text-on-surface">{m.e1_tickets_sec_types_title()}</h3>
                <p class="mt-0.5 text-sm text-on-surface-variant">{m.e1_tickets_sec_types_desc({ count: ticketTypes.length })}</p>
              </div>
              <Button variant="primary" size="sm" icon="plus" onclick={addTicketType}>{m.e1_tickets_add_type()}</Button>
            </header>

            <ul class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {#each ticketTypes as ticketType, index (ticketType.id)}
                <li class="tkc-type">
                  <button type="button" class="tkc-type__main" onclick={() => openTypeEditor(index)} title={m.e1_tickets_type_edit()}>
                    <EmojiText value={ticketType.emoji || '📩'} size="1.75rem" class="text-3xl leading-none" />
                    <span class="min-w-0">
                      <span class="block truncate text-sm font-semibold text-on-surface">{ticketType.label || `Type #${index + 1}`}</span>
                      <span class="mt-1.5 flex flex-wrap items-center gap-1">
                        <span class="tkc-pill {ticketType.mode === 'CHANNEL' ? 'tkc-pill--blue' : ticketType.mode === 'DM' ? 'tkc-pill--violet' : ticketType.mode === 'THREAD' ? 'tkc-pill--amber' : ''}">
                          {ticketType.mode === 'CHANNEL' ? m.e1_tickets_badge_channel() : ticketType.mode === 'DM' ? m.e1_tickets_badge_dm() : ticketType.mode === 'THREAD' ? m.e1_tickets_badge_thread() : m.e1_tickets_badge_global_mode()}
                        </span>
                        <span class="tkc-pill {ticketType.staffRoleIds.length ? 'tkc-pill--green' : ''}">
                          {#if ticketType.staffRoleIds.length}
                            {m.tkc2_type_staff_count({ count: ticketType.staffRoleIds.length })}
                          {:else}
                            {m.e1_tickets_badge_inherited_staff()}
                          {/if}
                        </span>
                        <span class="tkc-pill {ticketType.formEnabled ? 'tkc-pill--blue' : ''}">
                          {ticketType.formEnabled ? m.e1_tickets_badge_form_with_questions({ count: (ticketType.formCustomFields || []).length }) : m.e1_tickets_badge_direct_creation()}
                        </span>
                      </span>
                    </span>
                  </button>
                  <div class="tkc-type__actions">
                    <Button variant="ghost" size="sm" icon="arrow-up" disabled={index === 0} aria-label={m.e1_tickets_move_up()} onclick={() => moveTicketType(index, 'UP')} />
                    <Button variant="ghost" size="sm" icon="arrow-down" disabled={index === ticketTypes.length - 1} aria-label={m.e1_tickets_move_down()} onclick={() => moveTicketType(index, 'DOWN')} />
                    <Button variant="ghost" size="sm" icon="copy" aria-label={m.tkc2_type_duplicate()} onclick={() => duplicateTicketType(index)} />
                    <Button variant="ghost" size="sm" icon="trash-2" aria-label={m.e1_tickets_type_delete()} onclick={() => removeTicketType(index)} />
                    <Button size="sm" onclick={() => openTypeEditor(index)}>{m.e1_tickets_type_edit()}</Button>
                  </div>
                </li>
              {/each}
              <li>
                <button type="button" class="tkc-type tkc-type--add" onclick={addTicketType}>
                  <Papicon icon="plus" size={18} />
                  <span class="text-sm font-semibold">{m.e1_tickets_add_type()}</span>
                </button>
              </li>
            </ul>
          {/if}
        </div>
      {/key}
    </div>
  </div>
</div>

<Modal
  bind:open={typeModalOpen}
  onClose={closeTypeEditor}
  size={$isPhone ? 'screen' : 'xl'}
  title={editingType ? editingType.label || m.tkc2_type_modal_title() : m.tkc2_type_modal_title()}
  subtitle={m.tkc2_type_modal_desc()}
>
  {#if editingType && editingTypeIndex !== null}
    <TicketTypeEditor
      bind:type={ticketTypes[editingTypeIndex]}
      defaults={typeDefaults}
      {staffServerInfo}
      sendingPanel={sendEmbedAction.state.loading}
      onsendpanel={sendTypePanel}
      preview={typeWelcomePreview}
    />
  {/if}
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" onclick={cancelTypeEditor}>{m.common_cancel()}</Button>
      <Button variant="primary" onclick={() => (typeModalOpen = false)}>{m.tkc2_type_done()}</Button>
    </div>
  {/snippet}
</Modal>

<TicketImportModal
  bind:open={showImportModal}
  onimported={() => {
    void loadConfig();
    onsaved?.();
  }}
/>

{#snippet head(title: string, desc: string, active: string = '')}
  <header class="flex items-start justify-between gap-3">
    <div class="min-w-0">
      <h3 class="text-lg font-semibold text-on-surface">{title}</h3>
      <p class="mt-0.5 text-sm text-on-surface-variant">{desc}</p>
    </div>
    {#if active}
      <span class="tkc-pill tkc-pill--green shrink-0">{active}</span>
    {/if}
  </header>
{/snippet}

<!-- Une référence supprimée du serveur : le module ne marcherait plus tant qu'il pointe dessus. -->
{#snippet missing(id: string, list: { id: string }[])}
  {#if isMissingReference(id, list)}
    <p class="mt-1.5 text-2xs text-warning">{m.e1_tickets_missing_ref()}</p>
  {/if}
{/snippet}

{#snippet numberRow(label: string, id: string, value: number, set: (v: number) => void, min: number, max: number, unit: string = '')}
  <ListRow {label}>
    <div class="flex items-center gap-2">
      <input {id} aria-label={label} type="number" class="input w-24" {value} {min} {max} oninput={(e) => { const n = e.currentTarget.valueAsNumber; if (!Number.isNaN(n)) set(n); }} />
      {#if unit}<span class="text-xs text-on-surface-variant">{unit}</span>{/if}
    </div>
  </ListRow>
{/snippet}

{#snippet copyRow(label: string, url: string, doneMessage: string)}
  <ListRow {label}>
    <div class="flex min-w-0 max-w-full items-center gap-2">
      <code class="min-w-0 max-w-[16rem] truncate rounded-lg bg-surface-container px-2.5 py-1.5 text-xs">{url}</code>
      <Button
        size="sm"
        icon="copy"
        onclick={() => {
          void navigator.clipboard.writeText(url);
          toast.success(doneMessage);
        }}
      >
        {m.tkc2_copy()}
      </Button>
    </div>
  </ListRow>
{/snippet}

<!-- Aperçu du message d'accueil d'un type, fourni à l'éditeur de type. -->
{#snippet typeWelcomePreview(type: TicketTypeDraft)}
  {@render welcomePreview(type)}
{/snippet}

<!-- Message d'accueil tel qu'il s'ouvrira, avec des valeurs d'exemple à la place des variables. -->
{#snippet welcomePreview(type: TicketTypeDraft | null)}
  {@const fill = (value: string) =>
    value
      .replaceAll(String.fromCharCode(92) + 'n', String.fromCharCode(10))
      .replaceAll('{user}', '@membre')
      .replaceAll('{username}', 'membre')
      .replaceAll('{staff_mention}', '@Staff')
      .replaceAll('{type_label}', type?.label || ticketTypes[0]?.label || 'Ticket')
      .replaceAll('{ticket_id}', 'a1b2c3')
      .replaceAll('{reason}', m.tk_preview_reason())
      .replaceAll('{description}', m.tk_preview_reason())}
  <DiscordEmbedPreview
    title={fill(type?.welcomeTitle || ticketWelcomeTitle || m.e1_tickets_default_welcome_title({ type_label: '{type_label}' }))}
    body={fill(type?.welcomeDesc || ticketWelcomeDesc || m.e1_tickets_default_welcome_desc({ user: '{user}', staff_mention: '{staff_mention}', description: '{description}' }))}
    color={type?.embedColor || ticketWelcomeColor || '#5865F2'}
    footer={fill(type?.embedFooter || ticketWelcomeFooter || m.e1_tickets_default_welcome_footer({ ticket_id: '{ticket_id}' }))}
    image={type?.embedImage || ticketWelcomeImage}
    thumbnail={type?.embedThumbnail || ticketWelcomeThumbnail}
  />
{/snippet}

<style>
  /* Étroit : la section ouverte est une feuille posée entre les barres du tableau de bord (voir actions/swipeBack.ts). */
  @media (max-width: 1023px) {
    .tkc-sheet {
      position: fixed;
      inset: calc(3.25rem + env(safe-area-inset-top, 0px)) 0 var(--mobile-tabbar-clearance, 3.8125rem) 0;
      z-index: 30;
      overflow-y: auto;
      padding: 0 1rem 1.5rem;
      background: var(--surface);
      box-shadow: -14px 0 40px rgb(0 0 0 / 0.45);
      animation: tkc-push 300ms cubic-bezier(0.32, 0.72, 0, 1);
    }
    .tkc-sheet__bar {
      position: sticky;
      top: 0;
      z-index: 1;
      display: flex;
      align-items: center;
      gap: 0.25rem;
      margin: 0 -1rem 1rem;
      padding: 0.5rem 1rem 0.5rem 0.5rem;
      border-bottom: 1px solid var(--outline-variant);
      background: var(--surface);
    }
    .tkc-sheet__back {
      display: grid;
      place-items: center;
      flex: none;
      width: 2.75rem;
      height: 2.75rem;
      border-radius: 999px;
      color: var(--on-surface);
    }
    .tkc-sheet__back:hover {
      background: var(--surface-container);
    }
  }
  @keyframes tkc-push {
    from {
      transform: translate3d(100%, 0, 0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tkc-sheet {
      animation: none;
    }
  }
  /* Cartes d'une même rangée à la même hauteur, la liste de réglages s'étire. */
  .tkc-eq > :global(.list-group) {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .tkc-eq > :global(.list-group > .list-rows) {
    flex: 1;
  }

  .tkc-section {
    animation: tkc-in 180ms ease;
  }

  .tkc-type {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    height: 100%;
    padding: 1rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1rem;
    background: var(--surface-container-lowest);
    transition: border-color 150ms ease;
  }

  .tkc-type:hover {
    border-color: var(--outline);
  }

  .tkc-type__main {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    min-width: 0;
    text-align: left;
  }

  .tkc-type__actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.125rem;
    margin-top: auto;
  }

  .tkc-type--add {
    align-items: center;
    justify-content: center;
    flex-direction: row;
    min-height: 7rem;
    border-style: dashed;
    color: var(--on-surface-variant);
  }

  .tkc-type--add:hover {
    color: var(--on-surface);
  }

  .tkc-pill {
    display: inline-flex;
    max-width: 100%;
    padding: 0 0.5rem;
    overflow: hidden;
    border-radius: 9999px;
    background: var(--surface-container-high);
    color: var(--on-surface-variant);
    font-size: 0.6875rem;
    font-weight: 600;
    line-height: 1.25rem;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tkc-pill--green {
    background: color-mix(in srgb, var(--success-color) 14%, transparent);
    color: var(--on-success-container-color, var(--success-color));
  }

  .tkc-pill--blue {
    background: color-mix(in srgb, var(--primary-color) 14%, transparent);
    color: var(--primary-color);
  }

  .tkc-pill--violet {
    background: color-mix(in srgb, var(--tertiary-color) 16%, transparent);
    color: var(--tertiary-color);
  }

  .tkc-pill--amber {
    background: color-mix(in srgb, var(--warning-color) 14%, transparent);
    color: var(--on-warning-container-color, var(--warning-color));
  }

  @keyframes tkc-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tkc-section {
      animation: none;
    }
    .tkc-type {
      transition: none;
    }
  }
</style>
