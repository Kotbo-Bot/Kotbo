<!--
  Un arbre d'élimination en colonnes, reliées par des traits. Chaque match se place
  au milieu des deux qui l'alimentent ; un tour qui garde autant de matchs (tableau
  des perdants) reste aligné sur le précédent. Sur téléphone, un seul tour à la fois.
-->
<script lang="ts">
  import type { TournamentMatch, TournamentStage } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Button from '../ui/Button.svelte';
  import TournamentMatchCard from './TournamentMatchCard.svelte';
  import { roundTitle } from './tournamentLabels';

  let {
    stage,
    avatarOf,
    highlight = $bindable(null),
    onOpen,
  }: {
    stage: TournamentStage;
    avatarOf: (id: string) => string | null;
    highlight?: string | null;
    onOpen?: (match: TournamentMatch) => void;
  } = $props();

  /** Hauteur d'un match (deux lignes de 32 px et leurs bordures, plus celle de l'heure), écart vertical, largeur d'une colonne. */
  const CARD_H = $derived(stage.rounds.flat().some((match) => match.schedule) ? 87 : 67);
  const UNIT = $derived(CARD_H + 16);
  const CARD_W = 208;
  const COL_W = CARD_W + 48;

  /** Tour montré sur téléphone : celui qui se joue, jusqu'à ce que le visiteur en choisisse un autre. */
  let picked = $state<number | null>(null);
  const current = $derived.by(() => {
    const playing = stage.rounds.findIndex((round) => round.some((match) => match.status === 'ready' || match.status === 'waiting'));
    const fallback = playing < 0 ? stage.rounds.length - 1 : playing;
    return Math.min(picked ?? fallback, stage.rounds.length - 1);
  });
  const shown = $derived((stage.rounds[current] ?? []).filter((match) => match.status !== 'bye'));

  const layout = $derived.by(() => {
    const ys: number[][] = [];
    stage.rounds.forEach((round, r) => {
      const previous = ys[r - 1];
      if (!previous) {
        ys.push(round.map((_, i) => i * UNIT + UNIT / 2));
      } else if (round.length * 2 === previous.length) {
        ys.push(round.map((_, i) => (previous[2 * i] + previous[2 * i + 1]) / 2));
      } else if (round.length === previous.length) {
        ys.push([...previous]);
      } else {
        const step = (Math.max(...previous, 0) + UNIT / 2) / Math.max(round.length, 1);
        ys.push(round.map((_, i) => i * step + step / 2));
      }
    });
    const lines: string[] = [];
    ys.forEach((column, r) => {
      const previous = ys[r - 1];
      if (!previous) return;
      const x0 = (r - 1) * COL_W + CARD_W;
      const x1 = r * COL_W;
      const mid = (x0 + x1) / 2;
      const halving = column.length * 2 === previous.length;
      column.forEach((y, i) => {
        const feeders = halving ? [previous[2 * i], previous[2 * i + 1]] : column.length === previous.length ? [previous[i]] : [];
        for (const from of feeders) lines.push(`M${x0} ${from}H${mid}V${y}H${x1}`);
      });
    });
    const height = Math.max(...ys.flat(), 0) + UNIT / 2;
    return { ys, lines, height, width: Math.max(stage.rounds.length * COL_W - (COL_W - CARD_W), CARD_W) };
  });
</script>

<div class="space-y-3 sm:hidden">
  {#if stage.rounds.length > 1}
    <div class="flex items-center justify-between gap-2">
      <Button size="sm" variant="ghost" icon="ChevronLeft" aria-label={m.trn_round_previous()} disabled={current === 0} onclick={() => picked = current - 1} />
      <p class="text-sm font-semibold" aria-live="polite">{roundTitle(stage, current)} <span class="text-xs font-normal tabular-nums text-on-surface-variant">({current + 1}/{stage.rounds.length})</span></p>
      <Button size="sm" variant="ghost" icon="ChevronRight" aria-label={m.trn_round_next()} disabled={current >= stage.rounds.length - 1} onclick={() => picked = current + 1} />
    </div>
  {/if}
  <ul class="space-y-2">
    {#each shown as match (match.number)}
      <li><TournamentMatchCard {match} {avatarOf} bind:highlight {onOpen} wide /></li>
    {:else}
      <li class="text-sm text-on-surface-variant">{m.trn_round_all_byes()}</li>
    {/each}
  </ul>
</div>

<div class="hidden overflow-x-auto pb-2 sm:block">
  <div class="relative" style="width: {layout.width}px">
    <div class="flex" style="gap: {COL_W - CARD_W}px">
      {#each stage.rounds as _, r (r)}
        <p class="shrink-0 text-xs font-semibold uppercase tracking-wide text-on-surface-variant" style="width: {CARD_W}px">{roundTitle(stage, r)}</p>
      {/each}
    </div>
    <div class="relative mt-2" style="height: {layout.height}px">
      <svg class="pointer-events-none absolute inset-0 text-outline-variant" width={layout.width} height={layout.height} aria-hidden="true">
        {#each layout.lines as d, i (i)}<path {d} fill="none" stroke="currentColor" stroke-width="1.5" />{/each}
      </svg>
      {#each stage.rounds as round, r (r)}
        {#each round as match, i (match.number)}
          <div class="absolute flex items-center" style="left: {r * COL_W}px; top: {layout.ys[r][i] - CARD_H / 2}px; height: {CARD_H}px">
            <TournamentMatchCard {match} {avatarOf} bind:highlight {onOpen} />
          </div>
        {/each}
      {/each}
    </div>
  </div>
</div>
