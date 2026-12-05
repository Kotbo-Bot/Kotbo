<!-- La semaine en liste : un groupe par jour, on ajoute, répond, valide et déplace d'un jour à l'autre. -->
<script lang="ts">
  import { dateLocale, m } from '../../i18n';
  import { memberAvatarSrc } from '../../discordMedia';
  import { planningDrag } from '../../planning/drag.svelte';
  import type { PendingAbsence, PlanningBlock, PlanningPersonRow } from '../../planning/types';
  import { Button } from '../ui';
  import SlidingTabs from './SlidingTabs.svelte';

  type Filter = 'all' | 'meeting' | 'absence' | 'call' | 'task';
  type Answer = 'PRESENT' | 'ABSENT';

  const {
    days,
    blocks,
    pending,
    people,
    filter,
    onFilter,
    onAdd,
    onOpen,
    onMoveDay,
    onAnswer,
    answers,
    onApprove,
    onRefuse,
    onDropTodo,
    onRemove,
  }: {
    days: Date[];
    blocks: PlanningBlock[];
    pending: PendingAbsence[];
    people: PlanningPersonRow[];
    filter: Filter;
    onFilter: (value: Filter) => void;
    onAdd: (date: Date) => void;
    onOpen: (block: PlanningBlock, anchor: DOMRect) => void;
    onMoveDay: (key: string, date: Date) => void;
    onAnswer: (key: string, answer: Answer) => void;
    /** Seulement les réunions auxquelles je peux répondre. */
    answers: Record<string, Answer | null>;
    onApprove: (id: string) => void;
    onRefuse: (id: string) => void;
    /** Tâche du volet lâchée sur un jour. */
    onDropTodo?: (id: string, date: Date) => void;
    /** Bloc de la liste lâché sur la zone de retrait du volet. */
    onRemove?: (key: string) => void;
  } = $props();

  let root = $state<HTMLElement>();

  const options = $derived<{ value: Filter; label: string }[]>([
    { value: 'all', label: m.pln_c_filter_all() },
    { value: 'meeting', label: m.pl_tab_meetings() },
    { value: 'absence', label: m.pl_tab_absences() },
    { value: 'call', label: m.pl_tab_calls() },
    { value: 'task', label: m.pl_tab_tasks() },
  ]);

  const TYPE_LABELS: Record<string, () => string> = {
    meeting: m.planning_type_meeting,
    call: m.planning_type_call,
    absence: m.planning_type_absence,
    task: m.planning_type_task,
    reminder: m.planning_type_reminder,
    schedule: m.planning_type_schedule,
  };

  const clock = (date: Date) => date.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });

  function summary(block: PlanningBlock) {
    const time = block.allDay ? m.cal_all_day() : `${clock(block.start)} – ${clock(block.end)}`;
    return [TYPE_LABELS[block.type]?.(), time, block.mark].filter(Boolean).join(' · ');
  }

  const groups = $derived(
    days.map((date) => {
      const from = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
      const to = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
      const label = date.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'short' });
      return {
        date,
        label: label.charAt(0).toUpperCase() + label.slice(1),
        blocks: blocks
          .filter(
            (b) =>
              (filter === 'all' || b.type === filter) &&
              b.start.getTime() < to &&
              (b.end.getTime() > from || b.start.getTime() >= from),
          )
          .sort((a, b) => a.start.getTime() - b.start.getTime()),
        pending:
          filter === 'all' || filter === 'absence'
            ? pending.filter((p) => p.start.getTime() < to && (!p.end || p.end.getTime() >= from))
            : [],
      };
    }),
  );

  const owners = (block: PlanningBlock) => people.filter((p) => block.owners.includes(p.id));

  function dayAt(x: number, y: number) {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-list-day]');
    return element && root?.contains(element) ? Number(element.dataset.listDay) : -1;
  }

  const over = $derived(planningDrag.payload ? dayAt(planningDrag.x, planningDrag.y) : -1);

  $effect(() =>
    planningDrag.addTarget((payload, x, y) => {
      const date = days[dayAt(x, y)];
      if (!date) return false;
      if (payload.kind === 'block') onMoveDay(payload.key, date);
      else if (onDropTodo) onDropTodo(payload.id, date);
      else return false;
      return true;
    }),
  );

  function grab(event: PointerEvent, block: PlanningBlock) {
    if (!block.movable) return;
    const minutes = Math.round((block.end.getTime() - block.start.getTime()) / 60_000);
    planningDrag.start(
      { kind: 'block', key: block.key, title: block.title, color: block.color, minutes },
      event,
      { onRemove: () => onRemove?.(block.key) },
    );
  }
</script>

<section bind:this={root} class="flex flex-col gap-3 text-on-surface">
  <SlidingTabs {options} value={filter} onchange={onFilter} label={m.pln_c_list_filter()} stretch />

  {#each groups as group, index (group.date.getTime())}
    <div class="day bg-surface-container-lowest" class:day--over={over === index} data-list-day={index}>
      <div class="flex items-center gap-2.5 py-2">
        <h3 class="flex-1 text-sm font-bold">{group.label}</h3>
        {#if !group.blocks.length && !group.pending.length}
          <span class="text-xs text-on-surface-variant">{m.pln_c_day_empty()}</span>
        {/if}
        <Button size="sm" class="!rounded-full" icon="plus" aria-label={m.pln_c_day_add({ day: group.label })} onclick={() => onAdd(group.date)} />
      </div>

      {#each group.pending as request (request.id)}
        <div class="pending">
          <img src={memberAvatarSrc(request.avatarUrl, request.name, request.staffId)} alt="" class="h-7 w-7 shrink-0 rounded-full object-cover" />
          <span class="min-w-0 flex-1">
            <span class="block truncate text-body-sm font-bold">{m.pln_c_pending_name({ name: request.name })}</span>
            <span class="block truncate text-xs text-on-surface-variant">{m.pln_c_pending_when({ when: request.when })}</span>
          </span>
          <Button size="sm" class="!rounded-full" icon="x" aria-label={m.pln_c_refuse({ name: request.name })} onclick={() => onRefuse(request.id)} />
          <Button size="sm" variant="primary" class="!rounded-full" icon="check" aria-label={m.pln_c_approve({ name: request.name })} onclick={() => onApprove(request.id)} />
        </div>
      {/each}

      {#each group.blocks as block (block.key)}
        <div
          class="flex flex-wrap items-center gap-2.5 border-t border-outline-variant py-2"
          class:opacity-40={planningDrag.payload?.kind === 'block' && planningDrag.payload.key === block.key}
        >
          <button
            type="button"
            class="flex flex-[1_1_15rem] items-center gap-3 text-left select-none"
            class:cursor-grab={block.movable}
            onpointerdown={(event) => grab(event, block)}
            onclick={(event) => onOpen(block, event.currentTarget.getBoundingClientRect())}
          >
            <span class="h-2.5 w-2.5 shrink-0 rounded" style="background:{block.color}" aria-hidden="true"></span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-body-sm font-bold">{block.title}</span>
              <span class="block text-xs text-on-surface-variant">{summary(block)}</span>
            </span>
            <span class="flex pl-2">
              {#each owners(block) as person (person.id)}
                <img
                  src={memberAvatarSrc(person.avatarUrl, person.name, person.id)}
                  alt={person.name}
                  title={person.name}
                  draggable="false"
                  class="-ml-2 h-7 w-7 rounded-full border-2 border-surface-container-lowest object-cover"
                />
              {/each}
            </span>
          </button>
          {#if answers[block.key] !== undefined}
            <div class="flex gap-1.5">
              <Button
                size="sm"
                class="!rounded-full"
                variant={answers[block.key] === 'PRESENT' ? 'primary' : 'secondary'}
                aria-pressed={answers[block.key] === 'PRESENT'}
                onclick={() => onAnswer(block.key, 'PRESENT')}>{m.planning_rsvp_present()}</Button
              >
              <Button
                size="sm"
                class="!rounded-full"
                variant={answers[block.key] === 'ABSENT' ? 'danger' : 'secondary'}
                aria-pressed={answers[block.key] === 'ABSENT'}
                onclick={() => onAnswer(block.key, 'ABSENT')}>{m.planning_rsvp_absent()}</Button
              >
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/each}
</section>

<style>
  .day {
    padding: 0.125rem 0.875rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1.125rem;
    transition: border-color 0.15s;
  }

  .day--over {
    border-color: var(--primary-color);
    box-shadow: 0 0 0 1px var(--primary-color);
  }

  .pending {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    margin-bottom: 0.5rem;
    padding: 0.5rem 0.625rem;
    border: 2px dashed var(--warning-color);
    border-radius: 0.875rem;
    background: color-mix(in srgb, var(--warning-color) 8%, transparent);
  }

  @media (prefers-reduced-motion: reduce) {
    .day {
      transition: none;
    }
  }
</style>
