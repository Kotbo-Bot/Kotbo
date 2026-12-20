<script lang="ts">
  /** Serveur d'origine d'une ligne partagée dans un réseau ; rien hors réseau. */
  import { onMount } from 'svelte';
  import { networkOrigins } from '../../stores/networkOrigins.svelte';
  import { authStore } from '../../stores/auth.svelte';

  let { guildId }: { guildId: string | null | undefined } = $props();

  onMount(() => {
    void networkOrigins.ensure();
  });
  $effect(() => {
    void authStore.selectedGuildId;
    void networkOrigins.ensure();
  });

  const name = $derived(networkOrigins.active ? networkOrigins.nameOf(guildId) : null);
</script>

{#if name}
  <span class="inline-flex max-w-40 items-center truncate rounded-full bg-surface-container-high px-2 py-0.5 text-2xs font-semibold text-on-surface-variant" title={name}>{name}</span>
{/if}
