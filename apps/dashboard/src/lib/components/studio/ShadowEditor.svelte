<script lang="ts">
  /** Ombre portée : interrupteur, puis couleur, opacité, flou et décalage. */
  import { m } from '../../i18n';
  import type { ShadowSpec } from '@kotbo/shared/studio';
  import FormColorPicker from '../FormColorPicker.svelte';

  /** `max` : décalage et flou maximaux, en px du cadre dessiné. */
  let { enabled = $bindable(), spec = $bindable(), max = 16 }: { enabled: boolean; spec: ShadowSpec; max?: number } = $props();
</script>

<label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={enabled} />{m.studio_layer_shadow()}</label>
{#if enabled}
  <div class="grid grid-cols-2 gap-3">
    <label class="grid gap-1 text-sm">
      {m.studio_shadow_color()}
      <FormColorPicker bind:value={spec.color} />
    </label>
    <label class="grid gap-1 text-sm">
      {m.studio_layer_opacity({ value: spec.opacity })}
      <input type="range" min="0" max="100" class="w-full" bind:value={spec.opacity} />
    </label>
    <label class="grid gap-1 text-sm">
      {m.studio_shadow_x({ value: spec.x })}
      <input type="range" min={-max} {max} class="w-full" bind:value={spec.x} />
    </label>
    <label class="grid gap-1 text-sm">
      {m.studio_shadow_y({ value: spec.y })}
      <input type="range" min={-max} {max} class="w-full" bind:value={spec.y} />
    </label>
    <label class="col-span-2 grid gap-1 text-sm">
      {m.studio_shadow_blur({ value: spec.blur })}
      <input type="range" min="0" {max} class="w-full" bind:value={spec.blur} />
    </label>
  </div>
{/if}
