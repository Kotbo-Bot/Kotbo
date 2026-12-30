<script lang="ts">
  import { m } from '../../../i18n';
  import { ListGroup, ListRow } from '../../ui';
  import ToggleSwitch from '../../ToggleSwitch.svelte';
  import type { SpamConfig } from './types';

  let { config = $bindable() }: { config: SpamConfig } = $props();

  const LIMITS = [3, 5, 10, 20];
  const actions: { value: SpamConfig['threadSpamAction']; label: () => string }[] = [
    { value: 'DELETE', label: () => m.asm_threads_delete_only() },
    { value: 'WARN', label: () => m.eb_action_warn() },
    { value: 'TIMEOUT', label: () => m.eb_action_timeout() },
    { value: 'JAIL', label: () => m.eb_action_jail() },
    { value: 'KICK', label: () => m.eb_action_kick() },
    { value: 'SOFTBAN', label: () => m.eb_action_softban() },
    { value: 'BAN', label: () => m.eb_action_ban() },
  ];
</script>

<ListGroup title={m.asm_menu_threads()} footer={m.asm_threads_footer()}>
  <ListRow label={m.asm_threads_enabled()} description={m.asm_threads_enabled_desc()}>
    <ToggleSwitch checked={config.threadSpamEnabled} ariaLabel={m.asm_threads_enabled()} onToggle={(v) => (config.threadSpamEnabled = v)} />
  </ListRow>
  <ListRow label={m.asm_threads_limit()} description={m.asm_threads_limit_help()}>
    <select aria-label={m.asm_threads_limit()} bind:value={config.threadSpamLimit} class="input w-24">
      {#each LIMITS as limit (limit)}
        <option value={limit}>{limit}</option>
      {/each}
    </select>
  </ListRow>
  <ListRow label={m.asm_threads_action()}>
    <select aria-label={m.asm_threads_action()} bind:value={config.threadSpamAction} class="input w-56">
      {#each actions as action (action.value)}
        <option value={action.value}>{action.label()}</option>
      {/each}
    </select>
  </ListRow>
</ListGroup>
