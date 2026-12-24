<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();
</script>

<ListGroup title={m.asm_messages_title()}>
  <ListRow label={m.asp_toggle_cadence()} description={m.asp_toggle_cadence_help()}>
    <ToggleSwitch checked={config.cadenceEnabled} ariaLabel={m.asp_toggle_cadence()} onToggle={(v) => (config.cadenceEnabled = v)} />
  </ListRow>
  <ListRow label={m.asp_window_seconds()} description={m.asm_window_help()}>
    <input aria-label={m.asp_window_seconds()} type="number" min="5" max="300" bind:value={config.windowSeconds} class="input w-24" />
  </ListRow>
</ListGroup>

<ListGroup title={m.asm_classic_title()} footer={m.asm_classic_footer()}>
  <ListRow label={m.asm_classic_rule()} description={m.asm_classic_rule_desc()} href="/security/filters" />
</ListGroup>
