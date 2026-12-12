<script lang="ts">
  /**
   * Bandeau en bas d'un écran de filtre désactivé : dit que le filtre ne fait rien
   * pour l'instant et l'active d'un clic. L'appelant décide quoi écrire et enregistre.
   */
  import { m } from '../../i18n';
  import Callout from '../ui/Callout.svelte';
  import Button from '../ui/Button.svelte';

  let { name, onactivate, busy = false }: {
    name: string;
    onactivate: () => void | Promise<void>;
    busy?: boolean;
  } = $props();
</script>

<div class="sticky bottom-4 z-10 mt-6">
  <Callout variant="warning" title={m.dfb_title({ name })}>
    {m.dfb_desc()}
    {#snippet actions()}
      <Button size="sm" variant="primary" disabled={busy} onclick={onactivate}>{m.dfb_activate()}</Button>
    {/snippet}
  </Callout>
</div>
