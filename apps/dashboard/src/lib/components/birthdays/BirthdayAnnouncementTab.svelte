<script lang="ts">
  import { BIRTHDAY_EXTRA_MESSAGES_MAX, BIRTHDAY_MESSAGE_MAX } from '@kotbo/shared';
  import { sendBirthdayTest } from '../../api';
  import { authStore } from '../../stores/auth.svelte';
  import { imageValid, isTooLong, messagesValid, toSettings, withNone, type BirthdayForm } from '../../birthdayForm';
  import { fillBirthdayTemplate } from '../../birthdayPreview';
  import type { MacroOption } from '../../macros';
  import SearchableSelect from '../SearchableSelect.svelte';
  import MacroTextField from '../MacroTextField.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import FormColorPicker from '../FormColorPicker.svelte';
  import BirthdayPreview from '../BirthdayPreview.svelte';
  import Field from '../ui/Field.svelte';
  import Button from '../ui/Button.svelte';
  import BirthdaySectionHeader from './BirthdaySectionHeader.svelte';
  import { m } from '../../i18n';

  let {
    form = $bindable(),
    canManageSettings,
    channelOptions,
  }: {
    form: BirthdayForm;
    canManageSettings: boolean;
    channelOptions: Array<{ id: string; name: string }>;
  } = $props();

  const memberMacros: MacroOption[] = [
    { token: '{user}', get label() { return m.bdy_var_user(); } },
    { token: '{nom}', get label() { return m.bdy_var_name(); } },
    { token: '{serveur}', get label() { return m.bdy_var_server(); } },
  ];
  const groupMacros: MacroOption[] = [
    { token: '{users}', get label() { return m.bdy_var_users(); } },
    { token: '{serveur}', get label() { return m.bdy_var_server(); } },
  ];

  const imageOk = $derived(imageValid(form));
  const formValid = $derived(messagesValid(form) && imageOk);
  const tooLongError = (text: string) => (isTooLong(text) ? m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX }) : '');

  /** Le sélecteur d'heure du navigateur, limité aux heures pleines : le bot annonce à l'heure pile. */
  const announceTime = $derived(`${String(form.announceHour).padStart(2, '0')}:00`);
  function setAnnounceTime(value: string) {
    const hour = Number.parseInt(value.split(':')[0] ?? '', 10);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) form.announceHour = hour;
  }

  function addExtraMessage() {
    if (form.extraMessages.length < BIRTHDAY_EXTRA_MESSAGES_MAX) form.extraMessages = [...form.extraMessages, ''];
  }

  function removeExtraMessage(index: number) {
    form.extraMessages = form.extraMessages.filter((_, position) => position !== index);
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
    ? fillBirthdayTemplate(form.groupMessage, m.bdy_default_group({ users: '{users}' }), sample)
    : fillBirthdayTemplate(previewTemplate, m.bdy_default_message({ user: '{user}' }), sample));

  let sendingTest = $state(false);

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
</script>

<div class="space-y-6">
  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <BirthdaySectionHeader icon="Clock" title={m.bdy_section_when_title()} description={m.bdy_section_when_desc()} />
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <Field id="bdy-channel" label={m.bdy_channel_label()} hint={m.bdy_channel_hint()}>
        {#snippet children(id, describedBy)}
          <SearchableSelect {describedBy}
            {id}
            bind:value={form.channelId}
            options={withNone(channelOptions, m.bdy_channel_none())}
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
    <BirthdaySectionHeader icon="MessageSquare" title={m.bdy_section_messages_title()} description={m.bdy_section_messages_desc()} />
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
      error={tooLongError(form.message)}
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
              error={tooLongError(form.extraMessages[index])}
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
      placeholder={m.bdy_default_group({ users: '{users}' })}
      disabled={!canManageSettings}
      error={tooLongError(form.groupMessage)}
    />
  </section>

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <BirthdaySectionHeader icon="Palette" title={m.bdy_section_style_title()} description={m.bdy_section_style_desc()} />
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
      <Field id="bdy-image" label={m.bdy_image_label()} hint={m.bdy_image_hint()} error={imageOk ? '' : m.bdy_image_invalid()}>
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

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <BirthdaySectionHeader icon="Mail" title={m.bdy_section_dm_title()} description={m.bdy_section_dm_desc()} />
    <div class="flex items-start justify-between gap-4">
      <div>
        <p class="text-sm font-semibold">{m.bdy_dm_label()}</p>
        <p class="text-xs text-on-surface-variant">{m.bdy_dm_hint()}</p>
      </div>
      <ToggleSwitch checked={form.dmEnabled} disabled={!canManageSettings} ariaLabel={m.bdy_dm_label()} onToggle={(value) => (form.dmEnabled = value)} />
    </div>
    {#if form.dmEnabled}
      <MacroTextField
        id="bdy-dm"
        label={m.bdy_dm_message_label()}
        hint={m.bdy_dm_message_hint({ max: BIRTHDAY_MESSAGE_MAX })}
        bind:value={form.dmMessage}
        macros={memberMacros}
        labelled
        multiline
        rows={2}
        placeholder={m.bdy_dm_message_placeholder({ server: sample.server })}
        disabled={!canManageSettings}
        error={tooLongError(form.dmMessage)}
      />
    {/if}
  </section>

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
    <BirthdaySectionHeader icon="Eye" title={m.bdy_preview_heading()} description={m.bdy_section_preview_desc()} />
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
