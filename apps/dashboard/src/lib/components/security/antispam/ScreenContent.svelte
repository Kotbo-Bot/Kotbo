<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();
</script>

<ListGroup title={m.asp_toggle_content()}>
  <ListRow label={m.asm_enabled()} description={m.asp_toggle_content_help()}>
    <ToggleSwitch checked={config.contentEnabled} ariaLabel={m.asm_enabled()} onToggle={(v) => (config.contentEnabled = v)} />
  </ListRow>
</ListGroup>
