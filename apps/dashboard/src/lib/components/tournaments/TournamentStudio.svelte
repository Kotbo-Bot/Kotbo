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
    TOURNAMENT_PREVIEW_MAX,
    TOURNAMENT_TEAM_SIZE_MAX,
    TOURNAMENT_TITLE_MAX,
    TOURNAMENT_VOTES_AT_ONCE_DEFAULT,
    TOURNAMENT_VOTES_AT_ONCE_MAX,
    TOURNAMENT_VOTE_CHOICES_MAX,
    TOURNAMENT_VOTE_MINUTES,
    buildTournament,
    readTournamentPhases,
    sampleTournamentEntrants,
    tournamentFlow,
    tournamentOverlaps,
    tournamentPresetOf,
    tournamentSuggestions,
    tournamentSummary,
    tournamentVoteLobbyTooBig,
    tunedTournamentPreset,
    validateTournamentDetails,
    type TournamentSuggestion,
    type TournamentPhaseKind,
    type TournamentPresetId,
  } from '@kotbo/shared';
  import { createTournament, updateTournament, type TournamentEntrantRow, type TournamentSummary } from '../../api/tournamentsModule';
  import { toLocalInputValue } from '../../datetimeLocal';
  import { m } from '../../i18n';
  import SearchableSelect from '../SearchableSelect.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import Field from '../ui/Field.svelte';
  import TournamentGraph from './TournamentGraph.svelte';
  import { fromRows, toRow, toRows, type PhaseRow } from './tournamentRows';
  import TournamentPhaseBoard from './TournamentPhaseBoard.svelte';
  import TournamentPresetPicker from './TournamentPresetPicker.svelte';
  import TournamentSentences from './TournamentSentences.svelte';
  import { PHASE_KINDS, PRESETS, kindLabel, phaseName, voteDuration } from './tournamentLabels';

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


  // Le studio s'ouvre sur un tournoi donné : ses valeurs de départ ne suivent plus la prop ensuite.
  const initial = untrack(() => tournament);
  let title = $state(initial?.title ?? '');
  let description = $state(initial?.description ?? '');
  let channelId = $state<string | null>(initial?.channelId ?? null);
  let maxEntrants = $state(initial?.maxEntrants ?? 0);
  /** Début prévu, en heure locale pour le champ ; vide = aucun. */
  let scheduledLocal = $state(initial?.scheduledAt ? toLocalInputValue(new Date(initial.scheduledAt)) : '');
  /** Joueurs par équipe ; 1 = tournoi individuel. */
  let teamSize = $state(initial?.teamSize ?? 1);
  let requiredRoleIds = $state<string[]>([...(initial?.requiredRoleIds ?? [])]);
  let resultRoleIds = $state<string[]>([...(initial?.resultRoleIds ?? [])]);
  /** 0 : le staff saisit les résultats. */
  let voteMinutes = $state(initial?.voteMinutes ?? 0);
  let votesAtOnce = $state(initial?.votesAtOnce ?? TOURNAMENT_VOTES_AT_ONCE_DEFAULT);
  let phases = $state<PhaseRow[]>(toRows(readTournamentPhases(initial?.phases ?? [])));
  /** Phase ouverte dans les réglages ; la première à l'ouverture. */
  let selectedKey = $state(untrack(() => phases[0].key));
  let sampleCount = $state(Math.min(initial?.maxEntrants || 8, TOURNAMENT_PREVIEW_MAX));
  let saving = $state(false);
  /** Mode simple (formats et phrases) par défaut ; le schéma en briques à la demande, ou d'emblée pour un format sur mesure. */
  let mode = $state<'simple' | 'advanced'>(untrack(() => tournamentPresetOf(readTournamentPhases(fromRows(phases)))) || !initial ? 'simple' : 'advanced');

  /** Durée proposée en passant aux votes : une journée, pour que chacun ait le temps de passer. */
  const DEFAULT_VOTE_MINUTES = 1440;
  /** Taille proposée en passant aux équipes. */
  const DEFAULT_TEAM_SIZE = 2;

  const ERRORS = {
    TITLE_REQUIRED: () => m.trn_error_title_required(),
    TITLE_TOO_LONG: () => m.trn_error_title_too_long({ max: TOURNAMENT_TITLE_MAX }),
    DESCRIPTION_TOO_LONG: () => m.trn_error_description_too_long({ max: TOURNAMENT_DESCRIPTION_MAX }),
  };

  const started = initial?.status === 'RUNNING' || initial?.status === 'FINISHED';
  const published = !!initial?.messageId;

  const details = $derived(validateTournamentDetails({ title, description, maxEntrants, requiredRoleIds }));
  const detailsError = $derived('error' in details ? details.error : null);
  const channelOptions = $derived(channels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })));
  const roleOptions = $derived(roles.map((role) => ({ id: role.id, name: `@${role.name}` })));

  /** Les phases telles que le moteur les lira, bornes appliquées. */
  const parsed = $derived(readTournamentPhases(fromRows(phases)));
  const votesTooBig = $derived(voteMinutes > 0 && tournamentVoteLobbyTooBig(parsed));
  const submitError = $derived(detailsError ? ERRORS[detailsError]() : votesTooBig ? m.trn_votes_lobby_too_big({ max: TOURNAMENT_VOTE_CHOICES_MAX }) : undefined);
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
  const summary = $derived(tournamentSummary(previewBoard));
  const suggestions = $derived(tournamentSuggestions(parsed, flow));
  /** Le chemin des meilleurs, de tranche en tranche : « 32 joueurs → Poules → 16 → Élimination directe ». */
  const pathLabel = $derived.by(() => {
    const steps: string[] = [m.trn_studio_plays({ count: flow.entrants.plays })];
    let node = flow.entrants;
    for (let guard = 0; guard < parsed.length; guard++) {
      const route = node.routes.find((r) => r.first === 1);
      if (!route) break;
      const next = flow.phases[route.to];
      if (node !== flow.entrants) steps.push(String(next.plays));
      steps.push(kindLabel(parsed[route.to].kind));
      node = next;
    }
    return steps.join(' → ');
  });
  /**
   * Où finit chacun : une ligne par tranche de places, dans l'ordre du classement final.
   * Deux briques qui se chevauchent peuvent finir sur la même place : la clé dit aussi d'où vient la tranche.
   */
  const finalRanges = $derived(
    [
      ...flow.entrants.stops.map((range) => ({ ...range, key: `entrants-${range.first}`, label: m.trn_studio_source_entrants() })),
      ...flow.phases.flatMap((node, i) => node.stops.map((range) => ({ ...range, key: `${i}-${range.first}`, label: phaseName(phases[i], i) }))),
    ].sort((a, b) => a.first - b.first),
  );
  const avatars = $derived(new Map(entrants.map((entrant) => [entrant.id, entrant.avatarUrl])));
  const avatarOf = (id: string) => avatars.get(id) ?? null;

  /** Applique un format réglé pour `players` joueurs ; sans inscrits, l'aperçu prend ce nombre. */
  function applyPreset(id: TournamentPresetId, players: number) {
    const names = PRESETS[id].names;
    phases = toRows(readTournamentPhases(tunedTournamentPreset(id, players))).map((row, i) => ({ ...row, name: names?.[i]?.() ?? row.name }));
    selectedKey = phases[0].key;
    if (!useEntrants) sampleCount = Math.min(Math.max(2, players), TOURNAMENT_PREVIEW_MAX);
  }

  function applySuggestion(suggestion: TournamentSuggestion) {
    if (suggestion.kind === 'empty') removePhase(phases[suggestion.phase].key);
    else phases[suggestion.phase].last = suggestion.last;
  }

  function suggestionText(suggestion: TournamentSuggestion): string {
    const name = phaseName(phases[suggestion.phase], suggestion.phase);
    switch (suggestion.kind) {
      case 'empty': return m.trn_fix_empty({ name, players: previewEntrants.length });
      case 'uneven_groups': return m.trn_fix_uneven({ name, count: suggestion.count, groups: suggestion.groups });
      case 'bracket_byes': return m.trn_fix_byes({ name, count: suggestion.count, byes: suggestion.byes });
    }
  }

  /** Branche une brique sur une autre (index) ou sur les inscrits (null), avec la tranche choisie dans le menu +. */
  function addPhase(from: number | null, slice: { first: number; last: number }) {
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
    if (submitError) return;
    saving = true;
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        channelId,
        maxEntrants,
        requiredRoleIds,
        resultRoleIds,
        scheduledAt: scheduledLocal ? new Date(scheduledLocal).toISOString() : null,
        voteMinutes,
        votesAtOnce,
        teamSize,
        phases: parsed,
      };
      const ok = initial ? await updateTournament(initial.id, payload) : await createTournament(payload);
      if (ok) onSaved();
    } finally {
      saving = false;
    }
  }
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

{#snippet choice(name: string, checked: boolean, label: string, hint: string, onPick: () => void)}
  <label class="flex cursor-pointer items-start gap-3">
    <input type="radio" {name} class="mt-1 accent-primary" {checked} onchange={onPick} />
    <span><span class="block text-sm font-medium">{label}</span><span class="block text-xs text-on-surface-variant">{hint}</span></span>
  </label>
{/snippet}

{#snippet numberField(id: string, label: string, hint: string, value: number, min: number, max: number, onChange: (value: number) => void, locked = started)}
  <Field {id} {label} {hint}>
    {#snippet children(fieldId, describedBy)}
      <input id={fieldId} aria-label={label} type="number" class="input" {min} {max} {value} disabled={locked} aria-describedby={describedBy} oninput={(event) => onChange(Number(event.currentTarget.value))} />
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
    <Button variant="primary" icon="Check" loading={saving} disabled={!!submitError} disabledReason={submitError} onclick={submit}>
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

      <fieldset class="space-y-3 rounded-xl border border-outline-variant p-3" disabled={started}>
        <legend class="px-1 text-xs font-semibold">{m.trn_field_team()}</legend>
        {@render choice('trn-team', teamSize === 1, m.trn_team_solo(), m.trn_team_solo_hint(), () => teamSize = 1)}
        {@render choice('trn-team', teamSize > 1, m.trn_team_teams(), m.trn_team_teams_hint(), () => teamSize = DEFAULT_TEAM_SIZE)}
        {#if teamSize > 1}
          {@render numberField('trn-team-size', m.trn_field_team_size(), '', teamSize, 2, TOURNAMENT_TEAM_SIZE_MAX, (value) => { if (value >= 2) teamSize = value; })}
        {/if}
      </fieldset>

      <Field id="trn-scheduled" label={m.trn_field_scheduled_at()} hint={m.trn_scheduled_at_hint()}>
        {#snippet children(id, describedBy)}
          <input {id} type="datetime-local" class="input" bind:value={scheduledLocal} disabled={started} aria-describedby={describedBy} />
        {/snippet}
      </Field>

      <Field id="trn-roles" label={m.trn_field_roles()} hint={m.trn_roles_hint()}>
        {#snippet children(id, describedBy)}
          <MultiSelect {id} {describedBy} bind:values={requiredRoleIds} options={roleOptions} placeholder={m.trn_roles_ph()} disabled={started} />
        {/snippet}
      </Field>

      <Field id="trn-result-roles" label={m.trn_field_result_roles()} hint={m.trn_result_roles_hint()}>
        {#snippet children(id, describedBy)}
          <MultiSelect {id} {describedBy} bind:values={resultRoleIds} options={roleOptions} placeholder={m.trn_result_roles_ph()} />
        {/snippet}
      </Field>

      <fieldset class="space-y-3 rounded-xl border border-outline-variant p-3" disabled={started}>
        <legend class="px-1 text-xs font-semibold">{m.trn_field_winner()}</legend>
        {@render choice('trn-winner', voteMinutes === 0, m.trn_winner_staff(), m.trn_winner_staff_hint(), () => voteMinutes = 0)}
        {@render choice('trn-winner', voteMinutes > 0, m.trn_winner_votes(), m.trn_winner_votes_hint(), () => voteMinutes = DEFAULT_VOTE_MINUTES)}
        {#if voteMinutes > 0}
          <div class="grid grid-cols-2 gap-3">
            <Field id="trn-vote-duration" label={m.trn_field_vote_duration()}>
              {#snippet children(id)}
                <select {id} class="input" bind:value={voteMinutes}>
                  {#each TOURNAMENT_VOTE_MINUTES as minutes (minutes)}<option value={minutes}>{voteDuration(minutes)}</option>{/each}
                </select>
              {/snippet}
            </Field>
            {@render numberField('trn-votes-at-once', m.trn_field_votes_at_once(), '', votesAtOnce, 1, TOURNAMENT_VOTES_AT_ONCE_MAX, (value) => votesAtOnce = value)}
          </div>
          <p class="text-xs text-on-surface-variant">{m.trn_votes_at_once_hint()} {m.trn_votes_tip()}</p>
          {#if votesTooBig}
            <Callout variant="warning"><p>{m.trn_votes_lobby_too_big({ max: TOURNAMENT_VOTE_CHOICES_MAX })}</p></Callout>
          {/if}
        {/if}
      </fieldset>
    </section>

    <section class="min-w-0 space-y-5" aria-labelledby="trn-studio-format">
      <div class="section-card space-y-4 p-5">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="trn-studio-format" class="flex items-center gap-2 text-sm font-semibold"><Papicon icon="GitBranch" size={15} /> {m.trn_phases_heading()}</h3>
            <p class="mt-1 text-xs text-on-surface-variant">{mode === 'simple' ? m.trn_phases_desc_simple() : m.trn_phases_desc()}</p>
          </div>
          <Button size="sm" variant="ghost" icon={mode === 'simple' ? 'Settings' : 'ArrowLeft'} onclick={() => mode = mode === 'simple' ? 'advanced' : 'simple'}>
            {mode === 'simple' ? m.trn_mode_advanced() : m.trn_mode_simple()}
          </Button>
        </div>

        <p class="rounded-xl bg-primary/5 px-3 py-2 text-sm" role="status">
          <span class="font-semibold">{pathLabel}</span>
          <span class="block text-xs text-on-surface-variant">{m.trn_summary_line({ players: previewEntrants.length, matches: summary.matches, rounds: summary.rounds })}</span>
        </p>

        {#if !started}
          {#each suggestions as suggestion (`${suggestion.kind}-${suggestion.phase}`)}
            <Callout variant="info">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <p>{suggestionText(suggestion)}</p>
                <Button size="sm" variant="secondary" onclick={() => applySuggestion(suggestion)}>{suggestion.kind === 'empty' ? m.trn_fix_remove() : m.trn_fix_apply({ count: suggestion.last - phases[suggestion.phase].first + 1 })}</Button>
              </div>
            </Callout>
          {/each}
        {/if}

        {#if mode === 'simple'}
          {#if !started}
            <TournamentPresetPicker active={activePreset} players={previewEntrants.length} onPick={applyPreset} />
          {/if}
          <TournamentSentences bind:phases {parsed} {flow} {started} />
        {:else}
          <TournamentGraph
            phases={parsed}
            {flow}
            selected={selectedIndex}
            {overlaps}
            canBranch={!started && phases.length < TOURNAMENT_MAX_PHASES}
            canRemove={!started && phases.length > 1}
            onSelect={(index) => selectedKey = phases[index].key}
            onBranch={addPhase}
            onRemove={(index) => removePhase(phases[index].key)}
          />
          {#if !started}
            <p class="text-xs text-on-surface-variant">{m.trn_phase_add_hint()}</p>
          {/if}
          {#if overlaps.length}
            <Callout variant="warning"><p>{m.trn_studio_overlap({ phases: overlaps.map((i) => phaseName(phases[i], i)).join(', ') })}</p></Callout>
          {/if}

        {/if}

        <div class="rounded-xl border border-outline-variant bg-surface-container-low p-3">
          <h4 class="flex items-center gap-2 text-xs font-semibold"><Papicon icon="List" size={14} /> {m.trn_studio_final_heading({ count: previewEntrants.length })}</h4>
          <ul class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {#each finalRanges as range (range.key)}
              <li><span class="font-semibold">{range.first === range.last ? m.trn_studio_place({ n: range.first }) : m.trn_studio_places({ first: range.first, last: range.last })}</span> <span class="text-on-surface-variant">{range.label}</span></li>
            {/each}
          </ul>
        </div>
      </div>

      {#if selected}
        {@const row = selected}
        {#if mode === 'advanced'}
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
        {/if}

        <div class="section-card min-w-0 space-y-4 p-5">
          {#if mode === 'simple' && phases.length > 1}
            <div class="flex flex-wrap gap-2" role="group" aria-label={m.trn_studio_preview_pick()}>
              {#each phases as other, index (other.key)}
                <Button size="sm" variant={index === selectedIndex ? 'secondary' : 'ghost'} aria-pressed={index === selectedIndex} onclick={() => selectedKey = other.key}>{phaseName(other, index)}</Button>
              {/each}
            </div>
          {/if}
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
