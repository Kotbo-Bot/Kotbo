<!--
  « Configurer l'export » : format, contenu, colonnes, pseudonymisation.
  Ne propose que ce que le serveur sait faire : le téléchargement CSV/JSON se fait
  dans le navigateur, d'où l'absence d'envoi dans un salon ou de format HTML.
-->
<script lang="ts">
  import { m } from '../../i18n';
  import Modal from '../Modal.svelte';
  import { Button } from '../ui';
  import LogSegmented from './LogSegmented.svelte';
  import LogSwitchRow from './LogSwitchRow.svelte';
  import { downloadCsv, downloadJson } from '../../exportData';
  import { toast } from '../../stores/toast.svelte';
  import { fetchAllLogEntries, fetchLogActivity, type LogQuery } from '../../logs/logsData';
  import { EXPORT_COLUMNS, buildExportTable, estimateBytes, formatBytes, type ExportColumn, type ExportFormat } from '../../logs/logsExport';
  import { EMPTY_FILTERS, type LogEntry } from '../../logs/types';

  let {
    open = $bindable(false),
    query,
    viewCount,
    loaded,
    channelLabel,
    initialFormat = 'csv',
    autoRun = false,
  }: {
    open?: boolean;
    /** Vue courante : filtres, période et case choisie. */
    query: LogQuery;
    viewCount: number;
    /** Entrées déjà à l'écran, qui servent à estimer la taille. */
    loaded: LogEntry[];
    channelLabel: (channelId: string | null) => string | null;
    initialFormat?: ExportFormat;
    /** Télécharge dès l'ouverture avec les réglages par défaut (export rapide). */
    autoRun?: boolean;
  } = $props();

  let format = $state<ExportFormat>('csv');
  let scope = $state<'view' | 'all'>('view');
  let columns = $state<ExportColumn[]>(['date', 'who', 'action', 'module', 'detail']);
  let pseudonymize = $state(false);
  let busy = $state(false);
  let periodTotal = $state<number | null>(null);

  let was = false;
  $effect(() => {
    if (open && !was) {
      format = initialFormat;
      scope = 'view';
      pseudonymize = false;
      periodTotal = null;
      void fetchLogActivity({ ...query, window: null, filters: { ...EMPTY_FILTERS } }).then((a) => (periodTotal = a.total)).catch(() => {});
      if (autoRun) void run();
    }
    was = open;
  });

  const headers = $derived<Record<ExportColumn, string>>({
    date: m.lgj_col_date(), who: m.lgj_col_who(), action: m.lgj_col_action(), module: m.lgj_col_module(),
    channel: m.lgj_col_channel(), detail: m.lgj_col_detail(), sensitive: m.lgj_col_sensitive(),
  });
  const tableOptions = $derived({ columns: EXPORT_COLUMNS.filter((c) => columns.includes(c)), pseudonymize, headers, channelLabel, yes: m.common_yes(), no: m.common_no() });
  const rowCount = $derived(scope === 'view' ? viewCount : periodTotal ?? viewCount);
  const bytes = $derived(estimateBytes(buildExportTable(loaded.slice(0, 200), tableOptions, m.lgj_member_alias()), format, rowCount));

  function toggleColumn(c: ExportColumn) {
    columns = columns.includes(c) ? columns.filter((x) => x !== c) : [...columns, c];
  }

  async function run() {
    busy = true;
    try {
      const q: LogQuery = scope === 'all' ? { ...query, window: null, filters: { ...EMPTY_FILTERS } } : query;
      const { entries, truncated } = await fetchAllLogEntries(q);
      const table = buildExportTable(entries, tableOptions, m.lgj_member_alias());
      const name = `journaux_${query.source}`;
      if (format === 'json') downloadJson(name, table.records);
      else downloadCsv(name, table.headers, table.rows);
      toast.success(m.lgj_export_ready({ n: entries.length }));
      if (truncated) toast.info(m.lgj_export_truncated({ n: entries.length }));
      open = false;
    } catch {
      toast.error(m.lgj_export_failed());
    } finally {
      busy = false;
    }
  }
</script>

<!-- L'export rapide ne montre pas la fenêtre : il part avec les réglages par défaut. -->
<Modal open={open && !autoRun} onClose={() => (open = false)} title={m.lgj_export_title()} size="md">
  <div class="flex flex-col gap-5">
    <div class="flex flex-col gap-2">
      <span class="text-xs font-bold text-on-surface-variant">{m.lgj_export_format()}</span>
      <LogSegmented label={m.lgj_export_format()} value={format} onchange={(v) => (format = v)} options={[{ value: 'csv', label: 'CSV' }, { value: 'json', label: 'JSON' }]} />
    </div>
    <div class="flex flex-col gap-2">
      <span class="text-xs font-bold text-on-surface-variant">{m.lgj_export_content()}</span>
      <LogSegmented
        label={m.lgj_export_content()}
        value={scope}
        onchange={(v) => (scope = v)}
        options={[{ value: 'view', label: m.lgj_export_view({ n: viewCount }) }, { value: 'all', label: periodTotal === null ? m.lgj_export_all_unknown() : m.lgj_export_all({ n: periodTotal }) }]}
      />
    </div>
    <div class="flex flex-col gap-2">
      <span class="text-xs font-bold text-on-surface-variant" id="lgj-export-cols">{m.lgj_export_columns()}</span>
      <div class="flex flex-wrap gap-2" role="group" aria-labelledby="lgj-export-cols">
        {#each EXPORT_COLUMNS as c (c)}
          {@const on = columns.includes(c)}
          <button
            type="button"
            aria-pressed={on}
            class="h-8 rounded-full border px-3 text-sm {on ? 'border-primary bg-primary/10 font-semibold' : 'border-outline-variant text-on-surface-variant'}"
            onclick={() => toggleColumn(c)}
          >{on ? '✓ ' : ''}{headers[c]}</button>
        {/each}
      </div>
    </div>
    <LogSwitchRow label={m.lgj_export_pseudonymize()} checked={pseudonymize} onchange={(v) => (pseudonymize = v)} />
  </div>
  {#snippet footer()}
    <span class="mr-auto text-xs text-on-surface-variant" role="status" aria-live="polite">{m.lgj_export_summary({ rows: rowCount, cols: columns.length, size: formatBytes(bytes) })}</span>
    <Button onclick={() => (open = false)}>{m.common_cancel()}</Button>
    <Button variant="primary" icon="download" loading={busy} disabled={columns.length === 0 || rowCount === 0} onclick={run}>{m.lgj_export_go()}</Button>
  {/snippet}
</Modal>
