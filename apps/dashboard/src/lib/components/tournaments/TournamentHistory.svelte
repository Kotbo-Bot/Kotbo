<!--
  Historique des résultats : qui a saisi ou corrigé quoi, la dernière saisie en tête avec
  son bouton pour revenir en arrière. Annuler se répète, une saisie après l'autre.
-->
<script lang="ts">
  import { fetchTournamentHistory, undoTournamentResult, type TournamentEntrantRow, type TournamentHistoryRow } from '../../api/tournamentsModule';
  import { m } from '../../i18n';
  import EmptyState from '../EmptyState.svelte';
  import Skeleton from '../Skeleton.svelte';
  import Button from '../ui/Button.svelte';
  import { shortDateTime } from './tournamentLabels';

  let {
    tournamentId,
    entrants,
    version,
    limit,
    onDone,
  }: {
    tournamentId: string;
    entrants: TournamentEntrantRow[];
    /** Change à chaque relecture du tableau : l'historique se relit avec lui. */
    version: unknown;
    /** Ne montrer que les dernières saisies ; tout par défaut. */
    limit?: number;
    onDone: () => void;
  } = $props();

  let changes = $state<TournamentHistoryRow[] | null>(null);
  let failed = $state(false);
  let busy = $state(false);

  const names = $derived(new Map(entrants.map((entrant) => [entrant.id, entrant.name])));
  const undoable = $derived(changes?.find((change) => !change.undone)?.id ?? null);
  const rows = $derived(limit ? changes?.slice(0, limit) : changes);

  $effect(() => {
    void version;
    void load(tournamentId);
  });

  async function load(id: string) {
    const result = await fetchTournamentHistory(id).catch(() => null);
    if (id !== tournamentId) return;
    failed = !result;
    if (result) changes = result;
  }

  /** « Ana 2-1 Bob » pour un duel, « 1. Ana, 2. Bob » pour un salon. */
  function scoreText({ kind, entrantIds, scores }: TournamentHistoryRow): string {
    const nameOf = (id: string) => names.get(id) ?? '?';
    if (kind === 'duel') return `${nameOf(entrantIds[0])} ${scores.join('-')} ${nameOf(entrantIds[1])}`;
    return entrantIds.map((id, i) => ({ id, place: scores[i] })).sort((a, b) => a.place - b.place).map(({ id, place }) => `${place}. ${nameOf(id)}`).join(', ');
  }

  async function undo() {
    if (!undoable) return;
    busy = true;
    try {
      if (await undoTournamentResult(tournamentId, undoable)) onDone();
      // Refusé : une autre saisie est passée devant, la liste à l'écran est périmée.
      else await load(tournamentId);
    } finally {
      busy = false;
    }
  }
</script>

{#if !rows}
  {#if failed}<p class="text-sm text-on-surface-variant">{m.trn_history_failed()}</p>{:else}<Skeleton height="80px" />{/if}
{:else if rows.length === 0}
  <EmptyState icon="History" title={m.trn_history_empty()} description={m.trn_history_empty_desc()} reason="accumulating" />
{:else}
  <ol class="divide-y divide-outline-variant rounded-xl border border-outline-variant">
    {#each rows as change (change.id)}
      <li class="flex flex-wrap items-center gap-3 px-3 py-2 text-sm {change.undone ? 'opacity-60' : ''}">
        <span class="min-w-0 flex-1">
          <span class="block {change.undone ? 'line-through' : ''}">
            <span class="font-medium">{m.trn_match_number({ number: change.matchNumber })}</span>
            {change.scores.length ? scoreText(change) : m.trn_history_cleared()}
          </span>
          <span class="block text-xs text-on-surface-variant">
            {[
              change.changedBy === null ? m.trn_history_votes() : change.changedBy || m.trn_history_someone(),
              shortDateTime(change.createdAt),
              change.previousScores.length && change.scores.length ? m.trn_history_corrected() : '',
              change.undone ? m.trn_history_undone() : '',
            ].filter(Boolean).join(' · ')}
          </span>
        </span>
        {#if change.id === undoable}
          <Button size="sm" variant="ghost" icon="RotateCcw" loading={busy} onclick={undo}>{m.trn_history_undo()}</Button>
        {/if}
      </li>
    {/each}
  </ol>
{/if}
