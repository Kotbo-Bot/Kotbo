<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();
</script>

<ListGroup title={m.asp_toggle_cross_channel()}>
  <ListRow label={m.asm_enabled()} description={m.asp_toggle_cross_channel_help()}>
    <ToggleSwitch checked={config.crossChannelEnabled} ariaLabel={m.asm_enabled()} onToggle={(v) => (config.crossChannelEnabled = v)} />
  </ListRow>
  <ListRow label={m.asp_cross_channel_threshold()} description={m.asm_cross_channel_help()}>
    <input aria-label={m.asp_cross_channel_threshold()} type="number" min="2" max="20" bind:value={config.crossChannelThreshold} class="input w-24" />
  </ListRow>
  <ListRow label={m.asp_window_seconds()} description={m.asm_window_help()}>
    <input aria-label={m.asp_window_seconds()} type="number" min="5" max="300" bind:value={config.windowSeconds} class="input w-24" />
  </ListRow>
</ListGroup>
