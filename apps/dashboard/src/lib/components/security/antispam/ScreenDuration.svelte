<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();
</script>

<ListGroup title={m.asm_duration_title()} footer={m.asm_duration_footer()}>
  <ListRow label={m.asp_timeout_minutes()} description={m.asm_duration_help()}>
    <input aria-label={m.asp_timeout_minutes()} type="number" min="1" max="40320" bind:value={config.timeoutMinutes} class="input w-28" />
  </ListRow>
</ListGroup>
