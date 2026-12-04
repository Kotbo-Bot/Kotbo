<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import {
    BIRTHDAY_EXTRA_MESSAGES_MAX,
    BIRTHDAY_GIFT_MAX,
    BIRTHDAY_MESSAGE_MAX,
    BIRTHDAY_UPCOMING_DAYS,
    DEFAULT_BIRTHDAY_SETTINGS,
    type BirthdaySettings,
  } from '@kotbo/shared';
  import {
    createBirthdayRole,
    fetchBirthdaysData,
    fetchDiscordChannels,
    postBirthdayPanel,
    sendBirthdayTest,
    updateBirthdayConfig,
    type BirthdaysData,
  } from '../lib/api';
  import { toast } from '../lib/stores/toast.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import UserDisplay from '../lib/components/UserDisplay.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import MacroTextField from '../lib/components/MacroTextField.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import FormColorPicker from '../lib/components/FormColorPicker.svelte';
  import BarChart from '../lib/components/BarChart.svelte';
  import BirthdayPreview from '../lib/components/BirthdayPreview.svelte';
  import Modal from '../lib/components/Modal.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import Field from '../lib/components/ui/Field.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import { StatTile } from '../lib/components/ui';
  import Tabs, { type TabItem } from '../lib/components/ui/Tabs.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import type { MacroOption } from '../lib/macros';
  import { fillBirthdayTemplate } from '../lib/birthdayPreview';

  /** Couleur proposée tant que le serveur n'en a pas choisi, celle du calendrier côté bot. */
  const DEFAULT_EMBED_COLOR = '#F47FFF';

  /**
   * État du formulaire : les textes s'y écrivent `''` plutôt que `null`, pour
   * se lier aux champs. `toSettings` les rend au format de l'API.
   */
  type BirthdayForm = Omit<BirthdaySettings, 'message' | 'groupMessage' | 'imageUrl' | 'embedColor' | 'channelId' | 'roleId' | 'reminderChannelId' | 'calendarChannelId' | 'giftRoleId' | 'giftItemId'> & {
    giftRoleId: string;
    giftItemId: string;
    channelId: string;
    roleId: string;
    reminderChannelId: string;
    calendarChannelId: string;
    message: string;
    groupMessage: string;
    imageUrl: string;
    embedColor: string;
  };

  function toForm(source: BirthdaySettings): BirthdayForm {
    return {
      ...source,
      channelId: source.channelId ?? '',
      roleId: source.roleId ?? '',
      giftRoleId: source.giftRoleId ?? '',
      giftItemId: source.giftItemId ?? '',
      reminderChannelId: source.reminderChannelId ?? '',
      calendarChannelId: source.calendarChannelId ?? '',
      message: source.message ?? '',
      groupMessage: source.groupMessage ?? '',
      imageUrl: source.imageUrl ?? '',
      embedColor: source.embedColor ?? DEFAULT_EMBED_COLOR,
      extraMessages: [...source.extraMessages],
    };
  }

  const gift = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0);

  function toSettings(form: BirthdayForm): BirthdaySettings {
    return {
      channelId: form.channelId || null,
      roleId: form.roleId || null,
      message: form.message.trim() || null,
      extraMessages: form.extraMessages.map((text) => text.trim()).filter(Boolean),
      groupMessage: form.groupMessage.trim() || null,
      announceHour: form.announceHour,
      embedEnabled: form.embedEnabled,
      embedColor: form.embedColor || null,
      imageUrl: form.imageUrl.trim() || null,
      wishButton: form.wishButton,
      reminderChannelId: form.reminderChannelId || null,
      calendarChannelId: form.calendarChannelId || null,
      giftCoins: gift(form.giftCoins),
      giftXp: gift(form.giftXp),
      giftRoleId: form.giftRoleId || null,
      giftItemId: form.giftItemId || null,
      memberGifts: form.memberGifts,
    };
  }

  let loading = $state(true);
  let data = $state<BirthdaysData | null>(null);
  let savedForm = $state<BirthdayForm>(toForm(DEFAULT_BIRTHDAY_SETTINGS));
  let form = $state<BirthdayForm>(toForm(DEFAULT_BIRTHDAY_SETTINGS));
  let textChannels = $state<Array<{ id: string; name: string }>>([]);
  let creatingRole = $state(false);
  let sendingTest = $state(false);
  let panelChannelId = $state('');
  let panelText = $state('');
  let postingPanel = $state(false);

  const memberMacros: MacroOption[] = [
    { token: '{user}', get label() { return m.bdy_var_user(); } },
    { token: '{nom}', get label() { return m.bdy_var_name(); } },
    { token: '{serveur}', get label() { return m.bdy_var_server(); } },
  ];
  const groupMacros: MacroOption[] = [
    { token: '{users}', get label() { return m.bdy_var_users(); } },
    { token: '{serveur}', get label() { return m.bdy_var_server(); } },
  ];

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.birthdays?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  const configDirty = $derived(JSON.stringify(toSettings(form)) !== JSON.stringify(toSettings(savedForm)));

  type Tab = 'overview' | 'announcement' | 'rewards' | 'members';
  let activeTab = $state<Tab>('overview');

  /** Champs réglés par chaque onglet, pour signaler celui qui a changé. */
  const TAB_FIELDS: Record<Exclude<Tab, 'overview'>, Array<keyof BirthdaySettings>> = {
    announcement: ['channelId', 'announceHour', 'message', 'extraMessages', 'groupMessage', 'embedEnabled', 'embedColor', 'imageUrl', 'wishButton'],
    rewards: ['roleId', 'giftCoins', 'giftXp', 'giftRoleId', 'giftItemId', 'memberGifts'],
    members: ['calendarChannelId', 'reminderChannelId'],
  };

  function tabDirty(tab: Exclude<Tab, 'overview'>): boolean {
    const current = toSettings(form);
    const saved = toSettings(savedForm);
    return TAB_FIELDS[tab].some((field) => JSON.stringify(current[field]) !== JSON.stringify(saved[field]));
  }

  /** Sur grand écran, l'état du module reste à côté du contenu ; sinon il s'ouvre en fenêtre. */
  const wide = new MediaQuery('min-width: 64rem');
  let statusOpen = $state(false);

  const tooLong = (text: string) => text.trim().length > BIRTHDAY_MESSAGE_MAX;
  const messagesValid = $derived(![form.message, form.groupMessage, ...form.extraMessages].some(tooLong));
  const imageValid = $derived(!form.imageUrl.trim() || form.imageUrl.trim().startsWith('https://'));
  const formValid = $derived(messagesValid && imageValid);

  const tabItems = $derived<TabItem[]>([
    { id: 'overview', label: m.bdy_tab_overview(), icon: 'Gift' },
    {
      id: 'announcement',
      label: m.bdy_tab_announcement(),
      icon: 'Megaphone',
      badge: !formValid ? m.bdy_tab_to_fix() : tabDirty('announcement') ? m.bdy_tab_modified() : undefined,
    },
    { id: 'rewards', label: m.bdy_tab_rewards(), icon: 'Award', badge: tabDirty('rewards') ? m.bdy_tab_modified() : undefined },
    { id: 'members', label: m.bdy_tab_members(), icon: 'Calendar', badge: tabDirty('members') ? m.bdy_tab_modified() : undefined },
  ]);

  /** @everyone porte l'id du serveur : il n'a rien à faire comme rôle d'anniversaire. */
  const assignableRoles = $derived(
    (dashboardStore.state.discordRoles || []).filter((role: { id: string }) => role.id !== authStore.selectedGuildId)
  );

  const channelOptions = $derived(textChannels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })));
  const optionalChannels = (none: string) => [{ id: '', name: none }, ...channelOptions];

  // L'état du module montre ce qui tourne sur Discord, donc la configuration
  // enregistrée : un salon choisi mais pas encore enregistré n'y figure pas.
  function channelName(channelId: string | null, none: string): string {
    if (!channelId) return none;
    return channelOptions.find((channel) => channel.id === channelId)?.name ?? m.bdy_channel_gone();
  }

  function roleName(roleId: string | null): string {
    if (!roleId) return m.bdy_role_none();
    const role = assignableRoles.find((entry: { id: string }) => entry.id === roleId) as { name: string } | undefined;
    return role ? `@${role.name}` : m.bdy_role_gone();
  }

  function giftSummary(config: BirthdaySettings): string {
    if (config.giftCoins === 0 && config.giftXp === 0) return m.bdy_gift_none();
    return m.bdy_gift_summary({ coins: config.giftCoins, xp: config.giftXp });
  }

  const hourFormat = $derived(new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }));
  const hourLabel = (hour: number) => hourFormat.format(new Date(Date.UTC(2000, 0, 1, hour)));

  /** Le sélecteur d'heure du navigateur, limité aux heures pleines : le bot annonce à l'heure pile. */
  const announceTime = $derived(`${String(form.announceHour).padStart(2, '0')}:00`);
  function setAnnounceTime(value: string) {
    const hour = Number.parseInt(value.split(':')[0] ?? '', 10);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) form.announceHour = hour;
  }

  // ── Aperçu ───────────────────────────────────────────────────────────────
  const sample = $derived({
    user: `@${authStore.user?.username ?? m.bdy_preview_member()}`,
    name: authStore.user?.username ?? m.bdy_preview_member(),
    server: authStore.currentGuild?.name ?? m.bdy_preview_server(),
    users: m.bdy_preview_users({ user: `@${authStore.user?.username ?? m.bdy_preview_member()}` }),
  });
  let previewGroup = $state(false);
  /** Comme le bot : sans message principal, un message de rechange passe avant le texte par défaut. */
  const previewTemplate = $derived(form.message.trim() ? form.message : form.extraMessages.find((text) => text.trim()) ?? '');
  const previewText = $derived(previewGroup
    ? fillBirthdayTemplate(form.groupMessage, m.bdy_default_group(), sample)
    : fillBirthdayTemplate(previewTemplate, m.bdy_default_message(), sample));

  const signupChart = $derived((data?.stats.signups ?? []).map((entry) => ({
    label: new Intl.DateTimeFormat(dateLocale(), { month: 'short', timeZone: 'UTC' }).format(new Date(`${entry.month}-01T00:00:00Z`)),
    value: entry.count,
  })));
  const shareOfMembers = $derived(
    data?.memberCount
      ? new Intl.NumberFormat(dateLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(data.total / data.memberCount)
      : '-',
  );

  function formatDate(day: number, month: number): string {
    return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2000, month - 1, day)));
  }

  function whenLabel(inDays: number): string {
    return inDays === 0 ? m.bdy_today() : m.bdy_in_days({ days: inDays });
  }

  function applyConfig(next: BirthdaySettings) {
    savedForm = toForm(next);
    form = toForm(next);
  }

  async function load() {
    const result = await fetchBirthdaysData();
    if (result) {
      data = result;
      applyConfig(result.config);
    } else {
      toast.error(m.bdy_load_error());
    }
    loading = false;
  }

  function addExtraMessage() {
    if (form.extraMessages.length < BIRTHDAY_EXTRA_MESSAGES_MAX) form.extraMessages = [...form.extraMessages, ''];
  }

  function removeExtraMessage(index: number) {
    form.extraMessages = form.extraMessages.filter((_, position) => position !== index);
  }

  /**
   * Crée un rôle que le bot peut donner et l'enregistre aussitôt côté serveur.
   * Seul le rôle est repris : le reste du formulaire, en cours de saisie et pas
   * encore enregistré, ne doit pas disparaître sous le clic.
   */
  async function createRole() {
    creatingRole = true;
    try {
      const result = await createBirthdayRole();
      if (!result) return;
      // La liste des rôles d'abord : le sélecteur pointerait sinon sur un rôle
      // qu'il ne connaît pas encore et afficherait son identifiant brut.
      await dashboardStore.refresh();
      savedForm.roleId = result.config.roleId ?? '';
      form.roleId = result.config.roleId ?? '';
      if (data) data = { ...data, roleManageable: result.roleManageable };
    } finally {
      creatingRole = false;
    }
  }

  /** Essai avec les réglages du formulaire, même non enregistrés. */
  async function sendTest() {
    if (!formValid) return;
    sendingTest = true;
    try {
      await sendBirthdayTest(toSettings(form));
    } finally {
      sendingTest = false;
    }
  }

  async function postPanel() {
    if (!panelChannelId) return;
    postingPanel = true;
    try {
      const result = await postBirthdayPanel({ channelId: panelChannelId, text: panelText.trim() || undefined });
      if (result) panelText = '';
    } finally {
      postingPanel = false;
    }
  }

  /** Appelé par la barre « Modifications non enregistrées » du layout. */
  async function saveConfig(): Promise<boolean> {
    if (!formValid) {
      toast.error(messagesValid ? m.bdy_image_invalid() : m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX }));
      return false;
    }
    const result = await updateBirthdayConfig(toSettings(form));
    if (!result) return false;
    applyConfig(result.config);
    if (data) data = { ...data, config: result.config, roleManageable: result.roleManageable };
    return true;
  }

  $effect(() => {
    if (configDirty && canManageSettings) {
      untrack(() => {
        unsavedChanges.register({
          id: 'birthdays',
          label: m.bdy_unsaved_label(),
          onSave: () => saveConfig(),
          onReset: () => { form = toForm(toSettings(savedForm)); },
        });
      });
    } else if (!configDirty) {
      untrack(() => unsavedChanges.release('birthdays'));
    }
  });

  onMount(async () => {
    await load();
    const channels = await fetchDiscordChannels().catch(() => null);
    textChannels = channels?.textChannels ?? [];
  });

  onDestroy(() => unsavedChanges.release('birthdays'));
</script>

{#snippet sectionHeader(icon: string, title: string, description: string)}
  <div class="border-b border-outline-variant/15 pb-3">
    <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon {icon} size={18} /> {title}</h3>
    <p class="text-xs text-on-surface-variant mt-1">{description}</p>
  </div>
{/snippet}

{#snippet statusPanel()}
  {#if loading || !data}
    <Skeleton height="160px" />
  {:else}
    <dl class="space-y-2 text-sm">
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_channel_label()}</dt>
        <dd class="font-semibold text-right truncate {data.config.channelId ? '' : 'text-on-surface-variant'}">{channelName(data.config.channelId, m.bdy_channel_none())}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_hour_label()}</dt>
        <dd class="font-semibold">{hourLabel(data.config.announceHour)}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_role_label()}</dt>
        <dd class="font-semibold text-right truncate {data.config.roleId ? '' : 'text-on-surface-variant'}">{roleName(data.config.roleId)}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_status_gift()}</dt>
        <dd class="font-semibold text-right">{giftSummary(data.config)}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_wish_label()}</dt>
        <dd class="font-semibold">{data.config.wishButton ? m.bdy_status_on() : m.bdy_status_off()}</dd>
      </div>
      <div class="flex items-center justify-between gap-3 border-t border-outline-variant/15 pt-2">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_calendar_label()}</dt>
        <dd class="font-semibold text-right truncate {data.config.calendarChannelId ? '' : 'text-on-surface-variant'}">{channelName(data.config.calendarChannelId, m.bdy_calendar_none())}</dd>
      </div>
      <div class="flex items-center justify-between gap-3">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_reminder_label()}</dt>
        <dd class="font-semibold text-right truncate {data.config.reminderChannelId ? '' : 'text-on-surface-variant'}">{channelName(data.config.reminderChannelId, m.bdy_reminder_none())}</dd>
      </div>
      <div class="flex items-center justify-between gap-3 border-t border-outline-variant/15 pt-2">
        <dt class="text-on-surface-variant shrink-0">{m.bdy_stat_registered()}</dt>
        <dd class="font-semibold">{data.total}</dd>
      </div>
    </dl>
  {/if}
{/snippet}

<ModulePage
  title={m.bdy_page_title()}
  description={m.bdy_page_desc()}
  icon="gift"
  featureKey="birthdays"
>
  {#if !wide.current}
    <div class="mb-4">
      <Button size="sm" icon="List" onclick={() => (statusOpen = true)}>{m.bdy_status_title()}</Button>
    </div>
    <Modal bind:open={statusOpen} onClose={() => (statusOpen = false)} title={m.bdy_status_title()}>
      {@render statusPanel()}
    </Modal>
  {/if}

  <!-- Sur grand écran, l'état du module reste à côté du contenu, quel que soit l'onglet. -->
  <div class="lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
    <div class="min-w-0">
      <Tabs label={m.bdy_tabs_label()} tabs={tabItems} active={activeTab} onchange={(id) => (activeTab = id as Tab)} class="mb-6" />

      {#if loading}
        <div class="space-y-6">
          <Skeleton height="80px" />
          <Skeleton height="300px" />
        </div>
      {:else if !data}
        <EmptyState icon="gift" title={m.bdy_load_error()} actionLabel={m.bdy_retry()} onAction={() => { loading = true; void load(); }} />
      {:else if activeTab === 'overview'}
        <div class="space-y-6">
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatTile icon="Users" tone="bg-primary/10 text-primary" value={data.total} label={m.bdy_stat_registered()} />
            <StatTile icon="Percent" tone="bg-warning/10 text-on-warning-container" value={shareOfMembers} label={m.bdy_stat_share()} />
            <StatTile icon="Eye" tone="bg-success/10 text-on-success-container" value={data.stats.visible} label={m.bdy_stat_visible()} />
          </div>

          {#if !data.config.channelId}
            <Callout variant="info" title={m.bdy_advice_no_channel_title()}>
              <p>{m.bdy_advice_no_channel_desc()}</p>
              {#snippet actions()}
                <Button size="sm" icon="Megaphone" onclick={() => (activeTab = 'announcement')}>{m.bdy_advice_no_channel_action()}</Button>
              {/snippet}
            </Callout>
          {/if}

          {#if data.total === 0}
            <Callout variant="info" title={m.bdy_advice_no_members_title()}>
              <p>{m.bdy_advice_no_members_desc()}</p>
              {#snippet actions()}
                <Button size="sm" icon="UserPlus" onclick={() => (activeTab = 'members')}>{m.bdy_advice_no_members_action()}</Button>
              {/snippet}
            </Callout>
          {/if}

          {#if data.roleManageable === false}
            <Callout variant="warning" title={m.bdy_role_unmanageable_title()}>
              <p>{m.bdy_role_unmanageable_body()}</p>
              {#snippet actions()}
                <Button size="sm" icon="Award" onclick={() => (activeTab = 'rewards')}>{m.bdy_advice_role_action()}</Button>
              {/snippet}
            </Callout>
          {/if}

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
            <div class="flex flex-wrap items-baseline justify-between gap-2">
              <h3 class="text-base font-semibold flex items-center gap-2.5">
                <Papicon icon="Gift" size={16} />
                {m.bdy_upcoming_heading({ days: BIRTHDAY_UPCOMING_DAYS })}
              </h3>
              <p class="text-sm text-on-surface-variant">{m.bdy_total({ count: data.total })}</p>
            </div>

            {#if data.upcoming.length === 0}
              <EmptyState
                icon="gift"
                title={m.bdy_upcoming_empty_title()}
                description={m.bdy_upcoming_empty_desc()}
                reason="accumulating"
              />
            {:else}
              <ul class="divide-y divide-outline-variant/20">
                {#each data.upcoming as entry (entry.userId)}
                  <li class="flex items-center justify-between gap-3 py-2.5">
                    <UserDisplay
                      userId={entry.userId}
                      name={entry.displayName}
                      avatarUrl={entry.avatarUrl}
                      subtitle={formatDate(entry.day, entry.month)}
                      size="sm"
                    />
                    <span class="flex items-center gap-1.5 text-sm {entry.inDays === 0 ? 'text-primary font-semibold' : 'text-on-surface-variant'}">
                      {#if entry.inDays === 0}<Papicon icon="gift" size={14} />{/if}
                      {whenLabel(entry.inDays)}
                    </span>
                  </li>
                {/each}
              </ul>
            {/if}
          </section>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
            <h3 class="text-base font-semibold flex items-center gap-2.5">
              <Papicon icon="BarChart3" size={16} />
              {m.bdy_stat_signups()}
            </h3>
            <BarChart data={signupChart} height={160} />
          </section>
        </div>
      {:else if activeTab === 'announcement'}
        <div class="space-y-6">
          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('Clock', m.bdy_section_when_title(), m.bdy_section_when_desc())}
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field id="bdy-channel" label={m.bdy_channel_label()} hint={m.bdy_channel_hint()}>
                {#snippet children(id, describedBy)}
                  <SearchableSelect {describedBy}
                    {id}
                    bind:value={form.channelId}
                    options={optionalChannels(m.bdy_channel_none())}
                    placeholder={m.bdy_channel_placeholder()}
                    disabled={!canManageSettings}
                  />
                {/snippet}
              </Field>

              <Field id="bdy-hour" label={m.bdy_hour_label()} hint={m.bdy_hour_hint()}>
                {#snippet children(id, describedBy)}
                  <input
                    {id}
                    aria-describedby={describedBy}
                    type="time"
                    step="3600"
                    class="input max-w-36"
                    value={announceTime}
                    onchange={(event) => setAnnounceTime(event.currentTarget.value)}
                    disabled={!canManageSettings}
                  />
                {/snippet}
              </Field>
            </div>
          </section>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('MessageSquare', m.bdy_section_messages_title(), m.bdy_section_messages_desc())}
            <MacroTextField
              id="bdy-message"
              label={m.bdy_message_label()}
              hint={m.bdy_message_hint({ max: BIRTHDAY_MESSAGE_MAX })}
              bind:value={form.message}
              macros={memberMacros}
              labelled
              multiline
              placeholder={m.bdy_message_placeholder()}
              disabled={!canManageSettings}
              error={tooLong(form.message) ? m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX }) : ''}
            />

            <div class="space-y-3">
              <div>
                <p class="field-label">{m.bdy_extra_label()}</p>
                <p class="field-hint">{m.bdy_extra_hint({ max: BIRTHDAY_EXTRA_MESSAGES_MAX })}</p>
              </div>
              {#each form.extraMessages as _, index (index)}
                <div class="flex items-start gap-2">
                  <div class="flex-1">
                    <MacroTextField
                      id={`bdy-extra-${index}`}
                      label={m.bdy_extra_item({ index: index + 2 })}
                      bind:value={form.extraMessages[index]}
                      macros={memberMacros}
                      multiline
                      rows={2}
                      disabled={!canManageSettings}
                      error={tooLong(form.extraMessages[index]) ? m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX }) : ''}
                    />
                  </div>
                  {#if canManageSettings}
                    <Button variant="ghost" icon="Trash" aria-label={m.bdy_extra_remove()} onclick={() => removeExtraMessage(index)} />
                  {/if}
                </div>
              {/each}
              {#if canManageSettings}
                <Button
                  size="sm"
                  icon="Plus"
                  disabled={form.extraMessages.length >= BIRTHDAY_EXTRA_MESSAGES_MAX}
                  disabledReason={m.bdy_extra_full({ max: BIRTHDAY_EXTRA_MESSAGES_MAX })}
                  onclick={addExtraMessage}
                >{m.bdy_extra_add()}</Button>
              {/if}
            </div>

            <MacroTextField
              id="bdy-group"
              label={m.bdy_group_label()}
              hint={m.bdy_group_hint()}
              bind:value={form.groupMessage}
              macros={groupMacros}
              labelled
              multiline
              rows={2}
              placeholder={m.bdy_default_group()}
              disabled={!canManageSettings}
              error={tooLong(form.groupMessage) ? m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX }) : ''}
            />
          </section>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('Palette', m.bdy_section_style_title(), m.bdy_section_style_desc())}
            <div class="flex items-start justify-between gap-4">
              <div>
                <p class="text-sm font-semibold">{m.bdy_embed_label()}</p>
                <p class="text-xs text-on-surface-variant">{m.bdy_embed_hint()}</p>
              </div>
              <ToggleSwitch checked={form.embedEnabled} disabled={!canManageSettings} ariaLabel={m.bdy_embed_label()} onToggle={(value) => (form.embedEnabled = value)} />
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              {#if form.embedEnabled}
                <div>
                  <p class="field-label">{m.bdy_embed_color_label()}</p>
                  <FormColorPicker bind:value={form.embedColor} />
                </div>
              {/if}
              <Field id="bdy-image" label={m.bdy_image_label()} hint={m.bdy_image_hint()} error={imageValid ? '' : m.bdy_image_invalid()}>
                {#snippet children(id, describedBy)}
                  <input {id} aria-describedby={describedBy} class="input" type="url" placeholder="https://" bind:value={form.imageUrl} disabled={!canManageSettings} />
                {/snippet}
              </Field>
            </div>

            <div class="flex items-start justify-between gap-4">
              <div>
                <p class="text-sm font-semibold">{m.bdy_wish_label()}</p>
                <p class="text-xs text-on-surface-variant">{m.bdy_wish_hint()}</p>
              </div>
              <ToggleSwitch checked={form.wishButton} disabled={!canManageSettings} ariaLabel={m.bdy_wish_label()} onToggle={(value) => (form.wishButton = value)} />
            </div>
          </section>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
            {@render sectionHeader('Eye', m.bdy_preview_heading(), m.bdy_section_preview_desc())}
            <label class="flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input type="checkbox" bind:checked={previewGroup} class="accent-primary" />
              {m.bdy_preview_group_toggle()}
            </label>
            <BirthdayPreview
              text={previewText}
              mentions={previewGroup ? sample.users : sample.user}
              embedEnabled={form.embedEnabled}
              embedColor={form.embedColor}
              imageUrl={form.imageUrl.trim()}
              wishLabel={form.wishButton ? m.bdy_wish_button_preview() : ''}
            />
            {#if form.extraMessages.some((text) => text.trim()) && !previewGroup}
              <p class="text-xs text-on-surface-variant">{m.bdy_preview_variants()}</p>
            {/if}
            {#if canManageSettings}
              <div class="flex flex-wrap items-center gap-3">
                <Button
                  size="sm"
                  icon="Send"
                  loading={sendingTest}
                  disabled={sendingTest || !form.channelId || !formValid}
                  disabledReason={form.channelId ? m.bdy_test_fix_first() : m.bdy_test_needs_channel()}
                  onclick={sendTest}
                >{m.bdy_test_send()}</Button>
                <p class="text-xs text-on-surface-variant">{m.bdy_test_hint()}</p>
              </div>
            {/if}
          </section>
        </div>
      {:else if activeTab === 'rewards'}
        <div class="space-y-6">
          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('Award', m.bdy_role_label(), m.bdy_role_hint())}
            <Field id="bdy-role" label={m.bdy_role_label()}>
              {#snippet children(id, describedBy)}
                <SearchableSelect {describedBy}
                  {id}
                  bind:value={form.roleId}
                  options={[{ id: '', name: m.bdy_role_none() }, ...assignableRoles.map((role: { id: string; name: string }) => ({ id: role.id, name: `@${role.name}` }))]}
                  placeholder={m.bdy_role_placeholder()}
                  disabled={!canManageSettings}
                />
              {/snippet}
            </Field>

            {#if canManageSettings && !form.roleId}
              <div class="flex flex-wrap items-center gap-3">
                <Button size="sm" icon="Sparkles" loading={creatingRole} disabled={creatingRole} onclick={createRole}>
                  {creatingRole ? m.bdy_role_creating() : m.bdy_role_create()}
                </Button>
                <p class="text-xs text-on-surface-variant">{m.bdy_role_create_hint()}</p>
              </div>
            {/if}

            {#if data.roleManageable === false && form.roleId === savedForm.roleId}
              <Callout variant="warning" title={m.bdy_role_unmanageable_title()}>
                {m.bdy_role_unmanageable_body()}
              </Callout>
            {/if}
          </section>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('Coins', m.bdy_section_gift_title(), m.bdy_section_gift_desc())}
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field id="bdy-gift-coins" label={m.bdy_gift_coins_label()} hint={m.bdy_gift_coins_hint()}>
                {#snippet children(id, describedBy)}
                  <input {id} aria-describedby={describedBy} class="input max-w-40" type="number" min="0" max={BIRTHDAY_GIFT_MAX} step="1" bind:value={form.giftCoins} disabled={!canManageSettings} />
                {/snippet}
              </Field>
              <Field id="bdy-gift-xp" label={m.bdy_gift_xp_label()} hint={m.bdy_gift_xp_hint()}>
                {#snippet children(id, describedBy)}
                  <input {id} aria-describedby={describedBy} class="input max-w-40" type="number" min="0" max={BIRTHDAY_GIFT_MAX} step="1" bind:value={form.giftXp} disabled={!canManageSettings} />
                {/snippet}
              </Field>
              <Field id="bdy-gift-role" label={m.bdy_gift_role_label()} hint={m.bdy_gift_role_hint()}>
                {#snippet children(id, describedBy)}
                  <SearchableSelect {describedBy}
                    {id}
                    bind:value={form.giftRoleId}
                    options={[{ id: '', name: m.bdy_role_none() }, ...assignableRoles.map((role: { id: string; name: string }) => ({ id: role.id, name: `@${role.name}` }))]}
                    placeholder={m.bdy_role_placeholder()}
                    disabled={!canManageSettings}
                  />
                {/snippet}
              </Field>
              <Field id="bdy-gift-item" label={m.bdy_gift_item_label()} hint={m.bdy_gift_item_hint()}>
                {#snippet children(id, describedBy)}
                  <SearchableSelect {describedBy}
                    {id}
                    bind:value={form.giftItemId}
                    options={[{ id: '', name: m.bdy_gift_item_none() }, ...(data?.giftItems ?? []).map((item) => ({ id: item.id, name: `${item.emoji} ${item.name}` }))]}
                    placeholder={m.bdy_gift_item_none()}
                    disabled={!canManageSettings}
                  />
                {/snippet}
              </Field>
            </div>
            <div class="flex items-center justify-between gap-4">
              <div>
                <p class="text-sm font-medium text-on-surface">{m.bdy_member_gifts_label()}</p>
                <p class="text-xs text-on-surface-variant">{m.bdy_member_gifts_hint()}</p>
              </div>
              <ToggleSwitch checked={form.memberGifts} disabled={!canManageSettings} ariaLabel={m.bdy_member_gifts_label()} onToggle={(value) => (form.memberGifts = value)} />
            </div>
          </section>
        </div>
      {:else}
        <div class="space-y-6">
          <Callout variant="info" title={m.bdy_how_title()}>
            {m.bdy_how_body()}
          </Callout>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('UserPlus', m.bdy_panel_heading(), m.bdy_panel_desc())}
            {#if canManageSettings}
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Field id="bdy-panel-channel" label={m.bdy_panel_channel_label()}>
                  {#snippet children(id, describedBy)}
                    <SearchableSelect {describedBy}
                      {id}
                      bind:value={panelChannelId}
                      options={channelOptions}
                      placeholder={m.bdy_channel_placeholder()}
                    />
                  {/snippet}
                </Field>
                <Field id="bdy-panel-text" label={m.bdy_panel_text_label()} hint={m.bdy_panel_text_hint()}>
                  {#snippet children(id, describedBy)}
                    <textarea {id} aria-describedby={describedBy} class="input min-h-20" rows="2" maxlength="1000" bind:value={panelText}></textarea>
                  {/snippet}
                </Field>
              </div>
              <Button
                variant="primary"
                size="sm"
                icon="Send"
                loading={postingPanel}
                disabled={postingPanel || !panelChannelId}
                disabledReason={m.bdy_panel_needs_channel()}
                onclick={postPanel}
              >{m.bdy_panel_post()}</Button>
            {:else}
              <p class="text-sm text-on-surface-variant">{m.common_reason_no_permission()}</p>
            {/if}
          </section>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('Calendar', m.bdy_calendar_label(), m.bdy_calendar_hint())}
            <Field id="bdy-calendar" label={m.bdy_calendar_channel_label()}>
              {#snippet children(id, describedBy)}
                <SearchableSelect {describedBy}
                  {id}
                  bind:value={form.calendarChannelId}
                  options={optionalChannels(m.bdy_calendar_none())}
                  placeholder={m.bdy_channel_placeholder()}
                  disabled={!canManageSettings}
                />
              {/snippet}
            </Field>
          </section>

          <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
            {@render sectionHeader('Bell', m.bdy_reminder_label(), m.bdy_reminder_hint())}
            <Field id="bdy-reminder" label={m.bdy_reminder_channel_label()}>
              {#snippet children(id, describedBy)}
                <SearchableSelect {describedBy}
                  {id}
                  bind:value={form.reminderChannelId}
                  options={optionalChannels(m.bdy_reminder_none())}
                  placeholder={m.bdy_channel_placeholder()}
                  disabled={!canManageSettings}
                />
              {/snippet}
            </Field>
          </section>
        </div>
      {/if}
    </div>

    {#if wide.current}
      <aside class="sticky top-4 space-y-4" aria-label={m.bdy_status_title()}>
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-4 rounded-xl space-y-3">
          <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="List" size={15} /> {m.bdy_status_title()}</h3>
          {@render statusPanel()}
        </section>
      </aside>
    {/if}
  </div>
</ModulePage>
