<!--
  Un duel du tableau : deux lignes (tête de série, participant, score), le vainqueur
  en avant, puis l'heure et le lieu s'ils sont fixés. Survoler un participant allume tous
  ses matchs ; cliquer le match ouvre sa saisie (résultat, heure et lieu).
-->
<script lang="ts">
  import type { TournamentMatch } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import TournamentEntrantLabel from './TournamentEntrantLabel.svelte';
  import { duelMark, scheduleText } from './tournamentLabels';

  let {
    match,
    avatarOf,
    highlight = $bindable(null),
    onOpen,
    wide = false,
  }: {
    match: TournamentMatch;
    avatarOf: (id: string) => string | null;
    highlight?: string | null;
    /** Absent : lecture seule. */
    onOpen?: (match: TournamentMatch) => void;
    /** Prend toute la largeur, pour la liste d'un tour sur téléphone. */
    wide?: boolean;
  } = $props();

  const playable = $derived(!!onOpen && match.status !== 'bye');
  const schedule = $derived(scheduleText(match.schedule));
  const lit = $derived(!!highlight && match.slots.some((slot) => slot?.id === highlight));
  const empty = $derived(match.status === 'bye' ? m.trn_bye() : m.trn_tbd());
  const ariaLabel = $derived(m.trn_match_aria({
    number: match.number,
    a: match.slots[0]?.name ?? empty,
    b: match.slots[1]?.name ?? empty,
  }));
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<svelte:element
  this={playable ? 'button' : 'div'}
  title={m.trn_match_number({ number: match.number })}
  type={playable ? 'button' : undefined}
  aria-label={playable ? ariaLabel : undefined}
  onclick={playable ? () => onOpen?.(match) : undefined}
  class="match group relative {wide ? 'w-full' : 'w-52'} shrink-0 overflow-hidden rounded-lg border bg-surface-card text-left text-sm transition-colors
    {match.status === 'waiting' ? 'border-dashed border-outline-variant' : 'border-outline-variant'}
    {match.status === 'ready' && onOpen ? 'border-primary/50' : ''}
    {lit ? 'ring-2 ring-primary' : ''}
    {playable ? 'hover:border-primary cursor-pointer' : ''}"
>
  {#each match.slots as slot, index (index)}
    {@const won = match.winner === index}
    {@const lost = match.status === 'done' && match.winner !== null && !won}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span
      class="flex h-8 items-center gap-2 px-2 {index === 0 ? 'border-b border-outline-variant' : ''} {slot && highlight === slot.id ? 'bg-primary/10' : ''}"
      onmouseenter={() => highlight = slot && !slot.placeholder ? slot.id : null}
      onmouseleave={() => highlight = null}
    >
      <span class="w-4 shrink-0 text-right text-2xs tabular-nums text-on-surface-variant">{slot && !slot.placeholder ? slot.seed : ''}</span>
      <span class="min-w-0 flex-1 {won ? 'font-semibold text-on-surface' : lost ? 'text-on-surface-variant' : 'text-on-surface'}">
        <TournamentEntrantLabel entrant={slot} avatarUrl={slot ? avatarOf(slot.id) : null} {empty} />
      </span>
      <span class="flex h-6 min-w-6 items-center justify-center rounded px-1 text-xs font-semibold tabular-nums {won ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface'}">
        {duelMark(match, index)}
      </span>
    </span>
  {/each}
  {#if schedule}
    <span class="flex h-5 items-center gap-1 truncate border-t border-outline-variant px-2 text-2xs text-on-surface-variant" title={schedule}>
      <Papicon icon="Clock" size={10} /><span class="truncate">{schedule}</span>
    </span>
  {/if}
</svelte:element>
