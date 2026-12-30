<script lang="ts">
  /**
   * La fiche membre embarque les graphiques et la conversation Discord : elle ne
   * se télécharge qu'à sa première ouverture, puis reste montée.
   */
  import type { ComponentProps } from 'svelte';
  import type MemberCaseModal from './MemberCaseModal.svelte';

  const props: ComponentProps<typeof MemberCaseModal> = $props();

  let opened = $state(false);
  $effect(() => {
    if (props.open) opened = true;
  });
</script>

{#if opened}
  {#await import('./MemberCaseModal.svelte') then module}
    {@const Loaded = module.default}
    <Loaded {...props} />
  {/await}
{/if}
