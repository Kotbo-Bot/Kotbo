<!--
  Reprise des tickets d'un autre bot : analyse des salons par lots, aperçu à
  cocher, puis import par lots.
-->
<script lang="ts">
  import Modal from '../Modal.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import { Button, Callout } from '../ui';
  import { scanForeignTickets, importForeignTickets, type ForeignTicket } from '../../api/ticketImport';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { m } from '../../i18n';

  let { open = $bindable(false), onimported }: { open?: boolean; onimported?: () => void } = $props();

  /** Taille des lots acceptés par l'API. */
  const IMPORT_BATCH = 5;
  const STATUS_LABELS = { OPEN: m.ti_status_open, CLAIMED: m.ti_status_claimed, CLOSED: m.ti_status_closed };

  let categoryIds = $state<string[]>([]);
  /** Catégories de l'analyse affichée : l'import doit porter sur les mêmes. */
  let scannedCategoryIds: string[] = [];
  let candidates = $state<ForeignTicket[] | null>(null);
  let selected = $state<string[]>([]);
  let unreadable = $state(0);
  let progress = $state<{ done: number; total: number } | null>(null);
  let importing = $state(false);
  let postPanel = $state(true);
  let transcripts = $state(true);

  const categories = $derived((dashboardStore.state.discordCategories || []).map((c) => ({ id: c.id, name: c.name })));
  const busy = $derived(progress !== null);

  async function scan() {
    scannedCategoryIds = [...categoryIds];
    candidates = null;
    selected = [];
    unreadable = 0;
    progress = { done: 0, total: 0 };
    const found: ForeignTicket[] = [];
    try {
      let offset: number | null = 0;
      while (offset !== null && open) {
        const page: Awaited<ReturnType<typeof scanForeignTickets>> = await scanForeignTickets(scannedCategoryIds, offset);
        if (!page) break;
        found.push(...page.candidates);
        unreadable += page.unreadable;
        offset = page.nextOffset;
        progress = { done: offset ?? page.total, total: page.total };
      }
      candidates = found;
      selected = found.filter((c) => c.confident).map((c) => c.channelId);
    } catch {
      // L'erreur est déjà affichée par le client d'API.
    } finally {
      progress = null;
    }
  }

  async function submit() {
    const ids = [...selected];
    let imported = 0;
    let failed = 0;
    importing = true;
    progress = { done: 0, total: ids.length };
    try {
      for (let i = 0; i < ids.length && open; i += IMPORT_BATCH) {
        const result = await importForeignTickets({
          channelIds: ids.slice(i, i + IMPORT_BATCH),
          categoryIds: scannedCategoryIds,
          postPanel,
          transcripts,
        });
        if (!result) break;
        imported += result.imported;
        failed += result.failed.length;
        progress = { done: Math.min(i + IMPORT_BATCH, ids.length), total: ids.length };
      }
      toast.success(m.ti_done({ imported, failed }));
      open = false;
    } catch {
      // Les lots déjà passés restent importés ; relancer l'analyse montre le reste.
    } finally {
      candidates = null;
      importing = false;
      progress = null;
      if (imported > 0) onimported?.();
    }
  }
</script>

<Modal bind:open title={m.ti_title()} subtitle={m.ti_subtitle()} size="xl">
  <div class="space-y-5">
    <div class="space-y-1">
      <label class="field-label" for="ticket-import-categories">{m.ti_categories()}</label>
      <MultiSelect id="ticket-import-categories" bind:values={categoryIds} options={categories} placeholder={m.ti_categories_ph()} disabled={busy} />
      <p class="text-xs text-on-surface-variant">{m.ti_categories_hint()}</p>
    </div>

    <div class="flex items-center gap-3">
      <Button onclick={scan} disabled={busy}>{m.ti_scan()}</Button>
      {#if progress}
        <p class="text-xs text-on-surface-variant" role="status">
          {importing ? m.ti_importing(progress) : m.ti_scanning(progress)}
        </p>
      {/if}
    </div>

    {#if unreadable > 0}
      <Callout variant="warning">{m.ti_unreadable({ count: unreadable })}</Callout>
    {/if}

    {#if candidates && candidates.length === 0}
      <p class="text-sm text-on-surface-variant">{m.ti_none()}</p>
    {:else if candidates}
      <div class="flex items-center justify-between gap-3">
        <label class="flex items-center gap-2 text-xs font-semibold">
          <input
            type="checkbox"
            checked={selected.length === candidates.length}
            disabled={busy}
            onchange={(e) => (selected = e.currentTarget.checked ? candidates!.map((c) => c.channelId) : [])}
          />
          {m.ti_toggle_all()}
        </label>
        <p class="text-xs text-on-surface-variant">{m.ti_found({ selected: selected.length, count: candidates.length })}</p>
      </div>

      <ul class="max-h-80 overflow-y-auto rounded-lg border border-outline-variant/10 divide-y divide-outline-variant/10">
        {#each candidates as candidate (candidate.channelId)}
          <li>
            <label class="flex items-center gap-3 px-3 py-2 text-sm">
              <input type="checkbox" value={candidate.channelId} bind:group={selected} disabled={busy} />
              <span class="min-w-0 flex-1">
                <span class="block truncate font-semibold">#{candidate.channelName}</span>
                <span class="block truncate text-xs text-on-surface-variant">
                  {[candidate.openerName, candidate.categoryName, candidate.botName].filter(Boolean).join(' · ')}
                </span>
                {#if !candidate.confident}
                  <span class="block text-xs text-on-warning-container">{m.ti_unsure()}</span>
                {/if}
              </span>
              <span class="shrink-0 text-xs font-semibold text-on-surface-variant">{STATUS_LABELS[candidate.status]()}</span>
            </label>
          </li>
        {/each}
      </ul>

      <div class="space-y-3 text-sm">
        <div class="flex items-center justify-between gap-3">
          <span id="ticket-import-panel">{m.ti_post_panel()}</span>
          <ToggleSwitch checked={postPanel} onToggle={(value) => (postPanel = value)} disabled={busy} ariaLabel={m.ti_post_panel()} />
        </div>
        <div class="flex items-center justify-between gap-3">
          <span>{m.ti_transcripts()}</span>
          <ToggleSwitch checked={transcripts} onToggle={(value) => (transcripts = value)} disabled={busy} ariaLabel={m.ti_transcripts()} />
        </div>
      </div>

      <Callout variant="info">{m.ti_old_bot()}</Callout>

      <div class="flex justify-end">
        <Button variant="primary" onclick={submit} disabled={busy || selected.length === 0}>
          {m.ti_import({ count: selected.length })}
        </Button>
      </div>
    {/if}
  </div>
</Modal>
