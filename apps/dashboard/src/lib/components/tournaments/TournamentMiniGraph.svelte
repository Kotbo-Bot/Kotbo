<!--
  Petit schéma d'un format, dessiné à partir de ses phases : un point pour les
  inscrits, une brique par phase avec le motif de son format (arbre, grille de
  poules, salons…), reliées comme sur le canevas. Décoratif : le nom du format suit.
-->
<script lang="ts">
  import { tournamentGraph, type TournamentPhase } from '@kotbo/shared';

  let { phases }: { phases: TournamentPhase[] } = $props();

  const W = 34;
  const H = 22;
  const COL = 48;
  const ROW = 28;
  const PAD = 4;

  const x = (column: number) => PAD + (column === 0 ? 0 : 10 + (column - 1) * COL + (COL - W));
  const y = (row: number) => PAD + row * ROW;
  const graph = $derived(tournamentGraph(phases));
  const width = $derived(x(graph.columns - 1) + W + PAD);
  const height = $derived(y(graph.rows - 1) + H + PAD);
</script>

<svg viewBox="0 0 {width} {height}" class="h-14 w-full text-on-surface-variant" aria-hidden="true">
  <circle cx={PAD + 4} cy={y(graph.entrants.row) + H / 2} r="4" fill="currentColor" />
  {#each phases as phase, index (index)}
    {@const cell = graph.phases[index]}
    {@const from = phase.source.phase === null ? graph.entrants : graph.phases[phase.source.phase]}
    {@const x1 = from.column === 0 ? PAD + 8 : x(from.column) + W}
    {@const y1 = y(from.row) + H / 2}
    {@const x2 = x(cell.column)}
    {@const y2 = y(cell.row) + H / 2}
    <path d="M {x1} {y1} C {(x1 + x2) / 2} {y1}, {(x1 + x2) / 2} {y2}, {x2} {y2}" fill="none" stroke="currentColor" stroke-width="1.5" />
    <g transform="translate({x2} {y(cell.row)})" fill="none" stroke="currentColor" stroke-width="1.5">
      <rect width={W} height={H} rx="4" class="fill-surface" />
      {#if phase.kind === 'SINGLE' || phase.kind === 'DOUBLE'}
        <path d="M 6 5 H 13 V 17 H 6 M 13 11 H 21 M 21 6 H 28 V 16 H 21" />
        {#if phase.kind === 'DOUBLE'}<path d="M 6 19 H 28" stroke-dasharray="2 2" />{/if}
      {:else if phase.kind === 'GROUPS'}
        <path d="M 6 6 H 15 V 16 H 6 Z M 19 6 H 28 V 16 H 19 Z" />
      {:else if phase.kind === 'SWISS'}
        <path d="M 6 7 H 14 M 20 7 H 28 M 6 15 H 14 M 20 15 H 28" />
      {:else if phase.kind === 'HEATS'}
        <path d="M 6 6 H 28 L 21 16 H 13 Z" />
      {:else}
        <circle cx="10" cy="11" r="2.5" /><circle cx="17" cy="11" r="2.5" /><circle cx="24" cy="11" r="2.5" />
      {/if}
    </g>
  {/each}
</svg>
