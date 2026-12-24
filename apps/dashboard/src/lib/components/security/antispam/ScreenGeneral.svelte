<script lang="ts">
  import ChannelSelect from '../../ChannelSelect.svelte';
  import { m } from '../../../i18n';
  import { dashboardStore } from '../../../stores/dashboard.svelte';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();

  const channels = $derived((dashboardStore.state.discordChannels ?? []) as { id: string; name: string }[]);
</script>

<ListGroup title={m.asp_activation_title()} footer={m.asp_activation_desc()}>
  <ListRow label={m.asp_engine()} description={m.asp_engine_desc()}>
    <ToggleSwitch checked={config.enabled} ariaLabel={m.asp_engine()} onToggle={(v) => (config.enabled = v)} />
  </ListRow>
  <ListRow
    label={m.asp_shadow_mode()}
    description={config.shadowMode ? m.asp_shadow_on() : m.asp_shadow_off_label() + m.asp_shadow_off_desc()}
  >
    <ToggleSwitch checked={config.shadowMode} ariaLabel={m.asp_shadow_mode()} onToggle={(v) => (config.shadowMode = v)} />
  </ListRow>
  <ListRow label={m.asp_toggle_trust()} description={m.asp_toggle_trust_help()}>
    <ToggleSwitch checked={config.trustEnabled} ariaLabel={m.asp_toggle_trust()} onToggle={(v) => (config.trustEnabled = v)} />
  </ListRow>
  <ListRow label={m.asp_alert_channel()}>
    <ChannelSelect
      class="w-full"
      {channels}
      bind:value={config.alertChannelId}
      nullable
      noneLabel={m.asp_alert_channel_default()}
      placeholder={m.asp_alert_channel_default()}
      label={m.asp_alert_channel()}
    />
  </ListRow>
</ListGroup>
