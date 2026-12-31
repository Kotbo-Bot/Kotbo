<script lang="ts">
  import { untrack } from 'svelte';
  import type { ClanSettingsForm } from '../../clanSettingsForm';
  import { m } from '../../i18n';
  import { Segmented } from '../ui';
  import ClanBetList from './ClanBetList.svelte';
  import ClanBetSettings from './ClanBetSettings.svelte';
  import type { ClanDiscord } from './clanOptions';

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

  // Paris éteints : on arrive sur les réglages, là où ils s'allument.
  let view = $state<'list' | 'settings'>(untrack(() => (form.betsEnabled ? 'list' : 'settings')));
</script>

<div class="space-y-6">
  <Segmented
    label={m.clan_tab_bets()}
    options={[
      { value: 'list', label: m.clan_bets_view_list(), icon: 'Coins' },
      { value: 'settings', label: m.clan_bets_view_settings(), icon: 'Settings' },
    ]}
    value={view}
    onchange={(value) => (view = value)}
  />

  {#if view === 'list'}
    <ClanBetList {canManageSettings} />
  {:else}
    <ClanBetSettings bind:form {discord} {clansEnabled} {canManageSettings} />
  {/if}
</div>
