<!--
  Création et réglages d'un tournoi : texte, salon, places, rôles, puis les phases.
  Un format classique se choisit en un clic ; chaque phase reste réglable ensuite.
  Une fois le tournoi lancé, seuls le texte et le nom des phases changent.
-->
<script lang="ts">
  import {
    TOURNAMENT_BEST_OF,
    TOURNAMENT_DESCRIPTION_MAX,
    TOURNAMENT_MAX_PHASES,
    TOURNAMENT_PHASE_NAME_MAX,
    TOURNAMENT_PRESETS,
    TOURNAMENT_TITLE_MAX,
    readTournamentPhases,
    tournamentPresetOf,
    validateTournamentDetails,
    type TournamentPhase,
    type TournamentPhaseKind,
    type TournamentPresetId,
  } from '@kotbo/shared';
  import { createTournament, updateTournament, type TournamentSummary } from '../../api/tournamentsModule';
  import { m } from '../../i18n';
  import Modal from '../Modal.svelte';
  import SearchableSelect from '../SearchableSelect.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import Field from '../ui/Field.svelte';
  import { PHASE_KINDS, phaseName } from './tournamentLabels';

  let {
    open = $bindable(false),
    tournament = null,
    roles,
    channels,
    onDone,
  }: {
    open?: boolean;
    tournament?: Omit<TournamentSummary, 'entrantCount'> | null;
    roles: Array<{ id: string; name: string }>;
    channels: Array<{ id: string; name: string }>;
    onDone?: () => void;
  } = $props();

  /** Ligne de l'éditeur : tous les réglages de tous les formats, pour garder les valeurs en changeant de format. */
  type PhaseRow = {
    key: number;
    kind: TournamentPhaseKind;
    name: string;
    bestOf: number;
    advance: number;
    finalBestOf: number | null;
    thirdPlace: boolean;
    groupCount: number;
    rounds: number;
    lobbySize: number;
    games: number;
    points: string;
    layout: TournamentPhase['layout'];
  };

  let nextKey = 0;
  /** Réglages par défaut du moteur pour chaque format, repris quand une phase n'en a pas. */
  const DEFAULTS = {
    single: readTournamentPhases([{ kind: 'SINGLE' }])[0] as Extract<TournamentPhase, { kind: 'SINGLE' }>,
    groups: readTournamentPhases([{ kind: 'GROUPS' }])[0] as Extract<TournamentPhase, { kind: 'GROUPS' }>,
    swiss: readTournamentPhases([{ kind: 'SWISS' }])[0] as Extract<TournamentPhase, { kind: 'SWISS' }>,
    points: readTournamentPhases([{ kind: 'POINTS' }])[0] as Extract<TournamentPhase, { kind: 'POINTS' }>,
  };

  function toRow(phase: TournamentPhase): PhaseRow {
    return {
      key: nextKey++,
      kind: phase.kind,
      name: phase.name,
      bestOf: phase.bestOf,
      advance: phase.advance || 4,
      finalBestOf: phase.kind === 'SINGLE' || phase.kind === 'DOUBLE' ? phase.finalBestOf : DEFAULTS.single.finalBestOf,
      thirdPlace: phase.kind === 'SINGLE' ? phase.thirdPlace : DEFAULTS.single.thirdPlace,
      groupCount: phase.kind === 'GROUPS' ? phase.groupCount : DEFAULTS.groups.groupCount,
      rounds: phase.kind === 'SWISS' ? phase.rounds : DEFAULTS.swiss.rounds,
      lobbySize: phase.kind === 'POINTS' ? phase.lobbySize : DEFAULTS.points.lobbySize,
      games: phase.kind === 'POINTS' ? phase.games : DEFAULTS.points.games,
      points: (phase.kind === 'POINTS' ? phase.points : DEFAULTS.points.points).join(', '),
      layout: phase.layout,
    };
  }

  function fromRow(row: PhaseRow): Record<string, unknown> {
    return {
      kind: row.kind,
      name: row.name.trim(),
      bestOf: row.bestOf,
      advance: row.advance,
      layout: row.layout,
      finalBestOf: row.finalBestOf,
      thirdPlace: row.thirdPlace,
      groupCount: row.groupCount,
      rounds: row.rounds,
      lobbySize: row.lobbySize,
      games: row.games,
      points: row.points.split(/[\s,;]+/).filter(Boolean).map(Number),
    };
  }

  /** Libellés des formats prêts à l'emploi (`@kotbo/shared`) : un clic, puis tout reste réglable. */
  const PRESET_LABELS: Record<TournamentPresetId, () => string> = {
    single: () => m.trn_preset_single(),
    double: () => m.trn_preset_double(),
    groups: () => m.trn_preset_groups(),
    swiss: () => m.trn_preset_swiss(),
    points: () => m.trn_preset_points(),
  };

  let title = $state('');
  let description = $state('');
  let channelId = $state<string | null>(null);
  let maxEntrants = $state(0);
  let requiredRoleIds = $state<string[]>([]);
  let phases = $state<PhaseRow[]>([]);
  let saving = $state(false);
  let lastOpened: string | null | undefined;

  const started = $derived(tournament?.status === 'RUNNING' || tournament?.status === 'FINISHED');
  /** Format prêt à l'emploi que les phases suivent encore ; aucun dès qu'on en change la suite. */
  const activePreset = $derived(tournamentPresetOf(phases));
  const published = $derived(!!tournament?.messageId);

  $effect(() => {
    if (!open) {
      lastOpened = undefined;
      return;
    }
    const id = tournament?.id ?? null;
    if (lastOpened === id) return;
    lastOpened = id;
    title = tournament?.title ?? '';
    description = tournament?.description ?? '';
    channelId = tournament?.channelId ?? null;
    maxEntrants = tournament?.maxEntrants ?? 0;
    requiredRoleIds = [...(tournament?.requiredRoleIds ?? [])];
    phases = readTournamentPhases(tournament?.phases ?? []).map(toRow);
  });

  const details = $derived(validateTournamentDetails({ title, description, maxEntrants, requiredRoleIds }));
  const detailsError = $derived('error' in details ? details.error : null);
  const channelOptions = $derived(channels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })));
  const roleOptions = $derived(roles.map((role) => ({ id: role.id, name: `@${role.name}` })));

  function applyPreset(preset: (typeof TOURNAMENT_PRESETS)[number]) {
    phases = readTournamentPhases(preset.phases).map(toRow);
  }

  function addPhase() {
    phases = [...phases, toRow(readTournamentPhases([{ kind: 'SINGLE' }])[0])];
  }

  function removePhase(key: number) {
    phases = phases.filter((row) => row.key !== key);
  }

  async function submit() {
    if (detailsError) return;
    saving = true;
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        channelId,
        maxEntrants,
        requiredRoleIds,
        phases: readTournamentPhases(phases.map(fromRow)),
      };
      const ok = tournament ? await updateTournament(tournament.id, payload) : await createTournament(payload);
      if (ok) {
        open = false;
        onDone?.();
      }
    } finally {
      saving = false;
    }
  }

  const ERRORS = {
    TITLE_REQUIRED: () => m.trn_error_title_required(),
    TITLE_TOO_LONG: () => m.trn_error_title_too_long({ max: TOURNAMENT_TITLE_MAX }),
    DESCRIPTION_TOO_LONG: () => m.trn_error_description_too_long({ max: TOURNAMENT_DESCRIPTION_MAX }),
  };
</script>

{#snippet bestOfSelect(id: string, value: number | null, onChange: (value: number | null) => void, allowSame = false)}
  <select {id} class="input" value={value ?? ''} disabled={started} onchange={(event) => onChange(event.currentTarget.value ? Number(event.currentTarget.value) : null)}>
    {#if allowSame}<option value="">{m.trn_best_of_same()}</option>{/if}
    {#each TOURNAMENT_BEST_OF as bo (bo)}<option value={bo}>BO{bo}</option>{/each}
  </select>
{/snippet}

{#snippet numberField(id: string, label: string, hint: string, value: number, min: number, max: number, onChange: (value: number) => void)}
  <Field {id} {label} {hint}>
    {#snippet children(fieldId, describedBy)}
      <input id={fieldId} type="number" class="input" {min} {max} {value} disabled={started} aria-describedby={describedBy} oninput={(event) => onChange(Number(event.currentTarget.value))} />
    {/snippet}
  </Field>
{/snippet}

<Modal bind:open onClose={() => open = false} size="lg" title={tournament ? m.trn_edit_title() : m.trn_create_title()} subtitle={tournament?.title}>
  <div class="space-y-5">
    {#if started}
      <Callout variant="info"><p>{m.trn_editor_started()}</p></Callout>
    {/if}

    <Field id="trn-title" label={m.trn_field_title()} error={detailsError === 'TITLE_REQUIRED' || detailsError === 'TITLE_TOO_LONG' ? ERRORS[detailsError]() : undefined}>
      {#snippet children(id, describedBy)}
        <input {id} type="text" class="input" maxlength={TOURNAMENT_TITLE_MAX} placeholder={m.trn_title_ph()} bind:value={title} aria-describedby={describedBy} />
      {/snippet}
    </Field>

    <Field id="trn-description" label={m.trn_field_description()} hint={m.trn_description_hint()} error={detailsError === 'DESCRIPTION_TOO_LONG' ? ERRORS.DESCRIPTION_TOO_LONG() : undefined}>
      {#snippet children(id, describedBy)}
        <textarea {id} class="input min-h-20" maxlength={TOURNAMENT_DESCRIPTION_MAX} bind:value={description} aria-describedby={describedBy}></textarea>
      {/snippet}
    </Field>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <Field id="trn-channel" label={m.trn_field_channel()} hint={published ? m.trn_channel_locked() : m.trn_channel_hint()}>
        {#snippet children(id, describedBy)}
          <SearchableSelect {id} {describedBy} bind:value={channelId} options={channelOptions} placeholder={m.trn_channel_pick()} disabled={published} />
        {/snippet}
      </Field>
      <Field id="trn-max" label={m.trn_field_max_entrants()} hint={m.trn_max_entrants_hint()}>
        {#snippet children(id, describedBy)}
          <input {id} type="number" class="input" min="0" max="1024" bind:value={maxEntrants} disabled={started} aria-describedby={describedBy} />
        {/snippet}
      </Field>
    </div>

    <Field id="trn-roles" label={m.trn_field_roles()} hint={m.trn_roles_hint()}>
      {#snippet children(id, describedBy)}
        <MultiSelect {id} {describedBy} bind:values={requiredRoleIds} options={roleOptions} placeholder={m.trn_roles_ph()} disabled={started} />
      {/snippet}
    </Field>

    <section class="space-y-3">
      <div>
        <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="GitBranch" size={15} /> {m.trn_phases_heading()}</h3>
        <p class="text-xs text-on-surface-variant mt-1">{m.trn_phases_desc()}</p>
      </div>

      {#if !started}
        <div class="flex flex-wrap gap-2" role="group" aria-label={m.trn_presets_label()}>
          {#each TOURNAMENT_PRESETS as preset (preset.id)}
            {@const active = activePreset === preset.id}
            <Button size="sm" variant={active ? 'secondary' : 'ghost'} icon={active ? 'Check' : undefined} aria-pressed={active} onclick={() => applyPreset(preset)}>{PRESET_LABELS[preset.id]()}</Button>
          {/each}
        </div>
      {/if}

      <ol class="space-y-3">
        {#each phases as row, index (row.key)}
          {@const isLast = index === phases.length - 1}
          <li class="rounded-xl border border-outline-variant bg-surface-container-low p-3 space-y-3">
            <div class="flex items-center gap-2">
              <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary text-2xs font-bold">{index + 1}</span>
              <input
                type="text"
                class="input flex-1"
                maxlength={TOURNAMENT_PHASE_NAME_MAX}
                placeholder={phaseName({ name: '' }, index)}
                aria-label={m.trn_field_phase_name({ number: index + 1 })}
                bind:value={row.name}
              />
              {#if !started && phases.length > 1}
                <Button variant="ghost" icon="Trash" aria-label={m.trn_phase_remove({ number: index + 1 })} onclick={() => removePhase(row.key)} />
              {/if}
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] items-end gap-3">
              <Field id="phase-{row.key}-kind" label={m.trn_field_kind()}>
                {#snippet children(id)}
                  <select {id} class="input" value={row.kind} disabled={started} onchange={(event) => { row.kind = event.currentTarget.value as TournamentPhaseKind; row.layout = null; }}>
                    {#each PHASE_KINDS as kind (kind.id)}<option value={kind.id}>{kind.label()}</option>{/each}
                  </select>
                {/snippet}
              </Field>

              {#if row.kind !== 'POINTS'}
                <Field id="phase-{row.key}-bo" label={m.trn_field_best_of()}>
                  {#snippet children(id)}{@render bestOfSelect(id, row.bestOf, (value) => row.bestOf = value ?? 1)}{/snippet}
                </Field>
              {/if}
              {#if row.kind === 'SINGLE' || row.kind === 'DOUBLE'}
                <Field id="phase-{row.key}-final" label={m.trn_field_final_best_of()}>
                  {#snippet children(id)}{@render bestOfSelect(id, row.finalBestOf, (value) => row.finalBestOf = value, true)}{/snippet}
                </Field>
              {/if}
              {#if row.kind === 'GROUPS'}
                {@render numberField(`phase-${row.key}-groups`, m.trn_field_group_count(), '', row.groupCount, 1, 32, (value) => row.groupCount = value)}
              {/if}
              {#if row.kind === 'SWISS'}
                {@render numberField(`phase-${row.key}-rounds`, m.trn_field_rounds(), m.trn_rounds_hint(), row.rounds, 0, 15, (value) => row.rounds = value)}
              {/if}
              {#if row.kind === 'POINTS'}
                {@render numberField(`phase-${row.key}-lobby`, m.trn_field_lobby_size(), '', row.lobbySize, 2, 100, (value) => row.lobbySize = value)}
                {@render numberField(`phase-${row.key}-games`, m.trn_field_games(), '', row.games, 1, 20, (value) => row.games = value)}
              {/if}
              {#if !isLast}
                {@render numberField(`phase-${row.key}-advance`, m.trn_field_advance(), m.trn_advance_hint(), row.advance, 2, 256, (value) => row.advance = value)}
              {/if}
            </div>

            {#if row.kind === 'POINTS'}
              <Field id="phase-{row.key}-points" label={m.trn_field_points()} hint={m.trn_points_hint()}>
                {#snippet children(id, describedBy)}
                  <input {id} type="text" class="input" inputmode="numeric" bind:value={row.points} disabled={started} aria-describedby={describedBy} />
                {/snippet}
              </Field>
            {/if}
            {#if row.kind === 'SINGLE'}
              <label class="flex items-center gap-2 text-sm cursor-pointer">
                <input type="checkbox" class="w-4 h-4 accent-primary" bind:checked={row.thirdPlace} disabled={started} />
                {m.trn_field_third_place()}
              </label>
            {/if}
            <p class="text-xs text-on-surface-variant">{PHASE_KINDS.find((k) => k.id === row.kind)?.hint()}</p>
          </li>
        {/each}
      </ol>

      {#if !started}
        <div class="space-y-1.5">
          <Button size="sm" icon="Plus" disabled={phases.length >= TOURNAMENT_MAX_PHASES} disabledReason={m.trn_phases_max({ max: TOURNAMENT_MAX_PHASES })} onclick={addPhase}>{m.trn_phase_add()}</Button>
          <p class="text-xs text-on-surface-variant">{m.trn_phase_add_hint()}</p>
        </div>
      {/if}
    </section>
  </div>

  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" onclick={() => open = false}>{m.trn_btn_close()}</Button>
      <Button variant="primary" icon="Check" loading={saving} disabled={!!detailsError} disabledReason={detailsError ? ERRORS[detailsError]() : undefined} onclick={submit}>{tournament ? m.trn_btn_save() : m.trn_btn_create()}</Button>
    </div>
  {/snippet}
</Modal>
