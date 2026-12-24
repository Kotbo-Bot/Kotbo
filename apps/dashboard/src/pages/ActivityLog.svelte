<script lang="ts">
  /**
   * L'ancienne page « Activité » est devenue la source « Actions du staff » de la
   * page Journaux : l'ancienne adresse y renvoie.
   */
  import { onMount } from 'svelte';
  import { router } from 'tinro';

  onMount(() => router.goto('/logs', true));
</script>
