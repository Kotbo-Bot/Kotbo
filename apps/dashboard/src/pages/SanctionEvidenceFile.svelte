<script lang="ts">
  import EvidenceViewer from '../lib/components/sanctions/EvidenceViewer.svelte';

  const { fileId } = $props<{ fileId: string }>();
  const share = new URLSearchParams(window.location.search).get('share');
</script>

<main class="fixed inset-0">
  <EvidenceViewer {fileId} {share} />
</main>
