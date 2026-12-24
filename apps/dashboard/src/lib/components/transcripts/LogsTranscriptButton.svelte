<!--
  Bouton « Créer une transcription » autonome : ouvre la fenêtre de création
  (préremplie par l'appelant), puis la transcription créée dans le lecteur.
  Utilisé par la page Logs, la fiche membre et la fiche sanction.
-->
<script lang="ts">
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { m } from '../../i18n';
  import { Button } from '../ui';
  import type { TranscriptCreateInitial } from '../../transcripts/entries';
  import TranscriptCreateModal from './TranscriptCreateModal.svelte';
  import TranscriptViewer from './TranscriptViewer.svelte';

  const { initial = {}, label = '', variant = 'secondary', size = 'md', fullWidth = false, oncreated }: {
    initial?: TranscriptCreateInitial;
    label?: string;
    variant?: 'primary' | 'secondary' | 'ghost';
    size?: 'sm' | 'md';
    fullWidth?: boolean;
    oncreated?: (id: string) => void;
  } = $props();

  let createOpen = $state(false);
  let viewId = $state<string | null>(null);

  /** Droit d'écrire sur les logs : modération ou configuration de la fonctionnalité, ou gestion des réglages. */
  const canWrite = $derived(
    !!dashboardStore.state.featureAccess?.logs?.canModerate ||
      !!dashboardStore.state.featureAccess?.logs?.canConfigure ||
      !!dashboardStore.state.access?.canManageSettings,
  );
</script>

{#if canWrite}
  <Button {variant} {size} {fullWidth} icon="file-text" onclick={() => (createOpen = true)}>{label || m.tl_create_btn()}</Button>
  <TranscriptCreateModal
    bind:open={createOpen}
    {initial}
    oncreated={(id) => {
      viewId = id;
      oncreated?.(id);
    }}
  />
  <TranscriptViewer transcriptId={viewId} canWrite onclose={() => (viewId = null)} onopen={(id) => (viewId = id)} />
{/if}
