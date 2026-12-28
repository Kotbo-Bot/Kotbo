<!--
  Le mini rapport d'une question : le grand chiffre, sa courbe, quelques repères
  et les classements. Le fermer, d'une façon ou d'une autre, mène à la statistique.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { Button, Callout, Modal, Segmented } from '../ui';
  import { channelDetailsModal } from '../../stores/channelDetailsModal.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { alertDraft } from '../../stores/alertDraft.svelte';
  import { shareAnalyticsReport } from '../../api';
  import SearchableSelect from '../SearchableSelect.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { dateLocale, getLocale, m } from '../../i18n';
  import AnalyticsSkeleton from './AnalyticsSkeleton.svelte';
  import TrendChart from './TrendChart.svelte';
  import { analyticsFilters as filters, type PeriodPreset } from './analyticsFilters.svelte';
  import { buildReport, type ReportItem, type StatReport } from './statReport';
  import { buildAiDigest } from './aiDigest';
  import { fetchAiReport, type AiReportText } from '../../api/ai';
  import { reportToText } from './reportText';
  import type { StatQuery, StatView } from './statsSearch';

  const {
    question,
    view,
    parsed,
    recognized,
    views,
    channel = null,
    member = null,
    onask,
    onalert,
    pinned,
    onpin,
    onclose,
  }: {
    question: string;
    view: StatView;
    parsed: StatQuery;
    /** Faux quand la phrase n'a rien désigné : on le dit et on montre l'aperçu. */
    recognized: boolean;
    views: StatView[];
    /** Ouvre le rapport d'une vue qui prolonge la question. */
    /** Le salon et le membre que la phrase nomme : ils restreignent le rapport sans toucher aux filtres de la page. */
    channel?: { id: string; name: string } | null;
    member?: { id: string; name: string } | null;
    onask: (viewId: string) => void;
    /** Mène au formulaire des alertes, déjà prérempli. */
    onalert: () => void;
    pinned: boolean;
    onpin: () => void;
    onclose: () => void;
  } = $props();

  let open = $state(true);
  let report = $state<StatReport | null>(null);
  let error = $state('');

  /** Vues dont les chiffres ne dépendent pas de la période : pas de choix à proposer. */
  const FIXED = ['weekly', 'pulse', 'ghosts', 'server-tags', 'alerts', 'reports'];

  // La période demandée règle la page, dans les limites de l'offre : fermer suffit pour la retrouver.
  untrack(() => {
    // Une période précise (« en janvier ») passe par la période libre, que l'offre gratuite n'a pas.
    if (parsed.range && !filters.limitDays) {
      filters.customStart = parsed.range.start;
      filters.customEnd = parsed.range.end;
      filters.applyCustom();
      filters.setPeriod('custom');
      return;
    }
    const wanted = parsed.period;
    if (!wanted) return;
    filters.setPeriod(filters.limitDays && Number(wanted) > filters.limitDays ? (String(filters.limitDays) as PeriodPreset) : wanted);
  });

  const periods = $derived(
    ([['1', m.an_period_24h()], ['7', m.an_period_7d()], ['30', m.an_period_30d()], ['90', m.an_period_90d()], ['365', m.an_period_365d()]] as const)
      .filter(([value]) => !filters.limitDays || Number(value) <= filters.limitDays)
      .map(([value, label]) => ({ value: value as PeriodPreset, label })),
  );

  $effect(() => {
    const request = { view: view.id, parsed, query: { ...filters.query, ...(channel ? { channel: channel.id } : {}), ...(member ? { userId: member.id } : {}) }, days: filters.days };
    let stale = false;
    report = null;
    error = '';
    untrack(() => buildReport(request))
      .then((res) => {
        if (!stale) report = res;
      })
      .catch((e) => {
        if (!stale) error = errorMessage(e) || m.an_error_generic();
      });
    return () => {
      stale = true;
    };
  });

  /** Le commentaire de l'IA arrive après les chiffres : ils restent lisibles sans lui. */
  let ai = $state<AiReportText | null>(null);
  let aiState = $state<'idle' | 'loading' | 'failed'>('idle');
  let aiError = $state('');

  $effect(() => {
    const data = report;
    ai = null;
    aiState = 'idle';
    if (!data?.headline && !data?.facts.length) return;
    let stale = false;
    aiState = 'loading';
    untrack(async () => {
      const { digest, restore } = buildAiDigest(question, data, member ? [member.name] : []);
      const { report: text } = await fetchAiReport(digest.slice(0, 8000), getLocale());
      return text && { summary: restore(text.summary), causes: text.causes.map(restore), actions: text.actions.map(restore) };
    })
      .then((res) => {
        if (stale) return;
        ai = res;
        aiState = 'idle';
      })
      .catch((e) => {
        if (stale) return;
        aiError = errorMessage(e) || m.common_error();
        aiState = 'failed';
      });
    return () => {
      stale = true;
    };
  });

  const aiSections = $derived(ai ? [{ title: m.anx_ai_causes(), lines: ai.causes }, { title: m.anx_ai_actions(), lines: ai.actions }].filter((s) => s.lines.length) : []);

  function close() {
    open = false;
    onclose();
  }

  function openItem({ open: target }: ReportItem) {
    if (!target) return;
    close();
    if (target.kind === 'channel') channelDetailsModal.show(target.id, target.name);
    else void memberCaseModal.show(target.id, target.name ?? target.id);
  }

  const next = $derived((report?.next ?? []).flatMap((id) => views.find((v) => v.id === id) ?? []));

  let body = $state<HTMLDivElement | null>(null);
  let sharing = $state(false);
  let target = $state('');
  let sending = $state(false);

  function summary(data: StatReport) {
    const base = reportToText(question, data, [...(channel ? [`<#${channel.id}>`] : []), ...(member ? [`<@${member.id}>`] : [])]);
    if (!ai) return base;
    return [base, '', `${m.anx_ai_title()} :`, ai.summary, ...aiSections.flatMap((s) => ['', `${s.title} :`, ...s.lines.map((line) => `- ${line}`)])].join('\n').slice(0, 8000);
  }

  /** La courbe affichée, sur un fond plein avec sa question et son grand chiffre ; `null` sans courbe. */
  function chartImage(): HTMLCanvasElement | null {
    const source = body?.querySelector('canvas');
    if (!report?.chart || !source?.width) return null;
    const scale = source.width / source.clientWidth || 1;
    const pad = 16 * scale;
    const head = 56 * scale;
    const canvas = document.createElement('canvas');
    canvas.width = source.width + pad * 2;
    canvas.height = source.height + head + pad * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const css = getComputedStyle(document.documentElement);
    ctx.fillStyle = css.getPropertyValue('--color-surface-container-lowest').trim() || '#101a30';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = css.getPropertyValue('--color-on-surface').trim() || '#f4f7fc';
    ctx.textBaseline = 'top';
    ctx.font = `600 ${16 * scale}px system-ui, sans-serif`;
    ctx.fillText(question, pad, pad, source.width);
    ctx.font = `${13 * scale}px system-ui, sans-serif`;
    ctx.fillText(report.headline ? `${report.headline.label} : ${report.headline.value}` : report.chart.label, pad, pad + 26 * scale, source.width);
    ctx.drawImage(source, pad, pad + head);
    return canvas;
  }

  // Deux boutons : Discord ignore le texte dès que le presse-papiers contient aussi une image.
  async function copy(write: () => Promise<void>, done: () => string) {
    try {
      await write();
      toast.success(done());
    } catch {
      toast.error(m.common_error());
    }
  }

  function copySummary() {
    if (report) void copy(() => navigator.clipboard.writeText(summary(report!)), m.anx_ask_copied);
  }

  function copyImage() {
    const image = chartImage();
    if (!image) return void toast.error(m.common_error());
    // La promesse passe telle quelle à ClipboardItem : Safari refuse une écriture différée.
    const png = new Promise<Blob>((resolve, reject) => image.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), 'image/png'));
    void copy(() => navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]), m.anx_ask_image_copied);
  }

  async function send() {
    if (!report || !target || sending) return;
    sending = true;
    try {
      const sent = await shareAnalyticsReport(target, summary(report), chartImage()?.toDataURL('image/png'));
      if (!sent) throw new Error(m.common_error());
      toast.success(m.anx_ask_sent());
      sharing = false;
    } catch (e) {
      toast.error(errorMessage(e) || m.common_error());
    } finally {
      sending = false;
    }
  }

  const when = (stamp: string) => new Date(stamp).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });

  const ALERT_METRIC = () => ({ messages: m.anx_metric_messages(), activeMembers: m.anx_alert_m_active(), voiceMinutes: m.anx_alert_m_voice(), joins: m.anx_live_joins(), leaves: m.anx_growth_left(), netJoins: m.anx_metric_net_joins(), sanctions: m.anx_fact_sanctions(), unansweredRate: m.anx_resp_unanswered() } as Record<string, string>);
  const ALERT_CONDITION = () => ({ drop_pct: m.anx_alert_c_drop(), rise_pct: m.anx_alert_c_rise(), above: m.anx_alert_c_above(), below: m.anx_alert_c_below() } as Record<string, string>);
  const ALERT_WINDOW = () => ({ hour: m.anx_alert_w_hour(), day: m.anx_alert_w_day(), week: m.anx_alert_w_week() } as Record<string, string>);

  /** La règle que la question décrit, si l'offre et les droits permettent d'en créer. */
  const alertRule = $derived(parsed.alert && dashboardStore.state.access?.canManageSettings && views.some((v) => v.id === 'alerts') ? parsed.alert : null);
  const alertSentence = $derived(
    alertRule
      ? m.anx_alert_sentence({
          metric: (ALERT_METRIC()[alertRule.metric] ?? alertRule.metric).toLowerCase(),
          where: channel ? ` ${m.anx_alert_in({ channel: `#${channel.name}` })}` : '',
          condition: (ALERT_CONDITION()[alertRule.condition] ?? alertRule.condition).toLowerCase(),
          threshold: `${alertRule.threshold}${alertRule.condition === 'drop_pct' || alertRule.condition === 'rise_pct' ? ' %' : ''}`,
          window: (ALERT_WINDOW()[alertRule.window] ?? alertRule.window).toLowerCase(),
        })
      : '',
  );

  function prepareAlert() {
    if (!alertRule) return;
    alertDraft.draft = { name: question.slice(0, 60), metric: alertRule.metric, condition: alertRule.condition, threshold: alertRule.threshold, window: alertRule.window, channelId: channel?.id ?? null };
    onalert();
  }

  const clickable = (it: ReportItem) => it.open && (it.open.kind === 'channel' || memberCaseModal.canOpen);
</script>

<Modal bind:open onClose={close} title={question} subtitle={view.section === view.title ? view.title : `${view.section} · ${view.title}`} size="lg">
  <div class="rep" bind:this={body} aria-live="polite" aria-busy={!report && !error}>
    {#if !recognized}
      <p class="text-sm text-on-surface-variant">{m.anx_ask_none({ query: question })}</p>
    {/if}
    {#if channel || member || (parsed.range && filters.isCustom)}
      <div class="flex flex-wrap gap-2">
        {#if channel}<span class="badge badge-info">{m.anx_ask_scope_channel({ name: channel.name })}</span>{/if}
        {#if member}<span class="badge badge-info">{m.anx_ask_scope_member({ name: member.name })}</span>{/if}
        {#if parsed.range && filters.isCustom}<span class="badge badge-info">{m.anx_ask_range({ from: when(filters.appliedStart), to: when(filters.appliedEnd) })}</span>{/if}
      </div>
    {/if}
    {#if alertRule}
      <div class="rep__alert">
        <div class="min-w-0 flex-1">
          <p class="text-sm font-semibold text-on-surface">{m.anx_ask_alert_title()}</p>
          <p class="text-sm text-on-surface">{alertSentence}</p>
          <p class="text-xs text-on-surface-variant">{m.anx_ask_alert_hint()}</p>
        </div>
        <Button variant="primary" icon="bell" onclick={prepareAlert}>{m.anx_ask_alert_go()}</Button>
      </div>
    {/if}
    {#if !FIXED.includes(view.id) && !filters.isCustom && periods.length > 1}
      <div class="max-w-full overflow-x-auto">
        <Segmented label={m.anx_ask_period()} options={periods} value={filters.period} onchange={(p) => filters.setPeriod(p)} />
      </div>
    {/if}

    {#if error}
      <Callout variant="danger" title={m.an_error_generic()}>{error}</Callout>
    {:else if !report}
      <AnalyticsSkeleton />
    {:else}
      {#if report.note}<p class="text-sm text-on-surface-variant">{report.note}</p>{/if}
      {#if report.headline}
        <div>
          <p class="text-sm text-on-surface-variant">{report.headline.label}</p>
          <p class="text-4xl font-semibold tabular-nums text-on-surface">{report.headline.value}</p>
          {#if report.headline.sub}<p class="text-sm text-on-surface-variant">{report.headline.sub}</p>{/if}
        </div>
      {/if}
      {#if aiState === 'loading'}
        <p class="text-sm text-on-surface-variant" role="status">{m.anx_ai_loading()}</p>
      {:else if aiState === 'failed'}
        <p class="text-sm text-on-surface-variant">{aiError}</p>
      {:else if ai}
        <section class="rep__ai">
          <h3 class="text-xs font-semibold text-on-surface-variant">{m.anx_ai_title()}</h3>
          <p class="text-sm text-on-surface">{ai.summary}</p>
          {#each aiSections as section (section.title)}
            <h4 class="mt-1 text-xs font-semibold text-on-surface-variant">{section.title}</h4>
            <ul class="list-disc pl-4">
              {#each section.lines as line (line)}<li class="text-sm text-on-surface">{line}</li>{/each}
            </ul>
          {/each}
        </section>
      {/if}
      {#if report.insights?.length}
        <ul class="rep__insights">
          {#each report.insights as line (line)}<li class="text-sm text-on-surface">{line}</li>{/each}
        </ul>
      {/if}
      {#if report.chart}
        <TrendChart
          dates={report.chart.dates}
          values={report.chart.values}
          previous={report.chart.previous}
          compare={Boolean(report.chart.previous) && (filters.compare || parsed.compare)}
          label={report.chart.label}
          previousLabel={m.anx_ask_before()}
          format={report.chart.format}
          height={160}
        />
      {/if}
      {#if report.facts.length}
        <dl class="rep__facts">
          {#each report.facts as f (f.label + f.sub)}
            <div class="rep__fact">
              <dt class="text-xs text-on-surface-variant">{f.label}</dt>
              <dd class="text-lg font-semibold tabular-nums text-on-surface">{f.value}</dd>
              {#if f.sub}<dd class="text-xs text-on-surface-variant">{f.sub}</dd>{/if}
            </div>
          {/each}
        </dl>
      {/if}
      {#each report.lists.filter((l) => l.items.length) as section (section.title)}
        <section>
          <h3 class="mb-1 text-xs font-semibold text-on-surface-variant">{section.title}</h3>
          <ul class="rep__list">
            {#each section.items as it (it.id)}
              <li>
                {#snippet line()}
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm text-on-surface">{it.label}</span>
                    {#if it.sub}<span class="block truncate text-xs text-on-surface-variant">{it.sub}</span>{/if}
                  </span>
                  <span class="text-sm font-semibold tabular-nums text-on-surface">{it.value}</span>
                {/snippet}
                {#if clickable(it)}
                  <button type="button" class="rep__row rep__row--open" onclick={() => openItem(it)}>{@render line()}</button>
                {:else}
                  <div class="rep__row">{@render line()}</div>
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/each}
      {#if next.length}
        <section>
          <h3 class="mb-1 text-xs font-semibold text-on-surface-variant">{m.anx_ask_next()}</h3>
          <div class="flex flex-wrap gap-2">
            {#each next as target (target.id)}
              <button type="button" class="btn btn-tonal" onclick={() => onask(target.id)}>{target.title}</button>
            {/each}
          </div>
        </section>
      {/if}
    {/if}
    {#if sharing && report}
      <div class="flex flex-wrap items-end gap-2">
        <div class="min-w-0 flex-1">
          <label for="rep-channel" class="mb-1 block text-xs font-semibold text-on-surface-variant">{m.anx_ask_send_channel()}</label>
          <SearchableSelect
            id="rep-channel"
            value={target}
            options={(dashboardStore.state.discordChannels || []).map((c) => ({ id: c.id, name: `#${c.name}` }))}
            showId={false}
            onchange={(next) => (target = next ?? '')}
          />
        </div>
        <Button variant="primary" disabled={!target || sending} onclick={send}>{m.anx_ask_send_confirm()}</Button>
      </div>
    {/if}
  </div>

  {#snippet footer()}
    <Button variant="ghost" icon="star" onclick={onpin}>{pinned ? m.anx_ask_unpin() : m.anx_ask_pin()}</Button>
    <Button variant="ghost" icon="copy" disabled={!report} onclick={copySummary}>{m.anx_ask_copy()}</Button>
    {#if report?.chart}
      <Button variant="ghost" icon="image" onclick={copyImage}>{m.anx_ask_image()}</Button>
    {/if}
    {#if dashboardStore.state.access?.canManageSettings}
      <Button variant="ghost" icon="send" disabled={!report} onclick={() => (sharing = !sharing)}>{m.anx_ask_send()}</Button>
    {/if}
    <Button variant="primary" iconRight="ArrowRight" onclick={close}>{m.anx_ask_go({ view: view.title })}</Button>
  {/snippet}
</Modal>

<style>
  .rep {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .rep__alert {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem;
    border-radius: 0.875rem;
    background: var(--surface-container);
  }

  .rep__insights {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.625rem 0.75rem;
    border-radius: 0.875rem;
    background: var(--surface-container);
  }

  .rep__ai {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.625rem 0.75rem;
    border-radius: 0.875rem;
    background: var(--surface-container);
  }

  .rep__facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    gap: 0.5rem;
  }

  .rep__fact {
    padding: 0.625rem 0.75rem;
    border-radius: 0.875rem;
    background: var(--surface-container);
  }

  .rep__list li + li {
    border-top: 1px solid var(--color-outline-variant);
  }

  .rep__row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 2.75rem;
    padding: 0.375rem 0.5rem;
    text-align: left;
  }

  .rep__row--open {
    cursor: pointer;
  }

  .rep__row--open:hover,
  .rep__row--open:focus-visible {
    background: var(--surface-container);
  }
</style>
