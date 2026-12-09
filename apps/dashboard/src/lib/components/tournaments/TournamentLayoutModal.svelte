<!--
  Affiches à la main pour le premier tour d'une phase : chaque participant reçoit
  un numéro de match (élimination, suisse), de poule ou de salon. Le tableau part
  de l'affiche actuelle ; « Revenir au tirage » rend la main aux têtes de série.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { nextPowerOfTwo, type TournamentLayout, type TournamentPhase, type TournamentPhaseView } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Modal from '../Modal.svelte';
  import Button from '../ui/Button.svelte';
  import { phaseName } from './tournamentLabels';

  let {
    open = $bindable(false),
    phase,
    view,
    onSave,
  }: {
    open?: boolean;
    phase: TournamentPhase;
    view: TournamentPhaseView;
    /** null : revenir au placement automatique. */
    onSave: (layout: TournamentLayout | null) => Promise<boolean>;
  } = $props();

  const pairs = $derived(phase.kind === 'SINGLE' || phase.kind === 'DOUBLE' || phase.kind === 'SWISS');
  const entrants = $derived(view.entrants.filter((entrant) => !entrant.placeholder));
  const boxCount = $derived.by(() => {
    const n = entrants.length;
    if (phase.kind === 'SINGLE' || phase.kind === 'DOUBLE') return nextPowerOfTwo(n) / 2;
    if (phase.kind === 'SWISS') return Math.ceil(n / 2);
    if (phase.kind === 'GROUPS') return phase.groupCount;
    return Math.ceil(n / phase.lobbySize);
  });

  /** Numéro de case (0..boxCount-1) de chaque participant. */
  let boxOf = $state<Record<string, number>>({});
  let saving = $state(false);

  /** Case de chacun dans l'affiche actuelle, lue sur le premier tour du tableau. */
  function currentBoxes(): Record<string, number> {
    const boxes: Record<string, number> = {};
    if (view.kind === 'GROUPS') {
      view.stages.forEach((stage, g) => stage.table?.forEach((row) => boxes[row.entrant.id] = g));
    } else {
      const first = view.stages[0]?.rounds[0] ?? [];
      first.forEach((match, i) => match.slots.forEach((slot) => { if (slot) boxes[slot.id] = i; }));
    }
    return boxes;
  }

  // Une mise à jour du tableau pendant l'édition n'efface pas les choix en cours.
  $effect(() => {
    if (open) boxOf = untrack(currentBoxes);
  });

  const sizes = $derived.by(() => {
    const counts = Array.from({ length: boxCount }, () => 0);
    for (const entrant of entrants) {
      const box = boxOf[entrant.id];
      if (box !== undefined && box < boxCount) counts[box]++;
    }
    return counts;
  });
  const missing = $derived(entrants.some((entrant) => boxOf[entrant.id] === undefined || boxOf[entrant.id] >= boxCount));
  const error = $derived(
    missing ? m.trn_layout_missing()
      : pairs && sizes.some((size) => size > 2) ? m.trn_layout_pair_full()
      : phase.kind === 'GROUPS' && sizes.some((size) => size === 1) ? m.trn_layout_group_alone()
      : null,
  );

  function build(): TournamentLayout {
    const rooms: (string | null)[][] = Array.from({ length: boxCount }, () => []);
    for (const entrant of entrants) rooms[boxOf[entrant.id]].push(entrant.id);
    if (!pairs) return rooms.filter((room) => room.length > 0);
    // Un match à un seul joueur est une exemption ; un match vide disparaît (le moteur complète l'arbre).
    return rooms.filter((room) => room.length > 0).map((room) => (room.length === 1 ? [room[0], null] : room));
  }

  async function save(layout: TournamentLayout | null) {
    saving = true;
    try {
      if (await onSave(layout)) open = false;
    } finally {
      saving = false;
    }
  }

  const boxLabel = (box: number) =>
    pairs ? m.trn_layout_match({ n: box + 1 }) : phase.kind === 'GROUPS' ? m.trn_stage_group({ letter: String.fromCharCode(65 + box) }) : m.trn_lobby({ n: box + 1 });
</script>

<Modal bind:open onClose={() => open = false} size="lg" title={m.trn_layout_title()} subtitle={phaseName(phase, view.index)}>
  <div class="space-y-4">
    <p class="text-sm text-on-surface-variant">{pairs ? m.trn_layout_desc_pairs() : m.trn_layout_desc_rooms()}</p>
    <ul class="grid gap-2 sm:grid-cols-2">
      {#each entrants as entrant (entrant.id)}
        <li class="flex items-center gap-3 rounded-xl border border-outline-variant bg-surface-container-low px-3 py-2">
          <span class="w-6 shrink-0 text-right text-xs tabular-nums text-on-surface-variant">{entrant.seed}</span>
          <span class="min-w-0 flex-1 truncate text-sm font-medium">{entrant.name}</span>
          <select class="input w-32" aria-label={m.trn_layout_box_of({ name: entrant.name })} bind:value={boxOf[entrant.id]}>
            {#each sizes as size, box (box)}<option value={box}>{boxLabel(box)} ({size})</option>{/each}
          </select>
        </li>
      {/each}
    </ul>
    {#if error}<p class="text-xs text-error" role="alert">{error}</p>{/if}
  </div>

  {#snippet footer()}
    <div class="flex flex-wrap justify-between gap-2">
      <Button variant="ghost" icon="Sparkles" loading={saving} disabled={!phase.layout} onclick={() => save(null)}>{m.trn_layout_reset()}</Button>
      <div class="flex gap-2">
        <Button variant="ghost" onclick={() => open = false}>{m.trn_btn_close()}</Button>
        <Button variant="primary" icon="Check" loading={saving} disabled={!!error} disabledReason={error ?? undefined} onclick={() => save(build())}>{m.trn_btn_save()}</Button>
      </div>
    </div>
  {/snippet}
</Modal>
