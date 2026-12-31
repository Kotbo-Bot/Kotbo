<!-- Carré coloré, verbe et durée d'une sanction : même rendu dans le tableau et la liste en cours. -->
<script lang="ts">
  import { durationLabel, typeLabel } from '../../sanctions/formatters';
  import { sanctionKind } from '../../sanctions/overview';
  import Papicon from '../Papicon.svelte';

  const { type, weight, seconds = null }: { type: string; weight?: number; seconds?: number | null } = $props();

  const TILES = {
    warn: ['bg-amber-700', 'alert-triangle'],
    mute: ['bg-orange-700', 'clock'],
    kick: ['bg-orange-800', 'log-out'],
    ban: ['bg-red-700', 'gavel'],
  } as const;
  const tile = $derived(TILES[sanctionKind(type) ?? 'mute']);
</script>

<span class="inline-flex items-center gap-2 whitespace-nowrap text-xs font-semibold">
  <span class="flex h-6 w-6 items-center justify-center rounded-lg text-white {tile[0]}" aria-hidden="true">
    <Papicon icon={tile[1]} size={14} />
  </span>
  {typeLabel(type, weight)}
  {#if seconds}
    <span class="rounded-md bg-on-surface/6 px-1.5 py-0.5 font-medium">{durationLabel(seconds)}</span>
  {/if}
</span>
