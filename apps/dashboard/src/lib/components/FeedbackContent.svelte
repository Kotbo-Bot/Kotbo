<script lang="ts">
  /** Texte d'un retour, avec ses liens cliquables. */
  const { text }: { text: string } = $props();

  // Le groupe capturant garde les liens dans le découpage, aux rangs impairs.
  const parts = $derived(text.split(/(https?:\/\/[^\s<>"]+)/g));
</script>

{#each parts as part, index (index)}{#if index % 2}<a href={part} target="_blank" rel="noopener noreferrer nofollow" class="text-primary underline break-all">{part}</a>{:else}{part}{/if}{/each}
