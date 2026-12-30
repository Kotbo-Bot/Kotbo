<script module lang="ts">
  import { untrack, type Component, type Snippet } from 'svelte';

  type Shell = Component<{ children?: Snippet }>;
  // Gardées entre deux montages : changer de branche de routage ne clignote pas.
  const loaded = new Map<() => Promise<{ default: Shell }>, Shell>();
</script>

<script lang="ts">
  /** Habillage de page chargé à la demande : les pages publiques ne le téléchargent pas. */
  const { load, children }: { load: () => Promise<{ default: Shell }>; children?: Snippet } = $props();

  let Loaded = $state(untrack(() => loaded.get(load)));
  $effect(() => {
    if (Loaded) return;
    // Un échec est rattrapé par `vite:preloadError` (dashboard.ts), qui recharge.
    void load().then((module) => {
      loaded.set(load, module.default);
      Loaded = module.default;
    });
  });
</script>

{#if Loaded}
  <Loaded {children} />
{/if}
