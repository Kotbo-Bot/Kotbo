<script lang="ts">
  import Papicon from '../Papicon.svelte';

  let { icon, title, description }: { icon: string; title: string; description: string } = $props();
</script>

<div class="border-b border-outline-variant/15 pb-3">
  <h3 class="text-lg font-semibold flex items-center gap-2"><Papicon {icon} size={18} /> {title}</h3>
  <p class="text-xs text-on-surface-variant mt-1">{description}</p>
</div>
