<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();
</script>

<ListGroup title={m.asm_public_title()} footer={m.asm_public_variables({ user: '{user}', sanction: '{sanction}', raison: '{raison}', duree: '{duree}' })}>
  <ListRow label={m.asm_public_toggle()} description={m.asm_public_toggle_help()}>
    <ToggleSwitch checked={config.publicMessageEnabled} ariaLabel={m.asm_public_toggle()} onToggle={(v) => (config.publicMessageEnabled = v)} />
  </ListRow>
  <ListRow label={m.asm_public_text()} description={m.asm_public_text_help()} stacked>
    <textarea
      aria-label={m.asm_public_text()}
      rows="3"
      maxlength="500"
      placeholder={m.asm_public_placeholder({ user: '{user}', sanction: '{sanction}' })}
      value={config.publicMessage ?? ''}
      oninput={(e) => (config.publicMessage = e.currentTarget.value || null)}
      class="input w-full resize-y"
    ></textarea>
  </ListRow>
</ListGroup>
