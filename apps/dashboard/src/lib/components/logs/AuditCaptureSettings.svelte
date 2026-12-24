<!-- Capture des états avant/après (« Modifications du serveur »), dans les réglages des journaux. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import MultiSelect from '../MultiSelect.svelte';
  import { Button, Callout, Field, SettingsRow, ToggleSwitch } from '../ui';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { m } from '../../i18n';
  import { fetchAuditConfig, updateAuditConfig, type AuditLoggerConfig } from '../../api';

  const availableRoles = $derived(dashboardStore.state.discordRoles || []);
  const availableChannels = $derived(dashboardStore.state.discordChannels || []);

  let form = $state<Omit<AuditLoggerConfig, 'guildId'> | null>(null);
  let error = $state('');
  let saving = $state(false);

  function applyConfig(next: AuditLoggerConfig) {
    form = {
      enabled: next.enabled,
      retentionDays: next.retentionDays,
      captureMessages: next.captureMessages,
      captureMembers: next.captureMembers,
      captureRoles: next.captureRoles,
      captureChannels: next.captureChannels,
      ignoredChannelIds: [...next.ignoredChannelIds],
      ignoredUserIds: [...next.ignoredUserIds],
    };
  }

  onMount(async () => {
    try {
      const res = await fetchAuditConfig();
      if (res?.config) applyConfig(res.config);
    } catch (e) {
      error = errorMessage(e) || m.audit_error();
    }
  });

  async function saveConfig() {
    if (!form || saving) return;
    saving = true;
    try {
      const result = await updateAuditConfig(form);
      if (result?.config) applyConfig(result.config);
      toast.success(m.audit_saved());
    } catch (e) {
      toast.error(errorMessage(e) || m.audit_error());
    } finally {
      saving = false;
    }
  }
</script>

{#if error}
  <div class="p-4"><Callout variant="danger">{error}</Callout></div>
{:else if form}
<div class="divide-y divide-outline-variant">
  <SettingsRow label={m.audit_config_enabled()}>
    <ToggleSwitch checked={form.enabled} ariaLabel={m.audit_config_enabled()} onToggle={(v: boolean) => (form.enabled = v)} />
  </SettingsRow>
  {#each [
    { key: 'captureMessages' as const, label: m.audit_capture_messages() },
    { key: 'captureMembers' as const, label: m.audit_capture_members() },
    { key: 'captureRoles' as const, label: m.audit_capture_roles() },
    { key: 'captureChannels' as const, label: m.audit_capture_channels() },
  ] as toggle}
    <SettingsRow label={toggle.label}>
      <ToggleSwitch checked={form[toggle.key]} ariaLabel={toggle.label} onToggle={(v: boolean) => (form[toggle.key] = v)} />
    </SettingsRow>
  {/each}
  <div class="grid grid-cols-1 gap-4 p-4 md:grid-cols-3">
    <Field label={m.audit_retention_days()} hint={m.audit_retention_help()}>
      {#snippet children(id, describedBy)}
        <input {id} aria-describedby={describedBy} class="input" type="number" min="0" max="3650" bind:value={form.retentionDays} />
      {/snippet}
    </Field>
    <Field label={m.audit_ignored_channels()}>
      {#snippet children(id)}
        <MultiSelect
          {id}
          bind:values={form.ignoredChannelIds}
          options={availableChannels.map((c) => ({ id: c.id, name: `#${c.name}` }))}
        />
      {/snippet}
    </Field>
    <Field label={m.audit_ignored_users()} hint={m.audit_ignored_help()}>
      {#snippet children(id, describedBy)}
        <MultiSelect {describedBy}
          {id}
          bind:values={form.ignoredUserIds}
          options={availableRoles.map((r) => ({ id: r.id, name: `@${r.name}` }))}
        />
      {/snippet}
    </Field>
  </div>
  <div class="flex justify-end p-4">
    <Button variant="primary" icon="Check" loading={saving} onclick={saveConfig}>
      {saving ? m.audit_saving() : m.audit_save()}
    </Button>
  </div>
</div>
{:else}
  <div class="p-4" aria-busy="true"><div class="h-24 animate-pulse rounded-xl bg-surface-container"></div></div>
{/if}
