<script lang="ts">
  import type { ClanEntry, ClansDataResult } from '../../api';
  import type { ClanSettingsForm } from '../../clanSettingsForm';
  import { m, dateLocale } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { blockedSeasonRoles } from '../seasons/seasonRoleBlockers';
  import { Button, Callout, EmptyState, Menu, SectionCard, type MenuItem } from '../ui';
  import ClanSwitchRow from './ClanSwitchRow.svelte';
  import type { ClanDiscord } from './clanOptions';

  let {
    form = $bindable(),
    clans,
    discord,
    publicUrl,
    task,
    canManageSettings,
    onCreate,
    onEdit,
    onDelete,
    onDistribute,
    onRebalance,
    onClear,
  }: {
    form: ClanSettingsForm;
    clans: ClanEntry[];
    discord: ClanDiscord;
    publicUrl: string;
    task: ClansDataResult['taskInProgress'];
    canManageSettings: boolean;
    onCreate: () => void;
    onEdit: (clan: ClanEntry) => void;
    onDelete: (clan: ClanEntry) => void;
    onDistribute: () => void;
    onRebalance: () => void;
    onClear: () => void;
  } = $props();

  const massActions = $derived<MenuItem[]>([
    { label: m.clan_distribute_btn(), description: m.clan_distribute_title(), icon: 'Users', onselect: onDistribute },
    ...(clans.length > 1
      ? [{ label: m.clan_rebalance_btn(), description: m.clan_rebalance_btn_title(), icon: 'ArrowLeftRight', onselect: onRebalance }]
      : []),
    { label: m.clan_clear_all_btn(), description: m.clan_clear_all_title(), icon: 'Trash', onselect: onClear },
  ]);

  const taskLabel = $derived({
    distribute: m.clan_task_type_distribute,
    dedupe: m.clan_task_type_dedupe,
    rebalance: m.clan_task_type_rebalance,
    clear: m.clan_task_type_clear,
  }[task?.type ?? 'clear']());

  const blockedRoles = $derived(
    blockedSeasonRoles(clans.flatMap((clan) => [clan.roleId, clan.leaderRoleId]), discord.roles, discord.botRoleAccess),
  );

  /** Sans QG, le bilan hebdomadaire n'a nulle part où être publié. */
  const clansWithoutHq = $derived(clans.filter((clan) => !clan.generalChannelId).map((clan) => clan.name));

  const roleName = (id: string) => discord.roles.find((role) => role.id === id)?.name ?? m.clan_id_fallback({ id });
  const channelName = (id: string) => discord.channels.find((channel) => channel.id === id)?.name ?? m.clan_id_fallback({ id });

  async function copyPublicUrl() {
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success(m.clan_public_page_copied());
    } catch {
      toast.error(m.clan_public_page_copy_failed());
    }
  }
</script>

<div class="space-y-6">
  {#if publicUrl}
    <SectionCard icon="Globe" title={m.clan_public_banner_title()} description={m.clan_public_page_desc()}>
      <div class="flex flex-wrap gap-2">
        <Button size="sm" icon="ExternalLink" href={publicUrl} target="_blank">{m.clan_public_page_view()}</Button>
        <Button size="sm" variant="ghost" icon="Copy" onclick={copyPublicUrl}>{m.clan_public_page_copy()}</Button>
      </div>
    </SectionCard>
  {/if}

  {#if task}
    <Callout variant="info" title={m.clan_bg_task_active()}>
      <div class="space-y-2">
        <div class="flex justify-between gap-4 text-xs">
          <span>{taskLabel}</span>
          <span class="tabular-nums">{task.processed} / {task.total}</span>
        </div>
        <progress class="w-full h-2 accent-primary" value={task.processed} max={Math.max(1, task.total)} aria-label={taskLabel}></progress>
      </div>
    </Callout>
  {/if}

  {#if blockedRoles.length > 0}
    <Callout variant="warning" title={m.clan_blocked_roles_title()}>
      <ul class="space-y-1">
        {#each blockedRoles as role (role.roleId)}
          <li>{m.sea_blocked_line({ role: role.name, reason: role.reason })}</li>
        {/each}
      </ul>
    </Callout>
  {/if}

  <SectionCard icon="Swords" title={m.clan_list_heading()}>
    {#snippet actions()}
      {#if canManageSettings && clans.length > 0}
        <div class="flex flex-wrap items-center gap-2">
          {#if task}
            <Button size="sm" icon="Users" disabled disabledReason={m.clan_task_running_hint()}>{m.clan_mass_actions()}</Button>
          {:else}
            <Menu items={massActions} label={m.clan_mass_actions()} text={m.clan_mass_actions()} icon="Users" />
          {/if}
          <Button variant="primary" size="sm" icon="Add" onclick={onCreate}>{m.clan_new_btn()}</Button>
        </div>
      {/if}
    {/snippet}

    {#if clans.length === 0}
      {#if canManageSettings}
        <EmptyState icon="Swords" title={m.clan_empty_title()} description={m.clan_empty_desc()} actionLabel={m.clan_new_btn()} onAction={onCreate} />
      {:else}
        <EmptyState icon="Swords" title={m.clan_empty_title()} reason="read-only" />
      {/if}
    {:else}
      <div class="overflow-x-auto">
        <table aria-label={m.clan_list_heading()} class="w-full min-w-160 text-left border-collapse">
          <thead>
            <tr class="border-b border-outline-variant/30 text-xs font-semibold text-on-surface-variant">
              <th scope="col" class="pb-3 pr-4">{m.clan_col_name()}</th>
              <th scope="col" class="pb-3 pr-4">{m.clan_col_role()}</th>
              <th scope="col" class="pb-3 pr-4">{m.clan_col_general_channel()}</th>
              <th scope="col" class="pb-3 pr-4">{m.clan_col_leader_role()}</th>
              <th scope="col" class="pb-3 pr-4 text-right">{m.clan_col_members()}</th>
              <th scope="col" class="pb-3 pr-4 text-right">{m.clan_col_total_xp()}</th>
              {#if canManageSettings}<th scope="col" class="pb-3 text-right">{m.clan_col_actions()}</th>{/if}
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant/20">
            {#each clans as clan (clan.id)}
              <tr>
                <td class="py-3 pr-4">
                  <span class="text-sm font-semibold text-on-surface">{clan.name}</span>
                  {#if clan.description}
                    <p class="max-w-56 truncate text-xs text-on-surface-variant" title={clan.description}>{clan.description}</p>
                  {/if}
                </td>
                <td class="py-3 pr-4 text-xs text-on-surface">@{roleName(clan.roleId)}</td>
                <td class="py-3 pr-4 text-xs {clan.generalChannelId ? 'text-on-surface' : 'text-on-surface-variant'}">
                  {clan.generalChannelId ? `#${channelName(clan.generalChannelId)}` : m.clan_none_label()}
                </td>
                <td class="py-3 pr-4 text-xs {clan.leaderRoleId ? 'text-on-surface' : 'text-on-surface-variant'}">
                  {clan.leaderRoleId ? `@${roleName(clan.leaderRoleId)}` : m.clan_none_label()}
                </td>
                <td class="py-3 pr-4 text-right text-xs tabular-nums text-on-surface">{clan.memberCount.toLocaleString(dateLocale())}</td>
                <td class="py-3 pr-4 text-right text-xs font-semibold tabular-nums text-on-surface">{clan.totalXp.toLocaleString(dateLocale())}</td>
                {#if canManageSettings}
                  <td class="py-3">
                    <div class="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" icon="Pencil" aria-label={m.clan_edit_named({ name: clan.name })} title={m.clan_edit_title()} onclick={() => onEdit(clan)} />
                      <Button
                        variant="ghost"
                        size="sm"
                        icon="Trash"
                        aria-label={m.clan_delete_named({ name: clan.name })}
                        title={m.clan_delete_title()}
                        disabled={!!task}
                        disabledReason={m.clan_task_running_hint()}
                        onclick={() => onDelete(clan)}
                      />
                    </div>
                  </td>
                {/if}
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </SectionCard>

  <SectionCard icon="Settings" title={m.clan_config_heading()}>
    <div class="divide-y divide-outline-variant/20">
      <ClanSwitchRow label={m.clan_autoassign_title()} description={m.clan_autoassign_desc()} bind:checked={form.clanAutoAssignOnJoin} disabled={!canManageSettings} />
      <ClanSwitchRow label={m.clan_digest_title()} description={m.clan_digest_desc()} bind:checked={form.clanWeeklyDigest} disabled={!canManageSettings} />
    </div>
    {#if form.clanWeeklyDigest && clansWithoutHq.length > 0}
      <Callout variant="warning">{m.clan_digest_missing_hq({ clans: clansWithoutHq.join(', ') })}</Callout>
    {/if}
  </SectionCard>
</div>
