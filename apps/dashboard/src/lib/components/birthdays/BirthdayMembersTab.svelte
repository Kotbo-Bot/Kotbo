<script lang="ts">
  import { onDestroy } from 'svelte';
  import { fetchBirthdayCalendarPreview, postBirthdayPanel } from '../../api';
  import { withNone, type BirthdayForm } from '../../birthdayForm';
  import SearchableSelect from '../SearchableSelect.svelte';
  import Callout from '../ui/Callout.svelte';
  import Field from '../ui/Field.svelte';
  import Button from '../ui/Button.svelte';
  import BirthdaySectionHeader from './BirthdaySectionHeader.svelte';
  import { m } from '../../i18n';

  let {
    form = $bindable(),
    panelChannelId = $bindable(''),
    panelText = $bindable(''),
    canManageSettings,
    channelOptions,
  }: {
    form: BirthdayForm;
    /** Brouillon du message d'inscription, gardé par la page d'un onglet à l'autre. */
    panelChannelId?: string;
    panelText?: string;
    canManageSettings: boolean;
    channelOptions: Array<{ id: string; name: string }>;
  } = $props();

  let postingPanel = $state(false);

  let previewUrl = $state<string | null>(null);
  let loadingPreview = $state(false);
  let previewFailed = $state(false);

  /** L'image vient du bot, dessinée avec les seuls membres qui l'acceptent. */
  async function loadPreview() {
    loadingPreview = true;
    previewFailed = false;
    try {
      const url = await fetchBirthdayCalendarPreview();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = url;
      previewFailed = !url;
    } finally {
      loadingPreview = false;
    }
  }

  onDestroy(() => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  });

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
</script>

<div class="space-y-6">
  <Callout variant="info" title={m.bdy_how_title()}>
    {m.bdy_how_body()}
  </Callout>

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <BirthdaySectionHeader icon="UserPlus" title={m.bdy_panel_heading()} description={m.bdy_panel_desc()} />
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
    <BirthdaySectionHeader icon="Calendar" title={m.bdy_calendar_label()} description={m.bdy_calendar_hint()} />
    <Field id="bdy-calendar" label={m.bdy_calendar_channel_label()}>
      {#snippet children(id, describedBy)}
        <SearchableSelect {describedBy}
          {id}
          bind:value={form.calendarChannelId}
          options={withNone(channelOptions, m.bdy_calendar_none())}
          placeholder={m.bdy_channel_placeholder()}
          disabled={!canManageSettings}
        />
      {/snippet}
    </Field>
    <div class="space-y-3">
      <div class="flex flex-wrap items-center gap-3">
        <Button size="sm" icon="Image" loading={loadingPreview} disabled={loadingPreview} onclick={loadPreview}>
          {previewUrl ? m.bdy_calendar_preview_refresh() : m.bdy_calendar_preview_button()}
        </Button>
        <p class="text-xs text-on-surface-variant">{m.bdy_calendar_preview_hint()}</p>
      </div>
      {#if previewFailed}
        <p class="text-sm text-error" role="alert">{m.bdy_calendar_preview_error()}</p>
      {/if}
      {#if previewUrl}
        <img src={previewUrl} alt={m.bdy_calendar_preview_alt()} class="w-full max-w-2xl rounded-lg border border-outline-variant/30" />
      {/if}
    </div>
  </section>

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <BirthdaySectionHeader icon="Bell" title={m.bdy_reminder_label()} description={m.bdy_reminder_hint()} />
    <Field id="bdy-reminder" label={m.bdy_reminder_channel_label()}>
      {#snippet children(id, describedBy)}
        <SearchableSelect {describedBy}
          {id}
          bind:value={form.reminderChannelId}
          options={withNone(channelOptions, m.bdy_reminder_none())}
          placeholder={m.bdy_channel_placeholder()}
          disabled={!canManageSettings}
        />
      {/snippet}
    </Field>
  </section>
</div>
