<script lang="ts">
  import { Field } from '../ui';

  let {
    id,
    label,
    hint = '',
    value = $bindable(),
    min = 0,
    max = undefined,
    unit = '',
    disabled = false,
  }: {
    id: string;
    label: string;
    hint?: string;
    value: number;
    min?: number;
    max?: number;
    unit?: string;
    disabled?: boolean;
  } = $props();
</script>

<Field {id} {label} {hint}>
  {#snippet children(id, describedBy)}
    <div class="flex items-center gap-2">
      <input {id} aria-describedby={describedBy} class="input max-w-40 tabular-nums" type="number" step="1" {min} {max} bind:value {disabled} />
      {#if unit}<span class="text-xs text-on-surface-variant shrink-0">{unit}</span>{/if}
    </div>
  {/snippet}
</Field>
