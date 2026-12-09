<!--
  Canevas du studio : le tournoi en briques. Les inscrits à gauche, puis une colonne
  par profondeur ; chaque lien porte la tranche du classement qui part jouer la brique
  suivante. Cliquer une brique l'ouvre dans les réglages, son « + » en branche une
  nouvelle sur les places qui suivent celles déjà parties.
-->
<script lang="ts">
  import { tournamentGraph, type TournamentFlow, type TournamentPhase } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import { phaseName, phaseSummary } from './tournamentLabels';

  let {
    phases,
    flow,
    selected,
    overlaps = [],
    canBranch,
    onSelect,
    onBranch,
  }: {
    phases: TournamentPhase[];
    flow: TournamentFlow;
    /** Index de la brique ouverte dans les réglages. */
    selected: number;
    /** Briques qui reprennent des places déjà parties ailleurs. */
    overlaps?: number[];
    canBranch: boolean;
    onSelect: (index: number) => void;
    /** Brancher une brique sur une autre (son index), ou sur les inscrits (null). */
    onBranch: (from: number | null) => void;
  } = $props();

  // Taille fixe des briques : les liens se tracent sans mesurer le rendu.
  const CARD_W = 208;
  const CARD_H = 112;
  const COL_GAP = 72;
  const ROW_GAP = 20;

  const graph = $derived(tournamentGraph(phases));
  const width = $derived(graph.columns * CARD_W + (graph.columns - 1) * COL_GAP);
  const height = $derived(graph.rows * CARD_H + (graph.rows - 1) * ROW_GAP);
  const left = (column: number) => column * (CARD_W + COL_GAP);
  const top = (row: number) => row * (CARD_H + ROW_GAP);

  const range = (first: number, last: number) => (first === last ? `${first}` : `${first}-${last}`);

  /** Un lien par brique jouée : du bord droit de sa source au bord gauche de la brique. */
  const links = $derived(
    phases.map((phase, index) => {
      const from = phase.source.phase === null ? graph.entrants : graph.phases[phase.source.phase];
      const to = graph.phases[index];
      const x1 = left(from.column) + CARD_W;
      const y1 = top(from.row) + CARD_H / 2;
      const x2 = left(to.column);
      const y2 = top(to.row) + CARD_H / 2;
      const mid = (x1 + x2) / 2;
      const plays = flow.phases[index].plays;
      return {
        index,
        path: `M ${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`,
        label: plays > 0 ? range(phase.source.first, phase.source.first + plays - 1) : range(phase.source.first, phase.source.last),
        x: mid,
        y: (y1 + y2) / 2,
        empty: plays === 0,
      };
    }),
  );

  const stopsLabel = (index: number | null) => {
    const stops = (index === null ? flow.entrants : flow.phases[index]).stops;
    return stops.map((stop) => range(stop.first, stop.last)).join(', ');
  };
</script>

{#snippet branchButton(from: number | null, x: number, y: number, name: string)}
  {#if canBranch}
    <button
      type="button"
      class="absolute flex h-7 w-7 items-center justify-center rounded-full border border-outline-variant bg-surface text-on-surface-variant transition-colors hover:border-primary hover:text-primary"
      style="left: {x - 14}px; top: {y - 14}px;"
      aria-label={m.trn_graph_branch({ name })}
      title={m.trn_graph_branch({ name })}
      onclick={() => onBranch(from)}
    >
      <Papicon icon="Plus" size={14} />
    </button>
  {/if}
{/snippet}

<div class="overflow-x-auto pb-2">
  <div class="relative" style="width: {width + 16}px; height: {height}px;">
    <svg class="pointer-events-none absolute inset-0 text-outline-variant" width={width} height={height} aria-hidden="true">
      {#each links as link (link.index)}
        <path d={link.path} fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray={link.empty ? '4 4' : undefined} />
      {/each}
    </svg>
    {#each links as link (link.index)}
      <span
        class="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-outline-variant bg-surface px-2 py-0.5 text-2xs font-semibold text-on-surface-variant"
        style="left: {link.x}px; top: {link.y}px;"
        aria-hidden="true"
      >{link.label}</span>
    {/each}

    <div
      class="absolute flex flex-col justify-center rounded-xl border border-dashed border-outline-variant bg-surface-container-low px-3"
      style="left: 0; top: {top(graph.entrants.row)}px; width: {CARD_W}px; height: {CARD_H}px;"
    >
      <span class="flex items-center gap-2 text-sm font-semibold"><Papicon icon="Users" size={15} /> {m.trn_studio_source_entrants()}</span>
      <span class="mt-1 text-xs text-on-surface-variant">{m.trn_studio_plays({ count: flow.entrants.plays })}</span>
      {#if flow.entrants.stops.length}
        <span class="mt-0.5 text-xs text-on-warning-container">{m.trn_graph_idle({ places: stopsLabel(null) })}</span>
      {/if}
    </div>
    {@render branchButton(null, CARD_W, top(graph.entrants.row) + CARD_H / 2, m.trn_studio_source_entrants())}

    {#each phases as phase, index (index)}
      {@const cell = graph.phases[index]}
      {@const node = flow.phases[index]}
      {@const current = index === selected}
      {@const faulty = overlaps.includes(index)}
      <button
        type="button"
        aria-pressed={current}
        class="absolute flex flex-col rounded-xl border px-3 py-2 text-left transition-colors {current ? 'border-primary bg-primary/10' : faulty ? 'border-warning bg-warning/10' : 'border-outline-variant bg-surface-container-low hover:border-primary/50'}"
        style="left: {left(cell.column)}px; top: {top(cell.row)}px; width: {CARD_W}px; height: {CARD_H}px;"
        onclick={() => onSelect(index)}
      >
        <span class="flex min-w-0 items-center gap-2">
          <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-2xs font-bold text-primary">{index + 1}</span>
          <span class="truncate text-sm font-semibold">{phaseName(phase, index)}</span>
        </span>
        <span class="mt-0.5 truncate text-xs text-on-surface-variant">{phaseSummary(phase)}</span>
        <span class="mt-auto text-xs font-medium {node.plays < 2 ? 'text-on-warning-container' : 'text-on-surface'}">{m.trn_studio_plays({ count: node.plays })}</span>
        <span class="sr-only">{m.trn_studio_from({ first: phase.source.first, last: phase.source.last, source: phase.source.phase === null ? m.trn_studio_source_entrants() : phaseName(phases[phase.source.phase], phase.source.phase) })}</span>
        {#if node.stops.length}
          <span class="truncate text-xs text-on-surface-variant">{m.trn_graph_stops({ places: stopsLabel(index) })}</span>
        {/if}
      </button>
      {@render branchButton(index, left(cell.column) + CARD_W, top(cell.row) + CARD_H / 2, phaseName(phase, index))}
    {/each}
  </div>
</div>
