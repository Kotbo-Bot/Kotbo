<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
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
  import Callout from '../lib/components/ui/Callout.svelte';
  import Field from '../lib/components/ui/Field.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import StatTile from '../lib/components/ui/StatTile.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import type { MacroOption } from '../lib/macros';
  import { fillBirthdayTemplate } from '../lib/birthdayPreview';

  /** Couleur proposée tant que le serveur n'en a pas choisi, celle du calendrier côté bot. */
  const DEFAULT_EMBED_COLOR = '#F47FFF';

  /**
   * État du formulaire : les textes s'y écrivent `''` plutôt que `null`, pour
   * se lier aux champs. `toSettings` les rend au format de l'API.
   */
  type BirthdayForm = Omit<BirthdaySettings, 'message' | 'groupMessage' | 'imageUrl' | 'embedColor' | 'channelId' | 'roleId' | 'reminderChannelId' | 'calendarChannelId'> & {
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

  const tooLong = (text: string) => text.trim().length > BIRTHDAY_MESSAGE_MAX;
  const messagesValid = $derived(![form.message, form.groupMessage, ...form.extraMessages].some(tooLong));
  const imageValid = $derived(!form.imageUrl.trim() || form.imageUrl.trim().startsWith('https://'));
  const formValid = $derived(messagesValid && imageValid);

  /** @everyone porte l'id du serveur : il n'a rien à faire comme rôle d'anniversaire. */
  const assignableRoles = $derived(
    (dashboardStore.state.discordRoles || []).filter((role: { id: string }) => role.id !== authStore.selectedGuildId)
  );

  const channelOptions = $derived(textChannels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })));
  const optionalChannels = (none: string) => [{ id: '', name: none }, ...channelOptions];

  const hourFormat = $derived(new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }));
  const hours = $derived(Array.from({ length: 24 }, (_, hour) => ({ hour, label: hourFormat.format(new Date(Date.UTC(2000, 0, 1, hour))) })));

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

<ModulePage
  title={m.bdy_page_title()}
  description={m.bdy_page_desc()}
  icon="gift"
  featureKey="birthdays"
>
  {#if loading}
    <div class="space-y-4">
      <Skeleton height="80px" />
      <Skeleton height="300px" />
    </div>
  {:else if data}
    <div class="space-y-6">
      <Callout variant="info" title={m.bdy_how_title()}>
        {m.bdy_how_body()}
      </Callout>

      <!-- Statistiques -->
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
        <h2 class="text-base font-semibold">{m.bdy_stats_heading()}</h2>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <StatTile icon="Users" tone="bg-primary/10 text-primary" value={data.total} label={m.bdy_stat_registered()} />
          <StatTile icon="Percent" tone="bg-secondary/10 text-secondary" value={shareOfMembers} label={m.bdy_stat_share()} />
          <StatTile icon="Eye" tone="bg-tertiary/10 text-tertiary" value={data.stats.visible} label={m.bdy_stat_visible()} />
        </div>
        <div>
          <p class="text-sm text-on-surface-variant mb-2">{m.bdy_stat_signups()}</p>
          <BarChart data={signupChart} height={160} />
        </div>
      </section>

      <!-- Annonce -->
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        <h2 class="text-base font-semibold">{m.bdy_settings_heading()}</h2>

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
              <select {id} aria-describedby={describedBy} class="input" bind:value={form.announceHour} disabled={!canManageSettings}>
                {#each hours as option (option.hour)}
                  <option value={option.hour}>{option.label}</option>
                {/each}
              </select>
            {/snippet}
          </Field>
        </div>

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
              <Button variant="ghost" size="sm" icon="trash" aria-label={m.bdy_extra_remove()} disabled={!canManageSettings} onclick={() => removeExtraMessage(index)} />
            </div>
          {/each}
          {#if canManageSettings && form.extraMessages.length < BIRTHDAY_EXTRA_MESSAGES_MAX}
            <Button variant="secondary" size="sm" icon="plus" onclick={addExtraMessage}>{m.bdy_extra_add()}</Button>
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

        <div class="space-y-4 border-t border-outline-variant/20 pt-4">
          <div class="flex items-center justify-between gap-4">
            <div>
              <p class="text-sm font-medium">{m.bdy_embed_label()}</p>
              <p class="field-hint">{m.bdy_embed_hint()}</p>
            </div>
            <ToggleSwitch checked={form.embedEnabled} disabled={!canManageSettings} ariaLabel={m.bdy_embed_label()} onToggle={(value) => { form.embedEnabled = value; }} />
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

          <div class="flex items-center justify-between gap-4">
            <div>
              <p class="text-sm font-medium">{m.bdy_wish_label()}</p>
              <p class="field-hint">{m.bdy_wish_hint()}</p>
            </div>
            <ToggleSwitch checked={form.wishButton} disabled={!canManageSettings} ariaLabel={m.bdy_wish_label()} onToggle={(value) => { form.wishButton = value; }} />
          </div>
        </div>

        <div class="space-y-3 border-t border-outline-variant/20 pt-4">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h3 class="text-sm font-semibold">{m.bdy_preview_heading()}</h3>
            <label class="flex items-center gap-2 text-xs text-on-surface-variant cursor-pointer">
              <input type="checkbox" bind:checked={previewGroup} class="accent-primary" />
              {m.bdy_preview_group_toggle()}
            </label>
          </div>
          <BirthdayPreview
            text={previewText}
            mentions={previewGroup ? sample.users : sample.user}
            embedEnabled={form.embedEnabled}
            embedColor={form.embedColor}
            imageUrl={form.imageUrl.trim()}
            wishLabel={form.wishButton ? m.bdy_wish_button_preview() : ''}
          />
          {#if form.extraMessages.some((text) => text.trim()) && !previewGroup}
            <p class="field-hint">{m.bdy_preview_variants()}</p>
          {/if}
          {#if canManageSettings}
            <div class="flex flex-wrap items-center gap-3">
              <Button variant="secondary" size="sm" icon="send" loading={sendingTest} disabled={sendingTest || !form.channelId || !formValid} onclick={sendTest}>
                {m.bdy_test_send()}
              </Button>
              <p class="text-xs text-on-surface-variant">{form.channelId ? m.bdy_test_hint() : m.bdy_test_needs_channel()}</p>
            </div>
          {/if}
        </div>
      </section>

      <!-- Rôle et cadeau -->
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        <h2 class="text-base font-semibold">{m.bdy_reward_heading()}</h2>

        <Field id="bdy-role" label={m.bdy_role_label()} hint={m.bdy_role_hint()}>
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
          <div class="flex flex-wrap items-center gap-3 -mt-2">
            <Button variant="secondary" size="sm" icon="sparkles" loading={creatingRole} disabled={creatingRole} onclick={createRole}>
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

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field id="bdy-gift-coins" label={m.bdy_gift_coins_label()} hint={m.bdy_gift_coins_hint()}>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input" type="number" min="0" max={BIRTHDAY_GIFT_MAX} step="1" bind:value={form.giftCoins} disabled={!canManageSettings} />
            {/snippet}
          </Field>
          <Field id="bdy-gift-xp" label={m.bdy_gift_xp_label()} hint={m.bdy_gift_xp_hint()}>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input" type="number" min="0" max={BIRTHDAY_GIFT_MAX} step="1" bind:value={form.giftXp} disabled={!canManageSettings} />
            {/snippet}
          </Field>
        </div>
      </section>

      <!-- Staff et calendrier -->
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        <h2 class="text-base font-semibold">{m.bdy_extras_heading()}</h2>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field id="bdy-reminder" label={m.bdy_reminder_label()} hint={m.bdy_reminder_hint()}>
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
          <Field id="bdy-calendar" label={m.bdy_calendar_label()} hint={m.bdy_calendar_hint()}>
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
        </div>
      </section>

      <!-- Message d'inscription -->
      {#if canManageSettings}
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
          <div>
            <h2 class="text-base font-semibold">{m.bdy_panel_heading()}</h2>
            <p class="text-sm text-on-surface-variant">{m.bdy_panel_desc()}</p>
          </div>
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
          <Button variant="primary" size="sm" icon="send" loading={postingPanel} disabled={postingPanel || !panelChannelId} onclick={postPanel}>
            {m.bdy_panel_post()}
          </Button>
        </section>
      {/if}

      <!-- Prochains anniversaires -->
      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-base font-semibold">{m.bdy_upcoming_heading({ days: BIRTHDAY_UPCOMING_DAYS })}</h2>
          <p class="text-sm text-on-surface-variant">{m.bdy_total({ count: data.total })}</p>
        </div>

        {#if data.upcoming.length === 0}
          <EmptyState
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
    </div>
  {:else}
    <EmptyState
      title={m.bdy_load_error()}
      actionLabel={m.bdy_retry()}
      onAction={() => { loading = true; void load(); }}
    />
  {/if}
</ModulePage>
