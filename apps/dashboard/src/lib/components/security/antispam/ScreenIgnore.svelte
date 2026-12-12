<script lang="ts">
  import { m } from '../../../i18n';
  import { dashboardStore } from '../../../stores/dashboard.svelte';
  import { exemptionOptions } from '../../../channelUtils';
  import { Callout } from '../../ui';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();

  const roles = $derived((dashboardStore.state.discordRoles ?? []) as { id: string; name: string }[]);
  const channels = $derived((dashboardStore.state.discordChannels ?? []) as { id: string; name: string }[]);
  const exemptTargets = $derived(exemptionOptions(channels, dashboardStore.state.discordCategories ?? []));

  function toggle(list: 'bypassRoleIds' | 'bypassChannelIds', id: string) {
    config[list] = config[list].includes(id) ? config[list].filter((x) => x !== id) : [...config[list], id];
  }

  const chip = (on: boolean) =>
    `px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
      on
        ? 'bg-primary/15 border-primary/40 text-primary'
        : 'bg-surface-container-low border-outline-variant/40 text-on-surface-variant hover:text-on-surface'
    }`;
</script>

<div class="space-y-6">
  <Callout variant="info">{m.asp_staff_exempt()}</Callout>

  <div>
    <p class="mb-2 text-xs font-medium text-on-surface-variant">
      {m.asp_exempt_roles()}{config.bypassRoleIds.length > 0 ? ` (${config.bypassRoleIds.length})` : ''}
    </p>
    <div class="flex flex-wrap gap-1.5">
      {#each roles as role (role.id)}
        <button type="button" class={chip(config.bypassRoleIds.includes(role.id))} onclick={() => toggle('bypassRoleIds', role.id)}>{role.name}</button>
      {/each}
    </div>
  </div>

  <div>
    <p class="mb-1 text-xs font-medium text-on-surface-variant">
      {m.asp_exempt_channels()}{config.bypassChannelIds.length > 0 ? ` (${config.bypassChannelIds.length})` : ''}
    </p>
    <p class="mb-2 text-2xs text-on-surface-variant">{m.asp_exempt_channels_help()}</p>
    <div class="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
      {#each exemptTargets as channel (channel.id)}
        <button type="button" class={chip(config.bypassChannelIds.includes(channel.id))} onclick={() => toggle('bypassChannelIds', channel.id)}>{channel.name}</button>
      {/each}
    </div>
  </div>
</div>
