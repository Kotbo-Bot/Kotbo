<!--
  Une phase du tournoi, rendue selon son format : arbres pour l'élimination,
  classement et rondes pour les poules et la suisse, salons et manches pour les points.
-->
<script lang="ts">
  import type { TournamentMatch, TournamentPhase, TournamentPhaseView } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Callout from '../ui/Callout.svelte';
  import TournamentBracket from './TournamentBracket.svelte';
  import TournamentHeatCard from './TournamentHeatCard.svelte';
  import TournamentMatchCard from './TournamentMatchCard.svelte';
  import TournamentTable from './TournamentTable.svelte';
  import { roundTitle, stageTitle } from './tournamentLabels';

  let {
    view,
    phase,
    avatarOf,
    onOpen,
  }: {
    view: TournamentPhaseView;
    /** Réglages de la phase, pour marquer les places qualificatives. */
    phase: TournamentPhase | undefined;
    avatarOf: (id: string) => string | null;
    onOpen?: (match: TournamentMatch) => void;
  } = $props();

  let highlight = $state<string | null>(null);

  const groupCount = $derived(view.stages.filter((stage) => stage.kind === 'group').length);
  /** Qualifiés par poule quand le compte tombe juste ; sinon aucune marque, plutôt qu'une fausse. */
  const qualifiedPerTable = $derived.by(() => {
    const advance = phase?.advance ?? 0;
    if (view.kind !== 'GROUPS') return advance;
    return groupCount > 0 && advance % groupCount === 0 ? advance / groupCount : 0;
  });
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
            <TournamentTable rows={stage.table} kind="group" qualified={qualifiedPerTable} {avatarOf} bind:highlight />
          {/if}
          {#each stage.rounds as round, r (r)}
            <div class="space-y-1.5">
              <p class="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{roundTitle(stage, r)}</p>
              <div class="flex flex-wrap gap-2">
                {#each round as match (match.number)}<TournamentMatchCard {match} {avatarOf} bind:highlight {onOpen} />{/each}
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
          <TournamentBracket {stage} {avatarOf} bind:highlight {onOpen} />
        {:else}
          <div class="grid gap-6 xl:grid-cols-[minmax(18rem,24rem)_1fr]">
            {#if stage.table}
              <div class="min-w-0">
                <TournamentTable rows={stage.table} kind={stage.kind === 'swiss' ? 'swiss' : 'points'} qualified={qualifiedPerTable} {avatarOf} bind:highlight />
              </div>
            {/if}
            <div class="min-w-0 space-y-4 overflow-x-auto pb-2">
              {#each stage.rounds as round, r (r)}
                <div class="space-y-1.5">
                  <p class="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">{roundTitle(stage, r)}</p>
                  <div class="flex flex-wrap gap-2">
                    {#each round as match, lobby (match.number)}
                      {#if match.kind === 'heat'}
                        <TournamentHeatCard {match} lobby={lobby + 1} {avatarOf} bind:highlight {onOpen} />
                      {:else}
                        <TournamentMatchCard {match} {avatarOf} bind:highlight {onOpen} />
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
