<!--
  Mode simple du studio : chaque phase se lit comme une phrase, avec seulement les
  réglages qui comptent dans le texte (qui joue, le format, deux ou trois valeurs).
  Le reste (noms, affiches, barème, petite finale) se règle en mode avancé.
-->
<script lang="ts">
  import { TOURNAMENT_BEST_OF, type TournamentFlow, type TournamentPhase } from '@kotbo/shared';
  import { m } from '../../i18n';
  import { kindLabel, phaseName } from './tournamentLabels';
  import type { PhaseRow } from './tournamentRows';

  let {
    phases = $bindable(),
    parsed,
    flow,
    started,
  }: {
    phases: PhaseRow[];
    /** Les mêmes phases relues par le moteur (bornes appliquées). */
    parsed: TournamentPhase[];
    flow: TournamentFlow;
    started: boolean;
  } = $props();

  const sourceName = (phase: TournamentPhase) =>
    phase.source.phase === null ? m.trn_studio_source_entrants() : phaseName(parsed[phase.source.phase], phase.source.phase);
</script>

{#snippet number(id: string, label: string, value: number, min: number, max: number, onChange: (value: number) => void)}
  <label for={id} class="inline-flex items-center gap-1.5">
    <span class="text-on-surface-variant">{label}</span>
    <input {id} type="number" class="input h-8 w-20 px-2 py-1 text-sm" {min} {max} {value} disabled={started} oninput={(event) => onChange(Number(event.currentTarget.value))} />
  </label>
{/snippet}

{#snippet bestOf(id: string, label: string, value: number | null, onChange: (value: number | null) => void, allowSame = false)}
  <label for={id} class="inline-flex items-center gap-1.5">
    <span class="text-on-surface-variant">{label}</span>
    <select {id} class="input h-8 w-auto px-2 py-1 text-sm" value={value ?? ''} disabled={started} onchange={(event) => onChange(event.currentTarget.value ? Number(event.currentTarget.value) : null)}>
      {#if allowSame}<option value="">{m.trn_best_of_same()}</option>{/if}
      {#each TOURNAMENT_BEST_OF as bo (bo)}<option value={bo}>BO{bo}</option>{/each}
    </select>
  </label>
{/snippet}

<ol class="space-y-2">
  {#each phases as row, index (row.key)}
    {@const phase = parsed[index]}
    {@const plays = flow.phases[index].plays}
    {@const id = `trn-sentence-${row.key}`}
    <li class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-outline-variant bg-surface-container-low px-3 py-2 text-sm">
      <span class="flex items-center gap-2 font-semibold">
        <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-2xs font-bold text-primary">{index + 1}</span>
        {phaseName(phase, index)}
      </span>

      {#if phase.source.phase === null && phase.source.first === 1 && plays === flow.entrants.plays}
        <span>{m.trn_sentence_all_entrants({ count: plays })}</span>
      {:else if phase.source.first === 1}
        {@render number(`${id}-top`, m.trn_sentence_top({ source: sourceName(phase) }), row.last, 2, 256, (value) => phases[index].last = value)}
      {:else}
        <span>{m.trn_sentence_places({ source: sourceName(phase) })}</span>
        {@render number(`${id}-first`, m.trn_studio_source_first(), row.first, 1, 255, (value) => phases[index].first = value)}
        {@render number(`${id}-last`, m.trn_studio_source_last(), row.last, 2, 256, (value) => phases[index].last = value)}
      {/if}

      <span class="font-medium">{kindLabel(row.kind)}</span>

      {#if row.kind === 'GROUPS'}
        {@render number(`${id}-groups`, m.trn_field_group_count(), row.groupCount, 1, 32, (value) => phases[index].groupCount = value)}
      {:else if row.kind === 'SWISS'}
        {@render number(`${id}-rounds`, m.trn_field_rounds(), row.rounds, 0, 15, (value) => phases[index].rounds = value)}
      {:else if row.kind === 'POINTS'}
        {@render number(`${id}-lobby`, m.trn_field_lobby_size(), row.lobbySize, 2, 100, (value) => phases[index].lobbySize = value)}
        {@render number(`${id}-games`, m.trn_field_games(), row.games, 1, 20, (value) => phases[index].games = value)}
      {:else if row.kind === 'HEATS'}
        {@render number(`${id}-lobby`, m.trn_field_lobby_size(), row.lobbySize, 2, 100, (value) => phases[index].lobbySize = value)}
        {@render number(`${id}-keep`, m.trn_field_keep(), row.keep, 1, 99, (value) => phases[index].keep = value)}
      {/if}
      {#if row.kind !== 'POINTS' && row.kind !== 'HEATS'}
        {@render bestOf(`${id}-bo`, m.trn_field_best_of(), row.bestOf, (value) => phases[index].bestOf = value ?? 1)}
      {/if}
      {#if row.kind === 'SINGLE' || row.kind === 'DOUBLE'}
        {@render bestOf(`${id}-final`, m.trn_field_final_best_of(), row.finalBestOf, (value) => phases[index].finalBestOf = value, true)}
      {/if}

      <span class="ml-auto text-xs font-medium {plays < 2 ? 'text-on-warning-container' : 'text-on-surface-variant'}">{m.trn_studio_plays({ count: plays })}</span>
    </li>
  {/each}
</ol>
