<script lang="ts">
  /**
   * Page Analytics : une barre de catégories, et chaque catégorie empile toutes
   * ses vues sur une seule page, chargées à l’approche. L’adresse porte la vue
   * (/analytics/emojis) : la catégorie s’en déduit et la page descend dessus, les
   * anciens liens restent valables.
   *
   * Chaque vue dit ce qu’elle suit : tous les filtres, la période seule, ou sa
   * propre fenêtre de temps. Les anciens composants qui dépendent de la grosse
   * réponse /analytics la reçoivent d’ici, chargée seulement quand l’un d’eux
   * approche de l’écran.
   */
  import { tick, untrack, type ComponentProps } from "svelte";
  import { router } from "tinro";
  import { authStore } from "../lib/stores/auth.svelte";
  import { toast } from "../lib/stores/toast.svelte";
  import { downloadXlsx } from "../lib/xlsxExport";
  import { gotoTab, resolveTabFromUrl } from "../lib/tabRouting";
  import { m, dateLocale } from "../lib/i18n";
  import { errorMessage } from "@kotbo/shared";
  import { fetchAnalytics, fetchGlobalInteractions } from "../lib/api";
  import { memberCaseModal } from "../lib/stores/memberCaseModal.svelte";
  import { Button, Callout } from "../lib/components/ui";
  import ExportDropdown from "../lib/components/analytics/ExportDropdown.svelte";
  import AnalyticsBar from "../lib/components/analytics/AnalyticsBar.svelte";
  import StatsSearch from "../lib/components/analytics/StatsSearch.svelte";
  import SiteAnalyticsPanel from "../lib/components/site/SiteAnalyticsPanel.svelte";
  import AnalyticsSkeleton from "../lib/components/analytics/AnalyticsSkeleton.svelte";
  import OverviewSection from "../lib/components/analytics/OverviewSection.svelte";
  import ActivitySection, {
    type ActivityView,
  } from "../lib/components/analytics/ActivitySection.svelte";
  import ContentSection, {
    type ContentView,
  } from "../lib/components/analytics/ContentSection.svelte";
  import ChannelsSection from "../lib/components/analytics/ChannelsSection.svelte";
  import GrowthSection from "../lib/components/analytics/GrowthSection.svelte";
  import KpiTile from "../lib/components/analytics/KpiTile.svelte";
  import MembersView from "../lib/components/analytics/MembersView.svelte";
  import ServerTagsSection from "../lib/components/analytics/ServerTagsSection.svelte";
  import BoostsSection from "../lib/components/analytics/BoostsSection.svelte";
  import GhostMembersPanel from "../lib/components/analytics/GhostMembersPanel.svelte";
  import EngagementView from "../lib/components/analytics/EngagementView.svelte";
  import LifecycleView from "../lib/components/analytics/LifecycleView.svelte";
  import FunnelView from "../lib/components/analytics/FunnelView.svelte";
  import CohortTriangle from "../lib/components/analytics/CohortTriangle.svelte";
  import ResponseTimesView from "../lib/components/analytics/ResponseTimesView.svelte";
  import ConcentrationView from "../lib/components/analytics/ConcentrationView.svelte";
  import ReactionRolesView from "../lib/components/analytics/ReactionRolesView.svelte";
  import ClimateView from "../lib/components/analytics/ClimateView.svelte";
  import ChannelHealthView from "../lib/components/analytics/ChannelHealthView.svelte";
  import NetworkInsightsView from "../lib/components/analytics/NetworkInsightsView.svelte";
  import GrowthInsightsView from "../lib/components/analytics/GrowthInsightsView.svelte";
  import ModerationTrendsView from "../lib/components/analytics/ModerationTrendsView.svelte";
  import StaffInsightsView from "../lib/components/analytics/StaffInsightsView.svelte";
  import RisingWordsView from "../lib/components/analytics/RisingWordsView.svelte";
  import LivePanel from "../lib/components/analytics/LivePanel.svelte";
  import AlertsView from "../lib/components/analytics/AlertsView.svelte";
  import CompareView from "../lib/components/analytics/CompareView.svelte";
  import SavedViewsMenu from "../lib/components/analytics/SavedViewsMenu.svelte";
  import ReportsView from "../lib/components/analytics/ReportsView.svelte";
  import AdvancedAnalyticsPanel from "../lib/components/analytics/AdvancedAnalyticsPanel.svelte";
  import ModerationAudit from "../lib/components/analytics/ModerationAudit.svelte";
  import StaffAudit from "../lib/components/analytics/StaffAudit.svelte";
  import StaffPerformance from "../lib/components/analytics/StaffPerformance.svelte";
  import GlobalInteractionGraph from "../lib/components/charts/GlobalInteractionGraph.svelte";
  import {
    analyticsExport,
    analyticsFilters as filters,
  } from "../lib/components/analytics/analyticsFilters.svelte";
  import { fmtNumber } from "../lib/components/analytics/analyticsFormat";
  import { dashboardStore } from "../lib/stores/dashboard.svelte";
  import { FREE_ANALYTICS_DAYS } from "@kotbo/contracts";

  /** Ce que suit un sous-onglet : tous les filtres, la période, ou sa propre fenêtre. */
  type Scope = "full" | "period" | "own";

  interface SubTab {
    id: string;
    label: string;
    icon: string;
    scope: Scope;
    /** A besoin de la réponse /analytics historique. */
    legacy?: boolean;
  }

  interface Section {
    id: string;
    label: string;
    icon: string;
    description: string;
    isNew?: boolean;
    tabs: SubTab[];
  }

  const groups: Section[] = $derived([
    {
      id: "overview",
      label: m.an_tab_overview(),
      icon: "Grid",
      description: m.anx_section_overview_desc(),
      tabs: [
        {
          id: "overview",
          label: m.an_tab_overview(),
          icon: "Grid",
          scope: "full",
          legacy: true,
        },
      ],
    },
    {
      id: "activity",
      label: m.anx_section_activity(),
      icon: "Activity",
      description: m.anx_section_activity_desc(),
      tabs: [
        {
          id: "messages",
          label: m.an_tab_messages(),
          icon: "ChatCircleDots",
          scope: "full",
        },
        {
          id: "voice",
          label: m.an_tab_voice(),
          icon: "Microphone",
          scope: "full",
          legacy: true,
        },
        { id: "live", label: m.anx_tab_live(), icon: "Radio", scope: "own" },
        {
          id: "compare",
          label: m.anx_tab_compare(),
          icon: "GitCompare",
          scope: "period",
        },
        {
          id: "heatmap",
          label: m.an_tab_heatmap(),
          icon: "Fire",
          scope: "period",
        },
        {
          id: "pulse",
          label: m.an_tab_pulse(),
          icon: "Activity",
          scope: "own",
        },
        {
          id: "weekly",
          label: m.an_tab_weekly(),
          icon: "Calendar",
          scope: "own",
        },
        {
          id: "commands",
          label: m.an_tab_commands(),
          icon: "Code",
          scope: "period",
        },
      ],
    },
    {
      id: "content",
      label: m.anx_section_content(),
      icon: "ChatCircleDots",
      description: m.anx_section_content_desc(),
      isNew: true,
      tabs: [
        {
          id: "content",
          label: m.anx_tab_content_overview(),
          icon: "Grid",
          scope: "full",
        },
        {
          id: "emojis",
          label: m.anx_tab_emojis(),
          icon: "Smile",
          scope: "full",
        },
        {
          id: "stickers",
          label: m.anx_tab_stickers(),
          icon: "image",
          scope: "full",
        },
        {
          id: "gifs",
          label: m.anx_tab_gifs(),
          icon: "Lightning",
          scope: "full",
        },
        { id: "sites", label: m.anx_tab_sites(), icon: "link", scope: "full" },
        {
          id: "formatting",
          label: m.anx_tab_formatting(),
          icon: "Type",
          scope: "full",
        },
        {
          id: "words",
          label: m.an_tab_words(),
          icon: "ChatCircleDots",
          scope: "period",
        },
      ],
    },
    {
      id: "channels",
      label: m.anx_section_channels(),
      icon: "ChatBubbles",
      description: m.anx_section_channels_desc(),
      tabs: [
        {
          id: "channels",
          label: m.anx_tab_channel_tree(),
          icon: "ChatBubbles",
          scope: "period",
        },
        {
          id: "responses",
          label: m.anx_tab_responses(),
          icon: "Clock",
          scope: "full",
        },
        {
          id: "channel-health",
          label: m.anx_channels_health_title(),
          icon: "heart",
          scope: "period",
        },
      ],
    },
    {
      id: "members",
      label: m.an_tab_members(),
      icon: "UsersFour",
      description: m.anx_section_members_desc(),
      tabs: [
        {
          id: "members",
          label: m.an_tab_members(),
          icon: "UsersFour",
          scope: "period",
          legacy: true,
        },
        {
          id: "engagement",
          label: m.anx_tab_engagement(),
          icon: "Activity",
          scope: "full",
        },
        {
          id: "lifecycle",
          label: m.anx_tab_lifecycle(),
          icon: "Users",
          scope: "full",
        },
        {
          id: "concentration",
          label: m.anx_tab_concentration(),
          icon: "PieChart",
          scope: "full",
        },
        {
          id: "reaction-roles",
          label: m.anx_tab_reaction_roles(),
          icon: "MousePointer",
          scope: "period",
        },
        {
          id: "interactions",
          label: m.an_tab_network(),
          icon: "Compass",
          scope: "period",
        },
        { id: "social", label: m.an_tab_social(), icon: "Users", scope: "own" },
        {
          id: "server-tags",
          label: m.anx_tab_server_tags(),
          icon: "Tag",
          scope: "period",
        },
        { id: "boosts", label: m.anx_tab_boosts(), icon: "gem", scope: "period" },
        { id: "ghosts", label: m.ghost_tab(), icon: "Ghost", scope: "own" },
      ],
    },
    {
      id: "growth",
      label: m.anx_section_growth(),
      icon: "TrendingUp",
      description: m.anx_section_growth_desc(),
      tabs: [
        {
          id: "growth",
          label: m.anx_tab_growth(),
          icon: "TrendingUp",
          scope: "period",
          legacy: true,
        },
        {
          id: "funnel",
          label: m.anx_tab_funnel(),
          icon: "Filter",
          scope: "full",
        },
        {
          id: "cohorts",
          label: m.an_tab_cohorts(),
          icon: "UsersFour",
          scope: "own",
        },
        { id: "churn", label: m.an_tab_churn(), icon: "Warning", scope: "own" },
      ],
    },
    {
      id: "moderation",
      label: m.an_tab_moderation(),
      icon: "Gavel",
      description: m.anx_section_moderation_desc(),
      tabs: [
        {
          id: "moderation",
          label: m.an_tab_moderation(),
          icon: "Gavel",
          scope: "period",
          legacy: true,
        },
        {
          id: "mod-advanced",
          label: m.an_tab_mod_advanced(),
          icon: "ChartLineUp",
          scope: "own",
        },
      ],
    },
    {
      id: "climate",
      label: m.anx_section_climate(),
      icon: "sparkles",
      description: m.anx_section_climate_desc(),
      isNew: true,
      tabs: [
        {
          id: "climate",
          label: m.anx_tab_climate(),
          icon: "sparkles",
          scope: "period",
        },
      ],
    },
    {
      id: "staff",
      label: m.anx_section_staff(),
      icon: "Users",
      description: m.anx_section_staff_desc(),
      tabs: [
        {
          id: "staff",
          label: m.an_tab_staff_directory(),
          icon: "Users",
          scope: "period",
          legacy: true,
        },
        {
          id: "performance",
          label: m.an_tab_staff_performance(),
          icon: "TrendUp",
          scope: "period",
          legacy: true,
        },
        {
          id: "tickets",
          label: m.anx_tab_tickets(),
          icon: "Ticket",
          scope: "period",
        },
      ],
    },
    {
      id: "website",
      label: m.ste_analytics_section(),
      icon: "Globe",
      description: m.ste_analytics_section_desc(),
      isNew: true,
      tabs: [
        {
          id: "website",
          label: m.ste_analytics_tab(),
          icon: "Globe",
          scope: "own",
        },
      ],
    },
    {
      id: "automation",
      label: m.anx_section_automation(),
      icon: "Bell",
      description: m.anx_section_automation_desc(),
      tabs: [
        { id: "alerts", label: m.anx_tab_alerts(), icon: "Bell", scope: "own" },
        {
          id: "reports",
          label: m.anx_tab_reports(),
          icon: "Mail",
          scope: "own",
        },
      ],
    },
  ]);

  /** Ordre des catégories et leur place dans la barre. La vue d’ensemble ouvre « Activité ». */
  const PLACES = [
    ["activity", "main"], ["members", "main"], ["growth", "main"], ["channels", "main"],
    ["content", "wide"], ["moderation", "more"], ["staff", "more"], ["climate", "more"],
    ["website", "more"], ["automation", "more"],
  ] as const;

  const sections = $derived(
    PLACES.map(([id, place]) => {
      const group = groups.find((g) => g.id === id)!;
      const lead = id === "activity" ? groups.find((g) => g.id === "overview")!.tabs : [];
      return { ...group, place, tabs: [...lead, ...group.tabs] };
    }),
  );

  const allTabIds = $derived(sections.flatMap((s) => s.tabs.map((t) => t.id)));

  // ── Offre gratuite ─────────────────────────────────────────────────────────
  // Les stats de base sur 7 jours ; le reste se montre verrouillé, avec la
  // démo pour voir ce qu'il donne. Le bot applique les mêmes limites.
  const FREE_TABS = new Set([
    "overview",
    "messages",
    "voice",
    "heatmap",
    "members",
    "growth",
    "moderation",
    "boosts",
  ]);
  const onFreePlan = $derived(dashboardStore.state.plan === "FREE");
  const isLocked = (id: string) => onFreePlan && !FREE_TABS.has(id);

  $effect(() => {
    filters.setLimit(onFreePlan ? FREE_ANALYTICS_DAYS : null);
  });

  /** Anciens onglets partis sur leur propre page. */
  const MOVED_TO_PAGE: Record<string, string> = { invitations: "/invitations" };

  let activeTab = $state("overview");

  $effect(() => {
    const path = $router.path;
    const prefix = "/analytics/";
    if (path.startsWith(prefix)) {
      const segment = decodeURIComponent(
        path.slice(prefix.length).split("/")[0] ?? "",
      );
      if (MOVED_TO_PAGE[segment]) {
        router.goto(MOVED_TO_PAGE[segment]!, true);
        return;
      }
    }
    activeTab = resolveTabFromUrl("/analytics", allTabIds, "overview", path);
  });

  const section = $derived(
    sections.find((s) => s.tabs.some((t) => t.id === activeTab)) ??
      sections[0]!,
  );
  function goTab(id: string) {
    gotoTab("/analytics", id, "overview");
  }

  function goSection(id: string) {
    const target = sections.find((s) => s.id === id);
    if (target) goTab(target.tabs[0]!.id);
  }

  const categories = $derived(
    sections.map((s) => ({ id: s.id, label: s.label, place: s.place, locked: s.tabs.every((t) => isLocked(t.id)) })),
  );
  const openTabs = $derived(section.tabs.filter((t) => !isLocked(t.id)));
  const lockedTabs = $derived(section.tabs.filter((t) => isLocked(t.id)));

  const searchable = $derived(
    sections.flatMap((s) => s.tabs.map((t) => ({ id: t.id, title: t.label, section: s.label }))),
  );

  // ── Chargement à l’approche ────────────────────────────────────────────────
  /** Vues déjà montées : elles le restent, on ne les recharge pas en remontant. */
  let seen = $state<Record<string, boolean>>({});

  function reveal(node: HTMLElement, id: string) {
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        seen[id] = true;
        observer.disconnect();
      },
      { rootMargin: "600px" },
    );
    observer.observe(node);
    return { destroy: () => observer.disconnect() };
  }

  // L’adresse désigne une vue : on y descend. La première d’une catégorie ne fait que remonter en haut.
  $effect(() => {
    const id = activeTab;
    untrack(async () => {
      seen[id] = true;
      await tick();
      const first = section.tabs[0]?.id === id;
      const target = document.getElementById(first ? "analytics-export-root" : `anx-${id}`);
      if (target && (!first || target.getBoundingClientRect().top < 0))
        target.scrollIntoView({ block: "start" });
    });
  });

  // ── Réponse /analytics historique, pour les anciens composants ─────────────
  /** Réponse de l'ancien /analytics, décrite par ce que chaque vue en lit. */
  type LegacyAnalytics = NonNullable<ComponentProps<typeof OverviewSection>["legacy"]> &
    NonNullable<ComponentProps<typeof MembersView>["legacy"]> &
    NonNullable<ComponentProps<typeof ModerationAudit>["data"]> &
    NonNullable<ComponentProps<typeof StaffAudit>["data"]> & {
      moderation?: { activeSanctions?: number };
      staffPerformance?: ComponentProps<typeof StaffPerformance>["data"];
    };
  let legacy = $state<LegacyAnalytics | null>(null);
  let legacyKey = "";
  let legacyLoading = $state(false);
  let legacyError = $state("");

  $effect(() => {
    if (!openTabs.some((t) => t.legacy && seen[t.id])) return;
    const period = filters.periodQuery;
    untrack(() => loadLegacy(period));
  });

  function loadLegacy(period: {
    period?: number;
    startDate?: string;
    endDate?: string;
  }) {
    const key = JSON.stringify(period);
    if (key === legacyKey && (legacy || legacyLoading)) return;
    legacyKey = key;
    legacyLoading = true;
    legacyError = "";
    const options =
      period.period === 1 ? { ...period, granularity: "30" } : period;
    fetchAnalytics(options)
      .then((res) => {
        if (legacyKey !== key) return;
        legacy = res;
        analyticsExport.legacy = res;
      })
      .catch((e) => {
        if (legacyKey === key)
          legacyError = errorMessage(e) || m.an_error_generic();
      })
      .finally(() => {
        if (legacyKey === key) legacyLoading = false;
      });
  }


  const fmt = (n: number) => n?.toLocaleString(dateLocale()) ?? "0";
  const fmtH = (mins: number) => {
    const h = Math.floor((mins || 0) / 60);
    const min = Math.round((mins || 0) % 60);
    if (h > 0) return `${h}h${min > 0 ? String(min).padStart(2, "0") : ""}`;
    return `${min}min`;
  };

  // ── Réseau d'interactions ──────────────────────────────────────────────────
  let interactions = $state<Partial<
    Pick<ComponentProps<typeof GlobalInteractionGraph>, "nodes" | "edges" | "hiddenMembersCount">
  > | null>(null);
  let interactionsKey = "";
  let interactionsLoading = $state(false);
  let interactionsError = $state("");

  $effect(() => {
    if (!openTabs.some((t) => t.id === "interactions" && seen[t.id])) return;
    const period = filters.periodQuery;
    untrack(() => loadInteractions(period));
  });

  async function loadInteractions(period = filters.periodQuery, force = false) {
    const key = JSON.stringify(period);
    if (
      !force &&
      key === interactionsKey &&
      (interactions || interactionsLoading)
    )
      return;
    interactionsKey = key;
    interactionsLoading = true;
    interactionsError = "";
    try {
      const res = await fetchGlobalInteractions(period);
      if (interactionsKey === key) interactions = res;
    } catch (e) {
      if (interactionsKey === key)
        interactionsError = errorMessage(e) || m.an_error_interactions();
    } finally {
      if (interactionsKey === key) interactionsLoading = false;
    }
  }

  // ── Fiche membre ───────────────────────────────────────────────────────────
  function openMemberDetails(memberId: string, memberName: string) {
    if (memberCaseModal.canOpen)
      void memberCaseModal.show(memberId, memberName || m.an_member_fallback());
  }

  // Sans accès à « Membres », les vues ne reçoivent pas de gestionnaire : un pseudo y reste inerte.
  const openMember = $derived(
    memberCaseModal.canOpen ? openMemberDetails : undefined,
  );

  // ── Export ─────────────────────────────────────────────────────────────────
  type ExportRow = Record<string, string | number | boolean | null>;
  type ExportSheet = { name: string; rows: ExportRow[] };

  function cell(value: unknown): string | number | boolean | null {
    if (value === null || value === undefined) return null;
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    )
      return value;
    return JSON.stringify(value);
  }

  function appendSheets(sheets: ExportSheet[], name: string, value: unknown) {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) {
      if (value.length === 0) return;
      sheets.push({
        name,
        rows: value.map((entry, index) =>
          typeof entry === "object" && entry !== null
            ? Object.fromEntries(
                Object.entries(entry).map(([k, v]) => [k, cell(v)]),
              )
            : { index: index + 1, value: cell(entry) },
        ),
      });
      return;
    }
    if (typeof value === "object") {
      const entries = Object.entries(value as Record<string, unknown>);
      for (const [key, nested] of entries) {
        if (Array.isArray(nested))
          appendSheets(sheets, `${name}_${key}`, nested);
      }
      const scalars = entries.filter(([, v]) => !Array.isArray(v));
      if (scalars.length > 0)
        sheets.push({
          name: `${name}_resume`,
          rows: scalars.map(([key, v]) => ({ key, value: cell(v) })),
        });
    }
  }

  function collectSheets(): ExportSheet[] {
    const sheets: ExportSheet[] = [];
    for (const [name, value] of Object.entries(analyticsExport))
      appendSheets(sheets, name, value);
    return sheets;
  }

  function triggerDownload(
    content: BlobPart,
    fileName: string,
    mimeType: string,
  ) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  const csvCell = (v: string | number | boolean | null) => {
    if (v === null) return "";
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  function exportCSV() {
    const sheets = collectSheets();
    if (sheets.length === 0) return toast.error(m.an_export_no_data());
    const lines: string[] = [];
    for (const sheet of sheets) {
      const headers = [...new Set(sheet.rows.flatMap((r) => Object.keys(r)))];
      lines.push(
        `# ${sheet.name}`,
        headers.join(","),
        ...sheet.rows.map((r) =>
          headers.map((h) => csvCell(r[h] ?? null)).join(","),
        ),
        "",
      );
    }
    triggerDownload(
      lines.join("\n"),
      `analytics_kotbo_${new Date().toISOString().slice(0, 10)}.csv`,
      "text/csv;charset=utf-8",
    );
    toast.success(m.an_export_csv_done());
  }

  async function exportXLSX() {
    const sheets = collectSheets();
    if (sheets.length === 0) return toast.error(m.an_export_no_data());
    const ok = await downloadXlsx(
      `analytics_kotbo_${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheets,
    );
    if (ok) toast.success(m.an_export_xlsx_done());
    else toast.error(m.an_export_no_data());
  }

  async function exportImages() {
    const root = document.getElementById("analytics-export-root");
    const canvases = root
      ? [...root.querySelectorAll("canvas")].filter(
          (c) => c.width >= 280 && c.height >= 160,
        )
      : [];
    if (canvases.length === 0)
      return toast.error(m.an_export_no_visible_chart());
    let count = 0;
    for (const [index, canvas] of canvases.entries()) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!blob) continue;
      triggerDownload(
        blob,
        `analytics_${activeTab}_${String(index + 1).padStart(2, "0")}.png`,
        "image/png",
      );
      count += 1;
    }
    if (count === 0) toast.error(m.an_export_images_failed());
    else toast.success(m.an_export_images_done({ count }));
  }
</script>

{#snippet view(id: string)}
        {#if id === "overview"}
          <OverviewSection onNavigate={goTab} {legacy} />
        {:else if ["messages", "voice", "heatmap", "pulse", "weekly", "commands"].includes(id)}
          <ActivitySection
            view={id as ActivityView}
            {legacy}
            {legacyLoading}
            onOpenMember={openMember}
          />
        {:else if ["content", "emojis", "stickers", "gifs", "sites", "formatting"].includes(id)}
          <ContentSection view={id as ContentView} />
        {:else if id === "words"}
          <div class="flex flex-col gap-4">
            <RisingWordsView />
            <AdvancedAnalyticsPanel section="words" onOpenMember={openMember} />
          </div>
        {:else if id === "channels"}
          <ChannelsSection onOpenMember={openMember} />
        {:else if id === "responses"}
          <ResponseTimesView />
        {:else if id === "channel-health"}
          <div class="flex flex-col gap-4">
            <ChannelHealthView />
            <AdvancedAnalyticsPanel
              section="channels"
              onOpenMember={openMember}
            />
          </div>
        {:else if id === "concentration"}
          <ConcentrationView />
        {:else if id === "reaction-roles"}
          <ReactionRolesView />
        {:else if id === "climate"}
          <ClimateView onOpenMember={openMember} />
        {:else if id === "interactions"}
          {#if interactions}
            <div class="flex flex-col gap-4">
              <GlobalInteractionGraph
                nodes={interactions.nodes || []}
                edges={interactions.edges || []}
                hiddenMembersCount={interactions.hiddenMembersCount || 0}
                onSelectNode={openMember}
              />
              <NetworkInsightsView onOpenMember={openMember} />
            </div>
          {:else if interactionsError}
            <Callout variant="danger" title={m.an_network_error()}>
              {interactionsError}
              {#snippet actions()}<Button
                  size="sm"
                  onclick={() => loadInteractions(filters.periodQuery, true)}
                  >{m.an_retry()}</Button
                >{/snippet}
            </Callout>
          {:else}
            <AnalyticsSkeleton />
          {/if}
        {:else if id === "social"}
          <AdvancedAnalyticsPanel section="social" onOpenMember={openMember} />
        {:else if id === "server-tags"}
          <ServerTagsSection />
        {:else if id === "boosts"}
          <BoostsSection />
        {:else if id === "ghosts"}
          <GhostMembersPanel onOpenMember={openMember} />
        {:else if id === "growth"}
          <div class="flex flex-col gap-4">
            <GrowthSection {legacy} {legacyLoading} onOpenMember={openMember} />
            {#if !onFreePlan}<GrowthInsightsView />{/if}
          </div>
        {:else if id === "website"}
          <SiteAnalyticsPanel guildId={authStore.selectedGuildId ?? ""} />
        {:else if id === "tickets"}
          <StaffInsightsView onOpenMember={openMember} />
        {:else if id === "compare"}
          <CompareView />
        {:else if id === "alerts"}
          <AlertsView />
        {:else if id === "reports"}
          <ReportsView />
        {:else if id === "live"}
          <LivePanel />
        {:else if id === "engagement"}
          <EngagementView />
        {:else if id === "lifecycle"}
          <LifecycleView onOpenMember={openMember} />
        {:else if id === "funnel"}
          <FunnelView />
        {:else if id === "cohorts"}
          <div class="flex flex-col gap-4">
            <CohortTriangle />
            <AdvancedAnalyticsPanel
              section="retention"
              onOpenMember={openMember}
            />
          </div>
        {:else if id === "churn"}
          <AdvancedAnalyticsPanel section="churn" onOpenMember={openMember} />
        {:else if id === "mod-advanced"}
          <AdvancedAnalyticsPanel
            section="moderation"
            onOpenMember={openMember}
          />
        {:else if legacyError}
          <Callout variant="danger" title={m.an_error_generic()}
            >{legacyError}</Callout
          >
        {:else if !legacy}
          <AnalyticsSkeleton />
        {:else if id === "members"}
          <MembersView {legacy} onOpenMember={openMember} />
        {:else if id === "moderation"}
          <div class="flex flex-col gap-4">
            <div class="kpi-grid kpi-grid--4">
              <KpiTile
                label={m.anx_fact_sanctions()}
                value={fmtNumber(legacy.totals?.sanctions ?? 0)}
              />
              <KpiTile
                label={m.anx_mod_active()}
                value={fmtNumber(legacy.moderation?.activeSanctions ?? 0)}
                hint={m.anx_mod_active_hint()}
              />
              <KpiTile
                label={m.anx_mod_per_day()}
                value={fmtNumber(
                  Math.round(
                    ((legacy.totals?.sanctions ?? 0) /
                      Math.max(1, filters.days)) *
                      10,
                  ) / 10,
                )}
              />
              <KpiTile
                label={m.anx_mod_moderators()}
                value={fmtNumber(legacy.topModerators?.length ?? 0)}
                hint={m.anx_mod_moderators_hint()}
              />
            </div>
            {#if !onFreePlan}<ModerationTrendsView
                onOpenMember={openMember}
              />{/if}
            <ModerationAudit
              data={legacy}
              onOpenMember={openMember}
            />
          </div>
        {:else if id === "staff"}
          <StaffAudit data={legacy} onOpenMember={openMember} {fmt} {fmtH} />
        {:else if id === "performance"}
          {#if legacy.staffPerformance}
            <StaffPerformance
              data={legacy.staffPerformance}
              onOpenMember={openMember}
            />
          {/if}
        {/if}
{/snippet}

<div
  id="analytics-export-root"
  class="analytics-v2 mx-auto flex w-full max-w-[96rem] flex-col gap-5 pb-20"
>
  <h1 class="sr-only">{m.anx_page_title()}</h1>

  <AnalyticsBar {categories} active={section.id} onselect={goSection}>
    {#snippet actions()}
      <StatsSearch views={searchable} onopen={goTab} />
      {#if !onFreePlan}
        <SavedViewsMenu {activeTab} onApply={goTab} />
        <ExportDropdown
          onExportCSV={exportCSV}
          onExportXLSX={exportXLSX}
          onExportImage={exportImages}
        />
      {/if}
    {/snippet}
  </AnalyticsBar>

  {#key section.id}
    {#each openTabs as t (t.id)}
      <section id="anx-{t.id}" class="anx-block" aria-labelledby="anx-title-{t.id}" use:reveal={t.id}>
        <header class="anx-block__head">
          <h2 id="anx-title-{t.id}" class="text-base font-semibold text-on-surface">{t.label}</h2>
          {#if t.scope === "own"}
            <p class="text-2xs text-on-surface-variant">{m.anx_scope_own()}</p>
          {:else if t.scope === "period" && filters.activeScopeFilters > 0}
            <p class="text-2xs text-on-surface-variant">{m.anx_period_only_note()}</p>
          {/if}
        </header>
        {#if seen[t.id]}
          {@render view(t.id)}
        {:else}
          <AnalyticsSkeleton />
        {/if}
      </section>
    {/each}

    {#if lockedTabs.length > 0}
      <!-- Rien n'est chargé : le bot refuserait. On dit ce que la catégorie apporte et on montre la démo. -->
      <Callout
        variant="info"
        icon="Lock"
        title={m.anx_tab_locked({ tab: lockedTabs.map((t) => t.label).join(", ") })}
      >
        {section.description}
        {m.anx_free_limit({ days: FREE_ANALYTICS_DAYS })}
        {#snippet actions()}
          <Button
            href="https://kotbo.fr/demo/analytics/{lockedTabs.some((t) => t.id === activeTab) ? activeTab : lockedTabs[0]!.id}"
            target="_blank"
            variant="secondary"
            size="sm"
            icon="Eye">Voir un exemple rempli</Button
          >
          <Button
            href="/billing"
            variant="primary"
            size="sm"
            iconRight="ArrowRight">{m.anx_unlock_plus()}</Button
          >
        {/snippet}
      </Callout>
    {/if}
  {/key}
</div>

<style>
  .anx-block {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
    scroll-margin-top: calc(var(--app-navbar-height) + 4.5rem);
  }

  .anx-block__head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.75rem;
  }

  /* Tuiles de mesures compactes : le libellé, puis la valeur et son écart sur une ligne. */
  .analytics-v2 :global(.metric-tab) {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.5rem;
    padding: 0.5rem 0.75rem;
  }

  .analytics-v2 :global(.metric-tab__label) {
    flex-basis: 100%;
  }

  .analytics-v2 :global(.metric-tab__value) {
    font-size: 1.1875rem;
  }

  .analytics-v2 :global(.metric-tabs) {
    grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr));
  }

  /* Grilles partagées par les sections. */
  .analytics-v2 :global(.kpi-grid) {
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(var(--kpi-cols, 4), minmax(0, 1fr));
  }

  .analytics-v2 :global(.kpi-grid--4) {
    --kpi-cols: 4;
  }

  .analytics-v2 :global(.kpi-grid--5) {
    --kpi-cols: 5;
  }

  .analytics-v2 :global(.section-grid) {
    display: grid;
    gap: 1rem;
    grid-template-columns: repeat(12, minmax(0, 1fr));
    align-items: start;
  }

  .analytics-v2 :global(.span-4) {
    grid-column: span 4;
  }
  .analytics-v2 :global(.span-5) {
    grid-column: span 5;
  }
  .analytics-v2 :global(.span-6) {
    grid-column: span 6;
  }
  .analytics-v2 :global(.span-7) {
    grid-column: span 7;
  }
  .analytics-v2 :global(.span-12) {
    grid-column: span 12;
  }

  @media (max-width: 1279px) {
    .analytics-v2 :global(.kpi-grid--5) {
      --kpi-cols: 3;
    }

    .analytics-v2 :global(.span-4),
    .analytics-v2 :global(.span-5),
    .analytics-v2 :global(.span-7) {
      grid-column: span 12;
    }
  }

  @media (max-width: 1023px) {
    .anx-block {
      scroll-margin-top: calc(var(--app-navbar-height) + 8rem);
    }

    .analytics-v2 :global(.span-6) {
      grid-column: span 12;
    }
  }

  @media (max-width: 639px) {
    .analytics-v2 :global(.kpi-grid) {
      --kpi-cols: 2;
    }
  }
</style>
