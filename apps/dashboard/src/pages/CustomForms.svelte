<script lang="ts">
  import { publicOrigin } from '../lib/publicPaths';
  import { dialogFocus } from '../lib/actions/dialogFocus';
  import { explainDisabled } from '../lib/actions/explainDisabled';
  import { onMount } from 'svelte';
  import { DEMO_BASE } from '../lib/demo/mode';
  import { router } from 'tinro';
  import { authStore } from '../lib/stores/auth.svelte';
  import { fetchStaffHierarchies, dashboardFetch } from '../lib/api';
  import Papicon from '../lib/components/Papicon.svelte';
  import RefreshButton from '../lib/components/RefreshButton.svelte';
  import FormInput from '../lib/components/FormInput.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import RecruitmentFlowEditor from '../lib/components/recruitment/RecruitmentFlowEditor.svelte';
  import RecruitmentPanels from '../lib/components/recruitment/RecruitmentPanels.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { toLocalInputValue } from '../lib/datetimeLocal';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { m } from '../lib/i18n';
  import { bot } from '../lib/stores/botLocale.svelte';

  import { errorMessage } from '@kotbo/shared';
  type CustomForm = {
    id: string;
    name: string;
    description?: string | null;
    isActive: boolean;
    isRecruitment: boolean;
    requiresDiscordAuth: boolean;
    hierarchyId?: string | null;
    recruitmentFlow?: unknown;
    maxPendingCandidatures?: number | null;
    maxSubmissionsPerUser?: number | null;
    closesAt?: string | null;
    maxSubmissions?: number | null;
    maxAcceptedCandidatures?: number | null;
    acceptedCapMode?: string;
    autoClosedReason?: string | null;
    _count?: { submissions?: number };
  };
  let forms = $state<CustomForm[]>([]);
  let hierarchies = $state<Array<{ id: string; name: string; roles?: Array<{ name: string; hierarchyId?: string | null }> }>>([]);
  let loading = $state(true);
  let error = $state('');

  // Creation modal state
  let showCreateModal = $state(false);
  let newFormName = $state('');
  let newFormDescription = $state('');

  const createAction = createAsyncActionState();
  const deleteAction = createAsyncActionState();
  const duplicateAction = createAsyncActionState();

  /** Pourquoi Kotbo a fermé le formulaire lui-même. */
  const CLOSED_NOTES: Record<string, () => string> = {
    PENDING: m.cf_autoclose_closed_pending,
    ACCEPTED: m.cf_autoclose_closed_accepted,
    DATE: m.cf_closed_date,
    FULL: m.cf_closed_full,
  };

  async function fetchForms() {
    if (!authStore.selectedGuildId) return;
    loading = true;
    try {
      const res = await dashboardFetch(`/custom-forms`);
      if (!res.ok) throw new Error(m.cfm_load_failed());
      const data = await res.json();
      forms = data.forms || [];
    } catch (err) {
      error = errorMessage(err);
    } finally {
      loading = false;
    }
  }

  async function createForm() {
    if (!newFormName.trim()) return;

    await createAction.run(async () => {
      const res = await dashboardFetch(`/custom-forms`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: newFormName,
          description: newFormDescription || undefined,
          structure: {
            title: newFormName,
            description: newFormDescription,
            fields: [
              {
                id: 'field_name',
                type: 'short_text',
                label: m.bot_form_name_field({}, bot()),
                required: true
              }
            ]
          }
        })
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || m.cfm_create_failed());
      }

      const createdData = await res.json();
      await fetchForms();
      showCreateModal = false;
      newFormName = '';
      newFormDescription = '';
      
      // Redirect to builder
      router.goto(`/forms/builder/${createdData.form.id}`);
      return true;
    }, { successMessage: m.cf_created_success() });
  }

  async function deleteForm(formId: string) {
    if (!(await confirmDialog.danger(m.cf_delete_confirm_title(), m.cf_delete_confirm_desc()))) return;

    await deleteAction.run(async () => {
      const res = await dashboardFetch(`/custom-forms/${formId}`, {
        method: 'DELETE'
        });
      if (!res.ok) throw new Error(m.cfm_delete_failed());
      await fetchForms();
      return true;
    }, { successMessage: m.cf_delete_success() });
  }

  async function duplicateForm(form: CustomForm) {
    await duplicateAction.run(async () => {
      const res = await dashboardFetch(`/custom-forms/${form.id}/duplicate`, {
        method: 'POST',
        payload: { name: m.cf_copy_name({ name: form.name }) },
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || m.cfm_create_failed());
      await fetchForms();
      return true;
    }, { successMessage: m.cf_duplicated() });
  }

  const closesAtInput = (form: CustomForm) => (form.closesAt ? toLocalInputValue(new Date(form.closesAt)) : '');

  /** À la sortie du champ : pendant la frappe, une année incomplète passerait pour une date passée. */
  async function saveClosesAt(form: CustomForm, input: HTMLInputElement) {
    if (input.value === closesAtInput(form)) return;
    const saved = await patchForm(form.id, { closesAt: input.value ? new Date(input.value).toISOString() : null });
    if (!saved) input.value = closesAtInput(form);
  }

  async function fetchHierarchies() {
    try {
      const data = await fetchStaffHierarchies();
      hierarchies = data?.hierarchies || data || [];
    } catch {
      hierarchies = [];
    }
  }

  async function updateFormHierarchy(formId: string, hierarchyId: string) {
    try {
      const res = await dashboardFetch(`/custom-forms/${formId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ hierarchyId: hierarchyId || null })
      });
      if (res.ok) {
        toast.success(hierarchyId ? m.cf_hierarchy_linked() : m.cf_hierarchy_unlinked());
        await fetchForms();
      } else {
        toast.error(m.cf_config_error());
      }
    } catch {
      toast.error(m.cf_network_error());
    }
  }

  async function toggleRecruitment(formId: string, value: boolean) {
    try {
      const res = await dashboardFetch(`/custom-forms/${formId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ isRecruitment: value })
      });
      if (res.ok) {
        toast.success(value ? m.cf_recruitment_linked() : m.cf_recruitment_unlinked());
        await fetchForms();
      } else {
        toast.error(m.cf_config_error());
      }
    } catch {
      toast.error(m.cf_network_error());
    }
  }

  async function patchForm(formId: string, payload: Record<string, unknown>): Promise<boolean> {
    const res = await dashboardFetch(`/custom-forms/${formId}`, { method: 'PATCH', payload }).catch(() => null);
    if (res?.ok) {
      toast.success(m.cf_autoclose_saved());
      await fetchForms();
      return true;
    }
    toast.error((await res?.json().catch(() => null))?.error || m.cf_config_error());
    return false;
  }

  async function toggleRequiresAuth(formId: string, value: boolean) {
    try {
      const res = await dashboardFetch(`/custom-forms/${formId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ requiresDiscordAuth: value })
      });
      if (res.ok) {
        toast.success(value ? m.cf_auth_required() : m.cf_auth_not_required());
        await fetchForms();
      } else {
        toast.error(m.cf_config_error());
      }
    } catch {
      toast.error(m.cf_network_error());
    }
  }

  async function toggleActive(formId: string, value: boolean) {
    try {
      const res = await dashboardFetch(`/custom-forms/${formId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ isActive: value })
      });
      if (res.ok) {
        toast.success(value ? m.cf_activated() : m.cf_deactivated());
        await fetchForms();
      } else {
        toast.error((await res.json().catch(() => null))?.error || m.cf_config_error());
      }
    } catch {
      toast.error(m.cf_network_error());
    }
  }

  onMount(() => {
    fetchForms();
    fetchHierarchies();
  });
</script>

<ModulePage
  title={m.cf_page_title()}
  description={m.cf_page_desc()}
  icon="description"
  featureKey="custom_forms"
>
  {#snippet actions()}
    <div class="flex items-center gap-3">
      <RefreshButton onClick={fetchForms} loading={loading} label={m.common_refresh()} />
      <button 
        onclick={() => showCreateModal = true}
        class="btn btn-primary"
      >
        <Papicon icon="add" size={16} />
        {m.cf_new_form()}
      </button>
    </div>
  {/snippet}

  <div class="space-y-8">
    {#if loading && forms.length === 0}
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {#each Array(3) as _}
          <div class="bg-surface-container-low/40 border border-outline-variant/10 rounded-xl p-6 animate-pulse">
            <div class="h-6 bg-surface-container rounded-lg w-3/4 mb-4"></div>
            <div class="h-4 bg-surface-container rounded-lg w-1/2 mb-2"></div>
            <div class="h-20 bg-surface-container rounded-xl mt-4"></div>
          </div>
        {/each}
      </div>
    {:else if error}
      <div class="rounded-xl border border-error/20 bg-error/10 px-8 py-10 text-center">
        <Papicon icon="error" size={48} class="text-error mb-4" />
        <p class="text-xl font-bold text-error">{error}</p>
      </div>
    {:else if forms.length === 0}
      <div class="flex flex-col items-center justify-center py-32 text-on-surface-variant border-2 border-dashed border-outline-variant/10 rounded-[4rem] bg-surface-container-low/20">
        <div class="w-24 h-24 rounded-xl bg-surface-container flex items-center justify-center mb-6 shadow-inner text-purple-400">
          <Papicon icon="description" size={48} />
        </div>
        <h3 class="text-2xl font-semibold tracking-tight text-on-surface font-sans">{m.cf_no_form_title()}</h3>
        <p class="mt-3 text-sm max-w-sm text-center font-sans">
          {m.cf_no_form_desc()}
        </p>
      </div>
    {:else}
      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {#each forms as form (form.id)}
          <div class="bg-surface-container-low/40 border border-outline-variant/10 rounded-xl p-6 hover:bg-surface-container-low transition-all group relative overflow-hidden flex flex-col justify-between">
            <div>
              <div class="flex items-start justify-between mb-4">
                <div class="flex-1 min-w-0">
                  <h3 class="text-lg font-semibold text-on-surface truncate font-sans">{form.name}</h3>
                  {#if form.description}
                    <p class="text-sm text-on-surface-variant mt-1 line-clamp-2 font-sans">{form.description}</p>
                  {/if}
                </div>
              </div>

              <div class="space-y-4 mb-6 pt-2 border-t border-outline-variant/5">
                <div class="flex items-center justify-between text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2">
                    <Papicon icon="link" size={14} />
                    {m.cf_public_link()}
                  </span>
                  <div class="flex items-center gap-1 min-w-0 max-w-[150px]">
                    <span class="truncate text-2xs font-mono">{publicOrigin()}{DEMO_BASE}/form/{form.id}</span>
                    <button
                      onclick={() => {
                        navigator.clipboard.writeText(`${publicOrigin()}${DEMO_BASE}/form/${form.id}`);
                        toast.success(m.cf_copy_link_toast());
                      }}
                      class="p-1 rounded-md hover:bg-surface-container-high transition-colors shrink-0"
                      title={m.cf_copy_link_title()}
                    >
                      <Papicon icon="content_copy" size={12} />
                    </button>
                  </div>
                </div>

                <div class="flex items-center justify-between text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2">
                    <Papicon icon="assignment_turned_in" size={14} />
                    {m.cf_submissions_label()}
                  </span>
                  <span class="font-bold text-on-surface">{form._count?.submissions || 0}</span>
                </div>

                <div class="flex items-center justify-between text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2">
                    <Papicon icon="work" size={14} />
                    {m.cf_recruitment_link()}
                  </span>
                  <ToggleSwitch
                    checked={form.isRecruitment}
                    onToggle={(v: boolean) => toggleRecruitment(form.id, v)}
                  />
                </div>

                <div class="flex items-center justify-between text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2">
                    <Papicon icon="lock" size={14} />
                    {m.cf_discord_auth_label()}
                  </span>
                  <ToggleSwitch
                    checked={form.isRecruitment || form.requiresDiscordAuth || !!form.maxSubmissionsPerUser}
                    disabled={form.isRecruitment || !!form.maxSubmissionsPerUser}
                    onToggle={(v: boolean) => toggleRequiresAuth(form.id, v)}
                  />
                </div>

                <label class="flex items-center justify-between gap-3 text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2">
                    <Papicon icon="repeat" size={14} />
                    {m.cf_max_per_user()}
                  </span>
                  <input type="number" min="0" max="10000" value={form.maxSubmissionsPerUser ?? ''} placeholder="∞"
                    aria-describedby="cf-max-per-user-{form.id}"
                    onchange={(e) => patchForm(form.id, { maxSubmissionsPerUser: Number((e.currentTarget as HTMLInputElement).value) || null })}
                    class="w-20 bg-surface-container rounded-lg px-2 py-1 text-2xs font-semibold outline-none border border-field-border focus:border-primary" />
                </label>
                <p id="cf-max-per-user-{form.id}" class="text-2xs text-on-surface-variant font-sans -mt-2">{m.cf_max_per_user_hint()}</p>

                <label class="flex items-center justify-between gap-3 text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2">
                    <Papicon icon="group" size={14} />
                    {m.cf_max_total()}
                  </span>
                  <input type="number" min="0" max="10000" value={form.maxSubmissions ?? ''} placeholder="∞"
                    onchange={(e) => patchForm(form.id, { maxSubmissions: Number((e.currentTarget as HTMLInputElement).value) || null })}
                    class="w-20 bg-surface-container rounded-lg px-2 py-1 text-2xs font-semibold outline-none border border-field-border focus:border-primary" />
                </label>

                <label class="flex items-center justify-between gap-3 text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2 shrink-0">
                    <Papicon icon="schedule" size={14} />
                    {m.cf_closes_at()}
                  </span>
                  <input type="datetime-local" value={closesAtInput(form)}
                    onblur={(e) => saveClosesAt(form, e.currentTarget as HTMLInputElement)}
                    class="min-w-0 bg-surface-container rounded-lg px-2 py-1 text-2xs font-semibold outline-none border border-field-border focus:border-primary" />
                </label>
                {#if form.isRecruitment}
                  <p class="text-2xs text-on-surface-variant font-sans -mt-2">
                    {m.cf_discord_auth_always()}
                  </p>

                  <div class="flex items-center justify-between text-xs text-on-surface-variant font-sans gap-3">
                    <span class="flex items-center gap-2 shrink-0">
                      <Papicon icon="account_tree" size={14} />
                      {m.cf_target_hierarchy()}
                    </span>
                    <select aria-label={m.cf_target_hierarchy()}
                      value={form.hierarchyId || ''}
                      onchange={(e) => updateFormHierarchy(form.id, (e.currentTarget as HTMLSelectElement).value)}
                      class="min-w-0 max-w-40 bg-surface-container rounded-lg px-2 py-1.5 text-2xs font-semibold outline-none border border-field-border focus:border-primary"
                    >
                      <option value="">{m.cf_hierarchy_lowest_role()}</option>
                      {#each hierarchies as h}
                        <option value={h.id}>{h.name}</option>
                      {/each}
                    </select>
                  </div>
                  {#if hierarchies.length > 0}
                    <p class="text-2xs text-on-surface-variant font-sans -mt-2">
                      {m.cf_hierarchy_hint()}
                    </p>
                  {/if}

                  {#key form.hierarchyId}
                    <RecruitmentFlowEditor
                      flow={form.recruitmentFlow}
                      hierarchyId={form.hierarchyId}
                      grades={hierarchies.flatMap((h) => h.roles ?? [])}
                      onsave={(recruitmentFlow) => patchForm(form.id, { recruitmentFlow })}
                    />
                  {/key}

                  <div class="space-y-2 rounded-lg bg-surface-container/40 p-3 text-xs text-on-surface-variant font-sans">
                    <p class="flex items-center gap-2 font-semibold text-on-surface"><Papicon icon="lock_clock" size={14} />{m.cf_autoclose_title()}</p>
                    <label class="flex items-center justify-between gap-3">
                      <span>{m.cf_autoclose_pending()}</span>
                      <input type="number" min="0" max="10000" value={form.maxPendingCandidatures ?? ''} placeholder="∞"
                        onchange={(e) => patchForm(form.id, { maxPendingCandidatures: Number((e.currentTarget as HTMLInputElement).value) || null })}
                        class="w-20 bg-surface-container rounded-lg px-2 py-1 text-2xs font-semibold outline-none border border-field-border focus:border-primary" />
                    </label>
                    <label class="flex items-center justify-between gap-3">
                      <span>{m.cf_autoclose_accepted()}</span>
                      <input type="number" min="0" max="10000" value={form.maxAcceptedCandidatures ?? ''} placeholder="∞"
                        onchange={(e) => patchForm(form.id, { maxAcceptedCandidatures: Number((e.currentTarget as HTMLInputElement).value) || null })}
                        class="w-20 bg-surface-container rounded-lg px-2 py-1 text-2xs font-semibold outline-none border border-field-border focus:border-primary" />
                    </label>
                    {#if form.maxAcceptedCandidatures}
                      <select aria-label={m.cf_autoclose_title()}
                        value={form.acceptedCapMode}
                        onchange={(e) => patchForm(form.id, { acceptedCapMode: (e.currentTarget as HTMLSelectElement).value })}
                        class="w-full bg-surface-container rounded-lg px-2 py-1.5 text-2xs font-semibold outline-none border border-field-border focus:border-primary"
                      >
                        <option value="RESET">{m.cf_autoclose_mode_reset()}</option>
                        <option value="TOTAL">{m.cf_autoclose_mode_total()}</option>
                      </select>
                    {/if}
                  </div>
                {/if}

                <div class="flex items-center justify-between text-xs text-on-surface-variant font-sans">
                  <span class="flex items-center gap-2">
                    <Papicon icon="visibility" size={14} />
                    {m.cf_active_label()}
                  </span>
                  <ToggleSwitch
                    checked={form.isActive}
                    onToggle={(v: boolean) => toggleActive(form.id, v)}
                  />
                </div>
                {#if form.autoClosedReason && CLOSED_NOTES[form.autoClosedReason]}
                  <p class="text-2xs text-warning font-sans -mt-2">{CLOSED_NOTES[form.autoClosedReason]?.()}</p>
                {/if}
              </div>
            </div>

            <div class="flex gap-2 w-full pt-4 border-t border-outline-variant/10">
              <button
                onclick={() => router.goto(`/forms/builder/${form.id}`)}
                class="flex-1 px-3 py-2.5 rounded-xl bg-primary/10 text-primary text-body-sm font-medium hover:bg-primary/20 transition-all flex items-center justify-center gap-1.5"
                title={m.cf_btn_edit()}
              >
                <Papicon icon="edit" size={13} />
                {m.cf_btn_edit()}
              </button>
              <button
                onclick={() => router.goto(`/forms/${form.id}/responses`)}
                class="flex-1 px-3 py-2.5 rounded-xl bg-surface-container text-on-surface-variant text-body-sm font-medium hover:bg-surface-container-high transition-all flex items-center justify-center gap-1.5"
                title={m.cf_btn_responses()}
              >
                <Papicon icon="assignment" size={13} />
                {m.cf_btn_responses()}
              </button>
              <button
                onclick={() => duplicateForm(form)}
                disabled={duplicateAction.state.loading}
                class="px-3 py-2.5 rounded-xl bg-surface-container text-on-surface-variant text-body-sm font-medium hover:bg-surface-container-high transition-all disabled:opacity-50"
                title={m.cf_duplicate()}
                aria-label={m.cf_duplicate()}
              >
                <Papicon icon="Copy" size={14} />
              </button>
              <button
                onclick={() => deleteForm(form.id)}
                class="px-3 py-2.5 rounded-xl bg-error/10 text-on-error-container text-body-sm font-medium hover:bg-error/20 transition-all"
                title={m.cf_btn_delete()}
              >
                <Papicon icon="delete" size={14} />
              </button>
            </div>

          </div>
        {/each}
      </div>
    {/if}

    {#if !loading && !error}
      <RecruitmentPanels forms={forms.filter((f) => f.isRecruitment).map((f) => ({ id: f.id, name: f.name }))} />
    {/if}
  </div>
</ModulePage>

<!-- Create Form Modal -->
{#if showCreateModal}
  <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60">
    <div use:dialogFocus={{ onEscape: () => { showCreateModal = false; } }} role="dialog" aria-modal="true" aria-labelledby="cf-create-title" tabindex="-1" class="bg-surface border border-outline-variant/30 rounded-xl w-full max-w-xl shadow-sm overflow-hidden animate-in zoom-in-95 duration-200">
      <div class="p-8 border-b border-outline-variant/20 flex items-center justify-between">
        <div>
          <h3 id="cf-create-title" class="text-xl font-semibold text-on-surface font-sans">{m.cf_create_modal_title()}</h3>
          <p class="text-on-surface-variant text-sm font-sans">{m.cf_create_modal_subtitle()}</p>
        </div>
        <button aria-label={m.common_close()} onclick={() => showCreateModal = false} class="w-10 h-10 rounded-full flex items-center justify-center hover:bg-surface-hover transition-colors">
          <Papicon icon="close" size={20} />
        </button>
      </div>
      
      <div class="p-8 space-y-6">
        <div>
          <label for="form-name" class="block text-body-sm font-medium text-on-surface-variant mb-2 font-sans">{m.cf_field_name_label()}</label>
          <FormInput 
            id="form-name"
            type="text" 
            bind:value={newFormName} 
            placeholder={m.cf_field_name_ph()}
            className="w-full"
          />
        </div>
        <div>
          <label for="form-description" class="block text-body-sm font-medium text-on-surface-variant mb-2 font-sans">{m.cf_field_desc_label()}</label>
          <textarea 
            id="form-description"
            bind:value={newFormDescription}
            placeholder={m.cf_field_desc_ph()}
            class="w-full bg-surface-container rounded-lg p-4 text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-hidden border border-field-border focus:border-primary/50 transition-all resize-none h-24 font-sans"
          ></textarea>
        </div>
      </div>
      
      <div class="p-8 bg-surface-container-low border-t border-outline-variant/20 flex gap-4">
        <button onclick={() => showCreateModal = false} class="flex-1 py-3.5 rounded-xl font-bold bg-surface hover:bg-surface-hover transition-colors font-sans">{m.cf_btn_cancel()}</button>
        <button 
          onclick={createForm}
          disabled={createAction.state.loading}
          use:explainDisabled={(!newFormName.trim()) ? m.common_reason_fill_field() : ''}
          class="btn btn-primary flex-1"
        >
          {createAction.state.loading ? m.cf_btn_creating() : m.cf_btn_create_submit()}
        </button>
      </div>
    </div>
  </div>
{/if}
