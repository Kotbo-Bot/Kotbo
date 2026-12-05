<script lang="ts">
  /**
   * État du module : ce qui tourne sur Discord, donc la configuration
   * enregistrée. Un salon choisi mais pas encore enregistré n'y figure pas.
   */
  import type { BirthdaySettings } from '@kotbo/shared';
  import type { BirthdaysData } from '../../api';
  import Skeleton from '../Skeleton.svelte';
  import { m, dateLocale } from '../../i18n';

  let {
    data,
    loading,
    channelOptions,
    roles,
  }: {
    data: BirthdaysData | null;
    loading: boolean;
    channelOptions: Array<{ id: string; name: string }>;
    roles: Array<{ id: string; name: string }>;
  } = $props();

  function channelName(channelId: string | null, none: string): string {
    if (!channelId) return none;
    return channelOptions.find((channel) => channel.id === channelId)?.name ?? m.bdy_channel_gone();
  }

  function roleName(roleId: string | null): string {
    if (!roleId) return m.bdy_role_none();
    const role = roles.find((entry) => entry.id === roleId);
    return role ? `@${role.name}` : m.bdy_role_gone();
  }

  function giftSummary(config: BirthdaySettings): string {
    if (config.giftCoins === 0 && config.giftXp === 0) return m.bdy_gift_none();
    return m.bdy_gift_summary({ coins: config.giftCoins, xp: config.giftXp });
  }

  const hourFormat = $derived(new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }));
  const hourLabel = (hour: number) => hourFormat.format(new Date(Date.UTC(2000, 0, 1, hour)));
</script>

{#if loading || !data}
  <Skeleton height="160px" />
{:else}
  <dl class="space-y-2 text-sm">
    <div class="flex items-center justify-between gap-3">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_channel_label()}</dt>
      <dd class="font-semibold text-right truncate {data.config.channelId ? '' : 'text-on-surface-variant'}">{channelName(data.config.channelId, m.bdy_channel_none())}</dd>
    </div>
    <div class="flex items-center justify-between gap-3">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_hour_label()}</dt>
      <dd class="font-semibold">{hourLabel(data.config.announceHour)}</dd>
    </div>
    <div class="flex items-center justify-between gap-3">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_role_label()}</dt>
      <dd class="font-semibold text-right truncate {data.config.roleId ? '' : 'text-on-surface-variant'}">{roleName(data.config.roleId)}</dd>
    </div>
    <div class="flex items-center justify-between gap-3">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_status_gift()}</dt>
      <dd class="font-semibold text-right">{giftSummary(data.config)}</dd>
    </div>
    <div class="flex items-center justify-between gap-3">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_wish_label()}</dt>
      <dd class="font-semibold">{data.config.wishButton ? m.bdy_status_on() : m.bdy_status_off()}</dd>
    </div>
    <div class="flex items-center justify-between gap-3">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_section_dm_title()}</dt>
      <dd class="font-semibold">{data.config.dmEnabled ? m.bdy_status_on() : m.bdy_status_off()}</dd>
    </div>
    <div class="flex items-center justify-between gap-3 border-t border-outline-variant/15 pt-2">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_calendar_label()}</dt>
      <dd class="font-semibold text-right truncate {data.config.calendarChannelId ? '' : 'text-on-surface-variant'}">{channelName(data.config.calendarChannelId, m.bdy_calendar_none())}</dd>
    </div>
    <div class="flex items-center justify-between gap-3">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_reminder_label()}</dt>
      <dd class="font-semibold text-right truncate {data.config.reminderChannelId ? '' : 'text-on-surface-variant'}">{channelName(data.config.reminderChannelId, m.bdy_reminder_none())}</dd>
    </div>
    <div class="flex items-center justify-between gap-3 border-t border-outline-variant/15 pt-2">
      <dt class="text-on-surface-variant shrink-0">{m.bdy_stat_registered()}</dt>
      <dd class="font-semibold">{data.total}</dd>
    </div>
  </dl>
{/if}
