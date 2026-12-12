<script lang="ts">
  /**
   * Recherche d'une personne (identifiant ou pseudo) et liste des serveurs ou
   * Kotbo l'a vue. La recherche part a la validation et est inscrite a l'audit.
   */
  import { m } from '../../lib/i18n';
  import { searchAdminUsers, type UserSearchResult } from '../../lib/api/adminInsights';
  import { toast } from '../../lib/stores/toast.svelte';
  import AdminShell from '../../lib/components/admin/AdminShell.svelte';
  import AdminToolbar from '../../lib/components/admin/AdminToolbar.svelte';
  import AdminBadge from '../../lib/components/admin/AdminBadge.svelte';
  import { Button, EmptyState } from '../../lib/components/ui';

  let search = $state('');
  let result = $state<UserSearchResult | null>(null);
  let loading = $state(false);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const query = search.trim();
    if (!query || loading) return;
    loading = true;
    try {
      result = await searchAdminUsers(query);
    } catch (err) {
      result = null;
      toast.error(err instanceof Error ? err.message : m.d7_loading_error());
    } finally {
      loading = false;
    }
  }

  const formatDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { dateStyle: 'medium' });
</script>

<AdminShell
  title="Recherche d’une personne"
  description="Saisis un identifiant Discord ou un pseudo (3 caractères minimum) pour voir sur quels serveurs la personne se retrouve. Seuls les serveurs où Kotbo est ou a été présent sont couverts, et chaque recherche est inscrite au journal d’audit."
>
  <form onsubmit={submit}>
    <AdminToolbar bind:search placeholder="Identifiant Discord ou pseudo…">
      {#snippet actions()}
        <Button type="submit" icon="Search" {loading}>Chercher</Button>
      {/snippet}
    </AdminToolbar>
  </form>

  {#if !result}
    <EmptyState icon="Search" title="Aucune recherche lancée" description="Saisis un identifiant ou un pseudo puis valide." reason="instruction" />
  {:else if result.users.length === 0}
    <EmptyState icon="Search" title="Personne trouvée" description="Aucun profil ne correspond sur les serveurs de Kotbo." reason="nothing-matches" />
  {:else}
    {#if result.truncated}
      <p class="text-xs text-on-surface-variant">Résultats limités : précise ta recherche pour voir les autres.</p>
    {/if}
    <ul class="space-y-3">
      {#each result.users as user (user.userId)}
        <li class="rounded-2xl border border-outline-variant/25 bg-surface-container-lowest/70 p-4">
          <div class="flex items-center gap-3">
            {#if user.avatarUrl}
              <img src={user.avatarUrl} alt="" class="w-10 h-10 rounded-full shrink-0" loading="lazy" />
            {:else}
              <div class="w-10 h-10 rounded-full shrink-0 bg-on-surface/8" aria-hidden="true"></div>
            {/if}
            <div class="min-w-0">
              <p class="text-body-sm font-semibold text-on-surface truncate">
                {user.globalName ?? user.username ?? 'Inconnu'}
                {#if user.isBot}<AdminBadge size="sm" label="Bot" tone="info" />{/if}
              </p>
              <p class="text-xs text-on-surface-variant">
                {#if user.username}@{user.username} · {/if}<span class="font-mono">{user.userId}</span>
              </p>
            </div>
            <span class="ml-auto text-xs text-on-surface-variant shrink-0">{user.guilds.length} serveur{user.guilds.length > 1 ? 's' : ''}</span>
          </div>
          <ul class="mt-3 space-y-1.5">
            {#each user.guilds as guild (guild.id)}
              <li class="flex items-center gap-2.5 rounded-xl bg-on-surface/4 px-3 py-2">
                {#if guild.icon}
                  <img src={guild.icon} alt="" class="w-7 h-7 rounded-lg shrink-0" loading="lazy" />
                {:else}
                  <div class="w-7 h-7 rounded-lg shrink-0 bg-on-surface/8" aria-hidden="true"></div>
                {/if}
                <div class="min-w-0 flex-1">
                  <a class="text-body-sm font-medium text-on-surface hover:underline" href={`/admin/servers/${guild.id}`}>{guild.name ?? `Serveur ${guild.id}`}</a>
                  <p class="text-2xs text-on-surface-variant">
                    {#if guild.displayName}Surnom {guild.displayName} · {/if}
                    {#if guild.joinedAt}arrivé le {formatDate(guild.joinedAt)} · {/if}vu le {formatDate(guild.lastSeenAt)}
                  </p>
                </div>
                {#if guild.leftAt}
                  <AdminBadge size="sm" label="Parti le {formatDate(guild.leftAt)}" tone="neutral" />
                {:else if !guild.present}
                  <AdminBadge size="sm" label="Kotbo absent" tone="neutral" />
                {:else}
                  <AdminBadge size="sm" label="Présent" tone="success" />
                {/if}
              </li>
            {/each}
          </ul>
        </li>
      {/each}
    </ul>
  {/if}
</AdminShell>
