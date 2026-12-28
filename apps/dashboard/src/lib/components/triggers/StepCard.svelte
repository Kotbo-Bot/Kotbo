<script lang="ts">
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import ValueField from './ValueField.svelte';
  import StepMessagePreview from './StepMessagePreview.svelte';
  import Self from './StepCard.svelte';
  import {
    COOLDOWN_SCOPES,
    COOLDOWN_SCOPE_LABELS,
    MAX_VARIABLE_NAME_LENGTH,
    acceptsMoreSteps,
    getAction,
    getCondition,
    isCooldownScope,
    movableSteps,
    type ActionStep,
    type ConditionStep,
    type ConditionTest,
    type CooldownStep,
    type RecipeStep,
    type ValueRef,
    type WaitStep,
  } from '@kotbo/shared';
  import { DURATION_UNITS, splitDuration, toSeconds, type DurationUnit } from '../../durationUnits';

  /**
   * Une étape rendue comme une phrase.
   *
   * Le libellé vient de la bibliothèque partagée sous forme de texte à trous ;
   * ce composant se contente de découper la phrase et de poser un contrôle dans
   * chaque trou. Ajouter une action au catalogue suffit donc à la rendre
   * éditable, sans toucher à l'interface.
   */
  const {
    step,
    triggerType,
    roles = [],
    channels = [],
    problems = [],
    focusStepId = null,
    depth = 0,
    canMoveUp = false,
    canMoveDown = false,
    onChange,
    onRemove,
    onMove,
    onAddInside,
  }: {
    step: RecipeStep;
    triggerType: string;
    roles?: { id: string; name: string }[];
    channels?: { id: string; name: string }[];
    problems?: string[];
    /** Étape à montrer : celle qui a échoué dans le rejeu d'où l'on vient. */
    focusStepId?: string | null;
    depth?: number;
    canMoveUp?: boolean;
    canMoveDown?: boolean;
    onChange: (step: RecipeStep) => void;
    onRemove: (id: string) => void;
    onMove: (id: string, delta: number) => void;
    onAddInside: (branch: 'then' | 'otherwise', parentId: string) => void;
  } = $props();

  const action = $derived(step.kind === 'action' ? getAction((step as ActionStep).action) : undefined);

  const focused = $derived(focusStepId !== null && step.id === focusStepId);
  let card = $state<HTMLElement | null>(null);

  $effect(() => {
    if (focused) card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  /** Découpe une phrase à trous en morceaux de texte et en champs. */
  function parts(sentence: string): { text?: string; field?: string }[] {
    return sentence
      .split(/(\{[a-zA-Z0-9_]+\})/)
      .filter((piece) => piece !== '')
      .map((piece) => (piece.startsWith('{') ? { field: piece.slice(1, -1) } : { text: piece }));
  }

  function setValue(key: string, value: ValueRef): void {
    const current = step as ActionStep;
    onChange({ ...current, values: { ...current.values, [key]: value } });
  }

  function updateTest(id: string, patch: Partial<ConditionTest>): void {
    const current = step as ConditionStep;
    onChange({
      ...current,
      tests: current.tests.map((test) => (test.id === id ? { ...test, ...patch } : test)),
    });
  }

  function removeTest(id: string): void {
    const current = step as ConditionStep;
    onChange({ ...current, tests: current.tests.filter((test) => test.id !== id) });
  }

  function updateBranch(branch: 'then' | 'otherwise', steps: RecipeStep[]): void {
    onChange({ ...(step as ConditionStep), [branch]: steps });
  }

  function replaceInBranch(branch: 'then' | 'otherwise', updated: RecipeStep): void {
    const current = step as ConditionStep;
    updateBranch(branch, current[branch].map((child) => (child.id === updated.id ? updated : child)));
  }

  function removeFromBranch(branch: 'then' | 'otherwise', id: string): void {
    const current = step as ConditionStep;
    updateBranch(branch, current[branch].filter((child) => child.id !== id));
  }

  function moveInBranch(branch: 'then' | 'otherwise', id: string, delta: number): void {
    const current = step as ConditionStep;
    const list = [...current[branch]];
    const index = list.findIndex((child) => child.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= list.length) return;
    const [moved] = list.splice(index, 1);
    list.splice(target, 0, moved);
    updateBranch(branch, list);
  }

  const ACCENT: Record<RecipeStep['kind'], string> = {
    action: 'border-l-primary/60',
    condition: 'border-l-amber-400/60',
    wait: 'border-l-sky-400/60',
    cooldown: 'border-l-primary/40',
  };

  const UNIT_LABELS: Record<DurationUnit, () => string> = {
    seconds: () => m.wf_unit_seconds(),
    minutes: () => m.wf_unit_minutes(),
    hours: () => m.wf_unit_hours(),
    days: () => m.wf_unit_days(),
  };

  const cooldownDuration = $derived(step.kind === 'cooldown' ? splitDuration((step as CooldownStep).seconds) : null);

  function setCooldown(patch: Partial<CooldownStep>): void {
    onChange({ ...(step as CooldownStep), ...patch });
  }

  /** Actions dont l'étape montre ce que Discord affichera. */
  const PREVIEWED_ACTIONS = new Set(['SendMessage', 'SendEmbed', 'KeepMessage']);
  let showPreview = $state(false);

  /** Réglages déjà posés dans la phrase : inutile de les répéter dessous. */
  const extraOptions = $derived(
    action ? action.fields.filter((field) => field.option && !action.sentence.includes(`{${field.key}}`)) : [],
  );
</script>

<article
  bind:this={card}
  class="rounded-2xl bg-surface-container-high/60 border border-outline-variant/15 border-l-[3px] {ACCENT[step.kind]} {focused
    ? 'ring-2 ring-error/60'
    : problems.length > 0 ? 'ring-1 ring-warning/30' : ''}"
>
  <div class="flex items-start gap-2 p-3">
    <div class="flex-1 min-w-0 space-y-2">
      {#if step.kind === 'action' && action}
        <div class="flex flex-wrap items-center gap-x-1.5 gap-y-2 text-sm text-on-surface">
          <Papicon icon={action.icon} size={14} class="text-primary shrink-0" />
          {#each parts(action.sentence) as piece}
            {#if piece.text}
              <span class="text-on-surface-variant">{piece.text}</span>
            {:else}
              {@const field = action.fields.find((f) => f.key === piece.field)}
              {#if field}
                <ValueField
                  kind={field.kind}
                  value={(step as ActionStep).values[field.key]}
                  {triggerType}
                  {roles}
                  {channels}
                  placeholder={field.placeholder}
                  label={field.label}
                  optional={field.optional}
                  ai={field.key === 'text' || field.key === 'description'}
                  onChange={(value) => setValue(field.key, value)}
                />
              {/if}
            {/if}
          {/each}
        </div>

        {#each extraOptions as option (option.key)}
          <div class="flex {option.kind === 'lines' ? 'items-start' : 'items-center'} gap-2 text-xs text-on-surface-variant">
            <span>{option.label}</span>
            <ValueField
              kind={option.kind}
              value={(step as ActionStep).values[option.key]}
              {triggerType}
              placeholder={option.placeholder}
              label={option.label}
              ai={option.key === 'text' || option.key === 'description'}
              onChange={(value) => setValue(option.key, value)}
            />
          </div>
        {/each}

        {#if PREVIEWED_ACTIONS.has(action.type)}
          <button
            type="button"
            onclick={() => (showPreview = !showPreview)}
            aria-expanded={showPreview}
            class="inline-flex items-center gap-1.5 text-2xs font-semibold text-primary hover:underline"
          >
            <Papicon icon={showPreview ? 'ChevronUp' : 'ChevronDown'} size={11} />
            {showPreview ? m.wf_preview_hide() : m.wf_preview_show()}
          </button>
          {#if showPreview}
            <div class="max-w-xl space-y-1">
              <StepMessagePreview step={step as ActionStep} {triggerType} {channels} />
              <p class="text-2xs text-on-surface-variant">{m.wf_preview_hint()}</p>
            </div>
          {/if}
        {/if}

      {:else if step.kind === 'wait'}
        <div class="flex flex-wrap items-center gap-2 text-sm text-on-surface">
          <Papicon icon="Clock" size={14} class="text-sky-700 dark:text-sky-300 shrink-0" />
          <span class="text-on-surface-variant">{m.wf_wait_prefix()}</span>
          <input aria-label={m.wf_wait_seconds()}
            type="number"
            min="1"
            value={(step as WaitStep).seconds}
            oninput={(event) => onChange({ ...(step as WaitStep), seconds: Math.max(1, Number(event.currentTarget.value)) })}
            class="w-24 px-2.5 py-1 rounded-lg text-xs bg-surface-container-highest border border-field-border text-on-surface focus:outline-none focus:border-primary/60"
          />
          <span class="text-on-surface-variant">{m.wf_wait_suffix()}</span>
        </div>

      {:else if step.kind === 'cooldown' && cooldownDuration}
        <div class="flex flex-wrap items-center gap-2 text-sm text-on-surface">
          <Papicon icon="Timer" size={14} class="text-primary shrink-0" />
          <span class="text-on-surface-variant">{m.wf_cooldown_prefix()}</span>
          <input
            type="number"
            min="1"
            value={cooldownDuration.amount}
            oninput={(event) => setCooldown({ seconds: toSeconds(Number(event.currentTarget.value), cooldownDuration.unit) })}
            class="w-20 px-2.5 py-1 rounded-lg text-xs bg-surface-container-highest border border-field-border text-on-surface focus:outline-none focus:border-primary/60"
            aria-label={m.wf_cooldown_amount()}
          />
          <select
            value={cooldownDuration.unit}
            onchange={(event) => setCooldown({ seconds: toSeconds(cooldownDuration.amount, event.currentTarget.value as DurationUnit) })}
            class="px-2 py-1 rounded-lg text-xs bg-surface-container-highest border border-field-border text-on-surface cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label={m.wf_cooldown_unit()}
          >
            {#each DURATION_UNITS as entry (entry.unit)}
              <option value={entry.unit}>{UNIT_LABELS[entry.unit]()}</option>
            {/each}
          </select>
          <span class="text-on-surface-variant">{m.wf_cooldown_for()}</span>
          <select
            value={(step as CooldownStep).scope}
            onchange={(event) => {
              const scope = event.currentTarget.value;
              if (isCooldownScope(scope)) setCooldown({ scope });
            }}
            class="px-2 py-1 rounded-lg text-xs bg-surface-container-highest border border-field-border text-on-surface cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            aria-label={m.wf_cooldown_scope()}
          >
            {#each COOLDOWN_SCOPES as scope (scope)}
              <option value={scope}>{COOLDOWN_SCOPE_LABELS[scope]}</option>
            {/each}
          </select>
        </div>
        <p class="text-2xs text-on-surface-variant">{m.wf_cooldown_hint()}</p>

      {:else if step.kind === 'condition'}
        <div class="space-y-2">
          <div class="flex flex-wrap items-center gap-2">
            <Papicon icon="GitBranch" size={14} class="text-warning shrink-0" />
            <span class="text-sm font-semibold text-on-surface">{m.wf_if()}</span>
            {#if (step as ConditionStep).tests.length > 1}
              <select aria-label={m.wf_match_mode()}
                value={(step as ConditionStep).match}
                onchange={(event) => onChange({ ...(step as ConditionStep), match: event.currentTarget.value as 'all' | 'any' })}
                class="px-2 py-0.5 rounded-lg text-2xs bg-surface-container-highest border border-field-border text-on-surface-variant cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <option value="all">{m.wf_match_all()}</option>
                <option value="any">{m.wf_match_any()}</option>
              </select>
            {/if}
          </div>

          {#each (step as ConditionStep).tests as test (test.id)}
            {@const def = getCondition(test.condition)}
            {#if def}
              <div class="flex flex-wrap items-center gap-x-1.5 gap-y-2 pl-5 text-sm">
                {#each parts(test.negate ? def.negativeSentence : def.sentence) as piece}
                  {#if piece.text}
                    <span class="text-on-surface-variant">{piece.text}</span>
                  {:else if piece.field === 'operator' && def.operators}
                    <select aria-label={m.wf_operator()}
                      value={test.operator ?? def.defaultOperator}
                      onchange={(event) => updateTest(test.id, { operator: event.currentTarget.value })}
                      class="px-2 py-1 rounded-lg text-xs bg-surface-container-highest border border-field-border text-on-surface cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {#each def.operators as operator (operator.value)}
                        <option value={operator.value}>{operator.label}</option>
                      {/each}
                    </select>
                  {:else if piece.field === 'name'}
                    <input
                      type="text"
                      value={test.name ?? ''}
                      maxlength={MAX_VARIABLE_NAME_LENGTH}
                      placeholder={m.wf_variable_placeholder()}
                      oninput={(event) => updateTest(test.id, { name: event.currentTarget.value })}
                      class="w-28 px-2.5 py-1 rounded-lg text-xs bg-surface-container-highest border border-field-border text-on-surface focus:outline-none focus:border-primary/60"
                      aria-label={m.wf_variable_name()}
                    />
                  {:else if piece.field === 'value' && def.valueKind}
                    <ValueField
                      kind={def.valueKind}
                      value={test.value}
                      label={m.wf_test_value()}
                      {triggerType}
                      {roles}
                      {channels}
                      onChange={(value) => updateTest(test.id, { value })}
                    />
                  {/if}
                {/each}

                <button
                  type="button"
                  onclick={() => updateTest(test.id, { negate: !test.negate })}
                  class="px-2 py-0.5 rounded-lg text-2xs font-medium border transition-colors {test.negate
                    ? 'bg-error/15 border-error/30 text-on-error-container'
                    : 'bg-surface-container-highest border-outline-variant/20 text-on-surface-variant hover:text-on-surface'}"
                  title={m.wf_invert_title()}
                >{m.wf_invert()}</button>
                <button
                  type="button"
                  onclick={() => removeTest(test.id)}
                  class="p-1 rounded-lg text-on-surface-variant hover:text-error transition-colors"
                  aria-label={m.wf_remove_test()}
                ><Papicon icon="Trash" size={12} /></button>
              </div>
            {/if}
          {/each}
        </div>
      {/if}

      {#each problems as problem}
        <p class="flex items-center gap-1.5 text-2xs text-warning/90">
          <Papicon icon="Warning" size={11} />
          {problem}
        </p>
      {/each}
    </div>

    <div class="flex items-center gap-0.5 shrink-0">
      <button
        type="button"
        disabled={!canMoveUp}
        onclick={() => onMove(step.id, -1)}
        class="p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest disabled:opacity-20 disabled:hover:bg-transparent transition-colors"
        aria-label={m.wf_move_up()}
      ><Papicon icon="ChevronUp" size={13} /></button>
      <button
        type="button"
        disabled={!canMoveDown}
        onclick={() => onMove(step.id, 1)}
        class="p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-highest disabled:opacity-20 disabled:hover:bg-transparent transition-colors"
        aria-label={m.wf_move_down()}
      ><Papicon icon="ChevronDown" size={13} /></button>
      <button
        type="button"
        onclick={() => onRemove(step.id)}
        class="p-1.5 rounded-lg text-on-surface-variant hover:text-error hover:bg-error/10 transition-colors"
        aria-label={m.wf_remove_step()}
      ><Papicon icon="Trash" size={13} /></button>
    </div>
  </div>

  {#if step.kind === 'condition'}
    {#each [{ key: 'then' as const, label: m.wf_then() }, { key: 'otherwise' as const, label: m.wf_else() }] as branch (branch.key)}
      <div class="px-3 pb-3">
        <div class="pl-3 border-l border-dashed border-outline-variant/25 space-y-2">
          <p class="text-xs font-semibold text-on-surface-variant">{branch.label}</p>

          {#each (step as ConditionStep)[branch.key] as child, index (child.id)}
            {@const movable = movableSteps((step as ConditionStep)[branch.key], index)}
            <Self
              step={child}
              {triggerType}
              {roles}
              {channels}
              {focusStepId}
              depth={depth + 1}
              canMoveUp={movable.up}
              canMoveDown={movable.down}
              onChange={(updated) => replaceInBranch(branch.key, updated)}
              onRemove={(id) => removeFromBranch(branch.key, id)}
              onMove={(id, delta) => moveInBranch(branch.key, id, delta)}
              {onAddInside}
            />
          {/each}

          {#if acceptsMoreSteps((step as ConditionStep)[branch.key])}
            <button
              type="button"
              onclick={() => onAddInside(branch.key, step.id)}
              class="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-2xs font-medium text-on-surface-variant border border-dashed border-outline-variant/25 hover:text-on-surface hover:border-primary/40 transition-colors"
            >
              <Papicon icon="Plus" size={11} />
              {m.wf_add_step()}
            </button>
          {:else}
            <p class="text-2xs text-on-surface-variant leading-snug">{m.wf_condition_closes()}</p>
          {/if}
        </div>
      </div>
    {/each}
  {/if}
</article>
