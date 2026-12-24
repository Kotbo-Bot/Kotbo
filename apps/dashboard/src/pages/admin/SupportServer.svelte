<script lang="ts">
  import ChannelSelect from '../../lib/components/ChannelSelect.svelte';
  /**
   * Serveur de support de Kotbo : salon de l'embed de statut, rôle des
   * bêta-testeurs et rôle premium (propriétaires des serveurs payants).
   */
  import { onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { m } from '../../lib/i18n';
  import { toast } from '../../lib/stores/toast.svelte';
  import { fetchAdminGuilds, fetchSupportServer, updateSupportServer, type SupportServerView } from '../../lib/api';
  import AdminShell from '../../lib/components/admin/AdminShell.svelte';
  import AdminCard from '../../lib/components/admin/AdminCard.svelte';
  import { Button, Callout, Field } from '../../lib/components/ui';

  let view = $state<SupportServerView | null>(null);
  let guilds = $state<{ id: string; name: string }[]>([]);
  let betaText = $state('');
  let premiumText = $state('');
  let saving = $state(false);
  let error = $state<string | null>(null);

  // Accepte des identifiants séparés par des espaces, virgules ou retours à la ligne, et les mentions collées.
  const toIds = (text: string) => [...new Set(text.split(/[\s,;]+/).map((part) => part.replace(/^<@!?|>$/g, '')).filter(Boolean))];

  async function load() {
    try {
      const [data, list] = await Promise.all([fetchSupportServer(), fetchAdminGuilds()]);
      view = data;
      guilds = [...list.guilds].sort((a, b) => a.name.localeCompare(b.name));
      betaText = data.settings.betaUserIds.join('\n');
      premiumText = data.settings.premiumUserIds.join('\n');
    } catch (err) {
      error = errorMessage(err);
    }
  }

  onMount(load);

  async function pickGuild() {
    if (!view) return;
    const guildId = view.settings.guildId;
    view.settings.statusChannelId = view.settings.betaRoleId = view.settings.premiumRoleId = null;
    view.channels = [];
    view.roles = [];
    if (!guildId) return;
    try {
      const data = await fetchSupportServer(guildId);
      if (view.settings.guildId !== guildId) return;
      view.channels = data.channels;
      view.roles = data.roles;
      view.unreachable = data.unreachable;
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!view) return;
    saving = true;
    try {
      await updateSupportServer({ ...$state.snapshot(view.settings), betaUserIds: toIds(betaText), premiumUserIds: toIds(premiumText) });
      toast.success(m.admin_support_saved());
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      saving = false;
    }
  }
</script>

{#snippet roleField(label: string, value: string | null, pick: (id: string | null) => void)}
  <Field {label}>
    {#snippet children(id)}
      <select {id} class="input" value={value ?? ''} onchange={(e) => pick(e.currentTarget.value || null)}>
        <option value="">{m.admin_support_none()}</option>
        {#each view!.roles as role (role.id)}
          <option value={role.id} disabled={!role.assignable}>{role.name}{role.assignable ? '' : ` (${m.admin_support_unassignable()})`}</option>
        {/each}
      </select>
    {/snippet}
  </Field>
{/snippet}

<AdminShell title={m.admin_support_title()} description={m.admin_support_desc()}>
  {#if error}
    <Callout variant="danger" title={m.d7_loading_error()}>{error}</Callout>
  {:else if view}
    <form class="space-y-6" onsubmit={save}>
      <AdminCard title={m.admin_support_server()} description={m.admin_support_server_desc()}>
        <div class="grid gap-3 sm:grid-cols-2">
          <Field label={m.admin_support_server()}>
            {#snippet children(id)}
              <select {id} class="input" value={view!.settings.guildId ?? ''} onchange={(e) => { view!.settings.guildId = e.currentTarget.value || null; void pickGuild(); }}>
                <option value="">{m.admin_support_none()}</option>
                {#each guilds as guild (guild.id)}<option value={guild.id}>{guild.name}</option>{/each}
              </select>
            {/snippet}
          </Field>
          <Field label={m.admin_support_channel()}>
            {#snippet children(id)}
              <ChannelSelect
                {id}
                class="w-full"
                channels={view!.channels}
                categories={[]}
                value={view!.settings.statusChannelId ?? ''}
                noneLabel={m.admin_support_none()}
                placeholder={m.admin_support_none()}
                label={m.lg_select_channel_ph()}
                onchange={(next: string) => (view!.settings.statusChannelId = next || null)}
              />
            {/snippet}
          </Field>
        </div>
        {#if view.unreachable}
          <Callout variant="danger" title={m.admin_support_unreachable()} />
        {/if}
      </AdminCard>

      <AdminCard title={m.admin_support_beta()} description={m.admin_support_beta_desc()}>
        <div class="space-y-3">
          {@render roleField(m.admin_support_role(), view.settings.betaRoleId, (id) => (view!.settings.betaRoleId = id))}
          <Field label={m.admin_support_ids()}>
            {#snippet children(id)}
              <textarea {id} class="input min-h-24" bind:value={betaText}></textarea>
            {/snippet}
          </Field>
          {#if view.betaUsers.length}
            <p class="text-body-sm text-on-surface-variant">{view.betaUsers.map((user) => user.name ?? user.id).join(', ')}</p>
          {/if}
        </div>
      </AdminCard>

      <AdminCard title={m.admin_support_premium()} description={m.admin_support_premium_desc()}>
        <div class="space-y-3">
          {@render roleField(m.admin_support_role(), view.settings.premiumRoleId, (id) => (view!.settings.premiumRoleId = id))}
          <Field label={m.admin_support_premium_extra()}>
            {#snippet children(id)}
              <textarea {id} class="input min-h-24" bind:value={premiumText}></textarea>
            {/snippet}
          </Field>
          {#if view.premiumOwners}
            <p class="text-body-sm text-on-surface-variant">
              {m.admin_support_owners({ count: view.premiumOwners.length })}
              {view.premiumOwners.map((user) => user.name ?? user.id).join(', ')}
            </p>
          {:else}
            <p class="text-body-sm text-on-surface-variant">{m.admin_support_owners_unavailable()}</p>
          {/if}
        </div>
      </AdminCard>

      <div class="flex justify-end">
        <Button variant="primary" type="submit" loading={saving}>{m.admin_support_save()}</Button>
      </div>
    </form>
  {/if}
</AdminShell>
