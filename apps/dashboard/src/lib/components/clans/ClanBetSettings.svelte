<script lang="ts">
  import {
    BET_ACCEPT_WINDOW_HOURS_MAX,
    BET_ACCEPT_WINDOW_HOURS_MIN,
    BET_DEBT_CEILING,
    BET_OPEN_PER_MEMBER_CEILING,
    BET_PARTICIPANTS_CEILING,
    BET_PARTICIPANTS_MIN,
    BET_SEASON_REWARD_CEILING,
    BET_SIDES_CEILING,
    BET_SIDES_MIN,
    BET_STAKE_CEILING,
    BET_STAKE_FLOOR,
  } from '@kotbo/shared';
  import type { ClanSettingsForm } from '../../clanSettingsForm';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import SearchableSelect from '../SearchableSelect.svelte';
  import { seasonRoleRefusal } from '../seasons/seasonRoleBlockers';
  import { Callout, Field, SectionCard, Segmented } from '../ui';
  import ClanNumberField from './ClanNumberField.svelte';
  import ClanSelectField from './ClanSelectField.svelte';
  import ClanSwitchRow from './ClanSwitchRow.svelte';
  import { channelOptions, roleOptions, type ClanDiscord } from './clanOptions';

  let {
    form = $bindable(),
    discord,
    clansEnabled,
    canManageSettings,
  }: {
    form: ClanSettingsForm;
    discord: ClanDiscord;
    clansEnabled: boolean;
    canManageSettings: boolean;
  } = $props();

  const channels = $derived(channelOptions(discord.channels));

  const managerRoles = $derived(
    form.betResolverRoleIds.map((id) => discord.roles.find((role) => role.id === id) ?? { id, name: id }),
  );

  // Vidé après chaque ajout : le sélecteur redevient un bouton « ajouter ».
  let roleToAdd = $state<string | null>('');

  function addManagerRole(roleId: string | null) {
    if (roleId && !form.betResolverRoleIds.includes(roleId)) {
      form.betResolverRoleIds = [...form.betResolverRoleIds, roleId];
    }
    roleToAdd = '';
  }
</script>

<div class="space-y-6">
  <SectionCard icon="Coins" title={m.clan_bets_heading()} description={m.clan_bets_desc()}>
    <div class="space-y-4">
      {#if !clansEnabled}
        <Callout variant="warning">{m.clan_bets_requires_clans()}</Callout>
      {/if}
      <ClanSwitchRow label={m.clan_bets_enable_title()} bind:checked={form.betsEnabled} disabled={!canManageSettings} />
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ClanSelectField id="bet-channel" label={m.clan_bets_channel_label()} hint={m.clan_bets_channel_desc()} bind:value={form.betChannelId} options={channels} placeholder={m.clan_bets_channel_any()} disabled={!canManageSettings} />
        <ClanSelectField id="bet-announcement-channel" label={m.clan_bets_announcement_label()} hint={m.clan_bets_announcement_desc()} bind:value={form.betAnnouncementChannelId} options={channels} placeholder={m.clan_bets_announcement_same()} disabled={!canManageSettings} />
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <ClanNumberField id="bet-min-stake" label={m.clan_bets_min_stake_label()} min={BET_STAKE_FLOOR} max={BET_STAKE_CEILING} bind:value={form.betMinStake} disabled={!canManageSettings} />
        <ClanNumberField id="bet-max-stake" label={m.clan_bets_max_stake_label()} min={BET_STAKE_FLOOR} max={BET_STAKE_CEILING} bind:value={form.betMaxStake} disabled={!canManageSettings} />
        <ClanNumberField id="bet-max-open" label={m.clan_bets_max_open_label()} min={1} max={BET_OPEN_PER_MEMBER_CEILING} bind:value={form.betMaxOpenPerMember} disabled={!canManageSettings} />
        <ClanNumberField id="bet-window" label={m.clan_bets_window_label()} min={BET_ACCEPT_WINDOW_HOURS_MIN} max={BET_ACCEPT_WINDOW_HOURS_MAX} bind:value={form.betAcceptWindowHours} disabled={!canManageSettings} />
      </div>
    </div>
  </SectionCard>

  <SectionCard icon="Shield" title={m.clan_bets_managers_heading()} description={m.clan_bets_managers_desc()}>
    <div class="space-y-4">
      <ul class="list-disc list-inside space-y-1 text-xs text-on-surface-variant">
        <li>{m.clan_bets_managers_scope_winner()}</li>
        <li>{m.clan_bets_managers_scope_cancel()}</li>
      </ul>
      {#if managerRoles.length > 0}
        <div class="flex flex-wrap gap-2">
          {#each managerRoles as role (role.id)}
            <span class="inline-flex items-center gap-2 rounded-full bg-primary/15 px-3 py-1.5 text-xs font-semibold text-primary">
              @{role.name}
              {#if canManageSettings}
                <button
                  type="button"
                  class="cursor-pointer hover:text-on-surface"
                  aria-label={m.clan_bets_managers_remove({ role: role.name })}
                  onclick={() => (form.betResolverRoleIds = form.betResolverRoleIds.filter((id) => id !== role.id))}
                >
                  <Papicon icon="X" size={12} />
                </button>
              {/if}
            </span>
          {/each}
        </div>
      {:else}
        <p class="text-xs text-on-surface-variant">{m.clan_bets_managers_empty()}</p>
      {/if}
      <Field id="bet-manager-add" label={m.clan_bets_managers_add_label()} hint={m.clan_bets_managers_admin_note()}>
        {#snippet children(id, describedBy)}
          <SearchableSelect
            {id}
            {describedBy}
            bind:value={roleToAdd}
            onchange={addManagerRole}
            options={roleOptions(discord.roles.filter((role) => !form.betResolverRoleIds.includes(role.id)))}
            placeholder={m.clan_bets_managers_add_placeholder()}
            disabled={!canManageSettings}
          />
        {/snippet}
      </Field>
    </div>
  </SectionCard>

  <SectionCard icon="Users" title={m.clan_bets_shapes_heading()} description={m.clan_bets_shapes_desc()}>
    <div class="space-y-4">
      <div class="divide-y divide-outline-variant/20">
        <ClanSwitchRow label={m.clan_bets_allow_pool_title()} description={m.clan_bets_allow_pool_desc()} bind:checked={form.betAllowPool} disabled={!canManageSettings} />
        <ClanSwitchRow label={m.clan_bets_allow_teams_title()} description={m.clan_bets_allow_teams_desc()} bind:checked={form.betAllowTeams} disabled={!canManageSettings} />
        <ClanSwitchRow label={m.clan_bets_allow_open_title()} description={m.clan_bets_allow_open_desc()} bind:checked={form.betAllowOpen} disabled={!canManageSettings} />
      </div>
      <div class="space-y-1.5">
        <p class="field-label">{m.clan_bets_stake_mode_label()}</p>
        <Segmented
          label={m.clan_bets_stake_mode_label()}
          options={[
            { value: 'PER_MEMBER', label: m.clan_bets_stake_mode_per_member() },
            { value: 'PER_SIDE', label: m.clan_bets_stake_mode_per_side() },
          ]}
          value={form.betStakeMode}
          onchange={(value) => { if (canManageSettings) form.betStakeMode = value; }}
        />
        <p class="field-hint">{m.clan_bets_stake_mode_desc()}</p>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <ClanNumberField id="bet-max-participants" label={m.clan_bets_max_participants_label()} hint={m.clan_bets_max_participants_desc()} min={BET_PARTICIPANTS_MIN} max={BET_PARTICIPANTS_CEILING} bind:value={form.betMaxParticipants} disabled={!canManageSettings} />
        <ClanNumberField id="bet-max-sides" label={m.clan_bets_max_sides_label()} hint={m.clan_bets_max_sides_desc()} min={BET_SIDES_MIN} max={BET_SIDES_CEILING} bind:value={form.betMaxSides} disabled={!canManageSettings || !form.betAllowTeams} />
      </div>
    </div>
  </SectionCard>

  <SectionCard icon="Card" title={m.clan_bets_debt_heading()}>
    <div class="space-y-4">
      <ClanSwitchRow label={m.clan_bets_debt_enable_title()} description={m.clan_bets_debt_desc()} bind:checked={form.betAllowDebt} disabled={!canManageSettings} />
      {#if form.betAllowDebt}
        <ClanNumberField id="bet-max-debt" label={m.clan_bets_max_debt_label()} hint={m.clan_bets_max_debt_desc()} max={BET_DEBT_CEILING} bind:value={form.betMaxDebt} disabled={!canManageSettings} />
        <ClanSwitchRow label={m.clan_bets_debt_reset_title()} description={m.clan_bets_debt_reset_desc()} bind:checked={form.betDebtResetOnSeason} disabled={!canManageSettings} />
      {/if}
    </div>
  </SectionCard>

  <SectionCard icon="Trophy" title={m.clan_bets_reward_heading()}>
    <div class="space-y-4">
      <ClanSwitchRow label={m.clan_bets_reward_enable_title()} description={m.clan_bets_reward_desc()} bind:checked={form.betSeasonRewardEnabled} disabled={!canManageSettings} />
      {#if form.betSeasonRewardEnabled}
        <ClanSelectField
          id="bet-reward-role"
          label={m.clan_bets_reward_role_label()}
          hint={m.clan_bets_reward_role_desc()}
          error={seasonRoleRefusal(form.betSeasonRewardRoleId, discord.roles, discord.botRoleAccess) ?? ''}
          bind:value={form.betSeasonRewardRoleId}
          options={roleOptions(discord.roles)}
          placeholder={m.clan_bets_reward_role_placeholder()}
          disabled={!canManageSettings}
        />
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <ClanNumberField id="bet-reward-1" label={m.clan_bets_reward_top1_label()} max={BET_SEASON_REWARD_CEILING} bind:value={form.betRewardTop1} disabled={!canManageSettings} />
          <ClanNumberField id="bet-reward-2" label={m.clan_bets_reward_top2_label()} max={BET_SEASON_REWARD_CEILING} bind:value={form.betRewardTop2} disabled={!canManageSettings} />
          <ClanNumberField id="bet-reward-3" label={m.clan_bets_reward_top3_label()} max={BET_SEASON_REWARD_CEILING} bind:value={form.betRewardTop3} disabled={!canManageSettings} />
        </div>
        <p class="text-xs text-on-surface-variant">{m.clan_bets_reward_amounts_desc()}</p>
      {/if}
    </div>
  </SectionCard>
</div>
