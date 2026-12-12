<!-- Prévient l'administrateur quand le bot ne peut pas créer les événements Discord d'un module. -->
<script lang="ts">
  import Callout from './ui/Callout.svelte';
  import { m } from '../i18n';

  /** `false` seulement : inconnu, ou API pas encore à jour, n'affiche rien. */
  const { canCreateEvents, class: className = '' }: { canCreateEvents: boolean | null | undefined; class?: string } = $props();
</script>

{#if canCreateEvents === false}
  <Callout variant="warning" title={m.discord_events_blocked_title()} class={className}><p>{m.discord_events_blocked_desc()}</p></Callout>
{/if}
