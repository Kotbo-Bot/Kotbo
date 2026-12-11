<!--
  Tirage au sort en direct : les noms sortent un par un. Le serveur dit seul où on en est ;
  la page qui l'affiche se relit au rythme du tirage, et ne connaît pas la suite.
-->
<script lang="ts">
  import { tournamentSeeds, type TournamentBoard, type TournamentDrawState } from '@kotbo/shared';
  import { m } from '../../i18n';
  import TournamentEntrantLabel from './TournamentEntrantLabel.svelte';
  import TournamentProgressBar from './TournamentProgressBar.svelte';

  let {
    draw,
    board,
    avatarOf,
  }: {
    draw: TournamentDrawState;
    board: TournamentBoard;
    avatarOf: (id: string) => string | null;
  } = $props();

  /** Du dernier sorti au premier. */
  const drawn = $derived.by(() => {
    const seeds = tournamentSeeds(board);
    return board.standings.map((row) => row.entrant).filter((entrant) => seeds.has(entrant.id)).sort((a, b) => b.seed - a.seed);
  });
  const last = $derived(drawn[0] ?? null);
</script>

<div class="space-y-4 rounded-xl border border-primary/30 bg-primary/5 p-5 text-center">
  <p class="text-sm font-semibold">{m.trn_draw_title()}</p>
  {#if last}
    <!-- La clé rejoue l'entrée à chaque nouveau nom. -->
    {#key last.id}
      <p class="text-2xl font-semibold wrap-break-word animate-in slide-up" role="status">{last.seed}. {last.name}</p>
    {/key}
  {:else}
    <p class="text-sm text-on-surface-variant" role="status">{m.trn_draw_soon()}</p>
  {/if}
  <TournamentProgressBar value={draw.revealed} total={draw.total} />
  <p class="text-xs tabular-nums text-on-surface-variant">{m.trn_draw_progress({ count: draw.revealed, total: draw.total })}</p>
  {#if drawn.length > 1}
    <ol class="flex flex-wrap justify-center gap-2 text-sm">
      {#each drawn.slice(1) as entrant (entrant.id)}
        <li class="flex max-w-full items-center gap-1.5 rounded-full border border-outline-variant bg-surface-card px-2.5 py-1">
          <span class="text-xs tabular-nums text-on-surface-variant">{entrant.seed}</span>
          <TournamentEntrantLabel {entrant} avatarUrl={avatarOf(entrant.id)} empty="" />
        </li>
      {/each}
    </ol>
  {/if}
</div>
