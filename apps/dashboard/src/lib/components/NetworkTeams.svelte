<script lang="ts">
  /**
   * Équipes du réseau : les serveurs qui ont leurs propres grades, gérés depuis le
   * principal. Les appels visent le serveur concerné, qui vérifie lui-même les droits.
   */
  import { onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { dashboardFetch } from '../api/client';
  import { toast } from '../stores/toast.svelte';
  import { m } from '../i18n';

  let { servers }: { servers: Array<{ guildId: string; name: string }> } = $props();

  type Member = { userId: string; displayName: string | null; username: string | null; grade: string };
  type Team = { guildId: string; name: string; members: Member[]; grades: string[]; error: string };
  let teams = $state<Team[]>([]);

  async function read(guildId: string, path: string) {
    const res = await dashboardFetch(path, { guildId });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || m.network_load_failed());
    return data;
  }

  async function loadTeam(server: { guildId: string; name: string }): Promise<Team> {
    try {
      const [{ members }, { roles }] = await Promise.all([
        read(server.guildId, '/staff/members'),
        read(server.guildId, '/staff/roles'),
      ]);
      return { ...server, members, grades: [...new Set<string>(roles.map((r: { name: string }) => r.name))], error: '' };
    } catch (err) {
      return { ...server, members: [], grades: [], error: errorMessage(err) || m.network_load_failed() };
    }
  }

  async function changeGrade(team: Team, member: Member, select: HTMLSelectElement) {
    try {
      const res = await dashboardFetch(`/staff/members/${member.userId}`, {
        guildId: team.guildId,
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grade: select.value }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || m.network_grade_failed());
      member.grade = select.value;
      toast.success(m.network_grade_saved());
    } catch (err) {
      select.value = member.grade;
      toast.error(errorMessage(err) || m.network_grade_failed());
    }
  }

  onMount(async () => {
    teams = await Promise.all(servers.map(loadTeam));
  });
</script>

{#each teams as team (team.guildId)}
  <section class="rounded-xl border border-outline-variant/40 bg-surface-container-low p-5 space-y-3 max-w-2xl mx-auto w-full">
    <h2 class="text-sm font-semibold text-on-surface">{team.name}</h2>
    {#if team.error}
      <p class="text-sm text-error">{team.error}</p>
    {:else if team.members.length === 0}
      <p class="text-body-sm text-on-surface-variant">{m.network_team_empty()}</p>
    {:else}
      <div class="divide-y divide-outline-variant">
        {#each team.members as member (member.userId)}
          {@const name = member.displayName || member.username || member.userId}
          <div class="flex items-center justify-between gap-3 py-2 text-sm">
            <span class="truncate text-on-surface">{name}</span>
            <select class="input text-sm" aria-label={m.network_grade_of({ name })} value={member.grade} onchange={(e) => void changeGrade(team, member, e.currentTarget)}>
              {#if !team.grades.includes(member.grade)}<option value={member.grade}>{member.grade}</option>{/if}
              {#each team.grades as grade (grade)}<option value={grade}>{grade}</option>{/each}
            </select>
          </div>
        {/each}
      </div>
    {/if}
  </section>
{/each}
