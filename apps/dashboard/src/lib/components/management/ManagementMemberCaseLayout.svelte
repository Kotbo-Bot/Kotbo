<!--
  Disposition des onglets de la fiche membre, par rôle du staff. En tête,
  l'aperçu de la fiche telle qu'elle s'affichera ; dessous, les règles (la
  première qui correspond l'emporte) et l'éditeur de celle choisie.
-->
<script lang="ts">
  import { errorMessage } from '@kotbo/shared';
  import { m } from '../../i18n';
  import { dashboardFetch } from '../../api';
  import { toast } from '../../stores/toast.svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { useUnsavedChanges } from '../../useUnsavedChanges.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import Papicon from '../Papicon.svelte';
  import { Button, Callout, Field, Tabs } from '../ui';
  import SettingsGroup from './SettingsGroup.svelte';
  import {
    ALWAYS_VISIBLE_TAB,
    moveRule,
    moveTab,
    orderedTabs,
    ruleForRoles,
    toggleTab,
    visibleTabs,
    type LayoutRule,
  } from '../../memberCaseLayout';

  const roles = $derived((dashboardStore.state.discordRoles ?? []) as Array<{ id: string; name: string }>);
  const roleOptions = $derived(roles.map((r) => ({ id: r.id, name: `@${r.name}` })));

  let rules = $state<LayoutRule[]>([]);
  let savedRules = $state<LayoutRule[]>([]);
  let selectedIndex = $state(0);
  let loading = $state(true);

  const selected = $derived(rules[selectedIndex] ?? null);
  const selectedTabs = $derived(selected ? orderedTabs(selected) : []);

  // Comme les autres sections des Réglages : la barre de sauvegarde commune.
  useUnsavedChanges({
    id: 'management-member-case-layout',
    get label() { return m.mcl_title(); },
    getConfig: () => rules,
    getSaved: () => savedRules,
    onSave: save,
    onReset: discard,
    canEdit: () => authStore.isAdmin,
  });

  // ── Aperçu : la règle choisie, ou celle qui s'appliquerait à un rôle ──
  let previewRole = $state('');
  let previewTab = $state('resume');
  const previewRule = $derived(previewRole ? ruleForRoles(rules, [previewRole]) : selected);
  const previewTabs = $derived(visibleTabs(previewRule).map((tab) => ({ id: tab.id, label: tab.label(), icon: tab.icon })));
  const previewCaption = $derived.by(() => {
    const roleName = roles.find((r) => r.id === previewRole)?.name ?? '';
    if (previewRole) {
      return previewRule
        ? m.mcl_preview_role_rule({ role: roleName, rule: previewRule.name })
        : m.mcl_preview_role_none({ role: roleName });
    }
    return selected ? m.mcl_preview_selected({ rule: selected.name }) : m.mcl_preview_default();
  });
  $effect(() => {
    if (!previewTabs.some((tab) => tab.id === previewTab)) previewTab = previewTabs[0]?.id ?? 'resume';
  });

  function cloneRules(list: LayoutRule[]): LayoutRule[] {
    return list.map((r) => ({ name: r.name, roleIds: [...r.roleIds], tabOrder: [...r.tabOrder], hiddenTabs: [...r.hiddenTabs] }));
  }

  async function load() {
    loading = true;
    try {
      const res = await dashboardFetch('/member-case-layout');
      if (!res.ok) throw new Error(m.common_error_occurred());
      const data = await res.json();
      rules = cloneRules(data.rules ?? []);
      savedRules = cloneRules(rules);
      selectedIndex = 0;
    } catch (err) {
      toast.error(errorMessage(err) || m.common_error_occurred());
    } finally {
      loading = false;
    }
  }

  async function save(): Promise<boolean> {
    try {
      const res = await dashboardFetch('/member-case-layout', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || m.toast_save_error());
      savedRules = cloneRules(rules);
      toast.success(m.toast_layout_saved());
      return true;
    } catch (err) {
      toast.error(errorMessage(err) || m.toast_save_error());
      return false;
    }
  }

  function discard() {
    rules = cloneRules(savedRules);
    selectedIndex = Math.min(selectedIndex, Math.max(0, rules.length - 1));
  }

  function addRule() {
    rules = [...rules, { name: m.mcl_rule_default_name({ n: rules.length + 1 }), roleIds: [], tabOrder: [], hiddenTabs: [] }];
    selectedIndex = rules.length - 1;
    previewRole = '';
  }

  function removeRule(index: number) {
    rules = rules.filter((_, i) => i !== index);
    selectedIndex = Math.min(selectedIndex, Math.max(0, rules.length - 1));
  }

  function shiftRule(index: number, delta: -1 | 1) {
    // La sélection suit la règle qu'elle désigne, qu'elle bouge ou que ce soit sa voisine.
    const current = rules[selectedIndex];
    const next = moveRule(rules, index, delta);
    rules = next;
    selectedIndex = Math.max(0, next.indexOf(current));
  }

  function select(index: number) {
    selectedIndex = index;
    previewRole = '';
  }

  $effect(() => {
    if (authStore.isAdmin) void load();
  });
</script>

<SettingsGroup title={m.mcl_title()} description={m.mcl_desc()}>
  {#if !authStore.isAdmin}
    <Callout variant="info">{m.mcl_admin_only()}</Callout>
  {:else if loading}
    <div class="flex justify-center py-12" aria-busy="true">
      <div class="h-7 w-7 animate-spin rounded-full border-4 border-primary border-t-transparent"></div>
    </div>
  {:else}
    <div class="space-y-6">
      <!-- Aperçu -->
      <section class="mcl-preview" aria-labelledby="mcl-preview-title">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0">
            <h3 id="mcl-preview-title" class="text-sm font-semibold text-on-surface">{m.mcl_preview_title()}</h3>
            <p class="truncate text-xs text-on-surface-variant">{previewCaption}</p>
          </div>
          <label class="flex items-center gap-2 text-xs text-on-surface-variant">
            <span>{m.mcl_preview_as()}</span>
            <select class="input w-48 py-1 text-xs" bind:value={previewRole}>
              <option value="">{m.mcl_preview_as_rule()}</option>
              {#each roles as role (role.id)}<option value={role.id}>@{role.name}</option>{/each}
            </select>
          </label>
        </div>

        <div class="mcl-preview__case">
          <div class="flex items-center gap-3 px-4 pt-4" aria-hidden="true">
            <span class="h-10 w-10 shrink-0 rounded-full bg-surface-container-high"></span>
            <span class="space-y-1.5">
              <span class="block h-3 w-32 rounded bg-surface-container-high"></span>
              <span class="block h-2.5 w-20 rounded bg-surface-container"></span>
            </span>
          </div>
          <div class="overflow-x-auto px-4 pt-3">
            <Tabs label={m.mcl_preview_title()} tabs={previewTabs} active={previewTab} onchange={(id) => (previewTab = id)} />
          </div>
          <div class="grid gap-3 p-4 sm:grid-cols-3" aria-hidden="true">
            <span class="h-14 rounded-lg bg-surface-container"></span>
            <span class="h-14 rounded-lg bg-surface-container"></span>
            <span class="h-14 rounded-lg bg-surface-container"></span>
          </div>
        </div>
      </section>

      <div class="grid gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <!-- Règles, dans l'ordre où elles sont essayées -->
        <section class="space-y-3" aria-labelledby="mcl-rules-title">
          <div>
            <h3 id="mcl-rules-title" class="text-sm font-semibold text-on-surface">{m.mcl_rules_title()}</h3>
            <p class="text-xs text-on-surface-variant">{m.mcl_rules_hint()}</p>
          </div>
          {#if rules.length === 0}
            <p class="rounded-lg border border-dashed border-outline-variant px-3 py-5 text-center text-xs text-on-surface-variant">{m.mcl_rules_empty()}</p>
          {:else}
            <ol class="space-y-2">
              {#each rules as rule, index (index)}
                <li class="mcl-rule" class:is-active={index === selectedIndex}>
                  <button type="button" class="mcl-rule__main" aria-current={index === selectedIndex ? 'true' : undefined} onclick={() => select(index)}>
                    <span class="mcl-rule__rank">{index + 1}</span>
                    <span class="min-w-0">
                      <span class="block truncate text-sm font-medium text-on-surface">{rule.name}</span>
                      <span class="block truncate text-2xs text-on-surface-variant">
                        {m.mcl_rule_summary({ roles: rule.roleIds.length, hidden: rule.hiddenTabs.length })}
                      </span>
                    </span>
                  </button>
                  <span class="flex shrink-0 flex-col">
                    <Button size="sm" variant="ghost" icon="chevron-up" aria-label={m.mcl_rule_up({ name: rule.name })} disabled={index === 0} onclick={() => shiftRule(index, -1)} />
                    <Button size="sm" variant="ghost" icon="chevron-down" aria-label={m.mcl_rule_down({ name: rule.name })} disabled={index === rules.length - 1} onclick={() => shiftRule(index, 1)} />
                  </span>
                </li>
              {/each}
            </ol>
          {/if}
          <Button icon="plus" fullWidth onclick={addRule}>{m.mcl_add_rule()}</Button>
        </section>

        <!-- Éditeur de la règle choisie -->
        {#if selected}
          <section class="space-y-4 rounded-xl border border-outline-variant/40 p-4" aria-label={m.mcl_editor_label({ name: selected.name })}>
            <div class="grid gap-4 md:grid-cols-2">
              <Field label={m.mcl_rule_name()}>
                {#snippet children(id)}
                  <input {id} class="input" maxlength="60" bind:value={selected.name} />
                {/snippet}
              </Field>
              <Field label={m.mcl_rule_roles()} hint={m.mcl_rule_roles_hint()}>
                {#snippet children(id, describedBy)}
                  <MultiSelect {id} {describedBy} bind:values={selected.roleIds} options={roleOptions} placeholder={m.mcl_rule_roles_placeholder()} />
                {/snippet}
              </Field>
            </div>

            <div>
              <p class="mb-2 text-xs font-medium text-on-surface-variant">{m.mcl_tabs_title()}</p>
              <ul class="divide-y divide-outline-variant/30 rounded-lg border border-outline-variant/40">
                {#each selectedTabs as tab, position (tab.id)}
                  {@const hidden = selected.hiddenTabs.includes(tab.id)}
                  {@const locked = tab.id === ALWAYS_VISIBLE_TAB}
                  <li class="flex items-center gap-3 px-3 py-2" class:opacity-80={hidden}>
                    <Papicon icon={tab.icon} size={16} class="shrink-0 text-on-surface-variant" />
                    <span class="min-w-0 flex-1 truncate text-sm text-on-surface">{tab.label()}</span>
                    {#if locked}
                      <span class="text-2xs text-on-surface-variant">{m.mcl_tab_locked()}</span>
                    {:else}
                      <ToggleSwitch size="sm" checked={!hidden} ariaLabel={m.mcl_tab_show({ name: tab.label() })} onToggle={() => (selected.hiddenTabs = toggleTab(selected, tab.id))} />
                    {/if}
                    <span class="flex shrink-0">
                      <Button size="sm" variant="ghost" icon="arrow-up" aria-label={m.mcl_tab_up({ name: tab.label() })} disabled={position === 0} onclick={() => (selected.tabOrder = moveTab(selected, tab.id, -1))} />
                      <Button size="sm" variant="ghost" icon="arrow-down" aria-label={m.mcl_tab_down({ name: tab.label() })} disabled={position === selectedTabs.length - 1} onclick={() => (selected.tabOrder = moveTab(selected, tab.id, 1))} />
                    </span>
                  </li>
                {/each}
              </ul>
            </div>

            <div class="flex justify-end">
              <Button variant="danger" size="sm" icon="trash" onclick={() => removeRule(selectedIndex)}>{m.mcl_rule_delete()}</Button>
            </div>
          </section>
        {/if}
      </div>
    </div>
  {/if}
</SettingsGroup>

<style>
  .mcl-preview {
    display: grid;
    gap: 0.75rem;
  }
  .mcl-preview__case {
    border: 1px solid color-mix(in srgb, var(--outline-variant) 50%, transparent);
    border-radius: 0.875rem;
    background: var(--surface-container-lowest);
  }
  .mcl-rule {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    border: 1px solid color-mix(in srgb, var(--outline-variant) 50%, transparent);
    border-radius: 0.75rem;
    padding: 0.25rem 0.25rem 0.25rem 0;
    transition: border-color 0.15s, background-color 0.15s;
  }
  .mcl-rule.is-active {
    border-color: var(--color-primary);
    background: color-mix(in srgb, var(--color-primary) 8%, transparent);
  }
  .mcl-rule__main {
    display: flex;
    min-width: 0;
    flex: 1;
    align-items: center;
    gap: 0.625rem;
    padding: 0.375rem 0.5rem;
    text-align: left;
  }
  .mcl-rule__rank {
    display: grid;
    width: 1.5rem;
    height: 1.5rem;
    flex-shrink: 0;
    place-items: center;
    border-radius: 9999px;
    font-size: 0.6875rem;
    font-weight: 600;
    color: var(--on-surface-variant);
    background: var(--surface-container-high);
  }
  .mcl-rule.is-active .mcl-rule__rank {
    color: var(--on-primary);
    background: var(--color-primary);
  }
</style>
