<!--
  Classement d'une poule, d'une ronde suisse ou d'une phase aux points. Les places
  qualificatives sont marquées d'un filet ; survoler une ligne allume les matchs du joueur.
-->
<script lang="ts">
  import type { TournamentTableRow } from '@kotbo/shared';
  import { m } from '../../i18n';
  import TournamentEntrantLabel from './TournamentEntrantLabel.svelte';

  let {
    rows,
    kind,
    qualified = 0,
    avatarOf,
    highlight = $bindable(null),
  }: {
    rows: TournamentTableRow[];
    kind: 'group' | 'swiss' | 'points';
    /** Nombre de premières places qui passent à la phase suivante (0 : aucune marque). */
    qualified?: number;
    avatarOf: (id: string) => string | null;
    highlight?: string | null;
  } = $props();
</script>

<table class="w-full text-sm tabular-nums">
  <thead>
    <tr class="text-left text-xs text-on-surface-variant">
      <th scope="col" class="w-8 py-1.5 pr-2 font-medium">#</th>
      <th scope="col" class="py-1.5 pr-2 font-medium">{m.trn_col_entrant()}</th>
      {#if kind === 'points'}
        <th scope="col" class="py-1.5 pr-2 text-right font-medium">{m.trn_col_played()}</th>
        <th scope="col" class="py-1.5 pr-2 text-right font-medium">{m.trn_col_firsts()}</th>
        <th scope="col" class="py-1.5 text-right font-medium">{m.trn_col_points()}</th>
      {:else}
        <th scope="col" class="py-1.5 pr-2 text-right font-medium">{m.trn_col_record()}</th>
        <th scope="col" class="py-1.5 pr-2 text-right font-medium">{m.trn_col_sets()}</th>
        {#if kind === 'swiss'}<th scope="col" class="py-1.5 text-right font-medium" title={m.trn_col_buchholz_hint()}>{m.trn_col_buchholz()}</th>{/if}
      {/if}
    </tr>
  </thead>
  <tbody>
    {#each rows as row (row.entrant.id)}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <tr
        class="border-t border-outline-variant {highlight === row.entrant.id ? 'bg-primary/10' : ''} {qualified > 0 && row.rank === qualified ? 'border-b-2 border-b-primary/40' : ''}"
        onmouseenter={() => highlight = row.entrant.placeholder ? null : row.entrant.id}
        onmouseleave={() => highlight = null}
      >
        <td class="py-1.5 pr-2 text-on-surface-variant">{row.rank}</td>
        <td class="max-w-0 py-1.5 pr-2"><TournamentEntrantLabel entrant={row.entrant} avatarUrl={avatarOf(row.entrant.id)} empty="" /></td>
        {#if kind === 'points'}
          <td class="py-1.5 pr-2 text-right">{row.played}</td>
          <td class="py-1.5 pr-2 text-right">{row.wins}</td>
          <td class="py-1.5 text-right font-semibold">{row.points}</td>
        {:else}
          <td class="py-1.5 pr-2 text-right font-semibold">{row.wins}-{row.losses}</td>
          <td class="py-1.5 pr-2 text-right text-on-surface-variant">{row.setsWon}-{row.setsLost}</td>
          {#if kind === 'swiss'}<td class="py-1.5 text-right text-on-surface-variant">{row.buchholz}</td>{/if}
        {/if}
      </tr>
    {/each}
  </tbody>
</table>
