<script lang="ts">
  import { m } from '../../i18n';

  /** Clés des boutons écoutés par le déclencheur « Clic sur un bouton », relues par le bot. */
  const { value, onChange }: { value: unknown; onChange: (value: string) => void } = $props();

  const text = $derived(typeof value === 'string' ? value : '');
</script>

<label class="block space-y-1.5">
  <span class="block text-2xs font-medium text-on-surface-variant/80">{m.wf_button_filter_label()}</span>
  <input
    type="text"
    value={text}
    oninput={(e) => onChange(e.currentTarget.value)}
    placeholder={m.wf_button_filter_placeholder()}
    class="w-full px-2 py-1 rounded-lg bg-surface-container-highest border border-field-border text-2xs text-on-surface"
  />
  <span class="block text-2xs text-on-surface-variant">{m.wf_button_filter_hint()}</span>
</label>
