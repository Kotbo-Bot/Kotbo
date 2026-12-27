<script lang="ts">
  import { onMount } from 'svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import { m, dateLocale } from '../../i18n';
  import { planningDrag, trackPointer } from '../../planning/drag.svelte';
  import {
    GHOST_KEY,
    SNAP,
    clashes,
    coversDay,
    daySpan,
    isBanner,
    lanes,
    minutesAt,
    placeStart,
    sameDay,
    selectionRange,
    slotAt,
    slotDate,
    visibleRange,
    type Span,
  } from '../../planning/grid';
  import type { DragPayload, PendingAbsence, PlanningBlock, PlanningPersonRow } from '../../planning/types';

  let {
    day,
    people,
    blocks,
    pending,
    highlight = null,
    selectedKey = null,
    onSelect,
    onOpen,
    onMove,
    onDropTodo,
    onRemove,
    onPending,
  }: {
    day: Date;
    people: PlanningPersonRow[];
    blocks: PlanningBlock[];
    pending: PendingAbsence[];
    highlight?: string | null;
    selectedKey?: string | null;
    onSelect: (personId: string, start: Date, end: Date, anchor: DOMRect) => void;
    onOpen: (block: PlanningBlock, anchor: DOMRect) => void;
    onMove: (key: string, start: Date, end: Date, fromPersonId: string, toPersonId: string) => void;
    onDropTodo: (id: string, start: Date, end: Date, personId: string) => void;
    onRemove: (key: string) => void;
    onPending: (id: string) => void;
  } = $props();

  /** Hauteur utile d'une ligne, partagée entre les voies. */
  const LANES_HEIGHT = 40;

  let root = $state<HTMLElement>();
  let now = $state(new Date());
  let selection = $state<{ person: string; a: number; b: number } | null>(null);

  const view = $derived(
    visibleRange(blocks.flatMap((b) => (isBanner(b) ? [] : (daySpan(b, day) ?? [])))),
  );
  const hours = $derived(Array.from({ length: (view.end - view.start) / 60 }, (_, i) => view.start / 60 + i));

  const left = (minutes: number) => ((minutes - view.start) / (view.end - view.start)) * 100;
  const across = (s: Span) => {
    const from = Math.max(view.start, s.start);
    return `left: calc(${left(from)}% + 1px); width: calc(${left(Math.min(view.end, s.end)) - left(from)}% - 2px)`;
  };
  const down = (place: { col: number; cols: number }) =>
    `top: ${6 + (place.col * LANES_HEIGHT) / place.cols}px; height: ${LANES_HEIGHT / place.cols - 2}px`;

  const rows = $derived(
    people.map((person) => ({
      person,
      items: blocks.flatMap((block) => {
        const span = block.owners.includes(person.id) ? daySpan(block, day) : null;
        return span ? [{ ...(isBanner(block) ? view : span), key: block.key, title: block.title, block }] : [];
      }),
      pending: pending.filter((p) => p.staffId === person.id && coversDay(p, day)),
    })),
  );

  const time = (d: Date) => d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });

  function when(block: PlanningBlock) {
    if (block.allDay) return m.cal_all_day();
    if (!isBanner(block)) return `${time(block.start)} – ${time(block.end)}`;
    const full = (d: Date) => d.toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    return `${full(block.start)} – ${full(block.end)}`;
  }

  function trackAt(x: number, y: number) {
    const track = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-person]');
    if (!track || !root?.contains(track)) return null;
    const rect = track.getBoundingClientRect();
    return { person: track.dataset.person!, minutes: minutesAt(x, rect.left, rect.width, view.start, view.end) };
  }

  function locate(payload: DragPayload, x: number, y: number) {
    const hit = trackAt(x, y);
    if (!hit) return null;
    const original = payload.kind === 'block' ? blocks.find((b) => b.key === payload.key) : undefined;
    const phase = original ? original.start.getMinutes() % SNAP : 0;
    const start = placeStart(hit.minutes - planningDrag.grab, payload.minutes, phase, view.start, view.end);
    return { person: hit.person, start, end: start + payload.minutes };
  }

  const ghost = $derived.by(() => {
    const payload = planningDrag.payload;
    const at = payload && locate(payload, planningDrag.x, planningDrag.y);
    if (!payload || !at) return null;
    return { ...at, title: payload.title, color: payload.color, key: payload.kind === 'block' ? payload.key : null };
  });

  $effect(() =>
    planningDrag.addTarget((payload, x, y) => {
      const at = locate(payload, x, y);
      if (!at) return false;
      const start = slotDate(day, at.start);
      const end = new Date(start.getTime() + payload.minutes * 60000);
      if (payload.kind === 'todo') onDropTodo(payload.id, start, end, at.person);
      else {
        const from = payload.fromOwner ?? at.person;
        const same = from === at.person && blocks.find((b) => b.key === payload.key)?.start.getTime() === start.getTime();
        if (!same) onMove(payload.key, start, end, from, at.person);
      }
      return true;
    }),
  );

  function startMove(block: PlanningBlock, personId: string, event: PointerEvent) {
    // Une barre pleine largeur n'a pas d'horaire à faire glisser.
    if (!block.movable || isBanner(block)) return;
    const hit = trackAt(event.clientX, event.clientY);
    if (!hit) return;
    const grab = (slotDate(day, hit.minutes).getTime() - block.start.getTime()) / 60000;
    planningDrag.start(
      {
        kind: 'block',
        key: block.key,
        title: block.title,
        color: block.color,
        minutes: (block.end.getTime() - block.start.getTime()) / 60000,
        fromOwner: personId,
      },
      event,
      { grab, onRemove: () => onRemove(block.key) },
    );
  }

  function startSelection(person: string, event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    const track = event.currentTarget as HTMLElement;
    const { start: from, end: to } = view;
    const slot = (x: number) => {
      const rect = track.getBoundingClientRect();
      return slotAt(minutesAt(x, rect.left, rect.width, from, to), from, to);
    };
    const first = slot(event.clientX);
    const mouse = event.pointerType === 'mouse';
    if (mouse) {
      event.preventDefault();
      selection = { person, a: first, b: first };
    }
    trackPointer(
      event,
      {
        move: (e) => {
          if (mouse) selection = { person, a: first, b: slot(e.clientX) };
        },
        // Au doigt, seul un appui sans mouvement sélectionne.
        end: (e, moved) => {
          const picked = selection ? selectionRange(selection.a, selection.b) : selectionRange(first, first);
          selection = null;
          if (!e || (!mouse && moved)) return;
          const rect = track.getBoundingClientRect();
          const anchor = new DOMRect(
            rect.left + (left(picked.start) / 100) * rect.width,
            rect.top,
            ((left(picked.end) - left(picked.start)) / 100) * rect.width,
            rect.height,
          );
          onSelect(person, slotDate(day, picked.start), slotDate(day, picked.end), anchor);
        },
      },
      mouse ? 4 : 10,
    );
  }

  function selectMorning(person: string, target: HTMLElement) {
    onSelect(person, slotDate(day, 9 * 60), slotDate(day, 10 * 60), target.getBoundingClientRect());
  }

  onMount(() => {
    const clock = setInterval(() => (now = new Date()), 60000);
    return () => clearInterval(clock);
  });
</script>

<div class="tm" bind:this={root}>
  <div class="tm-inner">
    <div class="tm-row tm-row--head" aria-hidden="true">
      <span></span>
      <div class="tm-hours">
        {#each hours as hour (hour)}
          <span>{String(hour).padStart(2, '0')}:00</span>
        {/each}
      </div>
    </div>

    {#each rows as row (row.person.id)}
      {@const spot = ghost && ghost.person === row.person.id ? ghost : null}
      {@const moving = planningDrag.payload?.kind === 'block' && planningDrag.payload.fromOwner === row.person.id ? planningDrag.payload.key : null}
      {@const others = spot ? row.items.filter((e) => e.key !== spot.key) : row.items}
      {@const layout = lanes(others, spot)}
      <div class="tm-row">
        <div class="tm-person">
          <UserDisplay
            name={row.person.name}
            avatarUrl={row.person.avatarUrl}
            subtitle={row.person.grade}
            size="sm"
            resolve={false}
            tag={false}
            boost={false}
          />
        </div>
        <div
          class="tm-track"
          style="--hours: {hours.length}"
          data-person={row.person.id}
          role="group"
          aria-label={row.person.name}
          onpointerdown={(e) => startSelection(row.person.id, e)}
        >
          <button
            type="button"
            class="tm-add"
            aria-label={m.pln_b_add_for({ name: row.person.name })}
            onclick={(e) => selectMorning(row.person.id, e.currentTarget)}
          ></button>
          {#if selection && selection.person === row.person.id}
            <div class="tm-selection" style={across(selectionRange(selection.a, selection.b))}></div>
          {/if}

          {#each row.pending as absence (absence.id)}
            <div
              class="tm-pending"
              class:tm-pending--lit={highlight === absence.id}
              class:tm-pending--faded={highlight !== null && highlight !== absence.id}
            >
              <button type="button" class="tm-ask" title={absence.when} onclick={() => onPending(absence.id)}>
                {m.pln_b_absence_pending()}
              </button>
            </div>
          {/each}

          {#each row.items as item (item.key)}
            <button
              type="button"
              class="tm-block"
              class:tm-block--movable={item.block.movable && !isBanner(item.block)}
              class:tm-block--selected={selectedKey === item.key}
              class:tm-block--moving={moving === item.key}
              class:tm-block--past={item.block.end < now}
              style="--evt: {item.block.color}; {across(item)}; {down(layout.get(item.key) ?? { col: 0, cols: 1 })}"
              title="{item.title} · {when(item.block)}"
              onpointerdown={(e) => startMove(item.block, row.person.id, e)}
              onclick={(e) => onOpen(item.block, e.currentTarget.getBoundingClientRect())}
            >
              <strong>{item.title}</strong>
              {#if item.block.mark}<span>{item.block.mark}</span>{/if}
            </button>
          {/each}

          {#if spot}
            {@const hits = clashes(others, spot)}
            <div
              class="tm-ghost"
              class:tm-ghost--clash={hits.length > 0}
              style="--evt: {spot.color}; {across(spot)}; {down(layout.get(GHOST_KEY) ?? { col: 0, cols: 1 })}"
              aria-hidden="true"
            >
              <strong>{spot.title}</strong>
              <span>{time(slotDate(day, spot.start))} – {time(slotDate(day, spot.end))}</span>
              {#if hits.length}<strong>{m.pln_b_clash({ titles: hits.join(', ') })}</strong>{/if}
            </div>
          {/if}

          {#if sameDay(day, now)}
            {@const minutes = now.getHours() * 60 + now.getMinutes()}
            {#if minutes >= view.start && minutes <= view.end}
              <div class="tm-now" style="left: {left(minutes)}%" aria-hidden="true"></div>
            {/if}
          {/if}
        </div>
      </div>
    {:else}
      <p class="tm-empty">{m.pln_b_nobody()}</p>
    {/each}
  </div>
</div>

<style>
  .tm {
    overflow-x: auto;
    padding: 0.75rem 1rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1.375rem;
    background: var(--surface-container-lowest);
    color: var(--on-surface);
    user-select: none;
  }

  .tm-inner {
    min-width: 44rem;
  }

  .tm-row {
    display: grid;
    grid-template-columns: 9rem minmax(0, 1fr);
    align-items: center;
    height: 52px;
    border-top: 1px solid var(--outline-variant);
  }

  .tm-row--head {
    height: auto;
    padding-bottom: 0.375rem;
    border-top: 0;
    font-size: 0.6875rem;
    color: var(--on-surface-variant);
  }

  .tm-hours {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: minmax(0, 1fr);
    overflow: hidden;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .tm-person {
    min-width: 0;
    padding-right: 0.5rem;
  }

  .tm-track {
    position: relative;
    height: 100%;
    background: repeating-linear-gradient(
      to right,
      var(--outline-variant) 0 1px,
      transparent 1px calc(100% / var(--hours))
    );
    background-size: 100% 100%;
    cursor: cell;
    touch-action: pan-x pan-y;
  }

  .tm-selection {
    position: absolute;
    top: 4px;
    bottom: 4px;
    z-index: 4;
    border: 1.5px solid var(--primary-color);
    border-radius: 0.625rem;
    background: color-mix(in srgb, var(--primary-color) 16%, transparent);
    pointer-events: none;
  }

  .tm-block,
  .tm-ghost {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    overflow: hidden;
    padding: 0 0.5rem 0 0.8125rem;
    border-radius: 0.625rem;
    font-size: 0.6875rem;
    line-height: 1;
    text-align: left;
    white-space: nowrap;
    color: var(--on-surface);
    transition: top 0.15s;
  }

  /* Acces clavier a la ligne ; la souris vise la ligne elle-meme. */
  .tm-add {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .tm-block {
    z-index: 2;
    border: 1px solid color-mix(in srgb, var(--evt) 32%, transparent);
    background:
      linear-gradient(color-mix(in srgb, var(--evt) 15%, transparent), color-mix(in srgb, var(--evt) 15%, transparent)),
      var(--surface-container-lowest);
    cursor: pointer;
  }

  .tm-block::before {
    content: '';
    position: absolute;
    left: 4px;
    top: 2px;
    bottom: 2px;
    width: 3px;
    border-radius: 3px;
    background: var(--evt);
  }

  .tm-block--movable {
    cursor: grab;
  }

  .tm-block--selected {
    box-shadow: 0 0 0 2px var(--evt);
  }

  .tm-block--past {
    opacity: 0.6;
  }

  .tm-block--moving {
    opacity: 0.35;
  }

  .tm-ghost {
    z-index: 5;
    border: 2px dashed var(--evt);
    background: color-mix(in srgb, var(--evt) 16%, var(--surface-container-lowest));
    pointer-events: none;
  }

  .tm-ghost--clash {
    border-color: var(--warning-color);
  }

  .tm-pending {
    position: absolute;
    inset: 5px 0;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    border: 2px dashed var(--warning-color);
    border-radius: 0.625rem;
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--warning-color) 16%, transparent) 0 8px,
      color-mix(in srgb, var(--warning-color) 6%, transparent) 8px 16px
    );
    opacity: 0.6;
    pointer-events: none;
    transition: opacity 0.2s;
  }

  .tm-pending--lit {
    z-index: 3;
    opacity: 1;
  }

  .tm-pending--faded {
    opacity: 0.2;
  }

  .tm-ask {
    padding: 0.125rem 0.625rem;
    border: 1px solid var(--warning-color);
    border-radius: 999px;
    background: var(--surface-container-lowest);
    font-size: 0.6875rem;
    font-weight: 700;
    color: var(--on-surface);
    pointer-events: auto;
  }

  .tm-now {
    position: absolute;
    top: 0;
    bottom: 0;
    z-index: 6;
    width: 2px;
    background: var(--error-color);
    pointer-events: none;
  }

  .tm-empty {
    margin: 0;
    padding: 1.5rem;
    text-align: center;
    font-size: 0.8125rem;
    color: var(--on-surface-variant);
  }

  @media (prefers-reduced-motion: reduce) {
    .tm-block,
    .tm-ghost,
    .tm-pending {
      transition: none;
    }
  }
</style>
