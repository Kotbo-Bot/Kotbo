<script lang="ts">
  import { FormColorPicker as KotboFormColorPicker } from '@kotbo/ui';

  let {
    value = $bindable('#5865F2'),
    compact = undefined,
    disabled = undefined,
    id = undefined,
    ariaLabel = undefined,
    onchange = undefined,
  }: {
    value?: string;
    compact?: boolean;
    disabled?: boolean;
    id?: string;
    ariaLabel?: string;
    onchange?: (color: string) => void;
  } = $props();
</script>

<KotboFormColorPicker bind:value {compact} {disabled} {id} {ariaLabel} {onchange} />
