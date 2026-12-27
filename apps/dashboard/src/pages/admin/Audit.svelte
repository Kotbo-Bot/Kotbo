<script lang="ts">
  import { m } from '../../lib/i18n';
  /**
   * Journal d'audit de la console admin.
   *
   * Page nouvelle : jusqu'ici, les actions globales (départ forcé d'un serveur,
   * redémarrage de shard, envoi d'annonce, blacklist) ne laissaient aucune
   * trace horodatée nommant leur auteur. Une action destructrice était donc
   * indistinguable d'un bug.
   */
  import { onMount } from 'svelte';
  import { toast } from '../../lib/stores/toast.svelte';
  import {
    fetchAdminAudit,
    fetchAdminAuditActions,
    type AdminAuditEntry,
  } from '../../lib/api';
  import Papicon from '../../lib/components/Papicon.svelte';
  import AdminShell from '../../lib/components/admin/AdminShell.svelte';
  import AdminToolbar from '../../lib/components/admin/AdminToolbar.svelte';
  import AdminBadge from '../../lib/components/admin/AdminBadge.svelte';
  import AdminDrawer from '../../lib/components/admin/AdminDrawer.svelte';
  import MetricTabs from '../../lib/components/analytics/MetricTabs.svelte';
  import { SERIES, fmtNumber } from '../../lib/components/analytics/analyticsFormat';
  import { Button, EmptyState, FilterPills } from '../../lib/components/ui';
  import type { AdminTone } from '../../lib/components/admin/types';
  import {
    auditActionLabel,
    auditDomain,
    auditTargetType,
  } from '../../lib/components/admin/auditLabels';

  let entries = $state<AdminAuditEntry[]>([]);
  let actionTypes = $state<{ action: string; count: number }[]>([]);
  let nextCursor = $state<string | null>(null);

  let loading = $state(true);
  let loadingMore = $state(false);
  let totals = $state({ entries: 0, failed: 0, actors: 0 });
  let exporting = $state(false);

  let search = $state('');
  let actionFilter = $state('');
  let outcomeFilter = $state('ALL');
  let windowHours = $state(168);

  let detailOpen = $state(false);
  let selected = $state<AdminAuditEntry | null>(null);

  let searchTimer: ReturnType<typeof setTimeout> | null = null;

  const windows = [
    { value: 24, label: '24 h' },
    { value: 168, label: '7 j' },
    { value: 720, label: '30 j' },
    { value: 0, label: 'Tout' },
  ];

  const filters = () => ({
    search: search.trim() || undefined,
    action: actionFilter || undefined,
    outcome: outcomeFilter === 'ALL' ? undefined : (outcomeFilter as 'OK' | 'FAILED'),
    sinceHours: windowHours || undefined,
  });

  async function load() {
    loading = true;
    try {
      const result = await fetchAdminAudit({ ...filters(), limit: 60 });
      totals = result?.totals ?? { entries: 0, failed: 0, actors: 0 };
      entries = result?.entries ?? [];
      nextCursor = result?.nextCursor ?? null;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.d7_loading_error());
    } finally {
      loading = false;
    }
  }

  async function loadMore() {
    if (!nextCursor || loadingMore) return;
    loadingMore = true;
    try {
      const result = await fetchAdminAudit({ ...filters(), limit: 60, cursor: nextCursor });
      entries = [...entries, ...(result?.entries ?? [])];
      nextCursor = result?.nextCursor ?? null;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.d7_loading_error());
    } finally {
      loadingMore = false;
    }
  }

  onMount(async () => {
    await Promise.all([
      load(),
      fetchAdminAuditActions().then((data) => { actionTypes = data?.actions ?? []; }).catch(() => {}),
    ]);
  });

  // Le filtrage se fait côté serveur : on temporise la frappe pour ne pas
  // déclencher une requête par caractère.
  $effect(() => {
    void search;
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(() => void load(), 350);
    return () => { if (searchTimer) clearTimeout(searchTimer); };
  });

  function applyFilter(action: string) {
    actionFilter = action;
    void load();
  }

  /** Types d'action regroupés par domaine, pour un sélecteur lisible. */
  const actionGroups = $derived.by(() => {
    const map = new Map<string, { action: string; count: number }[]>();
    for (const entry of actionTypes) {
      const domain = auditDomain(entry.action);
      const bucket = map.get(domain);
      if (bucket) bucket.push(entry);
      else map.set(domain, [entry]);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, 'fr'));
  });

  function applyOutcome(outcome: string) {
    outcomeFilter = outcome;
    void load();
  }

  function applyWindow(hours: number) {
    windowHours = hours;
    void load();
  }

  const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

  /** Regroupe par jour : un journal brut de 60 lignes se lit mal sans repères. */
  const grouped = $derived.by(() => {
    const map = new Map<string, AdminAuditEntry[]>();
    for (const entry of entries) {
      const date = new Date(entry.createdAt);
      const daysAgo = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
      const day = daysAgo === 0 ? 'Aujourd’hui'
        : daysAgo === 1 ? 'Hier'
          : date.toLocaleDateString('fr-FR', {
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
          });
      const bucket = map.get(day);
      if (bucket) bucket.push(entry);
      else map.set(day, [entry]);
    }
    return [...map.entries()];
  });

  // ── Affichage ─────────────────────────────────────────────────────────────
  /** Ton et icône déduits du domaine de l'action (`domaine.verbe`). */
  function actionVisual(action: string): { tone: AdminTone; icon: string } {
    const domain = action.split('.')[0];
    switch (domain) {
      case 'broadcast': return { tone: 'warning', icon: 'Megaphone' };
      case 'guild': return { tone: 'primary', icon: 'Server' };
      case 'shard': return { tone: 'info', icon: 'Zap' };
      case 'admin': return { tone: 'danger', icon: 'ShieldCheck' };
      case 'blacklist': return { tone: 'danger', icon: 'Ban' };
      case 'whitelabel': return { tone: 'info', icon: 'Layers' };
      case 'gdpr': return { tone: 'neutral', icon: 'ShieldCheck' };
      case 'site': return { tone: 'primary', icon: 'Layers' };
      case 'banned_word': return { tone: 'warning', icon: 'Ban' };
      default: return { tone: 'neutral', icon: 'ClipboardList' };
    }
  }

  function formatTime(iso: string): string {
    return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function formatFull(iso: string): string {
    return new Date(iso).toLocaleString('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  }

  function openDetail(entry: AdminAuditEntry) {
    selected = entry;
    detailOpen = true;
  }

  /** Export CSV de toute la fenêtre filtrée, pour archivage ou analyse externe. */
  async function exportCsv() {
    exporting = true;
    const all: AdminAuditEntry[] = [];
    try {
      const query = filters();
      let cursor: string | undefined;
      do {
        const page = await fetchAdminAudit({ ...query, limit: 200, cursor });
        all.push(...page.entries);
        cursor = page.nextCursor ?? undefined;
      } while (cursor);
    } catch (err) {
      // Un export tronqué passerait pour une archive complète : on n'écrit rien.
      toast.error(err instanceof Error ? err.message : m.d7_loading_error());
      return;
    } finally {
      exporting = false;
    }

    const header = ['date', 'action', 'auteur', 'cible', 'resultat', 'resume', 'ip'];
    const escape = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
    const rows = all.map((entry) => [
      entry.createdAt,
      entry.action,
      entry.actorName ?? entry.actorId,
      entry.targetId ?? '',
      entry.outcome,
      entry.summary,
      entry.ip ?? '',
    ].map(escape).join(','));

    const blob = new Blob([[header.join(','), ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kotbo-audit-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(m.aaud_exported({ count: all.length }));
  }
</script>

<AdminShell
  title="Journal d’audit"
  description="Qui a fait quoi, quand et sur quoi : chaque action sensible faite depuis la console admin. Clique sur une ligne pour voir le détail."
>
  {#snippet actions()}
    <Button
      icon="Download"
      loading={exporting}
      disabled={entries.length === 0}
      disabledReason={m.common_reason_select_one()}
      onclick={exportCsv}
    >
      Exporter en CSV
    </Button>
    <Button icon="RefreshCw" {loading} onclick={load}>Actualiser</Button>
  {/snippet}

  <MetricTabs
    interactive={false}
    active=""
    onchange={() => {}}
    label="Indicateurs du journal d’audit"
    metrics={[
      { id: 'entries', label: 'Entrées', value: fmtNumber(totals.entries), color: SERIES[0] },
      { id: 'failed', label: 'Échecs', value: fmtNumber(totals.failed), color: SERIES[3] },
      { id: 'actors', label: 'Auteurs distincts', value: fmtNumber(totals.actors), color: SERIES[1] },
      { id: 'types', label: 'Types d’action', value: fmtNumber(actionTypes.length), color: SERIES[2] },
    ]}
  />

  <div class="flex flex-col gap-3">
    <AdminToolbar bind:search placeholder="Rechercher un résumé, une action, un auteur ou un ID cible…">
      {#snippet actions()}
        <FilterPills
          label="Fenêtre"
          value={String(windowHours)}
          onchange={(v) => applyWindow(Number(v))}
          options={windows.map((w) => ({ value: String(w.value), label: w.label }))}
        />
        <FilterPills
          label="Résultat"
          value={outcomeFilter}
          onchange={(v) => applyOutcome(v)}
          options={[
            { value: 'ALL', label: 'Tous' },
            { value: 'OK', label: 'Réussis' },
            { value: 'FAILED', label: 'Échecs' },
          ]}
        />
      {/snippet}
    </AdminToolbar>

    {#if actionTypes.length > 0}
      <label class="inline-flex items-center gap-2 text-xs text-on-surface-variant self-start">
        Type d’action
        <select
          value={actionFilter}
          onchange={(event) => applyFilter(event.currentTarget.value)}
          class="h-8 rounded-lg bg-surface-container border border-field-border px-2.5 text-xs text-on-surface"
        >
          <option value="">Toutes les actions</option>
          {#each actionGroups as [domain, items] (domain)}
            <optgroup label={domain}>
              {#each items as item (item.action)}
                <option value={item.action}>{auditActionLabel(item.action)} ({item.count})</option>
              {/each}
            </optgroup>
          {/each}
        </select>
      </label>
    {/if}
  </div>

  {#if loading}
    <div class="space-y-2">
      {#each Array(8) as _, index (index)}
        <div class="h-16 rounded-2xl bg-on-surface/6 animate-pulse"></div>
      {/each}
    </div>
  {:else if entries.length === 0}
    <EmptyState
      icon="ClipboardList"
      title="Aucune entrée"
      description="Le journal est alimenté à partir de cette mise à jour : les actions antérieures n’y figurent pas. Élargis la fenêtre ou retire les filtres."
      reason="nothing-matches"
    />
  {:else}
    <div class="space-y-5">
      {#each grouped as [day, dayEntries] (day)}
        <div class="space-y-2">
          <div class="flex items-center gap-3">
            <p class="text-xs font-semibold text-on-surface-variant">{day}</p>
            <div class="flex-1 h-px bg-outline-variant/25"></div>
            <span class="text-2xs text-on-surface-variant tabular-nums">{dayEntries.length}</span>
          </div>

          <ul class="space-y-1.5">
            {#each dayEntries as entry (entry.id)}
              {@const visual = actionVisual(entry.action)}
              <li>
                <button
                  type="button"
                  onclick={() => openDetail(entry)}
                  class="w-full text-left rounded-xl border border-outline-variant/25 bg-surface-container-lowest/70 p-3 flex items-start gap-3
                    hover:border-primary/35 hover:bg-surface-container-low/60 transition focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <div
                    class="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center
                      {visual.tone === 'danger' ? 'bg-error/12 text-on-error-container'
                        : visual.tone === 'warning' ? 'bg-warning/12 text-on-warning-container'
                          : visual.tone === 'info' ? 'bg-sky-500/12 text-on-info-container'
                            : visual.tone === 'primary' ? 'bg-primary/12 text-primary'
                              : 'bg-on-surface/8 text-on-surface-variant'}"
                  >
                    <Papicon icon={visual.icon} size={14} />
                  </div>

                  <div class="min-w-0 flex-1">
                    <p class="text-body-sm font-medium text-on-surface leading-snug">{auditActionLabel(entry.action)}</p>
                    <p class="text-xs text-on-surface-variant leading-snug mt-0.5">{entry.summary}</p>
                    <div class="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-2xs text-on-surface-variant">
                      <span>par <span class="font-medium text-on-surface">{entry.actorName ?? entry.actorId}</span></span>
                      {#if entry.targetId}
                        <span aria-hidden="true">·</span>
                        <span>{auditTargetType(entry.targetType) ?? 'Cible'} <span class="font-mono truncate max-w-40 align-bottom inline-block">{entry.targetId}</span></span>
                      {/if}
                    </div>
                  </div>

                  <div class="shrink-0 flex flex-col items-end gap-1">
                    <span class="text-2xs text-on-surface-variant tabular-nums">{formatTime(entry.createdAt)}</span>
                    {#if entry.outcome === 'FAILED'}
                      <AdminBadge size="sm" label="Échec" tone="danger" />
                    {/if}
                  </div>
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/each}

      {#if nextCursor}
        <button
          type="button"
          onclick={loadMore}
          disabled={loadingMore}
          class="w-full h-11 rounded-xl bg-on-surface/6 hover:bg-on-surface/10 border border-outline-variant/25 text-body-sm font-semibold text-on-surface-variant hover:text-on-surface transition disabled:opacity-50 inline-flex items-center justify-center gap-2"
        >
          {#if loadingMore}
            <span class="w-3.5 h-3.5 rounded-full border-2 border-on-surface-variant/30 border-t-on-surface-variant animate-spin"></span>
            Chargement…
          {:else}
            Charger plus d’entrées
          {/if}
        </button>
      {/if}
    </div>
  {/if}
</AdminShell>

<AdminDrawer bind:open={detailOpen} width="sm" title={selected ? auditActionLabel(selected.action) : 'Détail de l’action'} subtitle={selected ? auditDomain(selected.action) : ''}>
  {#if selected}
    {@const entry = selected}
    <div class="space-y-4">
      <div class="rounded-xl border border-outline-variant/25 bg-surface-container-low/40 p-3.5">
        <p class="text-body-sm text-on-surface leading-relaxed">{entry.summary}</p>
      </div>

      <dl class="space-y-2.5">
        {#each [
          { label: 'Date', value: formatFull(entry.createdAt), mono: false },
          { label: 'Résultat', value: entry.outcome === 'OK' ? 'Réussie' : 'En échec', mono: false },
          { label: 'Auteur', value: entry.actorName ?? '-', mono: false },
          { label: 'ID de l’auteur', value: entry.actorId, mono: true },
          { label: 'Cible', value: auditTargetType(entry.targetType) ?? '-', mono: false },
          { label: 'ID de la cible', value: entry.targetId ?? '-', mono: true },
          { label: 'Adresse IP', value: entry.ip ?? '-', mono: true },
          { label: 'Code technique', value: entry.action, mono: true },
        ] as field (field.label)}
          <div class="flex items-start justify-between gap-3">
            <dt class="text-xs text-on-surface-variant shrink-0">{field.label}</dt>
            <dd class="text-xs text-on-surface text-right break-all {field.mono ? 'font-mono' : 'font-medium'}">
              {field.value}
            </dd>
          </div>
        {/each}
      </dl>

      {#if entry.metadata}
        <div>
          <p class="text-xs font-semibold text-on-surface-variant mb-1.5">Métadonnées</p>
          <pre class="text-2xs font-mono text-on-surface-variant bg-surface-container-low/60 border border-outline-variant/25 rounded-xl p-3 overflow-x-auto">{JSON.stringify(entry.metadata, null, 2)}</pre>
        </div>
      {/if}
    </div>
  {/if}
</AdminDrawer>
