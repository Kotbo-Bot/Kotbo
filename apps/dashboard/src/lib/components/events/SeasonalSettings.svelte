<script lang="ts">
  import ChannelSelect from '../ChannelSelect.svelte';
  import type { AdventConfig, EggHuntConfig } from '@kotbo/shared';
  import { SectionCard, Segmented, SettingsRow } from '../ui';
  import MultiSelect from '../MultiSelect.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { m } from '../../i18n';

  type Draft = { type: string; channelId: string | null; config: Record<string, unknown> };
  let { event = $bindable() }: { event: Draft } = $props();

  const textChannels = $derived((dashboardStore.state.discordChannels || []).filter((c) => c.type === 'text' || c.type === 'announcement'));
  const roles = $derived(dashboardStore.state.discordRoles || []);
  const isAdvent = $derived(event.type === 'ADVENT');
  // Les deux formes partagent `config` : chaque branche du gabarit lit la sienne.
  const advent = $derived(event.config as unknown as AdventConfig);
  const hunt = $derived(event.config as unknown as EggHuntConfig);
  const rewardOptions = $derived([
    { value: 'COINS', label: m.evs_reward_coins() },
    { value: 'XP', label: m.evs_reward_xp() },
  ]);

  // Une ligne par case : le texte se garde tel quel pendant la saisie, la liste suit.
  let messagesText = $state(((event.config.messages as string[] | undefined) ?? []).join('\n'));
  const onMessages = () => (event.config.messages = messagesText.split('\n'));
</script>

{#if isAdvent}
  <SectionCard title={m.evs_advent_title()} description={m.evs_advent_desc()} icon="Gift" flush>
    <div class="divide-y divide-outline-variant">
      <SettingsRow label={m.evs_panel_channel()} description={m.evs_panel_channel_desc()} labelFor="evs-channel">
        <ChannelSelect
          id="evs-channel"
          class="w-full sm:w-72"
          channels={textChannels}
          bind:value={event.channelId}
          nullable
          noneLabel={m.eve_channel_pick()}
          placeholder={m.eve_channel_pick()}
          label={m.eve_channel_pick()}
        />
      </SettingsRow>
      <SettingsRow label={m.evs_start_date()} labelFor="evs-start">
        <input id="evs-start" class="input w-48" type="date" bind:value={advent.startDate} />
      </SettingsRow>
      <SettingsRow label={m.evs_days()} labelFor="evs-days">
        <input id="evs-days" class="input w-24" type="number" min="1" max="31" bind:value={advent.days} />
      </SettingsRow>
      <SettingsRow label={m.evs_reward_type()} description={advent.rewardType === 'COINS' ? m.evs_reward_coins_hint() : undefined}>
        <Segmented label={m.evs_reward_type()} options={rewardOptions} value={advent.rewardType} onchange={(v) => (advent.rewardType = v as 'COINS' | 'XP')} />
      </SettingsRow>
      <SettingsRow label={m.evs_daily_amount()} labelFor="evs-daily">
        <input id="evs-daily" class="input w-32" type="number" min="0" max="100000" bind:value={advent.dailyAmount} />
      </SettingsRow>
      <SettingsRow label={m.evs_final_amount()} labelFor="evs-final">
        <input id="evs-final" class="input w-32" type="number" min="0" max="100000" bind:value={advent.finalAmount} />
      </SettingsRow>
      <SettingsRow label={m.evs_completion_role()} description={m.evs_role_hint()} labelFor="evs-role">
        <select id="evs-role" class="input w-full sm:w-72" bind:value={advent.completionRoleId}>
          <option value={null}>{m.eve_role_none()}</option>
          {#each roles as role (role.id)}<option value={role.id}>@{role.name}</option>{/each}
        </select>
      </SettingsRow>
      <SettingsRow label={m.evs_messages()} description={m.evs_messages_hint()} labelFor="evs-messages" stacked>
        <textarea id="evs-messages" class="input min-h-40 w-full font-mono text-sm" rows="8" bind:value={messagesText} oninput={onMessages}></textarea>
      </SettingsRow>
    </div>
  </SectionCard>
{:else}
  <SectionCard title={m.evs_hunt_title()} description={m.evs_hunt_desc()} icon="Sparkles" flush>
    <div class="divide-y divide-outline-variant">
      <SettingsRow label={m.evs_egg_channels()} labelFor="evs-egg-channels" stacked>
        <MultiSelect id="evs-egg-channels" bind:values={hunt.channelIds} options={textChannels.map((c) => ({ id: c.id, name: `#${c.name}` }))} placeholder={m.evs_egg_channels_ph()} />
      </SettingsRow>
      <SettingsRow label={m.evs_announce_channel()} description={m.evs_announce_channel_desc()} labelFor="evs-announce">
        <ChannelSelect
          id="evs-announce"
          class="w-full sm:w-72"
          channels={textChannels}
          bind:value={event.channelId}
          nullable
          noneLabel={m.eve_channel_none()}
          placeholder={m.eve_channel_none()}
          label={m.lg_select_channel_ph()}
        />
      </SettingsRow>
      <SettingsRow label={m.evs_start_at()} labelFor="evs-start-at">
        <input id="evs-start-at" class="input w-full sm:w-72" type="datetime-local" bind:value={hunt.startAt} />
      </SettingsRow>
      <SettingsRow label={m.evs_end_at()} labelFor="evs-end-at">
        <input id="evs-end-at" class="input w-full sm:w-72" type="datetime-local" bind:value={hunt.endAt} />
      </SettingsRow>
      <SettingsRow label={m.evs_eggs_per_day()} description={m.evs_eggs_per_day_desc()} labelFor="evs-per-day">
        <input id="evs-per-day" class="input w-24" type="number" min="1" max="96" bind:value={hunt.eggsPerDay} />
      </SettingsRow>
      <SettingsRow label={m.evs_egg_lifetime()} description={m.evs_egg_lifetime_desc()} labelFor="evs-lifetime">
        <input id="evs-lifetime" class="input w-24" type="number" min="5" max="1440" bind:value={hunt.eggLifetimeMinutes} />
      </SettingsRow>
      <SettingsRow label={m.evs_reward_type()} description={hunt.rewardType === 'COINS' ? m.evs_reward_coins_hint() : undefined}>
        <Segmented label={m.evs_reward_type()} options={rewardOptions} value={hunt.rewardType} onchange={(v) => (hunt.rewardType = v as 'COINS' | 'XP')} />
      </SettingsRow>
      <SettingsRow label={m.evs_egg_amount()} labelFor="evs-amount">
        <input id="evs-amount" class="input w-32" type="number" min="0" max="100000" bind:value={hunt.amount} />
      </SettingsRow>
      <SettingsRow label={m.evs_golden_chance()} labelFor="evs-golden">
        <input id="evs-golden" class="input w-24" type="number" min="0" max="50" bind:value={hunt.goldenChance} />
      </SettingsRow>
      <SettingsRow label={m.evs_golden_multiplier()} labelFor="evs-golden-x">
        <input id="evs-golden-x" class="input w-24" type="number" min="2" max="20" bind:value={hunt.goldenMultiplier} />
      </SettingsRow>
      <SettingsRow label={m.evs_goal_eggs()} description={m.evs_goal_eggs_desc()} labelFor="evs-goal">
        <input id="evs-goal" class="input w-24" type="number" min="0" bind:value={hunt.goalEggs} />
      </SettingsRow>
      {#if hunt.goalEggs > 0}
        <SettingsRow label={m.evs_goal_role()} description={m.evs_role_hint()} labelFor="evs-goal-role">
          <select id="evs-goal-role" class="input w-full sm:w-72" bind:value={hunt.goalRoleId}>
            <option value={null}>{m.eve_role_none()}</option>
            {#each roles as role (role.id)}<option value={role.id}>@{role.name}</option>{/each}
          </select>
        </SettingsRow>
      {/if}
    </div>
  </SectionCard>
{/if}
