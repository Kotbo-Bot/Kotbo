<script lang="ts">
  import { m } from '../../i18n';
  import { getNodeDef, TRIGGER_THRESHOLD_KEY } from '@kotbo/shared';

  /**
   * Palier d'un déclencheur (messages, vocal, réputation, réactions, comptage,
   * tour), lu comme une phrase : « à 1000 messages envoyés ». Les bornes sont
   * celles du catalogue.
   */
  const {
    triggerType,
    value,
    onChange,
  }: {
    triggerType: string;
    value: unknown;
    onChange: (threshold: number) => void;
  } = $props();

  /** Unité affichée après le nombre, et rappel de la fréquence. */
  const UNITS: Record<string, { unit: () => string; hint: () => string }> = {
    OnMessageMilestone: { unit: () => m.wf_threshold_messages(), hint: () => m.wf_threshold_hint() },
    OnVoiceMilestone: { unit: () => m.wf_threshold_voice(), hint: () => m.wf_threshold_hint() },
    OnReputationMilestone: { unit: () => m.wf_threshold_reputation(), hint: () => m.wf_threshold_hint() },
    OnReactionMilestone: { unit: () => m.wf_threshold_reactions(), hint: () => m.wf_threshold_hint_reactions() },
    OnCountingMilestone: { unit: () => m.wf_threshold_counting(), hint: () => m.wf_threshold_hint_counting() },
    OnTowerClimbed: { unit: () => m.wf_threshold_tower(), hint: () => m.wf_threshold_hint_tower() },
  };

  const text = $derived(UNITS[triggerType] ?? UNITS.OnMessageMilestone);
  const field = $derived(getNodeDef(triggerType)?.config?.find((entry) => entry.key === TRIGGER_THRESHOLD_KEY));
</script>

<div class="space-y-1">
  <label class="flex flex-wrap items-center gap-2 text-xs text-on-surface">
    <span>{m.wf_threshold_prefix()}</span>
    <input
      type="number"
      min={field?.min ?? 1}
      max={field?.max}
      step="1"
      value={Number(value) || ''}
      oninput={(event) => onChange(Math.trunc(Number(event.currentTarget.value)))}
      class="w-24 px-2.5 py-1 rounded-lg bg-surface-container-highest border border-field-border text-on-surface focus:outline-none focus:border-primary/60"
    />
    <span>{text.unit()}</span>
  </label>
  <p class="text-2xs text-on-surface-variant">{text.hint()}</p>
</div>
