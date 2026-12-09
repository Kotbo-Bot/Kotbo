<!--
  Saisie d'un résultat. Duel : un clic sur le vainqueur suffit en BO1, sinon les
  manches de chacun. Manche à points : la place de chaque joueur. Le staff peut
  aussi effacer un résultat ; les matchs qui en découlaient se remettent en attente.
-->
<script lang="ts">
  import { winsNeeded, type TournamentMatch } from '@kotbo/shared';
  import { clearTournamentResult, saveTournamentResult } from '../../api/tournamentsModule';
  import { m } from '../../i18n';
  import Modal from '../Modal.svelte';
  import Button from '../ui/Button.svelte';
  import TournamentEntrantLabel from './TournamentEntrantLabel.svelte';

  let {
    match = $bindable(null),
    tournamentId,
    avatarOf,
    onDone,
  }: {
    match: TournamentMatch | null;
    tournamentId: string;
    avatarOf: (id: string) => string | null;
    onDone?: () => void;
  } = $props();

  let scores = $state<number[]>([0, 0]);
  let places = $state<number[]>([]);
  let busy = $state(false);
  let lastNumber: number | null = null;

  $effect(() => {
    if (!match) {
      lastNumber = null;
      return;
    }
    if (lastNumber === match.number) return;
    lastNumber = match.number;
    scores = match.kind === 'duel' ? [...(match.scores ?? [0, 0])] : [0, 0];
    places = match.kind === 'heat' ? [...(match.scores ?? match.slots.map((_, i) => i + 1))] : [];
  });

  const need = $derived(match ? winsNeeded(match.bestOf) : 1);
  const scoreValid = $derived(Math.max(scores[0], scores[1]) === need && Math.min(scores[0], scores[1]) < need && Math.min(...scores) >= 0);
  const placesValid = $derived(places.length > 0 && [...places].sort((a, b) => a - b).every((place, i) => place === i + 1));
  const ref = $derived(match ? { phase: match.phase, stage: match.stage, round: match.round, position: match.position } : null);

  async function act(task: () => Promise<boolean>) {
    busy = true;
    try {
      if (await task()) {
        match = null;
        onDone?.();
      }
    } finally {
      busy = false;
    }
  }

  const save = (result: { scores: number[] } | { places: number[] }) => ref && act(() => saveTournamentResult(tournamentId, ref, result));
  const clear = () => ref && act(() => clearTournamentResult(tournamentId, ref));
  /** BO1 : le vainqueur d'un clic. */
  const winner = (index: number) => save({ scores: index === 0 ? [need, 0] : [0, need] });
</script>

<Modal
  open={!!match}
  onClose={() => match = null}
  size="md"
  title={match ? m.trn_result_title({ number: match.number }) : ''}
  subtitle={match && match.kind === 'duel' ? `BO${match.bestOf}` : undefined}
>
  {#if match?.kind === 'duel'}
    <div class="space-y-3">
      {#each match.slots as slot, index (index)}
        <div class="flex items-center gap-3 rounded-xl border border-outline-variant bg-surface-container-low p-3">
          <span class="min-w-0 flex-1 text-sm font-medium">
            <TournamentEntrantLabel entrant={slot} avatarUrl={slot ? avatarOf(slot.id) : null} empty={m.trn_tbd()} />
          </span>
          {#if match.bestOf === 1}
            <Button size="sm" variant={match.winner === index ? 'primary' : 'secondary'} icon="Crown" loading={busy} onclick={() => winner(index)}>{m.trn_result_wins()}</Button>
          {:else}
            <input
              type="number"
              class="input w-20 text-center tabular-nums"
              min="0"
              max={need}
              aria-label={m.trn_result_sets_of({ name: slot?.name ?? '' })}
              bind:value={scores[index]}
            />
          {/if}
        </div>
      {/each}
      {#if match.bestOf > 1}
        <p class="text-xs text-on-surface-variant">{m.trn_result_need({ count: need })}</p>
      {/if}
    </div>
  {:else if match?.kind === 'heat'}
    <ul class="space-y-2">
      {#each match.slots as slot, index (slot?.id ?? index)}
        <li class="flex items-center gap-3 rounded-xl border border-outline-variant bg-surface-container-low px-3 py-2">
          <span class="min-w-0 flex-1 text-sm font-medium">
            <TournamentEntrantLabel entrant={slot} avatarUrl={slot ? avatarOf(slot.id) : null} empty={m.trn_tbd()} />
          </span>
          <select class="input w-24 tabular-nums" aria-label={m.trn_result_place_of({ name: slot?.name ?? '' })} bind:value={places[index]}>
            {#each match.slots as _, place (place)}<option value={place + 1}>{m.trn_place({ place: place + 1 })}</option>{/each}
          </select>
        </li>
      {/each}
    </ul>
    {#if !placesValid}<p class="mt-2 text-xs text-error" role="alert">{m.trn_result_places_invalid()}</p>{/if}
  {/if}

  {#snippet footer()}
    <div class="flex flex-wrap justify-between gap-2">
      {#if match?.status === 'done'}
        <Button variant="ghost" icon="RotateCcw" loading={busy} onclick={clear}>{m.trn_result_clear()}</Button>
      {:else}
        <span></span>
      {/if}
      <div class="flex gap-2">
        <Button variant="ghost" onclick={() => match = null}>{m.trn_btn_close()}</Button>
        {#if match?.kind === 'duel' && match.bestOf > 1}
          <Button variant="primary" icon="Check" loading={busy} disabled={!scoreValid} disabledReason={m.trn_result_need({ count: need })} onclick={() => save({ scores: [...scores] })}>{m.trn_btn_save()}</Button>
        {:else if match?.kind === 'heat'}
          <Button variant="primary" icon="Check" loading={busy} disabled={!placesValid} disabledReason={m.trn_result_places_invalid()} onclick={() => save({ places: [...places] })}>{m.trn_btn_save()}</Button>
        {/if}
      </div>
    </div>
  {/snippet}
</Modal>
