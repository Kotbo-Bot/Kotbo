<!--
  Une phase du tournoi, rendue selon son format : arbres pour l'élimination,
  classement et rondes pour les poules et la suisse, salons et manches pour les points.
-->
<script lang="ts">
  import { tournamentCuts, type TournamentMatch, type TournamentPhaseView } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Callout from '../ui/Callout.svelte';
  import TournamentBracket from './TournamentBracket.svelte';
  import TournamentHeatCard from './TournamentHeatCard.svelte';
  import TournamentMatchCard from './TournamentMatchCard.svelte';
  import TournamentTable from './TournamentTable.svelte';
  import { roundTitle, stageTitle } from './tournamentLabels';

  let {
    view,
    avatarOf,
    onOpen,
    followed = null,
  }: {
    view: TournamentPhaseView;
    avatarOf: (id: string) => string | null;
    onOpen?: (match: TournamentMatch) => void;
    /** Participant suivi : ses matchs restent allumés tant qu'on n'en survole pas un autre. */
    followed?: string | null;
  } = $props();

  let hovered = $state<string | null>(null);
  const lit = () => hovered ?? followed;
  const hover = (id: string | null) => { hovered = id; };

  const groupCount = $derived(view.stages.filter((stage) => stage.kind === 'group').length);
  /** Lignes là où le classement change de destination (tranches vers d'autres phases). */
  const cuts = $derived(tournamentCuts(view.flow, view.kind === 'GROUPS' ? groupCount : 1));
</script>

<div class="space-y-6">
  {#if view.layout === 'ignored'}
    <Callout variant="warning"><p>{m.trn_layout_ignored()}</p></Callout>
  {/if}

  {#if view.kind === 'GROUPS'}
    <div class="grid gap-6 lg:grid-cols-2">
      {#each view.stages as stage (stage.id)}
        <section class="space-y-3" aria-label={stageTitle(stage, view.kind)}>
          <h4 class="text-sm font-semibold">{stageTitle(stage, view.kind)}</h4>
          {#if stage.table}
            <TournamentTable rows={stage.table} kind="group" {cuts} {avatarOf} bind:highlight={lit, hover} />
          {/if}
          {#each stage.rounds as round, r (r)}
            <div class="space-y-1.5">
              <p class="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{roundTitle(stage, r)}</p>
              <div class="flex flex-wrap gap-2">
                {#each round as match (match.number)}<TournamentMatchCard {match} {avatarOf} bind:highlight={lit, hover} {onOpen} />{/each}
              </div>
            </div>
          {/each}
        </section>
      {/each}
    </div>
  {:else}
    {#each view.stages as stage (stage.id)}
      <section class="space-y-3" aria-label={stageTitle(stage, view.kind)}>
        {#if view.stages.length > 1 || stage.kind !== 'bracket'}
          <h4 class="text-sm font-semibold">{stageTitle(stage, view.kind)}</h4>
        {/if}
        {#if stage.kind === 'bracket'}
          <TournamentBracket {stage} {avatarOf} bind:highlight={lit, hover} {onOpen} />
        {:else}
          <div class="grid gap-6 xl:grid-cols-[minmax(18rem,24rem)_1fr]">
            {#if stage.table}
              <div class="min-w-0">
                <TournamentTable rows={stage.table} kind={stage.kind === 'swiss' ? 'swiss' : 'points'} {cuts} {avatarOf} bind:highlight={lit, hover} />
              </div>
            {/if}
            <div class="min-w-0 space-y-4 overflow-x-auto pb-2">
              {#each stage.rounds as round, r (r)}
                <div class="space-y-1.5">
                  <p class="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{roundTitle(stage, r)}</p>
                  <div class="flex flex-wrap gap-2">
                    {#each round as match, lobby (match.number)}
                      {#if match.kind === 'heat'}
                        <TournamentHeatCard {match} lobby={lobby + 1} {avatarOf} bind:highlight={lit, hover} {onOpen} />
                      {:else}
                        <TournamentMatchCard {match} {avatarOf} bind:highlight={lit, hover} {onOpen} />
                      {/if}
                    {/each}
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      </section>
    {/each}
  {/if}
</div>
