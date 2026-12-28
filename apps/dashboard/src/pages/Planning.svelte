<script lang="ts">
  import { m, dateLocale } from "../lib/i18n";
  import { exportRows } from "../lib/exportData";
  import { channelDisplayName } from "../lib/channelUtils";
  import { onMount, untrack } from "svelte";
  import { fly } from "svelte/transition";
  import WeekGrid from "../lib/components/planning/WeekGrid.svelte";
  import TeamDay from "../lib/components/planning/TeamDay.svelte";
  import PlanningList from "../lib/components/planning/PlanningList.svelte";
  import SidePanel from "../lib/components/planning/SidePanel.svelte";
  import MeetingBanner from "../lib/components/planning/MeetingBanner.svelte";
  import ShareDialog from "../lib/components/planning/ShareDialog.svelte";
  import DatePicker from "../lib/components/planning/DatePicker.svelte";
  import SlidingTabs from "../lib/components/planning/SlidingTabs.svelte";
  import UndoToast from "../lib/components/planning/UndoToast.svelte";
  import PlanningMobile from "../lib/components/planning/PlanningMobile.svelte";
  import { BottomSheet } from '@kotbo/ui';
  import { deferred } from "../lib/planning/deferred.svelte";
  import { planningDrag } from "../lib/planning/drag.svelte";
  import { addDays, isSameDay as sameCalendarDay, mondayOf } from "../lib/planning/picker";
  import type { PendingAbsence, PlanningBlock } from "../lib/planning/types";
  import { router } from "tinro";
  import { toast } from "../lib/stores/toast.svelte";
  import { confirmDialog } from "../lib/stores/confirmDialog.svelte";
  import { resolveTabFromUrl } from "../lib/tabRouting";
  import { authStore } from "../lib/stores/auth.svelte";
  import { canViewFeature } from "../lib/permissions.svelte";
  import { dashboardStore } from "../lib/stores/dashboard.svelte";
  import { memberCaseModal } from "../lib/stores/memberCaseModal.svelte";
  import {
    fetchStaffMembers,
    fetchStaffCalendarData,
    fetchAbsenceSuperiors,
    fetchPlanningExtras,
    fetchAbsenceConfig,
    setAbsenceApproval,
    fetchPlanningIcalLink,
    fetchStaffRoles,
    fetchStaffNotesAbsencesExport,
    rsvpMeeting,
    updateCall,
    dashboardFetch,
    createCall,
    deleteCall,
    fetchTasks,
    createTask,
    updateTask,
    deleteTask,
    createAbsence,
    updateAbsenceStatus,
    createMeeting,
    deleteMeeting,
    updateMeeting,
    deleteAbsence,
    searchDiscordMembers,
    fetchCallPermissionConfig,
    updateCallPermissionConfig,
    createReminder,
    deleteReminder,
    type AbsenceSuperior,
    type PlanningExtra,
  } from "../lib/api";
  import { Markdown } from "@arcscord/discord-ui-svelte";
  import DiscordScope from "../lib/components/discord/DiscordScope.svelte";
  import { toPreviewMarkdown } from "../lib/components/discord/previewEntities.svelte";
  import { timezoneStore } from "../lib/stores/timezone.svelte";
  import {
    formatWallClockInTimezone,
    parseDateTimeInTimezone,
  } from "@kotbo/contracts";
  import TimezoneHint from "../lib/components/TimezoneHint.svelte";
  import DatePolls from "../lib/components/planning/DatePolls.svelte";
  import Availability from "../lib/components/planning/Availability.svelte";
  import EventPosterModal from "../lib/components/planning/EventPosterModal.svelte";
  import { STATUS as TOURNAMENT_STATUS } from "../lib/components/tournaments/tournamentLabels";
  import Papicon from "../lib/components/Papicon.svelte";
  import Calendar, {
    EVENT_TYPE_COLOR,
    type CalendarEvent,
    type CalendarView,
    type PlanningItem,
    type PlanningPerson,
  } from "../lib/components/Calendar.svelte";
  import { isPhone, prefersReducedMotion } from "../lib/stores/media.svelte";
  import { MAX_REPEAT, repeatDates } from "../lib/planningRepeat";
  import { API_BASE_URL } from "../lib/api/client";
  import AnchoredPopover from "../lib/components/planning/AnchoredPopover.svelte";
  import { floatingPanel } from "../lib/actions/floatingPanel";
  import { fitRibbon } from "../lib/actions/fitRibbon";
  import { tooltips } from "../lib/actions/tooltip";
  import { subscribeRealtime } from "../lib/stores/realtime.svelte";
  import ModulePage from "../lib/components/ModulePage.svelte";
  import SearchableSelect from "../lib/components/SearchableSelect.svelte";
  import Skeleton from "../lib/components/Skeleton.svelte";
  import DiscordMarkdownEditor from "../lib/components/DiscordMarkdownEditor.svelte";
  import DoingListPin from "../lib/components/doingLists/DoingListPin.svelte";
  import {
    Button,
    Callout,
    Field,
    FilterPills,
    Menu,
    Modal,
    ToggleSwitch,
    type FilterOption,
    type MenuItem,
  } from "../lib/components/ui";
  import { localInitialAvatar } from "../lib/discordMedia";
  import { errorMessage } from "@kotbo/shared";

  type ServerKind = PlanningExtra["kind"];
  /** Calques calcules par la page : presence en vocal et alertes de couverture. */
  type DerivedKind = "voice" | "coverage";
  type PlanningType =
    | "meeting"
    | "absence"
    | "call"
    | "task"
    | ServerKind
    | DerivedKind;
  type CalendarData = {
    absences: PlanningItem[];
    voiceSessions: PlanningItem[];
    meetings: PlanningItem[];
    calls: PlanningItem[];
    tasks: PlanningItem[];
  };
  type StaffMember = PlanningPerson & {
    id: string;
    userId: string;
    username: string;
    grade?: string | null;
    blacklistEntries?: unknown[];
  };
  type DiscordMember = PlanningPerson & { id: string };
  type CallPermConfig = {
    mode?: "EVERYONE" | "RESTRICTED";
    allowedRoleIds?: string[];
    allowedUserIds?: string[];
  };
  type FeatureRights = { canModerate?: boolean; canConfigure?: boolean };
  const emptyCalendarData = (): CalendarData => ({
    absences: [],
    voiceSessions: [],
    meetings: [],
    calls: [],
    tasks: [],
  });
  const normalize = (
    data: Partial<CalendarData> | null | undefined,
  ): CalendarData => ({
    absences: data?.absences || [],
    voiceSessions: data?.voiceSessions || [],
    meetings: data?.meetings || [],
    calls: data?.calls || [],
    tasks: data?.tasks || [],
  });

  const TYPES: PlanningType[] = ["meeting", "call", "absence", "task"];
  /** Calques du groupe « Staff » : les types creables, puis ce que la page deduit. */
  const STAFF_LAYERS: PlanningType[] = [...TYPES, "coverage", "voice"];
  // Ce que le serveur a deja de date ; lecture seule, gere dans sa propre page.
  const SERVER_TYPES: ServerKind[] = [
    "server_event",
    "giveaway",
    "tournament",
    "lottery",
    "xp_boost",
    "schedule",
    "testing_end",
    "sanction_end",
    "reminder",
  ];
  const TYPE_META: Record<
    PlanningType,
    { label: () => string; calendar: () => string; icon: string }
  > = {
    meeting: {
      label: m.planning_type_meeting,
      calendar: m.planning_cal_meetings,
      icon: "calendar",
    },
    call: {
      label: m.planning_type_call,
      calendar: m.planning_cal_calls,
      icon: "phone",
    },
    absence: {
      label: m.planning_type_absence,
      calendar: m.planning_cal_absences,
      icon: "sun",
    },
    task: {
      label: m.planning_type_task,
      calendar: m.planning_cal_tasks,
      icon: "check-square",
    },
    coverage: {
      label: m.planning_type_coverage,
      calendar: m.planning_cal_coverage,
      icon: "alert-triangle",
    },
    voice: {
      label: m.planning_type_voice,
      calendar: m.planning_cal_voice,
      icon: "mic",
    },
    reminder: {
      label: m.planning_type_reminder,
      calendar: m.planning_cal_reminders,
      icon: "bell",
    },
    server_event: {
      label: m.planning_type_server_event,
      calendar: m.planning_cal_server_events,
      icon: "megaphone",
    },
    giveaway: {
      label: m.planning_type_giveaway,
      calendar: m.planning_cal_giveaways,
      icon: "gift",
    },
    tournament: {
      label: m.planning_type_tournament,
      calendar: m.planning_cal_tournaments,
      icon: "trophy",
    },
    lottery: {
      label: m.planning_type_lottery,
      calendar: m.planning_cal_lotteries,
      icon: "ticket",
    },
    xp_boost: {
      label: m.planning_type_xp_boost,
      calendar: m.planning_cal_xp_boosts,
      icon: "Zap",
    },
    schedule: {
      label: m.planning_type_schedule,
      calendar: m.planning_cal_schedules,
      icon: "send",
    },
    testing_end: {
      label: m.planning_type_testing_end,
      calendar: m.planning_cal_testing_end,
      icon: "graduation-cap",
    },
    sanction_end: {
      label: m.planning_type_sanction_end,
      calendar: m.planning_cal_sanction_end,
      icon: "ban",
    },
  };
  const SERVER_LINK_LABEL: Record<ServerKind, () => string> = {
    server_event: m.planning_extra_open_events,
    giveaway: m.planning_extra_open_giveaways,
    tournament: m.planning_extra_open_tournaments,
    lottery: m.planning_extra_open_lotteries,
    xp_boost: m.planning_extra_open_xp_boosts,
    schedule: m.planning_extra_open_schedules,
    testing_end: m.planning_extra_open_tutoring,
    sanction_end: m.planning_extra_open_sanctions,
    reminder: m.planning_type_reminder,
  };
  /** Couleurs du mode « par personne » : une par membre, dans l'ordre de la liste. */
  const PERSON_PALETTE = [
    "#4f46e5",
    "#0891b2",
    "#16a34a",
    "#ca8a04",
    "#db2777",
    "#7c3aed",
    "#ea580c",
    "#0d9488",
    "#be123c",
    "#2563eb",
  ];
  const EVENT_STATUS_LABEL: Record<
    string,
    { label: () => string; badge: string }
  > = {
    SCHEDULED: {
      label: m.planning_event_status_scheduled,
      badge: "badge-info",
    },
    ACTIVE: { label: m.planning_event_status_active, badge: "badge-warning" },
    COMPLETED: {
      label: m.planning_event_status_completed,
      badge: "badge-success",
    },
  };
  const SCHEDULE_TYPE_LABEL: Record<string, () => string> = {
    SEND_MESSAGE: m.planning_schedule_type_send_message,
    CHANNEL_RESET: m.planning_schedule_type_channel_reset,
    SERVER_BACKUP: m.planning_schedule_type_server_backup,
    DATA_EXPORT: m.planning_schedule_type_data_export,
    LAUNCH_GIVEAWAY: m.schedules_type_launch_giveaway,
    CHANNEL_LOCK: m.schedules_type_channel_lock,
    CHANNEL_UNLOCK: m.schedules_type_channel_unlock,
    LAUNCH_XP_BOOST: m.schedules_type_xp_boost,
  };
  const isServerKind = (type: string): type is ServerKind =>
    (SERVER_TYPES as string[]).includes(type);
  const PRIORITY_LABEL: Record<string, () => string> = {
    LOW: m.planning_priority_low,
    MEDIUM: m.planning_priority_medium,
    HIGH: m.planning_priority_high,
  };
  const TASK_STATUS_LABEL: Record<string, () => string> = {
    PENDING: m.planning_task_status_pending,
    IN_PROGRESS: m.planning_task_status_in_progress,
    COMPLETED: m.planning_task_status_completed,
  };
  const ABSENCE_STATUS: Record<string, { label: () => string; badge: string }> =
    {
      PENDING: { label: m.planning_absence_pending, badge: "badge-warning" },
      ACKNOWLEDGED: {
        label: m.planning_absence_acknowledged,
        badge: "badge-info",
      },
      APPROVED: { label: m.planning_absence_approved, badge: "badge-success" },
      REJECTED: { label: m.planning_absence_rejected, badge: "badge-danger" },
    };
  const MEETING_BADGE: Record<string, string> = {
    SCHEDULED: "badge-info",
    IN_PROGRESS: "badge-warning",
    COMPLETED: "badge-success",
    CANCELED: "badge-danger",
    PRESENT: "badge-success",
    EXCUSED: "badge-warning",
    ABSENT_CHECKED: "badge-warning",
    ABSENT: "badge-danger",
  };

  // ── Donnees ─────────────────────────────────────────────
  let loading = $state(true);
  let allStaff = $state<StaffMember[]>([]);
  let superiors = $state<AbsenceSuperior[]>([]);
  let calendarData = $state<CalendarData>(emptyCalendarData());
  // Journee en cours pour toute l'equipe, quel que soit le filtre ou la periode affichee.
  let todayData = $state<CalendarData>(emptyCalendarData());
  let upcomingMeetings = $state<PlanningItem[]>([]);
  let extras = $state<PlanningExtra[]>([]);
  let todayExtras = $state<PlanningExtra[]>([]);
  // Absences de toute l'equipe sur la periode, pour l'alerte de couverture.
  let teamAbsences = $state<
    Array<{ staffName: string; start: string; end: string | null }>
  >([]);
  let allRoles = $state<Array<{ name: string; sortOrder: number }>>([]);
  let userTasks = $state<PlanningItem[]>([]);
  let loadError = $state(false);

  // ── Affichage ───────────────────────────────────────────
  // Le calendrier d'origine ne sert plus qu'à la vue Mois.
  let calendarView = $state<CalendarView>("month");
  let calendarCurrentDate = $state(new Date());
  let rangeStart = $state(new Date());
  let rangeEnd = $state(new Date());
  let rangeKnown = false;
  let selectedStaffIds = $state<string[]>([]);
  // La presence vocale est nombreuse : elle se coche quand on la cherche.
  let visibleTypes = $state<string[]>([...TYPES, "coverage", ...SERVER_TYPES]);
  let peopleQuery = $state("");
  let searchQuery = $state("");
  let searchOpen = $state(false);
  let displayAnchor = $state<HTMLElement | null>(null);
  // Preferences d'affichage du lecteur, gardees dans son navigateur.
  let colorMode = $state<"type" | "person">(
    readPref("kotbo.planning.colorMode", "type"),
  );
  let showWeekend = $state<"auto" | "always">(
    readPref("kotbo.planning.weekend", "auto"),
  );
  let icalOpen = $state(false);
  let posterOpen = $state(false);
  let icalUrl = $state("");

  function readPref<T extends string>(key: string, fallback: T): T {
    try {
      return (localStorage.getItem(key) as T | null) ?? fallback;
    } catch {
      return fallback;
    }
  }

  function writePref(key: string, value: string) {
    try {
      localStorage.setItem(key, value);
    } catch {
      /* navigation privee : la preference vaut pour la visite */
    }
  }
  let leftPaneOpen = $state(false);
  let myDayOpen = $state(false);
  let myDayTab = $state<"agenda" | "tasks">("agenda");
  let showDoneTasks = $state(false);
  let quickTaskTitle = $state("");

  // ── Bulles ──────────────────────────────────────────────
  let peek = $state<{ event: CalendarEvent; anchor: DOMRect } | null>(null);
  let quickAnchor = $state<DOMRect | null>(null);

  // ── Creation ────────────────────────────────────────────
  const planningTabs = ["meeting", "absence", "call", "task"] as const;
  // L'onglet de l'URL (/planning/absence...) choisit le type propose a la creation.
  let createType = $state<PlanningType>("meeting");
  $effect(() => {
    const _path = $router.path;
    createType = resolveTabFromUrl(
      "/planning",
      planningTabs,
      "meeting",
    ) as PlanningType;
  });

  let creationModalOpen = $state(false);
  let pollsOpen = $state(false);
  let availOpen = $state(false);
  let selectedStartDate = $state(new Date());
  let selectedEndDate = $state(new Date(Date.now() + 3600000));
  // Fuseau choisi pour la reunion en cours de creation ; remis a `null` a chaque ouverture.
  let formTimezone = $state<string | null>(null);
  let formTitle = $state("");
  let formDescription = $state("");
  let formPriority = $state<"LOW" | "MEDIUM" | "HIGH">("MEDIUM");
  let formAssigneeId = $state("");
  let formSuperiorId = $state<string | null>("");
  let formAbsenceType = $state("Autre");
  let formChannelMode = $state("CREATE_NEW");
  let formChannelType = $state("VOICE");
  let formDiscordChannelId = $state("");
  let formIsTempChannel = $state(true);
  let formInviteeUserIds = $state<string[]>([]);
  // Repetition d'une reunion ou d'un appel : chaque occurrence est creee a part.
  let formRepeat = $state<"none" | "weekly" | "biweekly" | "monthly">("none");
  let formRepeatCount = $state(4);
  // Répétition d'un rappel : sans fin, le bot programme lui-même la fois suivante.
  let formReminderRepeat = $state<"none" | "daily" | "weekly" | "monthly">("none");
  const REMINDER_REPEAT_LABEL: Record<string, () => string> = {
    daily: m.planning_repeat_daily,
    weekly: m.planning_repeat_weekly,
    monthly: m.planning_repeat_monthly,
  };
  let formLocation = $state("");
  let formError = $state("");

  let memberSearchQuery = $state("");
  let memberSearchResults = $state<DiscordMember[]>([]);
  let memberSearchLoading = $state(false);
  let memberSearchTimeout: ReturnType<typeof setTimeout> | null = null;
  let formInviteeMemberIds = $state<string[]>([]);
  let selectedMembers = $state<Map<string, DiscordMember>>(new Map());

  // ── Fiche complete ──────────────────────────────────────
  let detailModalOpen = $state(false);
  let currentItemDetail = $state<CalendarEvent | null>(null);
  let reminderFormOpen = $state(false);
  const SHIFT_STEPS = [15, 30, 60, 120, 240];
  let shiftStep = $state(Number(readPref("kotbo.planning.shiftStep", "60")));
  const stepLabel = (min: number) =>
    min % 60 === 0 ? `${min / 60} h` : `${min} min`;
  let newReminderTime = $state("");
  let newReminderMessage = $state("");
  let newReminderChannel = $state("DM");

  // ── Qui peut creer des appels ───────────────────────────
  let callPermConfig = $state<CallPermConfig | null>(null);
  let callPermCanCreate = $state(true);
  let permissionModalOpen = $state(false);
  /** Réglage « les absences doivent être validées » (admins). */
  let absenceApprovalRequired = $state(false);
  let permMode = $state<"EVERYONE" | "RESTRICTED">("EVERYONE");
  let permRoleIds = $state<string[]>([]);
  let permUserIds = $state<string[]>([]);
  let permSelectedUsersMap = $state<Map<string, DiscordMember>>(new Map());
  let permMemberSearchQuery = $state("");
  let permMemberSearchResults = $state<DiscordMember[]>([]);
  let permMemberSearchLoading = $state(false);
  let permMemberSearchTimeout: ReturnType<typeof setTimeout> | null = null;
  let permError = $state("");
  let permSaving = $state(false);

  // ── Droits ──────────────────────────────────────────────
  const isAdmin = $derived(
    authStore.guilds.find((g) => g.id === authStore.selectedGuildId)
      ?.accessLevel === "admin",
  );
  const canManageSettings = $derived(
    isAdmin || !!dashboardStore.state.access?.canManageSettings,
  );
  const meetingsFeatureAccess = $derived<FeatureRights>(
    dashboardStore.state.featureAccess?.meetings || {},
  );
  const canManageMeetings = $derived(
    canManageSettings || !!meetingsFeatureAccess.canConfigure,
  );
  const canModerateMeetings = $derived(
    canManageMeetings || !!meetingsFeatureAccess.canModerate,
  );
  const absencesFeatureAccess = $derived<FeatureRights>(
    dashboardStore.state.featureAccess?.absences || {},
  );
  const canModerateAbsences = $derived(
    canManageSettings ||
      !!absencesFeatureAccess.canModerate ||
      !!absencesFeatureAccess.canConfigure,
  );
  /** Les modérateurs des absences, ou le supérieur choisi tant que l'absence attend sa validation. */
  const canDecideAbsence = (raw: PlanningItem) =>
    (canModerateAbsences && (raw.status === "PENDING" || raw.status === "ACKNOWLEDGED")) ||
    (raw.status === "PENDING" && !!myId && raw.superiorUserId === myId);
  // ── Reunions et appels : suppression et edition ─────────
  let meetingDeleteModalOpen = $state(false);
  let meetingToDeleteId = $state<string | null>(null);
  let deleteDiscordEvent = $state(true);
  let deleteDiscordMessage = $state(false);
  let deleteDiscordNotification = $state(true);

  let meetingEditModalOpen = $state(false);
  let editType = $state<"meeting" | "call">("meeting");
  let editInvitees = $state<string[]>([]);
  let editInitialInvitees: string[] = [];
  /** Invités connus de la fiche : staff actif, invités actuels et membres ajoutés par la recherche. */
  let editPeople = $state<Array<PlanningPerson & { id: string }>>([]);
  let editMeetingId = $state<string | null>(null);
  let editMeetingTitle = $state("");
  let editMeetingDesc = $state("");
  let editMeetingDate = $state("");
  let editMeetingEndDate = $state("");
  let editMeetingError = $state("");
  let editMeetingTimezone = $state<string | null>(null);
  let savingMeetingEdit = $state(false);

  // ── Derives ─────────────────────────────────────────────
  const myId = $derived(authStore.user?.id);
  const myStaffRecord = $derived(allStaff.find((s) => s.userId === myId));
  const activeStaff = $derived(
    allStaff.filter(
      (s) => !s.blacklistEntries || s.blacklistEntries.length === 0,
    ),
  );
  const filteredStaff = $derived.by(() => {
    const q = peopleQuery.trim().toLowerCase();
    return q
      ? activeStaff.filter((s) =>
          `${s.displayName ?? ""} ${s.username ?? ""}`
            .toLowerCase()
            .includes(q),
        )
      : activeStaff;
  });

  /** Personnes rangees par grade, du plus haut au plus bas, comme la liste du staff. */
  const staffGroups = $derived.by(() => {
    const rank = (grade: string) =>
      allRoles.find((r) => r.name === grade)?.sortOrder ??
      Number.MAX_SAFE_INTEGER;
    const groups = new Map<string, StaffMember[]>();
    for (const s of filteredStaff) {
      const grade = s.grade || m.planning_no_grade();
      groups.set(grade, [...(groups.get(grade) ?? []), s]);
    }
    return [...groups.entries()]
      .map(([grade, members]) => ({ grade, members }))
      .sort(
        (a, b) =>
          rank(a.grade) - rank(b.grade) || a.grade.localeCompare(b.grade),
      );
  });

  const personColor = (staffId: string | null | undefined) => {
    const index = activeStaff.findIndex((s) => s.id === staffId);
    return index === -1
      ? undefined
      : PERSON_PALETTE[index % PERSON_PALETTE.length];
  };

  /** Membre a qui appartient l'element, pour la couleur par personne. */
  function ownerOf(event: CalendarEvent): string | null {
    const raw = event.raw;
    if (event.type === "absence" || event.type === "voice")
      return raw?.staffUserId ?? null;
    if (event.type === "task") return raw?.assigneeId ?? null;
    if (event.type === "call") return raw?.creatorId ?? null;
    return null;
  }

  const superiorLabel = (s: AbsenceSuperior) =>
    `${s.displayName} · ${s.reason === "tutor" ? m.planning_superior_tutor() : s.reason === "owner" ? m.planning_superior_owner() : (s.grade ?? "")}`;
  const superiorOptions = $derived(
    superiors.map((s) => ({ id: s.userId, name: superiorLabel(s) })),
  );

  /** Forme commune d'un element du planning, pour le calendrier comme pour les listes. */
  function toEvent(type: PlanningType, raw: PlanningItem): CalendarEvent {
    if (type === "absence") {
      const start = new Date(raw.startDate);
      const end = raw.endDate
        ? new Date(raw.endDate)
        : raw.isIndefinite
          ? new Date(start.getTime() + 86400000 * 30)
          : start;
      const durationHours = (end.getTime() - start.getTime()) / 3600000;
      return {
        id: raw.id,
        title: raw.reason,
        start,
        end,
        type,
        raw,
        isAllDay: raw.isIndefinite || durationHours >= 12,
        staffName: raw.staffMember?.displayName || raw.staffMember?.username,
        avatarUrl: raw.staffMember?.avatarUrl,
      };
    }
    const startRaw = type === "task" ? raw.dueDate : raw.scheduledAt;
    const start = startRaw ? new Date(startRaw) : new Date();
    const fallback = type === "meeting" || type === "task" ? 3600000 : 1800000;
    const end =
      type !== "task" && raw.endedAt
        ? new Date(raw.endedAt)
        : new Date(
            start.getTime() +
              (type === "task" && raw.durationMinutes
                ? raw.durationMinutes * 60000
                : fallback),
          );
    return {
      id: raw.id,
      title: raw.title,
      start,
      end,
      type,
      isAllDay: false,
      details: raw.description,
      raw,
    };
  }

  const formatBoostMultiplier = (value: unknown) =>
    new Intl.NumberFormat(dateLocale(), { maximumFractionDigits: 2 }).format(Number(value));

  /** Un element du serveur : une fin de giveaway ou une publication tient sur une demi-heure, un evenement ou un tournoi sur une heure. */
  function extraToEvent(x: PlanningExtra): CalendarEvent {
    const start = new Date(x.start);
    const end = x.end
      ? new Date(x.end)
      : new Date(
          start.getTime() +
            (x.kind === "server_event" || x.kind === "tournament"
              ? 3600000
              : 1800000),
        );
    return {
      id: x.id,
      // Un boost sans nom se lit par son multiplicateur, composé dans la langue de la page.
      title: x.kind === "xp_boost" && !x.title
        ? m.planning_xp_boost_title({ multiplier: formatBoostMultiplier(x.meta.multiplier) })
        : x.title,
      start,
      end,
      type: x.kind,
      isAllDay: false,
      details: x.description ?? undefined,
      raw: x as PlanningExtra & PlanningItem,
    };
  }

  /** Une session vocale du staff : qui etait en vocal, et quand. */
  function voiceToEvent(raw: PlanningItem): CalendarEvent {
    const start = new Date(raw.joinedAt);
    const end = raw.leftAt ? new Date(raw.leftAt) : new Date();
    const name = memberName(raw.staffMember);
    return {
      id: raw.id,
      title: name,
      start,
      end,
      type: "voice",
      isAllDay: false,
      staffName: raw.channelName ?? undefined,
      raw,
    };
  }

  /** A partir de combien d'absents le meme jour on previent : un quart de l'equipe, deux au minimum. */
  const coverageThreshold = $derived(
    Math.max(2, Math.ceil(activeStaff.length * 0.25)),
  );

  /** Jours ou trop de staff sont absents, d'apres les absences de toute l'equipe. */
  const coverageEvents = $derived.by((): CalendarEvent[] => {
    const result: CalendarEvent[] = [];
    const day = new Date(rangeStart);
    day.setHours(0, 0, 0, 0);
    for (
      ;
      day.getTime() <= rangeEnd.getTime();
      day.setDate(day.getDate() + 1)
    ) {
      const from = day.getTime();
      const to = from + 86400000;
      const names = [
        ...new Set(
          teamAbsences
            .filter(
              (a) =>
                new Date(a.start).getTime() < to &&
                (a.end === null || new Date(a.end).getTime() >= from),
            )
            .map((a) => a.staffName),
        ),
      ];
      if (names.length < coverageThreshold) continue;
      result.push({
        id: `coverage-${from}`,
        title: m.planning_coverage_title({ count: names.length }),
        start: new Date(from),
        end: new Date(to - 1),
        type: "coverage",
        isAllDay: true,
        raw: { names } as PlanningItem,
      });
    }
    return result;
  });

  const calendarEvents = $derived.by(() => {
    const events: CalendarEvent[] = [];
    if (visibleTypes.includes("meeting"))
      calendarData.meetings.forEach((x) => events.push(toEvent("meeting", x)));
    if (visibleTypes.includes("absence"))
      calendarData.absences.forEach((x) => events.push(toEvent("absence", x)));
    if (visibleTypes.includes("call"))
      calendarData.calls.forEach((x) => events.push(toEvent("call", x)));
    if (visibleTypes.includes("task"))
      calendarData.tasks
        .filter((t) => t.dueDate)
        .forEach((x) => events.push(toEvent("task", x)));
    if (visibleTypes.includes("voice"))
      calendarData.voiceSessions.forEach((x) => events.push(voiceToEvent(x)));
    if (visibleTypes.includes("coverage")) events.push(...coverageEvents);
    extras
      .filter((x) => visibleTypes.includes(x.kind))
      .forEach((x) => events.push(extraToEvent(x)));

    const q = searchQuery.trim().toLowerCase();
    const shown = q
      ? events.filter((e) =>
          `${e.title ?? ""} ${e.staffName ?? ""}`.toLowerCase().includes(q),
        )
      : events;
    if (colorMode === "type") return shown;
    return shown.map((e) => ({ ...e, color: personColor(ownerOf(e)) }));
  });

  const typeCounts = $derived<Record<string, number>>({
    meeting: calendarData.meetings.length,
    call: calendarData.calls.length,
    absence: calendarData.absences.length,
    task: calendarData.tasks.filter((t) => t.dueDate).length,
    voice: calendarData.voiceSessions.length,
    coverage: coverageEvents.length,
    ...Object.fromEntries(
      SERVER_TYPES.map((k) => [k, extras.filter((x) => x.kind === k).length]),
    ),
  });

  // Calques que le role peut voir : les memes droits que la page de chaque section.
  const SERVER_FEATURE: Record<Exclude<ServerKind, "reminder">, string> = {
    server_event: "events",
    giveaway: "giveaways",
    tournament: "tournaments",
    lottery: "lottery",
    xp_boost: "leveling",
    schedule: "settings",
    testing_end: "tutoring",
    sanction_end: "sanctions",
  };
  // Un rappel perso n'est renvoyé par le bot qu'à la personne qui l'a posé.
  const canSeeServerKind = (kind: ServerKind) =>
    kind === "reminder"
      ? true
      : kind === "schedule"
        ? canManageSettings
        : canViewFeature(SERVER_FEATURE[kind]);
  const canCreateServerEvent = $derived(
    canManageSettings && canViewFeature("events"),
  );

  const todayAgenda = $derived(
    [
      ...todayData.meetings.map((x) => toEvent("meeting", x)),
      ...todayData.calls.map((x) => toEvent("call", x)),
      ...todayExtras.map(extraToEvent),
    ].sort((a, b) => a.start.getTime() - b.start.getTime()),
  );
  /** Ce qui vient ensuite aujourd'hui, comme la carte « Prochain cours » de Tafac. */
  const nextUp = $derived(
    todayAgenda.find((e) => (e.end ?? e.start).getTime() > Date.now()) ?? null,
  );
  const absentToday = $derived(
    todayData.absences.filter((a) => a.status !== "REJECTED"),
  );
  const pendingTasks = $derived(
    userTasks.filter((t) => t.status !== "COMPLETED"),
  );
  const doneTasks = $derived(userTasks.filter((t) => t.status === "COMPLETED"));

  const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const isSameDay = (a: Date, b: Date) =>
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear();
  const isToday = (d: Date) => isSameDay(d, new Date());
  const isOverdue = (task: PlanningItem) =>
    task.dueDate &&
    task.status !== "COMPLETED" &&
    new Date(task.dueDate).getTime() < Date.now();
  const formatTime = (date: Date) =>
    date.toLocaleTimeString(dateLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    });
  const memberName = (x: PlanningPerson | null | undefined) =>
    x?.displayName || x?.username || m.planning_member_fallback();
  const channelName = (id: string) =>
    [
      ...dashboardStore.state.discordChannels,
      ...dashboardStore.state.discordVoiceChannels,
    ].find((c) => c.id === id)?.name ?? id;
  const eventKey = (e: CalendarEvent | null | undefined) =>
    e ? `${e.type}:${e.id}` : null;

  function formatSpan(start: Date, end: Date | undefined, type: string) {
    const day = capitalize(
      start.toLocaleDateString(dateLocale(), {
        weekday: "long",
        day: "numeric",
        month: "long",
      }),
    );
    // Echeance, tirage, publication ou fin de periode : un instant, pas une plage.
    if (INSTANT_TYPES.includes(type) || !end)
      return `${day} · ${formatTime(start)}`;
    if (type === "coverage") return day;
    if (isSameDay(start, end))
      return `${day} · ${formatTime(start)} – ${formatTime(end)}`;
    return `${day} ${formatTime(start)} – ${end.toLocaleDateString(dateLocale(), { day: "numeric", month: "long" })} ${formatTime(end)}`;
  }

  const INSTANT_TYPES = [
    "task",
    "giveaway",
    "lottery",
    "schedule",
    "testing_end",
    "sanction_end",
  ];

  /** « 45 min », « 1 h 30 » : la duree se lit sans calcul, comme dans Tafac. */
  function formatDuration(start: Date, end: Date | undefined): string {
    if (!end) return "";
    const minutes = Math.round((end.getTime() - start.getTime()) / 60000);
    if (minutes <= 0 || minutes >= 24 * 60) return "";
    const h = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return h === 0
      ? `${rest} min`
      : rest === 0
        ? `${h} h`
        : `${h} h ${String(rest).padStart(2, "0")}`;
  }

  /** « dans 25 min », « dans 2 h » : pour la carte « A suivre ». */
  function formatCountdown(start: Date): string {
    const minutes = Math.max(
      0,
      Math.round((start.getTime() - Date.now()) / 60000),
    );
    if (minutes === 0) return m.planning_next_now();
    if (minutes >= 24 * 60) {
      const days = Math.round((new Date(start).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
      return new Intl.RelativeTimeFormat(dateLocale(), { numeric: "auto" }).format(days, "day");
    }
    return m.planning_next_in({
      delay: minutes < 60 ? `${minutes} min` : `${Math.round(minutes / 60)} h`,
    });
  }

  // ── Fuseaux ─────────────────────────────────────────────
  // Seule une reunion porte son propre fuseau. Le retenir au-dela ferait lire
  // une absence, un appel ou une tache dans le fuseau d'une reunion creee juste
  // avant, alors que le libelle sous le champ annonce celui du serveur.
  const activeTimezone = $derived(
    meetingEditModalOpen
      ? (editMeetingTimezone ?? timezoneStore.timezone)
      : (creationModalOpen || quickAnchor) && createType === "meeting"
        ? (formTimezone ?? timezoneStore.timezone)
        : timezoneStore.timezone,
  );
  const formatLocal = (date: Date) =>
    formatWallClockInTimezone(date, activeTimezone);
  const parseLocal = (input: string): Date =>
    parseDateTimeInTimezone(input, activeTimezone) ?? new Date();
  /** Un rappel ne porte pas de fuseau propre : il se lit toujours dans celui du serveur. */
  const parseServerLocal = (input: string): Date =>
    parseDateTimeInTimezone(input, timezoneStore.timezone) ?? new Date();

  function reinterpretWallClock(date: Date, from: string, to: string): Date {
    return (
      parseDateTimeInTimezone(formatWallClockInTimezone(date, from), to) ?? date
    );
  }

  /**
   * Changer le fuseau reinterprete l'heure affichee, il ne la reecrit pas :
   * 15:00 tape puis « Montreal » choisi doit donner 15:00 a Montreal.
   */
  function applyFormTimezone(zone: string | null): void {
    const previous = formTimezone ?? timezoneStore.timezone;
    const next = zone ?? timezoneStore.timezone;
    formTimezone = zone;
    if (previous === next) return;
    selectedStartDate = reinterpretWallClock(selectedStartDate, previous, next);
    selectedEndDate = reinterpretWallClock(selectedEndDate, previous, next);
  }

  // ── Chargement ──────────────────────────────────────────
  async function loadData() {
    loading = true;
    try {
      const [membersData, callPermData, superiorsData, rolesData] =
        await Promise.all([
          fetchStaffMembers(),
          fetchCallPermissionConfig().catch(() => null),
          fetchAbsenceSuperiors().catch(() => null),
          fetchStaffRoles().catch(() => null),
        ]);
      if (isAdmin)
        fetchAbsenceConfig()
          .then((d) => (absenceApprovalRequired = d?.config?.metadata?.requireApproval === true))
          .catch(() => null);
      allStaff = membersData?.members || [];
      superiors = superiorsData?.superiors || [];
      allRoles = rolesData?.roles || [];

      if (callPermData) {
        callPermConfig = callPermData.config;
        callPermCanCreate = callPermData.canCreate;
        const usersMap = new Map();
        for (const uid of callPermData.config?.allowedUserIds || []) {
          const staff = allStaff.find((s) => s.userId === uid);
          if (staff)
            usersMap.set(uid, {
              id: uid,
              username: staff.username,
              displayName: staff.displayName,
              avatarUrl: staff.avatarUrl,
            });
        }
        permSelectedUsersMap = usersMap;
      }

      if (myStaffRecord) selectedStaffIds = [myStaffRecord.id];
      else if (allStaff.length > 0) selectedStaffIds = [allStaff[0].id];

      await refreshAll();
    } catch (e) {
      console.error("Failed to load initial data:", e);
    } finally {
      loading = false;
    }
  }

  async function refreshCalendar() {
    // La periode n'est connue qu'une fois le calendrier affiche, qui la signale lui-meme.
    if (!rangeKnown) return;
    try {
      const [data, extra] = await Promise.all([
        fetchStaffCalendarData(rangeStart, rangeEnd, layout === "team" ? activeStaff.map((s) => s.id) : selectedStaffIds),
        fetchPlanningExtras(rangeStart, rangeEnd).catch(() => null),
      ]);
      calendarData = normalize(data);
      extras = extra?.items ?? [];
      teamAbsences = extra?.teamAbsences ?? [];
      loadError = false;
    } catch (e) {
      console.error("Failed to load calendar data:", e);
      loadError = true;
    }
  }

  async function refreshToday() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    // shortcut: le bandeau annonce les réunions à 14 jours au plus, élargir si elles se posent plus tôt.
    const horizon = new Date(end);
    horizon.setDate(horizon.getDate() + 14);
    try {
      const [data, extra, upcoming] = await Promise.all([
        fetchStaffCalendarData(start, end),
        fetchPlanningExtras(start, end).catch(() => null),
        fetchStaffCalendarData(start, horizon).catch(() => null),
      ]);
      todayData = normalize(data);
      if (upcoming) upcomingMeetings = normalize(upcoming).meetings;
      // Les taches planifiees restent dans le calendrier : la journee montre ce qui implique des gens.
      todayExtras = (extra?.items ?? []).filter((x) => x.kind !== "schedule");
    } catch (e) {
      console.error("Failed to load today data:", e);
    }
  }

  async function refreshTasks() {
    try {
      if (myStaffRecord)
        userTasks = (await fetchTasks(myStaffRecord.id)).tasks || [];
    } catch (e) {
      console.error("Failed to load tasks:", e);
    }
  }

  async function refreshAll() {
    await Promise.all([refreshCalendar(), refreshTasks(), refreshToday(), refreshPending()]);
    syncDetail();
  }

  /** Relit l'element ouvert apres un rechargement, pour que la fiche et l'apercu suivent. */
  function syncDetail() {
    const find = (type: string, id: string) =>
      (
        calendarData[`${type}s` as keyof CalendarData] as
          | PlanningItem[]
          | undefined
      )?.find((x) => x.id === id) ||
      (
        todayData[`${type}s` as keyof CalendarData] as
          | PlanningItem[]
          | undefined
      )?.find((x) => x.id === id) ||
      userTasks.find((x) => x.id === id);
    if (currentItemDetail) {
      const updated = find(currentItemDetail.type, currentItemDetail.id);
      if (updated)
        currentItemDetail = toEvent(
          currentItemDetail.type as PlanningType,
          updated,
        );
    }
    if (peek) {
      const updated = find(peek.event.type, peek.event.id);
      if (updated)
        peek = {
          ...peek,
          event: toEvent(peek.event.type as PlanningType, updated),
        };
    }
  }

  // ── Mises a jour immediates ─────────────────────────────
  /**
   * L'ecran change tout de suite, sans attendre le serveur. S'il refuse, les
   * listes reviennent a l'etat d'avant. `run` echoue en levant, ou en rendant
   * `false` (dashboardMutation, qui a deja affiche l'erreur).
   */
  async function optimistic(
    apply: () => void,
    run: () => Promise<unknown>,
    onError: (err: unknown) => void = (err) =>
      toast.error(errorMessage(err) || m.common_error()),
  ): Promise<boolean> {
    const before = { calendarData, todayData, userTasks };
    apply();
    syncDetail();
    let ok = true;
    try {
      ok = (await run()) !== false;
    } catch (err) {
      ok = false;
      onError(err);
    }
    if (!ok) {
      calendarData = before.calendarData;
      todayData = before.todayData;
      userTasks = before.userTasks;
      syncDetail();
    }
    await refreshAll();
    return ok;
  }

  /** Modifie un element partout ou il s'affiche ; sans `change`, le retire. */
  function patchLocal(
    type: PlanningType,
    id: string,
    change?: (raw: PlanningItem) => PlanningItem,
  ) {
    const key = `${type}s` as keyof CalendarData;
    const edit = (list: PlanningItem[]) =>
      change
        ? list.map((x) => (x.id === id ? change(x) : x))
        : list.filter((x) => x.id !== id);
    calendarData = { ...calendarData, [key]: edit(calendarData[key]) };
    todayData = { ...todayData, [key]: edit(todayData[key]) };
    if (type === "task") userTasks = edit(userTasks);
  }

  /** Brouillon affiche le temps que le serveur cree l'element ; le rechargement le remplace. */
  function addLocal(type: PlanningType, raw: PlanningItem) {
    const key = `${type}s` as keyof CalendarData;
    calendarData = { ...calendarData, [key]: [...calendarData[key], raw] };
    const when = raw.scheduledAt ?? raw.startDate ?? raw.dueDate;
    if (when && isToday(new Date(when)))
      todayData = { ...todayData, [key]: [...todayData[key], raw] };
    if (type === "task" && raw.assigneeId === myStaffRecord?.id)
      userTasks = [raw, ...userTasks];
  }

  function handleRangeChange(start: Date, end: Date) {
    rangeKnown = true;
    rangeStart = start;
    rangeEnd = end;
    void refreshCalendar();
  }

  // ── Bulles et fiches ────────────────────────────────────
  function handleEventClick(event: CalendarEvent, anchor: DOMRect) {
    quickAnchor = null;
    rsvpExcuseOpen = false;
    rsvpNote = "";
    if ($isPhone) myDayOpen = false;
    peek = { event, anchor };
  }

  function openDetail(event: CalendarEvent) {
    peek = null;
    rsvpExcuseOpen = false;
    rsvpNote = "";
    if ($isPhone) myDayOpen = false;
    currentItemDetail = event;
    reminderFormOpen = false;
    newReminderMessage = "";
    newReminderTime = "";
    detailModalOpen = true;
  }

  // ── Creation ────────────────────────────────────────────
  /**
   * Prochaine demi-heure, au moins une heure plus tard : partir de l'instant
   * d'ouverture laissait passer l'heure le temps de saisir un titre, et
   * Discord refuse un evenement planifie dans le passe.
   */
  function defaultStart(): Date {
    const d = new Date(Date.now() + 3600000);
    d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
    return d;
  }

  function resetForm(start: Date, end: Date | undefined, type: PlanningType) {
    createType = creatableTypes.includes(type) ? type : "meeting";
    formLocation = "";
    selectedStartDate = start;
    selectedEndDate = end || new Date(start.getTime() + 3600000);
    formTitle = "";
    formDescription = "";
    formTimezone = null;
    formPriority = "MEDIUM";
    formAssigneeId = myStaffRecord?.id || "";
    // Le tuteur d'abord : c'est lui qui suit le staff au quotidien.
    formSuperiorId = superiors.find((s) => s.reason === "tutor")?.userId ?? "";
    formAbsenceType = "Autre";
    formChannelMode = "CREATE_NEW";
    formChannelType = "VOICE";
    formDiscordChannelId = "";
    formIsTempChannel = true;
    formInviteeUserIds = [];
    formInviteeMemberIds = [];
    selectedMembers = new Map();
    memberSearchQuery = "";
    memberSearchResults = [];
    formRepeat = "none";
    formRepeatCount = 4;
    formReminderRepeat = "none";
    formError = "";
  }

  // ── Disponibilites du creneau ───────────────────────────
  // Avant de poser une reunion ou un appel : qui est absent, et ce qui tombe deja a cette heure.
  let slotBusy = $state<{ absents: string[]; conflicts: string[] }>({
    absents: [],
    conflicts: [],
  });
  let slotRequest = 0;

  $effect(() => {
    const active =
      (creationModalOpen || !!quickAnchor) &&
      (createType === "meeting" || createType === "call");
    const start = selectedStartDate;
    const end = selectedEndDate;
    if (!active || end <= start) {
      slotBusy = { absents: [], conflicts: [] };
      return;
    }
    const request = ++slotRequest;
    const timer = setTimeout(async () => {
      // Six heures avant : une reunion commencee plus tot peut encore couvrir le creneau.
      const data = await fetchStaffCalendarData(
        new Date(start.getTime() - 6 * 3600000),
        end,
      ).catch(() => null);
      if (request !== slotRequest || !data) return;
      const day = normalize(data);
      const overlaps = (e: CalendarEvent) =>
        e.start < end && (e.end ?? e.start) > start;
      slotBusy = {
        absents: [
          ...new Set(
            day.absences
              .filter((a) => a.status !== "REJECTED")
              .map((a) => memberName(a.staffMember)),
          ),
        ],
        conflicts: [
          ...day.meetings.map((x) => toEvent("meeting", x)),
          ...day.calls.map((x) => toEvent("call", x)),
        ]
          .filter(overlaps)
          .map((e) => `${e.title} (${formatTime(e.start)})`),
      };
    }, 300);
    return () => clearTimeout(timer);
  });

  // ── Reponse a une reunion ───────────────────────────────
  let rsvpExcuseOpen = $state(false);
  let rsvpNote = $state("");
  let rsvpSaving = $state(false);
  const myPresence = (meeting: PlanningItem): string | null =>
    meeting?.presences?.find((p) => p.staffUserId === myStaffRecord?.id)
      ?.status ?? null;

  async function answerMeeting(
    meetingId: string,
    status: "PRESENT" | "EXCUSED" | "ABSENT",
  ) {
    // S'excuser demande une raison, comme le bouton du message Discord.
    if (status === "EXCUSED" && !rsvpNote.trim()) {
      rsvpExcuseOpen = true;
      return;
    }
    rsvpSaving = true;
    if (
      await rsvpMeeting(
        meetingId,
        status,
        status === "EXCUSED" ? rsvpNote.trim() : undefined,
      )
    ) {
      toast.success(m.planning_rsvp_saved());
      rsvpExcuseOpen = false;
      rsvpNote = "";
      await refreshAll();
    }
    rsvpSaving = false;
  }

  // ── Glisser-deposer ─────────────────────────────────────
  const isMine = (staffId: string | undefined) =>
    !!staffId && staffId === myStaffRecord?.id;
  const canMoveEvent = (e: CalendarEvent) =>
    (e.type === "meeting" &&
      canManageMeetings &&
      e.raw?.status === "SCHEDULED") ||
    (e.type === "call" && (canManageSettings || isMine(e.raw?.creatorId))) ||
    (e.type === "task" &&
      (canManageSettings ||
        isMine(e.raw?.assigneeId) ||
        isMine(e.raw?.creatorId)));
  const canResizeEvent = (e: CalendarEvent) =>
    (e.type === "meeting" || e.type === "call") && canMoveEvent(e);

  async function handleEventMove(event: CalendarEvent, start: Date, end: Date) {
    peek = null;
    if (event.type === "meeting" && start.getTime() <= Date.now()) {
      toast.error(m.planning_err_meeting_in_past());
      return;
    }
    const span = {
      scheduledAt: start.toISOString(),
      endedAt: end.toISOString(),
    };
    const type = event.type as PlanningType;
    await optimistic(
      () =>
        patchLocal(type, event.id, (raw) => ({
          ...raw,
          ...(type === "task" ? { dueDate: span.scheduledAt } : span),
        })),
      async () => {
        if (type === "meeting") return updateMeeting(event.id, span);
        if (type === "call") return updateCall(event.id, span);
        if (type === "task")
          return updateTask(event.id, { dueDate: span.scheduledAt });
      },
      (err) => toast.error(errorMessage(err) || m.planning_err_move()),
    );
  }

  // ── Abonnement iCal ─────────────────────────────────────
  async function openIcal() {
    const link = await fetchPlanningIcalLink().catch(() => null);
    if (!link?.path) return;
    icalUrl = `${API_BASE_URL || window.location.origin}${link.path}`;
    icalOpen = true;
  }

  function copyIcal() {
    void navigator.clipboard.writeText(icalUrl);
    toast.success(m.planning_ical_copied());
  }

  /** Creneau choisi dans la grille : bulle de creation rapide, comme Outlook. */
  function handleSlotSelect(start: Date, end: Date, anchor: DOMRect) {
    peek = null;
    resetForm(start, end, createType);
    quickAnchor = anchor;
  }

  function openFullCreate(
    type: PlanningType = createType,
    start = defaultStart(),
  ) {
    peek = null;
    quickAnchor = null;
    resetForm(start, undefined, type);
    creationModalOpen = true;
  }

  /** « Plus d'options » : la saisie de la bulle passe dans la fenetre complete. */
  function expandQuickCreate() {
    quickAnchor = null;
    creationModalOpen = true;
  }

  function setDuration(minutes: number) {
    selectedEndDate = new Date(selectedStartDate.getTime() + minutes * 60000);
  }

  const durationMinutes = $derived(
    Math.round(
      (selectedEndDate.getTime() - selectedStartDate.getTime()) / 60000,
    ),
  );

  function onStartChange(value: string) {
    const duration = selectedEndDate.getTime() - selectedStartDate.getTime();
    selectedStartDate = parseLocal(value);
    // Deplacer le debut garde la duree, comme dans un agenda.
    if (duration > 0)
      selectedEndDate = new Date(selectedStartDate.getTime() + duration);
  }

  const formatClock = (d: Date) =>
    d.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });

  function formatDurationLabel(minutes: number) {
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return rem === 0 ? `${hours} h` : `${hours} h ${String(rem).padStart(2, "0")}`;
  }

  const formWeekDays = $derived(
    Array.from({ length: 7 }, (_, i) =>
      addDays(mondayOf(selectedStartDate), i),
    ),
  );

  function setFormDay(day: Date) {
    const duration = Math.max(
      0,
      selectedEndDate.getTime() - selectedStartDate.getTime(),
    );
    const next = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      selectedStartDate.getHours(),
      selectedStartDate.getMinutes(),
    );
    selectedStartDate = next;
    selectedEndDate = new Date(next.getTime() + duration);
  }

  function shiftFormStart(deltaMinutes: number) {
    const duration = Math.max(
      0,
      selectedEndDate.getTime() - selectedStartDate.getTime(),
    );
    const next = new Date(selectedStartDate.getTime() + deltaMinutes * 60000);
    selectedStartDate = next;
    selectedEndDate = new Date(next.getTime() + duration);
  }

  function shiftFormDuration(deltaMinutes: number) {
    const next = Math.max(30, Math.min(24 * 60, durationMinutes + deltaMinutes));
    setDuration(next);
  }

  const createFormSubtitle = $derived.by(() => {
    const dayLabel = selectedStartDate.toLocaleDateString(dateLocale(), {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    if (createType === "task" || createType === "reminder") {
      return `${dayLabel} · ${formatClock(selectedStartDate)}`;
    }
    return `${dayLabel} · ${formatClock(selectedStartDate)} – ${formatClock(selectedEndDate)}`;
  });

  const editStartObj = $derived(
    editMeetingDate ? parseLocal(editMeetingDate) : new Date(),
  );
  const editEndObj = $derived(
    editMeetingEndDate
      ? parseLocal(editMeetingEndDate)
      : new Date(editStartObj.getTime() + 3600000),
  );
  const editDurationMinutes = $derived(
    Math.max(
      30,
      Math.round((editEndObj.getTime() - editStartObj.getTime()) / 60000),
    ),
  );
  function setEditStart(next: Date) {
    const duration = Math.max(
      30 * 60000,
      editEndObj.getTime() - editStartObj.getTime(),
    );
    editMeetingDate = formatLocal(next);
    editMeetingEndDate = formatLocal(new Date(next.getTime() + duration));
  }

  function shiftEditDuration(deltaMinutes: number) {
    const next = Math.max(
      30,
      Math.min(24 * 60, editDurationMinutes + deltaMinutes),
    );
    editMeetingEndDate = formatLocal(
      new Date(editStartObj.getTime() + next * 60000),
    );
  }

  const editMeetingSubtitle = $derived.by(() => {
    const dayLabel = editStartObj.toLocaleDateString(dateLocale(), {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    const start = `${dayLabel} · ${formatClock(editStartObj)}`;
    return editType === "call" ? start : `${start} – ${formatClock(editEndObj)}`;
  });

  /** Ce qui se verifie sans le serveur : l'erreur reste dans le formulaire, encore ouvert. */
  function createFormError(): string {
    if (!formTitle.trim() && createType !== "absence")
      return m.planning_err_title_required();
    if (createType === "meeting") {
      // Un creneau du calendrier peut etre deja passe : le dire ici vaut mieux
      // que le refus brut de Discord.
      if (selectedStartDate.getTime() <= Date.now())
        return m.planning_err_meeting_in_past();
      if (selectedEndDate.getTime() <= selectedStartDate.getTime())
        return m.meetings_err_end_before_start();
    } else if (createType === "absence") {
      if (!myStaffRecord) return m.planning_err_not_staff();
      if (!formDescription.trim()) return m.planning_err_absence_reason();
      if (!formSuperiorId) return m.planning_err_superior_required();
      if (selectedEndDate < selectedStartDate)
        return m.planning_err_end_before_start();
    } else if (createType === "call") {
      if (!callPermCanCreate) return m.planning_err_no_call_permission();
    } else if (createType === "reminder") {
      if (selectedStartDate.getTime() <= Date.now())
        return m.planning_err_reminder_in_past();
    } else if (createType === "server_event") {
      // Discord refuse un evenement planifie dans le passe.
      if (selectedStartDate.getTime() <= Date.now())
        return m.planning_err_event_in_past();
      if (selectedEndDate.getTime() <= selectedStartDate.getTime())
        return m.meetings_err_end_before_start();
    }
    return "";
  }

  async function handleCreateItem(event?: SubmitEvent) {
    event?.preventDefault();
    formError = createFormError();
    if (formError) return;

    // Tout est lu maintenant : la fenetre se ferme sans attendre le serveur et peut resservir entre-temps.
    const type = createType;
    const title = formTitle.trim();
    const description = formDescription;
    const start = selectedStartDate;
    const end = selectedEndDate;
    const occurrences = repeatDates(start, end, formRepeat, formRepeatCount);
    let drafts: Array<Partial<PlanningItem>> = [];
    let run: () => Promise<unknown>;

    if (type === "meeting") {
      const timezone = formTimezone;
      drafts = occurrences.map(([s, e]) => ({
        title,
        description,
        scheduledAt: s.toISOString(),
        endedAt: e.toISOString(),
        status: "SCHEDULED",
        presences: [],
      }));
      run = async () => {
        for (const [index, [s, e]] of occurrences.entries()) {
          const ok = await createMeeting(
            title,
            description,
            s.toISOString(),
            e.toISOString(),
            timezone,
          );
          // Une occurrence refusee arrete la serie : on dit combien sont deja posees.
          if (!ok)
            throw new Error(
              index === 0
                ? m.planning_err_create_meeting()
                : m.planning_err_repeat_partial({ done: index }),
            );
        }
        if (occurrences.length > 1)
          toast.success(
            m.planning_repeat_created({ count: occurrences.length }),
          );
      };
    } else if (type === "absence") {
      const me = myStaffRecord!;
      const payload = {
        staffUserId: me.userId,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        reason: description.trim(),
        type: formAbsenceType,
        superiorUserId: formSuperiorId,
        confirmIndefinite: false,
      };
      drafts = [
        { ...payload, staffUserId: me.id, staffMember: me, status: "PENDING" },
      ];
      run = () => createAbsence(payload);
    } else if (type === "call") {
      const base = {
        title,
        description,
        channelMode: formChannelMode,
        channelType: formChannelMode === "CREATE_NEW" ? formChannelType : null,
        discordChannelId:
          formChannelMode === "EXISTING" ? formDiscordChannelId : null,
        isTempChannel: formIsTempChannel,
        inviteeUserIds: [...formInviteeUserIds, ...formInviteeMemberIds],
      };
      drafts = occurrences.map(([s]) => ({
        title,
        description,
        scheduledAt: s.toISOString(),
        creatorId: myStaffRecord?.id,
        status: "SCHEDULED",
      }));
      run = async () => {
        for (const [index, [s]] of occurrences.entries()) {
          try {
            await createCall({ ...base, scheduledAt: s.toISOString() });
          } catch (err) {
            if (index === 0) throw err;
            throw new Error(m.planning_err_repeat_partial({ done: index }));
          }
        }
        if (occurrences.length > 1)
          toast.success(
            m.planning_repeat_created({ count: occurrences.length }),
          );
      };
    } else if (type === "reminder") {
      // Rappel perso : visible de soi seul, envoyé en MP par le bot à l'heure dite.
      const message = description.trim() ? `${title}\n${description.trim()}` : title;
      const repeat = formReminderRepeat === "none" ? null : formReminderRepeat;
      run = async () => {
        await createReminder({ message, targetTime: start.toISOString(), repeat });
        toast.success(m.planning_reminder_created());
        await refreshAll();
      };
    } else if (type === "server_event") {
      // Un evenement Kotbo personnalise, avec son evenement Discord natif : il se retrouve dans la page Evenements.
      const body = JSON.stringify({
        type: "CUSTOM",
        title,
        description: description || undefined,
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        location: formLocation.trim() || undefined,
        createDiscordEvent: true,
      });
      run = async () => {
        const res = await dashboardFetch("/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
        });
        if (!res.ok)
          throw new Error(
            (await res.json().catch(() => ({}))).error ||
              m.planning_err_create_generic(),
          );
        toast.success(m.planning_server_event_created());
      };
    } else {
      const payload = {
        title,
        description,
        priority: formPriority,
        dueDate: start.toISOString(),
        assigneeId: formAssigneeId,
      };
      drafts = [{ ...payload, status: "PENDING" }];
      run = () => createTask(payload);
    }

    creationModalOpen = false;
    quickAnchor = null;
    const stamp = Date.now();
    let failure = "";
    const ok = await optimistic(
      () =>
        drafts.forEach((d, i) =>
          addLocal(type as PlanningType, {
            ...d,
            id: `draft-${stamp}-${i}`,
          } as PlanningItem),
        ),
      run,
      (err) => {
        failure = errorMessage(err) || m.planning_err_create_generic();
      },
    );
    // Refuse : la saisie revient telle quelle, avec la raison.
    if (!ok) {
      formError = failure;
      creationModalOpen = true;
    }
  }

  const creatableTypes = $derived<PlanningType[]>([
    ...TYPES.filter((t) => t !== "call" || callPermCanCreate),
    ...(canCreateServerEvent ? (["server_event"] as const) : []),
    "reminder",
  ]);

  const typeOptions = $derived<FilterOption<PlanningType>[]>(
    creatableTypes.map((t) => ({ value: t, label: TYPE_META[t].label() })),
  );

  async function exportAbsencesAndNotes(format: "csv" | "json") {
    try {
      const res = await fetchStaffNotesAbsencesExport();
      const absences = res?.absences ?? [];
      const notes = res?.notes ?? [];
      const combined = [
        ...absences.map((a) => ({
          kind: "ABSENCE",
          date: a.startDate,
          endDate: a.endDate ?? "",
          staff:
            a.staffMember?.displayName ||
            a.staffMember?.username ||
            a.staffUserId,
          author: "",
          typeOrStatus: `${a.type ?? ""} (${a.status ?? ""})`.trim(),
          content: a.reason ?? a.message ?? "",
          note: a.decisionNote ?? "",
        })),
        ...notes.map((n) => ({
          kind: "NOTE_STAFF",
          date: n.createdAt,
          endDate: "",
          staff:
            n.staffMember?.displayName ||
            n.staffMember?.username ||
            n.staffUserId,
          author: n.author?.displayName || n.author?.username || n.authorUserId,
          typeOrStatus: "NOTE",
          content: n.content ?? "",
          note: "",
        })),
      ];
      if (combined.length === 0) return void toast.error(m.planning_export_empty());
      exportRows(
        format,
        "kotbo_absences_notes_staff",
        combined,
        [
          { label: m.lg_col_category(), value: (r) => r.kind },
          { label: m.sc_col_date(), value: (r) => r.date },
          { label: m.e5_absence_label_end(), value: (r) => r.endDate },
          { label: m.sp_col_staff_member(), value: (r) => r.staff },
          { label: m.da_col_author(), value: (r) => r.author },
          { label: m.export_col_type_status(), value: (r) => r.typeOrStatus },
          { label: m.export_col_reason_content(), value: (r) => r.content },
          { label: m.export_col_decision_note(), value: (r) => r.note },
        ],
        { absences, notes },
      );
    } catch {
      toast.error(m.common_error());
    }
  }

  const moreMenu = $derived<MenuItem[]>([
    ...(myStaffRecord
      ? [
          {
            label: m.planning_ical_menu(),
            description: m.planning_ical_menu_desc(),
            icon: "link",
            onselect: () => void openIcal(),
          },
        ]
      : []),
    ...(canViewFeature("events")
      ? [
          {
            label: m.event_poster_menu(),
            description: m.event_poster_menu_desc(),
            icon: "image",
            onselect: () => (posterOpen = true),
          },
        ]
      : []),
    {
      label: m.planning_export_csv(),
      icon: "download",
      onselect: () => void exportAbsencesAndNotes("csv"),
    },
    {
      label: m.planning_export_json(),
      icon: "code",
      onselect: () => void exportAbsencesAndNotes("json"),
    },
    {
      label:
        colorMode === "type"
          ? m.planning_color_by_person()
          : m.planning_color_by_type(),
      icon: "palette",
      onselect: () => {
        colorMode = colorMode === "type" ? "person" : "type";
        writePref("kotbo.planning.colorMode", colorMode);
      },
    },
    {
      label:
        showWeekend === "auto"
          ? m.planning_weekend_always()
          : m.planning_weekend_auto(),
      icon: "calendar-days",
      onselect: () => {
        showWeekend = showWeekend === "auto" ? "always" : "auto";
        writePref("kotbo.planning.weekend", showWeekend);
      },
    },
    {
      label: m.planning_shift_step_menu({ step: stepLabel(shiftStep) }),
      icon: "clock",
      onselect: () => {
        shiftStep =
          SHIFT_STEPS[(SHIFT_STEPS.indexOf(shiftStep) + 1) % SHIFT_STEPS.length] ?? 60;
        writePref("kotbo.planning.shiftStep", String(shiftStep));
      },
    },
    ...(isAdmin
      ? [
          {
            label: m.planning_call_perms_btn(),
            description: m.planning_call_perms_tooltip(),
            icon: "shield",
            onselect: openPermissionModal,
          },
          {
            label: absenceApprovalRequired
              ? m.planning_absence_approval_off()
              : m.planning_absence_approval_on(),
            description: m.planning_absence_approval_desc(),
            icon: "check-circle",
            onselect: async () => {
              const next = !absenceApprovalRequired;
              const res = await setAbsenceApproval(next).catch(() => null);
              if (!res) return toast.error(m.planning_err_create_generic());
              absenceApprovalRequired = next;
              toast.success(next ? m.planning_absence_approval_enabled() : m.planning_absence_approval_disabled());
            },
          },
        ]
      : []),
  ]);

  // ── Recherche de membres (invites, permissions) ─────────
  async function searchMembers(query: string) {
    if (!query.trim()) {
      memberSearchResults = [];
      return;
    }
    memberSearchLoading = true;
    try {
      const data = await searchDiscordMembers(query, 15);
      memberSearchResults = (data?.members || []).filter(
        (mem: DiscordMember) =>
          !activeStaff.some((s) => s.userId === mem.id) && mem.id !== myId,
      );
    } catch (e) {
      console.error("Member search error:", e);
      memberSearchResults = [];
    } finally {
      memberSearchLoading = false;
    }
  }

  function handleMemberSearchInput(value: string) {
    memberSearchQuery = value;
    if (memberSearchTimeout) clearTimeout(memberSearchTimeout);
    memberSearchTimeout = setTimeout(() => searchMembers(value), 300);
  }

  function toggleMemberInvitee(member: DiscordMember) {
    const next = new Map(selectedMembers);
    if (formInviteeMemberIds.includes(member.id)) {
      formInviteeMemberIds = formInviteeMemberIds.filter(
        (id) => id !== member.id,
      );
      next.delete(member.id);
    } else {
      formInviteeMemberIds = [...formInviteeMemberIds, member.id];
      next.set(member.id, member);
    }
    selectedMembers = next;
  }

  function togglePermRole(roleId: string) {
    permRoleIds = permRoleIds.includes(roleId)
      ? permRoleIds.filter((id) => id !== roleId)
      : [...permRoleIds, roleId];
  }

  function togglePermUser(member: DiscordMember) {
    const next = new Map(permSelectedUsersMap);
    if (permUserIds.includes(member.id)) {
      permUserIds = permUserIds.filter((id) => id !== member.id);
      next.delete(member.id);
    } else {
      permUserIds = [...permUserIds, member.id];
      next.set(member.id, member);
    }
    permSelectedUsersMap = next;
  }

  async function searchPermMembers(query: string) {
    if (!query.trim()) {
      permMemberSearchResults = [];
      return;
    }
    permMemberSearchLoading = true;
    try {
      const data = await searchDiscordMembers(query, 15);
      permMemberSearchResults = (data?.members || []).filter(
        (mem: DiscordMember) => !permUserIds.includes(mem.id),
      );
    } catch (e) {
      console.error("Permission member search error:", e);
      permMemberSearchResults = [];
    } finally {
      permMemberSearchLoading = false;
    }
  }

  function handlePermMemberSearchInput(value: string) {
    permMemberSearchQuery = value;
    if (permMemberSearchTimeout) clearTimeout(permMemberSearchTimeout);
    permMemberSearchTimeout = setTimeout(() => searchPermMembers(value), 300);
  }

  function openPermissionModal() {
    permMode = callPermConfig?.mode || "EVERYONE";
    permRoleIds = [...(callPermConfig?.allowedRoleIds || [])];
    permUserIds = [...(callPermConfig?.allowedUserIds || [])];
    permMemberSearchQuery = "";
    permMemberSearchResults = [];
    permError = "";
    permissionModalOpen = true;
  }

  async function savePermissionConfig() {
    permSaving = true;
    permError = "";
    try {
      await updateCallPermissionConfig({
        mode: permMode,
        allowedRoleIds: permRoleIds,
        allowedUserIds: permUserIds,
      });
      const data = await fetchCallPermissionConfig().catch(() => null);
      if (data) {
        callPermConfig = data.config;
        callPermCanCreate = data.canCreate;
      }
      permissionModalOpen = false;
    } catch (e) {
      permError = errorMessage(e) || m.planning_err_perm_update();
    } finally {
      permSaving = false;
    }
  }

  // ── Actions sur un element ──────────────────────────────
  async function updateMeetingStatus(id: string, status: string) {
    if (!canModerateMeetings) return;
    await optimistic(
      () => patchLocal("meeting", id, (raw) => ({ ...raw, status })),
      () => updateMeeting(id, { status }),
    );
  }

  function getAttendanceStats(meeting: PlanningItem) {
    const presences = meeting.presences || [];
    return {
      present: presences.filter((p) => p.status === "PRESENT").length,
      excused: presences.filter(
        (p) => p.status === "EXCUSED" || p.status === "ABSENT_CHECKED",
      ).length,
      absent: presences.filter((p) => p.status === "ABSENT").length,
    };
  }

  function formatStatus(status: string) {
    switch (status) {
      case "SCHEDULED":
        return m.meetings_status_scheduled();
      case "IN_PROGRESS":
        return m.meetings_status_in_progress();
      case "COMPLETED":
        return m.meetings_status_completed();
      case "CANCELED":
        return m.meetings_status_cancelled();
      case "PRESENT":
        return m.meetings_presence_present();
      case "EXCUSED":
        return m.meetings_presence_excused();
      case "ABSENT_CHECKED":
        return m.planning_presence_excused_checked();
      case "ABSENT":
        return m.meetings_presence_absent();
      default:
        return status;
    }
  }

  const canOpenEdit = (type: string) =>
    type === "call" || (type === "meeting" && canManageMeetings);

  function openEdit(type: "meeting" | "call", meeting: PlanningItem) {
    if (!canOpenEdit(type)) return;
    peek = null;
    detailModalOpen = false;
    editType = type;
    const invited: any[] = meeting.invitees ?? [];
    editInitialInvitees = invited.map((i) => i.staffUserId);
    editInvitees = [...editInitialInvitees];
    editPeople = [
      ...activeStaff.filter((s) => s.id !== meeting.creatorId),
      ...invited
        .filter((i) => !activeStaff.some((s) => s.id === i.staffUserId))
        .map((i) => ({ ...i.staffMember, id: i.staffUserId })),
    ];
    memberSearchQuery = "";
    memberSearchResults = [];
    editMeetingId = meeting.id;
    editMeetingTitle = meeting.title;
    editMeetingDesc = meeting.description || "";
    // Le fuseau est nomme ici : `formatLocal` ne bascule sur celui de
    // l'edition qu'une fois la modale ouverte, apres ces lignes.
    editMeetingTimezone = meeting.timezone ?? null;
    const editZone = editMeetingTimezone ?? timezoneStore.timezone;
    editMeetingDate = formatWallClockInTimezone(
      new Date(meeting.scheduledAt),
      editZone,
    );
    editMeetingEndDate = formatWallClockInTimezone(
      meeting.endedAt
        ? new Date(meeting.endedAt)
        : new Date(new Date(meeting.scheduledAt).getTime() + 3600000),
      editZone,
    );
    editMeetingError = "";
    meetingEditModalOpen = true;
  }

  function toggleEditInvitee(person: PlanningPerson & { id: string }) {
    editInvitees = editInvitees.includes(person.id)
      ? editInvitees.filter((id) => id !== person.id)
      : [...editInvitees, person.id];
    if (!editPeople.some((p) => p.id === person.id))
      editPeople = [...editPeople, person];
  }

  async function saveEdit() {
    if (!editMeetingTitle || !editMeetingDate) {
      editMeetingError = m.meetings_err_required();
      return;
    }
    const start = parseLocal(editMeetingDate);
    const end = parseLocal(editMeetingEndDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      editMeetingError = m.planning_err_dates_invalid();
      return;
    }
    if (editType === "meeting" && end <= start) {
      editMeetingError = m.meetings_err_end_before_start();
      return;
    }
    savingMeetingEdit = true;
    editMeetingError = "";
    try {
      if (editMeetingId) {
        if (editType === "call") {
          const invitesChanged =
            [...editInvitees].sort().join() !==
            [...editInitialInvitees].sort().join();
          await updateCall(editMeetingId, {
            title: editMeetingTitle,
            description: editMeetingDesc.trim() || null,
            scheduledAt: start.toISOString(),
            invitees: invitesChanged ? editInvitees : undefined,
          });
        } else {
          const ok = await updateMeeting(editMeetingId, {
            title: editMeetingTitle,
            description: editMeetingDesc,
            scheduledAt: start.toISOString(),
            endedAt: end.toISOString(),
            timezone: editMeetingTimezone,
          });
          // Le toast a déjà dit pourquoi : la fiche reste ouverte avec la saisie.
          if (!ok) return void (editMeetingError = m.meetings_err_save());
        }
        meetingEditModalOpen = false;
        await refreshAll();
      }
    } catch (e) {
      console.error("Failed to save event:", e);
      editMeetingError = errorMessage(e) || m.meetings_err_save();
    } finally {
      savingMeetingEdit = false;
    }
  }

  async function confirmDeleteMeeting() {
    if (!meetingToDeleteId) return;
    const id = meetingToDeleteId;
    const options = {
      deleteEvent: deleteDiscordEvent,
      deleteMessage: deleteDiscordMessage,
      deleteNotifications: deleteDiscordNotification,
    };
    meetingDeleteModalOpen = false;
    detailModalOpen = false;
    await optimistic(
      () => patchLocal("meeting", id),
      () => deleteMeeting(id, options),
    );
  }

  async function deleteItem(event: CalendarEvent) {
    peek = null;
    if (event.type === "meeting") {
      meetingToDeleteId = event.id;
      deleteDiscordEvent = true;
      deleteDiscordMessage = false;
      deleteDiscordNotification = true;
      meetingDeleteModalOpen = true;
      return;
    }
    if (!(await confirmDialog.danger(m.planning_confirm_delete_item()))) return;
    const type = event.type as PlanningType;
    detailModalOpen = false;
    await optimistic(
      () => patchLocal(type, event.id),
      async () => {
        if (type === "absence") return deleteAbsence(event.id);
        if (type === "call") return deleteCall(event.id);
        if (type === "task") return deleteTask(event.id);
      },
    );
  }

  async function toggleTaskCompletion(task: PlanningItem) {
    const nextStatus = task.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    await optimistic(
      () =>
        patchLocal("task", task.id, (raw) => ({ ...raw, status: nextStatus })),
      () => updateTask(task.id, { status: nextStatus }),
    );
  }

  async function resizeTask(task: PlanningItem, direction: 1 | -1) {
    const durationMinutes = Math.max(
      15,
      Math.min(24 * 60, (task.durationMinutes ?? 60) + direction * shiftStep),
    );
    await optimistic(
      () => patchLocal("task", task.id, (raw) => ({ ...raw, durationMinutes })),
      () => updateTask(task.id, { durationMinutes }),
      (err) => toast.error(errorMessage(err) || m.planning_err_move()),
    );
  }

  async function saveField(
    type: "task" | "meeting" | "call",
    id: string,
    change: Parameters<typeof updateTask>[1],
  ) {
    await optimistic(
      () => patchLocal(type, id, (raw) => ({ ...raw, ...change })),
      () => {
        if (type === "meeting") return updateMeeting(id, change);
        if (type === "call") return updateCall(id, change);
        return updateTask(id, change);
      },
    );
  }

  const canEditTitle = (type: string) =>
    type === "task" || type === "call" || (type === "meeting" && canManageMeetings);

  /**
   * Champ modifiable sur place : enregistre en quittant le champ (ou sur Entrée),
   * Échap annule. `destroy` rattrape la bulle fermée avant la perte de focus.
   */
  function autosave(
    node: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
    save: (value: string) => void,
  ) {
    let dirty = false;
    let before = node.value;
    const commit = () => {
      if (!dirty) return;
      dirty = false;
      if (node.required && !node.value.trim()) node.value = before;
      else save(node.value);
    };
    const onFocus = () => (before = node.value);
    const onInput = () => (dirty = true);
    const onKey = (e: Event) => {
      const key = (e as KeyboardEvent).key;
      if (key === "Escape" && dirty) {
        e.preventDefault();
        e.stopPropagation();
        node.value = before;
        dirty = false;
      } else if (key === "Enter" && node instanceof HTMLInputElement) {
        e.preventDefault();
        node.blur();
      }
    };
    // Une date se tape segment par segment : `change` enregistrerait l'annee 0002.
    const onChange = () => {
      dirty = true;
      if (node.type !== "datetime-local") commit();
    };
    node.addEventListener("focus", onFocus);
    node.addEventListener("input", onInput);
    node.addEventListener("change", onChange);
    node.addEventListener("blur", commit);
    node.addEventListener("keydown", onKey);
    return {
      update: (next: (value: string) => void) => (save = next),
      destroy: commit,
    };
  }

  async function addQuickTask(event: SubmitEvent) {
    event.preventDefault();
    const title = quickTaskTitle.trim();
    if (!title || !myStaffRecord) return;
    const payload = {
      title,
      priority: "MEDIUM" as const,
      dueDate: null,
      assigneeId: myStaffRecord.id,
    };
    quickTaskTitle = "";
    const ok = await optimistic(
      () =>
        addLocal("task", {
          ...payload,
          id: `draft-${Date.now()}`,
          status: "PENDING",
        } as PlanningItem),
      () => createTask(payload),
      (err) =>
        toast.error(errorMessage(err) || m.planning_err_create_generic()),
    );
    // Refuse : le titre revient dans le champ, sauf si on en a deja tape un autre.
    if (!ok && !quickTaskTitle) quickTaskTitle = title;
  }

  async function decideAbsence(id: string, status: "APPROVED" | "REJECTED") {
    const ok = await optimistic(
      () => patchLocal("absence", id, (raw) => ({ ...raw, status })),
      () => updateAbsenceStatus(id, status, undefined),
    );
    if (ok) toast.success(m.planning_absence_decided());
  }

  async function handleAddReminder(event: SubmitEvent) {
    event.preventDefault();
    if (!currentItemDetail) return;
    if (!newReminderTime || !newReminderMessage.trim()) {
      toast.error(m.planning_reminder_required());
      return;
    }
    try {
      const raw = currentItemDetail.raw!;
      const payload: Parameters<typeof createReminder>[0] = {
        message: newReminderMessage,
        targetTime: parseServerLocal(newReminderTime).toISOString(),
        channelId:
          newReminderChannel === "CURRENT"
            ? raw.discordChannelId || null
            : null,
      };
      if (currentItemDetail.type === "task") payload.taskId = raw.id;
      else if (currentItemDetail.type === "call") payload.callId = raw.id;
      else if (currentItemDetail.type === "meeting") payload.meetingId = raw.id;
      await createReminder(payload);
      toast.success(m.planning_reminder_created());
      newReminderMessage = "";
      newReminderTime = "";
      await refreshAll();
    } catch (e) {
      console.error("Failed to create reminder:", e);
      toast.error(errorMessage(e) || m.planning_reminder_err_create());
    }
  }

  async function handleDeleteReminder(reminderId: string) {
    try {
      await deleteReminder(reminderId);
      toast.success(m.planning_reminder_deleted());
      await refreshAll();
    } catch (e) {
      console.error("Failed to delete reminder:", e);
      toast.error(errorMessage(e) || m.planning_reminder_err_delete());
    }
  }

  // ── Filtres ─────────────────────────────────────────────
  function toggleType(type: string) {
    visibleTypes = visibleTypes.includes(type)
      ? visibleTypes.filter((t) => t !== type)
      : [...visibleTypes, type];
  }

  function setStaff(ids: string[]) {
    selectedStaffIds = ids;
    void refreshCalendar();
  }

  function toggleStaff(staffId: string) {
    setStaff(
      selectedStaffIds.includes(staffId)
        ? selectedStaffIds.filter((id) => id !== staffId)
        : [...selectedStaffIds, staffId],
    );
  }

  async function copyDailyRecap() {
    const dayLabel = capitalize(
      new Date().toLocaleDateString(dateLocale(), {
        weekday: "long",
        day: "numeric",
        month: "long",
      }),
    );
    const lines: string[] = [`**${m.planning_recap_title({ day: dayLabel })}**`];
    if (todayAgenda.length > 0) {
      lines.push("", `**${m.planning_recap_agenda()}**`);
      for (const ev of todayAgenda) {
        const span = `${formatTime(ev.start)}${ev.end && !INSTANT_TYPES.includes(ev.type) ? `–${formatTime(ev.end)}` : ""}`;
        lines.push(
          `• \`${span}\` ${ev.title} (${TYPE_META[ev.type as PlanningType].label()})`,
        );
      }
    } else {
      lines.push("", `• ${m.planning_recap_no_event()}`);
    }
    if (pendingTasks.length > 0) {
      lines.push("", `**${m.planning_recap_tasks({ count: pendingTasks.length })}**`);
      for (const t of pendingTasks.slice(0, 5)) {
        lines.push(`• ${t.title}`);
      }
    }
    if (absentToday.length > 0) {
      lines.push(
        "",
        `**${m.planning_recap_absents({ count: absentToday.length })}** ${absentToday.map((a) => memberName(a.staffMember)).join(", ")}`,
      );
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success(m.planning_recap_copied());
    } catch {
      toast.error(m.planning_recap_copy_failed());
    }
  }

  // ── Planning refondu ───────────────────────
  type Layout = "week" | "team" | "list" | "month";
  let layout = $state<Layout>(readPref<Layout>("kotbo.planning.layout", "week"));
  /** La vue Mois (ordinateur) garde le calendrier d'origine. */
  const classic = $derived(!$isPhone && layout === "month");
  const weekStart = $derived(mondayOf(calendarCurrentDate).getTime());
  const weekDays = $derived(Array.from({ length: 7 }, (_, i) => addDays(new Date(weekStart), i)));
  const awayFromToday = $derived(weekStart !== mondayOf(new Date()).getTime());
  let slide = $state(0);
  let pickerOpen = $state(false);
  let shareOpen = $state(false);

  function goDate(date: Date) {
    const next = mondayOf(date).getTime();
    if (next !== weekStart) slide = next > weekStart ? 1 : -1;
    peek = null;
    quickAnchor = null;
    pinnedPending = null;
    calendarCurrentDate = date;
  }
  const step = (direction: 1 | -1) => goDate(addDays(calendarCurrentDate, 7 * direction));

  function setLayout(next: Layout) {
    layout = next;
    writePref("kotbo.planning.layout", next);
    if (next === "month") calendarView = "month";
  }

  // La grille d'origine annonce elle-meme sa periode ; les nouvelles vues non.
  $effect(() => {
    const start = weekStart;
    const mode = layout;
    // Sur téléphone le jour se balaie : la veille et le lendemain de la semaine sont chargés aussi.
    const margin = $isPhone ? 1 : 0;
    if (classic) return;
    void mode;
    untrack(() => {
      const first = addDays(new Date(start), -margin);
      const last = addDays(new Date(start), 6 + margin);
      last.setHours(23, 59, 59, 999);
      handleRangeChange(first, last);
    });
  });

  /** Elements dont la suppression attend la fin du decompte. */
  let hiddenKeys = $state<string[]>([]);
  const hide = (key: string) => (hiddenKeys = [...hiddenKeys, key]);
  const unhide = (key: string) => (hiddenKeys = hiddenKeys.filter((k) => k !== key));
  /** Reponses affichees avant d'etre envoyees. */
  let localAnswers = $state<Record<string, "PRESENT" | "ABSENT" | undefined>>({});

  const eventsByKey = $derived(new Map(calendarEvents.map((e) => [eventKey(e)!, e])));

  function ownersFor(e: CalendarEvent): string[] {
    const raw = e.raw;
    if (!raw) return [];
    if (e.type === "absence" || e.type === "voice") return raw.staffUserId ? [raw.staffUserId] : [];
    if (e.type === "task") return raw.assigneeId ? [raw.assigneeId] : [];
    if (e.type === "call") {
      const invited = (raw.invitees ?? []).map((i) => (i.staffMember as { id?: string } | null | undefined)?.id);
      return [raw.creatorId, ...invited].filter((x): x is string => !!x);
    }
    if (e.type === "meeting") {
      // Une reunion concerne toute l'equipe, sauf qui a repondu ne pas venir.
      const declined = new Set((raw.presences ?? []).filter((p) => p.status !== "PRESENT").map((p) => p.staffUserId));
      return activeStaff.map((s) => s.id).filter((id) => !declined.has(id));
    }
    return [];
  }

  const canAnswer = (raw: PlanningItem) => !!myStaffRecord && (raw.status === "SCHEDULED" || raw.status === "IN_PROGRESS");
  function answerOf(raw: PlanningItem): "PRESENT" | "ABSENT" | null {
    const status = localAnswers[raw.id] ?? myPresence(raw);
    return status === "PRESENT" ? "PRESENT" : status ? "ABSENT" : null;
  }

  function toBlock(e: CalendarEvent): PlanningBlock {
    const answer = e.type === "meeting" && e.raw && canAnswer(e.raw) ? answerOf(e.raw) : null;
    return {
      key: eventKey(e)!,
      type: e.type,
      title: e.title,
      start: e.start,
      end: e.end ?? new Date(e.start.getTime() + 3600000),
      allDay: !!e.isAllDay,
      color: e.color ?? EVENT_TYPE_COLOR[e.type] ?? "var(--color-outline)",
      owners: ownersFor(e),
      movable: canMoveEvent(e),
      resizable: canResizeEvent(e),
      mark: answer === "PRESENT" ? m.planning_rsvp_present() : answer === "ABSENT" ? m.planning_rsvp_absent() : undefined,
    };
  }

  // ── Absences a valider ──
  let pendingRaw = $state<PlanningItem[]>([]);
  let hoverPending = $state<string | null>(null);
  let pinnedPending = $state<string | null>(null);
  let showPending = $state(readPref<"on" | "off">("kotbo.planning.pending", "on") === "on");

  async function refreshPending() {
    try {
      const from = addDays(new Date(), -30);
      const data = await fetchStaffCalendarData(from, addDays(from, 210));
      pendingRaw = data?.absences ?? [];
    } catch (e) {
      console.error("Failed to load pending absences:", e);
    }
  }
  const shortDay = (d: Date) => d.toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
  const requests = $derived<PendingAbsence[]>(
    pendingRaw
      .filter((a) => canDecideAbsence(a))
      .map((a) => {
        const start = new Date(a.startDate);
        const end = a.endDate ? new Date(a.endDate) : null;
        return {
          id: a.id,
          staffId: a.staffUserId ?? "",
          name: memberName(a.staffMember),
          avatarUrl: a.staffMember?.avatarUrl,
          start,
          end,
          when: !end ? `${shortDay(start)} →` : sameCalendarDay(start, end) ? shortDay(start) : `${shortDay(start)} – ${shortDay(end)}`,
        };
      }),
  );
  const litPending = $derived(hoverPending ?? pinnedPending);
  const phantoms = $derived(showPending ? requests : requests.filter((r) => r.id === litPending));
  const blocks = $derived(
    calendarEvents
      .filter((e) => !(e.type === "absence" && e.raw && canDecideAbsence(e.raw)) && !hiddenKeys.includes(eventKey(e)!))
      .map(toBlock),
  );

  function pinPending(id: string) {
    if (pinnedPending === id) {
      pinnedPending = null;
      return;
    }
    const request = requests.find((r) => r.id === id);
    if (!request) return;
    if (layout === "list" || layout === "month") setLayout("week");
    if (!weekDays.some((d) => sameCalendarDay(d, request.start))) goDate(request.start);
    else if (layout === "team") calendarCurrentDate = request.start;
    pinnedPending = id;
  }

  async function decidePending(id: string, status: "APPROVED" | "REJECTED") {
    pendingRaw = pendingRaw.filter((a) => a.id !== id);
    pinnedPending = hoverPending = null;
    // Relit la liste apres coup : un refus du serveur fait revenir la demande.
    await decideAbsence(id, status);
  }

  // ── Taches a poser ──
  let arrivedId = $state<string | null>(null);
  const todos = $derived(
    pendingTasks
      .filter((t) => !t.dueDate)
      .map((t) => ({ id: t.id, title: t.title, sub: PRIORITY_LABEL[t.priority]?.() ?? "" })),
  );

  function scheduleTask(id: string, start: Date, ownerId?: string) {
    const task = userTasks.find((t) => t.id === id);
    if (!task) return;
    const change = { dueDate: start.toISOString(), ...(ownerId ? { assigneeId: ownerId } : {}) };
    void optimistic(
      () => {
        patchLocal("task", id, (raw) => ({ ...raw, ...change }));
        if (!calendarData.tasks.some((t) => t.id === id))
          calendarData = { ...calendarData, tasks: [...calendarData.tasks, { ...task, ...change }] };
      },
      () => updateTask(id, change),
    );
  }

  /** Ce que ferait le lacher d'un bloc sur le volet. */
  function removalOf(e: CalendarEvent | undefined): "back" | "delete" | "no" {
    if (!e || !canMoveEvent(e)) return "no";
    return e.type === "task" ? "back" : e.type === "meeting" || e.type === "call" ? "delete" : "no";
  }
  const dropZone = $derived.by(() => {
    const payload = planningDrag.payload;
    if (!payload || payload.kind !== "block") return null;
    const tone = removalOf(eventsByKey.get(payload.key));
    return {
      tone,
      title: tone === "back" ? m.planning_zone_back() : tone === "delete" ? m.planning_zone_delete() : m.planning_zone_no(),
      help: tone === "no" ? m.planning_zone_no_help() : m.planning_zone_drop(),
    };
  });

  function removeBlock(key: string) {
    const e = eventsByKey.get(key);
    if (!e || removalOf(e) === "no") return;
    // Une reunion emporte son evenement Discord : la fenetre existante demande quoi retirer.
    if (e.type === "meeting") return void deleteItem(e);
    peek = null;
    const id = e.id;
    if (e.type === "task") {
      const dueDate = e.raw?.dueDate;
      deferred.run({
        text: m.planning_undo_task_back({ title: e.title }),
        seconds: 5,
        apply: () => {
          patchLocal("task", id, (raw) => ({ ...raw, dueDate: null }));
          arrivedId = id;
          setTimeout(() => (arrivedId = null), 900);
        },
        commit: async () => {
          const ok = await updateTask(id, { dueDate: null });
          await refreshAll();
          return !!ok;
        },
        revert: () => {
          patchLocal("task", id, (raw) => ({ ...raw, dueDate }));
          void refreshAll();
        },
      });
      return;
    }
    deferred.run({
      text: m.planning_undo_removed({ title: e.title }),
      seconds: 5,
      apply: () => hide(key),
      commit: async () => {
        const ok = (await deleteCall(id)) !== false;
        await refreshAll();
        unhide(key);
        return ok;
      },
      revert: () => unhide(key),
    });
  }

  function moveBlock(key: string, start: Date, end: Date) {
    const e = eventsByKey.get(key);
    if (e) void handleEventMove(e, start, end);
  }

  function moveToDay(key: string, date: Date) {
    const e = eventsByKey.get(key);
    if (!e) return;
    const start = new Date(date);
    start.setHours(e.start.getHours(), e.start.getMinutes(), 0, 0);
    moveBlock(key, start, new Date(start.getTime() + ((e.end ?? e.start).getTime() - e.start.getTime())));
  }

  function moveInTeam(key: string, start: Date, end: Date, from: string, to: string) {
    const e = eventsByKey.get(key);
    if (!e) return;
    // Seule une tache change de personne ; les autres elements ne changent que d'heure.
    if (e.type === "task" && from !== to) {
      const change = { dueDate: start.toISOString(), assigneeId: to };
      void optimistic(() => patchLocal("task", e.id, (raw) => ({ ...raw, ...change })), () => updateTask(e.id, change));
    } else if (start.getTime() !== e.start.getTime()) void handleEventMove(e, start, end);
  }

  function selectForPerson(personId: string, start: Date, end: Date, anchor: DOMRect) {
    handleSlotSelect(start, end, anchor);
    formAssigneeId = personId;
    if (personId !== myStaffRecord?.id) formInviteeUserIds = [personId];
  }

  function openBlock(block: PlanningBlock, anchor: DOMRect) {
    const e = eventsByKey.get(block.key);
    if (e) handleEventClick(e, anchor);
  }
  function openFromList(block: PlanningBlock, anchor: DOMRect) {
    const e = eventsByKey.get(block.key);
    if (!e) return;
    if ((TYPES as string[]).includes(e.type)) openDetail(e);
    else handleEventClick(e, anchor);
  }

  let listFilter = $state<"all" | "meeting" | "absence" | "call" | "task">("all");
  function addOnDay(date: Date) {
    const start = new Date(date);
    start.setHours(18, 0, 0, 0);
    openFullCreate(listFilter === "all" ? "meeting" : listFilter, start.getTime() > Date.now() ? start : defaultStart());
  }

  function addForPerson(personId: string, day: Date) {
    const start = new Date(day);
    start.setHours(18, 0, 0, 0);
    openFullCreate(createType, start.getTime() > Date.now() ? start : defaultStart());
    formAssigneeId = personId;
    if (personId !== myStaffRecord?.id) formInviteeUserIds = [personId];
  }

  function seeRequest(id: string) {
    const request = requests.find((r) => r.id === id);
    if (!request) return;
    goDate(request.start);
    pinnedPending = id;
  }

  function addTodo(title: string) {
    quickTaskTitle = title;
    void addQuickTask(new SubmitEvent("submit"));
  }

  function openTodo(id: string) {
    const task = userTasks.find((x) => x.id === id);
    if (task) openDetail(toEvent("task", task));
  }

  const myDaySubtitle = $derived(
    `${capitalize(new Date().toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long" }))} · ${todayAgenda.length} rdvs · ${absentToday.length} absents`,
  );

  const teamPeople = $derived.by(() => {
    const chosen = selectedStaffIds.length > 1 ? activeStaff.filter((s) => selectedStaffIds.includes(s.id)) : activeStaff;
    return chosen.map((s) => ({ id: s.id, name: memberName(s), avatarUrl: s.avatarUrl, grade: s.grade }));
  });

  const answers = $derived(
    Object.fromEntries(calendarData.meetings.filter(canAnswer).map((x) => [`meeting:${x.id}`, answerOf(x)])) as Record<
      string,
      "PRESENT" | "ABSENT" | null
    >,
  );

  // ── Reponse et rappel de la prochaine reunion ──
  function answerLater(raw: PlanningItem, status: "PRESENT" | "ABSENT") {
    if (answerOf(raw) === status) {
      // Reponse pas encore partie : la rechoisir la retire.
      if (localAnswers[raw.id]) deferred.undo();
      return;
    }
    const id = raw.id;
    const forget = () => (localAnswers = { ...localAnswers, [id]: undefined });
    deferred.run({
      text: status === "PRESENT" ? m.planning_undo_present({ title: raw.title }) : m.planning_undo_absent({ title: raw.title }),
      seconds: 5,
      apply: () => (localAnswers = { ...localAnswers, [id]: status }),
      commit: async () => {
        const ok = !!(await rsvpMeeting(id, status));
        await refreshAll();
        forget();
        return ok;
      },
      revert: forget,
    });
  }
  function answerFromList(key: string, status: "PRESENT" | "ABSENT") {
    const raw = eventsByKey.get(key)?.raw;
    if (raw) answerLater(raw, status);
  }

  let clock = $state(Date.now());
  let snoozed = $state<Record<string, number>>(readSnoozed());
  function readSnoozed(): Record<string, number> {
    try {
      return JSON.parse(localStorage.getItem("kotbo.planning.snoozed") ?? "{}");
    } catch {
      return {};
    }
  }
  function snooze(id: string, until: number) {
    const kept = Object.fromEntries(Object.entries(snoozed).filter(([k, v]) => k !== id && v > Date.now()));
    snoozed = until ? { ...kept, [id]: until } : kept;
    writePref("kotbo.planning.snoozed", JSON.stringify(snoozed));
  }

  const invite = $derived(
    upcomingMeetings
      .filter((x) => canAnswer(x) && !answerOf(x) && new Date(x.scheduledAt).getTime() > clock && (snoozed[x.id] ?? 0) <= clock)
      .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt))[0] ?? null,
  );

  /** Heure seule pour aujourd'hui, précédée du jour sinon. */
  const formatMoment = (date: Date) =>
    date.toDateString() === new Date().toDateString()
      ? formatTime(date)
      : `${date.toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short" })} ${formatTime(date)}`;

  function remindLater(raw: PlanningItem, delay: "15m" | "1h" | "3h" | "1d" | "before") {
    const startsAt = new Date(raw.scheduledAt).getTime();
    const wanted = delay === "before" ? startsAt - 15 * 60000 : Date.now() + { "15m": 15, "1h": 60, "3h": 180, "1d": 1440 }[delay] * 60000;
    // Jamais apres le debut de la reunion.
    const at = Math.max(Date.now() + 60000, Math.min(wanted, startsAt - 60000));
    const id = raw.id;
    deferred.run({
      text: m.planning_undo_remind({ time: formatMoment(new Date(at)) }),
      seconds: 3,
      apply: () => snooze(id, at),
      commit: async () => {
        await createReminder({ message: raw.title, targetTime: new Date(at).toISOString(), channelId: null, meetingId: id });
        await refreshAll();
      },
      revert: () => snooze(id, 0),
    });
  }

  // ── Partage ──
  async function subscribe(target: "google" | "apple" | "outlook" | "copy") {
    const link = await fetchPlanningIcalLink().catch(() => null);
    if (!link) return void toast.error(m.planning_share_link_error());
    const url = new URL(`${API_BASE_URL}${link.path}`, window.location.origin).href;
    if (target === "copy") {
      await navigator.clipboard.writeText(url);
      return void toast.success(m.planning_ical_copied());
    }
    const webcal = url.replace(/^https?:/, "webcal:");
    if (target === "apple") window.location.href = webcal;
    else if (target === "google") window.open(`https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`, "_blank", "noopener");
    else window.open(`https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=Kotbo`, "_blank", "noopener");
  }

  const SHARE_ICONS = ["link", "image", "download", "code"];
  const settingsMenu = $derived(moreMenu.filter((item) => !SHARE_ICONS.includes(item.icon ?? "")));
  const periodLabel = $derived(
    layout === "team" && !$isPhone
      ? capitalize(calendarCurrentDate.toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long" }))
      : `${shortDay(weekDays[0])} – ${weekDays[6].toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: weekDays[6].getFullYear() === new Date().getFullYear() ? undefined : "numeric" })}`,
  );
  const layoutOptions = $derived([
    { value: "week" as Layout, label: m.cal_view_week(), icon: "calendar-days" },
    { value: "team" as Layout, label: m.planning_layout_team(), icon: "users" },
    { value: "list" as Layout, label: m.cal_view_list(), icon: "list" },
    { value: "month" as Layout, label: m.cal_view_month(), icon: "layout-grid" },
  ]);
  const draftBlock = $derived(
    quickAnchor ? { start: selectedStartDate, end: selectedEndDate, title: formTitle.trim() || m.planning_new_event() } : null,
  );

  onMount(() => {
    const handleDashboardRefresh = () => loadData();
    window.addEventListener(
      "kotbo-dashboard-refresh-request",
      handleDashboardRefresh,
    );
    // Les changements arrivent par WebSocket ; le filet lent rattrape ce qui vient de Discord sans evenement.
    const unsubscribe = subscribeRealtime({
      reasons: ["planning_updated", "meetings_updated", "absence_decided", "events_updated", "notifications_updated"],
      onUpdate: refreshAll,
      fallbackMs: 120_000,
      throttleMs: 2000,
    });
    // Volets lateraux replies sur petit ecran : le calendrier prend la place.
    if (window.matchMedia("(max-width: 1023px)").matches) leftPaneOpen = false;
    if (window.matchMedia("(max-width: 1279px)").matches) myDayOpen = false;
    // Fuseau du serveur avant loadData : les formulaires seedent sinon leurs
    // dates en heure navigateur, puis basculent au chargement du store.
    void timezoneStore.ensureLoaded();
    void loadData();
    const onKeydown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        (e.target as HTMLElement)?.closest(
          'input, textarea, select, [contenteditable="true"]',
        )
      )
        return;
      if (document.querySelector('[role="dialog"]')) return;
      if (!classic && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        step(e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        openFullCreate();
      }
    };
    window.addEventListener("keydown", onKeydown);
    const ticking = setInterval(() => (clock = Date.now()), 30000);
    return () => {
      clearInterval(ticking);
      unsubscribe();
      void deferred.flush();
      window.removeEventListener(
        "kotbo-dashboard-refresh-request",
        handleDashboardRefresh,
      );
      window.removeEventListener("keydown", onKeydown);
    };
  });
</script>

{#snippet avatar(
  src: string | null | undefined,
  name: string,
  size = "w-6 h-6",
)}
  <img
    src={src || localInitialAvatar(name)}
    alt=""
    class="{size} rounded-full shrink-0 object-cover"
  />
{/snippet}

{#snippet bar(type: string)}
  <span
    class="pl-bar"
    style="--evt: {EVENT_TYPE_COLOR[type]}"
    aria-hidden="true"
  ></span>
{/snippet}

{#snippet taskRow(task: PlanningItem)}
  <li class="pl-task">
    <input
      type="checkbox"
      class="pl-check mt-0.5"
      style="--evt: {EVENT_TYPE_COLOR.task}"
      checked={task.status === "COMPLETED"}
      onchange={() => toggleTaskCompletion(task)}
      aria-label={task.status === "COMPLETED"
        ? m.planning_task_mark_todo()
        : m.planning_task_mark_done()}
    />
    <button
      type="button"
      class="flex-1 min-w-0 text-left"
      onclick={() => openDetail(toEvent("task", task))}
    >
      <span
        class="block text-body-sm text-on-surface wrap-break-word {task.status ===
        'COMPLETED'
          ? 'line-through text-on-surface-variant'
          : ''}">{task.title}</span
      >
      {#if task.priority === "HIGH" || task.dueDate}
        <span class="flex flex-wrap items-center gap-2 mt-0.5 text-2xs">
          {#if task.priority === "HIGH"}
            <span class="text-error font-medium"
              >{m.planning_task_important()}</span
            >
          {/if}
          {#if task.dueDate}
            <span
              class={isOverdue(task)
                ? "text-error font-medium"
                : "text-on-surface-variant"}
            >
              {new Date(task.dueDate).toLocaleDateString(dateLocale(), {
                day: "numeric",
                month: "short",
              })}{isOverdue(task) ? ` · ${m.planning_task_overdue()}` : ""}
            </span>
          {/if}
        </span>
      {/if}
    </button>
  </li>
{/snippet}

{#snippet dateFields(compact: boolean)}
  <div class="space-y-2">
    <div class="flex flex-wrap items-center gap-2">
      <Papicon
        icon="clock"
        size={16}
        class="text-on-surface-variant shrink-0"
      />
      <input
        type="datetime-local"
        class="input w-auto {compact ? 'text-body-sm' : ''}"
        aria-label={m.meetings_field_start_label()}
        value={formatLocal(selectedStartDate)}
        onchange={(e) => onStartChange((e.target as HTMLInputElement).value)}
      />
      {#if createType !== "task" && createType !== "reminder"}
        <span class="text-on-surface-variant">–</span>
        <input
          type="datetime-local"
          class="input w-auto {compact ? 'text-body-sm' : ''}"
          aria-label={m.meetings_field_end_label()}
          value={formatLocal(selectedEndDate)}
          onchange={(e) =>
            (selectedEndDate = parseLocal(
              (e.target as HTMLInputElement).value,
            ))}
        />
      {/if}
    </div>
    {#if createType === "meeting" || createType === "call" || createType === "server_event"}
      <div
        class="flex flex-wrap items-center gap-1.5 pl-6"
        role="group"
        aria-label={m.planning_duration()}
      >
        {#each [30, 60, 120] as minutes (minutes)}
          <button
            type="button"
            class="pl-chip {durationMinutes === minutes
              ? 'pl-chip--active'
              : ''}"
            aria-pressed={durationMinutes === minutes}
            onclick={() => setDuration(minutes)}
          >
            {minutes === 30
              ? m.planning_duration_30()
              : minutes === 60
                ? m.planning_duration_60()
                : m.planning_duration_120()}
          </button>
        {/each}
      </div>
    {/if}
    {#if timezoneStore.loaded && createType === "meeting" && !compact}
      <div class="pl-6">
        <TimezoneHint
          bind:value={() => formTimezone, (zone) => applyFormTimezone(zone)}
        />
      </div>
    {:else if timezoneStore.loaded && timezoneStore.differsFromBrowser}
      <p class="pl-6 text-2xs text-on-surface-variant">
        {m.planning_datetime_hint_diff_short({
          server: timezoneStore.timezone,
        })}
      </p>
    {/if}
  </div>
{/snippet}

{#snippet availability()}
  {#if (createType === "meeting" || createType === "call") && (slotBusy.absents.length > 0 || slotBusy.conflicts.length > 0)}
    <div class="pl-avail" role="status">
      {#if slotBusy.absents.length > 0}
        <p>
          <Papicon icon="sun" size={13} />
          {m.planning_avail_absents({ names: slotBusy.absents.join(", ") })}
        </p>
      {/if}
      {#if slotBusy.conflicts.length > 0}
        <p>
          <Papicon icon="calendar" size={13} />
          {m.planning_avail_conflicts({ items: slotBusy.conflicts.join(", ") })}
        </p>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet memberSearch(
  query: string,
  busy: boolean,
  results: DiscordMember[],
  onInput: (v: string) => void,
  onPick: (member: DiscordMember) => void,
  picked: string[],
)}
  <div class="relative">
    <Papicon
      icon="search"
      size={14}
      class="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
    />
    <input
      type="search"
      class="input pl-9 text-body-sm"
      value={query}
      oninput={(e) => onInput((e.target as HTMLInputElement).value)}
      placeholder={m.planning_search_member_ph()}
      aria-label={m.planning_search_member_ph()}
    />
  </div>
  {#if results.length > 0}
    <ul
      class="mt-2 max-h-36 overflow-y-auto rounded-lg border border-outline-variant"
    >
      {#each results as member (member.id)}
        <li>
          <button
            type="button"
            class="pl-row px-3"
            aria-pressed={picked.includes(member.id)}
            onclick={() => onPick(member)}
          >
            {@render avatar(member.avatarUrl, memberName(member), "w-5 h-5")}
            <span class="flex-1 min-w-0 text-left">
              <span class="block truncate text-body-sm text-on-surface"
                >{memberName(member)}</span
              >
              {#if member.username !== member.displayName}
                <span class="text-2xs text-on-surface-variant"
                  >@{member.username}</span
                >
              {/if}
            </span>
            {#if picked.includes(member.id)}
              <Papicon icon="check" size={14} class="text-primary" />
            {/if}
          </button>
        </li>
      {/each}
    </ul>
  {:else if query.trim() && !busy}
    <p class="mt-2 text-2xs text-on-surface-variant text-center py-2">
      {m.planning_no_member_found()}
    </p>
  {/if}
{/snippet}

{#snippet loadFailure()}
  <Callout variant="danger" title={m.planning_load_error()}>
    {#snippet actions()}
      <Button size="sm" icon="refresh" onclick={refreshAll}>{m.planning_retry()}</Button>
    {/snippet}
  </Callout>
{/snippet}

{#snippet meetingBanner(compact: boolean)}
  {#if invite}
    {@const next = invite}
    <MeetingBanner
      {compact}
      title={next.title}
      countdown={formatCountdown(new Date(next.scheduledAt))}
      detail={`${formatMoment(new Date(next.scheduledAt))}${next.discordChannelId ? ` · ${channelName(next.discordChannelId)}` : ""}`}
      answer={null}
      onAnswer={(a) => answerLater(next, a)}
      onRemind={(delay) => remindLater(next, delay)}
      onOpen={() => openDetail(toEvent("meeting", next))}
    />
  {/if}
{/snippet}

{#snippet filterPane()}
              <label class="pl-filter mt-1">
                <input type="checkbox" class="pl-check" style="--evt: {EVENT_TYPE_COLOR.absence}" checked={showPending} onchange={() => { showPending = !showPending; writePref("kotbo.planning.pending", showPending ? "on" : "off"); }} />
                <span class="flex-1 text-body-sm text-on-surface">{m.planning_layer_pending()}</span>
                <span class="text-2xs text-on-surface-variant">{requests.length}</span>
              </label>
            <details class="pl-left-section" open>
              <summary class="pl-left-title"
                >{m.planning_my_calendars()}</summary
              >
              <ul>
                {#each STAFF_LAYERS as type (type)}
                  <li>
                    <label
                      class="pl-filter"
                      style="--evt: {EVENT_TYPE_COLOR[type]}"
                      title={type === "coverage"
                        ? m.planning_coverage_hint({ count: coverageThreshold })
                        : undefined}
                    >
                      <input
                        type="checkbox"
                        class="pl-check"
                        checked={visibleTypes.includes(type)}
                        onchange={() => toggleType(type)}
                      />
                      <span class="flex-1 text-body-sm text-on-surface"
                        >{TYPE_META[type].calendar()}</span
                      >
                      <span
                        class="text-2xs text-on-surface-variant tabular-nums"
                        >{typeCounts[type]}</span
                      >
                    </label>
                  </li>
                {/each}
              </ul>
            </details>

            {#if SERVER_TYPES.some(canSeeServerKind)}
              <details class="pl-left-section" open>
                <summary class="pl-left-title"
                  >{m.planning_server_section()}</summary
                >
                <ul>
                  {#each SERVER_TYPES.filter(canSeeServerKind) as type (type)}
                    <li>
                      <label
                        class="pl-filter"
                        style="--evt: {EVENT_TYPE_COLOR[type]}"
                      >
                        <input
                          type="checkbox"
                          class="pl-check"
                          checked={visibleTypes.includes(type)}
                          onchange={() => toggleType(type)}
                        />
                        <span class="flex-1 text-body-sm text-on-surface"
                          >{TYPE_META[type].calendar()}</span
                        >
                        <span
                          class="text-2xs text-on-surface-variant tabular-nums"
                          >{typeCounts[type]}</span
                        >
                      </label>
                    </li>
                  {/each}
                </ul>
              </details>
            {/if}

            <!-- Hauteur naturelle : c'est le volet entier qui defile, sinon la liste etait ecrasee a zero. -->
            <details class="pl-left-section" open>
              <!-- Titre seul sur sa ligne, raccourcis dessous : rien ne passe a la ligne dans un volet etroit. -->
              <summary class="pl-left-title">{m.planning_people()}</summary>
              <div class="flex flex-wrap gap-x-1 mb-1">
                {#if myStaffRecord}
                  <button
                    type="button"
                    class="pl-link"
                    onclick={() => setStaff([myStaffRecord.id])}
                    >{m.planning_only_me()}</button
                  >
                {/if}
                <button
                  type="button"
                  class="pl-link"
                  onclick={() =>
                    setStaff(
                      selectedStaffIds.length === activeStaff.length
                        ? []
                        : activeStaff.map((s) => s.id),
                    )}
                >
                  {selectedStaffIds.length === activeStaff.length
                    ? m.planning_select_none()
                    : m.planning_select_all()}
                </button>
              </div>
              {#if activeStaff.length > 8}
                <input
                  type="search"
                  class="input my-1 text-body-sm"
                  bind:value={peopleQuery}
                  placeholder={m.planning_people_search_ph()}
                  aria-label={m.planning_people_search_ph()}
                />
              {/if}
              <div>
                {#each staffGroups as group (group.grade)}
                  {@const ids = group.members.map((s) => s.id)}
                  {@const allIn = ids.every((id) =>
                    selectedStaffIds.includes(id),
                  )}
                  <div class="mt-1">
                    <!-- Un grade entier se coche d'un clic. -->
                    <label class="pl-filter pl-filter--group">
                      <input
                        type="checkbox"
                        class="pl-check"
                        checked={allIn}
                        indeterminate={!allIn &&
                          ids.some((id) => selectedStaffIds.includes(id))}
                        onchange={() =>
                          setStaff(
                            allIn
                              ? selectedStaffIds.filter(
                                  (id) => !ids.includes(id),
                                )
                              : [...new Set([...selectedStaffIds, ...ids])],
                          )}
                      />
                      <span
                        class="flex-1 min-w-0 truncate text-2xs font-semibold text-on-surface-variant"
                        >{group.grade}</span
                      >
                      <span
                        class="text-2xs text-on-surface-variant tabular-nums"
                        >{group.members.length}</span
                      >
                    </label>
                    <ul>
                      {#each group.members as staff (staff.id)}
                        <li>
                          <label class="pl-filter pl-4">
                            <input
                              type="checkbox"
                              class="pl-check"
                              style={colorMode === "person"
                                ? `--evt: ${personColor(staff.id)}`
                                : ""}
                              checked={selectedStaffIds.includes(staff.id)}
                              onchange={() => toggleStaff(staff.id)}
                            />
                            {@render avatar(staff.avatarUrl, staff.username)}
                            <span
                              class="flex-1 min-w-0 truncate text-body-sm text-on-surface"
                              >{memberName(staff)}</span
                            >
                          </label>
                        </li>
                      {/each}
                    </ul>
                  </div>
                {/each}
              </div>
            </details>
{/snippet}

{#snippet myDayContent()}
            <div class="px-4 pt-2 pb-2 border-b border-outline-variant">
              <FilterPills
                label={m.planning_my_day()}
                options={[
                  {
                    value: "agenda",
                    label: m.planning_tab_agenda(),
                    count: todayAgenda.length,
                  },
                  {
                    value: "tasks",
                    label: m.planning_tab_tasks(),
                    count: pendingTasks.length,
                  },
                ]}
                value={myDayTab}
                onchange={(v) => (myDayTab = v as typeof myDayTab)}
              />
            </div>

            <div class="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-5">
              {#if myDayTab === "agenda"}
                {#if nextUp}
                  <!-- « A suivre » : comme la carte « Prochain cours » de Tafac, aux couleurs du calendrier. -->
                  <button
                    type="button"
                    class="pl-next"
                    style="--evt: {EVENT_TYPE_COLOR[nextUp.type]}"
                    onclick={(e) =>
                      handleEventClick(
                        nextUp,
                        e.currentTarget.getBoundingClientRect(),
                      )}
                  >
                    <span
                      class="text-2xs font-semibold"
                      style="color: var(--evt)"
                    >
                      {m.planning_next_title()} · {nextUp.start.getTime() <=
                      Date.now()
                        ? m.planning_next_now()
                        : formatCountdown(nextUp.start)}
                    </span>
                    <span
                      class="block text-base font-semibold text-on-surface truncate"
                      >{nextUp.title}</span
                    >
                    <span class="block text-2xs text-on-surface-variant">
                      {formatTime(nextUp.start)}{nextUp.end &&
                      !INSTANT_TYPES.includes(nextUp.type)
                        ? ` – ${formatTime(nextUp.end)}`
                        : ""} · {TYPE_META[nextUp.type as PlanningType].label()}
                    </span>
                  </button>
                {/if}
                {#if todayAgenda.length === 0}
                  <p class="px-1 text-body-sm text-on-surface-variant">
                    {m.planning_today_empty()}
                  </p>
                {:else}
                  <ul class="space-y-1">
                    {#each todayAgenda as event (eventKey(event))}
                      <li>
                        <button
                          type="button"
                          class="pl-agenda-item {event.end &&
                          event.end.getTime() < Date.now()
                            ? 'opacity-60'
                            : ''}"
                          onclick={(e) =>
                            handleEventClick(
                              event,
                              e.currentTarget.getBoundingClientRect(),
                            )}
                        >
                          <span
                            class="w-11 shrink-0 text-2xs text-on-surface-variant tabular-nums leading-snug"
                          >
                            {formatTime(event.start)}<br />{event.end
                              ? formatTime(event.end)
                              : ""}
                          </span>
                          {@render bar(event.type)}
                          <span class="min-w-0 flex-1">
                            <span
                              class="block truncate text-body-sm font-medium text-on-surface"
                              >{event.title}</span
                            >
                            <span class="block text-2xs text-on-surface-variant"
                              >{TYPE_META[
                                event.type as PlanningType
                              ].label()}</span
                            >
                          </span>
                        </button>
                      </li>
                    {/each}
                  </ul>
                {/if}

                {#if absentToday.length > 0}
                  <section>
                    <h3 class="pl-left-title mb-1">
                      {m.planning_absent_today()} · {absentToday.length}
                    </h3>
                    <ul class="space-y-0.5">
                      {#each absentToday as absence (absence.id)}
                        <li>
                          <button
                            type="button"
                            class="pl-row"
                            onclick={() =>
                              openDetail(toEvent("absence", absence))}
                          >
                            {@render avatar(
                              absence.staffMember?.avatarUrl,
                              absence.staffMember?.username ?? "",
                              "w-6 h-6",
                            )}
                            <span
                              class="flex-1 min-w-0 truncate text-body-sm text-on-surface"
                              >{memberName(absence.staffMember)}</span
                            >
                            <span
                              class="text-2xs text-on-surface-variant truncate max-w-24"
                              >{absence.type || ""}</span
                            >
                          </button>
                        </li>
                      {/each}
                    </ul>
                  </section>
                {/if}
              {:else}
                {#if myStaffRecord}
                  <form onsubmit={addQuickTask}>
                    <div class="relative">
                      <Papicon
                        icon="plus"
                        size={14}
                        class="absolute left-3 top-1/2 -translate-y-1/2 text-primary pointer-events-none"
                      />
                      <input
                        class="input pl-9 text-body-sm"
                        bind:value={quickTaskTitle}
                        maxlength="200"
                        placeholder={m.planning_quick_task_ph()}
                        aria-label={m.planning_add_task()}
                      />
                    </div>
                  </form>
                {/if}
                {#if pendingTasks.length === 0}
                  <p class="px-1 text-body-sm text-on-surface-variant">
                    {m.planning_no_task()} · {m.planning_day_free()}
                  </p>
                {:else}
                  <ul class="space-y-0.5">
                    {#each pendingTasks as task (task.id)}
                      {@render taskRow(task)}
                    {/each}
                  </ul>
                {/if}
                {#if doneTasks.length > 0}
                  <div>
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 px-1 text-2xs font-medium text-on-surface-variant hover:text-on-surface"
                      aria-expanded={showDoneTasks}
                      onclick={() => (showDoneTasks = !showDoneTasks)}
                    >
                      <Papicon
                        icon={showDoneTasks ? "chevron-down" : "chevron-right"}
                        size={12}
                      />
                      {m.planning_tasks_done({ count: doneTasks.length })}
                    </button>
                    {#if showDoneTasks}
                      <ul class="space-y-0.5 mt-1">
                        {#each doneTasks as task (task.id)}
                          {@render taskRow(task)}
                        {/each}
                      </ul>
                    {/if}
                  </div>
                {/if}
              {/if}
            </div>
{/snippet}

{#snippet rsvp(raw: PlanningItem)}
  {@const mine = myPresence(raw)}
          {#if myStaffRecord && (raw.status === "SCHEDULED" || raw.status === "IN_PROGRESS")}
            <!-- Sa reponse, comme les boutons du message Discord de la reunion. -->
            <div class="space-y-2">
              <p class="text-2xs text-on-surface-variant">
                {mine
                  ? m.planning_rsvp_current({ status: formatStatus(mine) })
                  : m.planning_rsvp_question()}
              </p>
              <div
                class="flex flex-wrap gap-1.5"
                role="group"
                aria-label={m.planning_rsvp_question()}
              >
                {#each [["PRESENT", m.planning_rsvp_present()], ["EXCUSED", m.planning_rsvp_excused()], ["ABSENT", m.planning_rsvp_absent()]] as [value, label] (value)}
                  <button
                    type="button"
                    class="pl-chip {mine === value ? 'pl-chip--active' : ''}"
                    aria-pressed={mine === value}
                    disabled={rsvpSaving}
                    onclick={() =>
                      answerMeeting(
                        raw.id,
                        value as "PRESENT" | "EXCUSED" | "ABSENT",
                      )}
                  >
                    {label}
                  </button>
                {/each}
              </div>
              {#if rsvpExcuseOpen}
                <form
                  class="flex gap-2"
                  onsubmit={(e) => {
                    e.preventDefault();
                    void answerMeeting(raw.id, "EXCUSED");
                  }}
                >
                  <input
                    class="input flex-1 text-body-sm"
                    bind:value={rsvpNote}
                    maxlength="500"
                    placeholder={m.planning_rsvp_reason_ph()}
                    aria-label={m.planning_rsvp_reason_ph()}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    loading={rsvpSaving}
                    disabled={!rsvpNote.trim()}
                    disabledReason={m.common_reason_fill_field()}
                    >{m.planning_rsvp_send()}</Button
                  >
                </form>
              {/if}
            </div>
          {/if}
{/snippet}

<ModulePage
  title={m.planning_page_title()}
  icon="calendar"
  featureKey="absences"
  bare
>
  {#if loading && allStaff.length === 0}
    <div class="pl-shell"><Skeleton height="h-full" radius="0" /></div>
  {:else}
    <div class="pl-shell" use:tooltips>
      {#if $isPhone}
        <PlanningMobile
          date={calendarCurrentDate}
          {slide}
          onDate={goDate}
          {blocks}
          {phantoms}
          {requests}
          listPending={showPending ? requests : []}
          highlight={litPending}
          onSee={seeRequest}
          onDecide={decidePending}
          people={teamPeople}
          {todos}
          canAddTodo={!!myStaffRecord}
          onAddTodo={addTodo}
          onOpenTodo={openTodo}
          onSchedule={scheduleTask}
          onCreate={() => openFullCreate()}
          onCreateAt={(start) => openFullCreate(createType, start)}
          onCreateFor={addForPerson}
          onCreateOnDay={addOnDay}
          onOpen={openFromList}
          {listFilter}
          onListFilter={(v) => (listFilter = v)}
          {answers}
          onAnswer={answerFromList}
          bind:search={searchQuery}
          resultCount={calendarEvents.length}
          onShare={() => (shareOpen = true)}
          onMyDay={() => (myDayOpen = true)}
          taskCount={pendingTasks.length}
          settings={settingsMenu.filter((item) => item.icon !== "calendar-days")}
          filters={filterPane}
        >
          {#snippet banner()}
            {@render meetingBanner(true)}
          {/snippet}
          {#snippet notice()}
            {#if loadError}<div class="px-2.5 pb-2">{@render loadFailure()}</div>{/if}
          {/snippet}
        </PlanningMobile>
      {:else}
        <div class="pl-ribbon" use:fitRibbon role="toolbar" aria-label={m.planning_ribbon_aria()}>
          {#if layout !== "month"}
            <button type="button" class="btn btn-tonal btn-sm btn-icon" aria-label={m.cal_prev()} onclick={() => step(-1)}><Papicon icon="chevron-left" size={16} /></button>
            <button type="button" class="btn btn-tonal btn-sm btn-icon" aria-label={m.cal_next()} onclick={() => step(1)}><Papicon icon="chevron-right" size={16} /></button>
            <div class="relative">
              <button type="button" class="pl-period" aria-haspopup="dialog" aria-expanded={pickerOpen} onclick={() => (pickerOpen = !pickerOpen)}>
                {periodLabel}<Papicon icon="chevron-down" size={14} />
              </button>
              {#if pickerOpen}
                <button type="button" class="pl-shade" aria-label={m.planning_close_aria()} onclick={() => (pickerOpen = false)}></button>
                <div class="pl-pop"><DatePicker date={calendarCurrentDate} onpick={goDate} onclose={() => (pickerOpen = false)} /></div>
              {/if}
            </div>
            {#if awayFromToday}
              <Button size="sm" variant="secondary" onclick={() => goDate(new Date())}>{m.cal_today()}</Button>
            {/if}
          {/if}
          <div class="ml-auto flex shrink-0 items-center gap-2">
            <SlidingTabs label={m.planning_view_aria()} options={layoutOptions} value={layout} onchange={setLayout} />
            <div class="pl-tools">
            <span class="flex" bind:this={displayAnchor}>
              <Button size="sm" variant="ghost" icon="eye" aria-label={m.planning_display()} title={m.planning_display()} aria-pressed={leftPaneOpen} onclick={() => (leftPaneOpen = !leftPaneOpen)}><span class="pl-lbl">{m.planning_display()}</span></Button>
            </span>
            <Button size="sm" variant="ghost" icon="share" aria-label={m.planning_share()} title={m.planning_share()} onclick={() => (shareOpen = true)}><span class="pl-lbl">{m.planning_share()}</span></Button>
            {#if searchOpen || searchQuery}
              <div class="pl-search pl-search--has">
                <Papicon icon="search" size={14} class="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none" />
                <!-- svelte-ignore a11y_autofocus -->
                <input type="search" autofocus class="input pl-8 py-1.5 text-body-sm rounded-full" bind:value={searchQuery} placeholder={m.planning_search_ph()} aria-label={m.planning_search_ph()} onblur={() => !searchQuery && (searchOpen = false)} onkeydown={(e) => e.key === "Escape" && ((searchQuery = ""), (searchOpen = false))} />
              </div>
            {:else}
              <Button size="sm" variant="ghost" icon="search" aria-label={m.planning_search_ph()} title={m.planning_search_ph()} onclick={() => (searchOpen = true)} />
            {/if}
              <Button variant="ghost" size="sm" icon="clipboard-list" aria-label={m.planning_my_day()} title={m.planning_my_day()} aria-pressed={myDayOpen} onclick={() => (myDayOpen = !myDayOpen)} />
            {#if settingsMenu.length > 0}
              <Menu items={settingsMenu} label={m.planning_more_actions()} icon="sliders-horizontal" />
            {/if}
            </div>
            <Button size="sm" variant="secondary" icon="calendar-days" onclick={() => (pollsOpen = true)}>{m.dpoll_open()}</Button>
            <Button size="sm" variant="secondary" icon="clock" onclick={() => (availOpen = true)}>{m.avail_open()}</Button>
            <Button size="sm" variant="primary" icon="plus" aria-label={m.planning_new_event()} title={m.planning_new_event()} onclick={() => openFullCreate()}>{m.planning_new_short()}</Button>
          </div>
        </div>

      {#if invite}
        <div class="px-3 pt-3">{@render meetingBanner(false)}</div>
      {/if}

      <div class="pl-body">
        <!-- ===== Volet gauche ===== -->
        {#if leftPaneOpen}
          <button type="button" class="pl-shade" aria-label={m.planning_close_aria()} onclick={() => (leftPaneOpen = false)}></button>
          <!-- L'enveloppe reste en place : sans elle, Svelte perd ses reperes quand le volet part dans <body>. -->
          <div>
            <aside class="pl-left pl-left--float" use:floatingPanel={{ anchor: displayAnchor, align: "start" }}>
              <!-- Borne a la place sous le bouton, pour ne pas remonter sur la barre. -->
              <div class="pl-left-scroll" style="max-height: calc(100dvh - {(displayAnchor?.getBoundingClientRect().bottom ?? 120) + 24}px)">{@render filterPane()}</div>
            </aside>
          </div>
        {/if}

        <!-- ===== Calendrier ===== -->
        <div class="pl-main">
          {#if loadError}
            <div class="m-3">{@render loadFailure()}</div>
          {/if}
          {#if searchQuery.trim()}
            <p
              class="px-4 py-1.5 text-2xs text-on-surface-variant border-b border-outline-variant"
            >
              {m.planning_search_results({
                count: calendarEvents.length,
                q: searchQuery.trim(),
              })}
            </p>
          {/if}
          {#if classic}
          <Calendar
            bind:view={calendarView}
            bind:currentDate={calendarCurrentDate}
            events={calendarEvents}
            selectedKey={eventKey(peek?.event)}
            {showWeekend}
            onRangeChange={handleRangeChange}
            onEventClick={handleEventClick}
            onSlotSelect={handleSlotSelect}
            onEventMove={handleEventMove}
            canMove={canMoveEvent}
            canResize={canResizeEvent}
          />
          {:else}
            {#key `${layout}:${weekStart}`}
              <div class="pl-view-body" in:fly={{ x: $prefersReducedMotion ? 0 : slide * 48, duration: $prefersReducedMotion ? 0 : 260 }}>
                {#if layout === "week"}
                  <WeekGrid
                    days={weekDays}
                    {blocks}
                    pending={phantoms}
                    highlight={litPending}
                    selectedKey={eventKey(peek?.event)}
                    draft={draftBlock}
                    {showWeekend}
                    onSelect={handleSlotSelect}
                    onOpen={openBlock}
                    onMove={moveBlock}
                    onDropTodo={(id, start) => scheduleTask(id, start)}
                    onRemove={removeBlock}
                    onOpenDay={(date) => { calendarCurrentDate = date; setLayout("team"); }}
                    onPending={pinPending}
                  />
                {:else if layout === "team"}
                  <div class="px-3 pt-3">
                    <SlidingTabs
                      stretch
                      stacked
                      label={m.planning_layout_team()}
                      options={weekDays.map((d) => ({ value: String(d.getDay()), label: d.toLocaleDateString(dateLocale(), { weekday: "short" }), sub: String(d.getDate()) }))}
                      value={String(calendarCurrentDate.getDay())}
                      onchange={(v) => (calendarCurrentDate = weekDays.find((d) => String(d.getDay()) === v) ?? calendarCurrentDate)}
                    />
                  </div>
                  <div class="flex-1 min-h-0 overflow-auto p-3">
                    <TeamDay
                      day={calendarCurrentDate}
                      people={teamPeople}
                      {blocks}
                      pending={phantoms}
                      highlight={litPending}
                      selectedKey={eventKey(peek?.event)}
                      onSelect={selectForPerson}
                      onOpen={openBlock}
                      onMove={moveInTeam}
                      onDropTodo={(id, start, _end, person) => scheduleTask(id, start, person)}
                      onRemove={removeBlock}
                      onPending={pinPending}
                    />
                  </div>
                {:else}
                  <div class="flex-1 min-h-0 overflow-auto p-3">
                    <PlanningList
                      days={weekDays}
                      {blocks}
                      pending={showPending ? requests : []}
                      people={teamPeople}
                      filter={listFilter}
                      onFilter={(v) => (listFilter = v)}
                      onAdd={addOnDay}
                      onOpen={openFromList}
                      onMoveDay={moveToDay}
                      onAnswer={answerFromList}
                      {answers}
                      onApprove={(id) => decidePending(id, "APPROVED")}
                      onRefuse={(id) => decidePending(id, "REJECTED")}
                      onDropTodo={(id, date) => { const start = new Date(date); start.setHours(9, 0, 0, 0); scheduleTask(id, start); }}
                      onRemove={removeBlock}
                    />
                  </div>
                {/if}
              </div>
            {/key}
          {/if}
        </div>

        <!-- ===== Volet droit : a traiter ou ma journee, au meme endroit ===== -->
        <aside class="pl-side" class:pl-side--open={myDayOpen}>
          <div class="pl-side-head items-center gap-1 p-3 pb-2">
            <div class="flex-1 min-w-0">
              <SlidingTabs
                stretch
                label={m.planning_side_aria()}
                options={[{ value: "todo", label: m.planning_side_todo() }, { value: "day", label: m.planning_my_day() }]}
                value={myDayOpen ? "day" : "todo"}
                onchange={(v) => (myDayOpen = v === "day")}
              />
            </div>
            {#if myDayOpen}
              <span class="pl-narrow-only">
                <Button variant="ghost" size="sm" icon="x" aria-label={m.planning_close_aria()} onclick={() => (myDayOpen = false)} />
              </span>
            {/if}
          </div>
          {#if myDayOpen}
            <div class="flex items-center justify-between gap-2 px-4">
              <p class="text-2xs text-on-surface-variant">{myDaySubtitle}</p>
              <Button variant="ghost" size="sm" icon="copy" aria-label={m.planning_recap_copy()} title={m.planning_recap_copy()} onclick={copyDailyRecap} />
            </div>
            {@render myDayContent()}
          {:else}
            <div class="flex-1 min-h-0 overflow-y-auto px-3 pb-3">
            <SidePanel
              {todos}
              canAdd={!!myStaffRecord}
              onAdd={addTodo}
              onOpenTodo={openTodo}
              {requests}
              highlight={litPending}
              pinned={pinnedPending}
              onHover={(id) => (hoverPending = id)}
              onPin={pinPending}
              onApprove={(id) => decidePending(id, "APPROVED")}
              onRefuse={(id) => decidePending(id, "REJECTED")}
              zone={dropZone}
              {arrivedId}
            />
            </div>
          {/if}
        </aside>
      </div>
      {/if}
    </div>
  {/if}
</ModulePage>

<ShareDialog
  bind:open={shareOpen}
  weekLabel={periodLabel}
  {blocks}
  days={weekDays}
  onSubscribe={subscribe}
  onPoster={() => { shareOpen = false; posterOpen = true; }}
  onCopyRecap={copyDailyRecap}
  onExport={exportAbsencesAndNotes}
/>
<UndoToast />

{#if $isPhone}
  <BottomSheet open={myDayOpen} title={m.planning_my_day()} subtitle={myDaySubtitle} onclose={() => (myDayOpen = false)}>
    {#snippet header()}
      <Button variant="ghost" icon="copy" class="!min-h-11 !min-w-11" aria-label={m.planning_recap_copy()} onclick={copyDailyRecap} />
    {/snippet}
    <div class="pl-sheet-day">{@render myDayContent()}</div>
  </BottomSheet>
{/if}

<!-- ===== Bulle de creation rapide ===== -->
<AnchoredPopover
  anchor={quickAnchor}
  onClose={() => (quickAnchor = null)}
  label={m.planning_new_event()}
  width={400}
  swallowOutside
>
  <form class="p-4 space-y-3" onsubmit={handleCreateItem}>
    <FilterPills
      label={m.planning_type_aria()}
      options={typeOptions}
      value={createType}
      onchange={(v) => {
        createType = v;
        formError = "";
      }}
    />
    {#if createType === "absence"}
      <input
        class="input text-base font-semibold"
        bind:value={formDescription}
        placeholder={m.planning_quick_reason_ph()}
        aria-label={m.planning_quick_reason_ph()}
      />
      {#if superiors.length === 0}
        <Callout variant="warning">{m.planning_superior_none()}</Callout>
      {:else}
        <select
          class="input text-body-sm"
          bind:value={formSuperiorId}
          aria-label={m.planning_superior_ph()}
        >
          <option value="">{m.planning_superior_ph()}</option>
          {#each superiors as s (s.userId)}
            <option value={s.userId}>{superiorLabel(s)}</option>
          {/each}
        </select>
      {/if}
    {:else}
      <input
        class="input text-base font-semibold"
        bind:value={formTitle}
        placeholder={m.planning_title_ph()}
        aria-label={m.planning_title_ph()}
      />
    {/if}
    {@render dateFields(true)}
    {@render availability()}
    {#if formError}
      <Callout variant="danger">{formError}</Callout>
    {/if}
    <div class="flex items-center justify-between gap-2 pt-1">
      <Button variant="ghost" size="sm" onclick={expandQuickCreate}
        >{m.planning_quick_more()}</Button
      >
      <Button variant="primary" size="sm" type="submit"
        >{m.common_save()}</Button
      >
    </div>
  </form>
</AnchoredPopover>

<!-- ===== Apercu d'un element ===== -->
<AnchoredPopover
  anchor={peek?.anchor ?? null}
  onClose={() => (peek = null)}
  label={peek?.event.title ?? ""}
  width={360}
>
  {#if peek}
    {@const event = peek.event}
    {@const raw = event.raw!}
    {@const type = event.type as PlanningType}
    {@const readOnly =
      isServerKind(type) || type === "voice" || type === "coverage"}
    <div class="pl-peek" style="--evt: {event.color ?? EVENT_TYPE_COLOR[type]}">
      <div class="flex items-center justify-end gap-0.5 px-2 pt-2">
        {#if !readOnly}
          <Button
            variant="secondary"
            size="sm"
            class="mr-auto ml-2 !rounded-full"
            iconRight="arrow-right"
            onclick={() => openDetail(event)}>{m.planning_peek_open()}</Button
          >
        {/if}
        {#if canOpenEdit(type)}
          <Button
            variant="ghost"
            size="sm"
            icon="edit-2"
            aria-label={m.planning_detail_edit()}
            title={m.planning_detail_edit()}
            onclick={() => openEdit(type as "meeting" | "call", raw)}
          />
        {/if}
        {#if !readOnly}
          <Button
            variant="ghost"
            size="sm"
            icon="trash-2"
            aria-label={m.planning_detail_delete()}
            title={m.planning_detail_delete()}
            onclick={() => deleteItem(event)}
          />
        {/if}
        <Button
          variant="ghost"
          size="sm"
          icon="x"
          aria-label={m.planning_close_aria()}
          onclick={() => (peek = null)}
        />
      </div>
      <div class="px-4 pb-4 space-y-3">
        <div class="flex gap-3">
          {#if type === "task"}
            {@render doneCheck(raw)}
          {:else}
            <span class="pl-peek__square" aria-hidden="true"></span>
          {/if}
          <div class="min-w-0 flex-1">
            {@render titleField(type, raw, event.title, "text-base")}
            <p class="text-body-sm text-on-surface-variant">
              {formatSpan(event.start, event.end, type)}
              {#if !INSTANT_TYPES.includes(type) && formatDuration(event.start, event.end)}
                <span class="whitespace-nowrap"
                  >· {formatDuration(event.start, event.end)}</span
                >
              {/if}
            </p>
          </div>
        </div>

        {#if type === "meeting"}
          {@const stats = getAttendanceStats(raw)}
          <div class="flex flex-wrap items-center gap-2">
            <span class="badge {MEETING_BADGE[raw.status] ?? 'badge-neutral'}"
              >{formatStatus(raw.status)}</span
            >
            {#if raw.presences?.length > 0}
              <span class="text-2xs text-on-surface-variant"
                >{m.planning_presences_summary(stats)}</span
              >
            {/if}
          </div>
          {@render rsvp(raw)}
          {#if canModerateMeetings && raw.status === "SCHEDULED"}
            <Button
              size="sm"
              icon="play"
              onclick={() => updateMeetingStatus(raw.id, "IN_PROGRESS")}
              >{m.meetings_start_btn()}</Button
            >
          {:else if canModerateMeetings && raw.status === "IN_PROGRESS"}
            <Button
              size="sm"
              icon="check"
              onclick={() => updateMeetingStatus(raw.id, "COMPLETED")}
              >{m.meetings_finish_btn()}</Button
            >
          {/if}
        {:else if type === "call"}
          <p
            class="flex items-center gap-2 text-body-sm text-on-surface-variant"
          >
            <Papicon icon="headphones" size={14} />
            {raw.channelMode === "CREATE_NEW"
              ? m.planning_channel_temp()
              : m.planning_channel_existing()}
            {#if raw.invitees?.length}· {m.planning_invitees_count({
                count: raw.invitees.length,
              })}{/if}
          </p>
        {:else if type === "task"}
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="badge {raw.priority === 'HIGH'
                ? 'badge-danger'
                : raw.priority === 'MEDIUM'
                  ? 'badge-warning'
                  : 'badge-neutral'}"
              >{PRIORITY_LABEL[raw.priority]?.() ?? raw.priority}</span
            >
            <span
              class="badge {raw.status === 'COMPLETED'
                ? 'badge-success'
                : 'badge-info'}"
              >{TASK_STATUS_LABEL[raw.status]?.() ?? raw.status}</span
            >
            {#if raw.assignee}
              <span class="inline-flex items-center gap-1.5 text-body-sm"
                >{@render avatar(
                  raw.assignee.avatarUrl,
                  memberName(raw.assignee),
                  "w-5 h-5",
                )}
                {memberName(raw.assignee)}</span
              >
            {/if}
          </div>
          {@render durationStepper(raw)}
        {:else if type === "absence"}
          {@const status = ABSENCE_STATUS[raw.status]}
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center gap-1.5 text-body-sm font-medium text-on-surface"
            >
              {@render avatar(
                event.avatarUrl,
                event.staffName ?? "",
                "w-6 h-6",
              )}
              {event.staffName || m.planning_unknown_member()}
            </span>
            <span class="badge badge-neutral"
              >{raw.type || m.planning_absence_type_default()}</span
            >
            <span class="badge {status?.badge ?? 'badge-neutral'}"
              >{status?.label() ?? raw.status}</span
            >
          </div>
          {#if canDecideAbsence(raw)}
            <div class="flex gap-2">
              <Button
                size="sm"
                variant="primary"
                icon="check"
                onclick={() => decideAbsence(raw.id, "APPROVED")}
                >{m.planning_absence_approve()}</Button
              >
              <Button
                size="sm"
                variant="danger"
                icon="x"
                onclick={() => decideAbsence(raw.id, "REJECTED")}
                >{m.planning_absence_reject()}</Button
              >
            </div>
          {/if}
        {:else if type === "server_event"}
          {@const status = EVENT_STATUS_LABEL[String(raw.meta.status)]}
          <div
            class="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant"
          >
            {#if status}<span class="badge {status.badge}"
                >{status.label()}</span
              >{/if}
            {#if raw.meta.interested !== null}<span
                >{m.planning_event_interested({
                  count: Number(raw.meta.interested),
                })}</span
              >{/if}
          </div>
          {#if raw.meta.location || raw.meta.channelId}
            <p
              class="flex items-center gap-2 text-body-sm text-on-surface-variant"
            >
              <Papicon icon="map-pin" size={14} />
              {raw.meta.location ||
                `#${channelName(String(raw.meta.channelId))}`}
            </p>
          {/if}
        {:else if type === "giveaway"}
          <div
            class="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant"
          >
            <span
              class="badge {raw.meta.ended ? 'badge-success' : 'badge-info'}"
              >{raw.meta.ended
                ? m.planning_giveaway_ended()
                : m.planning_giveaway_ends()}</span
            >
            <span
              >{m.planning_giveaway_participants({
                count: Number(raw.meta.participants),
                winners: Number(raw.meta.winnerCount),
              })}</span
            >
          </div>
        {:else if type === "tournament"}
          {@const status = TOURNAMENT_STATUS[String(raw.meta.status) as keyof typeof TOURNAMENT_STATUS]}
          <div
            class="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant"
          >
            {#if status}<span class="badge border {status.cls}"
                >{status.label()}</span
              >{/if}
            <span
              >{m.planning_tournament_entrants({
                count: Number(raw.meta.entrants),
              })}</span
            >
          </div>
        {:else if type === "lottery"}
          <div
            class="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant"
          >
            <span
              class="badge {raw.meta.status === 'DRAWN'
                ? 'badge-success'
                : raw.meta.status === 'DRAFT'
                  ? 'badge-neutral'
                  : 'badge-info'}"
              >{raw.meta.status === "DRAWN"
                ? m.lot_status_drawn()
                : raw.meta.status === "DRAFT"
                  ? m.lot_status_draft()
                  : m.planning_giveaway_ends()}</span
            >
            <span
              >{m.planning_lottery_tickets({
                count: Number(raw.meta.tickets),
              })}</span
            >
          </div>
        {:else if type === "xp_boost"}
          <p
            class="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant"
          >
            <span class="badge badge-info"
              >{m.planning_xp_boost_title({ multiplier: formatBoostMultiplier(raw.meta.multiplier) })}</span
            >
            {#if raw.meta.channelId}<span
                >{m.planning_xp_boost_announced_in({
                  channel: channelName(String(raw.meta.channelId)),
                })}</span
              >{/if}
          </p>
        {:else if type === "schedule"}
          <p
            class="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant"
          >
            <span class="badge badge-neutral"
              >{SCHEDULE_TYPE_LABEL[String(raw.meta.taskType)]?.() ??
                raw.meta.taskType}</span
            >
            {#if raw.meta.channelId}<span
                >{m.planning_schedule_in_channel({
                  channel: channelName(String(raw.meta.channelId)),
                })}</span
              >{/if}
          </p>
        {:else if type === "testing_end"}
          <p class="text-body-sm text-on-surface-variant">
            {m.planning_testing_end_desc()}
            {#if raw.meta.targetGrade}· {m.planning_testing_target({
                grade: String(raw.meta.targetGrade),
              })}{/if}
          </p>
          {#if raw.meta.mentor}
            <p class="text-body-sm text-on-surface-variant">
              {m.planning_testing_mentor({ name: String(raw.meta.mentor) })}
            </p>
          {/if}
        {:else if type === "sanction_end"}
          <p
            class="flex flex-wrap items-center gap-2 text-body-sm text-on-surface-variant"
          >
            <span class="badge badge-danger"
              >{raw.meta.sanctionType === "TEMP_BAN"
                ? m.planning_sanction_tempban()
                : m.planning_sanction_timeout()}</span
            >
            <span>{m.planning_sanction_end_desc()}</span>
          </p>
        {:else if type === "voice"}
          <p
            class="flex items-center gap-2 text-body-sm text-on-surface-variant"
          >
            <Papicon icon="mic" size={14} />
            {raw.channelName ? `#${raw.channelName}` : m.planning_type_voice()}
            {#if !raw.leftAt}<span class="badge badge-success"
                >{m.planning_voice_live()}</span
              >{/if}
          </p>
        {:else if type === "coverage"}
          <p class="text-body-sm text-on-surface-variant">
            {m.planning_coverage_desc({ count: coverageThreshold })}
          </p>
          <ul class="flex flex-wrap gap-1.5">
            {#each raw.names as name (name)}
              <li class="pl-chip">{name}</li>
            {/each}
          </ul>
        {/if}

        {#if raw.description && type !== "absence"}
          <p
            class="text-body-sm text-on-surface-variant line-clamp-3 whitespace-pre-wrap"
          >
            {raw.description}
          </p>
        {/if}

        {#if type === "voice" || type === "coverage"}
          <!-- Calques deduits : rien a ouvrir ni a modifier. -->
        {:else if type === "reminder"}
          {@const repeatLabel = REMINDER_REPEAT_LABEL[String(raw.meta?.repeat)]}
          {#if repeatLabel}
            <p class="text-body-sm text-on-surface-variant">{repeatLabel()}</p>
          {/if}
          <p class="text-2xs text-on-surface-variant">{m.planning_reminder_private()}</p>
          <Button variant="ghost" size="sm" icon="trash"
            onclick={async () => { peek = null; await handleDeleteReminder(raw.id); }}
            >{m.planning_reminder_delete()}</Button>
        {:else if isServerKind(type)}
          <p class="text-2xs text-on-surface-variant">
            {m.planning_extra_readonly()}
          </p>
          <div class="flex flex-wrap gap-2">
            <Button size="sm" iconRight="arrow-right" href={raw.href}
              >{SERVER_LINK_LABEL[type]()}</Button
            >
            {#if raw.externalUrl}
              <Button
                variant="ghost"
                size="sm"
                icon="external-link"
                href={raw.externalUrl}
                target="_blank">{m.planning_extra_discord()}</Button
              >
            {/if}
          </div>
        {/if}
      </div>
    </div>
  {/if}
</AnchoredPopover>

<Modal bind:open={availOpen} title={m.avail_title()} size="lg">
  <Availability staff={allStaff} {myId} />
</Modal>

<Modal bind:open={pollsOpen} title={m.dpoll_title()} size="lg">
  <DatePolls staff={allStaff} {myId} canManage={canManageSettings} onChange={() => void loadData()} />
</Modal>


{#snippet timeStepper(
  label: string,
  value: string,
  lessAria: string,
  moreAria: string,
  onLess: () => void,
  onMore: () => void,
)}
  <div class="pl-stepper" role="group" aria-label={label}>
    <span class="pl-stepper__label">{label}</span>
    <button
      type="button"
      class="pl-stepper__btn"
      aria-label={lessAria}
      onclick={onLess}>−</button
    >
    <b class="pl-stepper__val">{value}</b>
    <button
      type="button"
      class="pl-stepper__btn"
      aria-label={moreAria}
      onclick={onMore}>+</button
    >
  </div>
{/snippet}

{#snippet createFormBody()}
  <form id="pl-create" class="space-y-3.5" onsubmit={handleCreateItem}>
    <SlidingTabs
      stretch
      stacked
      label={m.planning_type_aria()}
      options={creatableTypes.map((type) => ({
        value: type,
        label:
          type === "server_event"
            ? m.planning_tab_short_event()
            : type === "reminder"
              ? m.planning_tab_short_reminder()
              : TYPE_META[type].label(),
        title: TYPE_META[type].label(),
        icon: TYPE_META[type].icon,
      }))}
      value={createType}
      onchange={(v) => {
        createType = v;
        formError = "";
      }}
    />

    {#if createType !== "absence"}
      <input
        class="input text-base font-bold"
        bind:value={formTitle}
        placeholder={m.planning_title_ph()}
        aria-label={m.planning_title_ph()}
      />
    {/if}

    <div class="pl-form-days">
      <SlidingTabs
        stretch
        stacked
        label={m.pln_m_week_days()}
        options={formWeekDays.map((d) => ({
          value: String(d.getDay()),
          label: d
            .toLocaleDateString(dateLocale(), { weekday: "short" })
            .replace(".", ""),
          sub: String(d.getDate()),
        }))}
        value={String(selectedStartDate.getDay())}
        onchange={(v) => {
          const picked = formWeekDays.find((d) => String(d.getDay()) === v);
          if (picked) setFormDay(picked);
        }}
      />
    </div>

    <div
      class="grid gap-2.5 {createType !== 'task' && createType !== 'reminder'
        ? 'sm:grid-cols-2'
        : ''}"
    >
      {@render timeStepper(
        m.meetings_field_start_label(),
        formatClock(selectedStartDate),
        "- 30 min",
        "+ 30 min",
        () => shiftFormStart(-30),
        () => shiftFormStart(30),
      )}
      {#if createType !== "task" && createType !== "reminder"}
        {@render timeStepper(
          m.planning_duration(),
          formatDurationLabel(durationMinutes),
          "- 30 min",
          "+ 30 min",
          () => shiftFormDuration(-30),
          () => shiftFormDuration(30),
        )}
      {/if}
    </div>

    {#if timezoneStore.loaded && createType === "meeting"}
      <TimezoneHint
        bind:value={() => formTimezone, (zone) => applyFormTimezone(zone)}
      />
    {:else if timezoneStore.loaded && timezoneStore.differsFromBrowser}
      <p class="text-2xs text-on-surface-variant">
        {m.planning_datetime_hint_diff_short({
          server: timezoneStore.timezone,
        })}
      </p>
    {/if}

    {#if createType === "meeting" || createType === "call"}
      <div class="space-y-2">
        <div class="pl-form-repeat">
          <SlidingTabs
            stretch
            label={m.planning_repeat_aria()}
            options={[
              { value: "none", label: m.planning_repeat_none() },
              { value: "weekly", label: m.planning_repeat_weekly() },
              { value: "biweekly", label: m.planning_repeat_biweekly() },
              { value: "monthly", label: m.planning_repeat_monthly() },
            ]}
            value={formRepeat}
            onchange={(v) =>
              (formRepeat = v as "none" | "weekly" | "biweekly" | "monthly")}
          />
        </div>
        {#if formRepeat !== "none"}
          <label class="flex items-center gap-2 text-body-sm text-on-surface">
            <input
              type="number"
              class="input w-20 text-body-sm"
              min="2"
              max={MAX_REPEAT}
              bind:value={formRepeatCount}
            />
            {m.planning_repeat_times()}
          </label>
        {/if}
      </div>
    {/if}

    {#if createType === "reminder"}
      <div class="pl-form-repeat">
        <SlidingTabs
          stretch
          label={m.planning_repeat_aria()}
          options={[
            { value: "none", label: m.planning_repeat_none() },
            { value: "daily", label: m.planning_repeat_daily() },
            { value: "weekly", label: m.planning_repeat_weekly() },
            { value: "monthly", label: m.planning_repeat_monthly() },
          ]}
          value={formReminderRepeat}
          onchange={(v) => (formReminderRepeat = v as typeof formReminderRepeat)}
        />
      </div>
    {/if}

    {@render availability()}

    <textarea
      class="input resize-none"
      rows="3"
      bind:value={formDescription}
      aria-label={createType === "absence"
        ? m.planning_absence_reason_ph()
        : m.planning_description_ph()}
      placeholder={createType === "absence"
        ? m.planning_absence_reason_ph()
        : m.planning_description_ph()}></textarea>

    {#if createType === "absence"}
      <div class="grid gap-3 sm:grid-cols-2">
        <select
          class="input"
          bind:value={formAbsenceType}
          aria-label={m.planning_absence_type_default()}
        >
          <option value="Vacances">{m.planning_absence_type_holidays()}</option>
          <option value="Maladie">{m.planning_absence_type_sick()}</option>
          <option value="Examens">{m.planning_absence_type_exams()}</option>
          <option value="Autre">{m.planning_absence_type_other()}</option>
        </select>
        <SearchableSelect
          bind:value={formSuperiorId}
          options={superiorOptions}
          placeholder={m.planning_superior_ph()}
          showId={false}
          className="w-full"
        />
      </div>
      {#if superiors.length === 0}
        <Callout variant="warning">{m.planning_superior_none()}</Callout>
      {/if}
    {/if}

    {#if createType === "server_event"}
      <div class="relative">
        <Papicon
          icon="map-pin"
          size={14}
          class="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant pointer-events-none"
        />
        <input
          class="input pl-9"
          bind:value={formLocation}
          maxlength="100"
          placeholder={m.planning_location_ph()}
          aria-label={m.planning_location_ph()}
        />
      </div>
      <p class="text-2xs text-on-surface-variant">
        {m.planning_server_event_hint()}
      </p>
    {/if}

    {#if createType === "call"}
      <fieldset class="rounded-2xl border border-outline-variant p-4 space-y-3">
        <legend class="px-1 text-body-sm font-medium text-on-surface"
          >{m.planning_discord_config()}</legend
        >
        <div class="grid gap-3 sm:grid-cols-2">
          <select
            class="input"
            bind:value={formChannelMode}
            aria-label={m.planning_discord_config()}
          >
            <option value="CREATE_NEW">{m.planning_channel_temp()}</option>
            <option value="EXISTING">{m.planning_channel_existing()}</option>
          </select>
          {#if formChannelMode === "CREATE_NEW"}
            <select
              class="input"
              bind:value={formChannelType}
              aria-label={m.planning_channel_voice()}
            >
              <option value="VOICE">{m.planning_channel_voice()}</option>
              <option value="STAGE">{m.planning_channel_stage()}</option>
            </select>
          {:else}
            <SearchableSelect
              bind:value={formDiscordChannelId}
              options={[
                ...dashboardStore.state.discordVoiceChannels.map((c) => ({
                  id: c.id,
                  name: `🔊 ${c.name}`,
                })),
                ...dashboardStore.state.discordChannels.map((c) => ({
                  id: c.id,
                  name: channelDisplayName(c),
                })),
              ]}
              placeholder={m.planning_select_ph()}
              className="w-full"
            />
          {/if}
        </div>
        {#if formChannelMode === "CREATE_NEW"}
          <label
            class="flex items-center justify-between gap-3 text-body-sm text-on-surface"
          >
            {m.planning_auto_delete_empty()}
            <ToggleSwitch
              checked={formIsTempChannel}
              onToggle={(v: boolean) => (formIsTempChannel = v)}
            />
          </label>
        {/if}
        <div>
          <p class="text-body-sm font-medium text-on-surface mb-2">
            {m.planning_guests_staff()}
          </p>
          <div class="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
            {#each activeStaff.filter((s) => s.id !== myStaffRecord?.id) as staff (staff.id)}
              {@const on = formInviteeUserIds.includes(staff.id)}
              <button
                type="button"
                class="pl-chip {on ? 'pl-chip--active' : ''}"
                aria-pressed={on}
                onclick={() =>
                  (formInviteeUserIds = on
                    ? formInviteeUserIds.filter((id) => id !== staff.id)
                    : [...formInviteeUserIds, staff.id])}
              >
                {@render avatar(staff.avatarUrl, staff.username, "w-4 h-4")}
                {memberName(staff)}
              </button>
            {/each}
          </div>
        </div>
        <div>
          <p class="text-body-sm font-medium text-on-surface mb-2">
            {m.planning_guests_members()}
          </p>
          {#if formInviteeMemberIds.length > 0}
            <div class="flex flex-wrap gap-1.5 mb-2">
              {#each formInviteeMemberIds as memberId (memberId)}
                {@const member = selectedMembers.get(memberId)}
                {#if member}
                  <button
                    type="button"
                    class="pl-chip pl-chip--active"
                    onclick={() => toggleMemberInvitee(member)}
                    aria-label={m.d4_remove_item({ name: memberName(member) })}
                  >
                    {@render avatar(
                      member.avatarUrl,
                      memberName(member),
                      "w-4 h-4",
                    )}
                    {memberName(member)}
                    <Papicon icon="x" size={10} />
                  </button>
                {/if}
              {/each}
            </div>
          {/if}
          {@render memberSearch(
            memberSearchQuery,
            memberSearchLoading,
            memberSearchResults,
            handleMemberSearchInput,
            toggleMemberInvitee,
            formInviteeMemberIds,
          )}
        </div>
      </fieldset>
    {/if}

    {#if createType === "task"}
      <div class="grid gap-3 sm:grid-cols-2">
        <select
          class="input"
          bind:value={formPriority}
          aria-label={m.planning_priority_medium()}
        >
          <option value="LOW">{m.planning_priority_low()}</option>
          <option value="MEDIUM">{m.planning_priority_medium()}</option>
          <option value="HIGH">{m.planning_priority_high()}</option>
        </select>
        <SearchableSelect
          bind:value={formAssigneeId}
          options={activeStaff.map((s) => ({ id: s.id, name: memberName(s) }))}
          placeholder={m.planning_assign_ph()}
          showId={false}
          className="w-full"
        />
      </div>
    {/if}

    {#if formError}
      <Callout variant="danger">{formError}</Callout>
    {/if}
  </form>
{/snippet}

{#snippet createFormFooter()}
  <Button
    variant="ghost"
    class="!rounded-full"
    onclick={() => (creationModalOpen = false)}>{m.common_cancel()}</Button
  >
  <Button variant="primary" type="submit" form="pl-create" class="!rounded-full"
    >{m.common_save()}</Button
  >
{/snippet}

<!-- ===== Creation complete ===== -->
{#if $isPhone}
  <BottomSheet
    open={creationModalOpen}
    title={m.planning_new_event()}
    subtitle={createFormSubtitle}
    onclose={() => (creationModalOpen = false)}
  >
    {@render createFormBody()}
    {#snippet footer()}
      <div class="pl-sheet-footer">{@render createFormFooter()}</div>
    {/snippet}
  </BottomSheet>
{:else}
  <Modal
    bind:open={creationModalOpen}
    title={m.planning_new_event()}
    subtitle={createFormSubtitle}
    size="lg"
  >
    {@render createFormBody()}
    {#snippet footer()}{@render createFormFooter()}{/snippet}
  </Modal>
{/if}

{#snippet durationStepper(raw: PlanningItem)}
  {#if raw.dueDate}
    {@render timeStepper(
      m.planning_duration(),
      formatDurationLabel(raw.durationMinutes ?? 60),
      m.planning_shift_earlier({ step: stepLabel(shiftStep) }),
      m.planning_shift_later({ step: stepLabel(shiftStep) }),
      () => resizeTask(raw, -1),
      () => resizeTask(raw, 1),
    )}
  {/if}
{/snippet}

{#snippet doneCheck(task: PlanningItem)}
  {@const label =
    task.status === "COMPLETED"
      ? m.planning_task_mark_todo()
      : m.planning_task_mark_done()}
  <input
    type="checkbox"
    class="pl-check pl-check--title"
    checked={task.status === "COMPLETED"}
    aria-label={label}
    title={label}
    onchange={() => toggleTaskCompletion(task)}
  />
{/snippet}

{#snippet titleField(type: PlanningType, raw: PlanningItem, title: string, size: string)}
  {#if canEditTitle(type)}
    <input
      class="pl-inline {size} font-semibold"
      value={raw.title}
      required
      aria-label={m.meetings_field_title_label()}
      use:autosave={(v) =>
        saveField(type as "task" | "meeting" | "call", raw.id, { title: v.trim() })}
    />
  {:else}
    <h3 class="{size} font-semibold text-on-surface wrap-break-word">{title}</h3>
  {/if}
{/snippet}

<!-- ===== Fiche complete ===== -->
<Modal
  open={detailModalOpen && !!currentItemDetail}
  onClose={() => (detailModalOpen = false)}
  title={currentItemDetail ? (TYPE_META[currentItemDetail.type as PlanningType]?.label() ?? "") : ""}
  size="md"
>
  {#if currentItemDetail}
    {@const detail = currentItemDetail}
    {@const raw = detail.raw!}
    {@const type = detail.type as PlanningType}
    <div class="space-y-4">
      <div class="flex gap-3" style="--evt: {detail.color ?? EVENT_TYPE_COLOR[type]}">
        {#if type === "task"}
          {@render doneCheck(raw)}
        {:else}
          <span class="pl-peek__square" aria-hidden="true"></span>
        {/if}
        <div class="min-w-0 flex-1">
          {@render titleField(type, raw, detail.title, "text-lg")}
          <p class="text-body-sm text-on-surface-variant">
            {formatSpan(detail.start, detail.end, type)}
          </p>
        </div>
      </div>

      {#if type === "task"}
        <textarea
          class="pl-inline pl-inline--area text-body-sm"
          rows="3"
          value={raw.description ?? ""}
          placeholder={m.planning_description_ph()}
          aria-label={m.planning_task_description()}
          use:autosave={(v) =>
            saveField("task", raw.id, { description: v.trim() || null })}
        ></textarea>
        <div class="grid gap-2.5 sm:grid-cols-2">
          <input
            type="datetime-local"
            class="input text-body-sm"
            value={raw.dueDate ? formatLocal(new Date(raw.dueDate)) : ""}
            aria-label={m.planning_reminder_datetime()}
            use:autosave={(v) =>
              saveField("task", raw.id, {
                dueDate: v ? parseLocal(v).toISOString() : null,
              })}
          />
          {@render durationStepper(raw)}
          <select
            class="input text-body-sm"
            value={raw.priority}
            aria-label={m.planning_priority_medium()}
            use:autosave={(v) => saveField("task", raw.id, { priority: v })}
          >
            <option value="LOW">{m.planning_priority_low()}</option>
            <option value="MEDIUM">{m.planning_priority_medium()}</option>
            <option value="HIGH">{m.planning_priority_high()}</option>
          </select>
          <select
            class="input text-body-sm"
            value={raw.assigneeId ?? ""}
            aria-label={m.planning_assign_ph()}
            use:autosave={(v) => saveField("task", raw.id, { assigneeId: v })}
          >
            <option value="" disabled>{m.planning_assign_ph()}</option>
            {#if raw.assigneeId && !activeStaff.some((s) => s.id === raw.assigneeId)}
              <option value={raw.assigneeId}>{memberName(raw.assignee)}</option>
            {/if}
            {#each activeStaff as s (s.id)}
              <option value={s.id}>{memberName(s)}</option>
            {/each}
          </select>
        </div>
      {:else if raw.description || raw.reason}
        {#if type === "meeting"}
          {@const preview = toPreviewMarkdown(raw.description || "", {
            mentions: false,
          })}
          <DiscordScope
            class="planning-discord-preview"
            entities={preview.entities}
          >
            <Markdown content={preview.markdown} />
          </DiscordScope>
        {:else}
          <p
            class="p-3 bg-surface-container rounded-lg text-body-sm text-on-surface whitespace-pre-wrap wrap-break-word"
          >
            {raw.description || raw.reason}
          </p>
        {/if}
      {/if}

      {#if type === "meeting"}
        {@const stats = getAttendanceStats(raw)}
        {#if $isPhone}{@render rsvp(raw)}{/if}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="badge {MEETING_BADGE[raw.status] ?? 'badge-neutral'}"
            >{formatStatus(raw.status)}</span
          >
          {#if canModerateMeetings && raw.status === "SCHEDULED"}
            <Button
              size="sm"
              icon="play"
              onclick={() => updateMeetingStatus(raw.id, "IN_PROGRESS")}
              >{m.meetings_start_btn()}</Button
            >
          {:else if canModerateMeetings && raw.status === "IN_PROGRESS"}
            <Button
              size="sm"
              icon="check"
              onclick={() => updateMeetingStatus(raw.id, "COMPLETED")}
              >{m.meetings_finish_btn()}</Button
            >
          {/if}
        </div>
        <dl class="grid grid-cols-3 gap-2 text-center">
          <div class="rounded-lg bg-surface-container p-2">
            <dt class="text-2xs text-on-surface-variant">
              {m.meetings_stat_present()}
            </dt>
            <dd class="text-base font-semibold text-success">
              {stats.present}
            </dd>
          </div>
          <div class="rounded-lg bg-surface-container p-2">
            <dt class="text-2xs text-on-surface-variant">
              {m.meetings_stat_excused()}
            </dt>
            <dd class="text-base font-semibold text-warning">
              {stats.excused}
            </dd>
          </div>
          <div class="rounded-lg bg-surface-container p-2">
            <dt class="text-2xs text-on-surface-variant">
              {m.meetings_stat_absent()}
            </dt>
            <dd class="text-base font-semibold text-error">{stats.absent}</dd>
          </div>
        </dl>
        {#if raw.presences?.length > 0}
          <div>
            <h4 class="pl-left-title mb-1">
              {m.meetings_presence_list_title()}
            </h4>
            <ul
              class="max-h-56 overflow-y-auto divide-y divide-outline-variant"
            >
              {#each raw.presences as presence (presence.id ?? presence.staffUserId)}
                <li class="flex items-center gap-2.5 py-2">
                  <button
                    type="button"
                    class="flex items-center gap-2.5 min-w-0 flex-1 text-left enabled:hover:text-primary"
                    disabled={!memberCaseModal.canOpen}
                    onclick={() =>
                      memberCaseModal.show(
                        presence.staffUserId,
                        memberName(presence.staffMember),
                      )}
                  >
                    {@render avatar(
                      presence.staffMember?.avatarUrl,
                      memberName(presence.staffMember),
                      "w-7 h-7",
                    )}
                    <span class="min-w-0">
                      <span class="block truncate text-body-sm font-medium"
                        >{memberName(presence.staffMember)}</span
                      >
                      {#if presence.note}
                        <span
                          class="block truncate text-2xs text-on-surface-variant"
                          title={presence.note}>{presence.note}</span
                        >
                      {/if}
                    </span>
                  </button>
                  <span
                    class="badge {MEETING_BADGE[presence.status] ??
                      'badge-neutral'}">{formatStatus(presence.status)}</span
                  >
                </li>
              {/each}
            </ul>
          </div>
        {/if}
      {/if}

      {#if type === "call"}
        <p class="flex items-center gap-2 text-body-sm text-on-surface-variant">
          <Papicon icon="headphones" size={14} />
          {raw.channelMode === "CREATE_NEW"
            ? m.planning_channel_temp()
            : m.planning_channel_existing()}
        </p>
        {#if raw.invitees?.length > 0}
          <div class="flex flex-wrap gap-1.5">
            {#each raw.invitees as invitee, i (invitee.id ?? i)}
              <span class="pl-chip"
                >{@render avatar(
                  invitee.staffMember?.avatarUrl,
                  memberName(invitee.staffMember),
                  "w-4 h-4",
                )}
                {memberName(invitee.staffMember)}</span
              >
            {/each}
          </div>
        {/if}
      {/if}

      {#if type === "task"}
        <DoingListPin module="tasks" sourceId={raw.id} />
      {/if}

      {#if type === "absence"}
        {@const status = ABSENCE_STATUS[raw.status]}
        <div class="flex flex-wrap items-center gap-2">
          <span
            class="inline-flex items-center gap-2 text-body-sm font-medium text-on-surface"
          >
            {@render avatar(
              detail.avatarUrl,
              detail.staffName || "",
              "w-7 h-7",
            )}
            {detail.staffName || m.planning_unknown_member()}
          </span>
          <span class="badge badge-neutral"
            >{raw.type || m.planning_absence_type_default()}</span
          >
          <span class="badge {status?.badge ?? 'badge-neutral'}"
            >{status?.label() ?? raw.status}</span
          >
        </div>
        {#if canDecideAbsence(raw)}
          <div class="flex gap-2">
            <Button
              size="sm"
              variant="primary"
              icon="check"
              onclick={() => decideAbsence(raw.id, "APPROVED")}
              >{m.planning_absence_approve()}</Button
            >
            <Button
              size="sm"
              variant="danger"
              icon="x"
              onclick={() => decideAbsence(raw.id, "REJECTED")}
              >{m.planning_absence_reject()}</Button
            >
          </div>
        {/if}
      {/if}

      {#if type !== "absence"}
        <section class="border-t border-outline-variant pt-4 space-y-3">
          <div class="flex items-center justify-between gap-2">
            <h4
              class="flex items-center gap-1.5 text-body-sm font-semibold text-on-surface"
            >
              <Papicon icon="bell" size={14} />
              {m.planning_reminders_title({ count: raw.reminders?.length || 0 })}
            </h4>
            <Button
              variant="ghost"
              size="sm"
              icon={reminderFormOpen ? "x" : "plus"}
              aria-expanded={reminderFormOpen}
              onclick={() => (reminderFormOpen = !reminderFormOpen)}
              >{reminderFormOpen
                ? m.common_cancel()
                : m.planning_schedule_reminder()}</Button
            >
          </div>
          {#if raw.reminders?.length > 0}
            <ul class="space-y-1.5 max-h-36 overflow-y-auto">
              {#each raw.reminders as reminder (reminder.id)}
                <li
                  class="flex items-center gap-2 rounded-lg bg-surface-container px-3 py-2"
                >
                  <div class="flex-1 min-w-0">
                    <p class="truncate text-body-sm text-on-surface">
                      {reminder.message}
                    </p>
                    <p class="text-2xs text-on-surface-variant">
                      {m.planning_reminder_at({
                        date: new Date(reminder.targetTime).toLocaleString(
                          dateLocale(),
                          {
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          },
                        ),
                      })}
                      <span
                        class={reminder.fired ? "text-success" : "text-warning"}
                        >{reminder.fired
                          ? m.planning_reminder_sent()
                          : m.planning_reminder_scheduled()}</span
                      >
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon="trash-2"
                    aria-label={m.planning_reminder_delete_tooltip()}
                    onclick={() => handleDeleteReminder(reminder.id)}
                  />
                </li>
              {/each}
            </ul>
          {:else if !reminderFormOpen}
            <p class="text-2xs text-on-surface-variant">
              {m.planning_no_reminder()}
            </p>
          {/if}
          {#if reminderFormOpen}
            <form class="space-y-2.5" onsubmit={handleAddReminder}>
              <input
                class="input text-body-sm"
                bind:value={newReminderMessage}
                placeholder={m.planning_reminder_note_ph()}
                aria-label={m.planning_reminder_note_ph()}
              />
              <div class="grid gap-2.5 sm:grid-cols-2">
                <input
                  type="datetime-local"
                  class="input text-body-sm"
                  bind:value={newReminderTime}
                  aria-label={m.planning_reminder_datetime()}
                />
                <select
                  class="input text-body-sm"
                  bind:value={newReminderChannel}
                  aria-label={m.planning_reminder_channel()}
                >
                  <option value="DM">{m.planning_reminder_channel_dm()}</option>
                  <option value="CURRENT"
                    >{m.planning_reminder_channel_current()}</option
                  >
                </select>
              </div>
              {#if timezoneStore.loaded && timezoneStore.differsFromBrowser}
                <p class="text-2xs text-on-surface-variant">
                  {m.planning_datetime_hint_diff_short({
                    server: timezoneStore.timezone,
                  })}
                </p>
              {/if}
              <div class="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  icon="plus"
                  disabled={!newReminderTime || !newReminderMessage.trim()}
                  disabledReason={m.planning_reminder_required()}
                  >{m.planning_reminder_add()}</Button
                >
              </div>
            </form>
          {/if}
        </section>
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    <Button
      variant="ghost"
      icon="trash-2"
      class="mr-auto text-error"
      onclick={() => currentItemDetail && deleteItem(currentItemDetail)}
      >{m.planning_detail_delete()}</Button
    >
    {#if $isPhone && currentItemDetail?.type === "task" && currentItemDetail.raw?.dueDate && removalOf(currentItemDetail) === "back"}
      <Button
        icon="undo"
        onclick={() => {
          const key = eventKey(currentItemDetail)!;
          detailModalOpen = false;
          removeBlock(key);
        }}>{m.pln_m_back_to_todo()}</Button
      >
    {/if}
    {#if currentItemDetail && canOpenEdit(currentItemDetail.type)}
      <Button
        icon="edit-2"
        onclick={() =>
          openEdit(
            currentItemDetail!.type as "meeting" | "call",
            currentItemDetail!.raw!,
          )}>{m.planning_detail_edit()}</Button
      >
    {/if}
  {/snippet}
</Modal>

<!-- ===== Abonnement iCal ===== -->
<Modal
  bind:open={icalOpen}
  title={m.planning_ical_title()}
  subtitle={m.planning_ical_subtitle()}
>
  <div class="space-y-4">
    <div class="flex items-center gap-2">
      <code
        class="flex-1 min-w-0 truncate bg-surface-container rounded-lg px-3 py-2 text-2xs font-mono text-on-surface select-all"
        >{icalUrl}</code
      >
      <Button icon="content_copy" onclick={copyIcal}
        >{m.recruit_copy_btn()}</Button
      >
    </div>
    <ul class="space-y-2 text-body-sm text-on-surface-variant">
      <li>
        <strong class="text-on-surface">Google Agenda</strong> · {m.planning_ical_google()}
      </li>
      <li>
        <strong class="text-on-surface">Outlook</strong> · {m.planning_ical_outlook()}
      </li>
      <li>
        <strong class="text-on-surface">iPhone</strong> · {m.planning_ical_iphone()}
      </li>
    </ul>
    <Callout variant="warning">{m.planning_ical_private()}</Callout>
  </div>
  {#snippet footer()}
    <Button variant="primary" onclick={() => (icalOpen = false)}
      >{m.planning_detail_close()}</Button
    >
  {/snippet}
</Modal>

<!-- ===== Qui peut creer des appels ===== -->
<Modal bind:open={permissionModalOpen} title={m.planning_call_perms_tooltip()}>
  <div class="space-y-4">
    <FilterPills
      label={m.planning_call_perms_tooltip()}
      options={[
        { value: "EVERYONE", label: m.planning_perm_everyone() },
        { value: "RESTRICTED", label: m.planning_perm_restricted() },
      ]}
      value={permMode}
      onchange={(v) => (permMode = v as typeof permMode)}
    />
    {#if permMode === "RESTRICTED"}
      <div>
        <p class="text-body-sm font-medium text-on-surface mb-2">
          {m.planning_perm_roles()}
        </p>
        {#if (dashboardStore.state.discordRoles || []).length === 0}
          <p class="text-2xs text-on-surface-variant">
            {m.planning_perm_no_roles()}
          </p>
        {:else}
          <div class="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
            {#each dashboardStore.state.discordRoles as role (role.id)}
              <button
                type="button"
                class="pl-chip {permRoleIds.includes(role.id)
                  ? 'pl-chip--active'
                  : ''}"
                aria-pressed={permRoleIds.includes(role.id)}
                onclick={() => togglePermRole(role.id)}>@{role.name}</button
              >
            {/each}
          </div>
        {/if}
      </div>
      <div>
        <p class="text-body-sm font-medium text-on-surface mb-2">
          {m.planning_perm_members()}
        </p>
        {#if permUserIds.length > 0}
          <div class="flex flex-wrap gap-1.5 mb-2">
            {#each permUserIds as uid (uid)}
              {@const u = permSelectedUsersMap.get(uid)}
              <button
                type="button"
                class="pl-chip pl-chip--active"
                onclick={() => togglePermUser({ id: uid, ...(u || {}) })}
                aria-label={m.d4_remove_item({ name: u ? memberName(u) : uid })}
              >
                {#if u}{@render avatar(
                    u.avatarUrl,
                    memberName(u),
                    "w-4 h-4",
                  )}{/if}
                {u ? memberName(u) : uid}
                <Papicon icon="x" size={10} />
              </button>
            {/each}
          </div>
        {/if}
        {@render memberSearch(
          permMemberSearchQuery,
          permMemberSearchLoading,
          permMemberSearchResults,
          handlePermMemberSearchInput,
          togglePermUser,
          permUserIds,
        )}
      </div>
    {:else}
      <p class="text-body-sm text-on-surface-variant">
        {m.planning_perm_everyone_hint()}
      </p>
    {/if}
    {#if permError}
      <Callout variant="danger">{permError}</Callout>
    {/if}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (permissionModalOpen = false)}
      >{m.common_cancel()}</Button
    >
    <Button
      variant="primary"
      loading={permSaving}
      onclick={savePermissionConfig}>{m.common_save()}</Button
    >
  {/snippet}
</Modal>

<!-- ===== Suppression d'une reunion ===== -->
<Modal
  bind:open={meetingDeleteModalOpen}
  title={m.meetings_delete_modal_title()}
  subtitle={m.meetings_delete_modal_subtitle()}
>
  <div class="space-y-3">
    <p class="text-body-sm text-on-surface-variant">
      {m.meetings_delete_question()}
    </p>
    {#each [{ label: m.meetings_delete_event_label(), desc: m.meetings_delete_event_desc(), get: () => deleteDiscordEvent, set: (v: boolean) => (deleteDiscordEvent = v) }, { label: m.meetings_delete_message_label(), desc: m.meetings_delete_message_desc(), get: () => deleteDiscordMessage, set: (v: boolean) => (deleteDiscordMessage = v) }, { label: m.meetings_delete_notif_label(), desc: m.meetings_delete_notif_desc(), get: () => deleteDiscordNotification, set: (v: boolean) => (deleteDiscordNotification = v) }] as option, i (i)}
      <label
        class="flex items-start gap-3 p-3 rounded-lg border border-outline-variant cursor-pointer hover:bg-surface-container"
      >
        <input
          type="checkbox"
          class="mt-0.5"
          checked={option.get()}
          onchange={(e) => option.set((e.target as HTMLInputElement).checked)}
        />
        <span>
          <span class="block text-body-sm font-medium text-on-surface"
            >{option.label}</span
          >
          <span class="block text-2xs text-on-surface-variant"
            >{option.desc}</span
          >
        </span>
      </label>
    {/each}
  </div>
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (meetingDeleteModalOpen = false)}
      >{m.common_cancel()}</Button
    >
    <Button variant="danger" onclick={confirmDeleteMeeting}
      >{m.planning_detail_delete()}</Button
    >
  {/snippet}
</Modal>

<!-- ===== Edition d'une reunion ou d'un appel ===== -->
{#snippet editMeetingBody()}
  <form
    id="pl-edit-meeting"
    class="space-y-3.5"
    onsubmit={(e) => {
      e.preventDefault();
      void saveEdit();
    }}
  >
    <Field label={m.meetings_field_title_label()} required>
      {#snippet children(id, describedBy)}
        <input
          {id}
          aria-describedby={describedBy}
          class="input text-base font-bold"
          bind:value={editMeetingTitle}
          placeholder={m.meetings_field_title_ph()}
        />
      {/snippet}
    </Field>
    <input
      type="datetime-local"
      class="input text-body-sm"
      value={editMeetingDate}
      aria-label={m.meetings_field_start_label()}
      onchange={(e) => {
        const v = e.currentTarget.value;
        if (v) setEditStart(parseLocal(v));
      }}
    />
    <div class="grid gap-2.5 sm:grid-cols-2">
      {@render timeStepper(
        m.meetings_field_start_label(),
        formatClock(editStartObj),
        "- 30 min",
        "+ 30 min",
        () => setEditStart(new Date(editStartObj.getTime() - 30 * 60000)),
        () => setEditStart(new Date(editStartObj.getTime() + 30 * 60000)),
      )}
      {#if editType === "meeting"}
        {@render timeStepper(
          m.planning_duration(),
          formatDurationLabel(editDurationMinutes),
          "- 30 min",
          "+ 30 min",
          () => shiftEditDuration(-30),
          () => shiftEditDuration(30),
        )}
      {/if}
    </div>
    {#if editType === "meeting"}
      {#if timezoneStore.loaded}
        <TimezoneHint bind:value={editMeetingTimezone} />
      {/if}
      <DiscordMarkdownEditor
        id="edit-meeting-desc"
        bind:value={editMeetingDesc}
        label={m.meetings_field_agenda_label()}
        placeholder={m.meetings_field_agenda_ph()}
        rows={$isPhone ? 5 : 8}
        agendaMode={true}
        disabled={savingMeetingEdit}
      />
    {:else}
      <textarea
        class="input resize-none"
        rows="4"
        bind:value={editMeetingDesc}
        aria-label={m.planning_description_ph()}
        placeholder={m.planning_description_ph()}></textarea>
      <div class="space-y-2">
        <p class="text-body-sm font-medium text-on-surface">
          {m.planning_guests_staff()}
        </p>
        <div class="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
          {#each editPeople as person (person.id)}
            {@const on = editInvitees.includes(person.id)}
            <button
              type="button"
              class="pl-chip {on ? 'pl-chip--active' : ''}"
              aria-pressed={on}
              onclick={() => toggleEditInvitee(person)}
            >
              {@render avatar(person.avatarUrl, memberName(person), "w-4 h-4")}
              {memberName(person)}
            </button>
          {/each}
        </div>
        {@render memberSearch(
          memberSearchQuery,
          memberSearchLoading,
          memberSearchResults,
          handleMemberSearchInput,
          toggleEditInvitee,
          editInvitees,
        )}
      </div>
    {/if}
    {#if editMeetingError}
      <Callout variant="danger">{editMeetingError}</Callout>
    {/if}
  </form>
{/snippet}

{#snippet editMeetingFooter()}
  <Button
    variant="ghost"
    class="!rounded-full"
    onclick={() => (meetingEditModalOpen = false)}>{m.common_cancel()}</Button
  >
  <Button
    variant="primary"
    type="submit"
    form="pl-edit-meeting"
    class="!rounded-full"
    loading={savingMeetingEdit}
    disabled={!editMeetingTitle || !editMeetingDate}
    disabledReason={m.common_reason_fill_field()}
  >
    {m.common_save()}
  </Button>
{/snippet}

{#if $isPhone}
  <BottomSheet
    open={meetingEditModalOpen}
    title={editType === "call" ? m.planning_edit_call_title() : m.planning_edit_meeting_title()}
    subtitle={editMeetingSubtitle}
    onclose={() => (meetingEditModalOpen = false)}
  >
    {@render editMeetingBody()}
    {#snippet footer()}
      <div class="pl-sheet-footer">{@render editMeetingFooter()}</div>
    {/snippet}
  </BottomSheet>
{:else}
  <Modal
    bind:open={meetingEditModalOpen}
    title={editType === "call" ? m.planning_edit_call_title() : m.planning_edit_meeting_title()}
    subtitle={editMeetingSubtitle}
    size="xl"
  >
    {@render editMeetingBody()}
    {#snippet footer()}{@render editMeetingFooter()}{/snippet}
  </Modal>
{/if}

{#if posterOpen}
  <EventPosterModal bind:open={posterOpen} initialMonth={calendarCurrentDate} />
{/if}

<style>
  /* Coque facon Outlook : un seul cadre squircle, des volets separes par des filets. */
  .pl-shell {
    display: flex;
    flex-direction: column;
    /* Toute la hauteur sous la barre du haut (h-14). */
    height: calc(100dvh - 3.5rem);
    min-height: 30rem;
    overflow: hidden;
    background: var(--surface-card);
  }
  @media (max-width: 767px) {
    .pl-shell {
      min-height: 0;
      height: calc(
        100dvh - var(--mobile-topbar-height) - env(safe-area-inset-top, 0px) - var(--mobile-tabbar-clearance)
      );
    }
  }
  .pl-period {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.25rem 0.375rem;
    font-size: 1.25rem;
    font-weight: 800;
    letter-spacing: -0.02em;
    white-space: nowrap;
    color: var(--color-on-surface);
    cursor: pointer;
  }
  .pl-shade {
    position: fixed;
    inset: 0;
    z-index: 25;
    cursor: default;
  }
  .pl-pop {
    position: absolute;
    top: calc(100% + 0.375rem);
    left: 0;
    z-index: 30;
    width: 19rem;
    padding: 0.875rem;
    border: 1px solid var(--color-outline-variant);
    border-radius: 1.5rem;
    background: var(--color-surface-container-lowest);
    box-shadow: 0 18px 44px -12px rgb(0 0 0 / 0.28);
  }
  .pl-left.pl-left--float {
    border-right: 1px solid var(--color-outline-variant);
    width: 17rem;
    overflow: hidden;
    border: 1px solid var(--color-outline-variant);
    border-radius: 1.25rem;
    background: var(--color-surface-container-lowest);
    box-shadow: 0 18px 44px -12px rgb(0 0 0 / 0.25);
  }
  .pl-view-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .pl-left-scroll {
    min-height: 12rem;
    overflow-y: auto;
    scrollbar-width: thin;
    scrollbar-gutter: stable;
    padding: 0.25rem 0 0.5rem;
  }
  /* Panneau « Afficher » : même gabarit que le menu des réglages (lignes pleine largeur, survol plein). */
  .pl-left-scroll .pl-left-section {
    padding: 0.5rem 0;
  }
  .pl-left-scroll .pl-left-title {
    padding: 0.5rem 1rem;
    font-size: 0.75rem;
    letter-spacing: 0.02em;
    color: var(--color-on-surface-variant);
  }
  .pl-left-scroll .pl-filter {
    gap: 0.75rem;
    padding: 0.625rem 1rem;
    border-radius: 0;
    font-size: 0.875rem;
  }
  .pl-left-scroll .pl-filter:hover {
    background: var(--color-surface-container-high);
  }
  .pl-left-scroll .pl-link {
    margin: 0 0 0.25rem 0.5rem;
    padding: 0.25rem 0.5rem;
  }
  .pl-side {
    width: 19rem;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .pl-narrow-only {
    display: none;
  }
  /* Sur petit ecran le volet ne s'ouvre qu'a la demande, par-dessus le calendrier. */
  @media (max-width: 1100px) {
    .pl-side {
      display: none;
    }
    .pl-side--open {
      display: flex;
      position: absolute;
      top: 0;
      bottom: 0;
      right: 0;
      z-index: 20;
      width: min(20rem, 90vw);
      background: var(--color-surface-container-lowest);
      box-shadow: 0 8px 24px rgb(0 0 0 / 0.3);
    }
    .pl-narrow-only {
      display: flex;
    }
  }
  /* Une seule ligne : `fitRibbon` replie la recherche puis les libelles quand la place manque. */
  .pl-ribbon {
    display: flex;
    flex-wrap: nowrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.75rem;
    background: var(--surface-card);
  }
  .pl-ribbon > :global(*) {
    flex-shrink: 0;
  }
  .pl-ribbon:global(.is-tight) .pl-lbl {
    display: none;
  }
  .pl-ribbon:global(.is-search-tight) .pl-search {
    width: 2rem;
    height: 2rem;
    border-radius: 999px;
  }
  .pl-ribbon:global(.is-search-tight) .pl-search > :global(:first-child) {
    left: 0.5625rem;
  }
  .pl-ribbon:global(.is-search-tight) .pl-search input {
    height: 100%;
    padding: 0;
    color: transparent;
    cursor: pointer;
  }
  .pl-ribbon:global(.is-search-tight) .pl-search input::placeholder {
    color: transparent;
  }
  /* Replie, le champ s'ouvre sous son bouton : rien ne bouge ni ne se chevauche dans la barre. */
  .pl-ribbon:global(.is-search-tight) .pl-search:focus-within,
  .pl-ribbon:global(.is-search-tight) .pl-search--has {
    background: var(--color-surface-container);
  }
  .pl-ribbon:global(.is-search-tight) .pl-search:focus-within input,
  .pl-ribbon:global(.is-search-tight) .pl-search--has input {
    position: absolute;
    top: calc(100% + 0.625rem);
    right: 0;
    z-index: 30;
    width: 16rem;
    height: 2.25rem;
    padding: 0 0.875rem;
    color: inherit;
    cursor: text;
    background: var(--color-surface-container-lowest);
    box-shadow: var(--shadow-float);
  }
  .pl-ribbon:global(.is-search-tight) .pl-search:focus-within input::placeholder,
  .pl-ribbon:global(.is-search-tight) .pl-search--has input::placeholder {
    color: var(--color-on-surface-variant);
  }
  /* Bouton scinde en pilule : l'action par defaut, puis la fleche des autres types. */
  .pl-side-head {
    display: none;
  }
  @media (max-width: 1279px) {
    .pl-side-head {
      display: flex;
    }
  }
  .pl-tools {
    display: flex;
    align-items: center;
    padding: 0.125rem;
    border: 1px solid var(--color-outline-variant);
    border-radius: 9999px;
    background: var(--surface-container-lowest);
  }
  /* Le conteneur porte déjà la bordure : le champ n'en remet pas une seconde. */
  .pl-tools .pl-search input {
    border-color: transparent;
    background: transparent;
    box-shadow: none;
    transition: background-color 0.15s;
  }
  .pl-tools .pl-search input::placeholder {
    color: var(--color-on-surface-variant);
    opacity: 1;
  }
  .pl-tools .pl-search input:hover,
  .pl-tools .pl-search input:focus {
    background: var(--color-surface-container);
  }
  .pl-body {
    flex: 1;
    min-height: 0;
    display: flex;
    position: relative;
  }
  .pl-left {
    width: 15.5rem;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--color-outline-variant);
    overflow-y: auto;
  }
  .pl-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .pl-left-section {
    padding: 0.75rem;
    border-top: 1px solid var(--color-outline-variant);
  }
  .pl-left-title {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--color-on-surface);
    padding: 0 0.25rem 0.25rem;
  }
  /* Sections repliables du volet : depliees par defaut, une fleche indique l'etat. */
  summary.pl-left-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    cursor: pointer;
    list-style: none;
    border-radius: 0.25rem;
  }
  summary.pl-left-title::-webkit-details-marker {
    display: none;
  }
  summary.pl-left-title::after {
    content: "";
    width: 0.4rem;
    height: 0.4rem;
    border-right: 1.5px solid var(--color-on-surface-variant);
    border-bottom: 1.5px solid var(--color-on-surface-variant);
    transform: rotate(-45deg);
    transition: transform 0.15s ease;
  }
  details[open] > summary.pl-left-title::after {
    transform: rotate(45deg);
  }
  summary.pl-left-title:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .pl-link {
    padding: 0.125rem 0.375rem;
    border-radius: 0.25rem;
    font-size: 0.75rem;
    color: var(--color-primary);
  }
  .pl-link:hover {
    background: var(--color-surface-container);
  }
  .pl-filter {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0.3125rem 0.375rem;
    border-radius: 0.375rem;
    cursor: pointer;
  }
  .pl-filter:hover,
  .pl-row:hover,
  .pl-agenda-item:hover,
  .pl-task:hover {
    background: var(--color-surface-container);
  }
  .pl-check {
    appearance: none;
    width: 1rem;
    height: 1rem;
    flex-shrink: 0;
    display: grid;
    place-content: center;
    margin: 0;
    cursor: pointer;
    border: 1.5px solid var(--color-outline);
    border-radius: 0.3rem;
    background: transparent;
    transition: background-color 0.12s, border-color 0.12s;
  }
  .pl-check::after {
    content: "";
    width: 0.3rem;
    height: 0.55rem;
    margin-top: -0.1rem;
    border: solid #fff;
    border-width: 0 2px 2px 0;
    transform: rotate(45deg) scale(0);
    transition: transform 0.12s;
  }
  .pl-check:checked {
    border-color: var(--evt, var(--color-primary));
    background: var(--evt, var(--color-primary));
  }
  .pl-check:checked::after {
    transform: rotate(45deg) scale(1);
  }
  .pl-check:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .pl-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    padding: 0.375rem 0.5rem;
    border-radius: 0.375rem;
    text-align: left;
  }
  .pl-agenda-item {
    display: flex;
    align-items: stretch;
    gap: 0.625rem;
    width: 100%;
    padding: 0.375rem;
    border-radius: 0.375rem;
    text-align: left;
  }
  .pl-task {
    display: flex;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0.375rem;
    border-radius: 0.375rem;
  }
  .pl-bar {
    width: 3px;
    flex-shrink: 0;
    align-self: stretch;
    min-height: 1rem;
    border-radius: 2px;
    background: var(--evt);
  }
  .pl-peek {
    border-top: 4px solid var(--evt);
    border-radius: var(--radius-card);
    corner-shape: superellipse(1.3);
  }
  .pl-peek__square {
    width: 0.75rem;
    height: 0.75rem;
    margin-top: 0.375rem;
    flex-shrink: 0;
    border-radius: 999px;
    background: var(--evt);
  }
  .pl-check--title {
    width: 1.25rem;
    height: 1.25rem;
    margin-top: 0.3rem;
    border-radius: 999px;
  }
  /* Texte au repos, champ au survol et au focus. */
  .pl-inline {
    display: block;
    width: 100%;
    margin-inline: -0.375rem;
    padding: 0.125rem 0.375rem;
    border: 1px solid transparent;
    border-radius: 0.5rem;
    background: transparent;
    color: var(--color-on-surface);
    text-overflow: ellipsis;
  }
  .pl-inline:hover {
    background: var(--color-surface-container);
  }
  .pl-inline:focus {
    outline: none;
    border-color: var(--color-primary);
    box-shadow: 0 0 0 1px var(--color-primary);
    background: var(--color-surface-container-lowest);
  }
  .pl-inline--area {
    margin-inline: 0;
    padding: 0.5rem 0.75rem;
    border-color: var(--color-outline-variant);
    resize: vertical;
    field-sizing: content;
    min-height: 4.5rem;
    max-height: 14rem;
  }
  .pl-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.25rem 0.625rem;
    border-radius: 999px;
    border: 1px solid var(--color-outline-variant);
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--color-on-surface-variant);
  }
  button.pl-chip:hover {
    background: var(--color-surface-container);
  }
  .pl-chip--active {
    border-color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary) 12%, transparent);
    color: var(--color-primary);
  }
  .pl-search {
    position: relative;
    width: 13rem;
  }
  .pl-filter--group {
    padding-top: 0.125rem;
    padding-bottom: 0.125rem;
  }
  .pl-next {
    display: block;
    width: 100%;
    padding: 0.875rem;
    border-radius: 1rem;
    corner-shape: superellipse(1.3);
    border: 1px solid var(--color-outline-variant);
    border-left: 4px solid var(--evt);
    background: color-mix(in srgb, var(--evt) 10%, var(--surface-card));
    box-shadow: var(--glass-quiet-shadow), var(--glass-quiet-rim);
    text-align: left;
    transition: background-color 150ms ease;
  }
  .pl-next:hover {
    background: color-mix(in srgb, var(--evt) 18%, var(--surface-card));
  }
  .pl-avail {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.5rem 0.75rem;
    border-radius: 0.5rem;
    background: color-mix(in srgb, var(--color-warning) 10%, transparent);
    font-size: 0.75rem;
    color: var(--color-on-surface);
  }
  .pl-avail p {
    display: flex;
    align-items: flex-start;
    gap: 0.375rem;
  }
  .pl-sheet-day {
    padding-bottom: 1rem;
  }
  .pl-form-days :global(.segmented),
  .pl-form-repeat :global(.segmented) {
    padding: 0.1875rem;
  }
  .pl-form-days :global(.segmented__option) {
    min-height: 2.625rem;
    padding-inline: 0.125rem;
  }
  .pl-form-repeat :global(.segmented__option) {
    min-height: 2.375rem;
    padding-inline: 0.375rem;
    font-size: 0.75rem;
  }
  .pl-stepper {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.25rem;
    border-radius: 9999px;
    background: var(--surface-container);
  }
  .pl-stepper__label {
    flex: 1;
    min-width: 0;
    padding-left: 0.75rem;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--on-surface-variant);
    white-space: nowrap;
  }
  .pl-stepper__btn {
    display: grid;
    width: 2.5rem;
    height: 2.375rem;
    flex: none;
    place-items: center;
    border-radius: 9999px;
    font-size: 1.125rem;
    font-weight: 600;
    color: var(--on-surface);
    transition: background-color 0.12s, transform 0.12s;
  }
  .pl-stepper__btn:hover {
    background: color-mix(in srgb, var(--surface-container-lowest) 65%, transparent);
  }
  .pl-stepper__btn:active {
    transform: scale(0.93);
  }
  .pl-stepper__val {
    min-width: 4.25rem;
    height: 2.375rem;
    padding: 0 0.625rem;
    line-height: 2.375rem;
    text-align: center;
    border-radius: 9999px;
    background: var(--surface-container-lowest);
    box-shadow: var(--glass-quiet-shadow);
    font-size: 0.875rem;
    font-weight: 700;
    color: var(--on-surface);
  }
  .pl-sheet-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem;
  }
  @media (max-width: 767px) {
    .pl-filter,
    .pl-link,
    .pl-row,
    .pl-task,
    summary.pl-left-title {
      min-height: 2.75rem;
    }
    .pl-link {
      display: inline-flex;
      align-items: center;
    }
    .pl-check {
      width: 1.25rem;
      height: 1.25rem;
    }
  }
  :global(.arcscord-discord-ui.planning-discord-preview) {
    border-radius: 0.5rem;
    padding: 0.75rem 1rem;
  }
</style>
