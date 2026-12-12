<!--
  Une manche d'un salon aux points : ses joueurs, rangés par place une fois jouée, puis
  l'heure et le lieu s'ils sont fixés.
-->
<script lang="ts">
  import type { TournamentMatch } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import TournamentEntrantLabel from './TournamentEntrantLabel.svelte';
  import { scheduleText } from './tournamentLabels';

  let {
    match,
    lobby,
    avatarOf,
    highlight = $bindable(null),
    onOpen,
  }: {
    match: TournamentMatch;
    /** Numéro du salon, à partir de 1. */
    lobby: number;
    avatarOf: (id: string) => string | null;
    highlight?: string | null;
    onOpen?: (match: TournamentMatch) => void;
  } = $props();

  const playable = $derived(!!onOpen && match.status !== 'bye');
  const schedule = $derived(scheduleText(match.schedule));
  /** Joueurs dans l'ordre d'arrivée quand la manche est jouée, sinon dans l'ordre du salon. */
  const rows = $derived(
    match.slots
      .map((slot, i) => ({ slot, place: match.scores?.[i] ?? null }))
      .sort((a, b) => (a.place ?? 0) - (b.place ?? 0)),
  );
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<svelte:element
  this={playable ? 'button' : 'div'}
  type={playable ? 'button' : undefined}
  aria-label={playable ? m.trn_heat_aria({ lobby, number: match.number }) : undefined}
  onclick={playable ? () => onOpen?.(match) : undefined}
  class="w-56 shrink-0 rounded-lg border bg-surface-card text-left text-sm
    {match.status === 'ready' && onOpen ? 'border-primary/50' : 'border-outline-variant'}
    {playable ? 'hover:border-primary cursor-pointer' : ''}"
>
  <span class="flex items-center justify-between border-b border-outline-variant px-2 py-1.5 text-xs font-semibold text-on-surface-variant">
    <span>{m.trn_lobby({ n: lobby })}</span>
    <span class="tabular-nums">#{match.number}</span>
  </span>
  {#each rows as row, i (row.slot?.id ?? i)}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <span
      class="flex h-7 items-center gap-2 px-2 {row.slot && highlight === row.slot.id ? 'bg-primary/10' : ''}"
      onmouseenter={() => highlight = row.slot && !row.slot.placeholder ? row.slot.id : null}
      onmouseleave={() => highlight = null}
    >
      <span class="w-5 shrink-0 text-right text-2xs tabular-nums {row.place === 1 ? 'font-bold text-primary' : 'text-on-surface-variant'}">{row.place ?? ''}</span>
      <span class="min-w-0 flex-1"><TournamentEntrantLabel entrant={row.slot} avatarUrl={row.slot ? avatarOf(row.slot.id) : null} empty={m.trn_tbd()} /></span>
    </span>
  {/each}
  {#if schedule}
    <span class="flex items-center gap-1 border-t border-outline-variant px-2 py-1 text-2xs text-on-surface-variant" title={schedule}>
      <Papicon icon="Clock" size={10} /><span class="truncate">{schedule}</span>
    </span>
  {/if}
</svelte:element>
