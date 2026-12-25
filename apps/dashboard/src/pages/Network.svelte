<script lang="ts">
  import { errorMessage } from '@kotbo/shared';
  /**
   * Réseau de serveurs : regroupe plusieurs serveurs publics sous un serveur
   * principal qui porte les données partagées (voir `networkScope.ts` côté bot).
   *
   * Chaque serveur du réseau garde son propre abonnement : 5 serveurs, c'est
   * 5 offres Plus. L'API refuse le rattachement d'un serveur sans offre payante.
   */
  import { onMount } from 'svelte';
  import { dashboardFetch } from '../lib/api/client';
  import { authStore } from '../lib/stores/auth.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import NetworkTeams from '../lib/components/NetworkTeams.svelte';
  import { m } from '../lib/i18n';

  let network = $state<{
    id: string;
    name: string;
    planKey: string;
    maxGuilds: number;
    billingStatus: string;
    members: Array<{ guildId: string; name: string; iconUrl: string | null; role: string; localGroups: string[] }>;
  } | null>(null);
  let networkName = $state('');
  let canEdit = $state(false);
  let linkGuildId = $state('');
  let networkBusy = $state(false);

  const linkableGuilds = $derived(
    authStore.guilds.filter(
      (g) => !network?.members.some((m) => m.guildId === g.id),
    ),
  );

  let loadError = $state('');

  const groups = [
    ['moderation', m.network_group_moderation],
    ['staff', m.network_group_staff],
    ['tickets', m.network_group_tickets],
    ['progression', m.network_group_progression],
    ['economy', m.network_group_economy],
    ['forms', m.network_group_forms],
  ] as const;

  // Réactivation en attente : la fusion est irréversible, elle se choisit explicitement.
  let pending = $state<{ guildId: string; group: string } | null>(null);

  const teamServers = $derived(
    network && canEdit && network.members.some((s) => s.localGroups.includes('staff'))
      ? network.members.filter((s) => s.role === 'PRIMARY' || s.localGroups.includes('staff'))
      : [],
  );

  async function setSync(guildId: string, group: string, synced: boolean, mode: 'merge' | 'fresh' = 'fresh') {
    if (networkBusy) return;
    networkBusy = true;
    try {
      const res = await dashboardFetch(`/billing/network/guilds/${guildId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group, synced, mode }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || m.network_sync_failed());
      pending = null;
      toast.success(m.toast_network_saved());
      await loadNetwork();
    } catch (err) {
      toast.error(errorMessage(err) || m.network_sync_failed());
    } finally {
      networkBusy = false;
    }
  }

  async function loadNetwork() {
    try {
      const res = await dashboardFetch('/billing/network');
      // 403 voulu (réservé aux administrateurs) : son texte explique le refus, ce n'est pas une panne.
      if (res.status === 403) {
        const refusal = await res.json().catch(() => ({}));
        loadError = refusal.error || m.network_load_failed();
        return;
      }
      if (!res.ok) throw new Error('network');
      const data = await res.json();
      network = data.network;
      canEdit = data.canEdit;
      if (network?.name) networkName = network.name;
      loadError = '';
    } catch {
      loadError = m.network_load_failed();
    }
  }

  async function createOrRenameNetwork(event: SubmitEvent) {
    event.preventDefault();
    if (networkBusy) return;
    networkBusy = true;
    try {
      const res = await dashboardFetch('/billing/network', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: networkName.trim() || m.network_default_name() }),
      });
      if (!res.ok) throw new Error('network');
      toast.success(m.toast_network_saved());
      await loadNetwork();
    } catch {
      toast.error(m.toast_network_create_failed());
    } finally {
      networkBusy = false;
    }
  }

  async function linkGuildToNetwork() {
    if (!linkGuildId || networkBusy) return;
    networkBusy = true;
    try {
      const res = await dashboardFetch('/billing/network/guilds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetGuildId: linkGuildId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'link');
      linkGuildId = '';
      const merge = data.merge as { moved: number; combined: number; kept: string[] } | null;
      toast.success(
        merge
          ? merge.combined
            ? m.toast_network_merged_combined({ moved: merge.moved, combined: merge.combined })
            : m.toast_network_merged({ moved: merge.moved })
          : m.toast_network_attached(),
      );
      if (merge?.kept.length) {
        toast.info(m.toast_network_kept({ count: merge.kept.length }));
      }
      await loadNetwork();
    } catch (err) {
      toast.error(errorMessage(err) || m.toast_network_attach_failed());
    } finally {
      networkBusy = false;
    }
  }

  async function unlinkGuildFromNetwork(targetGuildId: string) {
    if (networkBusy) return;
    const leaving = targetGuildId === authStore.selectedGuildId;
    if (leaving && !(await confirmDialog.ask({
      title: m.network_leave_title(),
      description: m.network_leave_desc(),
      confirmLabel: m.network_leave(),
      variant: 'danger',
    }))) return;
    networkBusy = true;
    try {
      const res = await dashboardFetch(`/billing/network/guilds/${targetGuildId}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('unlink');
      toast.success(m.toast_network_removed());
      await loadNetwork();
    } catch {
      toast.error(m.toast_network_remove_failed());
    } finally {
      networkBusy = false;
    }
  }

  onMount(() => {
    void loadNetwork();
  });
</script>

<div class="pb-24 space-y-6">
  <header class="max-w-2xl mx-auto w-full space-y-1">
    <h1 class="text-2xl font-semibold tracking-tight text-on-surface font-headline leading-tight">{m.nav_network()}</h1>
    <p class="text-body-sm text-on-surface-variant">
      {m.network_intro({ max: network?.maxGuilds ?? 5 })}
    </p>
  </header>

  <h2 class="sr-only">{m.a11y_page_content()}</h2>
  <section class="rounded-xl border border-outline-variant/40 bg-surface-container-low p-5 space-y-4 max-w-2xl mx-auto w-full">
    {#if network}
      <div class="flex justify-end">
        <span class="px-2.5 py-0.5 rounded-full text-2xs font-semibold bg-primary/15 text-primary">
          {m.network_count({ count: network.members.length, max: network.maxGuilds })}
        </span>
      </div>
    {/if}

    {#if loadError}
      <p role="alert" class="text-sm text-error">{loadError}</p>
      <Button size="sm" variant="secondary" onclick={() => void loadNetwork()}>{m.common_retry()}</Button>
    {:else if !network}
      <form onsubmit={createOrRenameNetwork} class="flex flex-wrap gap-2">
        <input bind:value={networkName} aria-label={m.a11y_network_name()} placeholder={m.network_name_ph()} class="input flex-1 text-sm" required />
        <Button type="submit" size="sm" variant="primary" loading={networkBusy}>{m.network_create()}</Button>
      </form>
    {:else}
      <div class="divide-y divide-outline-variant rounded-lg border border-outline-variant overflow-hidden bg-surface-container-lowest">
        {#each network.members as member (member.guildId)}
          <div class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
            <div class="flex items-center gap-2.5 min-w-0">
              {#if member.iconUrl}
                <img src={member.iconUrl} alt="" class="w-6 h-6 rounded-md object-cover" />
              {/if}
              <span class="font-medium text-on-surface truncate">{member.name}</span>
              <span class="text-2xs px-2 py-0.5 rounded-full bg-surface-container-high text-on-surface-variant">
                {member.role === 'PRIMARY' ? m.home_main_label() : m.network_attached()}
              </span>
            </div>
            {#if member.role !== 'PRIMARY' && (canEdit || member.guildId === authStore.selectedGuildId)}
              <button
                type="button"
                disabled={networkBusy}
                onclick={() => void unlinkGuildFromNetwork(member.guildId)}
                class="text-xs text-error hover:underline"
              >
                {member.guildId === authStore.selectedGuildId ? m.network_leave() : m.ba_remove()}
              </button>
            {/if}
          </div>
          {#if canEdit && member.role !== 'PRIMARY'}
            <details class="px-3.5 py-2.5 text-sm">
              <summary class="cursor-pointer text-on-surface-variant">{m.network_sync_title()}</summary>
              <p class="pt-2 text-body-sm text-on-surface-variant">{m.network_sync_desc()}</p>
              {#each groups as [group, label] (group)}
                <div class="flex items-center justify-between gap-3 py-1.5">
                  <span class="text-on-surface">{label()}</span>
                  <ToggleSwitch
                    checked={!member.localGroups.includes(group)}
                    disabled={networkBusy}
                    onToggle={(synced: boolean) => synced ? (pending = { guildId: member.guildId, group }) : void setSync(member.guildId, group, false)}
                  />
                </div>
                {#if pending?.guildId === member.guildId && pending.group === group}
                  <div class="flex flex-wrap items-center gap-2 pb-2">
                    <Button size="sm" variant="secondary" disabled={networkBusy} onclick={() => void setSync(member.guildId, group, true, 'fresh')}>{m.network_sync_fresh()}</Button>
                    <Button size="sm" variant="secondary" disabled={networkBusy} onclick={() => void setSync(member.guildId, group, true, 'merge')}>{m.network_sync_merge()}</Button>
                    <button type="button" class="text-xs text-on-surface-variant hover:underline" onclick={() => (pending = null)}>{m.network_sync_cancel()}</button>
                  </div>
                {/if}
              {/each}
            </details>
          {/if}
        {/each}
      </div>

      {#if !canEdit}
        <p class="text-body-sm text-on-surface-variant">{m.network_primary_only()}</p>
      {:else if network.members.length < network.maxGuilds && linkableGuilds.length > 0}
        <div class="flex flex-wrap gap-2">
          <select bind:value={linkGuildId} aria-label={m.a11y_network_link_server()} class="input flex-1 text-sm">
            <option value="">{m.network_pick_server()}</option>
            {#each linkableGuilds as g (g.id)}
              <option value={g.id}>{g.name}</option>
            {/each}
          </select>
          <Button size="sm" variant="secondary" disabled={!linkGuildId || networkBusy} onclick={() => void linkGuildToNetwork()}>
            {m.network_attach()}
          </Button>
        </div>
      {/if}
    {/if}
  </section>

  {#if teamServers.length > 0}
    {#key teamServers.map((s) => s.guildId).join()}
      <NetworkTeams servers={teamServers} />
    {/key}
  {/if}
</div>
