<!--
  « Pose ta question » : la recherche des statistiques (Ctrl J), sur le modèle de
  la palette Ctrl K. Quand la phrase nomme une mesure, un classement ou une
  période, elle répond par un rapport chiffré et règle la page derrière ; elle
  mène à la vue sinon.
-->
<script lang="ts">
  import { dialogFocus } from '../../actions/dialogFocus';
  import { portal } from '../../actions/portal';
  import Papicon from '../Papicon.svelte';
  import { fetchActivityAnalytics, fetchActivityRankings, searchGuildMembers, type ActivityAnalytics, type ActivityRankings, type AnalyticsQuery } from '../../api';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { channelDetailsModal } from '../../stores/channelDetailsModal.svelte';
  import { dateLocale, m } from '../../i18n';
  import { analyticsFilters as filters, relativeDelta, type PeriodPreset } from './analyticsFilters.svelte';
  import { fmtNumber } from './analyticsFormat';
  import { parseStatQuery, searchViews, titleWords, type StatMetric, type StatView } from './statsSearch';

  const { views, onopen }: { views: StatView[]; onopen: (id: string) => void } = $props();

  interface Row {
    id: string;
    group: string;
    label: string;
    desc: string;
    value?: string;
    icon: string;
    run: () => void;
  }

  let open = $state(false);
  let query = $state('');
  let selected = $state(0);
  let answers = $state<Row[]>([]);
  let people = $state<Row[]>([]);
  let inputEl = $state<HTMLInputElement>();

  const parsed = $derived(parseStatQuery(query, titleWords(views)));
  /** La période demandée, ramenée à ce que l'offre permet. */
  const period = $derived.by<PeriodPreset>(() => {
    const wanted = parsed.period ?? (filters.period === 'custom' ? '30' : filters.period);
    return filters.limitDays && Number(wanted) > filters.limitDays ? (String(filters.limitDays) as PeriodPreset) : wanted;
  });
  const periodLabel = $derived(
    { '1': m.an_period_24h(), '7': m.an_period_7d(), '30': m.an_period_30d(), '90': m.an_period_90d(), '365': m.an_period_365d(), custom: m.an_period_custom() }[period],
  );

  const metricLabel = (metric: StatMetric) =>
    ({
      messages: m.anx_kpi_messages(), voiceMinutes: m.anx_alert_m_voice(), activeMembers: m.anx_kpi_active_members(),
      joined: m.anx_live_joins(), left: m.anx_growth_left(), netJoins: m.anx_metric_net_joins(),
    })[metric];

  const minutes = (value: number) => (value >= 60 ? m.anx_unit_hours({ count: Math.round(value / 60) }) : m.anx_unit_minutes({ count: value }));

  const found = $derived.by<Row[]>(() => {
    const asked = query.trim();
    const list = asked ? searchViews(asked, views) : views.filter((v) => ['messages', 'members', 'growth', 'heatmap'].includes(v.id));
    return list.map((v) => ({
      id: `view-${v.id}`,
      group: asked ? m.anx_ask_views() : m.anx_ask_examples(),
      label: v.title,
      desc: v.section,
      icon: 'bar-chart-2',
      run: () => {
        if (parsed.period) filters.setPeriod(period);
        close();
        onopen(v.id);
      },
    }));
  });

  const rows = $derived([...answers, ...found, ...people]);

  function show() {
    query = '';
    selected = 0;
    open = true;
    // Après la prise de focus de la fenêtre, comme la palette Ctrl K.
    setTimeout(() => inputEl?.focus(), 50);
  }
  const close = () => (open = false);

  const viewOf: Record<StatMetric, string> = {
    messages: 'messages', voiceMinutes: 'voice', activeMembers: 'members', joined: 'growth', left: 'growth', netJoins: 'growth',
  };
  /** Les vues dont on sait faire un rapport, avec la mesure qu'elles montrent. */
  const reportable: Record<string, StatMetric> = { overview: 'messages', messages: 'messages', voice: 'voiceMinutes', members: 'activeMembers', growth: 'netJoins' };

  /** Le rapport en lignes : le chiffre demandé, son détail, les classements, puis le reste. */
  function report(metric: StatMetric, activity: ActivityAnalytics | null, rankings: ActivityRankings[], label: string, view: string): Row[] {
    const head: Row[] = [];
    const rest: Row[] = [];
    const goView = () => {
      close();
      onopen(view);
    };
    const row = (group: string, id: string, title: string, desc: string, value: string, icon = 'trending-up'): Row =>
      ({ id, group, label: title, desc, value, icon, run: goView });
    const format = (key: StatMetric, value: number) => (key === 'voiceMinutes' ? minutes(value) : fmtNumber(value));

    if (activity) {
      const k = activity.kpis;
      const kpi = (group: string, key: StatMetric): Row => {
        if (key === 'joined' || key === 'left') return row(group, `kpi-${key}`, metricLabel(key), label, fmtNumber(k[key]));
        const { value, previous } = k[key];
        // Un pourcentage sur un solde, parfois négatif, ne voudrait rien dire.
        const delta = key === 'netJoins' ? null : relativeDelta(value, previous);
        const trend = delta === null ? '' : ` · ${delta > 0 ? '+' : ''}${fmtNumber(Math.round(delta))} %`;
        return row(group, `kpi-${key}`, metricLabel(key), `${m.anx_previous_period({ value: format(key, previous) })}${trend}`, format(key, value));
      };
      head.push(kpi(`${m.anx_ask_answer()} · ${label}`, metric));

      const days = activity.series.map((d) => ({
        date: d.dateKey,
        value: metric === 'netJoins' ? (d.joined ?? 0) - (d.left ?? 0) : (d[metric] ?? 0),
      }));
      const day = (key: string) => new Date(`${key}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
      if (days.length > 1 && (metric !== 'voiceMinutes' || activity.voiceAvailable)) {
        const group = m.anx_ask_details();
        const average = days.reduce((sum, d) => sum + d.value, 0) / days.length;
        const sorted = [...days].sort((x, y) => y.value - x.value);
        const best = sorted[0]!;
        const low = sorted.at(-1)!;
        head.push(
          row(group, 'average', m.anx_ask_average(), metricLabel(metric), format(metric, Math.round(average)), 'bar-chart-2'),
          row(group, 'best', m.anx_ask_best_day(), day(best.date), format(metric, best.value), 'calendar'),
          row(group, 'low', m.anx_ask_low_day(), day(low.date), format(metric, low.value), 'calendar'),
        );
        for (const a of (activity.anomalies ?? []).filter((a) => a.metric === metric).slice(-3)) {
          head.push(row(group, `anomaly-${a.dateKey}`, a.direction === 'up' ? m.anx_ask_unusual_up() : m.anx_ask_unusual_down(),
            `${day(a.dateKey)} · ${m.anx_ask_usual({ value: format(metric, Math.round(a.expected)) })}`, format(metric, a.value), 'alert-triangle'));
        }
      }
      for (const key of ['messages', 'voiceMinutes', 'activeMembers', 'joined', 'left', 'netJoins'] as const) {
        if (key !== metric && (key !== 'voiceMinutes' || activity.voiceAvailable)) rest.push(kpi(m.anx_ask_other(), key));
      }
    }

    const ranked: Row[] = rankings.flatMap((ranking) =>
      ranking.items.map((item, i) => {
        const channel = ranking.dimension === 'channels';
        return {
          id: `top-${ranking.dimension}-${item.id}`,
          group: `${channel ? m.anx_section_channels() : m.an_tab_members()} · ${label}`,
          label: `${i + 1}. ${channel ? `#${item.name ?? item.id}` : (item.name ?? item.id)}`,
          desc: m.anx_ask_share({ share: fmtNumber(Math.round((item.value / Math.max(1, ranking.total)) * 100)) }),
          value: ranking.metric === 'voice' ? minutes(item.value) : fmtNumber(item.value),
          icon: channel ? 'hash' : 'user',
          run: () => {
            close();
            if (channel) channelDetailsModal.show(item.id, item.name);
            else if (memberCaseModal.canOpen) void memberCaseModal.show(item.id, item.name ?? item.id);
          },
        };
      }),
    );
    // « Qui parle le plus » : le classement est la réponse, il ouvre le rapport.
    return parsed.top ? [...ranked, ...head, ...rest] : [...head, ...ranked, ...rest];
  }

  // Les chiffres arrivent après un court répit : on ne requête pas à chaque lettre.
  $effect(() => {
    const { metric, top, words, period: asked } = parsed;
    const days = period;
    const label = periodLabel;
    answers = [];
    people = [];
    if (!open || !query.trim()) return;
    let stale = false;
    const timer = setTimeout(async () => {
      // La période demandée remplace celle des filtres ; les autres filtres de la page restent.
      const scope: AnalyticsQuery = asked ? { ...filters.query, startDate: undefined, endDate: undefined, period: Number(days) } : filters.query;
      const best = found[0]?.id.replace(/^view-/, '');
      const measure = metric ?? (top ? 'messages' : best ? reportable[best] : asked ? 'messages' : undefined);
      const view = top ?? (metric ? viewOf[metric] : best);
      // La page se règle toute seule : fermer la fenêtre suffit pour voir la réponse.
      if (asked) filters.setPeriod(days);
      if (view) onopen(view);
      try {
        if (measure) {
          const rankBy = measure === 'voiceMinutes' ? 'voice' : 'messages';
          const dimensions = ['joined', 'left', 'netJoins'].includes(measure) ? [] : top ? [top] : (['members', 'channels'] as const);
          // Un classement refusé (offre, droits) ne prive pas du reste du rapport.
          const [activity, ...rankings] = await Promise.all([
            fetchActivityAnalytics(scope).catch(() => null),
            ...dimensions.map((d) => fetchActivityRankings(scope, rankBy, d, top ? 10 : 3).catch(() => null)),
          ]);
          if (stale) return;
          answers = report(measure, activity, rankings.filter((r) => r !== null), label, view ?? viewOf[measure]);
          selected = 0;
        }
        // Un mot qui ne désigne aucune vue peut être le pseudo d'un membre.
        // Le pseudo se cherche tel qu'il a été tapé, sans correction.
        const name = words.length ? query.trim().split(/\s+/).at(-1) : undefined;
        if (!measure && name && name.length >= 3 && memberCaseModal.canOpen && found.length === 0) {
          const members = await searchGuildMembers(name, 4);
          if (stale) return;
          people = members.map((member) => ({
            id: `member-${member.id}`,
            group: m.an_tab_members(),
            label: member.displayName,
            desc: `@${member.username}`,
            icon: 'user',
            run: () => {
              close();
              void memberCaseModal.show(member.id, member.displayName);
            },
          }));
        }
      } catch {
        // Sans chiffres, les vues trouvées restent proposées.
      }
    }, 600);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length) selected = (selected + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      rows[selected]?.run();
    }
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'j') {
      event.preventDefault();
      if (open) close();
      else show();
    }
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<button type="button" class="btn btn-tonal" onclick={show} aria-haspopup="dialog" aria-keyshortcuts="Control+J">
  <Papicon icon="Search" size={14} />
  <span class="truncate max-sm:sr-only">{m.anx_ask()}</span>
  <span class="hidden 2xl:inline-flex"><kbd class="kbd-key">Ctrl J</kbd></span>
</button>

{#if open}
  <div
    class="command-palette layer-command fixed inset-0 flex items-start justify-center pt-[15vh] px-4"
    use:portal
    use:dialogFocus={{}}
    role="dialog"
    aria-modal="true"
    aria-label={m.anx_ask()}
    tabindex="-1"
    onkeydown={(e) => { if (e.key === 'Escape') close(); }}
  >
    <button type="button" class="absolute inset-0 bg-black/40 border-none cursor-default w-full h-full p-0" onclick={close} aria-label={m.common_close()}></button>

    <div class="command-palette__panel tafac-panel relative z-10 w-full max-w-xl overflow-hidden" role="document">
      <div class="flex items-center gap-2 p-3">
        <label class="flex flex-1 min-w-0 items-center gap-2.5 rounded-full bg-surface-container pl-4 focus-within:ring-2 focus-within:ring-primary/60">
          <Papicon icon="Search" size={16} class="text-on-surface-variant shrink-0" />
          <input
            bind:this={inputEl}
            aria-label={m.anx_ask()}
            bind:value={query}
            oninput={() => (selected = 0)}
            onkeydown={onKeydown}
            type="text"
            placeholder={m.anx_ask_ph()}
            class="min-h-11 flex-1 min-w-0 rounded-r-full bg-transparent pr-4 text-sm text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none!"
          />
        </label>
        <button type="button" class="kbd-key hidden sm:inline-flex cursor-pointer" onclick={close} aria-label={m.common_close()}>Esc</button>
      </div>

      <div class="max-h-[65vh] overflow-y-auto pb-1.5">
        {#if query.trim() && rows.length === 0}
          <p class="px-4 pt-2 pb-1 text-sm text-on-surface-variant">{m.anx_ask_none({ query: query.trim() })}</p>
        {/if}
        {#each rows as row, i (row.id)}
          {#if row.group !== rows[i - 1]?.group}
            <p class="px-4 py-1.5 text-xs font-semibold text-on-surface-variant">{row.group}</p>
          {/if}
          <div class="px-1.5">
            <button type="button" class="pick-row" data-selected={i === selected} onclick={row.run} onmouseenter={() => (selected = i)}>
              <span class="icon-disc" aria-hidden="true"><Papicon icon={row.icon} size={15} /></span>
              <span class="flex-1 min-w-0">
                <span class="pick-row__label truncate">{row.label}</span>
                <span class="pick-row__desc truncate">{row.desc}</span>
              </span>
              {#if row.value}<span class="text-base font-semibold tabular-nums text-on-surface">{row.value}</span>{/if}
              {#if i === selected}<kbd class="kbd-key hidden sm:inline-flex">↵</kbd>{/if}
            </button>
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}
