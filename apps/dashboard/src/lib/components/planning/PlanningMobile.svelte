<!-- Le planning sur téléphone : jour balayable, équipe et liste. La page garde les données et les fenêtres. -->
<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { fly } from 'svelte/transition';
  import { dateLocale, m } from '../../i18n';
  import { memberAvatarSrc } from '../../discordMedia';
  import { trackPointer } from '../../planning/drag.svelte';
  import { coversDay, daySpan, sameDay, slotDate, visibleRange } from '../../planning/grid';
  import { barStyle, dayPanels, HOUR_PX, swipeDirection } from '../../planning/mobile';
  import { addDays, mondayOf } from '../../planning/picker';
  import type { PendingAbsence, PlanningBlock, PlanningPersonRow } from '../../planning/types';
  import { prefersReducedMotion } from '../../stores/media.svelte';
  import BottomSheet from '../mobile/BottomSheet.svelte';
  import Papicon from '../Papicon.svelte';
  import { Button, type MenuItem } from '../ui';
  import DatePicker from './DatePicker.svelte';
  import PlanningList from './PlanningList.svelte';
  import SlidingTabs from './SlidingTabs.svelte';

  type View = 'day' | 'team' | 'list';
  type ListFilter = 'all' | 'meeting' | 'absence' | 'call' | 'task';
  type Answer = 'PRESENT' | 'ABSENT';

  let {
    date,
    slide,
    onDate,
    blocks,
    phantoms,
    requests,
    listPending,
    highlight,
    onSee,
    onDecide,
    people,
    todos,
    canAddTodo,
    onAddTodo,
    onOpenTodo,
    onSchedule,
    onCreate,
    onCreateAt,
    onCreateFor,
    onCreateOnDay,
    onOpen,
    listFilter,
    onListFilter,
    answers,
    onAnswer,
    search = $bindable(''),
    resultCount,
    onShare,
    onRefresh,
    onMyDay,
    taskCount,
    settings,
    banner,
    notice,
    filters,
  }: {
    date: Date;
    /** Sens du dernier changement de semaine, pour l'animation du sélecteur. */
    slide: number;
    onDate: (date: Date) => void;
    /** Couvre la semaine affichée et la veille et le lendemain de celle-ci. */
    blocks: PlanningBlock[];
    phantoms: PendingAbsence[];
    requests: PendingAbsence[];
    listPending: PendingAbsence[];
    highlight: string | null;
    onSee: (id: string) => void;
    onDecide: (id: string, status: 'APPROVED' | 'REJECTED') => void;
    people: PlanningPersonRow[];
    todos: { id: string; title: string; sub: string }[];
    canAddTodo: boolean;
    onAddTodo: (title: string) => void;
    onOpenTodo: (id: string) => void;
    onSchedule: (id: string, start: Date) => void;
    onCreate: () => void;
    onCreateAt: (start: Date) => void;
    onCreateFor: (personId: string, day: Date) => void;
    onCreateOnDay: (day: Date) => void;
    onOpen: (block: PlanningBlock, anchor: DOMRect) => void;
    listFilter: ListFilter;
    onListFilter: (value: ListFilter) => void;
    answers: Record<string, Answer | null>;
    onAnswer: (key: string, answer: Answer) => void;
    search?: string;
    resultCount: number;
    onShare: () => void;
    onRefresh: () => void;
    onMyDay: () => void;
    taskCount: number;
    settings: MenuItem[];
    banner: Snippet;
    notice: Snippet;
    filters: Snippet;
  } = $props();

  const VIEW_KEY = 'kotbo.planning.phoneView';
  function savedView(): View {
    try {
      const saved = localStorage.getItem(VIEW_KEY);
      return saved === 'team' || saved === 'list' ? saved : 'day';
    } catch {
      return 'day';
    }
  }
  let view = $state<View>(savedView());
  function setView(next: View) {
    view = next;
    try {
      localStorage.setItem(VIEW_KEY, next);
    } catch {
      /* navigation privée : la vue vaut pour la visite */
    }
  }

  let sheet = $state<'date' | 'show' | 'inbox' | null>(null);
  let inboxTab = $state<'todo' | 'asks'>('todo');
  let armed = $state<{ id: string; title: string } | null>(null);
  let expanded = $state<string | null>(null);
  let draft = $state('');

  const today = new Date();
  const format = (d: Date, options: Intl.DateTimeFormatOptions) => d.toLocaleDateString(dateLocale(), options);
  const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  const clock = (d: Date) => d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' });
  const hourLabel = (minutes: number) => clock(slotDate(today, minutes));
  const longDay = (d: Date) => format(d, { weekday: 'long', day: 'numeric', month: 'long' });
  const timeOf = (block: PlanningBlock) =>
    [block.allDay ? m.cal_all_day() : `${clock(block.start)} – ${clock(block.end)}`, block.mark].filter(Boolean).join(' · ');
  const open = (block: PlanningBlock, event: MouseEvent) => onOpen(block, (event.currentTarget as HTMLElement).getBoundingClientRect());

  const title = $derived(
    format(date, date.getFullYear() === today.getFullYear() ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'short', year: 'numeric' }),
  );
  const monday = $derived(mondayOf(date));
  const weekDays = $derived(Array.from({ length: 7 }, (_, i) => addDays(monday, i)));
  const strip = $derived(
    weekDays.map((d) => ({
      value: String(d.getDay()),
      label: format(d, { weekday: 'short' }).replace('.', ''),
      sub: String(d.getDate()),
      title: longDay(d),
      now: sameDay(d, today),
      dot: blocks.some((b) => daySpan(b, d)),
    })),
  );

  // ── Jour ──
  const day = $derived(dayPanels(blocks, [addDays(date, -1), date, addDays(date, 1)]));
  const hours = $derived(Array.from({ length: (day.range.end - day.range.start) / 60 }, (_, i) => day.range.start + i * 60));
  const top = (minutes: number) => ((minutes - day.range.start) / 60) * HOUR_PX;
  const nowMinutes = today.getHours() * 60 + today.getMinutes();

  let scroller = $state<HTMLElement>();
  let dx = $state(0);
  let gliding = $state(false);
  let glide: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(glide));

  // La plage peut commencer tôt (vocal de nuit) : on ouvre sur le début de matinée.
  const firstMinute = $derived(day.range.start);
  $effect(() => {
    const start = firstMinute;
    const node = scroller;
    if (node) untrack(() => (node.scrollTop = Math.max(0, ((8 * 60 - start) / 60) * HOUR_PX)));
  });

  /** Suit un geste : horizontal pour `onX`, vertical à la souris pour faire défiler (au doigt, le navigateur s'en charge). */
  function pan(event: PointerEvent, handlers: { x?: (dx: number) => void; end?: (dx: number) => void }) {
    if (event.button !== 0) return;
    const node = event.currentTarget as HTMLElement;
    const from = node.scrollTop;
    let axis: 'x' | 'y' | null = null;
    let last = 0;
    trackPointer(
      event,
      {
        move: (e) => {
          const mx = e.clientX - event.clientX;
          const my = e.clientY - event.clientY;
          axis ??= Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
          if (axis === 'x') handlers.x?.((last = mx));
          else if (e.pointerType === 'mouse') node.scrollTop = from - my;
        },
        end: (e) => axis === 'x' && handlers.end?.(e ? last : 0),
      },
      8,
    );
  }

  function swipeDay(event: PointerEvent) {
    if (gliding) return;
    const width = (event.currentTarget as HTMLElement).clientWidth;
    pan(event, {
      x: (value) => (dx = value),
      end: (value) => {
        const direction = swipeDirection(value, 70);
        gliding = true;
        dx = -direction * width;
        glide = setTimeout(
          () => {
            gliding = false;
            dx = 0;
            if (direction) onDate(addDays(date, direction));
          },
          $prefersReducedMotion ? 0 : 270,
        );
      },
    });
  }

  function swipeWeek(event: PointerEvent) {
    pan(event, {
      end: (value) => {
        const direction = swipeDirection(value, 50);
        if (direction) onDate(addDays(date, 7 * direction));
      },
    });
  }

  function tapSlot(at: Date, minutes: number) {
    const start = slotDate(at, minutes);
    if (!armed) return onCreateAt(start);
    onSchedule(armed.id, start);
    armed = null;
  }

  function arm(todo: { id: string; title: string }) {
    armed = { id: todo.id, title: todo.title };
    sheet = null;
    setView('day');
  }

  // ── Équipe ──
  const teamRange = $derived(
    visibleRange(
      blocks.flatMap((b) => {
        const span = !b.allDay && daySpan(b, date);
        return span ? [span] : [];
      }),
      9 * 60,
      23 * 60,
    ),
  );
  const team = $derived(
    people.map((person) => {
      const items = blocks
        .filter((b) => b.owners.includes(person.id) && daySpan(b, date))
        .sort((a, b) => a.start.getTime() - b.start.getTime());
      const asked = phantoms.some((p) => p.staffId === person.id && coversDay(p, date));
      const timed = items.filter((b) => !b.allDay);
      const state = asked
        ? m.pln_b_absence_pending()
        : items.some((b) => b.type === 'absence')
          ? m.pln_m_absent()
          : !items.length
            ? m.pln_m_free()
            : !timed.length
              ? m.cal_all_day()
              : items.length === 1
                ? m.pln_m_items_one({ time: clock(timed[0].start) })
                : m.pln_m_items({ count: items.length, time: clock(timed[0].start) });
      return {
        person,
        items,
        asked,
        state,
        bars: items.map((b) => ({ key: b.key, color: b.color, style: barStyle(b.allDay ? teamRange : daySpan(b, date)!, teamRange) })),
      };
    }),
  );

  const listBlocks = $derived(blocks.map((b) => ({ ...b, movable: false })));

  function addTodo(event: SubmitEvent) {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    onAddTodo(value);
    draft = '';
  }

  const close = () => (sheet = null);
  /** La feuille part avant que la fenêtre demandée s'ouvre. */
  function leave(action: () => void) {
    sheet = null;
    action();
  }
</script>

<div class="pm">
  <header class="pm-head">
    <button type="button" class="pm-date" aria-haspopup="dialog" aria-label={`${m.pln_m_pick_day()} : ${longDay(date)}`} onclick={() => (sheet = 'date')}>
      <span class="truncate">{title}</span><Papicon icon="chevron-down" size={16} />
    </button>
    {#if !sameDay(date, today)}
      <button type="button" class="pm-round text-primary" aria-label={m.pln_m_back_today()} onclick={() => onDate(new Date())}><Papicon icon="undo" size={18} /></button>
    {/if}
    <button type="button" class="pm-round" aria-label={m.pln_m_display()} aria-haspopup="dialog" onclick={() => (sheet = 'show')}><Papicon icon="sliders-horizontal" size={18} /></button>
    <button type="button" class="pm-round" aria-label={m.planning_share()} aria-haspopup="dialog" onclick={onShare}><Papicon icon="share" size={18} /></button>
    <button type="button" class="pm-round pm-round--primary" aria-label={m.planning_new_event()} onclick={onCreate}><Papicon icon="plus" size={20} /></button>
  </header>

  <div class="pm-strip" role="presentation" onpointerdown={swipeWeek}>
    {#key monday.getTime()}
      <div in:fly={{ x: $prefersReducedMotion ? 0 : slide * 48, duration: $prefersReducedMotion ? 0 : 260 }}>
        <SlidingTabs
          stretch
          stacked
          label={m.pln_m_week_days()}
          options={strip}
          value={String(date.getDay())}
          onchange={(v) => onDate(weekDays.find((d) => String(d.getDay()) === v) ?? date)}
        />
      </div>
    {/key}
  </div>
  <div class="pm-views">
    <SlidingTabs
      stretch
      label={m.planning_view_aria()}
      options={[
        { value: 'day' as View, label: m.cal_view_day(), icon: 'calendar' },
        { value: 'team' as View, label: m.planning_layout_team(), icon: 'users' },
        { value: 'list' as View, label: m.cal_view_list(), icon: 'list' },
      ]}
      value={view}
      onchange={setView}
    />
  </div>

  {@render banner()}
  {@render notice()}

  {#if search.trim()}
    <div class="pm-pill" role="status">
      <span class="min-w-0 flex-1 truncate">{m.planning_search_results({ count: resultCount, q: search.trim() })}</span>
      <button type="button" class="pm-round pm-round--flat" aria-label={m.pln_m_clear_search()} onclick={() => (search = '')}><Papicon icon="x" size={16} /></button>
    </div>
  {/if}
  {#if armed}
    <div class="pm-pill pm-pill--armed" role="status">
      <span class="min-w-0 flex-1 truncate">{m.pln_m_armed()} <b>{armed.title}</b></span>
      <Button size="sm" class="!min-h-11 !rounded-full" onclick={() => (armed = null)}>{m.common_cancel()}</Button>
    </div>
  {/if}

  <div class="pm-main">
    {#if view === 'day'}
      <div bind:this={scroller} class="pm-scroll pm-day" role="presentation" onpointerdown={swipeDay}>
        <div class="pm-track" class:pm-track--gliding={gliding} style="transform: translateX(calc({-100 / 3}% + {dx}px))">
          {#each day.panels as panel, i (panel.day.getTime())}
            <section class="pm-panel" aria-label={longDay(panel.day)} inert={i !== 1}>
              {#if day.bannerCount}
                <div class="pm-banners" style="min-height: {Math.ceil(day.bannerCount / 2) * 3.125}rem">
                  {#each panel.banners as block (block.key)}
                    <button type="button" class="pm-banner" style="--evt: {block.color}" onclick={(e) => open(block, e)}>
                      <span class="truncate">{block.title}</span>
                    </button>
                  {/each}
                </div>
              {/if}
              <div class="pm-grid">
                <div class="pm-hours" aria-hidden="true">
                  {#each hours as minutes (minutes)}<span style="height: {HOUR_PX}px">{hourLabel(minutes)}</span>{/each}
                </div>
                <div class="pm-column" style="height: {hours.length * HOUR_PX}px">
                  {#each hours as minutes (minutes)}
                    <button
                      type="button"
                      class="pm-slot"
                      class:pm-slot--armed={!!armed}
                      style="top: {top(minutes)}px; height: {HOUR_PX}px"
                      aria-label={m.pln_m_slot({ day: longDay(panel.day), time: hourLabel(minutes) })}
                      onclick={() => tapSlot(panel.day, minutes)}
                    ></button>
                  {/each}
                  {#each phantoms.filter((p) => coversDay(p, panel.day)) as request, n (request.id)}
                    <span class="pm-phantom" class:pm-phantom--lit={highlight === request.id} aria-hidden="true"></span>
                    <button
                      type="button"
                      class="pm-ask"
                      style="top: {8 + n * 50}px"
                      onclick={() => {
                        inboxTab = 'asks';
                        sheet = 'inbox';
                      }}>{m.pln_b_absent_q({ name: request.name })}</button
                    >
                  {/each}
                  {#each panel.timed as item (item.key)}
                    <button
                      type="button"
                      class="pm-block"
                      style="--evt: {item.block.color}; top: {top(item.start) + 2}px; height: {((item.end - item.start) / 60) * HOUR_PX - 4}px; left: calc({(item.col / item.cols) * 100}% + 3px); width: calc({100 / item.cols}% - 6px)"
                      onclick={(e) => open(item.block, e)}
                    >
                      <b>{item.block.title}</b>
                      <span>{timeOf(item.block)}</span>
                    </button>
                  {/each}
                  {#if sameDay(panel.day, today) && nowMinutes >= day.range.start && nowMinutes < day.range.end}
                    <span class="pm-now" style="top: {top(nowMinutes)}px" aria-hidden="true"></span>
                  {/if}
                </div>
              </div>
            </section>
          {/each}
        </div>
      </div>
    {:else if view === 'team'}
      <div class="pm-scroll pm-pad" role="presentation" onpointerdown={(e) => e.pointerType === 'mouse' && pan(e, {})}>
        {#each team as row (row.person.id)}
          <div class="pm-card">
            <button type="button" class="block w-full text-left" aria-expanded={expanded === row.person.id} onclick={() => (expanded = expanded === row.person.id ? null : row.person.id)}>
              <span class="mb-2 flex items-center gap-2.5">
                <img src={memberAvatarSrc(row.person.avatarUrl, row.person.name, row.person.id)} alt="" draggable="false" class="h-8 w-8 shrink-0 rounded-full object-cover" />
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-body-sm font-bold">{row.person.name}</span>
                  <span class="block truncate text-xs text-on-surface-variant">{row.state}</span>
                </span>
                <Papicon icon={expanded === row.person.id ? 'chevron-up' : 'chevron-down'} size={16} />
              </span>
              <span class="pm-bar" aria-hidden="true">
                {#if row.asked}<span class="pm-bar-asked"></span>{/if}
                {#each row.bars as bar (bar.key)}<span style="background: {bar.color}; {bar.style}"></span>{/each}
              </span>
            </button>
            {#if expanded === row.person.id}
              <div class="pt-1">
                {#each row.items as block (block.key)}
                  <button type="button" class="pm-row" onclick={(e) => open(block, e)}>
                    <span class="pm-dot" style="background: {block.color}" aria-hidden="true"></span>
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-body-sm font-bold">{block.title}</span>
                      <span class="block truncate text-xs text-on-surface-variant">{timeOf(block)}</span>
                    </span>
                    <Papicon icon="chevron-right" size={14} />
                  </button>
                {/each}
                <Button class="mt-2 !min-h-11 w-full !rounded-full" icon="plus" onclick={() => onCreateFor(row.person.id, date)}>{m.pln_m_add_for({ name: row.person.name })}</Button>
              </div>
            {/if}
          </div>
        {:else}
          <p class="py-6 text-center text-body-sm text-on-surface-variant">{m.pln_b_nobody()}</p>
        {/each}
      </div>
    {:else}
      <div class="pm-scroll pm-pad pm-list" role="presentation" onpointerdown={(e) => e.pointerType === 'mouse' && pan(e, {})}>
        <PlanningList
          days={weekDays}
          blocks={listBlocks}
          pending={listPending}
          {people}
          filter={listFilter}
          onFilter={onListFilter}
          onAdd={onCreateOnDay}
          {onOpen}
          onMoveDay={() => {}}
          {onAnswer}
          {answers}
          onApprove={(id) => onDecide(id, 'APPROVED')}
          onRefuse={(id) => onDecide(id, 'REJECTED')}
        />
      </div>
    {/if}

    {#if canAddTodo || todos.length || requests.length}
      <button
        type="button"
        class="pm-inbox"
        aria-haspopup="dialog"
        onclick={() => {
          inboxTab = todos.length || !requests.length ? 'todo' : 'asks';
          sheet = 'inbox';
        }}
      >
        <Papicon icon="clipboard-list" size={17} />{m.pln_m_inbox({ todo: todos.length, asks: requests.length })}
      </button>
    {/if}
  </div>
</div>

<BottomSheet open={sheet === 'date'} title={m.pln_m_pick_day()} subtitle={capital(longDay(date))} onclose={close}>
  <div class="pb-4"><DatePicker {date} onpick={onDate} onclose={close} /></div>
</BottomSheet>

<BottomSheet open={sheet === 'inbox'} title={m.pln_m_inbox_title()} onclose={close}>
  <div class="pm-sheet">
    <SlidingTabs
      stretch
      label={m.pln_m_inbox_title()}
      options={[
        { value: 'todo' as const, label: `${m.pln_c_todo_title()} ${todos.length}` },
        { value: 'asks' as const, label: `${m.pln_c_requests_title()} ${requests.length}` },
      ]}
      value={inboxTab}
      onchange={(v) => (inboxTab = v)}
    />
    {#if inboxTab === 'todo'}
      <div>
        {#each todos as todo (todo.id)}
          <div class="pm-row">
            <button type="button" class="min-h-11 min-w-0 flex-1 text-left" onclick={() => leave(() => onOpenTodo(todo.id))}>
              <span class="block truncate text-body-sm font-bold">{todo.title}</span>
              <span class="block truncate text-xs text-on-surface-variant">{todo.sub}</span>
            </button>
            <Button class="!min-h-11 !rounded-full" onclick={() => arm(todo)}>{m.pln_m_place()}</Button>
          </div>
        {:else}
          <p class="py-3 text-body-sm text-on-surface-variant">{m.pln_c_todo_empty()}</p>
        {/each}
      </div>
      {#if canAddTodo}
        <form onsubmit={addTodo}>
          <input class="input min-h-11 w-full" bind:value={draft} maxlength="200" placeholder={m.pln_c_todo_add_ph()} aria-label={m.pln_c_todo_add_label()} />
        </form>
      {/if}
    {:else}
      <div>
        {#each requests as request (request.id)}
          <div class="pm-row">
            <button type="button" class="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 text-left" aria-label={m.pln_c_see_request({ name: request.name, when: request.when })} onclick={() => leave(() => { setView('day'); onSee(request.id); })}>
              <img src={memberAvatarSrc(request.avatarUrl, request.name, request.staffId)} alt="" class="h-8 w-8 shrink-0 rounded-full object-cover" />
              <span class="min-w-0">
                <span class="block truncate text-body-sm font-bold">{request.name}</span>
                <span class="block truncate text-xs text-on-surface-variant">{request.when} · {m.pln_c_see_request_hint()}</span>
              </span>
            </button>
            <button type="button" class="pm-round" aria-label={m.pln_c_refuse({ name: request.name })} onclick={() => onDecide(request.id, 'REJECTED')}><Papicon icon="x" size={18} /></button>
            <button type="button" class="pm-round pm-round--primary" aria-label={m.pln_c_approve({ name: request.name })} onclick={() => onDecide(request.id, 'APPROVED')}><Papicon icon="check" size={18} /></button>
          </div>
        {:else}
          <p class="py-3 text-body-sm text-on-surface-variant">{m.pln_c_requests_empty()}</p>
        {/each}
      </div>
    {/if}
  </div>
</BottomSheet>

<BottomSheet open={sheet === 'show'} title={m.pln_m_display()} onclose={close}>
  <div class="pm-sheet">
    <input type="search" class="input min-h-11 w-full" bind:value={search} placeholder={m.planning_search_ph()} aria-label={m.planning_search_ph()} onkeydown={(e) => e.key === 'Enter' && close()} />
    <div class="pm-card pm-card--flush">
      <button type="button" class="pm-row" onclick={() => leave(onMyDay)}>
        <Papicon icon="clipboard-list" size={17} />
        <span class="flex-1 text-body-sm font-semibold">{m.planning_my_day()}</span>
        {#if taskCount}<span class="text-xs text-on-surface-variant">{taskCount}</span>{/if}
        <Papicon icon="chevron-right" size={14} />
      </button>
      <button type="button" class="pm-row" onclick={() => leave(onRefresh)}>
        <Papicon icon="refresh" size={17} />
        <span class="flex-1 text-body-sm font-semibold">{m.planning_refresh()}</span>
      </button>
    </div>
    <div class="pm-card pm-card--flush">{@render filters()}</div>
    {#if settings.length}
      <h3 class="text-xs text-on-surface-variant">{m.pln_m_settings()}</h3>
      <div class="pm-card pm-card--flush">
        {#each settings as item (item.label)}
          <button type="button" class="pm-row" onclick={() => leave(() => item.onselect?.())}>
            <Papicon icon={item.icon ?? 'settings'} size={17} />
            <span class="min-w-0 flex-1">
              <span class="block text-body-sm font-semibold">{item.label}</span>
              {#if item.description}<span class="block text-xs text-on-surface-variant">{item.description}</span>{/if}
            </span>
          </button>
        {/each}
      </div>
    {/if}
  </div>
</BottomSheet>

<style>
  .pm {
    display: flex;
    flex: 1;
    min-height: 0;
    flex-direction: column;
    color: var(--on-surface);
  }
  .pm-head {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.375rem;
    padding: 0.5rem 0.75rem 0.375rem;
  }
  .pm-date {
    display: flex;
    min-width: 0;
    min-height: 2.75rem;
    margin-right: auto;
    align-items: center;
    gap: 0.25rem;
    font-size: clamp(1.0625rem, 5.4vw, 1.3125rem);
    font-weight: 800;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }
  .pm-round {
    display: grid;
    width: 2.75rem;
    height: 2.75rem;
    flex: none;
    place-items: center;
    border: 1px solid var(--outline-variant);
    border-radius: 9999px;
    background: var(--surface-container-lowest);
    box-shadow: var(--glass-quiet-shadow);
    transition: transform 0.12s;
  }
  .pm-round:active,
  .pm-inbox:active,
  .pm-block:active {
    transform: scale(0.95);
  }
  .pm-round--primary {
    border-color: transparent;
    background: var(--primary-color);
    color: var(--on-primary);
  }
  .pm-round--flat {
    border: 0;
    background: transparent;
    box-shadow: none;
  }
  .pm-strip,
  .pm-views {
    flex: none;
    padding: 0 0.625rem;
  }
  .pm-strip {
    overflow: hidden;
    touch-action: pan-y;
    user-select: none;
  }
  .pm-views {
    padding-block: 0.5rem;
  }
  .pm-strip :global(.segmented__option),
  .pm-views :global(.segmented__option),
  .pm-sheet :global(.segmented__option),
  .pm-list :global(.segmented__option) {
    min-height: 2.75rem;
  }
  /* Sept jours ou cinq filtres sur 370 px : les marges internes mangeraient les libellés. */
  .pm-list :global(.segmented__option) {
    padding-inline: 0.125rem;
  }
  .pm-list :global(.segmented__option) {
    font-size: 0.75rem;
  }
  .pm-pill {
    display: flex;
    flex: none;
    align-items: center;
    gap: 0.5rem;
    margin: 0 0.625rem 0.5rem;
    padding: 0.25rem 0.25rem 0.25rem 1rem;
    border: 1px solid var(--outline-variant);
    border-radius: 9999px;
    font-size: 0.8125rem;
  }
  .pm-pill--armed {
    border: 2px dashed var(--primary-color);
  }
  .pm-main {
    position: relative;
    flex: 1;
    min-height: 0;
  }
  .pm-scroll {
    height: 100%;
    overflow: hidden auto;
    overscroll-behavior: contain;
    user-select: none;
  }
  /* La place du bouton flottant reste libre sous le dernier élément. */
  .pm-pad {
    padding: 0 0.625rem 4.5rem;
  }
  .pm-day {
    touch-action: pan-y;
    padding-bottom: 4.5rem;
  }
  .pm-track {
    display: flex;
    width: 300%;
    align-items: flex-start;
  }
  .pm-track--gliding {
    transition: transform 0.27s cubic-bezier(0.2, 0.8, 0.3, 1);
  }
  .pm-panel {
    width: calc(100% / 3);
    padding: 0.375rem 0.625rem 0 0;
  }
  .pm-banners {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-content: start;
    gap: 0.375rem;
    padding: 0 0 0.375rem 3rem;
  }
  .pm-banner {
    display: flex;
    min-width: 0;
    height: 2.75rem;
    align-items: center;
    padding: 0 0.75rem;
    border: 1px solid color-mix(in srgb, var(--evt) 30%, transparent);
    border-left: 4px solid var(--evt);
    border-radius: 0.875rem;
    background: color-mix(in srgb, var(--evt) 14%, var(--surface-container-lowest));
    font-size: 0.8125rem;
    font-weight: 700;
  }
  .pm-grid {
    display: flex;
  }
  .pm-hours {
    display: flex;
    width: 3rem;
    flex: none;
    flex-direction: column;
    align-items: center;
    font-size: 0.6875rem;
    color: var(--on-surface-variant);
  }
  .pm-column {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    border: 1px solid var(--outline-variant);
    border-radius: 1.25rem;
    background: var(--surface-container-lowest);
    box-sizing: content-box;
  }
  .pm-slot {
    position: absolute;
    right: 0;
    left: 0;
    border-top: 1px solid var(--outline-variant);
  }
  .pm-slot--armed {
    background: color-mix(in srgb, var(--primary-color) 6%, transparent);
  }
  .pm-phantom {
    position: absolute;
    inset: 3px;
    z-index: 1;
    border: 2px dashed var(--warning-color);
    border-radius: 1rem;
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--warning-color) 14%, transparent) 0 8px,
      color-mix(in srgb, var(--warning-color) 4%, transparent) 8px 16px
    );
    pointer-events: none;
  }
  .pm-phantom--lit {
    border-style: solid;
  }
  .pm-ask {
    position: absolute;
    right: 8px;
    z-index: 3;
    min-height: 2.75rem;
    max-width: 75%;
    overflow: hidden;
    padding: 0 0.875rem;
    border: 1px solid var(--warning-color);
    border-radius: 9999px;
    background: var(--surface-container-lowest);
    font-size: 0.75rem;
    font-weight: 700;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pm-block {
    position: absolute;
    z-index: 2;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: 0.375rem 0.5rem 0.25rem 0.75rem;
    border: 1px solid color-mix(in srgb, var(--evt) 30%, transparent);
    border-left: 4px solid var(--evt);
    border-radius: 0.875rem;
    background: color-mix(in srgb, var(--evt) 14%, var(--surface-container-lowest));
    box-shadow: var(--glass-quiet-shadow);
    font-size: 0.8125rem;
    line-height: 1.2;
    text-align: left;
    transition: transform 0.12s;
  }
  .pm-block b,
  .pm-block span {
    flex: none;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pm-block span {
    font-size: 0.75rem;
    color: var(--on-surface-variant);
  }
  .pm-now {
    position: absolute;
    right: 0;
    left: 0;
    z-index: 2;
    height: 2px;
    background: var(--error-color);
    pointer-events: none;
  }
  .pm-card {
    margin-bottom: 0.5rem;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1.125rem;
    background: var(--surface-container-lowest);
    box-shadow: var(--glass-quiet-shadow);
  }
  .pm-card--flush {
    margin: 0;
    padding: 0 0.75rem;
  }
  .pm-bar {
    position: relative;
    display: block;
    height: 0.75rem;
    overflow: hidden;
    border-radius: 9999px;
    background: var(--surface-container);
  }
  .pm-bar span {
    position: absolute;
    top: 0;
    bottom: 0;
    border-radius: 9999px;
  }
  .pm-bar .pm-bar-asked {
    right: 0;
    left: 0;
    background: repeating-linear-gradient(135deg, color-mix(in srgb, var(--warning-color) 60%, transparent) 0 5px, transparent 5px 10px);
  }
  .pm-row {
    display: flex;
    width: 100%;
    min-height: 3.25rem;
    align-items: center;
    gap: 0.75rem;
    padding: 0.25rem 0;
    text-align: left;
  }
  .pm-row + .pm-row {
    border-top: 1px solid var(--outline-variant);
  }
  .pm-dot {
    width: 0.625rem;
    height: 0.625rem;
    flex: none;
    border-radius: 0.25rem;
  }
  .pm-list :global(.btn) {
    min-width: 2.75rem;
    min-height: 2.75rem;
  }
  .pm-inbox {
    position: absolute;
    bottom: 0.625rem;
    left: 50%;
    z-index: 5;
    display: flex;
    min-height: 2.875rem;
    translate: -50% 0;
    align-items: center;
    gap: 0.5rem;
    padding: 0 1.25rem;
    border: 1px solid var(--outline-variant);
    border-radius: 9999px;
    background: var(--surface-container-lowest);
    box-shadow: 0 10px 26px -8px color-mix(in srgb, black 40%, transparent);
    font-size: 0.875rem;
    font-weight: 700;
    white-space: nowrap;
  }
  .pm-sheet {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding-bottom: 1.25rem;
    color: var(--on-surface);
  }
  @media (prefers-reduced-motion: reduce) {
    .pm-track--gliding {
      transition: none;
    }
  }
</style>
