<script lang="ts">
  /** Couleur unie ou dégradé : le même réglage sert à la forme, aux icônes et au texte. */
  import { m } from '../../i18n';
  import FormColorPicker from '../FormColorPicker.svelte';
  import type { FillSpec } from '../../studio/roleIcon';

  let { fill = $bindable(), label }: { fill: FillSpec; label: string } = $props();
</script>

<fieldset class="grid gap-2">
  <legend class="mb-1 text-sm font-medium">{label}</legend>
  <div class="flex items-center gap-2">
    <div role="group" aria-label={m.studio_color_a()}><FormColorPicker bind:value={fill.a} /></div>
    {#if fill.mode === 'gradient'}
      <div role="group" aria-label={m.studio_color_b()}><FormColorPicker bind:value={fill.b} /></div>
    {/if}
    <label class="ml-auto flex items-center gap-2 text-sm">
      <input type="checkbox" checked={fill.mode === 'gradient'} onchange={(e) => (fill.mode = e.currentTarget.checked ? 'gradient' : 'solid')} />
      {m.studio_gradient()}
    </label>
  </div>
  {#if fill.mode === 'gradient'}
    <label class="grid gap-1 text-xs text-on-surface-variant">
      {m.studio_angle({ value: fill.angle })}
      <input type="range" min="0" max="360" step="5" class="w-full" bind:value={fill.angle} />
    </label>
  {/if}
</fieldset>
