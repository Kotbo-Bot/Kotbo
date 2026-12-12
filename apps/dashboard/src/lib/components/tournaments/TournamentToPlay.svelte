<!--
  Les matchs à jouer, ceux qui ont une heure d'abord. Un duel se règle d'un clic sur le
  score ; un salon et l'heure d'un match passent par la modale. Dessous, les dernières
  saisies, pour corriger une erreur sans chercher le match dans le tableau.
-->
<script lang="ts">
  import { duelScoreChoices, tournamentAgenda, type TournamentBoard, type TournamentMatch, type TournamentPhaseView } from '@kotbo/shared';
  import { saveTournamentResult, type TournamentEntrantRow } from '../../api/tournamentsModule';
  import { m } from '../../i18n';
  import EmptyState from '../EmptyState.svelte';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import TournamentEntrantLabel from './TournamentEntrantLabel.svelte';
  import TournamentHistory from './TournamentHistory.svelte';
  import { phaseName, roundTitle, scheduleText, stageTitle } from './tournamentLabels';

  let {
    tournamentId,
    board,
    entrants,
    avatarOf,
    onOpen,
    onDone,
  }: {
    tournamentId: string;
    board: TournamentBoard;
    entrants: TournamentEntrantRow[];
    avatarOf: (id: string) => string | null;
    /** Absent : lecture seule. */
    onOpen?: (match: TournamentMatch) => void;
    onDone: () => void;
  } = $props();

  /** Saisies rappelées sous la liste. */
  const RECENT = 3;

  let busy = $state<number | null>(null);
  const matches = $derived(tournamentAgenda(board));

  /** « Phase 2 · Poule A · Tour 1 » : la phase seulement s'il y en a plusieurs. */
  function where(match: TournamentMatch): string {
    const view = board.phases[match.phase];
    const stage = view.stages.find((s) => s.id === match.stage)!;
    const parts = [roundTitle(stage, match.round - 1)];
    if (view.stages.length > 1) parts.unshift(stageTitle(stage, view.kind));
    if (board.phases.length > 1) parts.unshift(phaseLabel(view));
    return parts.join(' · ');
  }
  const phaseLabel = (view: TournamentPhaseView) => phaseName(view, view.index);

  /** Scores possibles où ce joueur gagne, dans le sens du match. */
  const winsOf = (match: TournamentMatch, slot: number) => duelScoreChoices(match.bestOf).filter(([a, b]) => (slot === 0 ? a > b : b > a));

  async function save(match: TournamentMatch, scores: number[]) {
    busy = match.number;
    try {
      const { phase, stage, round, position } = match;
      if (await saveTournamentResult(tournamentId, { phase, stage, round, position }, { scores })) onDone();
    } finally {
      busy = null;
    }
  }
</script>

<div class="space-y-6">
  {#if matches.length === 0}
    <EmptyState icon="ListChecks" title={m.trn_play_empty()} description={m.trn_play_empty_desc()} reason="accumulating" />
  {:else}
    <ul class="grid gap-3 lg:grid-cols-2">
      {#each matches as match (match.number)}
        {@const schedule = scheduleText(match.schedule)}
        <li class="space-y-2 rounded-xl border border-outline-variant bg-surface-container-low p-3">
          <div class="flex items-center justify-between gap-2">
            <p class="min-w-0 text-xs text-on-surface-variant">
              <span class="font-semibold text-on-surface">{m.trn_match_number({ number: match.number })}</span> · {where(match)}
              {#if schedule}<span class="mt-0.5 flex items-center gap-1"><Papicon icon="Clock" size={12} /> {schedule}</span>{/if}
            </p>
            {#if onOpen}
              <Button size="sm" variant="ghost" icon="Clock" aria-label={m.trn_play_schedule({ number: match.number })} onclick={() => onOpen(match)} />
            {/if}
          </div>
          {#if match.kind === 'duel'}
            {#each match.slots as slot, index (index)}
              <div class="flex items-center gap-2">
                <span class="min-w-0 flex-1 text-sm font-medium"><TournamentEntrantLabel entrant={slot} avatarUrl={slot ? avatarOf(slot.id) : null} empty={m.trn_tbd()} /></span>
                {#if onOpen}
                  <span class="flex flex-wrap justify-end gap-1">
                    {#each winsOf(match, index) as scores (scores.join('-'))}
                      {@const score = `${scores[index]}-${scores[1 - index]}`}
                      <Button
                        size="sm"
                        disabled={busy !== null}
                        loading={busy === match.number}
                        aria-label={m.trn_play_wins_aria({ name: slot?.name ?? '', score })}
                        onclick={() => save(match, scores)}
                      >{match.bestOf === 1 ? m.trn_result_wins() : score}</Button>
                    {/each}
                  </span>
                {/if}
              </div>
            {/each}
          {:else}
            <div class="flex items-center gap-2">
              <span class="min-w-0 flex-1 text-sm">{match.slots.map((slot) => slot?.name ?? '').join(', ')}</span>
              {#if onOpen}<Button size="sm" icon="Medal" onclick={() => onOpen(match)}>{m.trn_play_rank()}</Button>{/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if onOpen}
    <section class="space-y-2" aria-labelledby="trn-recent">
      <h3 id="trn-recent" class="text-sm font-semibold">{m.trn_play_recent()}</h3>
      <TournamentHistory {tournamentId} {entrants} version={board} limit={RECENT} {onDone} />
    </section>
  {/if}
</div>
