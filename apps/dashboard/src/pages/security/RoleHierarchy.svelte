<script lang="ts">
  /**
   * Hierarchie des roles vue par Kotbo : les roles qu'il ne peut ni donner,
   * ni retirer, et ceux dont les detenteurs echappent a ses sanctions.
   */
  import { m } from '../../lib/i18n';
  import { authStore } from '../../lib/stores/auth.svelte';
  import { fetchRoleHierarchy, type HierarchyReason, type RoleHierarchyReport } from '../../lib/api/raidProtection';
  import SectionCard from '../../lib/components/SectionCard.svelte';
  import Callout from '../../lib/components/ui/Callout.svelte';
  import LoadingHint from '../../lib/components/LoadingHint.svelte';
  import RefreshButton from '../../lib/components/RefreshButton.svelte';

  let report = $state<RoleHierarchyReport | null>(null);
  let loading = $state(true);
  let error = $state('');

  const REASONS: Record<HierarchyReason, () => string> = {
    above_bot: () => m.rhx_reason_above_bot(),
    bot_top_role: () => m.rhx_reason_bot_top_role(),
    bot_managed: () => m.rhx_reason_bot_managed(),
    booster: () => m.rhx_reason_booster(),
    integration: () => m.rhx_reason_integration(),
  };

  const missingPerms = $derived(
    report
      ? [
          report.missing.manageRoles && m.rhx_perm_manage_roles(),
          report.missing.ban && m.rhx_perm_ban(),
          report.missing.kick && m.rhx_perm_kick(),
          report.missing.timeout && m.rhx_perm_timeout(),
        ].filter((p): p is string => Boolean(p))
      : []
  );

  async function load(guildId: string) {
    loading = true;
    error = '';
    try {
      const res = await fetchRoleHierarchy(guildId);
      report = res?.hierarchy ?? null;
    } catch (err) {
      error = err instanceof Error ? err.message : m.rhx_load_failed();
      report = null;
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const guildId = authStore.selectedGuildId;
    if (guildId) void load(guildId);
  });

  const roleColor = (color: number) => (color ? `#${color.toString(16).padStart(6, '0')}` : 'currentColor');
</script>

<SectionCard title={m.rhx_title()} description={m.rhx_desc()} icon="Layers">
  {#snippet actions()}
    <RefreshButton onclick={() => authStore.selectedGuildId && load(authStore.selectedGuildId)} {loading} />
  {/snippet}

  {#if loading && !report}
    <LoadingHint context="config" />
  {:else if error}
    <Callout variant="danger" title={m.rhx_load_failed()}>{error}</Callout>
  {:else if report}
    <div class="space-y-4">
      {#if missingPerms.length > 0}
        <Callout variant="warning" title={m.rhx_missing_title()}>
          {m.rhx_missing_desc({ perms: missingPerms.join(', ') })}
        </Callout>
      {/if}

      {#if report.bot}
        <p class="text-body-sm text-on-surface-variant">
          {m.rhx_bot_role({ role: report.bot.roleName })}
          {report.membersComplete
            ? m.rhx_unsanctionable({ count: report.unsanctionableMembers })
            : m.rhx_unsanctionable_partial({ count: report.unsanctionableMembers })}
        </p>
      {/if}

      {#if report.blocked.length === 0}
        <p class="text-body-sm text-on-surface">{m.rhx_all_reachable()}</p>
      {:else}
        <ul class="divide-y divide-outline-variant/30 rounded-xl border border-outline-variant/30">
          {#each report.blocked as role (role.id)}
            <li class="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
              <span class="h-2.5 w-2.5 shrink-0 rounded-full text-on-surface-variant" style="background-color: {roleColor(role.color)}" aria-hidden="true"></span>
              <span class="min-w-0 flex-1 truncate text-body-sm font-medium text-on-surface">@{role.name}</span>
              <span class="text-xs text-on-surface-variant tabular-nums">{m.rhx_members({ count: role.memberCount })}</span>
              <span class="flex flex-wrap gap-1">
                {#each role.reasons as reason}
                  <span class="rounded bg-surface-container px-1.5 py-0.5 text-2xs text-on-surface-variant">{REASONS[reason]()}</span>
                {/each}
                {#if role.blocksSanctions}
                  <span class="rounded bg-warning/10 px-1.5 py-0.5 text-2xs text-on-warning-container">{m.rhx_blocks_sanctions()}</span>
                {/if}
              </span>
            </li>
          {/each}
        </ul>
        <p class="text-xs text-on-surface-variant">{m.rhx_fix_hint()}</p>
      {/if}
    </div>
  {/if}
</SectionCard>
