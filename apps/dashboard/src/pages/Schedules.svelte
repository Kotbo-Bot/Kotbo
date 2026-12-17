<script lang="ts">
  import { channelDisplayName } from '../lib/channelUtils';
  import { onMount } from 'svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import InlineFeedback from '../lib/components/InlineFeedback.svelte';
  import ActionButton from '../lib/components/ActionButton.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import Modal from '../lib/components/Modal.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import FormSelect from '../lib/components/FormSelect.svelte';
  import FormTextarea from '../lib/components/FormTextarea.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import {
    fetchSchedules,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    runScheduleNow,
    fetchGiveawayTemplates,
    type GiveawayTemplate
  } from '../lib/api';
  import Button from '../lib/components/ui/Button.svelte';
  import { XP_BOOST_MAX_MULTIPLIER, XP_BOOST_MIN_MULTIPLIER, XP_BOOST_TASK_MAX_HOURS, isScheduledTaskType, missingScheduledTaskTarget, scheduledTaskTargets } from '@kotbo/shared';

  const createAction = createAsyncActionState();
  const updateAction = createAsyncActionState();
  const deleteAction = createAsyncActionState();
  const runAction = createAsyncActionState();

  let loading = $state(false);
  type Schedule = {
    id: string;
    name: string;
    type: string;
    cron: string;
    targetId: string | null;
    enabled: boolean;
    lastRun: string | null;
    message?: string | null;
    messageEmbed?: { title?: string; description?: string; color?: string; imageUrl?: string } | null;
    allowMentions?: boolean;
    runOnce?: boolean;
    giveawayTemplateId?: string | null;
    xpBoostMultiplier?: number | null;
    xpBoostHours?: number | null;
  };
  let schedules = $state<Schedule[]>([]);
  let showCreateModal = $state(false);
  let showDeleteModal = $state(false);
  let selectedSchedule = $state<Schedule | null>(null);
  let isEditing = $state(false);

  // Form states
  let formName = $state('');
  let formType = $state('CHANNEL_RESET');
  let formTargetId = $state<string | null>(null);
  let formFrequency = $state('daily');
  let formCron = $state('0 0 * * *');
  // Type SEND_MESSAGE : texte, embed facultatif, mentions et usage unique.
  let formMessage = $state('');
  let formEmbedTitle = $state('');
  let formEmbedDescription = $state('');
  let formEmbedColor = $state('');
  let formEmbedImageUrl = $state('');
  let formAllowMentions = $state(false);
  let formRunOnce = $state(false);
  // Type LAUNCH_GIVEAWAY : modèle lancé ; le salon devient facultatif.
  let formTemplateId = $state<string | null>(null);
  let giveawayTemplates = $state<GiveawayTemplate[]>([]);
  // Type LAUNCH_XP_BOOST : multiplicateur et durée ; le boost porte le nom de la tâche.
  let formXpMultiplier = $state(2);
  let formXpHours = $state(48);
  // Fermeture et réouverture : le message facultatif posté après l'action.
  const isNoticeType = (type: string) => type === 'CHANNEL_LOCK' || type === 'CHANNEL_UNLOCK';

  const formTargets = $derived(isScheduledTaskType(formType) ? scheduledTaskTargets(formType) : null);

  const canManageSchedules = $derived(
    !!dashboardStore.state.access?.canManageSettings
  );

  const availableChannels = $derived(
    dashboardStore.state.discordChannels || []
  );

  // Predefined frequencies mapping
  const frequencies = $derived([
    { key: 'hourly', label: m.schedules_freq_hourly(), value: '0 * * * *' },
    { key: 'daily', label: m.schedules_freq_daily(), value: '0 0 * * *' },
    { key: 'weekly', label: m.schedules_freq_weekly(), value: '0 0 * * 0' },
    { key: 'monthly', label: m.schedules_freq_monthly(), value: '0 0 1 * *' },
    { key: 'custom', label: m.schedules_freq_custom(), value: '' }
  ]);

  onMount(async () => {
    await Promise.all([loadSchedules(), loadGiveawayTemplates()]);
  });

  // Les modèles servent au choix du formulaire et au nom affiché sur les cartes.
  // Module des giveaways éteint ou fermé : la liste reste vide, sans bloquer la page.
  async function loadGiveawayTemplates() {
    giveawayTemplates = (await fetchGiveawayTemplates().catch(() => null))?.templates ?? [];
  }

  async function loadSchedules() {
    loading = true;
    try {
      const data = await fetchSchedules(authStore.selectedGuildId ?? '');
      schedules = data || [];
    } catch (error) {
      console.error('Impossible de charger les planifications :', error);
    }
    loading = false;
  }

  function handleFrequencyChange(freqKey: string) {
    formFrequency = freqKey;
    const found = frequencies.find(f => f.key === freqKey);
    if (found && freqKey !== 'custom') {
      formCron = found.value;
    }
  }

  function openCreateModal() {
    isEditing = false;
    formName = '';
    formType = 'CHANNEL_RESET';
    formTargetId = null;
    formFrequency = 'daily';
    formCron = '0 0 * * *';
    formMessage = '';
    formEmbedTitle = '';
    formEmbedDescription = '';
    formEmbedColor = '';
    formEmbedImageUrl = '';
    formAllowMentions = false;
    formRunOnce = false;
    formTemplateId = null;
    formXpMultiplier = 2;
    formXpHours = 48;
    showCreateModal = true;
  }

  function openEditModal(schedule: Schedule) {
    isEditing = true;
    selectedSchedule = schedule;
    formName = schedule.name;
    formType = schedule.type;
    formTargetId = schedule.targetId;
    formMessage = schedule.message || '';
    formEmbedTitle = schedule.messageEmbed?.title || '';
    formEmbedDescription = schedule.messageEmbed?.description || '';
    formEmbedColor = schedule.messageEmbed?.color || '';
    formEmbedImageUrl = schedule.messageEmbed?.imageUrl || '';
    formAllowMentions = schedule.allowMentions === true;
    formRunOnce = schedule.runOnce === true;
    formTemplateId = schedule.giveawayTemplateId ?? null;
    formXpMultiplier = schedule.xpBoostMultiplier ?? 2;
    formXpHours = schedule.xpBoostHours ?? 48;

    // Detect frequency type
    const foundFreq = frequencies.find(f => f.value === schedule.cron);
    if (foundFreq) {
      formFrequency = foundFreq.key;
      formCron = foundFreq.value;
    } else {
      formFrequency = 'custom';
      formCron = schedule.cron;
    }

    showCreateModal = true;
  }

  async function handleSaveSchedule() {
    if (!formName.trim()) {
      createAction.setError(m.schedules_err_name_required());
      return;
    }

    const missing = isScheduledTaskType(formType)
      ? missingScheduledTaskTarget({ type: formType, targetId: formTargetId, giveawayTemplateId: formTemplateId, xpBoostMultiplier: Number(formXpMultiplier), xpBoostHours: Number(formXpHours) })
      : null;
    if (missing === 'channel') {
      createAction.setError(m.schedules_err_target_required());
      return;
    }
    if (missing === 'giveawayTemplate') {
      createAction.setError(m.schedules_err_template_required());
      return;
    }
    if (missing === 'xpBoost') {
      createAction.setError(m.schedules_err_xp_boost({ min: String(XP_BOOST_MIN_MULTIPLIER), max: String(XP_BOOST_MAX_MULTIPLIER), hours: String(XP_BOOST_TASK_MAX_HOURS) }));
      return;
    }

    // Un message programme sans texte ni embed n'a rien a poster : le bot
    // echouerait a l'heure dite, longtemps apres l'enregistrement.
    const hasEmbed = !!(formEmbedTitle.trim() || formEmbedDescription.trim() || formEmbedImageUrl.trim());
    if (formType === 'SEND_MESSAGE' && !formMessage.trim() && !hasEmbed) {
      createAction.setError(m.schx_need_content());
      return;
    }

    const payload = {
      name: formName,
      type: formType,
      cron: formCron,
      targetId: formTargets?.channel === 'none' ? null : formTargetId,
      giveawayTemplateId: formTargets?.giveawayTemplate ? formTemplateId : null,
      xpBoostMultiplier: formTargets?.xpBoost ? Number(formXpMultiplier) : null,
      xpBoostHours: formTargets?.xpBoost ? Number(formXpHours) : null,
      ...(isNoticeType(formType) ? { message: formMessage } : {}),
      enabled: isEditing ? selectedSchedule?.enabled : true,
      ...(formType === 'SEND_MESSAGE'
        ? {
            message: formMessage,
            messageEmbed: hasEmbed
              ? {
                  title: formEmbedTitle,
                  description: formEmbedDescription,
                  color: formEmbedColor,
                  imageUrl: formEmbedImageUrl,
                }
              : null,
            allowMentions: formAllowMentions,
            runOnce: formRunOnce,
          }
        : {}),
    };

    await createAction.run(async () => {
      if (isEditing && selectedSchedule) {
        await updateSchedule(selectedSchedule.id, payload, authStore.selectedGuildId ?? '');
      } else {
        await createSchedule(payload, authStore.selectedGuildId ?? '');
      }
      showCreateModal = false;
      await loadSchedules();
      return true;
    }, {
      successMessage: isEditing ? m.schedules_success_updated() : m.schedules_success_created()
    });
  }

  async function handleDeleteSchedule() {
    if (!selectedSchedule) return;
    await deleteAction.run(async () => {
      if (!selectedSchedule) return false;
      await deleteSchedule(selectedSchedule.id, authStore.selectedGuildId ?? '');
      showDeleteModal = false;
      selectedSchedule = null;
      await loadSchedules();
      return true;
    }, {
      successMessage: m.schedules_success_deleted()
    });
  }

  async function handleToggleActive(schedule: Schedule, enabled: boolean) {
    await updateAction.run(async () => {
      await updateSchedule(schedule.id, { enabled }, authStore.selectedGuildId ?? '');
      await loadSchedules();
      return true;
    }, {
      successMessage: enabled ? m.schedules_success_enabled() : m.schedules_success_disabled()
    });
  }

  async function handleRunNow(schedule: Schedule) {
    await runAction.run(async () => {
      await runScheduleNow(schedule.id, authStore.selectedGuildId ?? '');
      await loadSchedules();
      return true;
    }, {
      successMessage: m.schedules_success_run()
    });
  }

  function getChannelName(channelId: string | null): string {
    if (!channelId) return m.schedules_channel_none();
    const found = availableChannels.find((c) => c.id === channelId);
    return found ? `#${found.name}` : `#${channelId}`;
  }

  function formatType(type: string): string {
    switch (type) {
      case 'CHANNEL_RESET': return m.schedules_type_channel_reset();
      case 'SERVER_BACKUP': return m.schedules_type_server_backup();
      case 'DATA_EXPORT': return m.schedules_type_data_export();
      case 'SEND_MESSAGE': return m.schx_type_message();
      case 'LAUNCH_GIVEAWAY': return m.schedules_type_launch_giveaway();
      case 'CHANNEL_LOCK': return m.schedules_type_channel_lock();
      case 'CHANNEL_UNLOCK': return m.schedules_type_channel_unlock();
      case 'LAUNCH_XP_BOOST': return m.schedules_type_xp_boost();
      default: return type;
    }
  }

  /** Salon facultatif : la ligne « salon » n'apparaît sur la carte que s'il est choisi. */
  const channelIsOptional = (type: string) => isScheduledTaskType(type) && scheduledTaskTargets(type).channel === 'optional';
  const formatMultiplier = (value: number) => new Intl.NumberFormat(dateLocale(), { maximumFractionDigits: 2 }).format(value);

  function templateName(templateId: string | null | undefined): string {
    if (!templateId) return m.schedules_template_deleted();
    return giveawayTemplates.find((t) => t.id === templateId)?.name ?? templateId;
  }

  function formatCron(cronExp: string): string {
    const matched = frequencies.find(f => f.value === cronExp);
    return matched ? matched.label : cronExp;
  }

  function formatDate(dateStr: string | null): string {
    if (!dateStr) return m.schedules_never();
    return new Date(dateStr).toLocaleDateString(dateLocale(), {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }
</script>

<ModulePage
  title={m.schedules_title()}
  description={m.schedules_description()}
  icon="calendar"
  featureKey="settings"
>
  {#snippet actions()}
    <Button href="/planning" variant="ghost" size="sm" icon="calendar">{m.schedules_open_planning()}</Button>
    {#if canManageSchedules}
      <ActionButton onClick={openCreateModal} variant="primary" label={m.schedules_btn_new()} icon="plus" />
    {/if}
  {/snippet}

  <!-- Content Grid -->
  <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
    {#if loading}
      {#each Array(3) as _}
        <div class="bg-surface-container-low/30 border border-outline-variant/10 rounded-xl p-6 h-[250px]">
          <Skeleton height="100%" radius="1.5rem" />
        </div>
      {/each}
    {:else if schedules.length === 0}
      <div class="col-span-full bg-surface-container-low/30 border border-outline-variant/10 rounded-xl p-12 flex flex-col items-center justify-center text-center space-y-4">
        <div class="w-16 h-16 bg-surface-container-high/40 rounded-full flex items-center justify-center text-on-surface-variant/40 border border-outline-variant/10">
          <Papicon icon="calendar" size={32} />
        </div>
        <div class="space-y-1">
          <h3 class="text-xl font-semibold">{m.schedules_empty_title()}</h3>
          <p class="text-sm text-on-surface-variant font-medium">{m.schedules_empty_desc()}</p>
        </div>
        {#if canManageSchedules}
          <ActionButton onClick={openCreateModal} variant="primary" label={m.schedules_btn_create()} icon="plus" />
        {/if}
      </div>
    {:else}
      {#each schedules as schedule}
        <div class="relative overflow-hidden bg-surface-container-low/30 border border-outline-variant/10 hover:border-primary/30 rounded-xl p-6 flex flex-col justify-between transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-primary/5">
          <div class="space-y-4">
            <div class="flex items-start justify-between gap-4">
              <div class="min-w-0 flex-1">
                <h3 class="text-lg font-semibold truncate leading-snug">{schedule.name}</h3>
                <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 mt-1 bg-surface-container-high/50 border border-outline-variant/15 text-xs font-semibold rounded-lg text-primary">
                  {formatType(schedule.type)}
                </span>
              </div>
              {#if canManageSchedules}
                <ToggleSwitch
                  checked={schedule.enabled}
                  onToggle={(v) => handleToggleActive(schedule, v)}
                  disabled={updateAction.state.loading}
                />
              {/if}
            </div>

            <!-- Details Block -->
            <div class="space-y-2.5 bg-surface-container-high/15 border border-outline-variant/5 p-4 rounded-lg text-xs font-semibold text-on-surface-variant">
              <div class="flex items-center gap-2">
                <div class="text-primary/70 shrink-0"><Papicon icon="clock" size={16} /></div>
                <span class="truncate">{m.schedules_freq_label({ freq: formatCron(schedule.cron) })}</span>
              </div>
              {#if schedule.type === 'LAUNCH_GIVEAWAY'}
                <div class="flex items-center gap-2">
                  <div class="text-primary/70 shrink-0"><Papicon icon="sparkles" size={16} /></div>
                  <span class="truncate">{m.schedules_template_label({ name: templateName(schedule.giveawayTemplateId) })}</span>
                </div>
              {/if}
              {#if schedule.type === 'LAUNCH_XP_BOOST' && schedule.xpBoostMultiplier && schedule.xpBoostHours}
                <div class="flex items-center gap-2">
                  <div class="text-primary/70 shrink-0"><Papicon icon="Zap" size={16} /></div>
                  <span class="truncate">{m.schedules_xp_boost_label({ multiplier: formatMultiplier(schedule.xpBoostMultiplier), hours: String(schedule.xpBoostHours) })}</span>
                </div>
              {/if}
              {#if schedule.type !== 'SERVER_BACKUP' && (!channelIsOptional(schedule.type) || schedule.targetId)}
                <div class="flex items-center gap-2">
                  <div class="text-primary/70 shrink-0"><Papicon icon="hash" size={16} /></div>
                  <span class="truncate">{m.schedules_target_channel_label({ channel: getChannelName(schedule.targetId) })}</span>
                </div>
              {/if}
              <div class="flex items-center gap-2 border-t border-outline-variant/5 pt-2 mt-1">
                <div class="text-primary/70 shrink-0"><Papicon icon="history" size={16} /></div>
                <span class="truncate">{m.schedules_last_run_label({ date: formatDate(schedule.lastRun) })}</span>
              </div>
            </div>
          </div>

          <!-- Actions Footer -->
          <div class="flex items-center justify-end gap-2 pt-4 border-t border-outline-variant/10 mt-4 shrink-0">
            {#if canManageSchedules}
              <ActionButton
                onClick={() => handleRunNow(schedule)}
                variant="muted"
                size="sm"
                label={m.schedules_btn_run()}
                icon="play"
                disabled={runAction.state.loading || !schedule.enabled}
              />
              <ActionButton
                onClick={() => openEditModal(schedule)}
                variant="muted"
                size="sm"
                label={m.schedules_btn_edit()}
                icon="edit-3"
                disabled={updateAction.state.loading}
              />
              <ActionButton
                onClick={() => { selectedSchedule = schedule; showDeleteModal = true; }}
                variant="danger"
                size="sm"
                label={m.schedules_btn_delete()}
                icon="trash"
                disabled={deleteAction.state.loading}
              />
            {/if}
          </div>
        </div>
      {/each}
    {/if}
  </div>

  <InlineFeedback state={updateAction} />
  <InlineFeedback state={runAction} />
</ModulePage>

<!-- Modal de création / édition de planification -->
<Modal bind:open={showCreateModal} title={isEditing ? m.schedules_modal_edit_title() : m.schedules_modal_create_title()}>
  <div class="space-y-6">
    <!-- Nom -->
    <div class="space-y-2">
      <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_form_task_name()}</span>
      <input aria-label={m.schedules_form_task_name()}
        type="text"
        bind:value={formName}
        placeholder={m.schedules_form_task_name_placeholder()}
        class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
      />
    </div>

    <!-- Type -->
    <div class="space-y-2">
      <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_form_action_type()}</span>
      <FormSelect ariaLabel={m.schedules_form_action_type()}
        bind:value={formType}
        className="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
      >
        <option value="CHANNEL_RESET">{m.schedules_form_type_reset_option()}</option>
        <option value="SERVER_BACKUP">{m.schedules_form_type_backup_option()}</option>
        <option value="DATA_EXPORT">{m.schedules_form_type_export_option()}</option>
        <option value="SEND_MESSAGE">{m.schx_type_message()}</option>
        <option value="LAUNCH_GIVEAWAY">{m.schedules_type_launch_giveaway()}</option>
        <option value="CHANNEL_LOCK">{m.schedules_type_channel_lock()}</option>
        <option value="CHANNEL_UNLOCK">{m.schedules_type_channel_unlock()}</option>
        <option value="LAUNCH_XP_BOOST">{m.schedules_type_xp_boost()}</option>
      </FormSelect>
    </div>

    <!-- Modèle de giveaway -->
    {#if formTargets?.giveawayTemplate}
      <div class="space-y-2">
        <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_form_giveaway_template()}</span>
        {#if giveawayTemplates.length > 0}
          <SearchableSelect
            id="schedule-giveaway-template"
            bind:value={formTemplateId}
            options={giveawayTemplates.map((t) => ({ id: t.id, name: t.name }))}
            placeholder={m.schedules_form_giveaway_template_placeholder()}
            className="w-full"
          />
        {:else}
          <p class="text-xs text-on-surface-variant ml-2">
            {m.schedules_no_templates()}
            <a href="/giveaways" class="text-primary underline underline-offset-2">{m.schedules_no_templates_link()}</a>
          </p>
        {/if}
      </div>
    {/if}

    <!-- Boost d'XP -->
    {#if formTargets?.xpBoost}
      <div class="grid grid-cols-2 gap-3">
        <label class="space-y-2">
          <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_xp_boost_multiplier()}</span>
          <input
            type="number"
            bind:value={formXpMultiplier}
            min={XP_BOOST_MIN_MULTIPLIER}
            max={XP_BOOST_MAX_MULTIPLIER}
            step="0.1"
            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
          />
        </label>
        <label class="space-y-2">
          <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_xp_boost_hours()}</span>
          <input
            type="number"
            bind:value={formXpHours}
            min="1"
            max={XP_BOOST_TASK_MAX_HOURS}
            step="1"
            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
          />
        </label>
        <p class="col-span-2 text-2xs text-on-surface-variant ml-2">{m.schedules_xp_boost_hint()}</p>
      </div>
    {/if}

    <!-- Salon Discord cible -->
    {#if formTargets?.channel !== 'none'}
      <div class="space-y-2">
        <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_form_target_channel()}</span>
        <SearchableSelect
          id="schedule-target-channel"
          bind:value={formTargetId}
          options={availableChannels.map(c => ({ id: c.id, name: channelDisplayName(c) }))}
          placeholder={m.schedules_form_target_channel_placeholder()}
          className="w-full"
        />
        {#if formType === 'LAUNCH_GIVEAWAY'}
          <p class="text-2xs text-on-surface-variant ml-2">{m.schedules_giveaway_channel_hint()}</p>
        {:else if formType === 'CHANNEL_LOCK'}
          <p class="text-2xs text-on-surface-variant ml-2">{m.schedules_lock_hint()}</p>
        {:else if formType === 'CHANNEL_UNLOCK'}
          <p class="text-2xs text-on-surface-variant ml-2">{m.schedules_unlock_hint()}</p>
        {:else if formType === 'LAUNCH_XP_BOOST'}
          <p class="text-2xs text-on-surface-variant ml-2">{m.schedules_xp_boost_channel_hint()}</p>
        {/if}
      </div>
    {/if}

    <!-- Message après la fermeture ou la réouverture -->
    {#if isNoticeType(formType)}
      <div class="space-y-2">
        <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_notice_label()}</span>
        <FormTextarea ariaLabel={m.schedules_notice_label()}
          bind:value={formMessage}
          placeholder={formType === 'CHANNEL_LOCK' ? m.schedules_notice_lock_ph() : m.schedules_notice_unlock_ph()}
          className="w-full h-20"
        />
        <p class="text-2xs text-on-surface-variant ml-2">{m.schedules_notice_hint()}</p>
      </div>
    {/if}

    <!-- Message programmé -->
    {#if formType === 'SEND_MESSAGE'}
      <div class="space-y-2">
        <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schx_message()}</span>
        <FormTextarea ariaLabel={m.schx_message()}
          bind:value={formMessage}
          placeholder={m.schx_message_ph()}
          className="w-full h-24"
        />
      </div>

      <details class="rounded-lg border border-outline-variant/10 bg-surface-container-high/20 px-4 py-3">
        <summary class="text-xs font-semibold text-on-surface cursor-pointer select-none">{m.schx_embed_optional()}</summary>
        <div class="mt-3 space-y-3">
          <input aria-label={m.schx_embed_title()}
            type="text"
            bind:value={formEmbedTitle}
            placeholder={m.schx_embed_title()}
            class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
          />
          <FormTextarea ariaLabel={m.schx_embed_description()} bind:value={formEmbedDescription} placeholder={m.schx_embed_description()} className="w-full h-20" />
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input aria-label={m.schx_embed_color()}
              type="text"
              bind:value={formEmbedColor}
              placeholder="#5865F2"
              class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none font-mono"
            />
            <input aria-label={m.schx_embed_image()}
              type="text"
              bind:value={formEmbedImageUrl}
              placeholder="https://…"
              class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-2.5 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
            />
          </div>
          <p class="text-2xs text-on-surface-variant">
            {m.schx_embed_hint()}
          </p>
        </div>
      </details>

      <label class="flex items-start gap-3 cursor-pointer px-2 py-2 hover:bg-white/5 rounded-lg transition-colors">
        <input type="checkbox" bind:checked={formAllowMentions} class="w-4 h-4 mt-0.5 rounded text-primary focus:ring-primary border-outline-variant/30" />
        <div>
          <span class="text-xs font-bold text-on-surface">{m.schx_allow_mentions()}</span>
          <p class="text-2xs text-on-surface-variant">
            {m.schx_allow_mentions_hint()}
          </p>
        </div>
      </label>

      <label class="flex items-start gap-3 cursor-pointer px-2 py-2 hover:bg-white/5 rounded-lg transition-colors">
        <input type="checkbox" bind:checked={formRunOnce} class="w-4 h-4 mt-0.5 rounded text-primary focus:ring-primary border-outline-variant/30" />
        <div>
          <span class="text-xs font-bold text-on-surface">{m.schx_run_once()}</span>
          <p class="text-2xs text-on-surface-variant">
            {m.schx_run_once_hint()}
          </p>
        </div>
      </label>
    {/if}

    <!-- Fréquence -->
    <div class="space-y-2">
      <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_form_frequency()}</span>
      <FormSelect ariaLabel={m.schedules_form_frequency()}
        value={formFrequency}
        onchange={(e) => handleFrequencyChange((e.target as HTMLSelectElement).value)}
        className="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none"
      >
        {#each frequencies as freq}
          <option value={freq.key}>{freq.label}</option>
        {/each}
      </FormSelect>
    </div>

    <!-- Expression Cron -->
    {#if formFrequency === 'custom'}
      <div class="space-y-2">
        <span class="block text-xs font-semibold text-on-surface-variant ml-2">{m.schedules_form_cron_expr()}</span>
        <input aria-label={m.schedules_form_cron_expr()}
          type="text"
          bind:value={formCron}
          placeholder={m.schedules_form_cron_placeholder()}
          class="w-full bg-surface-container-high/40 border border-field-border rounded-lg px-4 py-3 text-sm focus:ring-2 focus:ring-primary/30 transition-all text-on-surface focus:outline-none font-mono"
        />
        <p class="text-2xs text-on-surface-variant ml-2">{m.schedules_form_cron_help()}</p>
      </div>
    {/if}

    <!-- Footer Actions -->
    <div class="flex justify-end gap-3 pt-2">
      <ActionButton onClick={() => showCreateModal = false} variant="muted" label={m.schedules_btn_cancel()} />
      <ActionButton onClick={handleSaveSchedule} variant="primary" label={isEditing ? m.schedules_btn_save() : m.schedules_btn_create()} />
    </div>
    <InlineFeedback state={createAction} />
  </div>
</Modal>

<!-- Modal de suppression -->
<Modal bind:open={showDeleteModal} title={m.schedules_modal_delete_title()}>
  <div class="space-y-4">
    <p class="text-sm font-medium">{m.schedules_confirm_delete({ name: selectedSchedule?.name ?? '' })}</p>
    <p class="text-xs text-on-error-container font-bold bg-error/10 border border-error/20 px-4 py-3 rounded-lg flex items-center gap-2">
      <Papicon icon="alert-triangle" size={16} />
      {m.schedules_confirm_delete_warning()}
    </p>
    <div class="flex justify-end gap-3 pt-2">
      <ActionButton onClick={() => showDeleteModal = false} variant="muted" label={m.schedules_btn_cancel()} />
      <ActionButton onClick={handleDeleteSchedule} variant="danger" label={m.schedules_btn_delete()} />
    </div>
    <InlineFeedback state={deleteAction} />
  </div>
</Modal>
