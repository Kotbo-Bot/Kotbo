<!-- Toutes les sources de la page, sur un seul sélecteur. -->
<script lang="ts">
  import { m } from '../../i18n';
  import { isPhone } from '../../stores/media.svelte';
  import LogSegmented from './LogSegmented.svelte';
  import type { LogSourceKey } from '../../logs/types';

  let { value, onchange }: { value: LogSourceKey; onchange: (value: LogSourceKey) => void } = $props();
</script>

<LogSegmented
  label={m.lgj_source_label()}
  {value}
  {onchange}
  options={[
    { value: 'staff', label: m.lgj_source_staff() },
    { value: 'discord', label: $isPhone ? m.lgj_source_discord_short() : m.lgj_source_discord() },
    { value: 'audit', label: m.lgj_source_audit() },
    { value: 'automod', label: m.lgj_source_automod() },
    { value: 'transcripts', label: m.lgj_source_transcripts() },
  ]}
/>
