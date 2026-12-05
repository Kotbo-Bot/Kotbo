<!-- Parcours d'un formulaire de recrutement : étapes, grade d'arrivée, période d'essai. -->
<script lang="ts">
  import { recruitmentSteps, parseRecruitmentFlow, MAX_RECRUITMENT_STEPS } from '@kotbo/shared';
  import Papicon from '../Papicon.svelte';
  import { Button } from '../ui';
  import { m } from '../../i18n';

  type Grade = { name: string; hierarchyId?: string | null };
  const { flow, hierarchyId, grades, onsave }: {
    flow: unknown;
    hierarchyId?: string | null;
    grades: Grade[];
    onsave: (flow: unknown) => void;
  } = $props();

  const poleGrades = $derived(hierarchyId ? grades.filter((g) => g.hierarchyId === hierarchyId) : grades);
  // svelte-ignore state_referenced_locally
  let steps = $state(recruitmentSteps(flow).map((s) => ({ ...s })));
  // svelte-ignore state_referenced_locally
  let grade = $state(parseRecruitmentFlow(flow)?.grade ?? '');
  // svelte-ignore state_referenced_locally
  let testingDays = $state<number | null>(parseRecruitmentFlow(flow)?.testingDays ?? null);
  const field = 'bg-surface-container rounded-lg px-2 py-1.5 text-2xs font-semibold outline-none border border-field-border focus:border-primary';
</script>

<details class="rounded-lg bg-surface-container/40 p-3 text-xs text-on-surface-variant">
  <summary class="cursor-pointer font-semibold text-on-surface">{m.rf_title()}</summary>
  <div class="mt-2 space-y-2">
    <p class="text-2xs">{m.rf_hint()}</p>
    {#each steps as step, i}
      <div class="flex items-center gap-2">
        <input class="{field} min-w-0 flex-1" maxlength="60" aria-label={m.rf_step_name()} placeholder={m.rf_step_name()} bind:value={step.name} />
        <label class="flex items-center gap-1 text-2xs"><input type="checkbox" bind:checked={step.ticket} />{m.rf_step_ticket()}</label>
        <button type="button" aria-label={m.rf_remove_step()} title={m.rf_remove_step()} onclick={() => steps.splice(i, 1)}><Papicon icon="trash-2" size={13} /></button>
      </div>
    {/each}
    {#if steps.length < MAX_RECRUITMENT_STEPS}
      <Button variant="ghost" size="sm" icon="plus" onclick={() => steps.push({ name: '', ticket: false })}>{m.rf_add_step()}</Button>
    {/if}
    <label class="flex items-center justify-between gap-3">
      <span>{m.rf_grade()}</span>
      <select class="{field} max-w-40" bind:value={grade}>
        <option value="">{m.rf_grade_auto()}</option>
        {#each poleGrades as g (g.name)}<option value={g.name}>{g.name}</option>{/each}
      </select>
    </label>
    <label class="flex items-center justify-between gap-3">
      <span>{m.rf_testing()}</span>
      <input class="{field} w-20" type="number" min="0" max="365" placeholder={m.rf_testing_auto()} bind:value={testingDays} />
    </label>
    <Button variant="secondary" size="sm" onclick={() => onsave({ steps, grade: grade || null, testingDays })}>{m.common_save()}</Button>
  </div>
</details>
