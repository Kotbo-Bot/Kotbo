<script lang="ts">
  /** Une slide du Wrapped staff : bilan d'équipe puis la fiche de la personne. */
  import type { WrappedStaffSheet, WrappedStaffTeamSlides } from '@kotbo/contracts';
  import type { StoryItem } from '../../../wrapped/stories';
  import { dayMonth, initials, maxOf, minutesLabel } from '../../../wrapped/format';
  import { m } from '../../../i18n';
  import { Button } from '../../ui';
  import Hero from '../Hero.svelte';
  import Lead from '../Lead.svelte';
  import Foot from '../Foot.svelte';
  import Rank from '../Rank.svelte';
  import Ring from '../Ring.svelte';
  import type { SlideEnv } from './types';

  const { item, env }: { item: StoryItem; env: SlideEnv } = $props();
  const as = <K extends keyof WrappedStaffTeamSlides>(_id: K) => item.data as WrappedStaffTeamSlides[K];
  const sheet = $derived(item.data as WrappedStaffSheet);
</script>

{#if item.id === 'teamReport'}
  {@const d = as('teamReport')}
  <p class="kick r">{m.wr_t_kick()}</p>
  <Lead d={1}>{m.wr_t_team_lead()}</Lead>
  <Hero value={d.ticketsResolved} d={2} />
  <Lead d={3}>{m.wr_t_team_after()}</Lead>
  <Foot d={4} items={[[d.sanctions, m.wr_t_team_sanctions()], [d.staffCount, m.wr_t_team_staff()], [d.poles, m.wr_t_team_poles()]]} />
{:else if item.id === 'firstResponse'}
  {@const d = as('firstResponse')}
  {@const months = d.months.map((v) => v ?? 0)}
  {@const top = maxOf(months) || 1}
  <Lead>{m.wr_t_fr_lead()}</Lead>
  <Hero value={Math.round(d.medianMinutes)} unit={m.wr_t_fr_unit()} d={1} />
  {#if d.previousYearMedianMinutes !== null && d.previousYearMedianMinutes > d.medianMinutes}
    <Lead d={2}>{m.wr_t_fr_better({ n: Math.round(d.previousYearMedianMinutes - d.medianMinutes) })}</Lead>
  {/if}
  <div class="r" style="--d:3">
    <div class="well">
      <div class="hist" style="height:calc(22 * var(--u))" role="img" aria-label={m.wr_t_fr_lead()}>{#each months as v, i (i)}<i style="height:{(v / top) * 100}%;--k:{i}" class={i === months.length - 1 ? 'm' : ''}></i>{/each}</div>
      <div class="hax"><span>{m.wr_t_fr_axis_start()}</span><span>{m.wr_t_fr_axis_end()}</span></div>
    </div>
  </div>
{:else if item.id === 'promotions'}
  {@const d = as('promotions')}
  <Lead>{m.wr_t_pro_lead({ n: d.items.length })}</Lead>
  <Rank d={1} rows={d.items.slice(0, 5).map((p) => ({ name: p.displayName, avatarUrl: p.avatarUrl, sub: p.grade, value: dayMonth(p.date, env.locale) }))} />
{:else if item.id === 'absences'}
  {@const d = as('absences')}
  <Lead>{m.wr_t_abs_lead()}</Lead>
  <Hero value={d.count} d={1} />
  <Lead d={2}>{m.wr_t_abs_after({ pct: Math.round(d.plannedPercent) })}</Lead>
  <Foot d={3} items={[[d.days, m.wr_t_abs_days()]]} />
{:else if item.id === 'arrivals'}
  {@const d = as('arrivals')}
  <Lead>{m.wr_t_arr_lead()} {d.people.map((p) => p.displayName).filter(Boolean).join(', ')}</Lead>
  <Hero value={d.people.length} unit={m.wr_t_arr_unit()} d={1} />
  <div class="coll r" style="--d:2">
    {#each d.people.slice(0, 6) as p, i (p.userId)}<span style="--rot:{[-8, 6, -4, 9][i % 4]}deg">{#if p.avatarUrl}<img src={p.avatarUrl} alt="" />{:else}<span class="av">{initials(p.displayName)}</span>{/if}<b>{p.displayName ?? '—'}</b></span>{/each}
  </div>
  <Foot d={3} items={[[d.tutoringsDone, m.wr_t_arr_tutorings()], [d.missionsDone, m.wr_t_arr_missions()]]} />
{:else if item.id === 'meetingsTasks'}
  {@const d = as('meetingsTasks')}
  <Lead>{m.wr_t_mt_lead()}</Lead>
  <Hero value={d.tasksDone} d={1} />
  <div class="r" style="--d:2">
    <div class="duo">
      {#if d.attendancePercent !== null}<Ring p={d.attendancePercent / 100} value="{Math.round(d.attendancePercent)} %" label={m.wr_t_mt_attendance()} />{/if}
      <div class="foot bare" style="display:grid"><span><b>{d.meetings}</b>{d.meetings === 1 ? m.wr_t_mt_meetings_one() : m.wr_t_mt_meetings()}</span><span><b>{d.tasksOpen}</b>{d.tasksOpen === 1 ? m.wr_t_mt_open_one() : m.wr_t_mt_open()}</span></div>
    </div>
  </div>
{:else if item.id === 'mvp'}
  {@const d = as('mvp')}
  {#if d.person.avatarUrl}<div class="r tw" style="--d:0;--w:50%"><img class="tilt round" style="--rot:-6deg" src={d.person.avatarUrl} alt="" /></div>{/if}
  <Lead d={1}>{m.wr_t_mvp_lead()}</Lead>
  <Hero value={d.person.displayName ?? '—'} d={2} mode="w" />
  <Foot d={3} items={[[d.tickets, m.wr_t_mvp_tickets()], ...(d.firstResponseMedianMinutes !== null ? [[`${Math.round(d.firstResponseMedianMinutes)} min`, m.wr_t_mvp_response()] as const] : [])]} />
{:else if item.id === 'sheet'}
  <p class="kick r">{m.wr_t_sheet_kick()}</p>
  <Lead d={1}>{m.wr_t_sheet_lead({ name: sheet.person.displayName ?? '' })}</Lead>
  <div class="r" style="--d:2">
    <div class="section-card list-rows">
      <div class="list-row"><span class="list-row__label">{m.wr_t_sheet_tickets()}</span><span class="list-row__control">{sheet.ticketsHandled}</span></div>
      <div class="list-row"><span class="list-row__label">{m.wr_t_sheet_response()}</span><span class="list-row__control">{sheet.firstResponseMedianMinutes !== null ? minutesLabel(sheet.firstResponseMedianMinutes) : '—'}</span></div>
      <div class="list-row"><span class="list-row__label">{m.wr_t_sheet_sanctions()}</span><span class="list-row__control">{sheet.sanctions}</span></div>
      <div class="list-row"><span><span class="list-row__label">{m.wr_t_sheet_promotion()}</span>{#if sheet.promotion}<span class="list-row__desc">{sheet.promotion.toGrade}</span>{/if}</span><span class="list-row__control">{sheet.promotion ? dayMonth(sheet.promotion.date, env.locale) : m.wr_t_sheet_none()}</span></div>
      <div class="list-row"><span><span class="list-row__label">{m.wr_t_sheet_absences()}</span><span class="list-row__desc">{m.wr_t_sheet_days({ n: sheet.absences.days })}</span></span><span class="list-row__control">{sheet.absences.count}</span></div>
    </div>
  </div>
  <div class="r" style="--d:3"><Button variant="primary" onclick={() => env.act('recap')}>{m.wr_recap_view()}</Button></div>
{/if}
