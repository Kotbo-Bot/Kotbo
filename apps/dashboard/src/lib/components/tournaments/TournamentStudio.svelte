<!--
  Studio d'un tournoi, dans la page : les infos et l'inscription d'un côté, le format
  de l'autre. Le format se lit comme une chaîne de phases ; on choisit une phase, on
  règle son format, et l'aperçu recalcule le tableau à chaque changement (avec les
  inscrits, ou des joueurs fictifs avant les inscriptions). Rien n'est enregistré
  avant le bouton. Une fois le tournoi lancé, seuls le texte et le nom des phases changent.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import {
    TOURNAMENT_BEST_OF,
    TOURNAMENT_DESCRIPTION_MAX,
    TOURNAMENT_MAX_PHASES,
    TOURNAMENT_PHASE_NAME_MAX,
    TOURNAMENT_PRESETS,
    TOURNAMENT_PREVIEW_MAX,
    TOURNAMENT_TITLE_MAX,
    buildTournament,
    readTournamentPhases,
    sampleTournamentEntrants,
    tournamentFlow,
    tournamentNextSlice,
    tournamentOverlaps,
    tournamentPresetOf,
    validateTournamentDetails,
    type TournamentPhase,
    type TournamentPhaseKind,
    type TournamentPresetId,
  } from '@kotbo/shared';
  import { createTournament, updateTournament, type TournamentEntrantRow, type TournamentSummary } from '../../api/tournamentsModule';
  import { m } from '../../i18n';
  import SearchableSelect from '../SearchableSelect.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import Field from '../ui/Field.svelte';
  import TournamentGraph from './TournamentGraph.svelte';
  import TournamentPhaseBoard from './TournamentPhaseBoard.svelte';
  import { PHASE_KINDS, phaseName } from './tournamentLabels';

  let {
    tournament = null,
    entrants = [],
    roles,
    channels,
    onClose,
    onSaved,
  }: {
    tournament?: Omit<TournamentSummary, 'entrantCount'> | null;
    /** Inscrits actuels : l'aperçu les reprend dès qu'il y en a deux. */
    entrants?: TournamentEntrantRow[];
    roles: Array<{ id: string; name: string }>;
    channels: Array<{ id: string; name: string }>;
    onClose: () => void;
    onSaved: () => void;
  } = $props();

  /** Ligne de l'éditeur : tous les réglages de tous les formats, pour garder les valeurs en changeant de format. */
  type PhaseRow = {
    key: number;
    kind: TournamentPhaseKind;
    name: string;
    bestOf: number;
    /** Phase dont viennent les joueurs (sa clé), ou null pour les inscrits. */
    sourceKey: number | null;
    first: number;
    last: number;
    finalBestOf: number | null;
    thirdPlace: boolean;
    grandFinalReset: boolean;
    groupCount: number;
    legs: number;
    rounds: number;
    keep: number;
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
    heats: readTournamentPhases([{ kind: 'HEATS' }])[0] as Extract<TournamentPhase, { kind: 'HEATS' }>,
  };

  function toRow(phase: TournamentPhase): PhaseRow {
    return {
      key: nextKey++,
      kind: phase.kind,
      name: phase.name,
      bestOf: phase.bestOf,
      sourceKey: null,
      first: phase.source.first,
      last: phase.source.last,
      finalBestOf: phase.kind === 'SINGLE' || phase.kind === 'DOUBLE' ? phase.finalBestOf : DEFAULTS.single.finalBestOf,
      thirdPlace: phase.kind === 'SINGLE' ? phase.thirdPlace : DEFAULTS.single.thirdPlace,
      grandFinalReset: phase.kind === 'DOUBLE' && phase.grandFinalReset,
      groupCount: phase.kind === 'GROUPS' ? phase.groupCount : DEFAULTS.groups.groupCount,
      legs: phase.kind === 'GROUPS' ? phase.legs : DEFAULTS.groups.legs,
      rounds: phase.kind === 'SWISS' ? phase.rounds : DEFAULTS.swiss.rounds,
      keep: phase.kind === 'HEATS' ? phase.keep : DEFAULTS.heats.keep,
      lobbySize: phase.kind === 'POINTS' || phase.kind === 'HEATS' ? phase.lobbySize : DEFAULTS.points.lobbySize,
      games: phase.kind === 'POINTS' ? phase.games : DEFAULTS.points.games,
      points: (phase.kind === 'POINTS' ? phase.points : DEFAULTS.points.points).join(', '),
      layout: phase.layout,
    };
  }

  /** Lignes des phases, la provenance reliée par clé pour survivre au retrait d'une phase. */
  function toRows(list: TournamentPhase[]): PhaseRow[] {
    const rows = list.map(toRow);
    list.forEach((phase, i) => rows[i].sourceKey = phase.source.phase === null ? null : rows[phase.source.phase].key);
    return rows;
  }

  function fromRow(row: PhaseRow, rows: PhaseRow[]): Record<string, unknown> {
    return {
      kind: row.kind,
      name: row.name.trim(),
      bestOf: row.bestOf,
      source: { phase: row.sourceKey === null ? null : rows.findIndex((other) => other.key === row.sourceKey), first: row.first, last: row.last },
      layout: row.layout,
      finalBestOf: row.finalBestOf,
      thirdPlace: row.thirdPlace,
      grandFinalReset: row.grandFinalReset,
      groupCount: row.groupCount,
      legs: row.legs,
      rounds: row.rounds,
      keep: row.keep,
      lobbySize: row.lobbySize,
      games: row.games,
      points: row.points.split(/[\s,;]+/).filter(Boolean).map(Number),
    };
  }

  const PRESET_LABELS: Record<TournamentPresetId, () => string> = {
    single: () => m.trn_preset_single(),
    double: () => m.trn_preset_double(),
    groups: () => m.trn_preset_groups(),
    swiss: () => m.trn_preset_swiss(),
    points: () => m.trn_preset_points(),
    heats: () => m.trn_preset_heats(),
    gold_silver: () => m.trn_preset_gold_silver(),
    consolation: () => m.trn_preset_consolation(),
  };
  /** Noms donnés aux phases d'un format, pour que le schéma se lise d'emblée. */
  const PRESET_NAMES: Partial<Record<TournamentPresetId, Array<() => string>>> = {
    gold_silver: [() => '', () => m.trn_preset_gold_name(), () => m.trn_preset_silver_name()],
    consolation: [() => '', () => m.trn_preset_consolation_name()],
  };

  // Le studio s'ouvre sur un tournoi donné : ses valeurs de départ ne suivent plus la prop ensuite.
  const initial = untrack(() => tournament);
  let title = $state(initial?.title ?? '');
  let description = $state(initial?.description ?? '');
  let channelId = $state<string | null>(initial?.channelId ?? null);
  let maxEntrants = $state(initial?.maxEntrants ?? 0);
  let requiredRoleIds = $state<string[]>([...(initial?.requiredRoleIds ?? [])]);
  let phases = $state<PhaseRow[]>(toRows(readTournamentPhases(initial?.phases ?? [])));
  /** Phase ouverte dans les réglages ; la première à l'ouverture. */
  let selectedKey = $state(untrack(() => phases[0].key));
  let sampleCount = $state(Math.min(initial?.maxEntrants || 8, TOURNAMENT_PREVIEW_MAX));
  let saving = $state(false);

  const started = initial?.status === 'RUNNING' || initial?.status === 'FINISHED';
  const published = !!initial?.messageId;

  const details = $derived(validateTournamentDetails({ title, description, maxEntrants, requiredRoleIds }));
  const detailsError = $derived('error' in details ? details.error : null);
  const channelOptions = $derived(channels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })));
  const roleOptions = $derived(roles.map((role) => ({ id: role.id, name: `@${role.name}` })));

  /** Les phases telles que le moteur les lira, bornes appliquées. */
  const parsed = $derived(readTournamentPhases(phases.map((row) => fromRow(row, phases))));
  const activePreset = $derived(tournamentPresetOf(parsed));
  const selectedIndex = $derived(Math.max(phases.findIndex((row) => row.key === selectedKey), 0));
  const selected = $derived(phases[selectedIndex]);

  const useEntrants = $derived(entrants.length >= 2);
  const previewEntrants = $derived(
    useEntrants
      ? entrants.map((entrant) => ({ id: entrant.id, name: entrant.name, seed: entrant.seed }))
      : sampleTournamentEntrants(sampleCount, (n) => m.trn_sample_player({ n })),
  );
  const previewBoard = $derived(buildTournament(parsed, previewEntrants, []));
  const flow = $derived(tournamentFlow(parsed, previewEntrants.length));
  const overlaps = $derived(tournamentOverlaps(flow));
  /** Où finit chacun : une ligne par tranche de places, dans l'ordre du classement final. */
  const finalRanges = $derived(
    [
      ...flow.entrants.stops.map((range) => ({ ...range, label: m.trn_studio_source_entrants() })),
      ...flow.phases.flatMap((node, i) => node.stops.map((range) => ({ ...range, label: phaseName(phases[i], i) }))),
    ].sort((a, b) => a.first - b.first),
  );
  const avatars = $derived(new Map(entrants.map((entrant) => [entrant.id, entrant.avatarUrl])));
  const avatarOf = (id: string) => avatars.get(id) ?? null;

  function applyPreset(preset: (typeof TOURNAMENT_PRESETS)[number]) {
    const names = PRESET_NAMES[preset.id];
    phases = toRows(readTournamentPhases(preset.phases)).map((row, i) => ({ ...row, name: names?.[i]?.() ?? row.name }));
    selectedKey = phases[0].key;
  }

  /** Branche une brique sur une autre (index) ou sur les inscrits (null), sur les places qui suivent celles déjà parties. */
  function addPhase(from: number | null) {
    const slice = tournamentNextSlice(from === null ? flow.entrants : flow.phases[from]);
    const row = { ...toRow(readTournamentPhases([{ kind: 'SINGLE' }])[0]), sourceKey: from === null ? null : phases[from].key, ...slice };
    phases = [...phases, row];
    selectedKey = row.key;
  }

  /** Les phases qui puisaient dans celle qu'on retire reprennent sa provenance. */
  function removePhase(key: number) {
    const index = phases.findIndex((row) => row.key === key);
    const removed = phases[index];
    phases = phases
      .filter((row) => row.key !== key)
      .map((row) => row.sourceKey === key ? { ...row, sourceKey: removed.sourceKey, first: removed.first, last: removed.last } : row);
    selectedKey = phases[Math.max(index - 1, 0)].key;
  }

  function setKind(row: PhaseRow, kind: TournamentPhaseKind) {
    if (row.kind === kind) return;
    row.kind = kind;
    // Des affiches faites pour un autre format ne veulent plus rien dire.
    row.layout = null;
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
        phases: parsed,
      };
      const ok = initial ? await updateTournament(initial.id, payload) : await createTournament(payload);
      if (ok) onSaved();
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

{#snippet toggle(label: string, checked: boolean, onChange: (on: boolean) => void)}
  <label class="flex cursor-pointer items-center gap-2 text-sm">
    <input type="checkbox" class="h-4 w-4 accent-primary" {checked} disabled={started} onchange={(event) => onChange(event.currentTarget.checked)} />
    {label}
  </label>
{/snippet}

{#snippet numberField(id: string, label: string, hint: string, value: number, min: number, max: number, onChange: (value: number) => void, locked = started)}
  <Field {id} {label} {hint}>
    {#snippet children(fieldId, describedBy)}
      <input id={fieldId} type="number" class="input" {min} {max} {value} disabled={locked} aria-describedby={describedBy} oninput={(event) => onChange(Number(event.currentTarget.value))} />
    {/snippet}
  </Field>
{/snippet}

<div class="space-y-6">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <div class="flex min-w-0 items-center gap-3">
      <Button variant="ghost" size="sm" icon="ArrowLeft" onclick={onClose}>{m.trn_studio_cancel()}</Button>
      <div class="min-w-0">
        <h2 class="truncate text-lg font-semibold">{initial ? m.trn_edit_title() : m.trn_create_title()}</h2>
        {#if initial}<p class="truncate text-xs text-on-surface-variant">{initial.title}</p>{/if}
      </div>
    </div>
    <Button variant="primary" icon="Check" loading={saving} disabled={!!detailsError} disabledReason={detailsError ? ERRORS[detailsError]() : undefined} onclick={submit}>
      {initial ? m.trn_btn_save() : m.trn_btn_create()}
    </Button>
  </div>

  {#if started}
    <Callout variant="info"><p>{m.trn_editor_started()}</p></Callout>
  {/if}

  <div class="grid grid-cols-1 gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
    <section class="section-card h-fit space-y-4 p-5" aria-labelledby="trn-studio-details">
      <h3 id="trn-studio-details" class="flex items-center gap-2 text-sm font-semibold"><Papicon icon="FileText" size={15} /> {m.trn_studio_details()}</h3>

      <Field id="trn-title" label={m.trn_field_title()} error={detailsError === 'TITLE_REQUIRED' || detailsError === 'TITLE_TOO_LONG' ? ERRORS[detailsError]() : undefined}>
        {#snippet children(id, describedBy)}
          <input {id} type="text" class="input" maxlength={TOURNAMENT_TITLE_MAX} placeholder={m.trn_title_ph()} bind:value={title} aria-describedby={describedBy} />
        {/snippet}
      </Field>

      <Field id="trn-description" label={m.trn_field_description()} hint={m.trn_description_hint()} error={detailsError === 'DESCRIPTION_TOO_LONG' ? ERRORS.DESCRIPTION_TOO_LONG() : undefined}>
        {#snippet children(id, describedBy)}
          <textarea {id} class="input min-h-24" maxlength={TOURNAMENT_DESCRIPTION_MAX} bind:value={description} aria-describedby={describedBy}></textarea>
        {/snippet}
      </Field>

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

      <Field id="trn-roles" label={m.trn_field_roles()} hint={m.trn_roles_hint()}>
        {#snippet children(id, describedBy)}
          <MultiSelect {id} {describedBy} bind:values={requiredRoleIds} options={roleOptions} placeholder={m.trn_roles_ph()} disabled={started} />
        {/snippet}
      </Field>
    </section>

    <section class="min-w-0 space-y-5" aria-labelledby="trn-studio-format">
      <div class="section-card space-y-4 p-5">
        <div>
          <h3 id="trn-studio-format" class="flex items-center gap-2 text-sm font-semibold"><Papicon icon="GitBranch" size={15} /> {m.trn_phases_heading()}</h3>
          <p class="mt-1 text-xs text-on-surface-variant">{m.trn_phases_desc()}</p>
        </div>

        {#if !started}
          <div class="flex flex-wrap items-center gap-2" role="group" aria-label={m.trn_presets_label()}>
            <span class="text-xs font-medium text-on-surface-variant">{m.trn_presets_label()}</span>
            {#each TOURNAMENT_PRESETS as preset (preset.id)}
              {@const active = activePreset === preset.id}
              <Button size="sm" variant={active ? 'secondary' : 'ghost'} icon={active ? 'Check' : undefined} aria-pressed={active} onclick={() => applyPreset(preset)}>{PRESET_LABELS[preset.id]()}</Button>
            {/each}
          </div>
        {/if}

        <TournamentGraph
          phases={parsed}
          {flow}
          selected={selectedIndex}
          {overlaps}
          canBranch={!started && phases.length < TOURNAMENT_MAX_PHASES}
          onSelect={(index) => selectedKey = phases[index].key}
          onBranch={addPhase}
        />
        {#if !started}
          <p class="text-xs text-on-surface-variant">{m.trn_phase_add_hint()}</p>
        {/if}
        {#if overlaps.length}
          <Callout variant="warning"><p>{m.trn_studio_overlap({ phases: overlaps.map((i) => phaseName(phases[i], i)).join(', ') })}</p></Callout>
        {/if}

        <div class="rounded-xl border border-outline-variant bg-surface-container-low p-3">
          <h4 class="flex items-center gap-2 text-xs font-semibold"><Papicon icon="List" size={14} /> {m.trn_studio_final_heading({ count: previewEntrants.length })}</h4>
          <ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {#each finalRanges as range (range.first)}
              <li><span class="font-semibold">{range.first === range.last ? m.trn_studio_place({ n: range.first }) : m.trn_studio_places({ first: range.first, last: range.last })}</span> <span class="text-on-surface-variant">{range.label}</span></li>
            {/each}
          </ul>
        </div>
      </div>

      {#if selected}
        {@const row = selected}
        <div class="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <div class="section-card min-w-0 space-y-3 p-5">
            <h4 class="text-sm font-semibold">{m.trn_studio_kind_heading({ number: selectedIndex + 1 })}</h4>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 2xl:grid-cols-3" role="radiogroup" aria-label={m.trn_field_kind()}>
              {#each PHASE_KINDS as kind (kind.id)}
                {@const on = row.kind === kind.id}
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  disabled={started && !on}
                  class="flex items-start gap-3 rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 {on ? 'border-primary bg-primary/10' : 'border-outline-variant hover:border-primary/50'}"
                  onclick={() => !started && setKind(row, kind.id)}
                >
                  <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg {on ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface'}"><Papicon icon={kind.icon} size={16} /></span>
                  <span class="min-w-0">
                    <span class="block text-sm font-semibold">{kind.label()}</span>
                    <span class="block text-xs text-on-surface-variant">{kind.hint()}</span>
                  </span>
                </button>
              {/each}
            </div>
          </div>

          <div class="section-card space-y-3 p-5">
            <h4 class="text-sm font-semibold">{m.trn_studio_settings_heading({ number: selectedIndex + 1 })}</h4>
            <Field id="phase-{row.key}-name" label={m.trn_field_phase_name({ number: selectedIndex + 1 })}>
              {#snippet children(id)}
                <input {id} type="text" class="input" maxlength={TOURNAMENT_PHASE_NAME_MAX} placeholder={phaseName({ name: '' }, selectedIndex)} bind:value={phases[selectedIndex].name} />
              {/snippet}
            </Field>
            <fieldset class="space-y-3 rounded-xl border border-outline-variant p-3">
              <legend class="px-1 text-xs font-semibold">{m.trn_studio_source_heading()}</legend>
              <Field id="phase-{row.key}-source" label={m.trn_studio_source_field()}>
                {#snippet children(id)}
                  <select {id} class="input" value={row.sourceKey ?? ''} disabled={started || selectedIndex === 0} onchange={(event) => row.sourceKey = event.currentTarget.value === '' ? null : Number(event.currentTarget.value)}>
                    <option value="">{m.trn_studio_source_entrants()}</option>
                    {#each phases.slice(0, selectedIndex) as other, i (other.key)}<option value={other.key}>{phaseName(other, i)}</option>{/each}
                  </select>
                {/snippet}
              </Field>
              <div class="grid grid-cols-2 gap-3">
                {@render numberField(`phase-${row.key}-first`, m.trn_studio_source_first(), '', row.first, 1, 255, (value) => row.first = value)}
                {@render numberField(`phase-${row.key}-last`, m.trn_studio_source_last(), '', row.last, 2, 256, (value) => row.last = value)}
              </div>
              <p class="text-xs text-on-surface-variant">{m.trn_studio_source_hint({ count: flow.phases[selectedIndex].plays })}</p>
            </fieldset>
            {#if row.kind !== 'POINTS' && row.kind !== 'HEATS'}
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
              {@render toggle(m.trn_field_legs(), row.legs === 2, (on) => row.legs = on ? 2 : 1)}
            {/if}
            {#if row.kind === 'DOUBLE'}
              {@render toggle(m.trn_field_reset(), row.grandFinalReset, (on) => row.grandFinalReset = on)}
            {/if}
            {#if row.kind === 'HEATS'}
              {@render numberField(`phase-${row.key}-heat-size`, m.trn_field_lobby_size(), '', row.lobbySize, 2, 100, (value) => row.lobbySize = value)}
              {@render numberField(`phase-${row.key}-keep`, m.trn_field_keep(), m.trn_keep_hint(), row.keep, 1, 99, (value) => row.keep = value)}
            {/if}
            {#if row.kind === 'SWISS'}
              {@render numberField(`phase-${row.key}-rounds`, m.trn_field_rounds(), m.trn_rounds_hint(), row.rounds, 0, 15, (value) => row.rounds = value)}
            {/if}
            {#if row.kind === 'POINTS'}
              {@render numberField(`phase-${row.key}-lobby`, m.trn_field_lobby_size(), '', row.lobbySize, 2, 100, (value) => row.lobbySize = value)}
              {@render numberField(`phase-${row.key}-games`, m.trn_field_games(), '', row.games, 1, 20, (value) => row.games = value)}
              <Field id="phase-{row.key}-points" label={m.trn_field_points()} hint={m.trn_points_hint()}>
                {#snippet children(id, describedBy)}
                  <input {id} type="text" class="input" inputmode="numeric" bind:value={phases[selectedIndex].points} disabled={started} aria-describedby={describedBy} />
                {/snippet}
              </Field>
            {/if}
            {#if row.kind === 'SINGLE'}
              {@render toggle(m.trn_field_third_place(), row.thirdPlace, (on) => row.thirdPlace = on)}
            {/if}
            {#if !started && phases.length > 1}
              <Button size="sm" variant="ghost" icon="Trash" onclick={() => removePhase(row.key)}>{m.trn_phase_remove({ number: selectedIndex + 1 })}</Button>
            {/if}
          </div>
        </div>

        <div class="section-card min-w-0 space-y-4 p-5">
          <div class="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h4 class="flex items-center gap-2 text-sm font-semibold"><Papicon icon="Eye" size={15} /> {m.trn_studio_preview_heading({ name: phaseName(row, selectedIndex) })}</h4>
              <p class="mt-1 text-xs text-on-surface-variant">
                {useEntrants ? m.trn_studio_preview_entrants({ count: entrants.length }) : m.trn_studio_preview_sample()}
              </p>
            </div>
            {#if !useEntrants}
              <div class="w-40">
                {@render numberField('trn-studio-sample', m.trn_studio_sample_count(), '', sampleCount, 2, TOURNAMENT_PREVIEW_MAX, (value) => sampleCount = value, false)}
              </div>
            {/if}
          </div>
          {#if previewBoard.phases[selectedIndex] && !previewBoard.phases[selectedIndex].known}
            <p class="text-sm text-on-surface-variant">{m.trn_phase_waiting()}</p>
          {/if}
          {#if previewBoard.phases[selectedIndex]}
            <TournamentPhaseBoard view={previewBoard.phases[selectedIndex]} {avatarOf} />
          {/if}
        </div>
      {/if}
    </section>
  </div>
</div>
