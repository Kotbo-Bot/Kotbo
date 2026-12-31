<script lang="ts">
  import { seasonPlanningFrom, type ClanSettingsForm, type SeasonPlanning } from '../../clanSettingsForm';
  import { m, dateLocale } from '../../i18n';
  import { Button, Field, SectionCard } from '../ui';
  import ClanSeasonHistory from './ClanSeasonHistory.svelte';
  import ClanSelectField from './ClanSelectField.svelte';
  import ClanSwitchRow from './ClanSwitchRow.svelte';
  import { channelOptions, type ClanDiscord } from './clanOptions';

  let {
    form = $bindable(),
    planning = $bindable(),
    season,
    startsAt,
    endsAt,
    lastWinner,
    discord,
    saving,
    canManageSettings,
    closing,
    onCloseSeason,
    onSavePlanning,
    onClearPlanning,
  }: {
    form: ClanSettingsForm;
    planning: SeasonPlanning;
    season: number;
    startsAt: string | null;
    endsAt: string | null;
    lastWinner: string | null;
    discord: ClanDiscord;
    saving: boolean;
    canManageSettings: boolean;
    /** Aperçu de la clôture en cours de calcul. */
    closing: boolean;
    onCloseSeason: () => void;
    onSavePlanning: () => void;
    onClearPlanning: () => void;
  } = $props();

  const MINUTE = 60_000;
  const DEFAULT_SEASON_MS = 90 * 24 * 60 * MINUTE;

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => { now = Date.now(); }, MINUTE);
    return () => clearInterval(timer);
  });

  const timeRemaining = $derived.by(() => {
    if (!endsAt) return m.clan_season_unplanned();
    const minutes = Math.floor((new Date(endsAt).getTime() - now) / MINUTE);
    if (minutes < 0) return m.clan_season_ended();
    return m.clan_season_ends_in({ days: Math.floor(minutes / 1440), hours: Math.floor(minutes / 60) % 24, minutes: minutes % 60 });
  });

  const formatDate = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'long', timeStyle: 'short' });

  const PRESETS = [
    { months: 1, label: () => m.clan_month_1() },
    { months: 3, label: () => m.clan_quarter() },
    { months: 6, label: () => m.clan_month_6() },
    { months: 12, label: () => m.clan_year_1() },
  ];

  function fillFromNow(months: number) {
    const start = new Date();
    const end = new Date(start);
    end.setMonth(end.getMonth() + months);
    planning = seasonPlanningFrom(start.toISOString(), end.toISOString());
  }

  /** Prochaine saison collée à la fin de l'actuelle, avec la même durée. */
  function fillAfterCurrent() {
    if (!endsAt) return;
    const end = new Date(endsAt).getTime();
    const duration = startsAt ? end - new Date(startsAt).getTime() : 0;
    planning = seasonPlanningFrom(endsAt, new Date(end + (duration > 0 ? duration : DEFAULT_SEASON_MS)).toISOString());
  }
</script>

<div class="space-y-6">
  <SectionCard icon="Calendar" title={m.clan_season_current({ n: season })} description={m.clan_season_close_desc()}>
    {#snippet actions()}
      {#if canManageSettings}
        <Button variant="danger" size="sm" icon="flag" loading={closing} onclick={onCloseSeason}>{m.clan_close_season_btn()}</Button>
      {/if}
    {/snippet}
    <dl class="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
      <div>
        <dt class="text-xs text-on-surface-variant">{m.clan_time_remaining_label()}</dt>
        <dd class="font-semibold text-on-surface tabular-nums">{timeRemaining}</dd>
      </div>
      {#if startsAt && endsAt}
        <div>
          <dt class="text-xs text-on-surface-variant">{m.clan_season_dates_label()}</dt>
          <dd class="text-on-surface">{m.clan_season_start_label({ date: formatDate(startsAt) })}</dd>
          <dd class="text-on-surface">{m.clan_season_end_label({ date: formatDate(endsAt) })}</dd>
        </div>
      {/if}
      {#if lastWinner}
        <div>
          <dt class="text-xs text-on-surface-variant">{m.clan_last_winner_label({ n: season - 1 })}</dt>
          <dd class="font-semibold text-on-surface">{lastWinner}</dd>
        </div>
      {/if}
    </dl>
  </SectionCard>

  <SectionCard icon="Clock" title={m.clan_plan_season_heading()} description={m.clan_auto_renew_desc()}>
    <div class="space-y-5">
      {#if canManageSettings}
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-xs font-semibold text-on-surface-variant">{m.clan_quick_fill_label()}</span>
          {#each PRESETS as preset (preset.months)}
            <Button variant="ghost" size="sm" onclick={() => fillFromNow(preset.months)}>{preset.label()}</Button>
          {/each}
          {#if endsAt}
            <Button variant="ghost" size="sm" title={m.clan_chain_title()} onclick={fillAfterCurrent}>{m.clan_chain_btn()}</Button>
          {/if}
        </div>
      {/if}

      <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Field id="clan-season-start" label={m.clan_start_date_label()}>
          {#snippet children(id, describedBy)}
            <div class="flex gap-2">
              <input {id} aria-describedby={describedBy} class="input" type="date" bind:value={planning.startDate} disabled={!canManageSettings} />
              <input aria-label={m.clan_start_time()} class="input max-w-32" type="time" bind:value={planning.startTime} disabled={!canManageSettings} />
            </div>
          {/snippet}
        </Field>
        <Field id="clan-season-end" label={m.clan_end_date_label()}>
          {#snippet children(id, describedBy)}
            <div class="flex gap-2">
              <input {id} aria-describedby={describedBy} class="input" type="date" bind:value={planning.endDate} disabled={!canManageSettings} />
              <input aria-label={m.clan_end_time()} class="input max-w-32" type="time" bind:value={planning.endTime} disabled={!canManageSettings} />
            </div>
          {/snippet}
        </Field>
      </div>

      <p class="text-xs text-on-surface-variant">{startsAt && endsAt ? m.clan_auto_renew_active() : m.clan_auto_renew_inactive()}</p>

      {#if canManageSettings}
        <div class="flex flex-wrap justify-end gap-2">
          {#if startsAt || endsAt}
            <Button variant="ghost" size="sm" disabled={saving} onclick={onClearPlanning}>{m.clan_cancel_planning_btn()}</Button>
          {/if}
          <Button
            variant="primary"
            size="sm"
            loading={saving}
            disabled={!planning.startDate || !planning.endDate}
            disabledReason={m.clan_err_invalid_dates()}
            onclick={onSavePlanning}
          >
            {m.clan_save_planning_btn()}
          </Button>
        </div>
      {/if}
    </div>
  </SectionCard>

  <SectionCard icon="Trophy" title={m.clan_rewards_heading()}>
    <div class="space-y-4">
      <ClanSelectField
        id="clan-announcement-channel"
        label={m.clan_announcement_channel_label()}
        hint={m.clan_announcement_channel_desc()}
        bind:value={form.clanAnnouncementChannelId}
        options={channelOptions(discord.channels)}
        placeholder={m.clan_option_none_disabled()}
        disabled={!canManageSettings}
      />
      <div class="divide-y divide-outline-variant/20">
        <ClanSwitchRow label={m.clan_boost_giveaways_title()} description={m.clan_boost_giveaways_desc()} bind:checked={form.clanRewardGiveaway} disabled={!canManageSettings} />
        <ClanSwitchRow label={m.clan_leader_role_reward_title()} description={m.clan_leader_role_reward_desc()} bind:checked={form.clanRewardLeaderRole} disabled={!canManageSettings} />
      </div>
    </div>
  </SectionCard>

  {#if season > 1}
    <ClanSeasonHistory currentSeason={season} />
  {/if}
</div>
