<!--
  « Suivre un joueur » sur la page publique : on choisit un nom, son prochain match
  s'affiche ici et son parcours reste allumé dans le tableau. Le choix est gardé dans ce
  navigateur, tournoi par tournoi.
-->
<script lang="ts">
  import { memberMatchState, type PublicTournamentEntrant, type TournamentBoard, type TournamentMatch } from '@kotbo/shared';
  import { m } from '../../i18n';
  import SearchableSelect from '../SearchableSelect.svelte';
  import Field from '../ui/Field.svelte';
  import { opponentName, scheduleText } from './tournamentLabels';

  let {
    tournamentId,
    entrants,
    board,
    followed = $bindable(null),
  }: {
    tournamentId: string;
    entrants: PublicTournamentEntrant[];
    board: TournamentBoard;
    followed?: string | null;
  } = $props();

  const storageKey = $derived(`kotbo:tournament-follow:${tournamentId}`);

  // Stockage coupé (navigation privée) : le choix tient le temps de la visite.
  $effect(() => {
    try {
      followed = localStorage.getItem(storageKey);
    } catch {
      followed = null;
    }
  });

  function follow(id: string | null) {
    followed = id || null;
    try {
      if (followed) localStorage.setItem(storageKey, followed);
      else localStorage.removeItem(storageKey);
    } catch {
      // Rien à faire : le choix reste affiché.
    }
  }

  /** Une équipe se trouve aussi par le nom de ses joueurs. */
  const options = $derived(entrants.map((entrant) => ({ id: entrant.id, name: entrant.members.length ? `${entrant.name} (${entrant.members.join(', ')})` : entrant.name })));
  const known = $derived(entrants.some((entrant) => entrant.id === followed));

  const withSchedule = (text: string, match: TournamentMatch) => [text, scheduleText(match.schedule)].filter(Boolean).join(' · ');

  const lines = $derived.by((): string[] => {
    if (!followed || !known) return [];
    const state = memberMatchState(board, followed);
    switch (state.status) {
      case 'ready':
        return state.matches.map((match) =>
          withSchedule(m.trn_follow_ready({ number: match.number, opponents: match.slots.flatMap((slot) => (slot && slot.id !== followed ? [slot.name] : [])).join(', ') }), match));
      case 'waiting': return [withSchedule(m.trn_follow_next({ number: state.next.match.number, opponent: opponentName(state.next.opponent) }), state.next.match)];
      case 'out': return [m.trn_follow_out({ place: state.placement })];
      case 'withdrawn': return [m.trn_follow_withdrawn()];
      case 'idle': return [m.trn_follow_idle()];
    }
  });
</script>

<div class="grid items-start gap-3 sm:grid-cols-2">
  <Field id="trn-follow" label={m.trn_follow_label()}>
    {#snippet children(id)}
      <SearchableSelect {id} bind:value={() => (known ? followed : null), follow} {options} showId={false} placeholder={m.trn_follow_none()} />
    {/snippet}
  </Field>
  {#if lines.length}
    <ul class="space-y-1 rounded-xl bg-primary/5 px-3 py-2 text-sm" role="status">
      {#each lines as line (line)}<li>{line}</li>{/each}
    </ul>
  {/if}
</div>
