<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();
</script>

<ListGroup title={m.asp_toggle_duplicate()}>
  <ListRow label={m.asm_enabled()} description={m.asp_toggle_duplicate_help()}>
    <ToggleSwitch checked={config.duplicateEnabled} ariaLabel={m.asm_enabled()} onToggle={(v) => (config.duplicateEnabled = v)} />
  </ListRow>
  <ListRow label={m.asp_duplicate_similarity()} description={m.asm_similarity_help()}>
    <input aria-label={m.asp_duplicate_similarity()} type="number" min="0.5" max="1" step="0.01" bind:value={config.duplicateSimilarity} class="input w-24" />
  </ListRow>
</ListGroup>
