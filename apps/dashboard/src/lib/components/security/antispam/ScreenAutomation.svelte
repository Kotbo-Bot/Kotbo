<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();
</script>

<ListGroup title={m.asm_automation_title()}>
  <ListRow label={m.asp_toggle_typing()} description={m.asp_toggle_typing_help()}>
    <ToggleSwitch checked={config.typingSignalEnabled} ariaLabel={m.asp_toggle_typing()} onToggle={(v) => (config.typingSignalEnabled = v)} />
  </ListRow>
  <ListRow label={m.asp_toggle_paste()} description={m.asp_toggle_paste_help()}>
    <ToggleSwitch checked={config.pasteSignalEnabled} ariaLabel={m.asp_toggle_paste()} onToggle={(v) => (config.pasteSignalEnabled = v)} />
  </ListRow>
</ListGroup>
