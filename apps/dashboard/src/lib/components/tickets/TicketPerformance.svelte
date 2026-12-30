<!--
  Performance du support, construite sur Analytics v3 : la période et la
  comparaison à la période d'avant se règlent comme dans Analytics (menu de
  période, bascule de comparaison), puis la carte de courbe v3 (tuiles de
  mesure, courbe, barres ou tableau, lissage, chiffres de la période), l'état
  de la file, le tableau par membre du staff et les classements.
-->
<script lang="ts">
  import { AnalyticsChartCard, type AnalyticsCardMetric } from '@kotbo/ui/analytics';
  import { router } from 'tinro';
  import { Button, Callout, FilterPills, SectionCard, type FilterOption } from '../ui';
  import { MediaQuery } from 'svelte/reactivity';
  import AnalyticsSkeleton from '../analytics/AnalyticsSkeleton.svelte';
  import MetricHero from '../analytics/MetricHero.svelte';
  import MetricTabs, { type MetricTab } from '../analytics/MetricTabs.svelte';
  import { AdaptivePopover } from '@kotbo/ui';
  import BarList from '../analytics/BarList.svelte';
  import { fmtDuration, fmtNumber, fmtPct, shortDate, SERIES } from '../analytics/analyticsFormat';
  import { analyticsFilters, relativeDelta } from '../analytics/analyticsFilters.svelte';
  import { m, dateLocale } from '../../i18n';
  import { fetchTicketStats, type TicketStats } from '../../api';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';

  // L'API calcule sur 7 à 90 jours : les périodes d'Analytics hors de cette plage (24 h, un an, dates libres) ne sont pas proposées.
  type Period = '7' | '30' | '90';
  const initial = analyticsFilters.period;
  let period = $state<Period>(initial === '7' || initial === '90' ? initial : '30');
  let stats = $state<TicketStats | null>(null);
  let loading = $state(true);
  let error = $state('');

  const compare = $derived(analyticsFilters.compare);
  /** Même seuil qu'Analytics : en dessous, une mesure à la fois plutôt que des tuiles empilées. */
  const phone = new MediaQuery('max-width: 639px');

  const periodOptions: FilterOption<Period>[] = $derived([
    { value: '7', label: m.an_period_7d() },
    { value: '30', label: m.an_period_30d() },
    { value: '90', label: m.an_period_90d() },
  ]);
  const periodLabel = $derived(periodOptions.find((option) => option.value === period)?.label ?? '');

  $effect(() => {
    const days = Number(period);
    loading = true;
    error = '';
    fetchTicketStats(days)
      .then((res) => { stats = res; })
      .catch((err) => { error = err instanceof Error ? err.message : m.th_stats_error(); })
      .finally(() => { loading = false; });
  });

  const rangeText = $derived.by(() => {
    if (!stats) return '';
    const fmt = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' });
    return m.tkp2_range({ from: fmt(stats.window.from), to: fmt(stats.window.to) });
  });

  /** Minutes en durée lisible, à l'échelle utile. */
  const duration = (minutes: number | null) => (minutes === null ? '—' : fmtDuration(minutes * 60));
  const rating = (value: number | null) => (value === null ? '—' : `${value.toLocaleString(dateLocale(), { maximumFractionDigits: 1 })}/5`);
  const deltaOf = (value: number | null, previous: number | null) =>
    value === null || previous === null ? null : relativeDelta(value, previous);
  const spark = (values: (number | null)[]) => values.map((value) => value ?? 0);

  // ── Carte de courbe Analytics v3 ──────────────────────
  type MetricId = 'created' | 'closed' | 'firstResponse' | 'resolution' | 'satisfaction';
  let active = $state<MetricId>('created');
  let view = $state('line');

  // Les volumes se lisent mieux en barres, les délais et la note en courbe ; un choix de tableau est gardé.
  $effect(() => {
    const wanted = active === 'created' || active === 'closed' ? 'bar' : 'line';
    if (view !== 'table') view = wanted;
  });

  const metrics: AnalyticsCardMetric[] = $derived(stats ? [
    {
      id: 'created', label: m.th_kpi_created(), value: fmtNumber(stats.volume.created), color: SERIES[0],
      delta: relativeDelta(stats.volume.created, stats.previous.created), spark: stats.daily.current.created,
      values: stats.daily.current.created, previousValues: stats.daily.previous.created,
      format: fmtNumber, aggregate: 'sum', canForecast: false,
    },
    {
      id: 'closed', label: m.th_legend_closed(), value: fmtNumber(stats.volume.closed), color: SERIES[1],
      delta: relativeDelta(stats.volume.closed, stats.previous.closed), spark: stats.daily.current.closed,
      values: stats.daily.current.closed, previousValues: stats.daily.previous.closed,
      format: fmtNumber, aggregate: 'sum', canForecast: false,
    },
    {
      id: 'firstResponse', label: m.th_kpi_first_response(), value: duration(stats.firstResponse.median), color: SERIES[2],
      hint: stats.firstResponse.p90 !== null ? m.th_p90({ time: duration(stats.firstResponse.p90) }) : undefined,
      // Un délai qui monte est une mauvaise nouvelle.
      invert: true, delta: deltaOf(stats.firstResponse.median, stats.previous.firstResponseMedian), spark: spark(stats.daily.current.firstResponse),
      values: stats.daily.current.firstResponse, previousValues: stats.daily.previous.firstResponse,
      format: (value: number) => duration(value), aggregate: 'avg', canForecast: false,
    },
    {
      id: 'resolution', label: m.th_kpi_resolution(), value: duration(stats.resolution.median), color: SERIES[3],
      hint: stats.resolution.p90 !== null ? m.th_p90({ time: duration(stats.resolution.p90) }) : undefined,
      invert: true, delta: deltaOf(stats.resolution.median, stats.previous.resolutionMedian), spark: spark(stats.daily.current.resolution),
      values: stats.daily.current.resolution, previousValues: stats.daily.previous.resolution,
      format: (value: number) => duration(value), aggregate: 'avg', canForecast: false,
    },
    {
      id: 'satisfaction', label: m.th_kpi_csat(), value: rating(stats.satisfaction.average), color: SERIES[4],
      hint: m.th_kpi_csat_count({ count: stats.satisfaction.count }),
      delta: deltaOf(stats.satisfaction.average, stats.previous.satisfaction), spark: spark(stats.daily.current.satisfaction),
      values: stats.daily.current.satisfaction, previousValues: stats.daily.previous.satisfaction,
      format: rating, aggregate: 'avg', canForecast: false,
    },
  ] : []);

  // ── Chiffres de la file, sans courbe ──────────────────
  const queueTiles: MetricTab[] = $derived(stats ? [
    {
      id: 'sla', label: m.th_kpi_sla(), value: stats.sla.configured ? (stats.sla.firstResponseMet ?? stats.sla.resolutionMet) === null ? '—' : fmtPct(stats.sla.firstResponseMet ?? stats.sla.resolutionMet ?? 0) : '—',
      hint: stats.sla.configured
        ? m.th_kpi_sla_hint({ first: stats.sla.firstResponseMet === null ? '—' : fmtPct(stats.sla.firstResponseMet), resolution: stats.sla.resolutionMet === null ? '—' : fmtPct(stats.sla.resolutionMet) })
        : m.th_kpi_sla_none(),
    },
    { id: 'active', label: m.th_kpi_backlog(), value: fmtNumber(stats.backlog.active) },
    { id: 'unassigned', label: m.th_view_unassigned(), value: fmtNumber(stats.backlog.unassigned) },
    { id: 'waiting', label: m.th_view_waiting(), value: fmtNumber(stats.backlog.waitingStaff) },
    { id: 'breached', label: m.th_view_breached(), value: fmtNumber(stats.backlog.breached) },
    {
      id: 'unanswered', label: m.th_kpi_unanswered(), value: fmtNumber(stats.unanswered.tickets),
      hint: m.th_kpi_unanswered_hint({ count: stats.unanswered.reminders }),
    },
    {
      id: 'oldest', label: m.th_kpi_oldest(),
      value: stats.backlog.oldestActiveAt ? duration((Date.now() - new Date(stats.backlog.oldestActiveAt).getTime()) / 60_000) : '—',
    },
  ] : []);

  /** « Voir la file » ouvre l'onglet Tickets sur la vue qui pose problème. */
  function openQueue() {
    if (!stats) return;
    const view = stats.backlog.unassigned > 0 ? 'unassigned' : 'waiting_staff';
    router.goto(`/tickets?view=${view}`);
  }

  // ── Tableau du staff ──────────────────────────────────
  type SortKey = 'handled' | 'closed' | 'firstResponse' | 'resolution' | 'rating' | 'openNow' | 'unanswered';
  let sort = $state<SortKey>('handled');
  const sortValue = (agent: TicketStats['agents'][number], key: SortKey): number => {
    switch (key) {
      case 'firstResponse': return -(agent.firstResponse.median ?? Number.POSITIVE_INFINITY);
      case 'resolution': return -(agent.resolution.median ?? Number.POSITIVE_INFINITY);
      case 'rating': return agent.rating ?? -1;
      default: return agent[key];
    }
  };
  const agents = $derived([...(stats?.agents ?? [])].sort((a, b) => sortValue(b, sort) - sortValue(a, sort)));
  const maxHandled = $derived(Math.max(1, ...(stats?.agents.map((agent) => agent.handled) ?? [1])));

  const columns: Array<{ key: SortKey; label: () => string }> = [
    { key: 'handled', label: () => m.th_col_handled() },
    { key: 'closed', label: () => m.th_col_closed() },
    { key: 'firstResponse', label: () => m.th_col_first_response() },
    { key: 'resolution', label: () => m.th_col_resolution() },
    { key: 'rating', label: () => m.th_col_csat() },
    { key: 'openNow', label: () => m.th_col_open() },
    { key: 'unanswered', label: () => m.th_col_unanswered() },
  ];
</script>

<div class="flex flex-col gap-4">
  <!-- La barre de contrôles d'Analytics : un menu de période, la comparaison, puis la plage couverte. -->
  <div class="flex flex-wrap items-center gap-3">
    <AdaptivePopover label={periodLabel} align="start">
      {#snippet children()}
        <div class="flex flex-col gap-3 p-1">
          <FilterPills label={m.th_period()} options={periodOptions} value={period} onchange={(value) => (period = value)} />
          <Button
            size="sm"
            variant={compare ? 'primary' : 'secondary'}
            icon="GitCompare"
            aria-pressed={compare}
            onclick={() => analyticsFilters.toggleCompare()}
          >
            {m.th_compare_previous()}
          </Button>
        </div>
      {/snippet}
    </AdaptivePopover>
    {#if rangeText}<span class="text-body-sm text-on-surface-variant">{rangeText}</span>{/if}
  </div>

  {#if loading && !stats}
    <AnalyticsSkeleton />
  {:else if error && !stats}
    <Callout variant="danger">{error}</Callout>
  {:else if stats}
    <div class="perf flex flex-col gap-4" class:opacity-60={loading}>
      {#if stats.backlog.unassigned > 0 || stats.backlog.waitingStaff > 0}
        <Callout variant="warning" title={m.tkp2_todo_title()}>
          {m.tkp2_todo_text({ unassigned: stats.backlog.unassigned, waiting: stats.backlog.waitingStaff, breached: stats.backlog.breached })}
          {#snippet actions()}
            <Button size="sm" variant="primary" onclick={openQueue}>{m.tkp2_see_queue()}</Button>
          {/snippet}
        </Callout>
      {/if}

      <!-- La carte de courbe est déjà une carte : pas de seconde carte autour. -->
      <div class="perf-chart" class:perf-chart--phone={phone.current}>
        {#if phone.current}
          <MetricHero
            metrics={metrics.map((item) => ({ id: item.id, label: item.label, value: item.value, delta: item.delta, invert: item.invert, previous: item.previous }))}
            active={active}
            onchange={(id) => (active = id as MetricId)}
            days={Number(period)}
            {compare}
            label={m.anx_metrics_label()}
          />
        {/if}
        <AnalyticsChartCard
          views={[]}
          smoothable={false}
          {metrics}
          bind:active
          bind:view
          labels={stats.daily.dates.map((d) => shortDate(d))}
          {compare}
          onToggleCompare={() => analyticsFilters.toggleCompare()}
          storageKey="kotbo.tickets.performance.chart"
          busy={loading}
        />
      </div>

      <section class="flex flex-col gap-2" aria-labelledby="perf-live">
        <div>
          <h2 id="perf-live" class="text-title-sm font-semibold text-on-surface">{m.tkp2_live_title()}</h2>
          <p class="text-body-sm text-on-surface-variant">{m.tkp2_live_desc()}</p>
        </div>
        <MetricTabs metrics={queueTiles} active="" onchange={() => {}} label={m.th_kpi_backlog()} interactive={false} />
      </section>

      <SectionCard title={m.th_agents_title()} description={m.th_agents_desc()} flush>
        {#if agents.length === 0}
          <p class="px-5 py-6 text-body-sm text-on-surface-variant">{m.th_agents_empty_desc()}</p>
        {:else}
          <div class="table-wrap perf-staff-wrap">
            <table aria-label={m.th_agents_title()} class="data-table perf-staff" data-mobile-table="own">
              <thead>
                <tr>
                  <th scope="col">{m.th_col_agent()}</th>
                  {#each columns as column (column.key)}
                    <th scope="col" class="num" aria-sort={sort === column.key ? 'descending' : undefined}>
                      <button type="button" class="th-sort" onclick={() => (sort = column.key)}>{column.label()}</button>
                    </th>
                  {/each}
                </tr>
              </thead>
              <tbody>
                {#each agents as agent (agent.userId)}
                  <tr>
                    <th scope="row">
                      <!-- La fiche de l'agent, pour qui a accès à « Membres » ; son nom seul sinon. -->
                      {#if memberCaseModal.canOpen}
                        <button type="button" class="agent-name agent-name--link" onclick={() => memberCaseModal.show(agent.userId, agent.name)}>{agent.name}</button>
                      {:else}
                        <span class="agent-name">{agent.name}</span>
                      {/if}
                      <span class="agent-bar" aria-hidden="true"><span style="width: {Math.max(2, (agent.handled / maxHandled) * 100)}%;"></span></span>
                    </th>
                    <td class="num" data-label={m.th_col_handled()}>{fmtNumber(agent.handled)}</td>
                    <td class="num" data-label={m.th_col_closed()}>{fmtNumber(agent.closed)}</td>
                    <td class="num" data-label={m.th_col_first_response()}>{duration(agent.firstResponse.median)}</td>
                    <td class="num" data-label={m.th_col_resolution()}>{duration(agent.resolution.median)}</td>
                    <td class="num {agent.rating !== null && agent.rating < 3.5 ? 'text-warning' : ''}" data-label={m.th_col_csat()}>
                      {rating(agent.rating)}{#if agent.ratings} <span class="text-on-surface-variant">· {agent.ratings}</span>{/if}
                    </td>
                    <td class="num" data-label={m.th_col_open()}>{fmtNumber(agent.openNow)}</td>
                    <td class="num {agent.unanswered > 0 ? 'text-warning' : ''}" data-label={m.th_col_unanswered()}>{fmtNumber(agent.unanswered)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </SectionCard>

      <div class="grid gap-4 lg:grid-cols-3">
        <SectionCard title={m.th_by_type()}>
          <BarList
            items={stats.byType.map((type) => ({ id: type.label, label: type.label, value: type.count, sub: type.resolution.median !== null ? m.th_type_resolution({ time: duration(type.resolution.median) }) : undefined }))}
            empty={m.th_none()}
          />
        </SectionCard>
        <SectionCard title={m.th_by_tag()}>
          <BarList items={stats.byTag.map((tag) => ({ id: tag.tag, label: `#${tag.tag}`, value: tag.count }))} color={SERIES[1]} empty={m.th_by_tag_empty()} />
        </SectionCard>
        <SectionCard title={m.th_csat_title()}>
          <BarList
            items={[5, 4, 3, 2, 1].map((score) => ({ id: String(score), label: `${score} ★`, value: stats!.satisfaction.distribution[score - 1] ?? 0 }))}
            color={SERIES[4]}
            empty={m.th_none()}
          />
        </SectionCard>
      </div>
    </div>
  {/if}
</div>

<style>
  /* Téléphone : chaque membre est un bloc de deux colonnes, sans les libellés empilés qui laissaient du vide. */
  @media (max-width: 767px) {
    .perf-staff {
      min-width: 0 !important;
    }
    .perf-staff thead {
      display: none;
    }
    .perf-staff,
    .perf-staff tbody {
      display: block;
    }
    .perf-staff tbody tr {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 0.875rem 0.75rem;
      padding: 1rem;
      border-top: 1px solid var(--color-outline-variant);
    }
    .perf-staff tbody tr:first-child {
      border-top: 0;
    }
    /* Le tableau n'a plus de cadre propre : la carte du dessus suffit. */
    .perf-staff-wrap {
      border: 0 !important;
      border-radius: 0 !important;
      background: none !important;
      overflow: visible !important;
      max-height: none !important;
    }
    .perf-staff.perf-staff th[scope='row'] {
      grid-column: 1 / -1;
      padding: 0;
      border: 0;
      font-size: 1rem;
    }
    .perf-staff.perf-staff td {
      font-size: 1rem;
      font-weight: 600;
    }
    .perf-staff.perf-staff td {
      padding: 0;
      border: 0;
      text-align: left;
    }
    .perf-staff td::before {
      content: attr(data-label);
      display: block;
      margin-bottom: 0.125rem;
      font-size: 0.75rem;
      font-weight: 400;
      color: var(--color-on-surface-variant);
    }
  }
  .perf-chart {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  /* Le sélecteur de mesures du téléphone remplace les tuiles de la carte. */
  .perf-chart--phone :global(.metric-tabs) {
    display: none !important;
  }
  .perf {
    /* Même entrée discrète que les autres pages d'Analytics. */
    animation: perf-in 220ms ease-out both;
  }

  @keyframes perf-in {
    from {
      opacity: 0;
      transform: translateY(4px);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .perf {
      animation: none;
    }
  }

  .table-wrap {
    max-height: 30rem;
    overflow: auto;
  }

  .data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8125rem;
  }

  .data-table th,
  .data-table td {
    padding: 0.5rem 1rem;
    text-align: left;
    border-bottom: 1px solid var(--color-outline-variant);
    white-space: nowrap;
    vertical-align: middle;
  }

  .data-table thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--color-surface-container-low);
    font-weight: 500;
    font-size: 0.75rem;
    color: var(--color-on-surface-variant);
  }

  .data-table .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .data-table tbody tr:hover {
    background: var(--color-surface-container-low);
  }

  .th-sort {
    font: inherit;
    color: inherit;
  }

  .th-sort:hover {
    color: var(--color-on-surface);
  }

  .agent-name {
    display: block;
    font-weight: 500;
    color: var(--color-on-surface);
  }

  .agent-name--link {
    text-align: left;
  }

  .agent-name--link:hover {
    text-decoration: underline;
  }

  .agent-bar {
    display: block;
    width: 8rem;
    height: 3px;
    margin-top: 0.3rem;
    border-radius: 999px;
    background: var(--color-surface-container-high);
    overflow: hidden;
  }

  .agent-bar span {
    display: block;
    height: 100%;
    background: var(--series-1);
  }
</style>
