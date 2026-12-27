<!--
  Classement final du tournoi, toutes phases confondues : place, bilan, manches et
  points. Tant que le tableau n'est pas complet, les places restent provisoires.
-->
<script lang="ts">
  import type { TournamentBoard } from '@kotbo/shared';
  import { m } from '../../i18n';
  import TournamentEntrantLabel from './TournamentEntrantLabel.svelte';

  let {
    board,
    avatarOf,
  }: {
    board: TournamentBoard;
    avatarOf: (id: string) => string | null;
  } = $props();
</script>

<div class="overflow-x-auto">
  <table aria-label={m.a11y_tbl_standings()} class="w-full text-sm tabular-nums">
    <thead>
      <tr class="text-left text-xs text-on-surface-variant">
        <th scope="col" class="w-12 py-1.5 pr-2 font-medium">{m.trn_col_place()}</th>
        <th scope="col" class="py-1.5 pr-2 font-medium">{m.trn_col_entrant()}</th>
        <th scope="col" class="py-1.5 pr-2 text-right font-medium">{m.trn_col_record()}</th>
        <th scope="col" class="py-1.5 pr-2 text-right font-medium">{m.trn_col_sets()}</th>
        <th scope="col" class="py-1.5 text-right font-medium">{m.trn_col_points()}</th>
      </tr>
    </thead>
    <tbody>
      {#each board.standings as row (row.entrant.id)}
        <tr class="border-t border-outline-variant">
          <td class="py-2 pr-2 font-semibold {row.placement === 1 ? 'text-primary' : ''}">{row.placement ?? '-'}</td>
          <td class="max-w-0 py-2 pr-2"><TournamentEntrantLabel entrant={row.entrant} avatarUrl={avatarOf(row.entrant.id)} empty="" /></td>
          <td class="py-2 pr-2 text-right">{row.wins}-{row.losses}</td>
          <td class="py-2 pr-2 text-right text-on-surface-variant">{row.setsWon}-{row.setsLost}</td>
          <td class="py-2 text-right">{row.points}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
{#if !board.complete}<p class="mt-3 text-xs text-on-surface-variant">{m.trn_standings_running()}</p>{/if}
