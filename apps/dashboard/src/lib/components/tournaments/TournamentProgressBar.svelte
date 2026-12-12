<!-- Barre d'avancement d'un tournoi ou d'un tirage ; le compte est toujours écrit à côté. -->
<script lang="ts">
  let { value, total }: { value: number; total: number } = $props();

  const percent = $derived(total > 0 ? Math.min(100, (value / total) * 100) : 0);
</script>

<span class="block h-1.5 w-full overflow-hidden rounded-full bg-surface-container-highest" aria-hidden="true">
  <span class="block h-full rounded-full bg-primary motion-safe:transition-[width]" style="width: {percent}%"></span>
</span>
