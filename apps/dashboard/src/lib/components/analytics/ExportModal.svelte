<!--
  Exporter, alertes et rapports au même endroit. L'export tient en trois choix
  (quoi, quel format, télécharger) et va chercher lui-même les données des
  catégories demandées, qu'elles aient été ouvertes ou non.
-->
<script lang="ts">
  import { Button, Modal, Segmented, Tabs, ToggleSwitch } from '../ui';
  import {
    fetchActivityAnalytics,
    fetchActivityCohorts,
    fetchActivityRankings,
    fetchChannelTree,
    fetchCommandAnalytics,
    fetchContentAnalytics,
    fetchEngagement,
    fetchGrowthAndRetention,
    fetchLifecycle,
    fetchMemberOverview,
    fetchModerationTrends,
    fetchOnboardingFunnel,
    fetchResponseTimes,
    fetchStaffInsights,
    type AnalyticsQuery,
  } from '../../api';
  import { downloadXlsx } from '../../xlsxExport';
  import { toast } from '../../stores/toast.svelte';
  import { m } from '../../i18n';
  import AlertsView from './AlertsView.svelte';
  import ReportsView from './ReportsView.svelte';
  import { analyticsExport, analyticsFilters as filters } from './analyticsFilters.svelte';
  import { anonymize, appendSheets, toCsv, toPrintHtml, type ExportSheet } from './exportSheets';
  import { swipeable } from '@kotbo/ui';

  let {
    open = $bindable(false),
    category,
    categories,
  }: {
    open?: boolean;
    /** Catégorie ouverte sur la page. */
    category: string;
    categories: Array<{ id: string; label: string }>;
  } = $props();

  type Loader = (q: AnalyticsQuery) => Promise<unknown>;
  const days = () => ({ days: filters.days });
  /** Ce que chaque catégorie sait fournir. Climat, site web et alertes n'ont que ce qui est affiché. */
  const DATA: Record<string, Record<string, Loader>> = {
    activity: {
      activite: (q) => fetchActivityAnalytics(q),
      top_membres: (q) => fetchActivityRankings(q, 'messages', 'members', 500),
      top_salons: (q) => fetchActivityRankings(q, 'messages', 'channels', 500),
      commandes: (q) => fetchCommandAnalytics(q),
    },
    members: { membres: (q) => fetchMemberOverview(q), engagement: (q) => fetchEngagement(q), cycle_de_vie: (q) => fetchLifecycle(q) },
    growth: {
      croissance: () => fetchGrowthAndRetention(filters.isCustom ? filters.periodQuery : days()),
      parcours: (q) => fetchOnboardingFunnel(q),
      cohortes: (q) => fetchActivityCohorts(q),
    },
    channels: { salons: (q) => fetchChannelTree(q), reponses: (q) => fetchResponseTimes(q) },
    content: { contenu: (q) => fetchContentAnalytics(q) },
    moderation: { moderation: (q) => fetchModerationTrends(q) },
    staff: { staff: (q) => fetchStaffInsights(q) },
  };

  const TABS = ['export', 'alerts', 'reports'];
  let tab = $state('export');
  const tabLabels = $derived([m.anx_exp_tab_export(), m.anx_tab_alerts(), m.anx_tab_reports()]);
  const swipe = $derived({ index: TABS.indexOf(tab), count: TABS.length, label: (i: number) => tabLabels[i] ?? '', onselect: (i: number) => (tab = TABS[i]!) });
  let lot = $state('page');
  let custom = $state<Record<string, boolean>>({});
  let format = $state<'csv' | 'xlsx' | 'pdf' | 'png'>('xlsx');
  let masked = $state(false);
  let busy = $state(false);

  const exportable = $derived(categories.filter((c) => DATA[c.id]));
  const current = $derived(categories.find((c) => c.id === category));
  const lots = $derived([
    ...(DATA[category] ? [{ id: 'page', label: m.anx_exp_lot_page({ name: current?.label ?? '' }), desc: m.anx_exp_lot_page_desc() }] : []),
    { id: 'all', label: m.anx_exp_lot_all(), desc: m.anx_exp_lot_all_desc({ count: exportable.length }) },
    { id: 'members', label: m.anx_exp_lot_members(), desc: m.anx_exp_lot_members_desc() },
    { id: 'moderation', label: m.anx_exp_lot_moderation(), desc: m.anx_exp_lot_moderation_desc() },
    { id: 'custom', label: m.anx_exp_lot_custom(), desc: m.anx_exp_lot_custom_desc() },
    { id: 'screen', label: m.anx_exp_lot_screen(), desc: m.anx_exp_lot_screen_desc() },
  ]);
  const chosen = $derived(lots.some((l) => l.id === lot) ? lot : lots[0]!.id);
  const picked = $derived(
    chosen === 'page' ? [category]
      : chosen === 'all' ? exportable.map((c) => c.id)
        : chosen === 'members' ? ['members', 'growth']
          : chosen === 'moderation' ? ['moderation', 'staff']
            : chosen === 'custom' ? exportable.filter((c) => custom[c.id]).map((c) => c.id)
              : [],
  );
  const nothing = $derived(format !== 'png' && chosen === 'custom' && picked.length === 0);
  const fileName = $derived(`analytics_kotbo_${chosen}_${new Date().toISOString().slice(0, 10)}`);

  function download(content: BlobPart, name: string, type: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  /** Ouvre l’impression du navigateur sur un document isolé ; « Enregistrer au format PDF » y est proposé. */
  function printPdf(html: string) {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    // Même origine pour pouvoir imprimer, aucun script : le document ne contient que des tableaux.
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
    frame.onload = () => {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
      setTimeout(() => frame.remove(), 60_000);
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  }

  async function exportImages() {
    const canvases = [...(document.getElementById('analytics-export-root')?.querySelectorAll('canvas') ?? [])].filter((c) => c.width >= 280 && c.height >= 160);
    let count = 0;
    for (const [index, canvas] of canvases.entries()) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) continue;
      download(blob, `analytics_${category}_${String(index + 1).padStart(2, '0')}.png`, 'image/png');
      count += 1;
    }
    if (canvases.length === 0) toast.error(m.an_export_no_visible_chart());
    else if (count === 0) toast.error(m.an_export_images_failed());
    else toast.success(m.an_export_images_done({ count }));
  }

  async function collect(): Promise<{ sheets: ExportSheet[]; failed: number }> {
    const sources: Array<[string, () => Promise<unknown>]> =
      chosen === 'screen'
        ? Object.entries(analyticsExport).map(([name, value]) => [name, async () => value])
        : picked.flatMap((id) => Object.entries(DATA[id] ?? {}).map(([name, load]) => [name, () => load(filters.query)] as [string, () => Promise<unknown>]));
    const results = await Promise.allSettled(sources.map(([, load]) => load()));
    const sheets: ExportSheet[] = [];
    const people = new Map<string, string>();
    results.forEach((result, i) => {
      if (result.status !== 'fulfilled') return;
      appendSheets(sheets, sources[i]![0], masked ? anonymize(result.value, m.an_member_fallback(), people) : result.value);
    });
    return { sheets, failed: results.filter((r) => r.status === 'rejected').length };
  }

  async function run() {
    busy = true;
    try {
      if (format === 'png') return await exportImages();
      const { sheets, failed } = await collect();
      if (sheets.length === 0) return toast.error(m.an_export_no_data());
      if (format === 'pdf') {
        printPdf(toPrintHtml(sheets, fileName));
      } else if (format === 'xlsx') {
        if (!(await downloadXlsx(`${fileName}.xlsx`, sheets))) return toast.error(m.an_export_no_data());
        toast.success(m.an_export_xlsx_done());
      } else {
        download(toCsv(sheets), `${fileName}.csv`, 'text/csv;charset=utf-8');
        toast.success(m.an_export_csv_done());
      }
      if (failed > 0) toast.error(m.anx_exp_partial({ count: failed }));
    } finally {
      busy = false;
    }
  }
</script>

<Modal bind:open title={m.anx_exp_title()} subtitle={m.anx_exp_subtitle()} size="xl">
  <div class="flex flex-col gap-4">
    <Tabs
      label={m.anx_exp_title()}
      tabs={TABS.map((id, i) => ({ id, label: tabLabels[i]! }))}
      active={tab}
      onchange={(id) => (tab = id)}
      class="self-start"
    />

    <div class="exp-clip">
    <div class="exp-page" use:swipeable={swipe}>
    {#if tab === 'alerts'}
      <AlertsView />
    {:else if tab === 'reports'}
      <ReportsView />
    {:else}
      <div class="grid gap-5 md:grid-cols-2">
        <fieldset class="flex min-w-0 flex-col gap-2" disabled={format === 'png'}>
          <legend class="mb-2 text-sm font-semibold text-on-surface">{m.anx_exp_what()}</legend>
          <div class="exp-list">
            {#each lots as option (option.id)}
              <label class="exp-row" class:exp-row--on={chosen === option.id}>
                <input type="radio" name="anx-lot" class="h-4 w-4 accent-primary" value={option.id} checked={chosen === option.id} onchange={() => (lot = option.id)} />
                <span class="flex min-w-0 flex-col">
                  <span class="text-sm font-semibold text-on-surface">{option.label}</span>
                  <span class="text-xs text-on-surface-variant">{option.desc}</span>
                </span>
              </label>
            {/each}
          </div>
          {#if chosen === 'custom'}
            <div class="flex flex-wrap gap-2">
              {#each exportable as c (c.id)}
                <button type="button" class="filter-pill" aria-pressed={Boolean(custom[c.id])} onclick={() => (custom[c.id] = !custom[c.id])}>{c.label}</button>
              {/each}
            </div>
          {/if}
        </fieldset>

        <div class="flex min-w-0 flex-col gap-3">
          <p class="text-sm font-semibold text-on-surface">{m.anx_exp_format()}</p>
          <Segmented
            label={m.anx_exp_format()}
            options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }, { value: 'pdf', label: 'PDF' }, { value: 'png', label: m.anx_exp_images() }]}
            value={format}
            onchange={(v) => (format = v as typeof format)}
          />
          {#if format === 'png'}
            <p class="text-xs text-on-surface-variant">{m.anx_exp_images_desc()}</p>
          {:else}
            <div class="exp-list">
              <div class="exp-row justify-between">
                <span class="flex min-w-0 flex-col">
                  <span class="text-sm font-semibold text-on-surface">{m.anx_exp_mask()}</span>
                  <span class="text-xs text-on-surface-variant">{m.anx_exp_mask_desc()}</span>
                </span>
                <ToggleSwitch checked={masked} onToggle={(v) => (masked = v)} ariaLabel={m.anx_exp_mask()} />
              </div>
            </div>
            <p class="text-xs text-on-surface-variant">{m.anx_exp_filters_note()}</p>
            {#if format === 'pdf'}<p class="text-xs text-on-surface-variant">{m.anx_exp_pdf_note()}</p>{/if}
          {/if}
        </div>
      </div>

      <div class="flex flex-wrap items-center justify-end gap-3 border-t border-outline-variant pt-3">
        {#if format !== 'png'}
          <span class="mr-auto min-w-0 break-all text-xs text-on-surface-variant">{fileName}.{format}</span>
        {/if}
        <Button variant="primary" icon="download" loading={busy} disabled={nothing} onclick={run}>{m.anx_exp_download()}</Button>
      </div>
    {/if}
    </div>
    </div>
  </div>
</Modal>

<style>
  .exp-clip {
    overflow-x: clip;
  }

  .exp-page {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    min-height: 16rem;
  }

  .exp-page :global(.swipe-ghost) {
    position: absolute;
    top: 0;
    width: 100%;
    height: 100%;
    background: linear-gradient(var(--color-surface-container-low) 0 0) 0 2.5rem / 100% 10rem no-repeat;
  }

  .exp-page :global(.swipe-ghost)::before {
    content: attr(data-label);
    font-weight: 600;
    color: var(--color-on-surface);
  }

  .exp-list {
    overflow: hidden;
    border: 1px solid var(--color-outline-variant);
    border-radius: 0.75rem;
  }

  .exp-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.25rem;
    padding: 0.5rem 0.75rem;
  }

  label.exp-row {
    cursor: pointer;
  }

  .exp-row + .exp-row {
    border-top: 1px solid var(--color-outline-variant);
  }

  .exp-row--on {
    background: color-mix(in srgb, var(--color-primary) 10%, transparent);
  }

  fieldset:disabled {
    opacity: 0.5;
  }
</style>
