<script lang="ts">
  import { brandingStore } from '../lib/stores/branding.svelte';
  import { pageTitle } from '../lib/pageFocus';
  import { m } from '../lib/i18n';
  import EvidenceViewer from '../lib/components/sanctions/EvidenceViewer.svelte';

  const { fileId } = $props<{ fileId: string }>();
  const share = new URLSearchParams(window.location.search).get('share');
</script>

<svelte:head><title>{pageTitle(m.sef_default_name(), brandingStore.brandName)}</title></svelte:head>

<main class="fixed inset-0">
  <EvidenceViewer {fileId} {share} />
</main>
