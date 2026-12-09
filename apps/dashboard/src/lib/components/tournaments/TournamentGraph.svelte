<!--
  Canevas du studio : le tournoi en briques. Les inscrits à gauche, puis une colonne
  par profondeur ; chaque lien porte la tranche du classement qui part jouer la brique
  suivante. Cliquer une brique l'ouvre dans les réglages, son « + » en branche une
  nouvelle (les premiers, la suite du classement ou tout le monde), la corbeille la retire.
-->
<script lang="ts">
  import {
    tournamentBranchChoices,
    tournamentGraph,
    type TournamentBranchChoice,
    type TournamentFlow,
    type TournamentFlowNode,
    type TournamentPhase,
    type TournamentPlaceRange,
  } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import Menu, { type MenuItem } from '../ui/Menu.svelte';
  import { phaseName, phaseSummary } from './tournamentLabels';

  let {
    phases,
    flow,
    selected,
    overlaps = [],
    canBranch,
    canRemove,
    onSelect,
    onBranch,
    onRemove,
  }: {
    phases: TournamentPhase[];
    flow: TournamentFlow;
    /** Index de la brique ouverte dans les réglages. */
    selected: number;
    /** Briques qui reprennent des places déjà parties ailleurs. */
    overlaps?: number[];
    /** Brancher (avant le lancement, sous le plafond de briques) et retirer des briques. */
    canBranch: boolean;
    canRemove: boolean;
    onSelect: (index: number) => void;
    /** Brancher une brique sur une autre (son index), ou sur les inscrits (null), avec la tranche choisie. */
    onBranch: (from: number | null, slice: TournamentPlaceRange) => void;
    onRemove: (index: number) => void;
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

  const CHOICES: Record<TournamentBranchChoice['id'], { label: (c: TournamentBranchChoice) => string; description: () => string; icon: string }> = {
    top: { label: (c) => m.trn_graph_choice_top({ count: c.last }), description: () => m.trn_graph_choice_top_desc(), icon: 'trophy' },
    next: { label: (c) => m.trn_graph_choice_next({ first: c.first, last: c.last }), description: () => m.trn_graph_choice_next_desc(), icon: 'git-branch' },
    all: { label: (c) => m.trn_graph_choice_all({ count: c.last }), description: () => m.trn_graph_choice_all_desc(), icon: 'users' },
  };

  /** Les tranches qu'un + propose : jamais une brique vide. */
  const branchItems = (from: number | null, node: TournamentFlowNode): MenuItem[] =>
    tournamentBranchChoices(node).map((choice) => ({
      label: CHOICES[choice.id].label(choice),
      description: CHOICES[choice.id].description(),
      icon: CHOICES[choice.id].icon,
      onselect: () => onBranch(from, { first: choice.first, last: choice.last }),
    }));

  const stopsLabel = (index: number | null) => {
    const stops = (index === null ? flow.entrants : flow.phases[index]).stops;
    return stops.map((stop) => range(stop.first, stop.last)).join(', ');
  };
</script>

{#snippet branchMenu(from: number | null, node: TournamentFlowNode, x: number, y: number, name: string)}
  {@const items = canBranch ? branchItems(from, node) : []}
  {#if items.length}
    <div class="absolute rounded-full bg-surface" style="left: {x - 16}px; top: {y - 16}px;">
      <Menu {items} label={m.trn_graph_branch({ name })} icon="plus" />
    </div>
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
    {@render branchMenu(null, flow.entrants, CARD_W, top(graph.entrants.row) + CARD_H / 2, m.trn_studio_source_entrants())}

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
        <span class="flex min-w-0 items-center gap-2 {canRemove ? 'pr-7' : ''}">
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
      {#if canRemove}
        <button
          type="button"
          class="absolute flex h-7 w-7 items-center justify-center rounded-lg text-on-surface-variant transition-colors hover:bg-error/10 hover:text-error"
          style="left: {left(cell.column) + CARD_W - 32}px; top: {top(cell.row) + 4}px;"
          aria-label={m.trn_graph_remove({ name: phaseName(phase, index) })}
          title={m.trn_graph_remove({ name: phaseName(phase, index) })}
          onclick={() => onRemove(index)}
        >
          <Papicon icon="Trash" size={14} />
        </button>
      {/if}
      {@render branchMenu(index, node, left(cell.column) + CARD_W, top(cell.row) + CARD_H / 2, phaseName(phase, index))}
    {/each}
  </div>
</div>
