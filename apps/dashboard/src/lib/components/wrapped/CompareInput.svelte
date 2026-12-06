<script lang="ts">
  /** Champ de saisie d'un lien : libellé accessible, Entrée valide. */
  let { value = $bindable(''), label, placeholder = '', onenter }: { value: string; label: string; placeholder?: string; onenter: () => void } = $props();
</script>

<input
  class="input min-w-0 flex-1"
  type="url"
  aria-label={label}
  {placeholder}
  bind:value
  onkeydown={(event) => { if (event.key === 'Enter') onenter(); }}
/>
