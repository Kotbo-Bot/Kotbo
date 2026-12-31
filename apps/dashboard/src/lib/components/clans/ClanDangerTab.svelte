<script lang="ts">
  import { m } from '../../i18n';
  import { Button, SectionCard } from '../ui';

  const {
    season,
    taskRunning,
    canManageSettings,
    onRollback,
    onResetAll,
  }: {
    season: number;
    taskRunning: boolean;
    canManageSettings: boolean;
    onRollback: () => void;
    onResetAll: () => void;
  } = $props();
</script>

<div class="space-y-6">
  <SectionCard
    icon="RotateCcw"
    title={m.clan_rollback_heading()}
    description={season > 1 ? m.clan_rollback_desc({ current: season, prev: season - 1 }) : m.clan_rollback_none()}
  >
    {#if canManageSettings && season > 1}
      <Button variant="danger" size="sm" icon="RotateCcw" onclick={onRollback}>{m.clan_rollback_btn({ prev: season - 1 })}</Button>
    {/if}
  </SectionCard>

  <SectionCard icon="AlertTriangle" title={m.clan_reset_all_heading()} description={m.clan_reset_all_desc()}>
    <div class="space-y-4">
      <p class="text-xs text-on-surface-variant">{m.clan_reset_all_warning({ tab: m.clan_tab_seasons() })}</p>
      {#if canManageSettings}
        <Button variant="danger" size="sm" icon="Trash" disabled={taskRunning} disabledReason={m.clan_task_running_hint()} onclick={onResetAll}>{m.clan_reset_all_btn()}</Button>
      {/if}
    </div>
  </SectionCard>
</div>
