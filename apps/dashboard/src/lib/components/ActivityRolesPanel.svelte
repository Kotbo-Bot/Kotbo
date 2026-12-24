<script lang="ts">
  import { onMount } from 'svelte';
  import { m } from '../i18n';
  import { dashboardStore } from '../stores/dashboard.svelte';
  import { confirmDialog } from '../stores/confirmDialog.svelte';
  import SearchableSelect from './SearchableSelect.svelte';
  import ToggleSwitch from './ToggleSwitch.svelte';
  import Papicon from './Papicon.svelte';
  import { deleteActivityRole, fetchActivityRoles, previewActivityRole, saveActivityRole, type ActivityRoleRule } from '../api/activityRoles';

  let { canEdit }: { canEdit: boolean } = $props();

  let rules = $state<(ActivityRoleRule & { id: string })[]>([]);
  let form = $state<ActivityRoleRule>({ roleId: '', metric: 'messages', threshold: 10, periodDays: 7, removeInactive: true });
  let feedback = $state('');
  let busy = $state(false);

  const roles = $derived(dashboardStore.state.discordRoles || []);
  const roleName = (id: string) => `@${roles.find((r) => r.id === id)?.name ?? id}`;
  // La base compte les minutes ; la saisie se fait en heures.
  const payload = () => ({ ...form, threshold: form.metric === 'voice' ? form.threshold * 60 : form.threshold });

  async function load() {
    rules = (await fetchActivityRoles()).rules;
  }

  async function run(task: () => Promise<string>) {
    busy = true;
    try {
      feedback = await task();
    } catch {
      feedback = m.activity_roles_error();
    } finally {
      busy = false;
    }
  }

  const preview = () => run(async () => {
    const result = await previewActivityRole(payload());
    return m.activity_roles_preview_result({ add: result.add, remove: result.remove });
  });

  const save = () => run(async () => {
    await saveActivityRole(payload());
    await load();
    return m.activity_roles_saved();
  });

  async function remove(id: string) {
    if (!(await confirmDialog.danger(m.activity_roles_delete()))) return;
    await run(async () => {
      await deleteActivityRole(id);
      await load();
      return '';
    });
  }

  onMount(() => void load().catch(() => (rules = [])));
</script>

<section class="bg-surface-container-low/30 border border-outline-variant/10 rounded-xl p-6 space-y-4">
  <div>
    <h3 class="text-base font-semibold">{m.activity_roles_title()}</h3>
    <p class="text-xs text-on-surface-variant">{m.activity_roles_desc()}</p>
  </div>

  {#each rules as rule (rule.id)}
    <div class="flex items-center justify-between gap-3 rounded-lg bg-surface-container-high/20 px-4 py-3">
      <span class="text-sm font-semibold truncate">{roleName(rule.roleId)}</span>
      <span class="text-xs text-on-surface-variant ml-auto">
        {rule.metric === 'voice'
          ? m.activity_roles_rule_voice({ n: rule.threshold / 60, days: rule.periodDays })
          : m.activity_roles_rule_messages({ n: rule.threshold, days: rule.periodDays })}
      </span>
      {#if canEdit}
        <button type="button" onclick={() => remove(rule.id)} class="text-on-surface-variant hover:text-error" aria-label={m.activity_roles_delete()}>
          <Papicon icon="trash-2" size={14} />
        </button>
      {/if}
    </div>
  {:else}
    <p class="text-sm text-on-surface-variant">{m.activity_roles_empty()}</p>
  {/each}

  {#if canEdit}
    <div class="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
      <div class="space-y-1 text-xs font-semibold">
        <span>{m.activity_roles_role()}</span>
        <SearchableSelect
          bind:value={form.roleId}
          options={roles.map((r) => ({ id: r.id, name: `@${r.name}` }))}
        />
      </div>
      <label class="space-y-1 text-xs font-semibold">
        <span>{m.activity_roles_metric()}</span>
        <select class="input w-full" bind:value={form.metric}>
          <option value="messages">{m.activity_roles_messages()}</option>
          <option value="voice">{m.activity_roles_voice()}</option>
        </select>
      </label>
      <label class="space-y-1 text-xs font-semibold">
        <span>{m.activity_roles_threshold()}</span>
        <input class="input w-full" type="number" min="1" bind:value={form.threshold} />
      </label>
      <label class="space-y-1 text-xs font-semibold">
        <span>{m.activity_roles_period()}</span>
        <input class="input w-full" type="number" min="1" max="90" bind:value={form.periodDays} />
      </label>
    </div>
    <div class="flex items-center gap-3 flex-wrap">
      <ToggleSwitch checked={form.removeInactive} onToggle={(checked) => (form.removeInactive = checked)} ariaLabel={m.activity_roles_remove()} />
      <span class="text-xs">{m.activity_roles_remove()}</span>
      <button type="button" class="btn ml-auto" disabled={busy || !form.roleId} onclick={preview}>{m.activity_roles_preview()}</button>
      <button type="button" class="btn btn-primary" disabled={busy || !form.roleId} onclick={save}>{m.activity_roles_add()}</button>
    </div>
  {/if}
  <p class="text-xs text-on-surface-variant" role="status">{feedback}</p>
</section>
