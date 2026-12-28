<script lang="ts">
  import UserDisplay from '../UserDisplay.svelte';
  import MetricTabs, { type MetricTab } from './MetricTabs.svelte';
  import { Button, EmptyState, SectionCard } from '../ui';
  import DetailedAnalyticsModal from './DetailedAnalyticsModal.svelte';
  import { m } from '../../i18n';

  /** Part « staff » de la réponse /analytics. */
  type StaffLeader = {
    userId: string;
    name: string;
    grade: string | null;
    avatarUrl: string | null;
    messages: number;
    voiceMinutes: number;
    score: number;
  };
  type StaffAnalytics = {
    staff: {
      leaderboard: StaffLeader[];
      activeAbsences: number;
      totalStaff: number;
      meetings: number;
      avgMeetingAttendance: number;
    };
  };

  const { data, onOpenMember, fmt, fmtH } = $props<{ 
    data: StaffAnalytics; 
    onOpenMember?: (id: string, name: string) => void;
    fmt: (n: number) => string;
    fmtH: (mins: number) => string;
  }>();

  let showStaffModal = $state(false);
  const staffList = $derived(data?.staff?.leaderboard ?? []);
  const tiles: MetricTab[] = $derived([
    { id: 'headcount', label: m.d1_sa_headcount(), value: fmt(data.staff?.totalStaff) },
    { id: 'absences', label: m.d1_sa_absences(), value: fmt(data.staff?.activeAbsences) },
    { id: 'meetings', label: m.d1_sa_meetings(), value: fmt(data.staff?.meetings) },
    { id: 'attendance', label: m.d1_sa_avg_attendance(), value: `${data.staff?.avgMeetingAttendance ?? 0}%` },
  ]);
  // Un repli sur l'avatar Discord generique donnerait la meme vignette a tous
  // les membres sans photo : on passe le nom et l'id pour obtenir une
  // initiale coloree distincte (issue #211).
</script>

<div class="flex flex-col gap-4">
  <MetricTabs metrics={tiles} active="" onchange={() => {}} label={m.d1_sa_team_activity()} interactive={false} />

  <SectionCard title={m.d1_sa_leaderboard()} description={m.d1_sa_team_activity()} flush>
    {#snippet actions()}<Button size="sm" variant="secondary" onclick={() => (showStaffModal = true)}>{m.d1_sa_see_more()}</Button>{/snippet}
    {#if staffList.length === 0}
      <EmptyState icon="Users" title={m.d1_sa_no_activity()} reason="accumulating" />
    {:else}
      <div class="overflow-x-auto">
        <table aria-label={m.d1_sa_leaderboard()} class="data-table text-sm">
          <thead>
            <tr>
              <th scope="col" class="w-10">#</th>
              <th scope="col">{m.d1_sa_staff()}</th>
              <th scope="col" class="!text-right max-sm:hidden">{m.d1_sa_messages()}</th>
              <th scope="col" class="!text-right max-sm:hidden">{m.d1_sa_voice()}</th>
              <th scope="col" class="!text-right">{m.d1_sa_score()}</th>
            </tr>
          </thead>
          <tbody>
            {#each staffList.slice(0, 5) as s, i (s.userId)}
              <tr>
                <td class="tabular-nums text-on-surface-variant">{i + 1}</td>
                <th scope="row">
                  <button type="button" disabled={!onOpenMember} onclick={() => onOpenMember?.(s.userId, s.name)} class="text-left">
                    <UserDisplay userId={s.userId} name={s.name} avatarUrl={s.avatarUrl} subtitle={s.grade || m.d1_sa_staff()} size="sm" />
                  </button>
                </th>
                <td class="text-right tabular-nums max-sm:hidden">{fmt(s.messages)}</td>
                <td class="text-right tabular-nums max-sm:hidden">{fmtH(s.voiceMinutes)}</td>
                <td class="text-right font-semibold tabular-nums">{fmt(s.score)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </SectionCard>
</div>

<DetailedAnalyticsModal
  open={showStaffModal}
  onClose={() => showStaffModal = false}
  title={m.d1_sa_leaderboard()}
  subtitle={m.d1_sa_detailed_ranking()}
  icon="Crown"
  iconBgClass="bg-primary/10"
  iconColorClass="text-primary"
  type="staff"
  data={staffList}
  {onOpenMember}
  {fmt}
  {fmtH}
/>
