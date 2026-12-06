<script lang="ts">
  import type { Snippet } from 'svelte';
  const { d = 0, children }: { d?: number; children: Snippet } = $props();
</script>

<p class="lead r" style="--d:{d}">{@render children()}</p>
