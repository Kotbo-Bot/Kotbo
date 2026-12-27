<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { m, dateLocale } from '../../i18n';
  import { planningDrag, trackPointer } from '../../planning/drag.svelte';
  import {
    DAY,
    GHOST_KEY,
    SNAP,
    clamp,
    clashes,
    coversDay,
    daySpan,
    isBanner,
    lanes,
    lastDay,
    minutesAt,
    packBars,
    placeStart,
    sameDay,
    selectionRange,
    slotAt,
    slotDate,
    snap,
    type Span,
  } from '../../planning/grid';
  import type { DragPayload, PendingAbsence, PlanningBlock } from '../../planning/types';

  let {
    days,
    blocks,
    pending,
    highlight = null,
    selectedKey = null,
    draft = null,
    showWeekend = 'auto',
    onSelect,
    onOpen,
    onMove,
    onDropTodo,
    onRemove,
    onOpenDay,
    onPending,
  }: {
    days: Date[];
    blocks: PlanningBlock[];
    pending: PendingAbsence[];
    highlight?: string | null;
    selectedKey?: string | null;
    draft?: { start: Date; end: Date; title: string } | null;
    showWeekend?: 'auto' | 'always';
    onSelect: (start: Date, end: Date, anchor: DOMRect) => void;
    onOpen: (block: PlanningBlock, anchor: DOMRect) => void;
    onMove: (key: string, start: Date, end: Date) => void;
    onDropTodo: (id: string, start: Date, end: Date) => void;
    onRemove: (key: string) => void;
    onOpenDay: (date: Date) => void;
    onPending: (id: string) => void;
  } = $props();

  // La zone visible montre la soirée du staff d'un coup : 9 h à 23 h.
  const FIRST_HOUR = 9;
  const VISIBLE_HOURS = 14;
  const LANE_ROWS = 2;
  const hours = Array.from({ length: 24 }, (_, i) => i);

  let root = $state<HTMLElement>();
  let scroller = $state<HTMLElement>();
  let viewport = $state(0);
  const HOUR = $derived(Math.max(40, viewport / VISIBLE_HOURS));
  let now = $state(new Date());
  let expanded = $state(false);
  let selection = $state<{ day: number; a: number; b: number } | null>(null);
  let resizing = $state<(Span & { day: number; block: PlanningBlock }) | null>(null);

  const isWeekend = (d: Date) => d.getDay() === 0 || d.getDay() === 6;

  // Seule une vue semaine masque un week-end vide.
  const shown = $derived(
    showWeekend === 'auto' && days.length > 2
      ? days.filter(
          (d) =>
            !isWeekend(d) ||
            blocks.some((b) => daySpan(b, d)) ||
            pending.some((p) => coversDay(p, d)) ||
            (draft && daySpan(draft, d)),
        )
      : days,
  );

  const columns = $derived(
    shown.map((day) => ({
      day,
      timed: blocks.flatMap((block) => {
        const span = isBanner(block) ? null : daySpan(block, day);
        return span ? [{ ...span, key: block.key, title: block.title, block }] : [];
      }),
      pending: pending.filter((p) => coversDay(p, day)),
    })),
  );

  const bars = $derived(packBars(blocks.filter(isBanner), shown));
  const rowCount = $derived(bars.reduce((n, b) => Math.max(n, b.row + 1), 0));
  const laneRows = $derived(expanded ? rowCount : Math.min(rowCount, LANE_ROWS));
  const hidden = $derived(shown.map((_, i) => bars.filter((b) => b.row >= laneRows && b.from <= i && i <= b.to).length));

  const px = (minutes: number) => (minutes / 60) * HOUR;
  const time = (d: Date) => d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
  const range = (day: Date, s: Span) => `${time(slotDate(day, s.start))} – ${time(slotDate(day, s.end))}`;
  const longDay = (d: Date) => d.toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });

  function columnAt(x: number, y: number) {
    const column = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-day-index]');
    if (!column || !root?.contains(column)) return null;
    const rect = column.getBoundingClientRect();
    return { day: Number(column.dataset.dayIndex), minutes: minutesAt(y, rect.top, rect.height) };
  }

  function locate(payload: DragPayload, x: number, y: number) {
    const hit = columnAt(x, y);
    if (!hit) return null;
    const original = payload.kind === 'block' ? blocks.find((b) => b.key === payload.key) : undefined;
    const phase = original ? original.start.getMinutes() % SNAP : 0;
    const start = placeStart(hit.minutes - planningDrag.grab, payload.minutes, phase);
    return { day: hit.day, start, end: start + payload.minutes };
  }

  const ghost = $derived.by(() => {
    if (resizing) {
      const { day, start, end, block } = resizing;
      return { day, start, end, title: block.title, color: block.color, key: block.key };
    }
    const payload = planningDrag.payload;
    const at = payload && locate(payload, planningDrag.x, planningDrag.y);
    if (!payload || !at) return null;
    return { ...at, title: payload.title, color: payload.color, key: payload.kind === 'block' ? payload.key : null };
  });

  const movingKey = $derived(
    resizing?.block.key ?? (planningDrag.payload?.kind === 'block' ? planningDrag.payload.key : null),
  );

  $effect(() =>
    planningDrag.addTarget((payload, x, y) => {
      const at = locate(payload, x, y);
      if (!at) return false;
      const start = slotDate(shown[at.day], at.start);
      const end = new Date(start.getTime() + payload.minutes * 60000);
      if (payload.kind === 'todo') onDropTodo(payload.id, start, end);
      else if (blocks.find((b) => b.key === payload.key)?.start.getTime() !== start.getTime()) onMove(payload.key, start, end);
      return true;
    }),
  );

  function startMove(block: PlanningBlock, event: PointerEvent) {
    if (!block.movable) return;
    const hit = columnAt(event.clientX, event.clientY);
    if (!hit) return;
    const grab = (slotDate(shown[hit.day], hit.minutes).getTime() - block.start.getTime()) / 60000;
    planningDrag.start(
      {
        kind: 'block',
        key: block.key,
        title: block.title,
        color: block.color,
        minutes: (block.end.getTime() - block.start.getTime()) / 60000,
      },
      event,
      { grab, onRemove: () => onRemove(block.key) },
    );
  }

  function startResize(block: PlanningBlock, span: Span, day: number, event: PointerEvent) {
    event.stopPropagation();
    if (event.pointerType === 'touch' || event.button !== 0) return;
    event.preventDefault();
    const date = shown[day];
    trackPointer(event, {
      move: (e) => {
        const delta = snap(((e.clientY - event.clientY) / HOUR) * 60);
        resizing = { day, block, start: span.start, end: clamp(span.end + delta, span.start + SNAP, DAY) };
      },
      end: (e) => {
        const done = resizing;
        resizing = null;
        if (e && done && done.end !== span.end) onMove(block.key, block.start, slotDate(date, done.end));
      },
    });
  }

  function startSelection(day: number, event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    const column = event.currentTarget as HTMLElement;
    const slot = (y: number) => {
      const rect = column.getBoundingClientRect();
      return slotAt(minutesAt(y, rect.top, rect.height));
    };
    const first = slot(event.clientY);
    const date = shown[day];
    const mouse = event.pointerType === 'mouse';
    if (mouse) {
      event.preventDefault();
      selection = { day, a: first, b: first };
    }
    trackPointer(
      event,
      {
        move: (e) => {
          if (mouse) selection = { day, a: first, b: slot(e.clientY) };
        },
        // Au doigt, seul un appui sans mouvement sélectionne.
        end: (e, moved) => {
          const picked = selection ? selectionRange(selection.a, selection.b) : selectionRange(first, first);
          selection = null;
          if (!e || (!mouse && moved)) return;
          const rect = column.getBoundingClientRect();
          const anchor = new DOMRect(rect.left, rect.top + px(picked.start), rect.width, px(picked.end - picked.start));
          onSelect(slotDate(date, picked.start), slotDate(date, picked.end), anchor);
        },
      },
      mouse ? 4 : 10,
    );
  }

  function selectMorning(day: Date, target: EventTarget | null) {
    onSelect(slotDate(day, 9 * 60), slotDate(day, 10 * 60), (target as HTMLElement).getBoundingClientRect());
  }

  function columnKey(day: Date, event: KeyboardEvent) {
    if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    selectMorning(day, event.currentTarget);
  }

  function barLabel(block: PlanningBlock) {
    const last = lastDay(block);
    const dates = sameDay(block.start, last) ? longDay(block.start) : `${longDay(block.start)} – ${longDay(last)}`;
    return [block.title, dates, block.mark].filter(Boolean).join(', ');
  }

  const open = (block: PlanningBlock, event: Event) =>
    onOpen(block, (event.currentTarget as HTMLElement).getBoundingClientRect());

  // Quand la hauteur change (bandeau de réunion), l'heure en haut de la grille ne bouge pas.
  let lastHour = 0;
  $effect(() => {
    if (!viewport) return;
    const hour = HOUR;
    const previous = lastHour;
    lastHour = hour;
    // Un créneau plus matinal reste visible à l'ouverture.
    const first = untrack(() => Math.min(FIRST_HOUR, ...columns.flatMap((c) => c.timed.map((e) => Math.floor(e.start / 60)))));
    const top = previous && scroller ? (scroller.scrollTop / previous) * hour : first * hour;
    void tick().then(() => scroller && (scroller.scrollTop = top));
  });

  onMount(() => {
    const clock = setInterval(() => (now = new Date()), 60000);
    return () => clearInterval(clock);
  });
</script>

<div class="wk" bind:this={root} style="--cols: {shown.length}; --hour: {HOUR}px">
    <div class="wk-head">
      <div class="wk-row">
        <span></span>
        {#each shown as day (day.getTime())}
          <button type="button" class="wk-day" class:wk-day--today={sameDay(day, now)} onclick={() => onOpenDay(day)} aria-label={longDay(day)}>
            <span class="wk-day__name">{day.toLocaleDateString(dateLocale(), { weekday: shown.length === 1 ? 'long' : 'short' })}</span>
            <span class="wk-day__num">{day.getDate()}</span>
          </button>
        {/each}
      </div>

      {#if rowCount}
      <div class="wk-row wk-lane" class:wk-lane--expanded={expanded}>
        <div class="wk-label" style="grid-row: 1 / span {laneRows + 1}">
          <span>{m.cal_all_day()}</span>
          {#if rowCount > LANE_ROWS}
            <button
              type="button"
              class="wk-toggle"
              aria-expanded={expanded}
              aria-label={expanded ? m.pln_b_lane_collapse() : m.pln_b_lane_expand()}
              title={expanded ? m.pln_b_lane_collapse() : m.pln_b_lane_expand()}
              onclick={() => (expanded = !expanded)}
            >
              <span aria-hidden="true">{expanded ? '▴' : '▾'}</span>
            </button>
          {/if}
        </div>
        {#each shown as day, i (day.getTime())}
          <div
            class="wk-allday"
            style="grid-column: {i + 2}; grid-row: 1 / span {laneRows + 1}"
            role="button"
            tabindex="0"
            aria-label="{m.cal_all_day()}, {longDay(day)}"
            onclick={(e) => selectMorning(day, e.currentTarget)}
            onkeydown={(e) => columnKey(day, e)}
          ></div>
        {/each}
        {#each bars.filter((b) => b.row < laneRows) as bar (bar.item.key)}
          <button
            type="button"
            class="wk-bar"
            class:wk-bar--before={bar.before}
            class:wk-bar--after={bar.after}
            class:wk-bar--selected={selectedKey === bar.item.key}
            class:wk-past={bar.item.end < now}
            style="--evt: {bar.item.color}; grid-column: {bar.from + 2} / {bar.to + 3}; grid-row: {bar.row + 1}"
            aria-label={barLabel(bar.item)}
            title={barLabel(bar.item)}
            onclick={(e) => open(bar.item, e)}
          >
            {#if bar.before}<span aria-hidden="true">‹</span>{/if}
            <span class="wk-bar__title">
              {!bar.item.allDay && !bar.before ? `${time(bar.item.start)} ` : ''}{bar.item.title}{bar.item.mark ? ` · ${bar.item.mark}` : ''}
            </span>
            {#if bar.after}<span class="wk-bar__next" aria-hidden="true">›</span>{/if}
          </button>
        {/each}
        {#each hidden as count, i (i)}
          {#if count}
            <button type="button" class="wk-more" style="grid-column: {i + 2}; grid-row: {laneRows + 1}" onclick={() => (expanded = true)}>
              {m.cal_more({ n: count })}
            </button>
          {/if}
        {/each}
      </div>
      {/if}
    </div>

  <div class="wk-scroll" bind:this={scroller} bind:clientHeight={viewport}>
    <div class="wk-row" style="height: {px(DAY)}px">
      <div class="wk-gutter">
        {#each hours as hour (hour)}
          <span style="top: {hour * HOUR}px">{dateLocale().startsWith('fr') ? `${hour} h` : `${String(hour).padStart(2, '0')}:00`}</span>
        {/each}
      </div>

      {#each columns as column, i (column.day.getTime())}
        {@const spot = ghost && ghost.day === i ? ghost : null}
        {@const others = spot ? column.timed.filter((e) => e.key !== spot.key) : column.timed}
        {@const layout = lanes(others, spot)}
        <div
          class="wk-col"
          data-day-index={i}
          role="group"
          aria-label={longDay(column.day)}
          onpointerdown={(e) => startSelection(i, e)}
        >
          <button type="button" class="wk-add" aria-label={m.a11y_add_slot({ day: longDay(column.day) })} onclick={(e) => selectMorning(column.day, e.currentTarget)}></button>
          {#each hours as hour (hour)}
            <div class="wk-cell"></div>
          {/each}

          {#if selection && selection.day === i}
            {@const picked = selectionRange(selection.a, selection.b)}
            <div class="wk-draft" style="top: {px(picked.start)}px; height: {px(picked.end - picked.start)}px">
              {range(column.day, picked)}
            </div>
          {:else if draft}
            {@const span = daySpan(draft, column.day)}
            {#if span}
              <div class="wk-draft" style="top: {px(span.start)}px; height: {px(span.end - span.start)}px">
                <strong>{draft.title}</strong>
                <span>{range(column.day, span)}</span>
              </div>
            {/if}
          {/if}

          {#each column.timed as item (item.key)}
            {@const place = layout.get(item.key) ?? { col: 0, cols: 1 }}
            {@const height = px(item.end - item.start)}
            <button
              type="button"
              class="wk-block"
              class:wk-block--movable={item.block.movable}
              class:wk-block--tall={height >= 50}
              class:wk-block--selected={selectedKey === item.key}
              class:wk-block--moving={movingKey === item.key}
              class:wk-past={item.block.end < now}
              style="--evt: {item.block.color}; top: {px(item.start) + 1}px; height: {height - 2}px; left: calc({(place.col / place.cols) * 100}% + 2px); width: calc({100 / place.cols}% - 4px)"
              onpointerdown={(e) => startMove(item.block, e)}
              onclick={(e) => open(item.block, e)}
            >
              <span class="wk-block__title">{item.title}</span>
              {#if height >= 36}
                <span class="wk-block__meta">{time(item.block.start)} – {time(item.block.end)}{item.block.mark ? ` · ${item.block.mark}` : ''}</span>
              {/if}
              {#if item.block.resizable && item.block.end <= slotDate(column.day, DAY)}
                <span class="wk-resize" aria-hidden="true" onpointerdown={(e) => startResize(item.block, item, i, e)}></span>
              {/if}
            </button>
          {/each}

          {#each column.pending as absence (absence.id)}
            <div
              class="wk-pending"
              class:wk-pending--lit={highlight === absence.id}
              class:wk-pending--faded={highlight !== null && highlight !== absence.id}
              aria-hidden="true"
            ></div>
          {/each}
          {#if column.pending.length}
            <div class="wk-asks">
              <div class="wk-asks__stack">
                {#each column.pending as absence (absence.id)}
                  <button
                    type="button"
                    class="wk-ask"
                    class:wk-ask--faded={highlight !== null && highlight !== absence.id}
                    title={absence.when}
                    onclick={() => onPending(absence.id)}
                  >
                    {m.pln_b_absent_q({ name: absence.name })}
                  </button>
                {/each}
              </div>
            </div>
          {/if}

          {#if spot}
            {@const end = Math.min(DAY, spot.end)}
            {@const start = Math.max(0, spot.start)}
            {@const place = layout.get(GHOST_KEY) ?? { col: 0, cols: 1 }}
            {@const hits = clashes(others, spot)}
            <div
              class="wk-ghost"
              class:wk-ghost--clash={hits.length > 0}
              style="--evt: {spot.color}; top: {px(start) + 1}px; height: {px(end - start) - 2}px; left: calc({(place.col / place.cols) * 100}% + 2px); width: calc({100 / place.cols}% - 4px)"
              aria-hidden="true"
            >
              <span class="wk-block__title">{spot.title}</span>
              <span class="wk-block__meta">{range(column.day, spot)}</span>
              {#if hits.length}
                <span class="wk-ghost__clash">{m.pln_b_clash({ titles: hits.join(', ') })}</span>
              {/if}
            </div>
          {/if}

          {#if sameDay(column.day, now)}
            <div class="wk-now" style="top: {px(now.getHours() * 60 + now.getMinutes())}px" aria-hidden="true"></div>
          {/if}
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .wk {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    padding: 0 0 1rem 1rem;
    color: var(--on-surface);
  }

  /* Barre de défilement masquée : visible, elle décalerait les colonnes de celles des jours. */
  .wk-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: none;
    border: 1px solid var(--outline-variant);
    border-radius: 1.375rem;
    background: var(--surface-container-lowest);
  }

  /* Même bordure latérale que la grille, pour que les colonnes tombent juste. */
  .wk-head {
    border-inline: 1px solid transparent;
  }

  .wk-row {
    display: grid;
    grid-template-columns: 3.25rem repeat(var(--cols), minmax(0, 1fr));
  }

  .wk-day {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    padding: 0.5rem 0.25rem;
    border: 0;
    background: transparent;
    color: inherit;
  }

  .wk-day__name,
  .wk-label,
  .wk-gutter {
    font-size: 0.6875rem;
    color: var(--on-surface-variant);
  }

  .wk-day__num {
    display: grid;
    place-items: center;
    width: 2.125rem;
    height: 2.125rem;
    border-radius: 999px;
    font-weight: 700;
  }

  .wk-day:hover .wk-day__num {
    background: var(--surface-container);
  }

  .wk-day--today .wk-day__num,
  .wk-day--today:hover .wk-day__num {
    background: var(--primary-color);
    color: var(--on-primary-color);
  }

  .wk-lane {
    grid-auto-rows: minmax(0.5rem, auto);
    row-gap: 2px;
    padding-top: 2px;
    border-top: 1px solid var(--outline-variant);
  }

  /* Barre de défilement masquée : visible, elle décalerait les colonnes de celles des heures. */
  .wk-lane--expanded {
    max-height: min(10rem, 28vh);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
  }

  .wk-label {
    grid-column: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.125rem;
    padding: 0.25rem 0.375rem 0.25rem 0;
    text-align: right;
  }

  .wk-toggle {
    min-width: 1.5rem;
    min-height: 1.5rem;
    border: 0;
    border-radius: 999px;
    background: var(--surface-container);
    color: var(--on-surface);
  }

  .wk-allday {
    min-height: 1.75rem;
    margin-top: -2px;
    border-left: 1px solid var(--outline-variant);
  }

  .wk-bar {
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    height: 1.375rem;
    margin: 0 3px;
    padding: 0 0.5rem;
    border: 1px solid color-mix(in srgb, var(--evt) 28%, transparent);
    border-left: 3px solid var(--evt);
    border-radius: 0.5rem;
    background: color-mix(in srgb, var(--evt) 14%, var(--surface-container-lowest));
    font-size: 0.6875rem;
    font-weight: 600;
    text-align: left;
    color: inherit;
  }

  /* Coupée : la barre continue hors de la plage affichée. */
  .wk-bar--before {
    margin-left: 0;
    border-left-width: 0;
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }

  .wk-bar--after {
    margin-right: 0;
    border-right-width: 0;
    border-top-right-radius: 0;
    border-bottom-right-radius: 0;
  }

  .wk-bar__title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wk-bar__next {
    margin-left: auto;
  }

  .wk-bar--selected,
  .wk-block--selected {
    box-shadow: 0 0 0 2px var(--evt);
  }

  .wk-more {
    z-index: 1;
    min-width: 0;
    overflow: hidden;
    padding: 0 0.375rem 0.125rem;
    border: 0;
    background: transparent;
    font-size: 0.6875rem;
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
    color: var(--primary-color);
  }

  .wk-gutter {
    position: relative;
    font-variant-numeric: tabular-nums;
  }

  .wk-gutter span {
    position: absolute;
    right: 0.375rem;
    margin-top: 0.125rem;
  }

  .wk-col {
    position: relative;
    border-left: 1px solid var(--outline-variant);
    cursor: cell;
    user-select: none;
    touch-action: pan-y;
  }

  /* Acces clavier a la colonne ; la souris vise la colonne elle-meme. */
  .wk-add {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .wk-cell {
    height: var(--hour);
    border-bottom: 1px solid var(--outline-variant);
  }

  .wk-draft {
    position: absolute;
    left: 2px;
    right: 2px;
    z-index: 4;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 0.125rem 0.5rem;
    border: 1.5px solid var(--primary-color);
    border-radius: 0.75rem;
    background: color-mix(in srgb, var(--primary-color) 16%, transparent);
    font-size: 0.6875rem;
    pointer-events: none;
  }

  .wk-block,
  .wk-ghost {
    position: absolute;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 0.1875rem 0.375rem 0.1875rem 0.9375rem;
    border-radius: 0.75rem;
    text-align: left;
    color: var(--on-surface);
    transition: left 0.18s, width 0.18s;
  }

  .wk-block {
    z-index: 2;
    border: 1px solid color-mix(in srgb, var(--evt) 25%, transparent);
    background:
      linear-gradient(color-mix(in srgb, var(--evt) 14%, transparent), color-mix(in srgb, var(--evt) 14%, transparent)),
      var(--surface-container-lowest);
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.05);
    cursor: pointer;
  }

  .wk-block::before {
    content: '';
    position: absolute;
    left: 5px;
    top: 5px;
    bottom: 5px;
    width: 4px;
    border-radius: 4px;
    background: var(--evt);
  }

  .wk-block--movable {
    cursor: grab;
  }

  .wk-past {
    opacity: 0.6;
  }

  .wk-block--moving {
    opacity: 0.35;
  }

  .wk-block__title {
    overflow: hidden;
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wk-block--tall {
    justify-content: center;
  }

  .wk-block--tall .wk-block__title {
    display: -webkit-box;
    flex-shrink: 0;
    white-space: normal;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .wk-block__meta {
    flex-shrink: 0;
    overflow: hidden;
    font-size: 0.6875rem;
    color: var(--on-surface-variant);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .wk-resize {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 7px;
    cursor: ns-resize;
  }

  .wk-ghost {
    z-index: 5;
    border: 2px dashed var(--evt);
    background: color-mix(in srgb, var(--evt) 16%, transparent);
    pointer-events: none;
  }

  .wk-ghost--clash {
    border-color: var(--warning-color);
  }

  .wk-ghost__clash {
    font-size: 0.6875rem;
    font-weight: 700;
  }

  .wk-pending {
    position: absolute;
    inset: 2px;
    z-index: 1;
    border: 2px dashed var(--warning-color);
    border-radius: 0.75rem;
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--warning-color) 16%, transparent) 0 8px,
      color-mix(in srgb, var(--warning-color) 6%, transparent) 8px 16px
    );
    opacity: 0.45;
    pointer-events: none;
    transition: opacity 0.2s;
  }

  .wk-pending--lit {
    z-index: 3;
    opacity: 1;
  }

  .wk-pending--faded {
    opacity: 0.15;
  }

  .wk-asks {
    position: absolute;
    inset: 0;
    z-index: 4;
    display: flex;
    flex-direction: column;
    pointer-events: none;
  }

  /* La colonne fait 24 h : les pastilles restent au bas de la zone visible. */
  .wk-asks__stack {
    position: sticky;
    bottom: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.25rem;
    margin-top: auto;
    padding: 0 0.25rem 0.5rem;
  }

  .wk-ask {
    max-width: 100%;
    overflow: hidden;
    padding: 0.1875rem 0.5625rem;
    border: 1px solid var(--warning-color);
    border-radius: 999px;
    background: var(--surface-container-lowest);
    font-size: 0.6875rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--on-surface);
    pointer-events: auto;
  }

  .wk-ask--faded {
    opacity: 0.4;
  }

  .wk-now {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 6;
    height: 2px;
    background: var(--error-color);
    pointer-events: none;
  }

  .wk-now::before {
    content: '';
    position: absolute;
    left: -5px;
    top: -4px;
    width: 10px;
    height: 10px;
    border-radius: 999px;
    background: var(--error-color);
  }

  @media (prefers-reduced-motion: reduce) {
    .wk-block,
    .wk-ghost,
    .wk-pending {
      transition: none;
    }
  }
</style>
