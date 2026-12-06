<script lang="ts">
  /** Le chiffre ou le mot géant de la slide. Un nombre se compte ; un texte s'affiche tel quel. */
  import Count from './Count.svelte';

  const { value, unit = '', d = 1, mode = '' }: { value: number | string; unit?: string; d?: number; mode?: '' | 'w' | 'm' } = $props();
</script>

<div class="hero r {mode}" style="--d:{d}">
  <span class="nu">{#if typeof value === 'number'}<Count {value} />{:else}{value}{/if}{#if unit}<span class="u">{unit}</span>{/if}</span>
</div>
