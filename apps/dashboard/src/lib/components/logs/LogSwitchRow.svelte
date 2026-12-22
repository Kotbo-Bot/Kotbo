<!-- Une option oui/non : le libellé à gauche, l'interrupteur à droite. -->
<script lang="ts">
  import ToggleSwitch from '../ToggleSwitch.svelte';

  let { label, checked, onchange }: { label: string; checked: boolean; onchange: (value: boolean) => void } = $props();
</script>

<div class="flex min-h-10 items-center justify-between gap-3 rounded-xl px-1">
  <span class="text-sm text-on-surface">{label}</span>
  <ToggleSwitch {checked} ariaLabel={label} onToggle={onchange} />
</div>
