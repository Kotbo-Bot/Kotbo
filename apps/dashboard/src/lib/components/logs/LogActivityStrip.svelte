<!--
  Bande d'activité : le total de la période, le menu pour la changer et une case
  par jour (ou semaine, ou mois selon la durée). La case choisie filtre la liste.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { m, dateLocale } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import LogPopover from './LogPopover.svelte';
  import LogPeriodPicker from './LogPeriodPicker.svelte';
  import { isPhone } from '../../stores/media.svelte';
  import { dayKey } from '../../logs/logsView';
  import type { LogActivityData } from '../../logs/logsData';
  import type { LogBucket, LogFeedSource, LogPeriod, LogPeriodKey } from '../../logs/types';

  let {
    period,
    activity,
    selected,
    unitSource,
    loading = false,
    onperiod,
    onselect,
    extra,
  }: {
    period: LogPeriod;
    activity: LogActivityData | null;
    selected: string | null;
    unitSource: LogFeedSource;
    loading?: boolean;
    onperiod: (period: LogPeriod) => void;
    onselect: (key: string | null) => void;
    /** Posé entre le total et la période (le choix de vue, sur téléphone). */
    extra?: Snippet;
  } = $props();

  let menuOpen = $state(false);
  let rangeMode = $state(false);
  let strip = $state<HTMLDivElement>();
  // Écran étroit : la bande déborde, on la cale sur les jours les plus récents.
  $effect(() => {
    if (strip && activity?.buckets.length) strip.scrollLeft = strip.scrollWidth;
  });
  $effect(() => {
    if (!menuOpen) rangeMode = false;
  });

  const buckets = $derived(activity?.buckets ?? []);
  const granularity = $derived(activity?.granularity ?? 'day');
  const max = $derived(Math.max(1, ...buckets.map((b) => b.count)));
  const selectedIndex = $derived(selected ? buckets.findIndex((b) => b.key === selected) : -1);
  const peak = $derived(buckets.find((b) => b.key === activity?.peakKey) ?? null);

  const fmt = (options: Intl.DateTimeFormatOptions, date: Date) => new Intl.DateTimeFormat(dateLocale(), options).format(date);
  const todayKey = dayKey(new Date());

  function bucketLabel(b: LogBucket): string {
    // Sept cases tiennent sur un téléphone avec leur nom ; au-delà, le numéro seul.
    if ($isPhone && buckets.length > 8) return fmt({ day: 'numeric' }, b.from);
    if (granularity === 'day') return b.key === todayKey ? m.lgj_today_short() : fmt({ weekday: 'short', day: 'numeric' }, b.from);
    if (granularity === 'week') return fmt({ day: 'numeric', month: 'short' }, b.from);
    return fmt({ month: 'long' }, b.from);
  }

  function bucketTip(b: LogBucket): string {
    const count = unitCount(b.count);
    const when =
      granularity === 'day'
        ? fmt({ weekday: 'long', day: 'numeric', month: 'long' }, b.from)
        : granularity === 'week'
          ? m.lgj_week_of({ from: fmt({ day: 'numeric', month: 'short' }, b.from), to: fmt({ day: 'numeric', month: 'short' }, new Date(b.to.getTime() - 1)) })
          : fmt({ month: 'long', year: 'numeric' }, b.from);
    return `${when} : ${count}${b.topModule && b.count > 0 ? ` · ${m.lgj_mostly({ module: b.topModule })}` : ''}`;
  }

  function unitLabel(n: number): string {
    if (unitSource === 'staff') return n === 1 ? m.lgj_unit_action_one() : m.lgj_unit_action_many();
    return n === 1 ? m.lgj_unit_event_one() : m.lgj_unit_event_many();
  }
  const unitCount = (n: number) => `${n} ${unitLabel(n)}`;

  const PERIODS: Array<{ key: Exclude<LogPeriodKey, 'custom'>; label: () => string; sub: () => string }> = [
    { key: '7', label: () => m.lgj_period_7(), sub: () => m.lgj_per_day() },
    { key: '30', label: () => m.lgj_period_30(), sub: () => m.lgj_per_week() },
    { key: '90', label: () => m.lgj_period_90(), sub: () => m.lgj_per_week() },
  ];

  const shortDay = (key: string) => {
    const d = new Date(`${key}T00:00:00`);
    return fmt({ day: 'numeric', month: 'short' }, d);
  };
  const periodLabel = $derived(
    period.key === 'custom' && period.from && period.to
      ? `${shortDay(period.from)} → ${shortDay(period.to)}`
      : period.key === '7' ? m.lgj_week() : period.key === '30' ? m.lgj_period_30() : m.lgj_period_90(),
  );
  const previousLabel = $derived(
    period.key === 'custom' ? m.lgj_prev_custom() : period.key === '7' ? m.lgj_prev_7() : period.key === '30' ? m.lgj_prev_30() : m.lgj_prev_90(),
  );
  const delta = $derived.by(() => {
    if (!activity || activity.previousTotal <= 0) return null;
    return Math.round(((activity.total - activity.previousTotal) / activity.previousTotal) * 100);
  });
</script>

<section aria-label={m.lgj_activity_label({ period: periodLabel })} class="flex flex-wrap items-center gap-x-5 gap-y-3 max-md:gap-x-2">
  <div class="min-w-40 flex-none max-md:min-w-0 max-md:flex-1 transition-opacity {loading ? 'opacity-50' : ''}" role="status" aria-live="polite">
    {#if activity}
      <p class="flex items-baseline gap-2 max-md:flex-wrap max-md:gap-x-1.5 max-md:gap-y-0">
        <b class="text-2xl font-bold leading-tight tabular-nums text-on-surface">{activity.total}</b>
        <span class="text-xs text-on-surface-variant">{unitLabel(activity.total)}{#if !$isPhone} · {m.lgj_n_people({ n: activity.people })}{/if}</span>
      </p>
      <p class="mt-0.5 text-xs text-on-surface-variant">
        {#if delta !== null}{delta >= 0 ? '+' : ''}{delta} % {previousLabel}{:else}{m.lgj_no_comparison()}{/if}
        {#if !$isPhone && peak && peak.count > 0} · {activity.peakHour !== null ? m.lgj_peak_at({ when: bucketLabel(peak), h: activity.peakHour }) : m.lgj_peak({ when: bucketLabel(peak) })}{/if}
      </p>
    {:else}
      <span class="lgj-skl block" style="width:120px;height:30px;border-radius:8px"></span>
    {/if}
  </div>

  {@render extra?.()}

  <LogPopover bind:open={menuOpen} label={m.lgj_period_menu()} align="start">
    {#snippet trigger({ toggle, open })}
      {#if $isPhone}
        <button type="button" class="inline-flex min-h-11 flex-none items-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-sm font-bold text-on-primary" aria-label={m.lgj_period_change()} aria-haspopup="menu" aria-expanded={open} onclick={toggle}>
          {periodLabel}<Papicon icon="chevron-down" size={16} />
        </button>
      {:else}
      <span class="inline-flex flex-none items-stretch rounded-[1.4rem] border {selected === null ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant bg-surface-container-lowest text-on-surface-variant'}">
        <button
          type="button"
          class="flex min-w-24 flex-col items-center justify-center gap-0.5 rounded-l-[1.4rem] px-4 py-2 max-md:min-h-11 max-md:flex-row max-md:gap-2"
          aria-pressed={selected === null}
          data-tip={m.lgj_all_period_tip()}
          data-tip-pos="start"
          onclick={() => onselect(null)}
        >
          <span class="text-xs font-bold">{periodLabel}</span>
          <b class="text-xl tabular-nums">{activity?.total ?? '–'}</b>
        </button>
        <span class="my-2.5 w-px bg-current opacity-30" aria-hidden="true"></span>
        <button
          type="button"
          class="flex w-9 items-center justify-center rounded-r-[1.4rem]"
          aria-label={m.lgj_period_change()}
          aria-haspopup="menu"
          aria-expanded={open}
          data-tip={m.lgj_period_change()}
          data-tip-pos="b"
          onclick={toggle}
        >
          <Papicon icon="chevron-down" size={16} />
        </button>
      </span>
      {/if}
    {/snippet}
    {#snippet children({ close })}
      {#if rangeMode}
        <LogPeriodPicker
          from={period.from}
          to={period.to}
          oncancel={() => (rangeMode = false)}
          onapply={(r) => {
            onperiod({ key: 'custom', ...r });
            close();
          }}
        />
      {:else}
        <div class="min-w-60">
          {#each PERIODS as p (p.key)}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={period.key === p.key}
              class="lgj-item"
              onclick={() => {
                onperiod({ key: p.key });
                close();
              }}
            >
              <span class="w-3.5 font-extrabold text-primary" aria-hidden="true">{period.key === p.key ? '✓' : ''}</span>
              <span class="flex-1">{p.label()}</span>
              <span class="text-xs text-on-surface-variant">{p.sub()}</span>
            </button>
          {/each}
          <button type="button" role="menuitemradio" aria-checked={period.key === 'custom'} class="lgj-item" onclick={() => (rangeMode = true)}>
            <span class="w-3.5 font-extrabold text-primary" aria-hidden="true">{period.key === 'custom' ? '✓' : ''}</span>
            <span class="flex-1">{m.lgj_period_custom()}</span>
            <span class="text-xs text-on-surface-variant">{period.key === 'custom' ? periodLabel : m.lgj_dates()}</span>
          </button>
        </div>
      {/if}
    {/snippet}
  </LogPopover>

  <div bind:this={strip} class="relative min-w-0 flex-1 basis-[28rem] max-md:basis-full overflow-x-auto transition-opacity {loading ? 'pointer-events-none opacity-50' : ''}" role="group" aria-label={m.lgj_filter_by_bucket()} aria-busy={loading}>
    <div
      class="lgj-seg w-full md:min-w-max !rounded-[1.4rem]"
      style="--n:{Math.max(1, buckets.length)};--i:{Math.max(0, selectedIndex)};grid-template-columns:repeat({Math.max(1, buckets.length)},minmax({$isPhone ? '0' : '3.5rem'},1fr))"
    >
      <span class="lgj-seg__thumb !rounded-[1.1rem]" aria-hidden="true" style={selectedIndex < 0 ? 'opacity:0' : ''}></span>
      {#each buckets as b, i (b.key)}
        {@const on = b.key === selected}
        <button
          type="button"
          class="relative z-[1] flex h-16 flex-col items-center justify-center gap-0.5 rounded-[1.1rem] px-1.5 max-md:min-w-0 max-md:px-0"
          aria-pressed={on}
          aria-label={bucketTip(b)}
          data-tip={bucketTip(b)}
          data-tip-pos={i === 0 ? 'start' : i === buckets.length - 1 ? 'end' : ''}
          onclick={() => onselect(on ? null : b.key)}
        >
          <span class="whitespace-nowrap text-xs max-md:text-2xs {on ? 'font-extrabold text-on-surface' : 'font-semibold text-on-surface-variant'}">{bucketLabel(b)}</span>
          <b class="text-base tabular-nums text-on-surface">{b.count}</b>
          <span class="lgj-gauge"><span style="width:{b.count ? Math.max(8, Math.round((b.count / max) * 100)) : 0}%;background:{on ? 'var(--primary-color)' : 'color-mix(in srgb,var(--primary-color) 45%,var(--surface-container-lowest))'}"></span></span>
        </button>
      {/each}
    </div>
  </div>
</section>
