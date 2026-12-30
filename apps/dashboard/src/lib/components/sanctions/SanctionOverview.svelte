<!-- Historique en un coup d'œil : compteurs filtrants, calendrier du mois, sanctions du jour. -->
<script lang="ts">
  import { m, dateLocale } from '../../i18n';
  import { dailySeries, dayKey, monthCells, sanctionKind, shiftDay, type SanctionKind } from '../../sanctions/overview';
  import { durationLabel, typeLabel } from '../../sanctions/formatters';
  import type { Sanction } from '../../sanctions/filterSort';
  import { formatRelative } from '../staff/format';
  import UserDisplay from '../UserDisplay.svelte';

  let {
    sanctions,
    kind = $bindable(null),
    day = $bindable(null),
    onOpen,
  }: {
    sanctions: Sanction[];
    kind: SanctionKind | null;
    /** Jour choisi dans le calendrier (`AAAA-MM-JJ`), `null` pour ne rien filtrer. */
    day: string | null;
    onOpen: (entry: Sanction) => void;
  } = $props();

  const today = dayKey(new Date());
  const shownDay = $derived(day ?? today);
  const month = $derived(new Date(`${shownDay}T12:00:00`));

  const ofKind = (value: SanctionKind | null) =>
    value ? sanctions.filter((entry) => sanctionKind(entry.type) === value) : sanctions;
  const filtered = $derived(ofKind(kind));

  const kpis = $derived(
    ([
      [null, m.so_all()],
      ['warn', m.so_warns()],
      ['mute', m.so_mutes()],
      ['kick', m.so_kicks()],
      ['ban', m.so_bans()],
    ] as [SanctionKind | null, string][]).map(([id, label]) => {
      const list = ofKind(id);
      const { values, trend } = dailySeries(list);
      const top = Math.max(1, ...values);
      const line = values.map((n, i) => `${i ? 'L' : 'M'}${(i * 300) / (values.length - 1)} ${92 - (n / top) * 84}`).join('');
      return { id, label, total: list.length, line, trend: trend > 0 ? `↑ ${trend}` : trend < 0 ? `↓ ${-trend}` : '=' };
    }),
  );

  const cells = $derived(monthCells(filtered, month));
  const busiest = $derived(Math.max(1, ...cells.map((cell) => cell?.count ?? 0)));
  const LEVELS = [
    'bg-on-surface/4 text-on-surface-variant',
    'bg-primary/20 text-on-surface',
    'bg-primary/40 text-on-surface',
    'bg-primary/70 text-on-primary',
    'bg-primary text-on-primary',
  ];
  const level = (count: number) => (count ? Math.max(1, Math.ceil((count / busiest) * 4)) : 0);

  const format = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(dateLocale(), options);
  // Le 5 janvier 2026 est un lundi : sept jours à partir de là donnent les en-têtes.
  const weekdays = $derived(Array.from({ length: 7 }, (_, i) => format(new Date(2026, 0, 5 + i), { weekday: 'narrow' })));

  const onDay = $derived(
    filtered
      .filter((entry) => dayKey(entry.createdAt) === shownDay)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  );
  const DOTS: Record<SanctionKind, string> = { warn: 'bg-warning', mute: 'bg-primary', kick: 'bg-warning', ban: 'bg-error' };
  const dot = (type: string) => DOTS[sanctionKind(type) ?? 'mute'];
  const fullDate = (value: string) => new Date(value).toLocaleString(dateLocale(), { dateStyle: 'long', timeStyle: 'medium' });

  const stepClass = 'h-8 w-8 rounded-full border border-outline-variant text-on-surface-variant hover:bg-on-surface/5';
</script>

<section class="section-card-flush flex flex-wrap overflow-hidden" aria-label={m.so_activity()}>
  <div class="flex flex-[1_1_16rem] flex-col justify-center gap-0.5 border-r border-outline-variant p-2.5" role="group" aria-label={m.so_filter_kind()}>
    {#each kpis as item (item.id)}
      <button
        type="button"
        class="flex items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-colors hover:bg-on-surface/5 {kind === item.id ? 'border-primary bg-on-surface/5' : 'border-transparent'}"
        aria-pressed={kind === item.id}
        onclick={() => (kind = item.id)}
      >
        <span class="flex w-28 shrink-0 flex-col">
          <span class="truncate text-xs text-on-surface-variant">{item.label}</span>
          <span class="text-xl font-bold leading-tight tabular-nums">{item.total}</span>
        </span>
        <svg viewBox="0 0 300 100" preserveAspectRatio="none" class="h-7 min-w-12 flex-1" aria-hidden="true">
          <path d="{item.line}L300 100L0 100Z" class="fill-primary/10" />
          <path d={item.line} fill="none" class="stroke-primary" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
        </svg>
        <span class="w-9 text-right text-xs text-on-surface-variant tabular-nums" title={m.so_trend()}>{item.trend}</span>
      </button>
    {/each}
  </div>

  <div class="flex flex-col gap-2.5 p-4">
    <strong class="text-sm capitalize">{format(month, { month: 'long', year: 'numeric' })}</strong>
    <div class="grid grid-cols-[repeat(7,2.125rem)] gap-1">
      {#each weekdays as name, i (i)}
        <span class="text-center text-2xs font-semibold text-on-surface-variant">{name}</span>
      {/each}
      {#each cells as cell, i (cell?.key ?? `blank-${i}`)}
        {#if cell}
          {@const label = `${format(new Date(`${cell.key}T12:00:00`), { day: 'numeric', month: 'long' })} : ${m.so_count({ count: cell.count })}`}
          <button
            type="button"
            class="h-8.5 rounded-lg text-2xs font-semibold transition-transform hover:ring-1 hover:ring-on-surface active:scale-90 {LEVELS[level(cell.count)]} {day === cell.key ? 'ring-2 ring-on-surface' : cell.key === today ? 'ring-1 ring-primary' : ''}"
            title={label}
            aria-label={label}
            aria-pressed={day === cell.key}
            onclick={() => (day = day === cell.key ? null : cell.key)}
          >{cell.day}</button>
        {:else}
          <span></span>
        {/if}
      {/each}
    </div>
    <div class="flex items-center gap-1 text-2xs text-on-surface-variant" aria-hidden="true">
      <span class="mr-1">{m.so_less()}</span>
      {#each LEVELS as classes, i (i)}
        <span class="h-3 w-3 rounded-sm {classes}"></span>
      {/each}
      <span class="ml-1">{m.so_more()}</span>
    </div>
  </div>

  <div class="flex min-w-72 flex-[2_1_20rem] flex-col gap-3 border-l border-outline-variant p-4">
    <div class="flex items-start justify-between gap-3">
      <div>
        <strong class="block text-base first-letter:uppercase">{shownDay === today ? m.so_today() : format(month, { weekday: 'long', day: 'numeric', month: 'long' })}</strong>
        <span class="text-xs text-on-surface-variant">{m.so_count({ count: onDay.length })}</span>
      </div>
      <div class="flex items-center gap-2">
        {#if day}
          <button type="button" class="text-xs font-semibold text-primary" onclick={() => (day = null)}>{m.so_whole_month()}</button>
        {/if}
        <button type="button" class={stepClass} aria-label={m.so_prev_day()} onclick={() => (day = shiftDay(shownDay, -1))}>‹</button>
        <button type="button" class="{stepClass} disabled:opacity-40" aria-label={m.so_next_day()} disabled={shownDay >= today} onclick={() => (day = shiftDay(shownDay, 1))}>›</button>
      </div>
    </div>

    {#if onDay.length === 0}
      <p class="text-sm text-on-surface-variant">{m.so_empty_day()}</p>
    {:else}
      <ol class="max-h-56 overflow-y-auto">
        {#each onDay as entry (entry.id)}
          <li class="relative pl-6 pb-3 last:pb-0 [&:not(:last-child)]:before:absolute [&:not(:last-child)]:before:left-[5px] [&:not(:last-child)]:before:top-5 [&:not(:last-child)]:before:bottom-1 [&:not(:last-child)]:before:w-px [&:not(:last-child)]:before:bg-outline-variant">
            <span class="absolute left-0 top-1.5 h-3 w-3 rounded-full {dot(entry.type)}" aria-hidden="true"></span>
            <button type="button" class="w-full rounded-lg text-left hover:bg-on-surface/5" onclick={() => onOpen(entry)}>
              <span class="flex flex-wrap items-center justify-between gap-x-4">
                <span class="flex items-center gap-1.5 text-sm font-semibold">
                  {typeLabel(entry.type, entry.weight)}{entry.durationSeconds ? ` ${durationLabel(entry.durationSeconds)}` : ''} ·
                  <UserDisplay userId={entry.targetUserId} name={entry.targetTag} size="xs" boost={false} />
                </span>
                <span class="text-xs text-on-surface-variant" title={fullDate(entry.createdAt)}>{formatRelative(entry.createdAt)} · {entry.moderatorTag}</span>
              </span>
              <span class="block truncate text-xs text-on-surface-variant">{entry.reason}</span>
            </button>
          </li>
        {/each}
      </ol>
    {/if}
  </div>
</section>
