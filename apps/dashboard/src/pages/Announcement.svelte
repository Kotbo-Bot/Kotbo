<script lang="ts">
  import AiAssist from '../lib/components/AiAssist.svelte';
  import FormColorPicker from '../lib/components/FormColorPicker.svelte';
  import { explainDisabled } from '../lib/actions/explainDisabled';
  import { m } from '../lib/i18n';
  import { bot } from '../lib/stores/botLocale.svelte';
  import { channelDisplayName } from '../lib/channelUtils';
  import { effectiveTagAutoRole } from '../lib/tagAutoRole';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { router } from 'tinro';
  import { resolveTabFromUrl, gotoTab } from '../lib/tabRouting';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { Button, Tabs } from '../lib/components/ui';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import {
    ActionRow,
    Avatar,
    Button as DiscordButton,
    Embed,
    LinkButton,
    Markdown,
    MessageFrame,
    MessageHeader,
    SelectMenu,
    type EmbedView,
    type MessageAuthor,
    type SelectMenuView,
  } from '@arcscord/discord-ui-svelte';
  import DiscordScope from '../lib/components/discord/DiscordScope.svelte';
  import { mergeEntities, toPreviewMarkdown } from '../lib/components/discord/previewEntities.svelte';
  import InlineFeedback from '../lib/components/InlineFeedback.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import LoadingHint from '../lib/components/LoadingHint.svelte';
  import ActionButton from '../lib/components/ActionButton.svelte';
  import EmojiPicker from '../lib/components/EmojiPicker.svelte';
  import WelcomeExperiments from '../lib/components/welcome/WelcomeExperiments.svelte';
  import WelcomeAppearance from '../lib/components/welcome/WelcomeAppearance.svelte';
  import AnnouncementPreview from '../lib/components/announcements/AnnouncementPreview.svelte';
  import CardEditor from '../lib/components/welcome/CardEditor.svelte';
  import { cardPalette, defaultCardDesign, type CardBackground, type CardDesign, type CardKind } from '@kotbo/shared/welcomeCard';
  import {
    fetchWelcomeConfig,
    updateWelcomeConfig,
    fetchWelcomeThreadConfig,
    updateWelcomeThreadConfig,
    updateWelcomeThreadSteps,
    updateWelcomeThreadPages,
    rescanIdentityAutoRoles,
    fetchRaidProtection,
    updateRaidProtection,
  } from '../lib/api';

  const actionState = createAsyncActionState();
  const rescanState = createAsyncActionState();
  let loading = $state(false);

  /**
   * Passe tous les membres en revue. Sans ça, activer un auto-rôle ne produit
   * rien tant qu'un membre ne repose pas son tag ou ne change pas son statut.
   */
  async function handleAutoRoleRescan() {
    await rescanState.run(async () => {
      const res = await rescanIdentityAutoRoles();
      if (!res || !res.ok) throw new Error(res?.error || m.announcements_autorole_rescan_error());
      return true;
    }, { successMessage: m.announcements_autorole_rescan_done() });
  }

  const welcomePresets = $derived([
    { label: m.e2_preset_welcome_classic(),   icon: 'DoorOpen', text: m.e2_preset_welcome_classic_text({ user: '{user}', server: '{server}', memberCount: '{memberCount}' }) },
    { label: m.e2_preset_welcome_festive(),      icon: 'Sparkles', text: m.e2_preset_welcome_festive_text({ user: '{user}', server: '{server}', memberCount: '{memberCount}' }) },
    { label: m.e2_preset_welcome_immersive(),    icon: 'Shield',   text: m.e2_preset_welcome_immersive_text({ user: '{user}', server: '{server}' }) },
    { label: m.e2_preset_welcome_warm(),  icon: 'Users',    text: m.e2_preset_welcome_warm_text({ user: '{user}', server: '{server}' }) },
    { label: m.e2_preset_welcome_gaming(),      icon: 'Gamepad2', text: m.e2_preset_welcome_gaming_text({ user: '{user}', server: '{server}' }) },
  ]);

  const leavePresets = $derived([
    { label: m.e2_preset_leave_simple(),       icon: 'Logout',   text: m.e2_preset_leave_simple_text({ username: '{username}', server: '{server}' }) },
    { label: m.e2_preset_leave_sad(),       icon: 'Frown',    text: m.e2_preset_leave_sad_text({ username: '{username}', memberCount: '{memberCount}' }) },
    { label: m.e2_preset_leave_neutral(),       icon: 'Smile',    text: m.e2_preset_leave_neutral_text({ username: '{username}', server: '{server}', memberCount: '{memberCount}' }) },
    { label: m.e2_preset_leave_poetic(),     icon: 'Cloud',    text: m.e2_preset_leave_poetic_text({ username: '{username}' }) },
    { label: m.e2_preset_leave_dramatic(),   icon: 'Play',     text: m.e2_preset_leave_dramatic_text({ username: '{username}', server: '{server}' }) },
  ]);

  const boostPresets = $derived([
    { label: m.e2_preset_boost_standard(),      icon: 'Zap',      text: m.e2_preset_boost_standard_text({ user: '{user}', server: '{server}', boostCount: '{boostCount}' }) },
    { label: m.e2_preset_boost_premium(),       icon: 'Gem',      text: m.e2_preset_boost_premium_text({ user: '{user}', server: '{server}' }) },
    { label: m.e2_preset_boost_epic(),      icon: 'Zap',      text: m.e2_preset_boost_epic_text({ user: '{user}', server: '{server}', boostCount: '{boostCount}' }) },
    { label: m.e2_preset_boost_festive(),      icon: 'Sparkles', text: m.e2_preset_boost_festive_text({ user: '{user}', boostCount: '{boostCount}' }) },
    { label: m.e2_preset_boost_heroic(),   icon: 'Trophy',   text: m.e2_preset_boost_heroic_text({ user: '{user}', server: '{server}', boostCount: '{boostCount}' }) },
  ]);

  let showWelcomePresets = $state(false);
  let showLeavePresets   = $state(false);
  let showBoostPresets   = $state(false);
  const announcementTabs = ['welcome', 'leave', 'boost', 'autoroles', 'thread', 'experiments'] as const;
  type AnnouncementTab = typeof announcementTabs[number];
  const ANNOUNCE_BASE = '/announcement';
  let activeTab = $state<AnnouncementTab>('welcome');

  $effect(() => {
    const _path = $router.path;
    activeTab = resolveTabFromUrl(ANNOUNCE_BASE, announcementTabs, 'welcome') as AnnouncementTab;
  });

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.welcome_goodbye?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  const availableChannels = $derived(dashboardStore.state.discordChannels || []);
  const availableRoles = $derived(dashboardStore.state.discordRoles || []);

  // Apparence du message de bienvenue (fenêtre « Apparence »).
  const EMPTY_APPEARANCE = {
    welcomeLayout: 'TEXT',
    welcomeCardBackground: 'KOTBO',
    welcomeCardColor: null as string | null,
    welcomeExtraMessages: [] as string[],
    welcomePingMember: true,
    welcomeDeleteOnLeave: false,
    welcomeButtons: [] as { label: string; url: string; emoji: string }[],
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function appearanceFrom(c: any): typeof EMPTY_APPEARANCE {
    return {
      welcomeLayout: c.welcomeLayout ?? 'TEXT',
      welcomeCardBackground: c.welcomeCardBackground ?? 'KOTBO',
      welcomeCardColor: c.welcomeCardColor ?? null,
      welcomeExtraMessages: [...(c.welcomeExtraMessages ?? [])],
      welcomePingMember: c.welcomePingMember ?? true,
      welcomeDeleteOnLeave: c.welcomeDeleteOnLeave ?? false,
      welcomeButtons: (Array.isArray(c.welcomeButtons) ? c.welcomeButtons : []).map((b: { label?: string; url?: string; emoji?: string | null }) => ({
        label: b.label ?? '', url: b.url ?? '', emoji: b.emoji ?? '',
      })),
    };
  }
  let showAppearance = $state(false);

  let editorKind = $state<CardKind>('welcome');
  let showCardEditor = $state(false);
  function openCardEditor(kind: CardKind) {
    editorKind = kind;
    showCardEditor = true;
  }
  const cardFallback = (kind: CardKind) => kind === 'welcome'
    ? defaultCardDesign(cardPalette(config.welcomeCardBackground as CardBackground, config.welcomeCardColor))
    : defaultCardDesign();
  const cardOf = (kind: CardKind) => ({
    design: config[`${kind}CardDesign`] ?? cardFallback(kind),
    imageUrl: config[`${kind}ImageUrl`],
    kind,
  });

  let config = $state({
    welcomeEnabled: false,
    welcomeChannelId: null as string | null,
    welcomeMessage: m.announcements_default_welcome_msg({ user: '{user}' }) as string,
    welcomeImageEnabled: false,
    welcomeImageUrl: null as string | null,
    ...EMPTY_APPEARANCE,
    leaveEnabled: false,
    leaveChannelId: null as string | null,
    leaveMessage: m.announcements_default_leave_msg({ user: '{user}' }) as string,
    boostEnabled: false,
    boostChannelId: null as string | null,
    boostMessage: m.announcements_default_boost_msg({ user: '{user}' }) as string,
    boostImageEnabled: false,
    boostImageUrl: null as string | null,
    leaveImageEnabled: false,
    leaveImageUrl: null as string | null,
    welcomeCardDesign: null as CardDesign | null,
    leaveCardDesign: null as CardDesign | null,
    boostCardDesign: null as CardDesign | null,
    joinRoleId: null as string | null,
    tagAutoRoleEnabled: false,
    tagAutoRoleId: null as string | null,
    statusScanEnabled: false,
    statusScanKeyword: '',
    statusScanRoleId: null as string | null,
    statusScanScope: 'STATUS',
  });

  // Snapshot of last-saved state
  let savedConfig = $state({
    welcomeEnabled: false,
    welcomeChannelId: null as string | null,
    welcomeMessage: m.announcements_default_welcome_msg({ user: '{user}' }) as string,
    welcomeImageEnabled: false,
    welcomeImageUrl: null as string | null,
    ...EMPTY_APPEARANCE,
    leaveEnabled: false,
    leaveChannelId: null as string | null,
    leaveMessage: m.announcements_default_leave_msg({ user: '{user}' }) as string,
    boostEnabled: false,
    boostChannelId: null as string | null,
    boostMessage: m.announcements_default_boost_msg({ user: '{user}' }) as string,
    boostImageEnabled: false,
    boostImageUrl: null as string | null,
    leaveImageEnabled: false,
    leaveImageUrl: null as string | null,
    welcomeCardDesign: null as CardDesign | null,
    leaveCardDesign: null as CardDesign | null,
    boostCardDesign: null as CardDesign | null,
    joinRoleId: null as string | null,
    tagAutoRoleEnabled: false,
    tagAutoRoleId: null as string | null,
    statusScanEnabled: false,
    statusScanKeyword: '',
    statusScanRoleId: null as string | null,
    statusScanScope: 'STATUS',
  });

  $effect(() => {
    const dirty = JSON.stringify(config) !== JSON.stringify(savedConfig);
    if (dirty && canManageSettings) {
      untrack(() => {
        unsavedChanges.register({
          id: 'announcement',
          label: m.announcements_page_title(),
          onSave: () => handleSave(),
          onReset: () => { config = { ...savedConfig }; }
        });
      });
    } else if (!dirty) {
      untrack(() => {
        unsavedChanges.release('announcement');
      });
    }
  });

  onDestroy(() => {
    unsavedChanges.release('announcement');
  });

  onMount(async () => {
    loading = true;
    try {
      await dashboardStore.refresh();
      const res = await fetchWelcomeConfig();
      if (res && res.config) {
        const shield = (await fetchRaidProtection().catch(() => null))?.config;
        const loaded = {
          welcomeEnabled: res.config.welcomeEnabled ?? false,
          welcomeChannelId: res.config.welcomeChannelId ?? null,
          welcomeMessage: res.config.welcomeMessage ?? '',
          welcomeImageEnabled: res.config.welcomeImageEnabled ?? false,
          welcomeImageUrl: res.config.welcomeImageUrl ?? null,
          ...appearanceFrom(res.config),
          leaveEnabled: res.config.leaveEnabled ?? false,
          leaveChannelId: res.config.leaveChannelId ?? null,
          leaveMessage: res.config.leaveMessage ?? '',
          boostEnabled: res.config.boostEnabled ?? false,
          boostChannelId: res.config.boostChannelId ?? null,
          boostMessage: res.config.boostMessage ?? '',
          boostImageEnabled: res.config.boostImageEnabled ?? false,
          boostImageUrl: res.config.boostImageUrl ?? null,
          leaveImageEnabled: res.config.leaveImageEnabled ?? false,
          leaveImageUrl: res.config.leaveImageUrl ?? null,
          welcomeCardDesign: res.config.welcomeCardDesign ?? null,
          leaveCardDesign: res.config.leaveCardDesign ?? null,
          boostCardDesign: res.config.boostCardDesign ?? null,
          joinRoleId: res.config.joinRoleId ?? null,
          ...effectiveTagAutoRole({
            tagAutoRoleEnabled: res.config.tagAutoRoleEnabled ?? false,
            tagAutoRoleId: res.config.tagAutoRoleId ?? null,
          }, shield),
          statusScanEnabled: res.config.statusScanEnabled ?? false,
          statusScanKeyword: res.config.statusScanKeyword ?? '',
          statusScanRoleId: res.config.statusScanRoleId ?? null,
          statusScanScope: res.config.statusScanScope ?? 'STATUS',
        };
        config = loaded;
        savedConfig = { ...loaded };
      }
    } catch (err) {
      console.error(err);
    } finally {
      loading = false;
    }
  });

  async function handleSave(): Promise<boolean> {
    if (!canManageSettings) return false;
    let success = false;
    await actionState.run(async () => {
      const res = await updateWelcomeConfig(config);
      if (!res) throw new Error(m.announcements_save_error());
      // Un seul réglage pour l'utilisateur, deux services qui lisent chacun le
      // leur : on aligne celui de Shield. Sans droit sur Shield, on laisse.
      await updateRaidProtection(
        { tagRoleEnabled: config.tagAutoRoleEnabled, tagRoleId: config.tagAutoRoleId },
        undefined,
        { silent: true },
      ).catch(() => null);
      const saved = {
        welcomeEnabled: res.config.welcomeEnabled ?? false,
        welcomeChannelId: res.config.welcomeChannelId ?? null,
        welcomeMessage: res.config.welcomeMessage ?? '',
        welcomeImageEnabled: res.config.welcomeImageEnabled ?? false,
        welcomeImageUrl: res.config.welcomeImageUrl ?? null,
        ...appearanceFrom(res.config),
        leaveEnabled: res.config.leaveEnabled ?? false,
        leaveChannelId: res.config.leaveChannelId ?? null,
        leaveMessage: res.config.leaveMessage ?? '',
        boostEnabled: res.config.boostEnabled ?? false,
        boostChannelId: res.config.boostChannelId ?? null,
        boostMessage: res.config.boostMessage ?? '',
        boostImageEnabled: res.config.boostImageEnabled ?? false,
        boostImageUrl: res.config.boostImageUrl ?? null,
        leaveImageEnabled: res.config.leaveImageEnabled ?? false,
        leaveImageUrl: res.config.leaveImageUrl ?? null,
        welcomeCardDesign: res.config.welcomeCardDesign ?? null,
        leaveCardDesign: res.config.leaveCardDesign ?? null,
        boostCardDesign: res.config.boostCardDesign ?? null,
        joinRoleId: res.config.joinRoleId ?? null,
        tagAutoRoleEnabled: res.config.tagAutoRoleEnabled ?? false,
        tagAutoRoleId: res.config.tagAutoRoleId ?? null,
        statusScanEnabled: res.config.statusScanEnabled ?? false,
        statusScanKeyword: res.config.statusScanKeyword ?? '',
        statusScanRoleId: res.config.statusScanRoleId ?? null,
        statusScanScope: res.config.statusScanScope ?? 'STATUS',
      };
      config = saved;
      savedConfig = { ...saved };
      success = true;
      return true;
    }, { successMessage: m.announcements_config_saved_success() });
    return success;
  }

  // Preview helper
  function previewText(template: string) {
    return template
      .replace(/{user}/g, '@JeanDupont')
      .replace(/{username}/g, 'JeanDupont')
      .replace(/{displayName}/g, 'JeanDupont')
      .replace(/{server}/g, 'Kotbo Server')
      .replace(/{memberCount}/g, '1,234')
      .replace(/{boostCount}/g, '18');
  }

  // ── Thread d'accueil (welcome-thread) ──────────────────────────
  type ThreadStep = { localId: string; content: string; name: string | null; avatarUrl: string | null; delayMs: number; roleMenuId: string | null };
  type MenuPage = {
    localId: string;
    label: string;
    emoji: string;
    summary: string | null;
    actionType: 'EMBED' | 'ROLE' | 'LINK';
    roleId: string | null;
    roleAction: 'ADD' | 'REMOVE' | 'TOGGLE' | 'EXCLUSIVE';
    roleGroup: string | null;
    linkMode: 'channel' | 'url';
    linkChannelId: string | null;
    linkUrl: string | null;
    embedTitle: string;
    embedDescription: string;
    embedColor: string;
    embedImageUrl: string | null;
    embedThumbnailUrl: string | null;
  };

  function discordChannelLink(channelId: string): string {
    return `https://discord.com/channels/${authStore.selectedGuildId}/${channelId}`;
  }

  function parseChannelLink(url: string | null | undefined): string | null {
    if (!url) return null;
    const prefix = `https://discord.com/channels/${authStore.selectedGuildId}/`;
    return url.startsWith(prefix) ? url.slice(prefix.length) : null;
  }

  const MAX_THREAD_STEPS = 20;
  const MAX_MENU_PAGES = 25;

  const autoArchiveOptions = $derived([
    { value: 60, label: m.announcements_thread_archive_1h() },
    { value: 1440, label: m.announcements_thread_archive_24h() },
    { value: 4320, label: m.announcements_thread_archive_3d() },
    { value: 10080, label: m.announcements_thread_archive_7d() },
  ]);

  const threadBotAuthor: MessageAuthor = {
    id: 'kotbo',
    displayName: 'Kotbo',
    avatarUrl: '/favicon.svg',
    bot: true,
  };
  const threadPreviewTimestamp = new Date().toISOString();

  function parseSelectEmoji(raw: string): { name: string; image?: string } | undefined {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    const match = trimmed.match(/^<(a?):(\w+):(\d+)>$/);
    if (match) {
      return {
        name: match[2],
        image: `https://cdn.discordapp.com/emojis/${match[3]}.${match[1] ? 'gif' : 'webp'}?size=48`,
      };
    }
    return { name: trimmed };
  }

  const threadPreview = $derived.by(() => {
    const titlePrepared = toPreviewMarkdown(
      previewText(threadConfig.embedTitle) || m.announcements_thread_embed_title_fallback(),
      { mentions: false },
    );
    const descPrepared = toPreviewMarkdown(
      previewText(threadConfig.embedDescription) || m.announcements_thread_embed_desc_fallback(),
    );
    const pages = threadPages.length > 0
      ? threadPages
      : [{
          localId: 'example',
          label: m.announcements_thread_example(),
          emoji: '',
          summary: null as string | null,
          actionType: 'EMBED' as const,
          linkMode: 'url' as const,
          linkChannelId: null as string | null,
          linkUrl: null as string | null,
        }];

    const embed: EmbedView = {
      id: 'welcome-thread',
      color: threadConfig.embedColor || '#5865F2',
      title: titlePrepared.markdown,
      description: descPrepared.markdown,
      ...(threadConfig.embedThumbnailUrl
        ? { thumbnail: { id: 'wt-thumb', url: threadConfig.embedThumbnailUrl, alt: '' } }
        : {}),
      ...(threadConfig.embedImageUrl
        ? { image: { id: 'wt-img', url: threadConfig.embedImageUrl, alt: '' } }
        : {}),
    };

    const entities = mergeEntities([
      titlePrepared.entities,
      descPrepared.entities,
      ...pages
        .filter((page) => Boolean(page.emoji))
        .map((page) => toPreviewMarkdown(page.emoji, { mentions: false }).entities),
    ]);

    const buttonRows: typeof pages[] = [];
    for (let i = 0; i < pages.length; i += 5) {
      buttonRows.push(pages.slice(i, i + 5));
    }

    const selectMenu: SelectMenuView = {
      id: 'welcome-thread-select',
      kind: 'string-select',
      placeholder: threadConfig.menuPlaceholder || m.announcements_thread_placeholder_default(),
      options: pages.map((page, index) => {
        const emoji = parseSelectEmoji(page.emoji);
        return {
          value: page.localId || String(index),
          label: page.label || m.announcements_thread_nameless_page(),
          ...(page.summary ? { description: page.summary } : {}),
          ...(emoji ? { emoji } : {}),
        };
      }),
    };

    return { embed, entities, buttonRows, selectMenu };
  });

  const threadActionState = createAsyncActionState();
  let threadLoading = $state(false);
  let localIdCounter = 0;
  function nextLocalId(prefix: string) {
    localIdCounter += 1;
    return `${prefix}-${Date.now()}-${localIdCounter}`;
  }

  function defaultThreadConfig() {
    return {
      enabled: false,
      channelId: null as string | null,
      threadNameTemplate: m.bot_welcome_thread_name({ username: '{username}' }, bot()),
      threadMode: 'public' as 'public' | 'private',
      autoArchiveMinutes: 1440,
      typingEnabled: true,
      inactivityDeleteEnabled: true,
      inactivityDeleteHours: 48,
      webhookName: 'Kotbo',
      webhookAvatarUrl: null as string | null,
      menuEnabled: true,
      menuStyle: 'buttons' as 'buttons' | 'select',
      menuPlaceholder: m.bot_welcome_menu_placeholder({}, bot()),
      embedTitle: m.bot_welcome_embed_title({ server: '{server}' }, bot()),
      embedDescription: m.bot_welcome_embed_desc({}, bot()),
      embedColor: '#5865F2',
      embedImageUrl: null as string | null,
      embedThumbnailUrl: null as string | null,
    };
  }

  function mapThreadConfig(raw: Partial<ReturnType<typeof defaultThreadConfig>> | null | undefined) {
    const d = defaultThreadConfig();
    return {
      enabled: raw?.enabled ?? d.enabled,
      channelId: raw?.channelId ?? d.channelId,
      threadNameTemplate: raw?.threadNameTemplate ?? d.threadNameTemplate,
      threadMode: raw?.threadMode ?? d.threadMode,
      autoArchiveMinutes: raw?.autoArchiveMinutes ?? d.autoArchiveMinutes,
      typingEnabled: raw?.typingEnabled ?? d.typingEnabled,
      inactivityDeleteEnabled: raw?.inactivityDeleteEnabled ?? d.inactivityDeleteEnabled,
      inactivityDeleteHours: raw?.inactivityDeleteHours ?? d.inactivityDeleteHours,
      webhookName: raw?.webhookName ?? d.webhookName,
      webhookAvatarUrl: raw?.webhookAvatarUrl ?? d.webhookAvatarUrl,
      menuEnabled: raw?.menuEnabled ?? d.menuEnabled,
      menuStyle: raw?.menuStyle ?? d.menuStyle,
      menuPlaceholder: raw?.menuPlaceholder ?? d.menuPlaceholder,
      embedTitle: raw?.embedTitle ?? d.embedTitle,
      embedDescription: raw?.embedDescription ?? d.embedDescription,
      embedColor: raw?.embedColor ?? d.embedColor,
      embedImageUrl: raw?.embedImageUrl ?? d.embedImageUrl,
      embedThumbnailUrl: raw?.embedThumbnailUrl ?? d.embedThumbnailUrl,
    };
  }

  function mapThreadSteps(raw: Array<Partial<ThreadStep> & { id?: string }> | undefined): ThreadStep[] {
    return (raw || []).map((s) => ({
      localId: s.id ?? nextLocalId('step'),
      content: s.content ?? '',
      name: s.name ?? null,
      avatarUrl: s.avatarUrl ?? null,
      delayMs: s.delayMs ?? 3000,
      roleMenuId: s.roleMenuId ?? null,
    }));
  }

  function mapThreadPages(raw: Array<Partial<MenuPage> & { id?: string }> | undefined): MenuPage[] {
    return (raw || []).map((p) => {
      const linkUrl: string | null = p.linkUrl ?? null;
      const linkChannelId = parseChannelLink(linkUrl);
      return {
        localId: p.id ?? nextLocalId('page'),
        label: p.label ?? '',
        emoji: p.emoji ?? '',
        summary: p.summary ?? null,
        actionType: (p.actionType === 'ROLE' || p.actionType === 'LINK') ? p.actionType : 'EMBED',
        roleId: p.roleId ?? null,
        roleAction: (p.roleAction === 'REMOVE' || p.roleAction === 'TOGGLE' || p.roleAction === 'EXCLUSIVE') ? p.roleAction : 'ADD',
        roleGroup: p.roleGroup ?? null,
        linkMode: linkChannelId ? 'channel' : 'url',
        linkChannelId,
        linkUrl,
        embedTitle: p.embedTitle ?? '',
        embedDescription: p.embedDescription ?? '',
        embedColor: p.embedColor ?? '#5865F2',
        embedImageUrl: p.embedImageUrl ?? null,
        embedThumbnailUrl: p.embedThumbnailUrl ?? null,
      };
    });
  }

  function moveItem<T>(arr: T[], index: number, offset: number): T[] {
    const target = index + offset;
    if (target < 0 || target >= arr.length) return arr;
    const next = [...arr];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    return next;
  }

  let threadConfig = $state(defaultThreadConfig());
  let savedThreadConfig = $state(defaultThreadConfig());
  let threadSteps = $state<ThreadStep[]>([]);
  /** Menus de rôles du serveur, à joindre à un message du fil. */
  let roleMenus = $state<Array<{ id: string; title: string }>>([]);
  let savedThreadSteps = $state<ThreadStep[]>([]);
  let threadPages = $state<MenuPage[]>([]);
  let savedThreadPages = $state<MenuPage[]>([]);

  const threadConfigDirty = $derived(JSON.stringify(threadConfig) !== JSON.stringify(savedThreadConfig));
  const threadStepsDirty = $derived(JSON.stringify(threadSteps) !== JSON.stringify(savedThreadSteps));
  const threadPagesDirty = $derived(JSON.stringify(threadPages) !== JSON.stringify(savedThreadPages));

  // Une seule barre flottante pour les trois blocs du thread d'accueil.
  $effect(() => {
    const dirty = threadConfigDirty || threadStepsDirty || threadPagesDirty;
    untrack(() => {
      if (dirty && canManageSettings) {
        unsavedChanges.register({
          id: 'announcement-thread',
          label: m.announcements_page_title(),
          onSave: async () => {
            if (threadConfigDirty && !(await saveThreadConfig())) return false;
            if (threadStepsDirty && !(await saveThreadSteps())) return false;
            if (threadPagesDirty && !(await saveThreadPages())) return false;
            return true;
          },
          onReset: () => {
            threadConfig = { ...savedThreadConfig };
            threadSteps = savedThreadSteps.map((s) => ({ ...s }));
            threadPages = savedThreadPages.map((p) => ({ ...p }));
          }
        });
      } else if (!dirty) {
        unsavedChanges.release('announcement-thread');
      }
    });
  });

  onDestroy(() => {
    unsavedChanges.release('announcement-thread');
  });

  onMount(async () => {
    threadLoading = true;
    try {
      const res = await fetchWelcomeThreadConfig();
      if (res && res.config) {
        roleMenus = res.roleMenus ?? [];
        const mappedConfig = mapThreadConfig(res.config);
        threadConfig = mappedConfig;
        savedThreadConfig = { ...mappedConfig };

        const mappedSteps = mapThreadSteps(res.config.steps);
        threadSteps = mappedSteps;
        savedThreadSteps = mappedSteps.map((s) => ({ ...s }));

        const mappedPages = mapThreadPages(res.config.pages);
        threadPages = mappedPages;
        savedThreadPages = mappedPages.map((p) => ({ ...p }));
      }
    } catch (err) {
      console.error(err);
    } finally {
      threadLoading = false;
    }
  });

  async function saveThreadConfig(): Promise<boolean> {
    if (!canManageSettings) return false;
    let success = false;
    // Le champ numérique accepte la saisie libre : on borne avant l'envoi
    // pour ne pas se faire rejeter par la validation de l'API.
    threadConfig.inactivityDeleteHours = Math.min(720, Math.max(1, Math.round(Number(threadConfig.inactivityDeleteHours) || 48)));
    await threadActionState.run(async () => {
      const res = await updateWelcomeThreadConfig(threadConfig);
      if (!res || !res.config) throw new Error(m.announcements_save_error());
      const saved = mapThreadConfig(res.config);
      threadConfig = saved;
      savedThreadConfig = { ...saved };
      success = true;
      return true;
    }, { successMessage: m.announcements_thread_config_saved_success() });
    return success;
  }

  function addStep() {
    if (!canManageSettings || threadSteps.length >= MAX_THREAD_STEPS) return;
    threadSteps = [...threadSteps, { localId: nextLocalId('step'), content: '', name: null, avatarUrl: null, delayMs: 3000, roleMenuId: null }];
  }

  function removeStep(index: number) {
    threadSteps = threadSteps.filter((_, i) => i !== index);
  }

  function moveStep(index: number, offset: number) {
    threadSteps = moveItem(threadSteps, index, offset);
  }

  async function saveThreadSteps(): Promise<boolean> {
    if (!canManageSettings) return false;
    let success = false;
    await threadActionState.run(async () => {
      if (threadSteps.some((s) => !s.content.trim() && !s.roleMenuId)) {
        throw new Error(m.announcements_thread_sequence_empty_content_error());
      }
      const res = await updateWelcomeThreadSteps(threadSteps.map((s) => ({
        content: s.content.trim(),
        name: s.name?.trim() || null,
        avatarUrl: s.avatarUrl?.trim() || null,
        delayMs: s.delayMs,
        roleMenuId: s.roleMenuId,
      })));
      if (!res || !res.config) throw new Error(m.announcements_save_error());
      const mapped = mapThreadSteps(res.config.steps);
      threadSteps = mapped;
      savedThreadSteps = mapped.map((s) => ({ ...s }));
      success = true;
      return true;
    }, { successMessage: m.announcements_thread_sequence_saved_success() });
    return success;
  }

  function addPage() {
    if (!canManageSettings || threadPages.length >= MAX_MENU_PAGES) return;
    threadPages = [...threadPages, {
      localId: nextLocalId('page'),
      label: '',
      emoji: '',
      summary: null,
      actionType: 'EMBED',
      roleId: null,
      roleAction: 'ADD',
      roleGroup: null,
      linkMode: 'channel',
      linkChannelId: null,
      linkUrl: null,
      embedTitle: '',
      embedDescription: '',
      embedColor: '#5865F2',
      embedImageUrl: null,
      embedThumbnailUrl: null,
    }];
  }

  function removePage(index: number) {
    threadPages = threadPages.filter((_, i) => i !== index);
  }

  function movePage(index: number, offset: number) {
    threadPages = moveItem(threadPages, index, offset);
  }

  function resolvePageLinkUrl(p: MenuPage): string | null {
    if (p.linkMode === 'channel') {
      return p.linkChannelId ? discordChannelLink(p.linkChannelId) : null;
    }
    return p.linkUrl?.trim() || null;
  }

  function normalizeRoleGroupName(value: string | null | undefined): string {
    return value?.trim().replace(/\s+/g, ' ') || '';
  }

  function exclusiveGroupNames(currentPage: MenuPage): string[] {
    const names = new Map<string, string>();
    for (const page of threadPages) {
      if (page === currentPage || page.roleAction !== 'EXCLUSIVE') continue;
      const label = normalizeRoleGroupName(page.roleGroup);
      if (label) names.set(label.toLocaleLowerCase('fr-FR'), label);
    }
    return [...names.values()].sort((a, b) => a.localeCompare(b, 'fr'));
  }

  function exclusiveGroupMembers(currentPage: MenuPage): MenuPage[] {
    const groupKey = normalizeRoleGroupName(currentPage.roleGroup).toLocaleLowerCase('fr-FR');
    if (!groupKey) return [];
    return threadPages.filter((page) =>
      page.actionType === 'ROLE'
      && page.roleAction === 'EXCLUSIVE'
      && normalizeRoleGroupName(page.roleGroup).toLocaleLowerCase('fr-FR') === groupKey
    );
  }

  async function saveThreadPages(): Promise<boolean> {
    if (!canManageSettings) return false;
    let success = false;
    await threadActionState.run(async () => {
      const exclusiveGroups = new Map<string, Set<string>>();
      for (const p of threadPages) {
        if (!p.label.trim()) throw new Error(m.announcements_thread_page_missing_label_error());
        if (p.actionType === 'EMBED' && (!p.embedTitle.trim() || !p.embedDescription.trim())) {
          throw new Error(m.announcements_thread_page_embed_missing_fields_error());
        }
        if (p.actionType === 'ROLE' && !p.roleId) {
          throw new Error(m.announcements_thread_page_role_missing_error());
        }
        if (p.actionType === 'ROLE' && p.roleAction === 'EXCLUSIVE') {
          const groupLabel = normalizeRoleGroupName(p.roleGroup);
          if (!groupLabel) throw new Error(m.announcements_thread_page_exclusive_missing_group_error());
          const groupKey = groupLabel.toLocaleLowerCase('fr-FR');
          const roleIds = exclusiveGroups.get(groupKey) ?? new Set<string>();
          roleIds.add(p.roleId!);
          exclusiveGroups.set(groupKey, roleIds);
        }
        if (p.actionType === 'LINK' && !resolvePageLinkUrl(p)) {
          throw new Error(m.announcements_thread_page_link_missing_error());
        }
      }
      for (const [groupName, roleIds] of exclusiveGroups) {
        if (roleIds.size < 2) {
          throw new Error(m.announcements_thread_page_exclusive_min_roles_error({ groupName }));
        }
      }

      const res = await updateWelcomeThreadPages(threadPages.map((p) => ({
        id: p.localId,
        label: p.label.trim(),
        emoji: p.emoji.trim() || null,
        summary: p.summary?.trim() || null,
        actionType: p.actionType,
        roleId: p.actionType === 'ROLE' ? p.roleId : null,
        roleAction: p.roleAction,
        roleGroup: p.actionType === 'ROLE' && p.roleAction === 'EXCLUSIVE' ? normalizeRoleGroupName(p.roleGroup) : null,
        linkUrl: p.actionType === 'LINK' ? resolvePageLinkUrl(p) : null,
        embedTitle: p.embedTitle.trim(),
        embedDescription: p.embedDescription.trim(),
        embedColor: p.embedColor,
        embedImageUrl: p.embedImageUrl?.trim() || null,
        embedThumbnailUrl: p.embedThumbnailUrl?.trim() || null,
      })));
      if (!res || !res.config) throw new Error(m.announcements_save_error());
      const mapped = mapThreadPages(res.config.pages);
      threadPages = mapped;
      savedThreadPages = mapped.map((p) => ({ ...p }));
      success = true;
      return true;
    }, { successMessage: m.announcements_thread_pages_saved_success() });
    return success;
  }
</script>

<ModulePage
  title={m.announcements_page_title()}
  description={m.announcements_page_desc()}
  icon="megaphone"
  featureKey="welcome_goodbye"
>
  <InlineFeedback state={actionState} />

  {#if loading}
    <div class="space-y-6">
      <Skeleton height="60px" radius="1.5rem" />
      <Skeleton height="450px" radius="2.5rem" />
    </div>
    <div class="flex justify-center mt-4">
      <LoadingHint context="config" />
    </div>
  {:else}
    <Tabs
      label={m.announcements_page_title()}
      tabs={pageTabItems('/announcement')}
      active={activeTab}
      onchange={(id) => gotoTab(ANNOUNCE_BASE, id, 'welcome')}
    />

    <!-- Guides Box (Contextual) -->
    <section class="bg-surface-container-low/30 border border-outline-variant/10 p-6 rounded-xl space-y-2">
      <h3 class="text-sm font-bold text-on-surface flex items-center gap-2">
        <Papicon icon="Info" size={16} class="text-primary" />
        {#if activeTab === 'autoroles'}
          {m.announcements_guide_autorole_title()}
        {:else}
          {m.announcements_guide_variables_title()}
        {/if}
      </h3>
      {#if activeTab === 'autoroles'}
        <p class="text-xs text-on-surface-variant font-medium">
          {m.announcements_guide_autorole_desc()}
        </p>
      {:else}
        <p class="text-xs text-on-surface-variant font-medium">
          {m.announcements_guide_variables_desc()}
        </p>
        <div class="flex flex-wrap gap-3 pt-2">
          <span class="text-2xs font-mono bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-outline-variant/10 font-bold"><code class="text-primary dark:text-blue-300">{`{user}`}</code> : {m.announcements_var_user()}</span>
          <span class="text-2xs font-mono bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-outline-variant/10 font-bold"><code class="text-primary dark:text-blue-300">{`{username}`}</code> : {m.announcements_var_username()}</span>
          <span class="text-2xs font-mono bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-outline-variant/10 font-bold"><code class="text-primary dark:text-blue-300">{`{server}`}</code> : {m.announcements_var_server()}</span>
          {#if activeTab === 'thread'}
            <span class="text-2xs font-mono bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-outline-variant/10 font-bold"><code class="text-primary dark:text-blue-300">{`{displayName}`}</code> : {m.announcements_var_display_name()}</span>
          {:else}
            <span class="text-2xs font-mono bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-outline-variant/10 font-bold"><code class="text-primary dark:text-blue-300">{`{memberCount}`}</code> : {m.announcements_var_member_count()}</span>
          {/if}
          {#if activeTab === 'boost'}
            <span class="text-2xs font-mono bg-surface-container-high px-2.5 py-1.5 rounded-xl border border-outline-variant/10 font-bold"><code class="text-primary dark:text-blue-300">{`{boostCount}`}</code> : {m.announcements_var_boost_count()}</span>
          {/if}
        </div>
      {/if}
    </section>

    <!-- Tab Contents -->
    <div class="space-y-6">
      
      <!-- Tests A/B de l'accueil -->
      {#if activeTab === 'experiments'}
        <WelcomeExperiments />
      {/if}

      <!-- Welcome Tab -->
      {#if activeTab === 'welcome'}
        <section data-guide="welcome-message" class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-6 max-w-4xl">
          <div class="flex items-center justify-between border-b border-outline-variant/15 pb-4">
            <h3 class="text-xl font-semibold flex items-center gap-3">
              <Papicon icon="DoorOpen" size={20} class="text-primary" />
              {m.announcements_welcome_title()}
            </h3>
            <ToggleSwitch 
              checked={config.welcomeEnabled} 
              onToggle={(v: boolean) => config.welcomeEnabled = v} 
              disabled={!canManageSettings}
            />
          </div>

          {#if config.welcomeEnabled}
            <div class="space-y-4 animate-in fade-in duration-300">
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="space-y-1.5">
                  <label for="wChannel" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_broadcast_channel()}</label>
                  <SearchableSelect 
                    id="wChannel"
                    bind:value={config.welcomeChannelId} 
                    options={availableChannels.map(c => ({ id: c.id, name: channelDisplayName(c) }))} 
                    placeholder={m.announcements_select_channel_placeholder()} 
                    disabled={!canManageSettings}
                  />
                </div>
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between ml-2 mb-1">
                  <label for="wMsg" class="text-xs font-semibold text-on-surface-variant">{m.announcements_message_content()}</label>
                  <button aria-expanded={showWelcomePresets}
                    onclick={() => showWelcomePresets = !showWelcomePresets}
                    class="text-2xs font-bold text-primary/70 hover:text-primary flex items-center gap-1.5 transition-colors"
                    use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                  >
                    <Papicon icon="Sparkles" size={12} />
                    <span>{m.announcements_presets()}</span>
                    <span class="inline-flex transition-transform duration-200 {showWelcomePresets ? 'rotate-180' : ''}"><Papicon icon="chevron-down" size={14} /></span>
                  </button>
                </div>
                {#if showWelcomePresets}
                  <div class="flex flex-wrap gap-2 pb-2 animate-in fade-in duration-200">
                    {#each welcomePresets as preset}
                      <button
                        onclick={() => { config.welcomeMessage = preset.text; showWelcomePresets = false; }}
                        class="text-2xs font-bold px-3 py-1.5 rounded-xl border border-primary/20 bg-primary/5 hover:bg-primary/15 text-primary transition-all flex items-center gap-1.5"
                        use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                      >
                        <Papicon icon={preset.icon} size={12} />
                        {preset.label}
                      </button>
                    {/each}
                  </div>
                {/if}
                <textarea
                  id="wMsg"
                  bind:value={config.welcomeMessage}
                  class="input h-28 resize-none"
                  placeholder={m.announcements_welcome_placeholder()}
                  disabled={!canManageSettings}
                ></textarea>
                {#if canManageSettings}
                  <AiAssist task="announcement" context={() => config.welcomeMessage} onuse={(text) => (config.welcomeMessage = text)} />
                {/if}
                <p class="text-2xs text-on-surface-variant ml-2">{m.wa_created_var({ name: '{user.created}' })} {m.wa_human_var({ name: '{server.human_count}' })}</p>
                <div class="pt-1">
                  <Button size="sm" icon="edit" onclick={() => (showAppearance = true)}>{m.wa_open()}</Button>
                </div>
              </div>

              <div class="p-4 rounded-lg bg-surface-container-high/20 border border-outline-variant/5 space-y-3">
                <div class="flex items-center justify-between">
                  <div>
                    <p class="text-sm font-bold">{m.announcements_welcome_image_enable()}</p>
                    <p class="text-2xs text-on-surface-variant">{m.announcements_welcome_image_desc()}</p>
                  </div>
                  <ToggleSwitch 
                    checked={config.welcomeImageEnabled} 
                    onToggle={(v: boolean) => config.welcomeImageEnabled = v} 
                    disabled={!canManageSettings}
                  />
                </div>

                {#if config.welcomeImageEnabled}
                  <div class="space-y-1.5 pt-2 animate-in fade-in duration-300">
                    <label for="wImgUrl" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_welcome_image_url_label()}</label>
                    <input 
                      id="wImgUrl"
                      type="url" 
                      bind:value={config.welcomeImageUrl} 
                      placeholder="https://example.com/background.png"
                      class="input"
                      disabled={!canManageSettings}
                    />
                    <Button size="sm" icon="edit" onclick={() => openCardEditor('welcome')}>{m.wce_open()}</Button>
                  </div>
                {/if}
              </div>

              <AnnouncementPreview time="12:00" text={previewText(config.welcomeMessage)} card={config.welcomeImageEnabled ? cardOf('welcome') : null} />
              <WelcomeAppearance bind:open={showAppearance} bind:config disabled={!canManageSettings} />
            </div>
          {:else}
            <p class="text-xs text-on-surface-variant italic text-center py-6">{m.announcements_welcome_disabled()}</p>
          {/if}
        </section>
      {/if}

      <CardEditor
        bind:open={showCardEditor}
        bind:design={() => config[`${editorKind}CardDesign`], (v) => (config[`${editorKind}CardDesign`] = v)}
        fallback={cardFallback(editorKind)}
        imageUrl={config[`${editorKind}ImageUrl`]}
        kind={editorKind}
        disabled={!canManageSettings}
      />

      <!-- Leave Tab -->
      {#if activeTab === 'leave'}
        <section class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-6 max-w-4xl">
          <div class="flex items-center justify-between border-b border-outline-variant/15 pb-4">
            <h3 class="text-xl font-semibold flex items-center gap-3">
              <Papicon icon="Logout" size={20} class="text-secondary" />
              {m.announcements_leave_title()}
            </h3>
            <ToggleSwitch 
              checked={config.leaveEnabled} 
              onToggle={(v: boolean) => config.leaveEnabled = v} 
              disabled={!canManageSettings}
            />
          </div>

          {#if config.leaveEnabled}
            <div class="space-y-4 animate-in fade-in duration-300">
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="space-y-1.5">
                  <label for="lChannel" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_broadcast_channel()}</label>
                  <SearchableSelect 
                    id="lChannel"
                    bind:value={config.leaveChannelId} 
                    options={availableChannels.map(c => ({ id: c.id, name: channelDisplayName(c) }))} 
                    placeholder={m.announcements_select_channel_placeholder()} 
                    disabled={!canManageSettings}
                  />
                </div>
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between ml-2 mb-1">
                  <label for="lMsg" class="text-xs font-semibold text-on-surface-variant">{m.announcements_message_content()}</label>
                  <button aria-expanded={showLeavePresets}
                    onclick={() => showLeavePresets = !showLeavePresets}
                    class="text-2xs font-bold text-primary/70 hover:text-primary flex items-center gap-1.5 transition-colors"
                    use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                  >
                    <Papicon icon="Sparkles" size={12} />
                    <span>{m.announcements_presets()}</span>
                    <span class="inline-flex transition-transform duration-200 {showLeavePresets ? 'rotate-180' : ''}"><Papicon icon="chevron-down" size={14} /></span>
                  </button>
                </div>
                {#if showLeavePresets}
                  <div class="flex flex-wrap gap-2 pb-2 animate-in fade-in duration-200">
                    {#each leavePresets as preset}
                      <button
                        onclick={() => { config.leaveMessage = preset.text; showLeavePresets = false; }}
                        class="text-2xs font-bold px-3 py-1.5 rounded-xl border border-primary/20 bg-primary/5 hover:bg-primary/15 text-primary transition-all flex items-center gap-1.5"
                        use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                      >
                        <Papicon icon={preset.icon} size={12} />
                        {preset.label}
                      </button>
                    {/each}
                  </div>
                {/if}
                <textarea 
                  id="lMsg"
                  bind:value={config.leaveMessage} 
                  class="input h-28 resize-none"
                  placeholder={m.announcements_leave_placeholder()}
                  disabled={!canManageSettings}
                ></textarea>
                {#if canManageSettings}
                  <AiAssist task="announcement" context={() => config.leaveMessage} onuse={(text) => (config.leaveMessage = text)} />
                {/if}
              </div>

              <div class="p-4 rounded-lg bg-surface-container-high/20 border border-outline-variant/5 space-y-3">
                <div class="flex items-center justify-between">
                  <div>
                    <p class="text-sm font-bold">{m.wce_leave_image_enable()}</p>
                    <p class="text-2xs text-on-surface-variant">{m.wce_leave_image_desc()}</p>
                  </div>
                  <ToggleSwitch
                    checked={config.leaveImageEnabled}
                    onToggle={(v: boolean) => config.leaveImageEnabled = v}
                    disabled={!canManageSettings}
                  />
                </div>

                {#if config.leaveImageEnabled}
                  <div class="space-y-1.5 pt-2 animate-in fade-in duration-300">
                    <label for="lImgUrl" class="text-xs font-semibold text-on-surface-variant ml-2">{m.wce_leave_image_url_label()}</label>
                    <input
                      id="lImgUrl"
                      type="url"
                      bind:value={config.leaveImageUrl}
                      placeholder="https://example.com/background.png"
                      class="input"
                      disabled={!canManageSettings}
                    />
                    <Button size="sm" icon="edit" onclick={() => openCardEditor('leave')}>{m.wce_open()}</Button>
                  </div>
                {/if}
              </div>

              <div class="pt-4">
                <AnnouncementPreview time="12:05" text={previewText(config.leaveMessage)} card={config.leaveImageEnabled ? cardOf('leave') : null} />
              </div>
            </div>
          {:else}
            <p class="text-xs text-on-surface-variant italic text-center py-6">{m.announcements_leave_disabled()}</p>
          {/if}
        </section>
      {/if}

      <!-- Boost Tab -->
      {#if activeTab === 'boost'}
        <section class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-6 max-w-4xl">
          <div class="flex items-center justify-between border-b border-outline-variant/15 pb-4">
            <h3 class="text-xl font-semibold flex items-center gap-3">
              <Papicon icon="Zap" size={20} class="text-primary" />
              {m.announcements_boost_title()}
            </h3>
            <ToggleSwitch 
              checked={config.boostEnabled} 
              onToggle={(v: boolean) => config.boostEnabled = v} 
              disabled={!canManageSettings}
            />
          </div>

          {#if config.boostEnabled}
            <div class="space-y-4 animate-in fade-in duration-300">
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="space-y-1.5">
                  <label for="bChannel" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_broadcast_channel()}</label>
                  <SearchableSelect 
                    id="bChannel"
                    bind:value={config.boostChannelId} 
                    options={availableChannels.map(c => ({ id: c.id, name: channelDisplayName(c) }))} 
                    placeholder={m.announcements_select_channel_placeholder()} 
                    disabled={!canManageSettings}
                  />
                </div>
              </div>

              <div class="space-y-1.5">
                <div class="flex items-center justify-between ml-2 mb-1">
                  <label for="bMsg" class="text-xs font-semibold text-on-surface-variant">{m.announcements_boost_content_label()}</label>
                  <button aria-expanded={showBoostPresets}
                    onclick={() => showBoostPresets = !showBoostPresets}
                    class="text-2xs font-bold text-primary/70 hover:text-primary flex items-center gap-1.5 transition-colors"
                    use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                  >
                    <Papicon icon="Sparkles" size={12} />
                    <span>{m.announcements_presets()}</span>
                    <span class="inline-flex transition-transform duration-200 {showBoostPresets ? 'rotate-180' : ''}"><Papicon icon="chevron-down" size={14} /></span>
                  </button>
                </div>
                {#if showBoostPresets}
                  <div class="flex flex-wrap gap-2 pb-2 animate-in fade-in duration-200">
                    {#each boostPresets as preset}
                      <button
                        onclick={() => { config.boostMessage = preset.text; showBoostPresets = false; }}
                        class="text-2xs font-bold px-3 py-1.5 rounded-xl border border-primary/20 bg-primary/5 hover:bg-primary/15 text-primary transition-all flex items-center gap-1.5"
                        use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                      >
                        <Papicon icon={preset.icon} size={12} />
                        {preset.label}
                      </button>
                    {/each}
                  </div>
                {/if}
                <textarea 
                  id="bMsg"
                  bind:value={config.boostMessage} 
                  class="input h-28 resize-none"
                  placeholder={m.announcements_boost_placeholder()}
                  disabled={!canManageSettings}
                ></textarea>
                {#if canManageSettings}
                  <AiAssist task="announcement" context={() => config.boostMessage} onuse={(text) => (config.boostMessage = text)} />
                {/if}
              </div>

              <div class="p-4 rounded-lg bg-surface-container-high/20 border border-outline-variant/5 space-y-3">
                <div class="flex items-center justify-between">
                  <div>
                    <p class="text-sm font-bold">{m.announcements_boost_image_enable()}</p>
                    <p class="text-2xs text-on-surface-variant">{m.announcements_boost_image_desc()}</p>
                  </div>
                  <ToggleSwitch 
                    checked={config.boostImageEnabled} 
                    onToggle={(v: boolean) => config.boostImageEnabled = v} 
                    disabled={!canManageSettings}
                  />
                </div>

                {#if config.boostImageEnabled}
                  <div class="space-y-1.5 pt-2 animate-in fade-in duration-300">
                    <label for="bImgUrl" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_boost_image_url_label()}</label>
                    <input 
                      id="bImgUrl"
                      type="url" 
                      bind:value={config.boostImageUrl} 
                      placeholder="https://example.com/boost-background.png"
                      class="input"
                      disabled={!canManageSettings}
                    />
                    <Button size="sm" icon="edit" onclick={() => openCardEditor('boost')}>{m.wce_open()}</Button>
                  </div>
                {/if}
              </div>

              <AnnouncementPreview time="12:10" text={previewText(config.boostMessage)} card={config.boostImageEnabled ? cardOf('boost') : null} />
            </div>
          {:else}
            <p class="text-xs text-on-surface-variant italic text-center py-6">{m.announcements_boost_disabled()}</p>
          {/if}
        </section>
      {/if}

      <!-- Auto-Roles Tab -->
      {#if activeTab === 'autoroles'}
        <section class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-8 max-w-4xl">

          <!-- Vue d'ensemble : toutes les règles en un coup d'œil -->
          <div class="space-y-3">
            <h3 class="text-lg font-semibold">{m.announcements_autorole_overview_title()}</h3>
            <ul class="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {#each [
                { label: m.announcements_autorole_join_title(), on: !!config.joinRoleId, role: config.joinRoleId },
                { label: m.announcements_autorole_tag_title(), on: config.tagAutoRoleEnabled && !!config.tagAutoRoleId, role: config.tagAutoRoleId },
                { label: m.announcements_autorole_status_title(), on: config.statusScanEnabled, role: config.statusScanRoleId ?? config.tagAutoRoleId },
              ] as rule}
                <li class="rounded-lg border border-outline-variant/15 px-4 py-3">
                  <p class="text-xs text-on-surface-variant">{rule.label}</p>
                  <p class="text-sm font-semibold {rule.on ? 'text-on-surface' : 'text-on-surface-variant'}">
                    {rule.on ? (availableRoles.find((r) => r.id === rule.role)?.name ?? m.announcements_autorole_overview_on()) : m.announcements_autorole_overview_off()}
                  </p>
                </li>
              {/each}
            </ul>
            <p class="text-2xs text-on-surface-variant leading-relaxed">{m.announcements_autorole_overview_limits()}</p>
          </div>

          <!-- Join Auto-role -->
          <div class="space-y-4 border-b border-outline-variant/15 pb-6">
            <h3 class="text-lg font-semibold flex items-center gap-3">
              <Papicon icon="User" size={20} class="text-primary" />
              {m.announcements_autorole_join_title()}
            </h3>
            <p class="text-xs text-on-surface-variant font-medium">{m.announcements_autorole_join_desc()}</p>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div class="space-y-1.5">
                <label for="joinRole" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_autorole_assigned_role()}</label>
                <SearchableSelect 
                  id="joinRole"
                  bind:value={config.joinRoleId} 
                  options={[
                    { id: null, name: m.announcements_autorole_none_disabled() },
                    ...availableRoles.map(r => ({ id: r.id, name: r.name }))
                  ]} 
                  placeholder={m.announcements_autorole_select_role_placeholder()} 
                  disabled={!canManageSettings}
                />
              </div>
            </div>
          </div>

          <!-- Tag Auto-role -->
          <div class="space-y-4 pt-2">
            <div class="flex items-center justify-between">
              <h3 class="text-lg font-semibold flex items-center gap-3">
                <Papicon icon="Bookmark" size={20} class="text-primary" />
                {m.announcements_autorole_tag_title()}
              </h3>
              <ToggleSwitch 
                checked={config.tagAutoRoleEnabled} 
                onToggle={(v: boolean) => config.tagAutoRoleEnabled = v} 
                disabled={!canManageSettings}
              />
            </div>
            <p class="text-xs text-on-surface-variant font-medium">
              {m.announcements_autorole_tag_desc()}
            </p>
            <div class="flex items-start gap-2 p-3 rounded-lg bg-surface-container-high/20 border border-outline-variant/10">
              <span class="text-primary mt-0.5 shrink-0"><Papicon icon="Info" size={14} /></span>
              <p class="text-2xs text-on-surface-variant font-medium leading-relaxed">
                {m.announcements_autorole_tag_info()}
              </p>
            </div>
            
            {#if config.tagAutoRoleEnabled}
              <div class="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 animate-in fade-in duration-300">
                <div class="space-y-1.5">
                  <label for="tagRole" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_autorole_tag_role_label()}</label>
                  <SearchableSelect
                    id="tagRole"
                    bind:value={config.tagAutoRoleId}
                    options={availableRoles.map(r => ({ id: r.id, name: r.name }))}
                    placeholder={m.announcements_autorole_select_role_placeholder()}
                    disabled={!canManageSettings}
                  />
                </div>
              </div>
            {/if}
          </div>

          <!-- Presence Scan Auto-role -->
          <div class="space-y-4 pt-6 border-t border-outline-variant/15">
            <div class="flex items-center justify-between">
              <h3 class="text-lg font-semibold flex items-center gap-3">
                <Papicon icon="search" size={20} class="text-primary" />
                {m.announcements_autorole_status_title()}
              </h3>
              <ToggleSwitch
                checked={config.statusScanEnabled}
                onToggle={(v: boolean) => config.statusScanEnabled = v}
                disabled={!canManageSettings}
              />
            </div>
            <p class="text-xs text-on-surface-variant font-medium">
              {m.announcements_autorole_status_desc()}
            </p>
            <div class="flex items-start gap-2 p-3 rounded-lg bg-surface-container-high/20 border border-outline-variant/10">
              <span class="text-primary mt-0.5 shrink-0"><Papicon icon="Info" size={14} /></span>
              <p class="text-2xs text-on-surface-variant font-medium leading-relaxed">
                {m.announcements_autorole_status_info()}
              </p>
            </div>

            {#if config.statusScanEnabled}
              <div class="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 animate-in fade-in duration-300">
                <div class="space-y-1.5">
                  <label for="statusKeyword" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_autorole_status_keyword_label()}</label>
                  <input
                    id="statusKeyword"
                    type="text"
                    maxlength="100"
                    bind:value={config.statusScanKeyword}
                    placeholder={m.announcements_autorole_status_keyword_placeholder()}
                    class="input"
                    disabled={!canManageSettings}
                  />
                </div>

                <div class="space-y-1.5">
                  <label for="statusScope" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_autorole_status_scope_label()}</label>
                  <select
                    id="statusScope"
                    bind:value={config.statusScanScope}
                    disabled={!canManageSettings}
                    class="input"
                  >
                    <option value="STATUS">{m.announcements_autorole_status_scope_status()}</option>
                    <option value="ACTIVITY">{m.announcements_autorole_status_scope_activity()}</option>
                    <option value="BOTH">{m.announcements_autorole_status_scope_both()}</option>
                  </select>
                </div>

                <div class="space-y-1.5 md:col-span-2">
                  <label for="statusRole" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_autorole_status_role_label()}</label>
                  <SearchableSelect
                    id="statusRole"
                    bind:value={config.statusScanRoleId}
                    options={[
                      { id: null, name: m.announcements_autorole_status_role_same_as_tag() },
                      ...availableRoles.map(r => ({ id: r.id, name: r.name }))
                    ]}
                    placeholder={m.announcements_autorole_select_role_placeholder()}
                    disabled={!canManageSettings}
                  />
                  <p class="text-2xs text-on-surface-variant ml-2">{m.announcements_autorole_status_role_hint()}</p>
                </div>
              </div>
            {/if}
          </div>

          {#if config.tagAutoRoleEnabled || config.statusScanEnabled}
            <InlineFeedback message={rescanState.state.message} error={rescanState.state.error} />
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-6 border-t border-outline-variant/15">
              <p class="text-2xs text-on-surface-variant font-medium leading-relaxed max-w-xl">
                {m.announcements_autorole_rescan_desc()}
              </p>
              <button
                type="button"
                onclick={handleAutoRoleRescan}
                disabled={rescanState.state.loading}
                use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                class="px-4 py-2.5 bg-primary/10 hover:bg-primary/20 text-primary border border-primary/20 text-xs font-bold rounded-lg transition-all inline-flex items-center gap-2 shrink-0 disabled:opacity-50"
              >
                <Papicon icon="refresh" size={14} class={rescanState.state.loading ? 'animate-spin' : ''} />
                {m.announcements_autorole_rescan_button()}
              </button>
            </div>
          {/if}

        </section>
      {/if}

      <!-- Thread d'accueil Tab -->
      {#if activeTab === 'thread'}
        {#if threadLoading}
          <div class="max-w-4xl space-y-6">
            <Skeleton height="220px" radius="1.5rem" />
            <Skeleton height="300px" radius="1.5rem" />
          </div>
        {:else}
          <div class="space-y-8 max-w-4xl animate-in fade-in duration-300">
            <InlineFeedback state={threadActionState} />

            <!-- General settings -->
            <section class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-6">
              <div class="flex items-center justify-between border-b border-outline-variant/15 pb-4">
                <h3 class="text-xl font-semibold flex items-center gap-3">
                  <Papicon icon="chat" size={20} class="text-primary" />
                  {m.announcements_thread_title()}
                </h3>
                <ToggleSwitch
                  checked={threadConfig.enabled}
                  onToggle={(v: boolean) => threadConfig.enabled = v}
                  disabled={!canManageSettings}
                />
              </div>

              <p class="text-xs text-on-surface-variant font-medium">
                {m.announcements_thread_desc()}
              </p>

              {#if threadConfig.enabled}
                <div class="space-y-5 animate-in fade-in duration-300">
                  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div class="space-y-1.5">
                      <label for="threadChannel" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_parent_channel()}</label>
                      <SearchableSelect
                        id="threadChannel"
                        bind:value={threadConfig.channelId}
                        options={availableChannels.map(c => ({ id: c.id, name: channelDisplayName(c) }))}
                        placeholder={m.announcements_select_channel_placeholder()}
                        disabled={!canManageSettings}
                      />
                    </div>
                    <div class="space-y-1.5">
                      <span class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_mode_label()}</span>
                      <div class="inline-flex w-full rounded-lg border border-outline-variant/10 bg-surface-container-high/40 p-1 gap-1">
                        <button aria-pressed={threadConfig.threadMode === 'public'}
                          type="button"
                          onclick={() => threadConfig.threadMode = 'public'}
                          use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                          class="flex-1 px-4 py-2.5 rounded-md text-body-sm font-medium transition-all {threadConfig.threadMode === 'public' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}"
                        >
                          {m.announcements_thread_mode_public()}
                        </button>
                        <button aria-pressed={threadConfig.threadMode === 'private'}
                          type="button"
                          onclick={() => threadConfig.threadMode = 'private'}
                          use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                          class="flex-1 px-4 py-2.5 rounded-md text-body-sm font-medium transition-all {threadConfig.threadMode === 'private' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}"
                        >
                          {m.announcements_thread_mode_private()}
                        </button>
                      </div>
                    </div>
                  </div>

                  <div class="space-y-1.5">
                    <label for="threadNameTemplate" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_name_template_label()}</label>
                    <input
                      id="threadNameTemplate"
                      type="text"
                      bind:value={threadConfig.threadNameTemplate}
                      placeholder={m.bot_welcome_thread_name({ username: '{username}' }, bot())}
                      class="input"
                      disabled={!canManageSettings}
                    />
                  </div>

                  <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div class="space-y-1.5">
                      <label for="autoArchive" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_auto_archive_label()}</label>
                      <select
                        id="autoArchive"
                        bind:value={threadConfig.autoArchiveMinutes}
                        class="w-full bg-surface-container-high/45 border border-field-border rounded-lg px-4 py-3 text-sm text-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        disabled={!canManageSettings}
                      >
                        {#each autoArchiveOptions as opt}
                          <option value={opt.value}>{opt.label}</option>
                        {/each}
                      </select>
                    </div>
                    <div class="flex items-center justify-between p-4 rounded-lg bg-surface-container-high/20 border border-outline-variant/5">
                      <div>
                        <p class="text-sm font-bold">{m.announcements_thread_typing_label()}</p>
                        <p class="text-2xs text-on-surface-variant">{m.announcements_thread_typing_desc()}</p>
                      </div>
                      <ToggleSwitch
                        checked={threadConfig.typingEnabled}
                        onToggle={(v: boolean) => threadConfig.typingEnabled = v}
                        disabled={!canManageSettings}
                      />
                    </div>
                  </div>

                  <div class="p-4 rounded-lg bg-surface-container-high/20 border border-outline-variant/5 space-y-4">
                    <div class="flex items-center justify-between gap-4">
                      <div>
                        <p class="text-sm font-bold">{m.announcements_thread_inactivity_delete_label()}</p>
                        <p class="text-2xs text-on-surface-variant">{m.announcements_thread_inactivity_delete_desc()}</p>
                      </div>
                      <ToggleSwitch
                        checked={threadConfig.inactivityDeleteEnabled}
                        onToggle={(v: boolean) => threadConfig.inactivityDeleteEnabled = v}
                        disabled={!canManageSettings}
                      />
                    </div>
                    {#if threadConfig.inactivityDeleteEnabled}
                      <div class="space-y-1.5">
                        <label for="inactivityDeleteHours" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_inactivity_delete_hours_label()}</label>
                        <input
                          id="inactivityDeleteHours"
                          type="number"
                          min="1"
                          max="720"
                          step="1"
                          bind:value={threadConfig.inactivityDeleteHours}
                          class="input"
                          disabled={!canManageSettings}
                        />
                      </div>
                    {/if}
                  </div>

                  <div class="p-4 rounded-lg bg-surface-container-high/20 border border-outline-variant/5 space-y-4">
                    <h4 class="text-sm font-bold flex items-center gap-2">
                      <Papicon icon="User" size={14} class="text-primary" />
                      {m.announcements_thread_default_persona_title()}
                    </h4>
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div class="space-y-1.5">
                        <label for="webhookName" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_webhook_name_label()}</label>
                        <input
                          id="webhookName"
                          type="text"
                          bind:value={threadConfig.webhookName}
                          placeholder="Kotbo"
                          class="input"
                          disabled={!canManageSettings}
                        />
                      </div>
                      <div class="space-y-1.5">
                        <label for="webhookAvatar" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_webhook_avatar_label()}</label>
                        <input
                          id="webhookAvatar"
                          type="url"
                          bind:value={threadConfig.webhookAvatarUrl}
                          placeholder="https://example.com/avatar.png"
                          class="input"
                          disabled={!canManageSettings}
                        />
                      </div>
                    </div>
                    <p class="text-2xs text-on-surface-variant">{m.announcements_thread_persona_override_note()}</p>
                  </div>

                  <!-- Final menu embed -->
                  <div class="pt-4 border-t border-outline-variant/10 space-y-4">
                    <div class="flex items-center justify-between">
                      <h4 class="text-sm font-bold flex items-center gap-2">
                        <Papicon icon="menu" size={14} class="text-primary" />
                        {m.announcements_thread_final_menu_title()}
                      </h4>
                      <ToggleSwitch
                        checked={threadConfig.menuEnabled}
                        onToggle={(v: boolean) => threadConfig.menuEnabled = v}
                        disabled={!canManageSettings}
                      />
                    </div>

                    {#if threadConfig.menuEnabled}
                      <div class="space-y-4 animate-in fade-in duration-300">
                        <div class="space-y-1.5">
                          <span class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_menu_style_label()}</span>
                          <div class="inline-flex w-full rounded-lg border border-outline-variant/10 bg-surface-container-high/40 p-1 gap-1">
                            <button aria-pressed={threadConfig.menuStyle === 'buttons'}
                              type="button"
                              onclick={() => threadConfig.menuStyle = 'buttons'}
                              use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                              class="flex-1 px-4 py-2.5 rounded-md text-body-sm font-medium transition-all {threadConfig.menuStyle === 'buttons' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}"
                            >
                              {m.announcements_thread_menu_style_buttons()}
                            </button>
                            <button aria-pressed={threadConfig.menuStyle === 'select'}
                              type="button"
                              onclick={() => threadConfig.menuStyle = 'select'}
                              use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                              class="flex-1 px-4 py-2.5 rounded-md text-body-sm font-medium transition-all {threadConfig.menuStyle === 'select' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}"
                            >
                              {m.announcements_thread_menu_style_select()}
                            </button>
                          </div>
                        </div>

                        {#if threadConfig.menuStyle === 'select'}
                          <div class="space-y-1.5 animate-in fade-in duration-200">
                            <label for="menuPlaceholder" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_placeholder_label()}</label>
                            <input
                              id="menuPlaceholder"
                              type="text"
                              bind:value={threadConfig.menuPlaceholder}
                              placeholder={m.announcements_thread_placeholder_default()}
                              class="input"
                              disabled={!canManageSettings}
                            />
                          </div>
                        {/if}

                        <div class="space-y-1.5">
                          <label for="menuEmbedTitle" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_embed_title_label()}</label>
                          <input
                            id="menuEmbedTitle"
                            type="text"
                            bind:value={threadConfig.embedTitle}
                            placeholder={m.bot_welcome_embed_title({ server: '{server}' }, bot())}
                            class="input"
                            disabled={!canManageSettings}
                          />
                        </div>

                        <div class="space-y-1.5">
                          <label for="menuEmbedDesc" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_embed_desc_label()}</label>
                          <textarea
                            id="menuEmbedDesc"
                            bind:value={threadConfig.embedDescription}
                            class="input h-24 resize-none"
                            disabled={!canManageSettings}
                          ></textarea>
                        </div>

                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div class="space-y-1.5">
                            <label for="menuEmbedColor" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_embed_color_label()}</label>
                            <div class="flex gap-2">
                              <FormColorPicker id="menuEmbedColor" compact bind:value={threadConfig.embedColor} disabled={!canManageSettings} />
                              <input aria-label={m.a11y_hex_color()}
                                type="text"
                                bind:value={threadConfig.embedColor}
                                placeholder="#5865F2"
                                class="flex-1 bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary font-mono"
                                disabled={!canManageSettings}
                              />
                            </div>
                          </div>
                          <div class="space-y-1.5">
                            <label for="menuEmbedImg" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_embed_image_label()}</label>
                            <input
                              id="menuEmbedImg"
                              type="url"
                              bind:value={threadConfig.embedImageUrl}
                              placeholder="https://example.com/banner.png"
                              class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              disabled={!canManageSettings}
                            />
                          </div>
                        </div>
                        <div class="space-y-1.5">
                          <label for="menuEmbedThumb" class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_embed_thumb_label()}</label>
                          <input
                            id="menuEmbedThumb"
                            type="url"
                            bind:value={threadConfig.embedThumbnailUrl}
                            placeholder="https://example.com/thumb.png"
                            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            disabled={!canManageSettings}
                          />
                        </div>

                        <!-- Preview -->
                        <div class="space-y-1.5">
                          <span class="text-xs font-semibold text-on-surface-variant ml-2">{m.announcements_thread_embed_preview_label()}</span>
                          <DiscordScope class="thread-menu-preview" entities={threadPreview.entities}>
                            <MessageFrame>
                              {#snippet avatar()}<Avatar author={threadBotAuthor} />{/snippet}
                              {#snippet header()}<MessageHeader author={threadBotAuthor} timestamp={threadPreviewTimestamp} />{/snippet}
                              <Embed embed={threadPreview.embed} />
                              {#if threadConfig.menuStyle === 'buttons'}
                                {#each threadPreview.buttonRows as row, rowIndex (rowIndex)}
                                  <ActionRow>
                                    {#each row as page (page.localId)}
                                      {@const label = page.label || m.announcements_thread_nameless_page()}
                                      {#if page.actionType === 'LINK'}
                                        {@const href = page.linkMode === 'channel' && page.linkChannelId
                                          ? discordChannelLink(page.linkChannelId)
                                          : (page.linkUrl || 'https://discord.com')}
                                        {#if page.emoji}
                                          {#snippet emoji()}<Markdown inline content={page.emoji} />{/snippet}
                                          <LinkButton {label} url={href} {emoji} />
                                        {:else}
                                          <LinkButton {label} url={href} />
                                        {/if}
                                      {:else}
                                        {@const variant = page.actionType === 'ROLE' ? 'success' : 'secondary'}
                                        {#if page.emoji}
                                          {#snippet emoji()}<Markdown inline content={page.emoji} />{/snippet}
                                          <DiscordButton {label} {variant} {emoji} />
                                        {:else}
                                          <DiscordButton {label} {variant} />
                                        {/if}
                                      {/if}
                                    {/each}
                                  </ActionRow>
                                {/each}
                              {:else}
                                <ActionRow>
                                  <SelectMenu menu={threadPreview.selectMenu} />
                                </ActionRow>
                              {/if}
                            </MessageFrame>
                          </DiscordScope>
                        </div>
                      </div>
                    {/if}
                  </div>
                </div>
              {/if}
            </section>

            <!-- Steps builder -->
            <section class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-6">
              <div class="flex items-center justify-between border-b border-outline-variant/15 pb-4">
                <div>
                  <h3 class="text-xl font-semibold flex items-center gap-3">
                    <Papicon icon="List" size={20} class="text-primary" />
                    {m.announcements_thread_sequence_title()}
                  </h3>
                  <p class="text-xs text-on-surface-variant font-medium mt-1">{m.announcements_thread_sequence_desc()} {threadSteps.length}/{MAX_THREAD_STEPS}</p>
                </div>
                <ActionButton
                  onClick={addStep}
                  variant="muted"
                  icon="Plus"
                  label={m.common_add()}
                  disabled={!canManageSettings || threadSteps.length >= MAX_THREAD_STEPS}
                  className="px-5 py-2.5 rounded-xl"
                />
              </div>

              {#if threadSteps.length === 0}
                <p class="text-xs text-on-surface-variant italic text-center py-6">{m.announcements_thread_sequence_empty()}</p>
              {:else}
                <div class="space-y-4">
                  {#each threadSteps as step, index (step.localId)}
                    <div class="p-5 rounded-lg bg-surface-container-high/20 border border-outline-variant/10 space-y-3">
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-semibold text-on-surface-variant">{m.announcements_thread_message_num({ n: index + 1 })}</span>
                        <div class="flex items-center gap-1">
                          <button type="button" onclick={() => moveStep(index, -1)} disabled={index === 0} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="p-2 rounded-lg hover:bg-surface-container-high text-on-surface-variant disabled:opacity-30 transition-all" title={m.announcements_move_up()}>
                            <Papicon icon="ArrowUp" size={14} />
                          </button>
                          <button type="button" onclick={() => moveStep(index, 1)} disabled={index === threadSteps.length - 1} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="p-2 rounded-lg hover:bg-surface-container-high text-on-surface-variant disabled:opacity-30 transition-all" title={m.announcements_move_down()}>
                            <Papicon icon="ArrowDown" size={14} />
                          </button>
                          <button type="button" onclick={() => removeStep(index)} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="p-2 rounded-lg hover:bg-error-container/20 hover:text-error text-on-surface-variant transition-all" title={m.common_delete()}>
                            <Papicon icon="Trash" size={14} />
                          </button>
                        </div>
                      </div>

                      <textarea aria-label={m.announcements_thread_message_content_placeholder()}
                        bind:value={step.content}
                        placeholder={m.announcements_thread_message_content_placeholder()}
                        maxlength="2000"
                        class="input h-20 resize-none"
                        disabled={!canManageSettings}
                      ></textarea>

                      <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div class="space-y-1">
                          <label for="step-name-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_step_name_label()}</label>
                          <input
                            id="step-name-{index}"
                            type="text"
                            bind:value={step.name}
                            placeholder={threadConfig.webhookName || 'Kotbo'}
                            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            disabled={!canManageSettings}
                          />
                        </div>
                        <div class="space-y-1">
                          <label for="step-avatar-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_step_avatar_label()}</label>
                          <input
                            id="step-avatar-{index}"
                            type="url"
                            bind:value={step.avatarUrl}
                            placeholder="https://..."
                            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            disabled={!canManageSettings}
                          />
                        </div>
                        <div class="space-y-1">
                          <label for="step-delay-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_step_delay_label()}</label>
                          <input
                            id="step-delay-{index}"
                            type="number"
                            min="250"
                            max="120000"
                            step="250"
                            bind:value={step.delayMs}
                            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            disabled={!canManageSettings}
                          />
                        </div>
                      </div>

                      {#if roleMenus.length > 0 || step.roleMenuId}
                        <div class="space-y-1">
                          <label for="step-role-menu-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_step_role_menu_label()}</label>
                          <select
                            id="step-role-menu-{index}"
                            bind:value={step.roleMenuId}
                            aria-describedby="step-role-menu-hint-{index}"
                            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            disabled={!canManageSettings}
                          >
                            <option value={null}>{m.announcements_thread_step_role_menu_none()}</option>
                            {#each roleMenus as menu (menu.id)}
                              <option value={menu.id}>{menu.title}</option>
                            {/each}
                            {#if step.roleMenuId && !roleMenus.some((menu) => menu.id === step.roleMenuId)}
                              <option value={step.roleMenuId}>{m.announcements_thread_step_role_menu_deleted()}</option>
                            {/if}
                          </select>
                          <p id="step-role-menu-hint-{index}" class="text-2xs text-on-surface-variant ml-1">{m.announcements_thread_step_role_menu_hint()}</p>
                        </div>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </section>

            <!-- Menu pages builder -->
            <section class="bg-surface-container-low/30 border border-outline-variant/10 p-8 rounded-xl space-y-6">
              <div class="flex items-center justify-between border-b border-outline-variant/15 pb-4">
                <div>
                  <h3 class="text-xl font-semibold flex items-center gap-3">
                    <Papicon icon="menu" size={20} class="text-primary" />
                    {m.announcements_thread_pages_title()}
                  </h3>
                  <p class="text-xs text-on-surface-variant font-medium mt-1">{m.announcements_thread_pages_desc()} {threadPages.length}/{MAX_MENU_PAGES}</p>
                </div>
                <ActionButton
                  onClick={addPage}
                  variant="muted"
                  icon="Plus"
                  label={m.common_add()}
                  disabled={!canManageSettings || threadPages.length >= MAX_MENU_PAGES}
                  className="px-5 py-2.5 rounded-xl"
                />
              </div>

              {#if threadPages.length === 0}
                <p class="text-xs text-on-surface-variant italic text-center py-6">{m.announcements_thread_pages_empty()}</p>
              {:else}
                <div class="space-y-4">
                  {#each threadPages as page, index (page.localId)}
                    <div class="p-5 rounded-lg bg-surface-container-high/20 border border-outline-variant/10 space-y-3">
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-semibold text-on-surface-variant">{m.announcements_thread_page_num({ n: index + 1 })}</span>
                        <div class="flex items-center gap-1">
                          <button type="button" onclick={() => movePage(index, -1)} disabled={index === 0} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="p-2 rounded-lg hover:bg-surface-container-high text-on-surface-variant disabled:opacity-30 transition-all" title={m.announcements_move_up()}>
                            <Papicon icon="ArrowUp" size={14} />
                          </button>
                          <button type="button" onclick={() => movePage(index, 1)} disabled={index === threadPages.length - 1} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="p-2 rounded-lg hover:bg-surface-container-high text-on-surface-variant disabled:opacity-30 transition-all" title={m.announcements_move_down()}>
                            <Papicon icon="ArrowDown" size={14} />
                          </button>
                          <button type="button" onclick={() => removePage(index)} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="p-2 rounded-lg hover:bg-error-container/20 hover:text-error text-on-surface-variant transition-all" title={m.common_delete()}>
                            <Papicon icon="Trash" size={14} />
                          </button>
                        </div>
                      </div>

                      <div class="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] gap-3">
                        <div class="space-y-1">
                          <label for="page-label-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_page_label()}</label>
                          <input
                            id="page-label-{index}"
                            type="text"
                            bind:value={page.label}
                            maxlength="80"
                            placeholder={m.announcements_thread_page_label_placeholder()}
                            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            disabled={!canManageSettings}
                          />
                        </div>
                        <div class="space-y-1">
                          <span class="text-xs font-semibold text-on-surface-variant ml-1 block">{m.announcements_thread_page_emoji()}</span>
                          <EmojiPicker bind:value={page.emoji} disabled={!canManageSettings} />
                        </div>
                        <div class="space-y-1">
                          <label for="page-summary-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_page_summary()}</label>
                          <input
                            id="page-summary-{index}"
                            type="text"
                            bind:value={page.summary}
                            maxlength="100"
                            placeholder={m.announcements_thread_page_summary_placeholder()}
                            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            disabled={!canManageSettings}
                          />
                        </div>
                      </div>

                      <div class="space-y-1.5">
                        <span class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_page_action()}</span>
                        <div class="inline-flex w-full rounded-lg border border-outline-variant/10 bg-surface-container-high/40 p-1 gap-1">
                          <button aria-pressed={page.actionType === 'EMBED'}
                            type="button"
                            onclick={() => page.actionType = 'EMBED'}
                            use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                            class="flex-1 px-3 py-2 rounded-md text-xs font-medium transition-all {page.actionType === 'EMBED' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}"
                          >
                            {m.announcements_thread_action_embed()}
                          </button>
                          <button aria-pressed={page.actionType === 'ROLE'}
                            type="button"
                            onclick={() => page.actionType = 'ROLE'}
                            use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                            class="flex-1 px-3 py-2 rounded-md text-xs font-medium transition-all {page.actionType === 'ROLE' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}"
                          >
                            {m.announcements_thread_action_role()}
                          </button>
                          <button aria-pressed={page.actionType === 'LINK'}
                            type="button"
                            onclick={() => page.actionType = 'LINK'}
                            use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''}
                            class="flex-1 px-3 py-2 rounded-md text-xs font-medium transition-all {page.actionType === 'LINK' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}"
                          >
                            {m.announcements_thread_action_link()}
                          </button>
                        </div>
                      </div>

                      {#if page.actionType === 'EMBED'}
                        <div class="space-y-3 animate-in fade-in duration-200">
                          <div class="space-y-1">
                            <label for="page-embed-title-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_embed_title_label()}</label>
                            <input
                              id="page-embed-title-{index}"
                              type="text"
                              bind:value={page.embedTitle}
                              placeholder={m.announcements_thread_page_embed_title_ph()}
                              class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              disabled={!canManageSettings}
                            />
                          </div>
                          <div class="space-y-1">
                            <label for="page-embed-desc-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_page_embed_desc()}</label>
                            <textarea
                              id="page-embed-desc-{index}"
                              bind:value={page.embedDescription}
                              class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary h-20 resize-none"
                              disabled={!canManageSettings}
                            ></textarea>
                          </div>
 
                          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                            <div class="space-y-1">
                              <span class="text-xs font-semibold text-on-surface-variant ml-1 block">{m.announcements_thread_embed_color_label()}</span>
                              <div class="flex gap-2">
                                <FormColorPicker compact bind:value={page.embedColor} disabled={!canManageSettings} ariaLabel={m.announcements_thread_embed_color_label()} />
                                <input type="text" bind:value={page.embedColor} placeholder="#5865F2" class="flex-1 bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary font-mono" disabled={!canManageSettings} aria-label={m.announcements_thread_embed_color_label()} />
                              </div>
                            </div>
                            <div class="space-y-1">
                              <label for="page-embed-image-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_embed_image_label()}</label>
                              <input id="page-embed-image-{index}" type="url" bind:value={page.embedImageUrl} placeholder="https://..." class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" disabled={!canManageSettings} />
                            </div>
                            <div class="space-y-1">
                              <label for="page-embed-thumbnail-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_thread_embed_thumb_label()}</label>
                              <input id="page-embed-thumbnail-{index}" type="url" bind:value={page.embedThumbnailUrl} placeholder="https://..." class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary" disabled={!canManageSettings} />
                            </div>
                          </div>
                        </div>
                      {:else if page.actionType === 'ROLE'}
                        <div class="space-y-3 animate-in fade-in duration-200">
                          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div class="space-y-1">
                              <span class="text-xs font-semibold text-on-surface-variant ml-1 block">{m.announcements_thread_page_role_label()}</span>
                              <SearchableSelect
                                bind:value={page.roleId}
                                options={availableRoles.map(r => ({ id: r.id, name: `@${r.name}` }))}
                                placeholder={m.announcements_autorole_select_role_placeholder()}
                                disabled={!canManageSettings}
                              />
                            </div>
                            <div class="space-y-1">
                              <span class="text-xs font-semibold text-on-surface-variant ml-1 block">{m.announcements_thread_page_role_behavior()}</span>
                              <div class="grid grid-cols-2 sm:grid-cols-4 w-full rounded-lg border border-outline-variant/10 bg-surface-container-high/40 p-1 gap-1">
                                <button aria-pressed={page.roleAction === 'ADD'} type="button" onclick={() => page.roleAction = 'ADD'} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="flex-1 px-2 py-2 rounded-md text-xs font-medium transition-all {page.roleAction === 'ADD' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}">{m.announcements_role_action_add()}</button>
                                <button aria-pressed={page.roleAction === 'REMOVE'} type="button" onclick={() => page.roleAction = 'REMOVE'} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="flex-1 px-2 py-2 rounded-md text-xs font-medium transition-all {page.roleAction === 'REMOVE' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}">{m.announcements_role_action_remove()}</button>
                                <button aria-pressed={page.roleAction === 'TOGGLE'} type="button" onclick={() => page.roleAction = 'TOGGLE'} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="flex-1 px-2 py-2 rounded-md text-xs font-medium transition-all {page.roleAction === 'TOGGLE' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}">{m.announcements_role_action_toggle()}</button>
                                <button aria-pressed={page.roleAction === 'EXCLUSIVE'} type="button" onclick={() => page.roleAction = 'EXCLUSIVE'} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="flex-1 px-2 py-2 rounded-md text-xs font-medium transition-all {page.roleAction === 'EXCLUSIVE' ? 'bg-amber-700 text-white' : 'text-on-surface-variant hover:text-on-surface'}">{m.announcements_role_action_exclusive()}</button>
                              </div>
                            </div>
                          </div>
                          {#if page.roleAction === 'EXCLUSIVE'}
                            {@const groupMembers = exclusiveGroupMembers(page)}
                            <div class="rounded-lg border border-warning/20 bg-warning/5 p-4 space-y-3">
                              <div class="space-y-1">
                                <label for="page-role-group-{index}" class="text-xs font-semibold text-warning ml-1">{m.announcements_role_exclusive_group_label()}</label>
                                <input
                                  id="page-role-group-{index}"
                                  type="text"
                                  bind:value={page.roleGroup}
                                  list="exclusive-role-groups-{index}"
                                  maxlength="64"
                                  placeholder={m.announcements_role_exclusive_group_ph()}
                                  class="w-full bg-surface-container-high/50 border border-warning/20 rounded-lg px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-warning/25"
                                  disabled={!canManageSettings}
                                />
                                <datalist id="exclusive-role-groups-{index}">
                                  {#each exclusiveGroupNames(page) as groupName}
                                    <option value={groupName}></option>
                                  {/each}
                                </datalist>
                              </div>
                              <div class="flex flex-wrap items-center gap-2">
                                <span class="text-2xs font-semibold text-on-surface-variant">{m.announcements_role_linked_choices()}</span>
                                {#if groupMembers.length > 0}
                                  {#each groupMembers as memberPage}
                                    <span class="rounded-md border border-warning/15 bg-warning/10 px-2 py-1 text-2xs font-semibold text-on-warning-container">
                                      {memberPage.label || m.announcements_thread_nameless_page()}
                                    </span>
                                  {/each}
                                {:else}
                                  <span class="text-2xs text-on-surface-variant italic">{m.announcements_role_enter_group_name()}</span>
                                {/if}
                              </div>
                              {#if normalizeRoleGroupName(page.roleGroup) && groupMembers.length < 2}
                                <p class="text-2xs text-warning">{m.announcements_role_exclusive_warning()}</p>
                              {:else if groupMembers.length >= 2}
                                <p class="text-2xs text-on-surface-variant">{m.announcements_role_exclusive_info()}</p>
                              {/if}
                            </div>
                          {:else}
                            <p class="text-2xs text-on-surface-variant">{m.announcements_role_toggle_info()}</p>
                          {/if}
                        </div>
                      {:else if page.actionType === 'LINK'}
                        <div class="space-y-3 animate-in fade-in duration-200">
                          <div class="inline-flex w-full rounded-lg border border-outline-variant/10 bg-surface-container-high/40 p-1 gap-1">
                            <button aria-pressed={page.linkMode === 'channel'} type="button" onclick={() => page.linkMode = 'channel'} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="flex-1 px-3 py-2 rounded-md text-xs font-medium transition-all {page.linkMode === 'channel' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}" aria-label={m.announcements_link_server_channel()}>{m.announcements_link_server_channel()}</button>
                            <button aria-pressed={page.linkMode === 'url'} type="button" onclick={() => page.linkMode = 'url'} use:explainDisabled={(!canManageSettings) ? m.common_reason_no_permission() : ''} class="flex-1 px-3 py-2 rounded-md text-xs font-medium transition-all {page.linkMode === 'url' ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:text-on-surface'}" aria-label={m.announcements_link_external_url()}>{m.announcements_link_external_url()}</button>
                          </div>
                          {#if page.linkMode === 'channel'}
                            <div class="space-y-1">
                              <span class="text-xs font-semibold text-on-surface-variant ml-1 block">{m.announcements_channel_label()}</span>
                              <SearchableSelect
                                bind:value={page.linkChannelId}
                                options={availableChannels.map(c => ({ id: c.id, name: channelDisplayName(c) }))}
                                placeholder={m.announcements_select_channel_placeholder()}
                                disabled={!canManageSettings}
                              />
                            </div>
                          {:else}
                            <div class="space-y-1">
                              <label for="page-link-url-{index}" class="text-xs font-semibold text-on-surface-variant ml-1">{m.announcements_link_external_url()}</label>
                              <input
                                id="page-link-url-{index}"
                                type="url"
                                bind:value={page.linkUrl}
                                placeholder="https://example.com"
                                class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                disabled={!canManageSettings}
                              />
                            </div>
                          {/if}
                          <p class="text-2xs text-on-surface-variant">{m.announcements_link_note()}</p>
                        </div>
                      {/if}
                    </div>
                  {/each}
                </div>
              {/if}
            </section>
          </div>
        {/if}
      {/if}

    </div>
  {/if}
</ModulePage>

<style>
  :global(.arcscord-discord-ui.thread-menu-preview) {
    border-radius: 0.75rem;
    padding: 0.5rem 0;
  }
</style>
