<!-- Carré coloré d'une ligne du journal, au même rendu que les sanctions. -->
<script lang="ts">
  import { logKind } from '../../logs/logKind';
  import Papicon from '../Papicon.svelte';

  const { verb, module }: { verb: string; module: string } = $props();

  const TONES = { create: 'bg-green-700', update: 'bg-amber-700', delete: 'bg-red-700', other: 'bg-slate-600' } as const;
  const kind = $derived(logKind(verb, module));
</script>

<span class="inline-flex h-5 w-5 flex-none items-center justify-center rounded-md align-middle text-white {TONES[kind.crud]}" aria-hidden="true">
  <Papicon icon={kind.icon} size={12} />
</span>
