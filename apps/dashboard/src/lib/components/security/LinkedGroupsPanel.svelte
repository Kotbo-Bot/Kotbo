<!--
  Groupes de comptes liés (liaisons validées) : qui est dans le groupe, quel
  compte est le principal. Choisir le principal compte pour le réglage
  « un seul compte par personne ».
-->
<script lang="ts">
  import { onMount } from 'svelte';
  import { ListGroup } from '../ui';
  import UserDisplay from '../UserDisplay.svelte';
  import { dashboardFetch } from '../../api';
  import { toast } from '../../stores/toast.svelte';
  import { m } from '../../i18n';

  type GroupAccount = { userId: string; username: string | null; avatarUrl: string | null };
  type Group = { primaryId: string; accounts: GroupAccount[] };

  let groups = $state<Group[]>([]);
  let loading = $state(true);
  let busyId = $state<string | null>(null);

  async function load() {
    try {
      const res = await dashboardFetch('/linked-groups');
      const payload = await res.json().catch(() => ({}));
      groups = res.ok ? payload.groups ?? [] : [];
    } catch {
      groups = [];
    } finally {
      loading = false;
    }
  }

  async function makePrimary(userId: string) {
    busyId = userId;
    try {
      const res = await dashboardFetch('/linked-groups/primary', { method: 'PUT', payload: { userId } });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        toast.error(payload.error || m.da_lg_error());
        return;
      }
      toast.success(m.da_lg_done());
      await load();
    } catch {
      toast.error(m.da_lg_error());
    } finally {
      busyId = null;
    }
  }

  onMount(load);
</script>

{#if loading}
  <p class="text-xs text-on-surface-variant" role="status">{m.da_loading()}</p>
{:else if groups.length === 0}
  <p class="text-xs text-on-surface-variant">{m.da_lg_empty()}</p>
{:else}
  <div class="space-y-6">
    {#each groups as group (group.primaryId)}
      <ListGroup title={m.da_lg_group({ count: group.accounts.length })}>
        {#each group.accounts as account (account.userId)}
          <div class="flex items-center justify-between gap-3 px-4 py-3">
            <UserDisplay userId={account.userId} username={account.username} avatarUrl={account.avatarUrl} size="sm" subtitle={account.userId === group.primaryId ? m.da_lg_primary() : null} />
            {#if account.userId !== group.primaryId}
              <button
                type="button"
                class="text-xs font-medium text-primary hover:underline disabled:opacity-50"
                disabled={busyId === account.userId}
                onclick={() => makePrimary(account.userId)}
              >{m.da_lg_make_primary()}</button>
            {/if}
          </div>
        {/each}
      </ListGroup>
    {/each}
  </div>
{/if}
