<script lang="ts">
  import ChannelSelect from '../../lib/components/ChannelSelect.svelte';
  import FormColorPicker from '../../lib/components/FormColorPicker.svelte';
  import { explainDisabled } from "../../lib/actions/explainDisabled";
  import { m, dateLocale } from "../../lib/i18n";
  /**
   * Console d'annonces globales.
   *
   * Réécrite autour de trois manques de la version précédente :
   *   1. aucune façon d'attacher une image - seule une URL était acceptée, et
   *      les liens dont on dispose naturellement (CDN Discord signé, `data:`)
   *      n'apparaissent jamais dans un embed ;
   *   2. aucun retour par serveur - deux compteurs agrégés, sans dire quels
   *      serveurs avaient échoué ni pourquoi ;
   *   3. aucun moyen de préparer une annonce (modèle) ni de la programmer.
   */
  import { onMount } from "svelte";
  import { toast } from "../../lib/stores/toast.svelte";
  import { confirmDialog } from "../../lib/stores/confirmDialog.svelte";
  import {
    sendBroadcast,
    fetchBroadcastHistory,
    deleteBroadcastLog,
    fetchBroadcastEmojis,
    fetchBroadcastChannels,
    setBroadcastChannel,
    setBroadcastSource,
    subscribeAllBroadcastGuilds,
    subscribeBroadcastGuild,
    fetchBroadcastMedia,
    deleteBroadcastMedia,
    fetchBroadcastTemplates,
    createBroadcastTemplate,
    deleteBroadcastTemplate,
    fetchBroadcastDeliveries,
    fetchBroadcastPoll,
    fetchBroadcastFeedback,
    type BroadcastFeedbackEntry,
    cancelScheduledBroadcast,
    type BroadcastPollResults,
    type BroadcastPayload,
    type BroadcastLogEntry,
    type BroadcastEmoji,
    type BroadcastGuildConfig,
    type BroadcastSourceConfig,
    type BroadcastSubscribeAllSummary,
    type BroadcastMedia,
    type BroadcastTemplate,
    type BroadcastDelivery,
    type BroadcastResult,
  } from "../../lib/api";
  import Papicon from "../../lib/components/Papicon.svelte";
  import Modal from "../../lib/components/Modal.svelte";
  import AdminShell from "../../lib/components/admin/AdminShell.svelte";
  import AdminCard from "../../lib/components/admin/AdminCard.svelte";
  import AdminBadge from "../../lib/components/admin/AdminBadge.svelte";
  import AdminTable from "../../lib/components/admin/AdminTable.svelte";
  import AdminToolbar from "../../lib/components/admin/AdminToolbar.svelte";
  import AdminDrawer from "../../lib/components/admin/AdminDrawer.svelte";
  import BroadcastImageField from "../../lib/components/admin/BroadcastImageField.svelte";
  import DiscordEmbedPreview from "../../lib/components/admin/DiscordEmbedPreview.svelte";
  import type {
    AdminTableColumn,
    AdminTone,
  } from "../../lib/components/admin/types";
  import { Button, FilterPills } from "../../lib/components/ui";

  type Tab = "compose" | "media" | "templates" | "channels" | "history";

  // ── Composition ───────────────────────────────────────────────────────────
  let title = $state("📢 Annonce Globale Kotbo");
  let message = $state("");
  let color = $state("#5865F2");
  let thumbnailUrl = $state("");
  let imageUrl = $state("");
  let footerText = $state("Système d'annonce globale Kotbo");
  // Version anglaise obligatoire : elle part dans le salon EN, suivi par les serveurs non FR.
  const DEFAULT_TITLE_EN = "📢 Kotbo Global Announcement";
  const DEFAULT_FOOTER_EN = "Kotbo global announcement system";
  let titleEn = $state(DEFAULT_TITLE_EN);
  let messageEn = $state("");
  let footerEn = $state(DEFAULT_FOOTER_EN);
  let imageUrlEn = $state("");
  let scheduleEnabled = $state(false);
  let scheduledAt = $state("");
  let pollEnabled = $state(false);
  let pollOptions = $state<string[]>(["", ""]);
  let pollClosesAt = $state("");
  let feedbackEnabled = $state(false);
  let feedbackLabel = $state("Donner mon avis");
  let feedbackEntries = $state<BroadcastFeedbackEntry[] | null>(null);

  // ── État de page ──────────────────────────────────────────────────────────
  let activeTab = $state<Tab>("compose");
  let loading = $state(true);
  let sending = $state(false);
  let showConfirm = $state(false);
  let showEmojiPicker = $state(false);
  let pickerTarget = $state<"title" | "message">("message");
  let lastResult = $state<BroadcastResult | null>(null);

  let history = $state<BroadcastLogEntry[]>([]);
  let emojis = $state<BroadcastEmoji[]>([]);
  let guilds = $state<BroadcastGuildConfig[]>([]);
  let mediaLibrary = $state<{
    media: BroadcastMedia[];
    usedBytes: number;
    quotaBytes: number;
  }>({
    media: [],
    usedBytes: 0,
    quotaBytes: 0,
  });
  let templates = $state<BroadcastTemplate[]>([]);

  let channelSearch = $state("");
  let channelFilter = $state("TODO");
  let savingChannel = $state<string | null>(null);
  let sourceChannel = $state<BroadcastSourceConfig | null>(null);
  let sourceGuildId = $state("");
  let sourceChannelId = $state("");
  let savingSource = $state(false);
  let sourceChannelEn = $state<BroadcastSourceConfig | null>(null);
  let sourceGuildIdEn = $state("");
  let sourceChannelIdEn = $state("");
  let savingSourceEn = $state(false);
  let subscribingAll = $state(false);
  let subscribingGuildId = $state<string | null>(null);
  let subscribeSummary = $state<BroadcastSubscribeAllSummary | null>(null);
  let historySort = $state("createdAt");
  let historyDir = $state<"asc" | "desc">("desc");

  // Rapport de diffusion
  let deliveryDrawerOpen = $state(false);
  let deliveryLog = $state<BroadcastLogEntry | null>(null);
  let deliveries = $state<BroadcastDelivery[]>([]);
  let deliveryFilter = $state<"ALL" | "SENT" | "FAILED" | "SKIPPED">("ALL");
  let deliveriesLoading = $state(false);
  let pollResults = $state<BroadcastPollResults | null>(null);

  // Modèles
  let showTemplateModal = $state(false);
  let templateName = $state("");

  // ── Améliorations ergonomiques de la zone de diffusion ─────────────────────
  let simulating = $state(false);
  let showTemplatePickerModal = $state(false);
  let showMediaPickerModal = $state(false);
  let mediaPickerTarget = $state<"image" | "imageEn" | "thumbnail">("image");
  let emojiSearch = $state("");
  let messageTextarea = $state<HTMLTextAreaElement | null>(null);

  const COLOR_PRESETS = [
    { hex: "#5865F2", label: "Discord" },
    { hex: "#57F287", label: "Succès" },
    { hex: "#FEE75C", label: "Attention" },
    { hex: "#ED4245", label: "Alerte" },
    { hex: "#EB459E", label: "Kotbo" },
    { hex: "#00B0F4", label: "Info" },
    { hex: "#2B2D31", label: "Sombre" },
  ];

  // ── Dérivés ───────────────────────────────────────────────────────────────
  const needsConfigCount = $derived(
    guilds.filter((g) => g.id !== sourceChannel?.guildId && g.channelStatus !== "OK").length,
  );
  /** Serveurs que le dernier abonnement n'a pas pu atteindre : ils ne recevront pas les annonces. */
  const unsubscribed = $derived(
    (subscribeSummary?.results ?? []).filter(
      (r) => r.status === "SKIPPED" || r.status === "FAILED",
    ),
  );

  const channelConfigList = $derived(
    guilds
      .filter((g) => channelFilter === "ALL" || (g.id !== sourceChannel?.guildId && g.channelStatus !== "OK"))
      .filter(
        (g) =>
          g.name.toLowerCase().includes(channelSearch.toLowerCase()) ||
          g.id.includes(channelSearch),
      ),
  );

  /** Limites Discord : dépasser produit un rejet API, pas un message tronqué. */
  const titleOver = $derived(title.length > 256);
  const messageOver = $derived(message.length > 4000);
  const footerOver = $derived(footerText.length > 2048);
  const enOver = $derived(
    titleEn.length > 256 || messageEn.length > 4000 || footerEn.length > 2048,
  );

  const scheduleInvalid = $derived(
    scheduleEnabled &&
      (!scheduledAt || new Date(scheduledAt).getTime() < Date.now() - 60_000),
  );

  const cleanPollOptions = $derived([
    ...new Set(pollOptions.map((o) => o.trim()).filter(Boolean)),
  ]);

  const pollInvalid = $derived(
    pollEnabled &&
      (cleanPollOptions.length < 2 ||
        cleanPollOptions.length > 5 ||
        cleanPollOptions.some((o) => o.length > 80)),
  );

  const feedbackInvalid = $derived(
    feedbackEnabled &&
      (!feedbackLabel.trim() || feedbackLabel.trim().length > 80),
  );

  const canSend = $derived(
    message.trim().length > 0 &&
      messageEn.trim().length > 0 &&
      !enOver &&
      !titleOver &&
      !messageOver &&
      !footerOver &&
      !scheduleInvalid &&
      !pollInvalid &&
      !feedbackInvalid &&
      Boolean(sourceChannel),
  );

  const canSendReason = $derived.by(() => {
    if (!message.trim()) return "Renseignez un message pour pouvoir diffuser";
    if (!messageEn.trim())
      return "Renseignez la version anglaise de l’annonce (obligatoire)";
    if (enOver) return "La version anglaise dépasse une limite Discord";
    if (titleOver) return "Le titre dépasse la limite de 256 caractères";
    if (messageOver) return "Le message dépasse la limite de 4000 caractères";
    if (footerOver)
      return "Le pied de page dépasse la limite de 2048 caractères";
    if (pollInvalid)
      return "Un sondage demande entre 2 et 5 options distinctes (max 80 car.)";
    if (feedbackInvalid)
      return "Renseignez un libellé de bouton d’avis (max 80 car.)";
    if (scheduleInvalid)
      return "La date de programmation doit être dans le futur";
    if (!sourceChannel)
      return "Choisissez d’abord le serveur principal et son salon d’annonces (onglet Salons)";
    return "";
  });

  const broadcastStatus = $derived.by(() => {
    if (!canSend) {
      return {
        tone: "warning" as AdminTone,
        label: "Brouillon incomplet",
        icon: "AlertCircle",
      };
    }
    if (scheduleEnabled) {
      return {
        tone: "info" as AdminTone,
        label: "Prêt (programmé)",
        icon: "Clock",
      };
    }
    return {
      tone: "success" as AdminTone,
      label: "Prêt à diffuser",
      icon: "CheckCircle",
    };
  });

  const preflightDetails = $derived([
    {
      label: "Salon source (V2)",
      value: sourceChannel ? "Configuré" : "Non configuré",
      subvalue: "Discord V2 + Notif Dash (sans MP)",
      tone: sourceChannel ? ("success" as AdminTone) : ("danger" as AdminTone),
      icon: "Hash",
    },
    {
      label: "Mode d’envoi",
      value: scheduleEnabled
        ? scheduledAt
          ? `Le ${new Date(scheduledAt).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`
          : "Date invalide"
        : "Diffusion immédiate",
      subvalue: scheduleEnabled ? "Envoi autonome" : "Instantané",
      tone: scheduleInvalid ? ("danger" as AdminTone) : ("info" as AdminTone),
      icon: scheduleEnabled ? "Clock" : "Zap",
    },
    {
      label: "Contenu & Visuels",
      value: `${message.length}/4000 car.`,
      subvalue:
        imageUrl && thumbnailUrl
          ? "Image + Vignette"
          : imageUrl
            ? "Image attachée"
            : thumbnailUrl
              ? "Vignette attachée"
              : "Texte seul",
      tone: messageOver
        ? ("danger" as AdminTone)
        : message.trim().length > 0
          ? ("success" as AdminTone)
          : ("warning" as AdminTone),
      icon: "FileText",
    },
  ]);

  const filteredEmojis = $derived(
    emojiSearch.trim()
      ? emojis.filter(
          (e) =>
            e.key.toLowerCase().includes(emojiSearch.toLowerCase()) ||
            e.discordName.toLowerCase().includes(emojiSearch.toLowerCase()),
        )
      : emojis,
  );

  const sortedHistory = $derived.by(() => {
    const rows = [...history];
    const direction = historyDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      switch (historySort) {
        case "title":
          return a.title.localeCompare(b.title, "fr") * direction;
        case "successCount":
          return (a.successCount - b.successCount) * direction;
        case "failCount":
          return (a.failCount - b.failCount) * direction;
        case "status":
          return a.status.localeCompare(b.status) * direction;
        default:
          return (
            (new Date(a.createdAt).getTime() -
              new Date(b.createdAt).getTime()) *
            direction
          );
      }
    });
    return rows;
  });

  const visibleDeliveries = $derived(
    deliveryFilter === "ALL"
      ? deliveries
      : deliveries.filter((d) => d.status === deliveryFilter),
  );

  const scheduledCount = $derived(
    history.filter((log) => log.status === "SCHEDULED").length,
  );

  // ── Chargement ────────────────────────────────────────────────────────────
  onMount(() => {
    void reloadAll();
  });

  async function reloadAll() {
    loading = true;
    try {
      const [hist, emojiData, channelData, media, tpl] = await Promise.all([
        fetchBroadcastHistory(50),
        fetchBroadcastEmojis(),
        fetchBroadcastChannels(),
        fetchBroadcastMedia().catch(() => ({
          media: [],
          usedBytes: 0,
          quotaBytes: 0,
        })),
        fetchBroadcastTemplates().catch(() => ({ templates: [] })),
      ]);
      history = hist?.logs ?? [];
      emojis = emojiData?.emojis ?? [];
      guilds = channelData?.guilds ?? [];
      sourceChannel = channelData?.sourceChannel ?? null;
      sourceGuildId = sourceChannel?.guildId ?? "";
      sourceChannelId = sourceChannel?.channelId ?? "";
      sourceChannelEn = channelData?.sourceChannelEn ?? null;
      sourceGuildIdEn = sourceChannelEn?.guildId ?? "";
      sourceChannelIdEn = sourceChannelEn?.channelId ?? "";
      mediaLibrary = media ?? { media: [], usedBytes: 0, quotaBytes: 0 };
      templates = tpl?.templates ?? [];
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.d7_loading_error());
    } finally {
      loading = false;
    }
  }

  // ── Rendu des emojis ──────────────────────────────────────────────────────
  /**
   * Raccourcis `:nom:` remplacés comme le bot le fera à l'envoi. Les formes
   * complètes `<:nom:id>` sont lues d'abord, pour ne pas y prendre un `:nom:`.
   */
  function replaceEmojis(text: string, replacement: (emoji: BroadcastEmoji) => string, fullForms: boolean): string {
    if (!text) return "";
    const byName = new Map<string, BroadcastEmoji>();
    for (const emoji of emojis) {
      const discordName = emoji.formatted.match(/<a?:(\w+):\d+>/)?.[1];
      if (!discordName) continue;
      byName.set(discordName, emoji);
      byName.set(emoji.key, emoji);
    }
    return text.replace(/<a?:(\w+):\d+>|:(\w+):/g, (whole, fullName: string | undefined, shortName: string | undefined) => {
      const emoji = byName.get(fullName ?? shortName ?? '');
      if (!emoji || (fullName && !fullForms)) return whole;
      return replacement(emoji);
    });
  }

  /** Description : émojis du serveur, en `<:nom:id>` affiché par la lib. */
  function renderEmojiPreview(text: string): string {
    return replaceEmojis(text, (emoji) => emoji.formatted, false);
  }

  /** Titre et pied : Discord n'y affiche pas les émojis du serveur, l'équivalent unicode les remplace. */
  function renderTitlePreview(text: string): string {
    return replaceEmojis(text, (emoji) => emoji.unicode || "❓", true);
  }

  /** Images des émojis du serveur, pour l'aperçu. */
  const emojiEntities = $derived.by(() => {
    const result: Record<string, { name: string; image: string }> = {};
    for (const emoji of emojis) {
      const match = emoji.formatted.match(/<(a?):(\w+):(\d+)>/);
      if (match) result[match[3]] = { name: match[2], image: `https://cdn.discordapp.com/emojis/${match[3]}.${match[1] ? "gif" : "webp"}?size=48` };
    }
    return result;
  });

  function insertAtCursor(text: string) {
    if (!messageTextarea) {
      message += text;
      return;
    }
    const start = messageTextarea.selectionStart ?? message.length;
    const end = messageTextarea.selectionEnd ?? message.length;
    const before = message.slice(0, start);
    const after = message.slice(end);
    message = `${before}${text}${after}`;
    const newPos = start + text.length;
    setTimeout(() => {
      if (messageTextarea) {
        messageTextarea.focus();
        messageTextarea.setSelectionRange(newPos, newPos);
      }
    }, 0);
  }

  function wrapSelection(prefix: string, suffix: string) {
    if (!messageTextarea) {
      message += `${prefix}${suffix}`;
      return;
    }
    const start = messageTextarea.selectionStart ?? 0;
    const end = messageTextarea.selectionEnd ?? 0;
    const selected = message.slice(start, end);
    const placeholder = selected || "texte";
    const before = message.slice(0, start);
    const after = message.slice(end);
    message = `${before}${prefix}${placeholder}${suffix}${after}`;
    setTimeout(() => {
      if (messageTextarea) {
        messageTextarea.focus();
        const selStart = start + prefix.length;
        const selEnd = selStart + placeholder.length;
        messageTextarea.setSelectionRange(selStart, selEnd);
      }
    }, 0);
  }

  function applyFormat(
    actionType:
      | "bold"
      | "italic"
      | "underline"
      | "strike"
      | "spoiler"
      | "code"
      | "codeblock"
      | "quote"
      | "link"
      | "everyone"
      | "here",
  ) {
    switch (actionType) {
      case "bold":
        wrapSelection("**", "**");
        break;
      case "italic":
        wrapSelection("*", "*");
        break;
      case "underline":
        wrapSelection("__", "__");
        break;
      case "strike":
        wrapSelection("~~", "~~");
        break;
      case "spoiler":
        wrapSelection("||", "||");
        break;
      case "code":
        wrapSelection("`", "`");
        break;
      case "codeblock":
        wrapSelection("```\n", "\n```");
        break;
      case "quote":
        wrapSelection("> ", "");
        break;
      case "link":
        wrapSelection("[", "](https://)");
        break;
      case "everyone":
        insertAtCursor(" @everyone ");
        break;
      case "here":
        insertAtCursor(" @here ");
        break;
    }
  }

  function formatToLocalDateTimeInput(date: Date): string {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    const hh = String(date.getHours()).padStart(2, "0");
    const min = String(date.getMinutes()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
  }

  function setSchedulePreset(hoursAhead: number) {
    const date = new Date(Date.now() + hoursAhead * 60 * 60 * 1000);
    const coeff = 1000 * 60 * 5;
    const rounded = new Date(Math.ceil(date.getTime() / coeff) * coeff);
    scheduledAt = formatToLocalDateTimeInput(rounded);
    scheduleEnabled = true;
  }

  function setScheduleTonight() {
    const now = new Date();
    const tonight = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      20,
      0,
      0,
    );
    if (tonight.getTime() <= now.getTime()) {
      tonight.setDate(tonight.getDate() + 1);
    }
    scheduledAt = formatToLocalDateTimeInput(tonight);
    scheduleEnabled = true;
  }

  function setScheduleTomorrowMorning() {
    const now = new Date();
    const tomorrow = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
      10,
      0,
      0,
    );
    scheduledAt = formatToLocalDateTimeInput(tomorrow);
    scheduleEnabled = true;
  }

  async function resetDraft() {
    if (
      message.trim().length > 0 ||
      (title && title !== "📢 Annonce Globale Kotbo")
    ) {
      if (
        !(await confirmDialog.danger(
          "Réinitialiser le brouillon d’annonce ? Tout le contenu non enregistré sera perdu.",
        ))
      ) {
        return;
      }
    }
    title = "📢 Annonce Globale Kotbo";
    message = "";
    color = "#5865F2";
    thumbnailUrl = "";
    imageUrl = "";
    footerText = "Système d'annonce globale Kotbo";
    titleEn = DEFAULT_TITLE_EN;
    messageEn = "";
    footerEn = DEFAULT_FOOTER_EN;
    imageUrlEn = "";
    scheduleEnabled = false;
    scheduledAt = "";
    pollEnabled = false;
    pollOptions = ["", ""];
    pollClosesAt = "";
    feedbackEnabled = false;
    feedbackLabel = "Donner mon avis";
    lastResult = null;
    toast.success(m.bcast_draft_reset());
  }

  function openMediaPicker(targetType: "image" | "imageEn" | "thumbnail") {
    mediaPickerTarget = targetType;
    showMediaPickerModal = true;
  }

  function selectMedia(media: BroadcastMedia) {
    if (mediaPickerTarget === "image") {
      imageUrl = media.url;
    } else if (mediaPickerTarget === "imageEn") {
      imageUrlEn = media.url;
    } else {
      thumbnailUrl = media.url;
    }
    showMediaPickerModal = false;
    toast.success(m.abc_image_selected());
  }

  function openEmojiPickerFor(targetField: "title" | "message") {
    pickerTarget = targetField;
    emojiSearch = "";
    showEmojiPicker = true;
  }

  function insertEmoji(emoji: BroadcastEmoji) {
    const name =
      emoji.formatted.match(/<a?:(\w+):\d+>/)?.[1] ||
      emoji.discordName ||
      emoji.key;
    if (pickerTarget === "title") {
      title += ` :${name}: `;
    } else {
      insertAtCursor(` :${name}: `);
    }
    showEmojiPicker = false;
  }

  // ── Envoi ─────────────────────────────────────────────────────────────────
  function buildPayload(dryRun: boolean): BroadcastPayload {
    return {
      title: title.trim() || undefined,
      message: message.trim(),
      color: color || undefined,
      thumbnailUrl: thumbnailUrl.trim() || undefined,
      imageUrl: imageUrl.trim() || undefined,
      footerText: footerText.trim() || undefined,
      translations: {
        en: {
          title: titleEn.trim() || undefined,
          message: messageEn.trim(),
          footerText: footerEn.trim() || undefined,
          imageUrl: imageUrlEn.trim() || undefined,
        },
      },
      pollOptions: pollEnabled ? cleanPollOptions : undefined,
      pollClosesAt:
        (pollEnabled || feedbackEnabled) && pollClosesAt
          ? new Date(pollClosesAt).toISOString()
          : undefined,
      feedbackLabel:
        feedbackEnabled && feedbackLabel.trim()
          ? feedbackLabel.trim()
          : undefined,
      dryRun,
      scheduledAt:
        !dryRun && scheduleEnabled && scheduledAt
          ? new Date(scheduledAt).toISOString()
          : undefined,
    };
  }

  async function handleDryRun() {
    if (!canSend) {
      toast.error(m.abc_form_incomplete());
      return;
    }
    simulating = true;
    try {
      const result = await sendBroadcast(buildPayload(true));
      lastResult = result;
      for (const warning of result.warnings ?? []) toast.warning(warning);
      toast.success(m.abc_dry_run_result({ count: guilds.length }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_dry_run_error());
    } finally {
      simulating = false;
    }
  }

  async function confirmSend() {
    sending = true;
    try {
      const result = await sendBroadcast(buildPayload(false));
      lastResult = result;
      showConfirm = false;

      if (result.scheduled) {
        toast.success(
          m.abc_scheduled({
            date: new Date(result.scheduledAt!).toLocaleString(dateLocale()),
          }),
        );
      } else {
        toast.success(
          m.abc_sent({
            success: result.successCount,
            failed: result.failCount,
            total: result.totalTargeted,
          }),
        );
        message = "";
      }

      history = (await fetchBroadcastHistory(50)).logs;
      activeTab = "history";
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_send_error());
    } finally {
      sending = false;
    }
  }

  // ── Historique ────────────────────────────────────────────────────────────
  async function openDeliveries(log: BroadcastLogEntry) {
    deliveryLog = log;
    deliveryFilter = "ALL";
    deliveryDrawerOpen = true;
    deliveriesLoading = true;
    pollResults = null;
    feedbackEntries = null;
    try {
      [deliveries, pollResults, feedbackEntries] = await Promise.all([
        fetchBroadcastDeliveries(log.id).then((r) => r.deliveries),
        log.pollOptions?.length
          ? fetchBroadcastPoll(log.id)
          : Promise.resolve(null),
        log.feedbackLabel
          ? fetchBroadcastFeedback(log.id).then((r) => r.feedbacks)
          : Promise.resolve(null),
      ]);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : m.abc_report_load_error(),
      );
      deliveries = [];
    } finally {
      deliveriesLoading = false;
    }
  }

  async function handleCancel(log: BroadcastLogEntry) {
    if (
      !(await confirmDialog.danger(
        `Annuler l'annonce programmée « ${log.title} » ?`,
      ))
    )
      return;
    try {
      await cancelScheduledBroadcast(log.id);
      history = (await fetchBroadcastHistory(50)).logs;
      toast.success(m.abc_cancelled());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_cancel_error());
    }
  }

  async function handleDeleteLog(id: string) {
    if (
      !(await confirmDialog.danger("Supprimer cette entrée de l’historique ?"))
    )
      return;
    try {
      await deleteBroadcastLog(id);
      history = history.filter((log) => log.id !== id);
      toast.success(m.abc_entry_deleted());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.home_delete_error());
    }
  }

  function reuse(log: BroadcastLogEntry | BroadcastTemplate) {
    title = log.title ?? "";
    message = log.message;
    color = log.color;
    thumbnailUrl = log.thumbnailUrl ?? "";
    imageUrl = log.imageUrl ?? "";
    footerText = log.footerText ?? "";
    titleEn = log.translations?.en?.title ?? DEFAULT_TITLE_EN;
    messageEn = log.translations?.en?.message ?? "";
    footerEn = log.translations?.en?.footerText ?? DEFAULT_FOOTER_EN;
    imageUrlEn = log.translations?.en?.imageUrl ?? "";
    if ("pollOptions" in log && log.pollOptions?.length) {
      pollEnabled = true;
      pollOptions = [...log.pollOptions];
      feedbackEnabled = false;
    } else if ("feedbackLabel" in log && log.feedbackLabel) {
      feedbackEnabled = true;
      feedbackLabel = log.feedbackLabel;
      pollEnabled = false;
    } else {
      pollEnabled = false;
      feedbackEnabled = false;
    }
    pollClosesAt = "";
    scheduleEnabled = false;
    activeTab = "compose";
    toast.success(m.abc_content_loaded());
  }

  // ── Modèles ───────────────────────────────────────────────────────────────
  async function saveTemplate() {
    if (!templateName.trim()) {
      toast.error(m.abc_template_name_required());
      return;
    }
    try {
      await createBroadcastTemplate({
        ...buildPayload(false),
        name: templateName.trim(),
      });
      templates = (await fetchBroadcastTemplates()).templates;
      showTemplateModal = false;
      templateName = "";
      toast.success(m.abc_template_saved());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_save_error());
    }
  }

  async function removeTemplate(id: string) {
    if (!(await confirmDialog.danger("Supprimer ce modèle ?"))) return;
    try {
      await deleteBroadcastTemplate(id);
      templates = templates.filter((t) => t.id !== id);
      toast.success(m.abc_template_deleted());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.home_delete_error());
    }
  }

  // ── Médias ────────────────────────────────────────────────────────────────
  async function removeMedia(media: BroadcastMedia) {
    const used =
      media.usageCount > 0
        ? ` Elle a servi dans ${media.usageCount} annonce(s) : les embeds déjà publiés afficheront « Échec du chargement de l’image ».`
        : "";
    if (!(await confirmDialog.danger(`Supprimer ${media.fileName} ?${used}`)))
      return;
    try {
      await deleteBroadcastMedia(media.id);
      mediaLibrary = await fetchBroadcastMedia();
      toast.success(m.abc_image_deleted());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.home_delete_error());
    }
  }

  async function copyMediaUrl(media: BroadcastMedia) {
    try {
      await navigator.clipboard.writeText(media.url);
      toast.success(m.ste_link_copied());
    } catch {
      toast.error(m.abc_copy_failed());
    }
  }

  // ── Salons ────────────────────────────────────────────────────────────────
  const sourceGuild = $derived(
    guilds.find((g) => g.id === sourceGuildId) ?? null,
  );
  const sourceAnnouncementChannels = $derived(
    (sourceGuild?.channels ?? []).filter((ch) => ch.type === 5),
  );

  async function saveSourceChannel() {
    savingSource = true;
    try {
      const clear = !sourceGuildId || !sourceChannelId;
      const res = await setBroadcastSource(
        clear ? null : sourceGuildId,
        clear ? null : sourceChannelId,
      );
      sourceChannel = res.sourceChannel;
      if (!res.sourceChannel) {
        sourceGuildId = "";
        sourceChannelId = "";
        subscribeSummary = null;
        toast.success(m.abc_source_removed());
      } else if (res.subscribeSummary) {
        subscribeSummary = res.subscribeSummary;
        await reloadAll();
        if (res.subscribeSummary.total > 0) {
          toast.success(
            m.abc_subscribe_all_done({
              subscribed: res.subscribeSummary.subscribed,
              already: res.subscribeSummary.alreadySubscribed,
              skipped: res.subscribeSummary.skipped,
              failed: res.subscribeSummary.failed,
            }),
          );
        } else {
          toast.success(m.abc_source_saved());
        }
      } else {
        await reloadAll();
        toast.success(m.abc_source_saved());
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_config_error());
    } finally {
      savingSource = false;
    }
  }

  const sourceGuildEn = $derived(
    guilds.find((g) => g.id === sourceGuildIdEn) ?? null,
  );
  const sourceAnnouncementChannelsEn = $derived(
    (sourceGuildEn?.channels ?? []).filter((ch) => ch.type === 5),
  );

  async function saveSourceChannelEn(clear = false) {
    savingSourceEn = true;
    try {
      const res = await setBroadcastSource(
        clear ? null : sourceGuildIdEn,
        clear ? null : sourceChannelIdEn,
        "en",
      );
      sourceChannelEn = res.sourceChannel;
      if (!res.sourceChannel) {
        sourceGuildIdEn = "";
        sourceChannelIdEn = "";
      }
      if (res.subscribeSummary) subscribeSummary = res.subscribeSummary;
      await reloadAll();
      toast.success(m.abc_source_saved());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_config_error());
    } finally {
      savingSourceEn = false;
    }
  }

  async function clearSourceChannel() {
    sourceGuildId = "";
    sourceChannelId = "";
    await saveSourceChannel();
  }

  async function handleSubscribeAll() {
    subscribingAll = true;
    try {
      const summary = await subscribeAllBroadcastGuilds();
      subscribeSummary = summary;
      await reloadAll();
      toast.success(
        m.abc_subscribe_all_done({
          subscribed: summary.subscribed,
          already: summary.alreadySubscribed,
          skipped: summary.skipped,
          failed: summary.failed,
        }),
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_config_error());
    } finally {
      subscribingAll = false;
    }
  }

  async function handleSubscribeGuild(guild: BroadcastGuildConfig) {
    subscribingGuildId = guild.id;
    try {
      const res = await subscribeBroadcastGuild(guild.id);
      if (res.status === "SUBSCRIBED") {
        toast.success(
          m.abc_subscribed({
            guild: guild.name,
            channel: res.channelName ?? res.channelId,
          }),
        );
        await reloadAll();
      } else if (res.status === "ALREADY_SUBSCRIBED") {
        toast.info(
          m.abc_already_subscribed({
            guild: guild.name,
            channel: res.channelName ?? res.channelId,
          }),
        );
      } else if (res.status === "SKIPPED") {
        toast.warning(
          m.abc_subscribe_skipped({
            guild: guild.name,
            reason: res.reason ?? m.abc_no_compatible_channel(),
          }),
        );
      } else {
        toast.error(
          m.abc_subscribe_failed({
            guild: guild.name,
            reason: res.reason ?? m.abc_subscribe_failed_default(),
          }),
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_config_error());
    } finally {
      subscribingGuildId = null;
    }
  }

  async function saveChannelFor(
    guild: BroadcastGuildConfig,
    channelId: string | null,
  ) {
    savingChannel = guild.id;
    try {
      const res = await setBroadcastChannel(guild.id, channelId);
      const channel = channelId
        ? (guild.channels.find((c) => c.id === channelId) ?? null)
        : null;
      guilds = guilds.map((g) =>
        g.id === guild.id
          ? {
              ...g,
              broadcastChannelId: channelId,
              broadcastChannelName: channel?.name ?? null,
              channelStatus: channelId ? ("OK" as const) : ("UNSET" as const),
            }
          : g,
      );
      if (res.subscription?.status === "SUBSCRIBED") {
        toast.success(
          m.abc_channel_set_subscribed({
            label: m.abc_channel_set({
              channel: channel?.name ?? "",
              guild: guild.name,
            }),
          }),
        );
      } else if (res.subscription?.status === "FAILED") {
        toast.warning(
          m.abc_channel_set_not_subscribed({
            label: m.abc_channel_set({
              channel: channel?.name ?? "",
              guild: guild.name,
            }),
            reason: res.subscription.reason ?? "",
          }),
        );
      } else {
        toast.success(
          channelId
            ? m.abc_channel_set({
                channel: channel?.name ?? "",
                guild: guild.name,
              })
            : m.abc_channel_removed({ guild: guild.name }),
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.abc_config_error());
    } finally {
      savingChannel = null;
    }
  }

  // ── Utilitaires d'affichage ───────────────────────────────────────────────
  const statusTone: Record<string, AdminTone> = {
    SENT: "success",
    SENDING: "info",
    SCHEDULED: "warning",
    CANCELLED: "neutral",
    FAILED: "danger",
    DRAFT: "neutral",
  };
  const statusLabel: Record<string, string> = {
    SENT: "Envoyée",
    SENDING: "En cours",
    SCHEDULED: "Programmée",
    CANCELLED: "Annulée",
    FAILED: "Échec",
    DRAFT: "Brouillon",
  };
  const deliveryTone: Record<string, AdminTone> = {
    SENT: "success",
    FAILED: "danger",
    SKIPPED: "warning",
  };
  const deliveryLabel: Record<string, string> = {
    SENT: "Envoyé",
    FAILED: "Échec",
    SKIPPED: "Ignoré",
  };

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} o`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
    return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
  }

  function formatDate(value: string): string {
    return new Date(value).toLocaleString("fr-FR", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const historyColumns: AdminTableColumn[] = [
    { key: "title", label: "Annonce", sortKey: "title" },
    { key: "status", label: "Statut", sortKey: "status", width: "w-32" },
    {
      key: "reach",
      label: "Diffusion",
      sortKey: "successCount",
      align: "right",
      width: "w-40",
    },
    {
      key: "date",
      label: "Date",
      sortKey: "createdAt",
      align: "right",
      width: "w-40",
      hideBelow: "md",
    },
    { key: "actions", label: "", width: "w-32", align: "right" },
  ];

  const tabs: { id: Tab; label: string; icon: string; badge?: number }[] =
    $derived([
      { id: "compose", label: "Composer", icon: "Pencil" },
      {
        id: "media",
        label: "Images",
        icon: "Image",
        badge: mediaLibrary.media.length,
      },
      {
        id: "templates",
        label: "Modèles",
        icon: "Bookmark",
        badge: templates.length,
      },
      {
        id: "channels",
        label: "Salons",
        icon: "Hash",
        badge: needsConfigCount,
      },
      {
        id: "history",
        label: "Historique",
        icon: "Clock",
        badge: scheduledCount,
      },
    ]);
</script>

<AdminShell
  title="Annonces globales"
  description="Composez, programmez et diffusez une annonce vers l’ensemble des serveurs Kotbo, avec un rapport de livraison serveur par serveur."
>
  {#snippet actions()}
    <Button icon="RefreshCw" {loading} onclick={reloadAll}>Actualiser</Button>
  {/snippet}

  <FilterPills
    label="Vues des annonces"
    value={activeTab}
    onchange={(v) => (activeTab = v)}
    options={tabs.map((tab) => ({
      value: tab.id,
      label: tab.label,
      count: tab.badge,
    }))}
  />

  {#if activeTab === "compose"}
    <div class="space-y-5">
      <!-- Barre d'état & actions rapides (Centre de commande rapide) -->
      <div
        class="rounded-2xl border border-outline-variant/20 bg-surface-container-low/70 backdrop-blur-xs p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 shadow-xs"
      >
        <div class="flex items-center gap-3 min-w-0">
          <div
            class="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 {canSend
              ? 'bg-primary/12 text-primary'
              : 'bg-on-surface/6 text-on-surface-variant'}"
          >
            <Papicon icon="Send" size={18} />
          </div>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-sm font-bold text-on-surface truncate"
                >Diffusion Kotbo</span
              >
              <AdminBadge
                size="sm"
                label={broadcastStatus.label}
                tone={broadcastStatus.tone}
              />
            </div>
            <p class="text-2xs text-on-surface-variant truncate">
              {guilds.length} serveur(s) abonnés via Discord · {message.length}/4000
              car. · {scheduleEnabled
                ? scheduledAt
                  ? `Prévu le ${new Date(scheduledAt).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}`
                  : "Date à définir"
                : "Envoi immédiat"}
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 flex-wrap justify-end shrink-0">
          <!-- Modèles -->
          <button
            type="button"
            onclick={() => (showTemplatePickerModal = true)}
            class="h-9 px-3 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 border border-outline-variant/20 text-xs font-semibold text-on-surface-variant hover:text-on-surface transition inline-flex items-center gap-1.5"
            title="Charger un modèle d’annonce existant"
          >
            <Papicon icon="Bookmark" size={13} />
            <span>Modèles ({templates.length})</span>
          </button>

          <!-- Réinitialiser -->
          <button
            type="button"
            onclick={resetDraft}
            class="h-9 px-3 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 border border-outline-variant/20 text-xs font-semibold text-on-surface-variant hover:text-error transition inline-flex items-center gap-1.5"
            title="Vider et réinitialiser le brouillon"
          >
            <Papicon icon="RotateCcw" size={13} />
            <span class="hidden sm:inline">Réinitialiser</span>
          </button>

          <!-- Simuler -->
          <button
            type="button"
            onclick={handleDryRun}
            disabled={!canSend || simulating}
            class="h-9 px-3.5 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 border border-outline-variant/20 text-xs font-semibold text-on-surface-variant hover:text-on-surface transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5"
            title={!canSend
              ? canSendReason
              : "Simuler la diffusion sans publier"}
          >
            {#if simulating}
              <span
                class="w-3 h-3 rounded-full border-2 border-primary border-t-transparent animate-spin"
              ></span>
              <span>Simulation…</span>
            {:else}
              <Papicon icon="Play" size={12} />
              <span>Simuler</span>
            {/if}
          </button>

          <!-- Action principale Envoyer / Programmer -->
          <button
            type="button"
            onclick={() => (showConfirm = true)}
            disabled={!canSend || sending}
            use:explainDisabled={canSendReason}
            class="btn btn-primary btn-sm h-9"
          >
            {#if sending}
              <span
                class="w-3 h-3 rounded-full border-2 border-white/40 border-t-white animate-spin"
              ></span>
              <span>Envoi…</span>
            {:else}
              <Papicon icon={scheduleEnabled ? "Clock" : "Send"} size={13} />
              <span>{scheduleEnabled ? "Programmer" : "Diffuser"}</span>
            {/if}
          </button>
        </div>
      </div>

      <!-- Grille 2 colonnes -->
      <div
        class="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_minmax(0,490px)] gap-5 items-start"
      >
        <!-- Formulaire de gauche -->
        <div class="space-y-5">
          <!-- 1. Rédaction du contenu -->
          <AdminCard
            title="Rédaction de l'annonce"
            icon="Pencil"
            tone="primary"
          >
            <div class="space-y-4">
              <!-- Titre -->
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label
                    for="bc-title"
                    class="text-xs font-semibold text-on-surface-variant"
                    >Titre</label
                  >
                  <span
                    class="text-2xs tabular-nums {titleOver
                      ? 'text-error font-semibold'
                      : 'text-on-surface-variant'}">{title.length}/256</span
                  >
                </div>
                <div class="flex gap-2">
                  <input
                    id="bc-title"
                    bind:value={title}
                    placeholder="Titre de l’annonce Discord"
                    class="flex-1 h-10 px-3 rounded-xl bg-surface-container-low/70 border text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/15 transition
                      {titleOver
                      ? 'border-error/50'
                      : 'border-field-border focus:border-primary/60'}"
                  />
                  <button
                    type="button"
                    onclick={() => openEmojiPickerFor("title")}
                    aria-label="Insérer un emoji dans le titre"
                    title="Choisir un emoji"
                    class="shrink-0 w-10 h-10 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center"
                  >
                    <Papicon icon="Smile" size={16} />
                  </button>
                </div>
                <p class="text-2xs text-on-surface-variant mt-1">
                  Les emojis personnalisés dans le titre sont convertis en
                  unicode par Discord.
                </p>
              </div>

              <!-- Message et barre d'outils Markdown -->
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label
                    for="bc-message"
                    class="text-xs font-semibold text-on-surface-variant"
                    >Message</label
                  >
                  <span
                    class="text-2xs tabular-nums {messageOver
                      ? 'text-error font-semibold'
                      : 'text-on-surface-variant'}">{message.length}/4000</span
                  >
                </div>

                <!-- Barre d'outils ergonomique Markdown Discord -->
                <div
                  class="rounded-t-xl border border-b-0 border-outline-variant/25 bg-surface-container-lowest/80 px-2 py-1.5 flex items-center gap-1 flex-wrap"
                >
                  <button
                    type="button"
                    onclick={() => applyFormat("bold")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center font-bold text-xs"
                    title="Gras (**texte**)"
                  >
                    B
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("italic")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center italic text-xs font-serif"
                    title="Italique (*texte*)"
                  >
                    I
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("underline")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center underline text-xs"
                    title="Souligné (__texte__)"
                  >
                    U
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("strike")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center line-through text-xs"
                    title="Barré (~~texte~~)"
                  >
                    S
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("spoiler")}
                    class="h-7 px-1.5 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center font-mono text-xs"
                    title="Spoiler (||texte||)"
                  >
                    ||...||
                  </button>

                  <div class="w-px h-4 bg-outline-variant/25 mx-1"></div>

                  <button
                    type="button"
                    onclick={() => applyFormat("code")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center font-mono text-xs"
                    title="Code en ligne (`code`)"
                  >
                    <Papicon icon="Code" size={13} />
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("codeblock")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center font-mono text-2xs"
                    title="Bloc de code (```...```)"
                  >
                    {`{ }`}
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("quote")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center font-mono text-xs"
                    title="Citation (> texte)"
                  >
                    <Papicon icon="MessageSquare" size={13} />
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("link")}
                    class="w-7 h-7 rounded-lg hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition flex items-center justify-center"
                    title="Lien ([nom](url))"
                  >
                    <Papicon icon="Link" size={13} />
                  </button>

                  <div class="w-px h-4 bg-outline-variant/25 mx-1"></div>

                  <button
                    type="button"
                    onclick={() => openEmojiPickerFor("message")}
                    class="h-7 px-2 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary transition inline-flex items-center gap-1 text-xs font-semibold"
                    title="Insérer un emoji personnalisé Kotbo"
                  >
                    <Papicon icon="Smile" size={12} />
                    <span>Emojis Kotbo</span>
                  </button>

                  <div
                    class="w-px h-4 bg-outline-variant/25 mx-1 hidden sm:block"
                  ></div>

                  <button
                    type="button"
                    onclick={() => applyFormat("everyone")}
                    class="h-7 px-2 rounded-lg bg-on-surface/5 hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition text-2xs font-semibold hidden sm:inline-flex items-center"
                    title="Insérer @everyone"
                  >
                    @everyone
                  </button>
                  <button
                    type="button"
                    onclick={() => applyFormat("here")}
                    class="h-7 px-2 rounded-lg bg-on-surface/5 hover:bg-on-surface/10 text-on-surface-variant hover:text-on-surface transition text-2xs font-semibold hidden sm:inline-flex items-center"
                    title="Insérer @here"
                  >
                    @here
                  </button>
                </div>

                <textarea
                  id="bc-message"
                  bind:this={messageTextarea}
                  bind:value={message}
                  rows="9"
                  placeholder="Rédigez l’annonce ici. Le Markdown Discord et les mentions sont prévisualisés en temps réel sur la droite."
                  class="w-full px-3 py-2.5 rounded-b-xl rounded-t-none bg-surface-container-low/70 border text-sm text-on-surface leading-relaxed resize-y
                    placeholder:text-on-surface-variant focus:outline-none focus:ring-2 focus:ring-primary/15 transition
                    {messageOver
                    ? 'border-error/50'
                    : 'border-field-border focus:border-primary/60'}"
                ></textarea>
              </div>

              <!-- Pied de page -->
              <div>
                <div class="flex items-center justify-between mb-1.5">
                  <label
                    for="bc-footer"
                    class="text-xs font-semibold text-on-surface-variant"
                    >Pied de page</label
                  >
                  <span
                    class="text-2xs tabular-nums {footerOver
                      ? 'text-error font-semibold'
                      : 'text-on-surface-variant'}"
                    >{footerText.length}/2048</span
                  >
                </div>
                <input
                  id="bc-footer"
                  bind:value={footerText}
                  class="w-full h-10 px-3 rounded-xl bg-surface-container-low/70 border text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/15 transition
                    {footerOver
                    ? 'border-error/50'
                    : 'border-field-border focus:border-primary/60'}"
                />
              </div>

              <!-- Version anglaise (obligatoire) -->
              <div class="space-y-3 rounded-xl border border-outline-variant/25 p-3">
                <p class="text-xs font-semibold text-on-surface-variant">
                  Version anglaise (obligatoire) — envoyée aux serveurs non francophones
                </p>
                <input
                  bind:value={titleEn}
                  aria-label="Titre anglais"
                  placeholder={DEFAULT_TITLE_EN}
                  class="w-full h-10 px-3 rounded-xl bg-surface-container-low/70 border border-field-border text-sm text-on-surface focus:outline-none focus:border-primary/60"
                />
                <textarea
                  bind:value={messageEn}
                  rows="6"
                  aria-label="Message anglais"
                  placeholder="Write the announcement in English."
                  class="w-full px-3 py-2.5 rounded-xl bg-surface-container-low/70 border text-sm text-on-surface leading-relaxed resize-y focus:outline-none focus:border-primary/60
                    {messageEn.length > 4000 ? 'border-error/50' : 'border-field-border'}"
                ></textarea>
                <input
                  bind:value={footerEn}
                  aria-label="Pied de page anglais"
                  class="w-full h-10 px-3 rounded-xl bg-surface-container-low/70 border border-field-border text-sm text-on-surface focus:outline-none focus:border-primary/60"
                />
                <div class="space-y-1.5">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-semibold text-on-surface-variant">{m.bcast_banner_en()}</span>
                    {#if mediaLibrary.media.length > 0}
                      <button
                        type="button"
                        onclick={() => openMediaPicker("imageEn")}
                        class="text-2xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                      >
                        <Papicon icon="Image" size={11} />
                        {m.bcast_media_library({ count: mediaLibrary.media.length })}
                      </button>
                    {/if}
                  </div>
                  <BroadcastImageField bind:value={imageUrlEn} label={m.bcast_banner_en()} />
                </div>
              </div>

              <!-- Couleur de l'embed -->
              <div>
                <label
                  for="bc-color"
                  class="text-xs font-semibold text-on-surface-variant mb-1.5 block"
                  >Couleur de la barre</label
                >
                <div class="flex items-center gap-2 flex-wrap">
                  <FormColorPicker id="bc-color" compact bind:value={color} />
                  <input
                    aria-label="Couleur de la barre (code hexadécimal)"
                    bind:value={color}
                    class="w-28 h-10 px-3 rounded-xl bg-surface-container-low/70 border border-field-border text-sm font-mono text-on-surface focus:outline-none focus:border-primary/60 uppercase"
                  />
                  <div class="flex gap-1.5 flex-wrap">
                    {#each COLOR_PRESETS as preset (preset.hex)}
                      <button aria-pressed={color.toUpperCase() ===
                        preset.hex.toUpperCase()}
                        type="button"
                        onclick={() => (color = preset.hex)}
                        title="{preset.label} ({preset.hex})"
                        aria-label="Couleur {preset.label}"
                        class="w-8 h-8 rounded-lg border-2 transition shadow-xs flex items-center justify-center {color.toUpperCase() ===
                        preset.hex.toUpperCase()
                          ? 'border-on-surface scale-105'
                          : 'border-transparent hover:scale-105'}"
                        style="background: {preset.hex}"
                      >
                        {#if color.toUpperCase() === preset.hex.toUpperCase()}
                          <span class="w-2 h-2 rounded-full bg-white"></span>
                        {/if}
                      </button>
                    {/each}
                  </div>
                </div>
              </div>
            </div>
          </AdminCard>

          <!-- 2. Visuels -->
          <AdminCard
            title="Visuels & Médias"
            description="Images hébergées de façon permanente par Kotbo pour un affichage garanti sur Discord."
            icon="Image"
            tone="info"
          >
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-5">
              <div class="space-y-1.5">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-semibold text-on-surface-variant"
                    >Image principale (FR)</span
                  >
                  {#if mediaLibrary.media.length > 0}
                    <button
                      type="button"
                      onclick={() => openMediaPicker("image")}
                      class="text-2xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                    >
                      <Papicon icon="Image" size={11} />
                      Médiathèque ({mediaLibrary.media.length})
                    </button>
                  {/if}
                </div>
                <BroadcastImageField
                  bind:value={imageUrl}
                  label="Image principale"
                />
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between">
                  <span class="text-xs font-semibold text-on-surface-variant"
                    >Vignette</span
                  >
                  {#if mediaLibrary.media.length > 0}
                    <button
                      type="button"
                      onclick={() => openMediaPicker("thumbnail")}
                      class="text-2xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                    >
                      <Papicon icon="Image" size={11} />
                      Médiathèque ({mediaLibrary.media.length})
                    </button>
                  {/if}
                </div>
                <BroadcastImageField
                  bind:value={thumbnailUrl}
                  label="Vignette"
                  aspect="square"
                />
              </div>
            </div>
          </AdminCard>

          <AdminCard
            title="Sondage & Avis (Dashboard)"
            description="Notifiés sans MP dans la boîte du dashboard et affichés sur /updates, avec un bouton lien dans l’embed V2."
            icon="BarChart3"
            tone="primary"
          >
            <div class="space-y-3">
              <div class="flex flex-wrap gap-3">
                <label class="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pollEnabled}
                    onchange={(e) => {
                      pollEnabled = (e.currentTarget as HTMLInputElement)
                        .checked;
                      if (pollEnabled) feedbackEnabled = false;
                    }}
                    class="w-4 h-4 rounded accent-(--primary-color)"
                  />
                  <span class="text-body-sm font-semibold text-on-surface"
                    >Ajouter un sondage</span
                  >
                </label>
                <label class="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={feedbackEnabled}
                    onchange={(e) => {
                      feedbackEnabled = (e.currentTarget as HTMLInputElement)
                        .checked;
                      if (feedbackEnabled) pollEnabled = false;
                    }}
                    class="w-4 h-4 rounded accent-(--primary-color)"
                  />
                  <span class="text-body-sm font-semibold text-on-surface"
                    >Demander un avis libre</span
                  >
                </label>
              </div>

              {#if pollEnabled}
                <div
                  class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3 space-y-2.5"
                >
                  <div class="flex items-center justify-between">
                    <span class="text-xs font-semibold text-on-surface"
                      >Choix du sondage (2 à 5)</span
                    >
                    {#if pollOptions.length < 5}
                      <button
                        type="button"
                        onclick={() => (pollOptions = [...pollOptions, ""])}
                        class="text-2xs font-semibold text-primary hover:underline"
                      >
                        + Ajouter un choix
                      </button>
                    {/if}
                  </div>
                  <div class="space-y-2">
                    {#each pollOptions as opt, idx}
                      <div class="flex items-center gap-2">
                        <input
                          type="text"
                          maxlength={80}
                          aria-label="Option {idx + 1}"
                          placeholder="Option {idx + 1}"
                          value={opt}
                          oninput={(e) => {
                            const next = [...pollOptions];
                            next[idx] = (
                              e.currentTarget as HTMLInputElement
                            ).value;
                            pollOptions = next;
                          }}
                          class="flex-1 h-9 px-3 rounded-xl bg-surface-container-lowest border border-field-border text-sm text-on-surface focus:outline-none focus:border-primary/60"
                        />
                        {#if pollOptions.length > 2}
                          <button
                            type="button"
                            onclick={() =>
                              (pollOptions = pollOptions.filter(
                                (_, i) => i !== idx,
                              ))}
                            aria-label="Retirer l’option"
                            class="h-9 w-9 rounded-xl border border-outline-variant/25 text-on-surface-variant hover:text-error flex items-center justify-center"
                          >
                            <Papicon icon="Trash2" size={14} />
                          </button>
                        {/if}
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}

              {#if feedbackEnabled}
                <div
                  class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3 space-y-1.5"
                >
                  <span class="text-xs font-semibold text-on-surface"
                    >Libellé du bouton d’envoi</span
                  >
                  <input
                    type="text"
                    maxlength={80}
                    aria-label="Libellé du bouton d’envoi"
                    bind:value={feedbackLabel}
                    placeholder="Donner mon avis"
                    class="w-full h-9 px-3 rounded-xl bg-surface-container-lowest border border-field-border text-sm text-on-surface focus:outline-none focus:border-primary/60"
                  />
                </div>
              {/if}

              {#if pollEnabled || feedbackEnabled}
                <div class="space-y-1">
                  <span class="text-2xs font-medium text-on-surface-variant"
                    >Clôture automatique (optionnel)</span
                  >
                  <input
                    type="datetime-local"
                    aria-label="Clôture automatique (optionnel)"
                    bind:value={pollClosesAt}
                    class="w-full h-9 px-3 rounded-xl bg-surface-container-lowest border border-field-border text-sm text-on-surface focus:outline-none focus:border-primary/60"
                  />
                </div>
              {/if}
            </div>
          </AdminCard>

          <AdminCard title="Planification" icon="Clock" tone="warning">
            <div class="space-y-4">
              <!-- Programmation -->
              <div
                class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3 space-y-2.5"
              >
                <label class="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    bind:checked={scheduleEnabled}
                    class="w-4 h-4 rounded accent-(--primary-color)"
                  />
                  <span class="text-body-sm font-semibold text-on-surface"
                    >Programmer l’envoi à une date ultérieure</span
                  >
                </label>
                {#if scheduleEnabled}
                  <div class="space-y-2 pt-1">
                    <input
                      aria-label="Date et heure d’envoi"
                      type="datetime-local"
                      bind:value={scheduledAt}
                      class="w-full h-10 px-3 rounded-xl bg-surface-container-lowest border text-sm text-on-surface focus:outline-none focus:border-primary/60
                        {scheduleInvalid
                        ? 'border-error/50'
                        : 'border-field-border'}"
                    />
                    <!-- Raccourcis horaires rapides -->
                    <div class="flex items-center gap-1.5 flex-wrap">
                      <span class="text-2xs text-on-surface-variant mr-1"
                        >Raccourcis :</span
                      >
                      <button
                        type="button"
                        onclick={() => setSchedulePreset(1)}
                        class="h-7 px-2 rounded-lg bg-on-surface/6 hover:bg-on-surface/10 text-2xs font-semibold text-on-surface-variant hover:text-on-surface transition"
                      >
                        Dans 1h
                      </button>
                      <button
                        type="button"
                        onclick={() => setSchedulePreset(3)}
                        class="h-7 px-2 rounded-lg bg-on-surface/6 hover:bg-on-surface/10 text-2xs font-semibold text-on-surface-variant hover:text-on-surface transition"
                      >
                        Dans 3h
                      </button>
                      <button
                        type="button"
                        onclick={setScheduleTonight}
                        class="h-7 px-2 rounded-lg bg-on-surface/6 hover:bg-on-surface/10 text-2xs font-semibold text-on-surface-variant hover:text-on-surface transition"
                      >
                        Ce soir à 20h
                      </button>
                      <button
                        type="button"
                        onclick={setScheduleTomorrowMorning}
                        class="h-7 px-2 rounded-lg bg-on-surface/6 hover:bg-on-surface/10 text-2xs font-semibold text-on-surface-variant hover:text-on-surface transition"
                      >
                        Demain à 10h
                      </button>
                    </div>

                    {#if scheduleInvalid}
                      <p class="text-xs text-error font-medium">
                        Choisissez une date et heure dans le futur.
                      </p>
                    {:else}
                      <p class="text-2xs text-on-surface-variant">
                        L’annonce partira automatiquement à l’heure prévue, sans
                        nécessiter de connexion au dashboard.
                      </p>
                    {/if}
                  </div>
                {/if}
              </div>
            </div>
          </AdminCard>
        </div>

        <!-- Colonne Droite : Centre de diffusion & Aperçu Discord (Sticky) -->
        <div class="space-y-5 xl:sticky xl:top-6">
          <!-- Centre de contrôle d'envoi et pré-vol -->
          <AdminCard title="Centre de diffusion" icon="Send" tone="primary">
            <div class="space-y-4">
              <!-- En-tête Statut -->
              <div
                class="flex items-center justify-between pb-3 border-b border-outline-variant/15"
              >
                <span class="text-xs font-semibold text-on-surface-variant"
                  >Vérification pré-vol</span
                >
                <AdminBadge
                  size="sm"
                  label={broadcastStatus.label}
                  tone={broadcastStatus.tone}
                />
              </div>

              <!-- Fiche technique pré-vol -->
              <div class="grid grid-cols-2 gap-2 text-xs">
                {#each preflightDetails as item (item.label)}
                  <div
                    class="p-2.5 rounded-xl bg-surface-container-low/50 border border-outline-variant/15 flex flex-col justify-between gap-1"
                  >
                    <span
                      class="text-2xs font-medium text-on-surface-variant flex items-center gap-1 truncate"
                    >
                      <Papicon icon={item.icon} size={11} />
                      {item.label}
                    </span>
                    <span class="font-semibold text-on-surface truncate"
                      >{item.value}</span
                    >
                    <span class="text-2xs text-on-surface-variant truncate"
                      >{item.subvalue}</span
                    >
                  </div>
                {/each}
              </div>

              <!-- Alerte salon source manquant -->
              {#if !sourceChannel}
                <div
                  class="rounded-xl border border-error/25 bg-error/8 p-3 space-y-1.5"
                >
                  <div
                    class="flex items-center gap-1.5 text-error text-xs font-semibold"
                  >
                    <Papicon icon="AlertTriangle" size={13} />
                    <span>Aucun salon source configuré</span>
                  </div>
                  <p class="text-2xs text-error leading-snug">
                    Les annonces sont publiées une seule fois dans le salon
                    d’annonces du serveur principal, puis diffusées par Discord.
                  </p>
                  <button
                    type="button"
                    onclick={() => (activeTab = "channels")}
                    class="text-2xs font-semibold text-error underline underline-offset-2"
                  >
                    Choisir le serveur principal →
                  </button>
                </div>
              {/if}

              <!-- Rapport de simulation (Dry-Run) -->
              {#if lastResult?.dryRun}
                <div
                  class="rounded-xl border border-sky-500/25 bg-sky-500/8 p-3 text-xs text-on-info-container space-y-1"
                >
                  <div class="flex items-center gap-1.5 font-bold">
                    <Papicon icon="CheckCircle" size={13} />
                    <span>Simulation validée</span>
                  </div>
                  <p class="text-2xs leading-relaxed">
                    Publication dans le salon source, puis diffusion par Discord
                    aux serveurs abonnés.
                  </p>
                  {#if lastResult.warnings?.length}
                    <ul
                      class="text-2xs list-disc list-inside space-y-0.5 pt-1 text-warning"
                    >
                      {#each lastResult.warnings as warning}
                        <li>{warning}</li>
                      {/each}
                    </ul>
                  {/if}
                </div>
              {/if}

              <!-- Si le formulaire est incomplet : message clair -->
              {#if !canSend && canSendReason}
                <div
                  class="rounded-xl border border-outline-variant/20 bg-surface-container-low/40 p-2.5 text-2xs text-on-surface-variant flex items-center gap-2"
                >
                  <Papicon
                    icon="Info"
                    size={14}
                    class="shrink-0 text-primary"
                  />
                  <span>{canSendReason}</span>
                </div>
              {/if}

              <!-- Boutons de commande d'envoi -->
              <div class="flex flex-col gap-2 pt-1">
                <!-- Bouton maître d'envoi -->
                <button
                  type="button"
                  onclick={() => (showConfirm = true)}
                  disabled={!canSend || sending}
                  use:explainDisabled={canSendReason}
                  class="btn btn-primary h-12 flex-col"
                >
                  {#if sending}
                    <span class="inline-flex items-center gap-2">
                      <span
                        class="w-4 h-4 rounded-full border-2 border-white/40 border-t-white animate-spin"
                      ></span>
                      <span>Envoi en cours…</span>
                    </span>
                  {:else}
                    <span class="inline-flex items-center gap-2">
                      <Papicon
                        icon={scheduleEnabled ? "Clock" : "Send"}
                        size={15}
                      />
                      <span
                        >{scheduleEnabled
                          ? "Programmer la diffusion"
                          : "Diffuser aux serveurs abonnés"}</span
                      >
                    </span>
                    <span class="text-3xs font-normal opacity-85">
                      {scheduleEnabled
                        ? scheduledAt
                          ? `Prévu pour le ${new Date(scheduledAt).toLocaleString("fr-FR")}`
                          : "Date requise"
                        : "Diffusion immédiate irréversible"}
                    </span>
                  {/if}
                </button>

                <!-- Boutons secondaires -->
                <div class="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onclick={handleDryRun}
                    disabled={!canSend || simulating}
                    use:explainDisabled={canSendReason}
                    class="h-9 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 border border-outline-variant/20 text-xs font-semibold text-on-surface-variant hover:text-on-surface transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5"
                  >
                    <Papicon icon="Play" size={12} />
                    <span>{simulating ? "Simulation…" : "Simuler"}</span>
                  </button>
                  <button
                    type="button"
                    onclick={() => {
                      showTemplateModal = true;
                    }}
                    disabled={!message.trim()}
                    use:explainDisabled={!message.trim()
                      ? m.common_reason_fill_field()
                      : ""}
                    class="h-9 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 border border-outline-variant/20 text-xs font-semibold text-on-surface-variant hover:text-on-surface transition disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1.5"
                  >
                    <Papicon icon="Bookmark" size={12} />
                    <span>Sauvegarder</span>
                  </button>
                </div>
              </div>
            </div>
          </AdminCard>

          <!-- Aperçu Discord direct -->
          <AdminCard title="Aperçu Discord" icon="Eye" padded={false}>
            <div class="p-4">
              <DiscordEmbedPreview
                {title}
                {message}
                {color}
                {imageUrl}
                {thumbnailUrl}
                {footerText}
                renderEmoji={renderEmojiPreview}
                renderTitle={renderTitlePreview}
                entities={{ emojis: emojiEntities }}
              />
            </div>
          </AdminCard>

          <!-- Échecs du dernier envoi (si applicables) -->
          {#if lastResult && !lastResult.dryRun && (lastResult.failures?.length ?? 0) > 0}
            <AdminCard
              title="Échecs du dernier envoi"
              icon="AlertTriangle"
              tone="danger"
            >
              <ul class="space-y-2 max-h-64 overflow-y-auto">
                {#each lastResult.failures ?? [] as failure (failure.guildId)}
                  <li class="text-xs">
                    <div class="flex items-center gap-2">
                      <AdminBadge
                        size="sm"
                        label={deliveryLabel[failure.status]}
                        tone={deliveryTone[failure.status]}
                      />
                      <span class="font-semibold text-on-surface truncate"
                        >{failure.guildName}</span
                      >
                    </div>
                    {#if failure.reason}
                      <p class="text-on-surface-variant mt-0.5 leading-snug">
                        {failure.reason}
                      </p>
                    {/if}
                  </li>
                {/each}
              </ul>
            </AdminCard>
          {/if}
        </div>
      </div>
    </div>
  {:else if activeTab === "media"}
    <AdminCard
      title="Images hébergées"
      description="Ces images sont servies par Kotbo sur une URL permanente : c’est la seule forme qu’un embed Discord affiche durablement."
      icon="Image"
      tone="info"
    >
      {#snippet actions()}
        <span class="text-xs text-on-surface-variant tabular-nums">
          {formatBytes(mediaLibrary.usedBytes)} / {formatBytes(
            mediaLibrary.quotaBytes,
          )}
        </span>
      {/snippet}

      {#if mediaLibrary.media.length === 0}
        <div class="py-12 flex flex-col items-center gap-2 text-center">
          <div
            class="w-11 h-11 rounded-2xl bg-on-surface/6 flex items-center justify-center text-on-surface-variant"
          >
            <Papicon icon="Image" size={20} />
          </div>
          <p class="text-sm font-semibold text-on-surface">
            Aucune image hébergée
          </p>
          <p class="text-body-sm text-on-surface-variant max-w-sm">
            Déposez un fichier depuis l’onglet « Composer » : il apparaîtra ici
            et restera réutilisable.
          </p>
        </div>
      {:else}
        <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
          {#each mediaLibrary.media as media (media.id)}
            <div
              class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 overflow-hidden group"
            >
              <div
                class="aspect-video bg-surface-container flex items-center justify-center overflow-hidden"
              >
                <img
                  src={media.url}
                  alt={media.fileName}
                  class="w-full h-full object-cover"
                  loading="lazy"
                />
              </div>
              <div class="p-2.5 space-y-1.5">
                <p
                  class="text-xs font-semibold text-on-surface truncate"
                  title={media.fileName}
                >
                  {media.fileName}
                </p>
                <p class="text-2xs text-on-surface-variant tabular-nums">
                  {formatBytes(media.size)} · {media.usageCount} usage(s)
                </p>
                <div class="flex gap-1.5">
                  <button
                    type="button"
                    onclick={() => {
                      imageUrl = media.url;
                      activeTab = "compose";
                      toast.success(m.abc_image_selected());
                    }}
                    class="flex-1 h-8 rounded-lg bg-primary/12 text-primary text-xs font-semibold hover:bg-primary/18 transition"
                  >
                    Utiliser
                  </button>
                  <button
                    type="button"
                    onclick={() => copyMediaUrl(media)}
                    aria-label="Copier le lien"
                    class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-on-surface/10 hover:text-on-surface transition flex items-center justify-center"
                  >
                    <Papicon icon="Copy" size={12} />
                  </button>
                  <button
                    type="button"
                    onclick={() => removeMedia(media)}
                    aria-label="Supprimer"
                    class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-error/12 hover:text-error transition flex items-center justify-center"
                  >
                    <Papicon icon="Trash" size={12} />
                  </button>
                </div>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </AdminCard>
  {:else if activeTab === "templates"}
    <AdminCard
      title="Modèles d’annonce"
      description="Réutilisez une mise en forme sans la ressaisir."
      icon="Bookmark"
      tone="primary"
    >
      {#if templates.length === 0}
        <div class="py-12 flex flex-col items-center gap-2 text-center">
          <div
            class="w-11 h-11 rounded-2xl bg-on-surface/6 flex items-center justify-center text-on-surface-variant"
          >
            <Papicon icon="Bookmark" size={20} />
          </div>
          <p class="text-sm font-semibold text-on-surface">Aucun modèle</p>
          <p class="text-body-sm text-on-surface-variant max-w-sm">
            Depuis l’onglet « Composer », enregistrez une annonce comme modèle
            pour la retrouver ici.
          </p>
        </div>
      {:else}
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          {#each templates as template (template.id)}
            <div
              class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3.5 space-y-2"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-on-surface truncate">
                    {template.name}
                  </p>
                  <p class="text-xs text-on-surface-variant truncate">
                    {template.title || "Sans titre"}
                  </p>
                </div>
                <span
                  class="w-3 h-8 rounded-full shrink-0"
                  style="background: {template.color}"
                ></span>
              </div>
              <p
                class="text-xs text-on-surface-variant line-clamp-3 leading-snug"
              >
                {template.message}
              </p>
              <div class="flex gap-1.5 pt-1">
                <button
                  type="button"
                  onclick={() => reuse(template)}
                  class="flex-1 h-8 rounded-lg bg-primary/12 text-primary text-xs font-semibold hover:bg-primary/18 transition"
                >
                  Charger
                </button>
                <button
                  type="button"
                  onclick={() => removeTemplate(template.id)}
                  aria-label="Supprimer le modèle"
                  class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-error/12 hover:text-error transition flex items-center justify-center"
                >
                  <Papicon icon="Trash" size={12} />
                </button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </AdminCard>
  {:else if activeTab === "channels"}
    <div class="space-y-4">
      <AdminCard
        title="Salon d'annonces source EN (serveurs non francophones)"
        description="Les serveurs qui ne sont pas marqués FR suivent ce salon (version anglaise de l'annonce). Sans salon EN, tous les serveurs suivent le salon FR."
      >
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <select
            bind:value={sourceGuildIdEn}
            aria-label="Serveur source EN"
            onchange={() => {
              sourceChannelIdEn = "";
            }}
            disabled={savingSourceEn}
            class="w-full h-9 px-2.5 rounded-lg bg-surface-container-low/70 border border-field-border text-xs text-on-surface focus:outline-none focus:border-primary/60 disabled:opacity-50"
          >
            <option value="">— Sélectionner un serveur —</option>
            {#each guilds as g (g.id)}
              <option value={g.id}>{g.name}</option>
            {/each}
          </select>
          <ChannelSelect
            class="w-full"
            channels={sourceAnnouncementChannelsEn.map((c) => ({ id: c.id, name: c.category ? `${c.name} · ${c.category}` : c.name }))}
            categories={[]}
            bind:value={sourceChannelIdEn}
            placeholder="— Sélectionner un salon d'annonces —"
            label="Salon d'annonces EN"
            disabled={savingSourceEn || !sourceGuildIdEn}
          />
        </div>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={savingSourceEn || !sourceGuildIdEn || !sourceChannelIdEn}
            onclick={() => saveSourceChannelEn()}
          >
            {savingSourceEn ? "Enregistrement…" : "Enregistrer le salon EN"}
          </Button>
          {#if sourceChannelEn}
            <Button
              variant="ghost"
              size="sm"
              disabled={savingSourceEn}
              onclick={() => saveSourceChannelEn(true)}
            >
              Retirer
            </Button>
          {/if}
        </div>
      </AdminCard>

      <AdminCard
        title="Salon d'annonces source FR (Diffusion Discord)"
        description="Configurez le salon d'annonces Discord depuis lequel Discord diffusera automatiquement les annonces aux serveurs abonnés."
      >
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label
              for="source-guild-select"
              class="block text-xs font-semibold text-on-surface-variant mb-1"
              >Serveur source</label
            >
            <select
              id="source-guild-select"
              bind:value={sourceGuildId}
              onchange={() => {
                sourceChannelId = "";
              }}
              disabled={savingSource}
              class="w-full h-9 px-2.5 rounded-lg bg-surface-container-low/70 border border-field-border text-xs text-on-surface focus:outline-none focus:border-primary/60 disabled:opacity-50"
            >
              <option value="">— Sélectionner un serveur —</option>
              {#each guilds as g (g.id)}
                <option value={g.id}>{g.name}</option>
              {/each}
            </select>
          </div>

          <div>
            <label
              for="source-channel-select"
              class="block text-xs font-semibold text-on-surface-variant mb-1"
              >Salon d'annonces</label
            >
            <ChannelSelect
              class="w-full"
              channels={sourceAnnouncementChannels.map((c) => ({ id: c.id, name: c.category ? `${c.name} · ${c.category}` : c.name }))}
              categories={[]}
              bind:value={sourceChannelId}
              placeholder="— Sélectionner un salon d'annonces —"
              label="Salon d'annonces"
              disabled={savingSource || !sourceGuildId}
            />
          </div>
        </div>

        <div class="mt-3 flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={savingSource || !sourceGuildId || !sourceChannelId}
            onclick={saveSourceChannel}
          >
            {savingSource ? "Enregistrement…" : "Enregistrer le salon source"}
          </Button>
          {#if sourceChannel}
            <Button
              variant="secondary"
              size="sm"
              disabled={subscribingAll || savingSource}
              onclick={handleSubscribeAll}
            >
              {subscribingAll
                ? "Abonnement en cours…"
                : "Abonner tous les serveurs"}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={savingSource || subscribingAll}
              onclick={clearSourceChannel}
            >
              Retirer
            </Button>
          {/if}
        </div>

        {#if subscribeSummary}
          <div
            class="mt-3 rounded-lg border border-outline-variant/25 bg-surface-container-low/50 p-3 text-xs text-on-surface-variant"
          >
            <span class="font-semibold text-on-surface"
              >Résultat de l'abonnement ({subscribeSummary.total} serveurs) :</span
            >
            {subscribeSummary.subscribed} nouvellement abonné(s),
            {subscribeSummary.alreadySubscribed} déjà abonné(s),
            {subscribeSummary.skipped} ignoré(s),
            {subscribeSummary.failed} échec(s).
          </div>
          {#if unsubscribed.length > 0}
            <div
              class="mt-2 rounded-lg border border-warning/25 bg-warning/8 p-3 text-xs space-y-1.5"
            >
              <p class="font-semibold text-warning">
                {unsubscribed.length} serveur(s) ne recevront pas les annonces tant
                qu'ils ne sont pas abonnés :
              </p>
              <ul
                class="space-y-0.5 text-on-surface-variant max-h-48 overflow-y-auto"
              >
                {#each unsubscribed as r (r.guildId)}
                  <li>
                    <span class="font-medium text-on-surface"
                      >{r.guildName}</span
                    >
                    — {r.reason ?? "Abonnement impossible"}
                  </li>
                {/each}
              </ul>
              <p class="text-2xs text-on-surface-variant">
                Le bot doit avoir « Gérer les webhooks » dans un salon du
                serveur. Donnez-lui la permission puis cliquez sur « Abonner »
                ci-dessous.
              </p>
            </div>
          {/if}
        {/if}
      </AdminCard>

      <AdminToolbar
        bind:search={channelSearch}
        bind:activeFilter={channelFilter}
        placeholder="Rechercher un serveur…"
        filters={[
          { value: "TODO", label: "À configurer", count: needsConfigCount },
          { value: "ALL", label: "Tous", count: guilds.length },
        ]}
        resultCount={channelConfigList.length}
        resultLabel="serveur"
      />

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {#each channelConfigList as guild (guild.id)}
          <div
            class="rounded-xl border border-outline-variant/25 bg-surface-container-lowest/70 p-3.5 flex items-center gap-3"
          >
            <div
              class="w-9 h-9 shrink-0 rounded-xl bg-on-surface/6 overflow-hidden flex items-center justify-center"
            >
              {#if guild.icon}
                <img
                  src={guild.icon}
                  alt=""
                  class="w-full h-full object-cover"
                />
              {:else}
                <Papicon
                  icon="Server"
                  size={15}
                  class="text-on-surface-variant"
                />
              {/if}
            </div>

            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2 min-w-0">
                  <p
                    class="text-body-sm font-semibold text-on-surface truncate"
                  >
                    {guild.name}
                  </p>
                  <AdminBadge
                    size="sm"
                    label={sourceChannel?.guildId === guild.id
                      ? "Salon source"
                      : guild.channelStatus === "OK"
                        ? "Configuré"
                        : guild.channelStatus === "MISSING"
                          ? "Salon supprimé"
                          : "Non configuré"}
                    tone={sourceChannel?.guildId === guild.id
                      ? "info"
                      : guild.channelStatus === "OK"
                        ? "success"
                        : guild.channelStatus === "MISSING"
                          ? "danger"
                          : "warning"}
                  />
                </div>
                {#if sourceChannel && guild.id !== sourceChannel.guildId}
                  <button
                    type="button"
                    disabled={subscribingGuildId === guild.id}
                    onclick={() => handleSubscribeGuild(guild)}
                    class="shrink-0 px-2 py-1 rounded-md bg-primary/12 text-primary text-2xs font-semibold hover:bg-primary/20 transition disabled:opacity-50"
                  >
                    {subscribingGuildId === guild.id ? "…" : "Abonner"}
                  </button>
                {/if}
              </div>
              <ChannelSelect
                class="mt-1.5 w-full"
                channels={guild.channels.map((c) => ({ id: c.id, name: c.category ? `${c.name} · ${c.category}` : c.name }))}
                categories={[]}
                value={guild.broadcastChannelId ?? ""}
                noneLabel="- Aucun (repli automatique) -"
                placeholder="- Aucun (repli automatique) -"
                label={`Salon de diffusion pour ${guild.name}`}
                disabled={savingChannel === guild.id}
                onchange={(next: string) => saveChannelFor(guild, next || null)}
              />
            </div>
          </div>
        {/each}
      </div>
    </div>
  {:else}
    <AdminTable label="Historique des annonces"
      columns={historyColumns}
      rows={sortedHistory}
      {loading}
      bind:sortKey={historySort}
      bind:sortDir={historyDir}
      emptyTitle="Aucune annonce"
      emptyHint="Les annonces envoyées et programmées apparaîtront ici avec leur rapport de diffusion."
      emptyIcon="Megaphone"
    >
      {#snippet row(item, _index)}
        {@const log = item as BroadcastLogEntry}
        <tr
          class="border-b border-outline-variant/12 hover:bg-on-surface/3 transition-colors"
        >
          <td class="px-4 py-3">
            <div class="flex items-center gap-2.5 min-w-0">
              <span
                class="w-1 h-9 rounded-full shrink-0"
                style="background: {log.color}"
              ></span>
              <div class="min-w-0">
                <p class="text-body-sm font-semibold text-on-surface truncate">
                  {log.title}
                </p>
                <p class="text-xs text-on-surface-variant truncate max-w-md">
                  {log.message}
                </p>
              </div>
              {#if log.imageUrl}
                <Papicon
                  icon="Image"
                  size={13}
                  class="text-on-surface-variant shrink-0"
                />
              {/if}
            </div>
          </td>
          <td class="px-4 py-3">
            <AdminBadge
              label={statusLabel[log.status] ?? log.status}
              tone={statusTone[log.status] ?? "neutral"}
            />
            {#if log.status === "SCHEDULED" && log.scheduledAt}
              <p class="text-2xs text-on-surface-variant mt-1 tabular-nums">
                {formatDate(log.scheduledAt)}
              </p>
            {/if}
          </td>
          <td class="px-4 py-3 text-right">
            <span class="text-body-sm font-semibold text-success tabular-nums"
              >{log.successCount}</span
            >
            <span class="text-on-surface-variant">/</span>
            <span
              class="text-body-sm tabular-nums {log.failCount > 0
                ? 'text-error font-semibold'
                : 'text-on-surface-variant'}">{log.failCount}</span
            >
            <p class="text-2xs text-on-surface-variant tabular-nums">
              sur {log.totalTargeted}
            </p>
          </td>
          <td class="px-4 py-3 text-right hidden md:table-cell">
            <span class="text-xs text-on-surface-variant tabular-nums"
              >{formatDate(log.createdAt)}</span
            >
            {#if log.username}
              <p class="text-2xs text-on-surface-variant truncate">
                {log.username}
              </p>
            {/if}
          </td>
          <td class="px-4 py-3">
            <div class="flex items-center justify-end gap-1">
              {#if log.status === "SCHEDULED"}
                <button
                  type="button"
                  onclick={() => handleCancel(log)}
                  aria-label="Annuler"
                  title="Annuler l’envoi programmé"
                  class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-warning/12 hover:text-warning transition flex items-center justify-center"
                >
                  <Papicon icon="Ban" size={13} />
                </button>
              {:else}
                <button
                  type="button"
                  onclick={() => openDeliveries(log)}
                  aria-label="Rapport"
                  title="Rapport de diffusion"
                  class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-on-surface/12 hover:text-on-surface transition flex items-center justify-center"
                >
                  <Papicon icon="ListChecks" size={13} />
                </button>
              {/if}
              <button
                type="button"
                onclick={() => reuse(log)}
                aria-label="Réutiliser"
                title="Réutiliser dans l’éditeur"
                class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-primary/12 hover:text-primary transition flex items-center justify-center"
              >
                <Papicon icon="Copy" size={13} />
              </button>
              <button
                type="button"
                onclick={() => handleDeleteLog(log.id)}
                aria-label="Supprimer"
                class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-error/12 hover:text-error transition flex items-center justify-center"
              >
                <Papicon icon="Trash" size={13} />
              </button>
            </div>
          </td>
        </tr>
      {/snippet}
    </AdminTable>
  {/if}
</AdminShell>

<!-- Rapport de diffusion serveur par serveur -->
<AdminDrawer
  bind:open={deliveryDrawerOpen}
  width="lg"
  title="Rapport de diffusion"
  subtitle={deliveryLog?.title ?? ""}
>
  <div class="space-y-4">
    {#if feedbackEntries}
      <div
        class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3.5 space-y-3"
      >
        <div class="flex items-center justify-between">
          <p class="text-body-sm font-semibold text-on-surface">
            Retours reçus
          </p>
          <span class="text-2xs text-on-surface-variant tabular-nums"
            >{feedbackEntries.length}</span
          >
        </div>
        {#each feedbackEntries as entry (entry.id)}
          <div class="rounded-lg bg-on-surface/4 p-2.5">
            <p
              class="text-xs text-on-surface whitespace-pre-wrap wrap-break-word"
            >
              {entry.content}
            </p>
            <p class="text-2xs text-on-surface-variant mt-1">
              {entry.guildName} · {formatDate(entry.createdAt)}
            </p>
          </div>
        {:else}
          <p class="text-xs text-on-surface-variant">
            Aucun retour pour l’instant.
          </p>
        {/each}
      </div>
    {/if}

    {#if pollResults}
      <div
        class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3.5 space-y-3"
      >
        <div class="flex items-center justify-between">
          <p class="text-body-sm font-semibold text-on-surface">
            Résultats du sondage
          </p>
          <span class="text-2xs text-on-surface-variant tabular-nums">
            {pollResults.total} vote(s){pollResults.closesAt
              ? ` · clôture ${formatDate(pollResults.closesAt)}`
              : ""}
          </span>
        </div>
        {#each pollResults.options as option (option.label)}
          {@const percent =
            pollResults.total > 0
              ? Math.round((option.votes / pollResults.total) * 100)
              : 0}
          <div>
            <div class="flex items-center justify-between text-xs mb-1">
              <span class="text-on-surface truncate">{option.label}</span>
              <span class="text-on-surface-variant tabular-nums shrink-0 ml-2"
                >{option.votes} · {percent} %</span
              >
            </div>
            <div class="h-2 rounded-full bg-on-surface/8 overflow-hidden">
              <div
                class="h-full rounded-full bg-primary"
                style="width: {percent}%"
              ></div>
            </div>
          </div>
        {/each}
        {#if pollResults.byGuild.length > 0}
          <p class="text-2xs text-on-surface-variant leading-snug">
            Participation : {pollResults.byGuild
              .slice(0, 5)
              .map((g) => `${g.guildName} (${g.votes})`)
              .join(", ")}{pollResults.byGuild.length > 5
              ? `… +${pollResults.byGuild.length - 5}`
              : ""}
          </p>
        {/if}
      </div>
    {/if}

    <div class="flex flex-wrap gap-1.5">
      {#each [{ value: "ALL" as const, label: "Tous", count: deliveries.length }, { value: "SENT" as const, label: "Envoyés", count: deliveries.filter((d) => d.status === "SENT").length }, { value: "FAILED" as const, label: "Échecs", count: deliveries.filter((d) => d.status === "FAILED").length }, { value: "SKIPPED" as const, label: "Ignorés", count: deliveries.filter((d) => d.status === "SKIPPED").length }] as filter (filter.value)}
        <button aria-pressed={deliveryFilter === filter.value}
          type="button"
          onclick={() => (deliveryFilter = filter.value)}
          class="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold transition
            {deliveryFilter === filter.value
            ? 'bg-primary/12 text-primary border border-primary/30'
            : 'bg-on-surface/5 text-on-surface-variant border border-transparent hover:bg-on-surface/8'}"
        >
          {filter.label}
          <span class="tabular-nums text-2xs">{filter.count}</span>
        </button>
      {/each}
    </div>

    {#if deliveriesLoading}
      <div class="space-y-2">
        {#each Array(6) as _, index (index)}
          <div class="h-14 rounded-xl bg-on-surface/6 animate-pulse"></div>
        {/each}
      </div>
    {:else if visibleDeliveries.length === 0}
      <p class="text-body-sm text-on-surface-variant py-8 text-center">
        Aucune ligne pour ce filtre. Les rapports détaillés existent à partir
        des annonces envoyées après cette mise à jour.
      </p>
    {:else}
      <ul class="space-y-1.5">
        {#each visibleDeliveries as delivery (delivery.id)}
          <li
            class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3"
          >
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-body-sm font-semibold text-on-surface truncate">
                  {delivery.guildName}
                </p>
                <p class="text-2xs text-on-surface-variant">
                  {delivery.channelName
                    ? `#${delivery.channelName}`
                    : "Aucun salon"} · {delivery.guildId}
                </p>
              </div>
              <AdminBadge
                size="sm"
                label={deliveryLabel[delivery.status]}
                tone={deliveryTone[delivery.status]}
              />
            </div>
            {#if delivery.reason}
              <p class="text-xs text-on-surface-variant mt-1.5 leading-snug">
                {delivery.reason}
              </p>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</AdminDrawer>

<!-- Confirmation d'envoi et ordre de mission -->
<Modal
  bind:open={showConfirm}
  title={scheduleEnabled
    ? "Confirmer la programmation"
    : "Confirmer la diffusion"}
  size="md"
>
  <div class="space-y-4">
    <!-- En-tête récapitulatif visuel -->
    <div
      class="rounded-xl border border-outline-variant/20 bg-surface-container-low/60 p-3.5 space-y-2"
    >
      <div class="flex items-center gap-2">
        <span
          class="w-2.5 h-6 rounded-full shrink-0"
          style="background: {color}"
        ></span>
        <div class="min-w-0 flex-1">
          <p class="text-xs text-on-surface-variant font-medium">
            Titre de l’annonce
          </p>
          <p class="text-sm font-bold text-on-surface truncate">
            {title || "Sans titre"}
          </p>
        </div>
        <AdminBadge
          size="sm"
          label={scheduleEnabled ? "Différé" : "Immédiat"}
          tone={scheduleEnabled ? "info" : "primary"}
        />
      </div>
      {#if message.trim()}
        <p
          class="text-xs text-on-surface-variant line-clamp-2 italic border-t border-outline-variant/15 pt-2"
        >
          « {message.slice(0, 140)}{message.length > 140 ? "…" : ""} »
        </p>
      {/if}
    </div>

    <!-- Récapitulatif technique -->
    <div class="space-y-2 text-xs">
      <div
        class="flex items-center justify-between py-1.5 border-b border-outline-variant/15"
      >
        <span class="text-on-surface-variant">Acheminement</span>
        <span class="font-semibold text-on-surface"
          >Salon source, puis serveurs abonnés</span
        >
      </div>
      <div
        class="flex items-center justify-between py-1.5 border-b border-outline-variant/15"
      >
        <span class="text-on-surface-variant">Diffusion</span>
        <span class="font-semibold text-on-surface">
          {#if scheduleEnabled}
            {scheduledAt
              ? `Programmée le ${new Date(scheduledAt).toLocaleString("fr-FR")}`
              : "Date requise"}
          {:else}
            Immédiate (irréversible)
          {/if}
        </span>
      </div>
      <div
        class="flex items-center justify-between py-1.5 border-b border-outline-variant/15"
      >
        <span class="text-on-surface-variant">Médias</span>
        <span class="text-on-surface">
          {imageUrl && thumbnailUrl
            ? "Image + Vignette"
            : imageUrl
              ? "Image"
              : thumbnailUrl
                ? "Vignette"
                : "Texte seul"}
        </span>
      </div>
    </div>

    <div class="flex gap-2 justify-end pt-2">
      <button
        type="button"
        onclick={() => (showConfirm = false)}
        class="h-10 px-4 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 text-body-sm font-semibold text-on-surface-variant transition"
      >
        Annuler
      </button>
      <button
        type="button"
        onclick={confirmSend}
        disabled={sending}
        class="btn btn-primary h-10"
      >
        {#if sending}
          <span
            class="w-3.5 h-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin"
          ></span>
          <span>Envoi en cours…</span>
        {:else}
          <Papicon icon={scheduleEnabled ? "Clock" : "Send"} size={14} />
          <span
            >{scheduleEnabled
              ? "Confirmer la programmation"
              : "Confirmer et diffuser"}</span
          >
        {/if}
      </button>
    </div>
  </div>
</Modal>

<!-- Enregistrement d'un modèle -->
<Modal bind:open={showTemplateModal} title="Enregistrer comme modèle" size="sm">
  <div class="space-y-4">
    <div>
      <label
        for="tpl-name"
        class="text-xs font-semibold text-on-surface-variant mb-1.5 block"
      >
        Nom du modèle
      </label>
      <input
        id="tpl-name"
        bind:value={templateName}
        placeholder="Maintenance planifiée"
        class="w-full h-10 px-3 rounded-xl bg-surface-container-low/70 border border-field-border text-sm text-on-surface focus:outline-none focus:border-primary/60"
      />
    </div>
    <div class="flex gap-2 justify-end">
      <button
        type="button"
        onclick={() => (showTemplateModal = false)}
        class="h-10 px-4 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 text-body-sm font-semibold text-on-surface-variant transition"
      >
        Annuler
      </button>
      <button
        type="button"
        onclick={saveTemplate}
        class="btn btn-primary h-10"
      >
        Enregistrer
      </button>
    </div>
  </div>
</Modal>

<!-- Modal : Sélection de modèle existant -->
<Modal
  bind:open={showTemplatePickerModal}
  title="Modèles d’annonce sauvegardés"
  size="lg"
>
  <div class="space-y-4">
    {#if templates.length === 0}
      <div class="py-8 text-center space-y-2">
        <div
          class="w-10 h-10 rounded-xl bg-on-surface/6 text-on-surface-variant flex items-center justify-center mx-auto"
        >
          <Papicon icon="Bookmark" size={18} />
        </div>
        <p class="text-sm font-semibold text-on-surface">
          Aucun modèle enregistré
        </p>
        <p class="text-xs text-on-surface-variant">
          Vous pouvez enregistrer votre annonce actuelle comme modèle via le
          bouton « Sauvegarder » du panneau de diffusion.
        </p>
      </div>
    {:else}
      <p class="text-xs text-on-surface-variant">
        Sélectionnez un modèle pour charger instantanément son contenu, ses
        visuels et sa mise en forme dans l’éditeur.
      </p>
      <div
        class="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-96 overflow-y-auto"
      >
        {#each templates as template (template.id)}
          <div
            class="rounded-xl border border-outline-variant/25 bg-surface-container-low/50 p-3.5 flex flex-col justify-between gap-3 hover:border-primary/40 transition"
          >
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <span class="text-body-sm font-bold text-on-surface truncate"
                  >{template.name}</span
                >
                <span
                  class="w-2.5 h-2.5 rounded-full shrink-0"
                  style="background: {template.color}"
                ></span>
              </div>
              <p class="text-xs font-medium text-on-surface-variant truncate">
                {template.title || "Sans titre"}
              </p>
              <p
                class="text-2xs text-on-surface-variant line-clamp-3 leading-relaxed"
              >
                {template.message}
              </p>
            </div>
            <div
              class="flex items-center gap-2 pt-1 border-t border-outline-variant/15"
            >
              <button
                type="button"
                onclick={() => {
                  reuse(template);
                  showTemplatePickerModal = false;
                }}
                class="btn btn-primary btn-sm flex-1 h-8"
              >
                <Papicon icon="Download" size={12} />
                <span>Charger dans l’éditeur</span>
              </button>
              <button
                type="button"
                onclick={() => removeTemplate(template.id)}
                aria-label="Supprimer le modèle"
                title="Supprimer ce modèle"
                class="w-8 h-8 rounded-lg bg-on-surface/6 text-on-surface-variant hover:bg-error/12 hover:text-error transition flex items-center justify-center"
              >
                <Papicon icon="Trash" size={12} />
              </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}

    <div class="flex justify-end pt-2 border-t border-outline-variant/15">
      <button
        type="button"
        onclick={() => (showTemplatePickerModal = false)}
        class="h-9 px-4 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 text-xs font-semibold text-on-surface-variant transition"
      >
        Fermer
      </button>
    </div>
  </div>
</Modal>

<!-- Modal : Sélection d’image dans la médiathèque Kotbo -->
<Modal
  bind:open={showMediaPickerModal}
  title={mediaPickerTarget === "image"
    ? "Choisir l’image principale"
    : "Choisir la vignette"}
  size="lg"
>
  <div class="space-y-4">
    {#if mediaLibrary.media.length === 0}
      <div class="py-8 text-center space-y-2">
        <div
          class="w-10 h-10 rounded-xl bg-on-surface/6 text-on-surface-variant flex items-center justify-center mx-auto"
        >
          <Papicon icon="Image" size={18} />
        </div>
        <p class="text-sm font-semibold text-on-surface">
          Aucune image hébergée
        </p>
        <p class="text-xs text-on-surface-variant">
          Glissez-déposez un fichier directement dans le champ d’image pour
          l’héberger et le réutiliser.
        </p>
      </div>
    {:else}
      <p class="text-xs text-on-surface-variant">
        Sélectionnez une image hébergée par Kotbo. Son affichage est garanti et
        permanent sur Discord.
      </p>
      <div
        class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-96 overflow-y-auto"
      >
        {#each mediaLibrary.media as media (media.id)}
          <button
            type="button"
            onclick={() => selectMedia(media)}
            class="group rounded-xl border border-outline-variant/25 bg-surface-container-low/50 hover:border-primary/50 overflow-hidden text-left transition flex flex-col"
          >
            <div
              class="aspect-video bg-surface-container flex items-center justify-center overflow-hidden"
            >
              <img
                src={media.url}
                alt={media.fileName}
                class="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                loading="lazy"
              />
            </div>
            <div class="p-2 space-y-0.5 min-w-0">
              <p
                class="text-2xs font-semibold text-on-surface truncate"
                title={media.fileName}
              >
                {media.fileName}
              </p>
              <p class="text-3xs text-on-surface-variant">
                {formatBytes(media.size)}
              </p>
            </div>
          </button>
        {/each}
      </div>
    {/if}

    <div class="flex justify-end pt-2 border-t border-outline-variant/15">
      <button
        type="button"
        onclick={() => (showMediaPickerModal = false)}
        class="h-9 px-4 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 text-xs font-semibold text-on-surface-variant transition"
      >
        Fermer
      </button>
    </div>
  </div>
</Modal>

<!-- Modal : Sélecteur d’emojis Kotbo -->
<Modal bind:open={showEmojiPicker} title="Emojis personnalisés Kotbo" size="md">
  <div class="space-y-4">
    <div class="flex items-center gap-2">
      <input
        aria-label="Rechercher un emoji"
        bind:value={emojiSearch}
        placeholder="Rechercher un emoji (:nom:)..."
        class="flex-1 h-9 px-3 rounded-xl bg-surface-container-low/70 border border-field-border text-xs text-on-surface focus:outline-none focus:border-primary/60"
      />
      <span class="text-2xs text-on-surface-variant shrink-0 tabular-nums">
        {filteredEmojis.length} emoji(s)
      </span>
    </div>

    {#if filteredEmojis.length === 0}
      <p class="text-xs text-on-surface-variant py-8 text-center">
        Aucun emoji correspondant à votre recherche.
      </p>
    {:else}
      <div
        class="grid grid-cols-6 sm:grid-cols-8 gap-1.5 max-h-72 overflow-y-auto p-1"
      >
        {#each filteredEmojis as emoji (emoji.key)}
          <button
            type="button"
            onclick={() => insertEmoji(emoji)}
            title=":{emoji.key}:"
            class="w-10 h-10 rounded-xl hover:bg-primary/15 hover:scale-110 transition flex items-center justify-center p-1"
          >
            {#if emoji.formatted.match(/<a?:\w+:(\d+)>/)}
              <img
                src="https://cdn.discordapp.com/emojis/{emoji.formatted.match(
                  /<a?:\w+:(\d+)>/,
                )?.[1]}.webp?size=48"
                alt={emoji.key}
                class="w-6 h-6 object-contain"
                loading="lazy"
              />
            {:else}
              <span class="text-lg">{emoji.unicode}</span>
            {/if}
          </button>
        {/each}
      </div>
    {/if}

    <div
      class="flex items-center justify-between pt-2 border-t border-outline-variant/15 text-2xs text-on-surface-variant"
    >
      <span
        >Cible : <strong
          >{pickerTarget === "title"
            ? "Titre de l’annonce"
            : "Corps du message"}</strong
        ></span
      >
      <button
        type="button"
        onclick={() => (showEmojiPicker = false)}
        class="h-8 px-3 rounded-lg bg-on-surface/6 hover:bg-on-surface/10 text-xs font-semibold text-on-surface-variant transition"
      >
        Fermer
      </button>
    </div>
  </div>
</Modal>
