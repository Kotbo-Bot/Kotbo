<script lang="ts">
  import { BIRTHDAY_UPCOMING_DAYS } from '@kotbo/shared';
  import type { BirthdaysData } from '../../api';
  import type { BirthdayTab } from '../../birthdayForm';
  import Papicon from '../Papicon.svelte';
  import EmptyState from '../EmptyState.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import BarChart from '../BarChart.svelte';
  import Callout from '../ui/Callout.svelte';
  import Button from '../ui/Button.svelte';
  import { StatTile } from '../ui';
  import { m, dateLocale } from '../../i18n';

  let { data, onNavigate }: { data: BirthdaysData; onNavigate: (tab: BirthdayTab) => void } = $props();

  const signupChart = $derived(data.stats.signups.map((entry) => ({
    label: new Intl.DateTimeFormat(dateLocale(), { month: 'short', timeZone: 'UTC' }).format(new Date(`${entry.month}-01T00:00:00Z`)),
    value: entry.count,
  })));
  const shareOfMembers = $derived(
    data.memberCount
      ? new Intl.NumberFormat(dateLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(data.total / data.memberCount)
      : '-',
  );

  function formatDate(day: number, month: number): string {
    return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2000, month - 1, day)));
  }

  function whenLabel(inDays: number): string {
    return inDays === 0 ? m.bdy_today() : m.bdy_in_days({ days: inDays });
  }
</script>

<div class="space-y-6">
  <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
    <StatTile icon="Users" tone="bg-primary/10 text-primary" value={data.total} label={m.bdy_stat_registered()} />
    <StatTile icon="Percent" tone="bg-warning/10 text-on-warning-container" value={shareOfMembers} label={m.bdy_stat_share()} />
    <StatTile icon="Eye" tone="bg-success/10 text-on-success-container" value={data.stats.visible} label={m.bdy_stat_visible()} />
  </div>

  {#if !data.config.channelId}
    <Callout variant="info" title={m.bdy_advice_no_channel_title()}>
      <p>{m.bdy_advice_no_channel_desc()}</p>
      {#snippet actions()}
        <Button size="sm" icon="Megaphone" onclick={() => onNavigate('announcement')}>{m.bdy_advice_no_channel_action()}</Button>
      {/snippet}
    </Callout>
  {/if}

  {#if data.total === 0}
    <Callout variant="info" title={m.bdy_advice_no_members_title()}>
      <p>{m.bdy_advice_no_members_desc()}</p>
      {#snippet actions()}
        <Button size="sm" icon="UserPlus" onclick={() => onNavigate('members')}>{m.bdy_advice_no_members_action()}</Button>
      {/snippet}
    </Callout>
  {/if}

  {#if data.roleManageable === false}
    <Callout variant="warning" title={m.bdy_role_unmanageable_title()}>
      <p>{m.bdy_role_unmanageable_body()}</p>
      {#snippet actions()}
        <Button size="sm" icon="Award" onclick={() => onNavigate('rewards')}>{m.bdy_advice_role_action()}</Button>
      {/snippet}
    </Callout>
  {/if}

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
    <div class="flex flex-wrap items-baseline justify-between gap-2">
      <h3 class="text-base font-semibold flex items-center gap-2.5">
        <Papicon icon="Gift" size={16} />
        {m.bdy_upcoming_heading({ days: BIRTHDAY_UPCOMING_DAYS })}
      </h3>
      <p class="text-sm text-on-surface-variant">{m.bdy_total({ count: data.total })}</p>
    </div>

    {#if data.upcoming.length === 0}
      <EmptyState
        icon="gift"
        title={m.bdy_upcoming_empty_title()}
        description={m.bdy_upcoming_empty_desc()}
        reason="accumulating"
      />
    {:else}
      <ul class="divide-y divide-outline-variant/20">
        {#each data.upcoming as entry (entry.userId)}
          <li class="flex items-center justify-between gap-3 py-2.5">
            <UserDisplay
              userId={entry.userId}
              name={entry.displayName}
              avatarUrl={entry.avatarUrl}
              subtitle={formatDate(entry.day, entry.month)}
              size="sm"
            />
            <span class="flex items-center gap-1.5 text-sm {entry.inDays === 0 ? 'text-primary font-semibold' : 'text-on-surface-variant'}">
              {#if entry.inDays === 0}<Papicon icon="gift" size={14} />{/if}
              {whenLabel(entry.inDays)}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
    <h3 class="text-base font-semibold flex items-center gap-2.5">
      <Papicon icon="BarChart3" size={16} />
      {m.bdy_stat_signups()}
    </h3>
    <BarChart data={signupChart} height={160} />
  </section>
</div>
