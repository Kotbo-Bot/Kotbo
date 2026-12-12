<!--
  Mode simple du studio : les formats prêts à l'emploi en cartes (petit schéma, nom,
  à qui il convient), et une aide au choix en trois questions qui coche le format
  conseillé. Un format choisi se règle ensuite pour le nombre de joueurs attendu.
-->
<script lang="ts">
  import {
    TOURNAMENT_PRESETS,
    readTournamentPhases,
    recommendTournamentPreset,
    type TournamentGuideAnswers,
    type TournamentPresetId,
  } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import Field from '../ui/Field.svelte';
  import TournamentMiniGraph from './TournamentMiniGraph.svelte';
  import { PRESETS } from './tournamentLabels';

  let {
    active,
    players,
    onPick,
  }: {
    /** Format que suivent les phases, ou null. */
    active: TournamentPresetId | null;
    /** Joueurs attendus, pour pré-remplir l'aide au choix. */
    players: number;
    /** Choisir un format, réglé pour `players` joueurs. */
    onPick: (id: TournamentPresetId, players: number) => void;
  } = $props();

  const shapes = TOURNAMENT_PRESETS.map((preset) => ({ id: preset.id, phases: readTournamentPhases(preset.phases) }));

  let guideOpen = $state(false);
  let answers = $state<TournamentGuideAnswers>({ players: 0, style: 'duel', everyoneSeveral: false });
  let advised = $state<TournamentPresetId | null>(null);

  function openGuide() {
    answers.players = players;
    advised = null;
    guideOpen = true;
  }

  function advise() {
    const count = Math.max(2, Math.round(answers.players) || 2);
    advised = recommendTournamentPreset({ ...answers, players: count });
    onPick(advised, count);
  }
</script>

{#snippet choice(name: string, value: boolean, current: boolean, label: string, onChange: (value: boolean) => void)}
  <label class="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm transition-colors {current === value ? 'border-primary bg-primary/10' : 'border-outline-variant hover:border-primary/50'}">
    <input type="radio" {name} class="accent-primary" checked={current === value} onchange={() => onChange(value)} />
    {label}
  </label>
{/snippet}

<div class="space-y-4">
  {#if guideOpen}
    <section class="space-y-3 rounded-xl border border-outline-variant bg-surface-container-low p-4" aria-labelledby="trn-guide-title">
      <div class="flex items-start justify-between gap-3">
        <h4 id="trn-guide-title" class="flex items-center gap-2 text-sm font-semibold"><Papicon icon="Sparkles" size={15} /> {m.trn_guide_title()}</h4>
        <Button size="sm" variant="ghost" icon="X" onclick={() => guideOpen = false}>{m.trn_guide_close()}</Button>
      </div>
      <div class="grid gap-4 md:grid-cols-3">
        <Field id="trn-guide-players" label={m.trn_guide_players()}>
          {#snippet children(id)}
            <input {id} type="number" class="input" min="2" max="1024" bind:value={answers.players} />
          {/snippet}
        </Field>
        <fieldset class="space-y-1.5">
          <legend class="mb-1.5 text-sm font-medium">{m.trn_guide_style()}</legend>
          {@render choice('trn-guide-style', true, answers.style === 'duel', m.trn_guide_style_duel(), (on) => answers.style = on ? 'duel' : 'ffa')}
          {@render choice('trn-guide-style', false, answers.style === 'duel', m.trn_guide_style_ffa(), (on) => answers.style = on ? 'duel' : 'ffa')}
        </fieldset>
        <fieldset class="space-y-1.5">
          <legend class="mb-1.5 text-sm font-medium">{m.trn_guide_several()}</legend>
          {@render choice('trn-guide-several', true, answers.everyoneSeveral, m.trn_guide_several_yes(), (on) => answers.everyoneSeveral = on)}
          {@render choice('trn-guide-several', false, answers.everyoneSeveral, m.trn_guide_several_no(), (on) => answers.everyoneSeveral = on)}
        </fieldset>
      </div>
      <div class="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" icon="Sparkles" onclick={advise}>{m.trn_guide_submit()}</Button>
        {#if advised}
          <p class="text-sm" role="status">{m.trn_guide_result({ format: PRESETS[advised].label() })}</p>
        {/if}
      </div>
    </section>
  {:else}
    <Button size="sm" variant="ghost" icon="Sparkles" onclick={openGuide}>{m.trn_guide_open()}</Button>
  {/if}

  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4" role="radiogroup" aria-label={m.trn_presets_label()}>
    {#each shapes as shape (shape.id)}
      {@const on = active === shape.id}
      <button
        type="button"
        role="radio"
        aria-checked={on}
        class="flex flex-col gap-2 rounded-xl border p-3 text-left transition-colors {on ? 'border-primary bg-primary/10' : 'border-outline-variant hover:border-primary/50'}"
        onclick={() => onPick(shape.id, players)}
      >
        <TournamentMiniGraph phases={shape.phases} />
        <span class="flex items-center gap-2 text-sm font-semibold">
          {#if on}<Papicon icon="Check" size={14} class="text-primary" />{/if}
          {PRESETS[shape.id].label()}
        </span>
        <span class="text-xs text-on-surface-variant">{PRESETS[shape.id].hint()}</span>
      </button>
    {/each}
  </div>
</div>
