<script lang="ts" module>
  export type TicketTypeField = {
    id: string;
    label: string;
    placeholder: string;
    style: 'SHORT' | 'PARAGRAPH' | 'SELECT' | 'RADIO' | 'FILE';
    required: boolean;
    choices: string[];
    /** Condition d'affichage : id d'un menu ou de boutons plus haut, et la réponse attendue. */
    showIfField?: string;
    showIfValue?: string;
  };

  export type TicketTypeDraft = {
    id: string;
    label: string;
    description: string;
    emoji: string;
    categoryId: string;
    staffRoleId: string;
    staffRoleIds: string[];
    supervisorRoleIds: string[];
    pingRoleIds: string[];
    openerRoleIds: string[];
    welcomeTitle: string;
    welcomeDesc: string;
    embedColor: string;
    embedThumbnail: string;
    embedImage: string;
    embedFooter: string;
    panelChannelId: string;
    panelTitle: string;
    panelDesc: string;
    buttonStyle: 'PRIMARY' | 'SECONDARY' | 'SUCCESS' | 'DANGER';
    mode: '' | 'CHANNEL' | 'DM' | 'THREAD';
    anonymous: boolean;
    staffServerRelay: boolean;
    staffServerChannel: boolean;
    staffServerCategoryId: string;
    /** Tri-état : '' hérite du serveur, 'YES'/'NO' tranchent pour ce type. */
    lockUntilClaim: '' | 'YES' | 'NO';
    requireApproval: '' | 'YES' | 'NO';
    /** Seuils propres au type : `null` hérite du serveur. */
    quotaOpenMax: number | null;
    quotaCooldownMinutes: number | null;
    quotaPeriodMax: number | null;
    quotaReopenMax: number | null;
    formEnabled: boolean;
    /** Proposé sur le formulaire web public. */
    webEnabled: boolean;
    formCustomFields: TicketTypeField[];
  };

  /** Valeurs du serveur que le type hérite : affichées en filigrane. */
  export type TypeEditorDefaults = {
    ticketMode: 'CHANNEL' | 'DM' | 'THREAD';
    lockUntilClaim: boolean;
    approvalEnabled: boolean;
    quotaOpenEnabled: boolean;
    quotaOpenMax: number;
    quotaCooldownEnabled: boolean;
    quotaCooldownMinutes: number;
    quotaPeriodEnabled: boolean;
    quotaPeriodMax: number;
    quotaReopenEnabled: boolean;
    quotaReopenMax: number;
    welcomeTitle: string;
    welcomeDesc: string;
    welcomeColor: string;
    welcomeFooter: string;
  };

  export const TYPE_TABS = ['general', 'access', 'message', 'form', 'rules'] as const;
  export type TypeTab = (typeof TYPE_TABS)[number];
</script>

<!--
  Édition d'un type de ticket, en cinq onglets à hauteur constante : le contenu
  défile dans la zone, la fenêtre ne change jamais de taille d'un onglet à l'autre.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { m } from '../../../i18n';
  import { channelDisplayName } from '../../../channelUtils';
  import { isMissingReference } from '../../../discordReferences';
  import { dashboardStore } from '../../../stores/dashboard.svelte';
  import { toast } from '../../../stores/toast.svelte';
  import Papicon from '../../Papicon.svelte';
  import FormInput from '../../FormInput.svelte';
  import FormTextarea from '../../FormTextarea.svelte';
  import FormSelect from '../../FormSelect.svelte';
  import MultiSelect from '../../MultiSelect.svelte';
  import FormColorPicker from '../../FormColorPicker.svelte';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import SearchableSelect from '../../SearchableSelect.svelte';
  import EmojiPicker from '../../EmojiPicker.svelte';
  import { Button, Segmented } from '../../ui';

  let {
    type = $bindable(),
    defaults,
    staffServerInfo,
    sendingPanel = false,
    onsendpanel,
    preview,
  }: {
    type: TicketTypeDraft;
    defaults: TypeEditorDefaults;
    staffServerInfo: { staffGuildId: string | null; staffGuildName: string | null; categories: { id: string; name: string }[] };
    sendingPanel?: boolean;
    onsendpanel: (typeId: string) => void;
    /** Aperçu du message d'accueil de ce type, fourni par la page. */
    preview: Snippet<[TicketTypeDraft]>;
  } = $props();

  let tab = $state<TypeTab>('general');

  const discordChannels = $derived(dashboardStore.state.discordChannels || []);
  const discordCategories = $derived(dashboardStore.state.discordCategories || []);
  const discordRoles = $derived(dashboardStore.state.discordRoles || []);
  const roleOptions = $derived(discordRoles.map((r) => ({ id: r.id, name: `@${r.name}` })));
  const channelOptions = $derived(discordChannels.map((c) => ({ id: c.id, name: channelDisplayName(c) })));

  const tabOptions = $derived([
    { value: 'general' as const, label: m.tkc2_type_tab_general() },
    { value: 'access' as const, label: m.tkc2_type_tab_access() },
    { value: 'message' as const, label: m.tkc2_type_tab_message() },
    { value: 'form' as const, label: m.tkc2_type_tab_form() },
    { value: 'rules' as const, label: m.tkc2_type_tab_rules() },
  ]);

  const effectiveMode = $derived(type.mode || defaults.ticketMode);
  const inheritedOptions = (value: boolean) => ({
    inherit: m.e1_tickets_type_inherit({ value: value ? m.e1_tickets_type_enabled() : m.e1_tickets_type_disabled() }),
  });

  function addField() {
    if (type.formCustomFields.length >= 5) {
      toast.error(m.e1_tickets_err_max_fields());
      return;
    }
    type.formCustomFields = [
      ...type.formCustomFields,
      {
        id: 'field_' + Math.random().toString(36).substring(2, 10),
        label: m.e1_tickets_default_question_label({ index: type.formCustomFields.length + 1 }),
        placeholder: '',
        style: 'SHORT',
        required: true,
        choices: [],
      },
    ];
  }

  function removeField(fieldId: string) {
    // Une question qui dépendait de celle-ci redevient inconditionnelle plutôt que de n'être plus jamais posée.
    type.formCustomFields = type.formCustomFields
      .filter((field) => field.id !== fieldId)
      .map((field) => (field.showIfField === fieldId ? { ...field, showIfField: '', showIfValue: '' } : field));
  }

  const choicesOf = (field: TicketTypeField) => [...new Set(field.choices.map((choice) => choice.trim()).filter(Boolean))];

  const labelClass = 'mb-1.5 block text-xs font-semibold text-on-surface-variant';
</script>

<div class="tkc-editor">
  <Segmented label={m.tkc2_type_tabs_label()} options={tabOptions} value={tab} onchange={(next) => (tab = next)} stretch />

  <div class="tkc-editor__body" role="group" aria-label={tabOptions.find((option) => option.value === tab)?.label}>
    {#key tab}
      <div class="tkc-editor__pane space-y-4">
        {#if tab === 'general'}
          <label class="block">
            <span class={labelClass}>{m.e1_tickets_type_label()}</span>
            <FormInput type="text" bind:value={type.label} placeholder={m.e1_tickets_type_label_ph()} className="w-full" />
          </label>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-[auto_minmax(0,1fr)]">
            <div>
              <span class={labelClass}>{m.e1_tickets_type_emoji()}</span>
              <EmojiPicker bind:value={type.emoji} />
            </div>
            <label class="block">
              <span class={labelClass}>{m.e1_tickets_type_style()}</span>
              <FormSelect bind:value={type.buttonStyle} className="w-full">
                <option value="PRIMARY">{m.e1_tickets_style_primary()}</option>
                <option value="SECONDARY">{m.e1_tickets_style_secondary()}</option>
                <option value="SUCCESS">{m.e1_tickets_style_success()}</option>
                <option value="DANGER">{m.e1_tickets_style_danger()}</option>
              </FormSelect>
            </label>
          </div>
          <label class="block">
            <span class={labelClass}>{m.e1_tickets_type_desc()}</span>
            <FormTextarea bind:value={type.description} placeholder={m.e1_tickets_type_desc_ph()} className="w-full h-16" />
          </label>
          <label class="block">
            <span class={labelClass}>{m.e1_tickets_type_mode()}</span>
            <FormSelect bind:value={type.mode} className="w-full">
              <option value="">{m.e1_tickets_mode_default()}</option>
              <option value="CHANNEL">{m.e1_tickets_mode_channel_opt()}</option>
              <option value="DM">{m.e1_tickets_mode_dm_opt()}</option>
              <option value="THREAD">{m.e1_tickets_mode_thread_opt()}</option>
            </FormSelect>
          </label>

          {#if effectiveMode === 'DM'}
            <div class="space-y-3">
              <div class="flex items-start gap-3">
                <ToggleSwitch checked={type.anonymous} onToggle={(v) => (type.anonymous = v)} size="sm" ariaLabel={m.e1_tickets_staff_anonymity()} />
                <div>
                  <p class="text-sm font-medium text-on-surface">{m.e1_tickets_staff_anonymity()}</p>
                  <p class="text-xs text-on-surface-variant">{m.e1_tickets_staff_anonymity_desc()}</p>
                </div>
              </div>
              <div class="flex items-start gap-3">
                <ToggleSwitch checked={type.staffServerRelay} onToggle={(v) => (type.staffServerRelay = v)} size="sm" ariaLabel={m.e1_tickets_thread_on_staff_server()} />
                <div>
                  <p class="text-sm font-medium text-on-surface">{m.e1_tickets_thread_on_staff_server()}</p>
                  <p class="text-xs text-on-surface-variant">{m.e1_tickets_thread_on_staff_server_desc()}</p>
                </div>
              </div>
            </div>
          {/if}

          <!-- Ticket interne sur le serveur staff (mode salon uniquement). -->
          {#if staffServerInfo.staffGuildId && effectiveMode === 'CHANNEL'}
            <div class="space-y-3">
              <div class="flex items-start gap-3">
                <ToggleSwitch checked={type.staffServerChannel} onToggle={(v) => (type.staffServerChannel = v)} size="sm" ariaLabel={m.e1_tickets_channel_on_staff_server()} />
                <div>
                  <p class="text-sm font-medium text-on-surface">{m.e1_tickets_channel_on_staff_server()}</p>
                  <p class="text-xs text-on-surface-variant">{m.e1_tickets_channel_on_staff_server_desc({ name: staffServerInfo.staffGuildName ?? '' })}</p>
                </div>
              </div>
              {#if type.staffServerChannel}
                <label class="block">
                  <span class={labelClass}>{m.e1_tickets_staff_server_category()}</span>
                  <SearchableSelect bind:value={type.staffServerCategoryId} options={staffServerInfo.categories.map((c) => ({ id: c.id, name: c.name }))} placeholder={m.e1_tickets_select_category_ph()} className="w-full" />
                  {#if isMissingReference(type.staffServerCategoryId, staffServerInfo.categories)}
                    <p class="mt-1.5 text-2xs text-warning">{m.e1_tickets_missing_ref()}</p>
                  {/if}
                </label>
              {/if}
            </div>
          {/if}
        {:else if tab === 'access'}
          <label class="block">
            <span class={labelClass}>{m.e1_tickets_type_category()}</span>
            <SearchableSelect bind:value={type.categoryId} options={discordCategories.map((c) => ({ id: c.id, name: c.name }))} placeholder={m.e1_tickets_inherited_ph()} className="w-full" />
            {#if isMissingReference(type.categoryId, discordCategories)}
              <p class="mt-1.5 text-2xs text-warning">{m.e1_tickets_missing_ref()}</p>
            {/if}
          </label>
          <div>
            <span class={labelClass}>{m.e1_tickets_type_staff_role()}</span>
            <MultiSelect bind:values={type.staffRoleIds} options={roleOptions} placeholder={m.e1_tickets_inherited_ph()} />
          </div>
          <div>
            <span class={labelClass}>{m.tkr_supervisors()}</span>
            <MultiSelect bind:values={type.supervisorRoleIds} options={roleOptions} placeholder={m.tq_no_role()} />
          </div>
          <div>
            <span class={labelClass}>{m.tkr_ping()}</span>
            <MultiSelect bind:values={type.pingRoleIds} options={roleOptions} placeholder={m.e1_tickets_inherited_ph()} />
          </div>
          <div>
            <span class={labelClass}>{m.tkr_openers()}</span>
            <MultiSelect bind:values={type.openerRoleIds} options={roleOptions} placeholder={m.tkr_everyone()} />
          </div>
        {:else if tab === 'message'}
          <p class="text-xs text-on-surface-variant">{m.tkr_welcome_hint()}</p>
          <label class="block">
            <span class={labelClass}>{m.tkr_welcome_title()}</span>
            <FormInput bind:value={type.welcomeTitle} placeholder={defaults.welcomeTitle} className="w-full" />
          </label>
          <label class="block">
            <span class={labelClass}>{m.tkr_welcome_desc()}</span>
            <FormTextarea bind:value={type.welcomeDesc} placeholder={defaults.welcomeDesc} rows={4} />
          </label>

          <div class="space-y-3 border-t border-outline-variant pt-4">
            <p class="text-xs text-on-surface-variant">{m.tk_look_hint()}</p>
            <div>
              <span class={labelClass}>{m.e1_tickets_field_color()}</span>
              {#if type.embedColor}
                <div class="flex flex-wrap items-center gap-3">
                  <FormColorPicker bind:value={type.embedColor} />
                  <Button size="sm" variant="ghost" onclick={() => (type.embedColor = '')}>{m.tk_look_color_reset()}</Button>
                </div>
              {:else}
                <Button size="sm" onclick={() => (type.embedColor = defaults.welcomeColor || '#5865F2')}>{m.tk_look_color_own()}</Button>
              {/if}
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label class="block">
                <span class={labelClass}>{m.e1_tickets_field_thumbnail()}</span>
                <FormInput type="url" bind:value={type.embedThumbnail} placeholder="https://..." className="w-full" />
              </label>
              <label class="block">
                <span class={labelClass}>{m.e1_tickets_field_image()}</span>
                <FormInput type="url" bind:value={type.embedImage} placeholder="https://..." className="w-full" />
              </label>
            </div>
            <label class="block">
              <span class={labelClass}>{m.e1_tickets_field_footer()}</span>
              <FormInput bind:value={type.embedFooter} placeholder={defaults.welcomeFooter} className="w-full" />
            </label>
            {@render preview(type)}
          </div>

          <div class="space-y-3 border-t border-outline-variant pt-4">
            <p class="text-xs text-on-surface-variant">{m.tkr_panel_hint()}</p>
            <label class="block">
              <span class={labelClass}>{m.tkr_panel_channel()}</span>
              <SearchableSelect bind:value={type.panelChannelId} options={channelOptions} placeholder={m.e1_tickets_select_channel_ph()} className="w-full" />
            </label>
            {#if type.panelChannelId}
              <label class="block">
                <span class={labelClass}>{m.tkr_panel_title()}</span>
                <FormInput bind:value={type.panelTitle} placeholder={type.label} className="w-full" />
              </label>
              <label class="block">
                <span class={labelClass}>{m.tkr_panel_desc()}</span>
                <FormTextarea bind:value={type.panelDesc} placeholder={type.description} rows={3} />
              </label>
              <Button variant="primary" loading={sendingPanel} onclick={() => onsendpanel(type.id)}>{m.tkr_panel_send()}</Button>
            {/if}
          </div>
        {:else if tab === 'form'}
          <div class="flex items-start gap-3">
            <ToggleSwitch checked={type.formEnabled} onToggle={(v) => (type.formEnabled = v)} size="sm" ariaLabel={m.e1_tickets_enable_form()} />
            <div>
              <p class="text-sm font-medium text-on-surface">{m.e1_tickets_enable_form()}</p>
              <p class="text-xs text-on-surface-variant">{m.e1_tickets_enable_form_desc()}</p>
            </div>
          </div>

          {#if type.formEnabled}
            <div class="space-y-3 border-t border-outline-variant pt-4">
              <div class="flex items-center justify-between gap-3">
                <span class="text-sm font-semibold text-on-surface">
                  {m.e1_tickets_custom_questions()}
                  <span class="ml-1 text-xs font-medium text-on-surface-variant tabular-nums">{type.formCustomFields.length}/5</span>
                </span>
                <Button size="sm" icon="plus" disabled={type.formCustomFields.length >= 5} onclick={addField}>{m.e1_tickets_add_question()}</Button>
              </div>

              {#if type.formCustomFields.length === 0}
                <div class="rounded-xl border border-dashed border-outline-variant p-4">
                  <p class="text-sm text-on-surface-variant">{m.e1_tickets_no_question()}</p>
                  <p class="mt-1 text-xs text-on-surface-variant">{m.e1_tickets_no_question_hint()}</p>
                </div>
              {:else}
                <ul class="space-y-3">
                  {#each type.formCustomFields as field, fieldIndex (field.id)}
                    <li class="space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-3">
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-semibold text-primary">{m.e1_tickets_question_number({ index: fieldIndex + 1 })}</span>
                        <Button size="sm" variant="ghost" icon="trash-2" aria-label={m.e1_tickets_type_delete()} onclick={() => removeField(field.id)} />
                      </div>
                      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label class="block">
                          <span class={labelClass}>{m.e1_tickets_field_question()}</span>
                          <FormInput type="text" bind:value={field.label} placeholder={m.e1_tickets_field_question_ph()} className="w-full" />
                        </label>
                        <label class="block">
                          <span class={labelClass}>{m.e1_tickets_field_hint()}</span>
                          <FormInput type="text" bind:value={field.placeholder} placeholder={m.e1_tickets_field_hint_ph()} className="w-full" />
                        </label>
                      </div>
                      <div class="grid grid-cols-1 items-end gap-2 sm:grid-cols-2">
                        <label class="block">
                          <span class={labelClass}>{m.e1_tickets_answer_type()}</span>
                          <FormSelect bind:value={field.style} className="w-full">
                            <option value="SHORT">{m.e1_tickets_answer_short()}</option>
                            <option value="PARAGRAPH">{m.e1_tickets_answer_paragraph()}</option>
                            <option value="SELECT">{m.e1_tickets_answer_select()}</option>
                            <option value="RADIO">{m.e1_tickets_answer_radio()}</option>
                            <option value="FILE">{m.e1_tickets_answer_file()}</option>
                          </FormSelect>
                        </label>
                        <label class="flex h-10 items-center gap-2 text-sm text-on-surface">
                          <ToggleSwitch checked={field.required} onToggle={(v) => (field.required = v)} size="sm" ariaLabel={m.e1_tickets_field_required()} />
                          {m.e1_tickets_field_required()}
                        </label>
                      </div>
                      {#if field.style === 'SELECT' || field.style === 'RADIO'}
                        {@const maxChoices = field.style === 'RADIO' ? 5 : 25}
                        <fieldset class="space-y-2">
                          <legend class={labelClass}>{m.e1_tickets_field_choices()}</legend>
                          {#each field.choices as _, choiceIndex}
                            <div class="flex items-center gap-2">
                              <div class="min-w-0 flex-1">
                                <FormInput type="text" bind:value={field.choices[choiceIndex]} ariaLabel={m.e1_tickets_field_choice_ph({ index: choiceIndex + 1 })} placeholder={m.e1_tickets_field_choice_ph({ index: choiceIndex + 1 })} className="w-full" />
                              </div>
                              <Button size="sm" variant="ghost" icon="trash-2" aria-label={m.e1_tickets_field_choice_remove({ index: choiceIndex + 1 })} onclick={() => field.choices.splice(choiceIndex, 1)} />
                            </div>
                          {/each}
                          <Button size="sm" icon="plus" disabled={field.choices.length >= maxChoices} onclick={() => field.choices.push('')}>{m.e1_tickets_field_choice_add()}</Button>
                          {#if field.style === 'RADIO'}
                            <p class="text-2xs text-on-surface-variant">{m.e1_tickets_field_choices_radio_hint()}</p>
                          {/if}
                        </fieldset>
                      {/if}
                      {#if field.style === 'SELECT' || field.style === 'RADIO' || field.style === 'FILE'}
                        {@const earlier = type.formCustomFields.slice(0, fieldIndex).filter((other) => other.style === 'SELECT' || other.style === 'RADIO')}
                        {#if earlier.length > 0}
                          <div class="grid gap-3 sm:grid-cols-2">
                            <label class="block">
                              <span class={labelClass}>{m.tkbr_condition()}</span>
                              <FormSelect ariaLabel={m.tkbr_condition()} bind:value={field.showIfField} onchange={() => (field.showIfValue = '')} className="w-full">
                                <option value="">{m.tkbr_always()}</option>
                                {#each earlier as other (other.id)}
                                  <option value={other.id}>{m.tkbr_when({ question: other.label })}</option>
                                {/each}
                              </FormSelect>
                            </label>
                            {#if field.showIfField}
                              <label class="block">
                                <span class={labelClass}>{m.tkbr_value()}</span>
                                <FormSelect ariaLabel={m.tkbr_value()} bind:value={field.showIfValue} className="w-full">
                                  <option value="">{m.tkbr_pick()}</option>
                                  {#each choicesOf(earlier.find((other) => other.id === field.showIfField) ?? field) as choice (choice)}
                                    <option value={choice}>{choice}</option>
                                  {/each}
                                </FormSelect>
                              </label>
                            {/if}
                          </div>
                        {/if}
                        <p class="flex items-start gap-1.5 text-2xs leading-snug text-primary">
                          <Papicon icon="info" size={12} class="mt-px shrink-0" />{m.e1_tickets_field_interactive_hint()}
                        </p>
                      {/if}
                    </li>
                  {/each}
                </ul>
              {/if}
            </div>
          {/if}
        {:else if tab === 'rules'}
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label class="block">
              <span class={labelClass}>{m.e1_tickets_type_lock_until_claim()}</span>
              <FormSelect bind:value={type.lockUntilClaim} className="w-full">
                <option value="">{inheritedOptions(defaults.lockUntilClaim).inherit}</option>
                <option value="YES">{m.e1_tickets_type_enabled()}</option>
                <option value="NO">{m.e1_tickets_type_disabled()}</option>
              </FormSelect>
            </label>
            <label class="block">
              <span class={labelClass}>{m.e1_tickets_type_require_approval()}</span>
              <FormSelect bind:value={type.requireApproval} className="w-full">
                <option value="">{inheritedOptions(defaults.approvalEnabled).inherit}</option>
                <option value="YES">{m.e1_tickets_type_enabled()}</option>
                <option value="NO">{m.e1_tickets_type_disabled()}</option>
              </FormSelect>
            </label>
          </div>

          <!-- Seuils de quota propres au type : seuls les quotas actifs au niveau du serveur se surchargent. -->
          {#if defaults.quotaOpenEnabled || defaults.quotaCooldownEnabled || defaults.quotaPeriodEnabled || defaults.quotaReopenEnabled}
            <div class="grid grid-cols-1 gap-3 border-t border-outline-variant pt-4 sm:grid-cols-2">
              {#if defaults.quotaOpenEnabled}
                <label class="block">
                  <span class={labelClass}>{m.tq_open_max()}</span>
                  <input type="number" class="input w-full" bind:value={type.quotaOpenMax} min={1} max={50} placeholder={m.e1_tickets_type_inherit({ value: String(defaults.quotaOpenMax) })} />
                </label>
              {/if}
              {#if defaults.quotaCooldownEnabled}
                <label class="block">
                  <span class={labelClass}>{m.tq_cooldown_minutes()}</span>
                  <input type="number" class="input w-full" bind:value={type.quotaCooldownMinutes} min={1} max={10080} placeholder={m.e1_tickets_type_inherit({ value: String(defaults.quotaCooldownMinutes) })} />
                </label>
              {/if}
              {#if defaults.quotaPeriodEnabled}
                <label class="block">
                  <span class={labelClass}>{m.tq_period_max()}</span>
                  <input type="number" class="input w-full" bind:value={type.quotaPeriodMax} min={1} max={500} placeholder={m.e1_tickets_type_inherit({ value: String(defaults.quotaPeriodMax) })} />
                </label>
              {/if}
              {#if defaults.quotaReopenEnabled}
                <label class="block">
                  <span class={labelClass}>{m.tq_reopen_max()}</span>
                  <input type="number" class="input w-full" bind:value={type.quotaReopenMax} min={1} max={50} placeholder={m.e1_tickets_type_inherit({ value: String(defaults.quotaReopenMax) })} />
                </label>
              {/if}
            </div>
          {:else}
            <p class="border-t border-outline-variant pt-4 text-xs text-on-surface-variant">{m.tkc2_type_no_quota()}</p>
          {/if}
        {/if}
      </div>
    {/key}
  </div>
</div>

<style>
  .tkc-editor {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  /* Hauteur constante : un onglet court ne rapetisse pas la fenêtre. */
  .tkc-editor__body {
    height: min(52vh, 32rem);
    overflow-y: auto;
    padding-right: 0.25rem;
  }

  @media (max-width: 767px) {
    .tkc-editor__body {
      height: auto;
      min-height: 50vh;
      overflow: visible;
    }
  }

  .tkc-editor__pane {
    animation: tkc-in 180ms ease;
  }

  @keyframes tkc-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tkc-editor__pane {
      animation: none;
    }
  }
</style>
