<script lang="ts">
  import AiAssist from '../AiAssist.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import { EmptyState, SectionCard } from '../ui';
  import { m } from '../../i18n';

  type StaffRow = {
    userId: string;
    username: string;
    displayName?: string | null;
    avatarUrl?: string | null;
    reportRate: number;
    sanctionsCount?: number;
    reportsCount?: number;
    warns?: number;
    bans?: number;
  };

  const { data = [], onOpenMember } = $props<{
    data?: StaffRow[];
    onOpenMember?: (id: string, name: string) => void;
  }>();

  const metrics: Array<{ key: 'sanctionsCount' | 'reportsCount' | 'warns' | 'bans'; readonly label: string }> = [
    { key: 'sanctionsCount', get label() { return m.sp_metric_sanctions(); } },
    { key: 'reportsCount', get label() { return m.sp_metric_reports(); } },
    { key: 'warns', get label() { return m.sp_metric_warns(); } },
    { key: 'bans', get label() { return m.sp_metric_bans(); } },
  ];
</script>

<SectionCard title={m.sp_title()} description={m.sp_subtitle()} flush>
  {#if data.length === 0}
    <EmptyState icon="UserFocus" title={m.sp_empty()} reason="accumulating" />
  {:else}
    <div class="overflow-x-auto">
      <table aria-label={m.sp_title()} class="data-table text-sm">
        <thead>
          <tr>
            <th scope="col">{m.sp_col_staff_member()}</th>
            {#each metrics as metric (metric.key)}
              <th scope="col" class="!text-right">{metric.label}</th>
            {/each}
            <th scope="col" class="!text-right">{m.sp_accuracy_label()}</th>
          </tr>
        </thead>
        <tbody>
          {#each data as staff (staff.userId)}
            <tr>
              <th scope="row">
                <button type="button" disabled={!onOpenMember} onclick={() => onOpenMember?.(staff.userId, staff.displayName || staff.username)} class="text-left">
                  <UserDisplay userId={staff.userId} name={staff.displayName || staff.username} username={staff.username} avatarUrl={staff.avatarUrl} size="sm" handle />
                </button>
              </th>
              {#each metrics as metric (metric.key)}
                <td class="text-right tabular-nums">{staff[metric.key] || 0}</td>
              {/each}
              <td>
                <div class="flex items-center justify-end gap-2">
                  <span class="h-1.5 w-16 overflow-hidden rounded-full bg-surface-container-high" aria-hidden="true">
                    <span class="block h-full rounded-full bg-primary" style="width: {staff.reportRate}%"></span>
                  </span>
                  <span class="w-10 text-right font-semibold tabular-nums">{staff.reportRate}%</span>
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <AiAssist
      task="staff_review"
      class="p-3"
      names={data.flatMap((s: StaffRow) => [s.displayName ?? '', s.username])}
      context={() => data.map((s: StaffRow) => `${s.displayName || s.username} : ${metrics.map((metric) => `${metric.label} ${s[metric.key] || 0}`).join(', ')}, ${m.sp_accuracy_label()} ${s.reportRate} %`).join('\n')}
    />
  {/if}
</SectionCard>
