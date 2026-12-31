<script lang="ts">
  import SearchableSelect from '../SearchableSelect.svelte';
  import { Field } from '../ui';

  let {
    id,
    label,
    hint = '',
    error = '',
    required = false,
    value = $bindable(),
    options,
    placeholder,
    disabled = false,
  }: {
    id: string;
    label: string;
    hint?: string;
    error?: string;
    required?: boolean;
    value: string | null;
    options: Array<{ id: string; name: string }>;
    placeholder: string;
    disabled?: boolean;
  } = $props();
</script>

<Field {id} {label} {hint} {error} {required}>
  {#snippet children(id, describedBy)}
    <SearchableSelect {id} {describedBy} bind:value {options} {placeholder} {disabled} />
  {/snippet}
</Field>
