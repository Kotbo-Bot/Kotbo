<script lang="ts">
  import { SettingsRow, ToggleSwitch } from '../ui';

  let {
    label,
    description = '',
    checked = $bindable(),
    disabled = false,
  }: { label: string; description?: string; checked: boolean; disabled?: boolean } = $props();
</script>

<!-- La ligne porte sa propre marge : la retirer aligne son texte sur les champs voisins. -->
<div class="-mx-4">
  <SettingsRow {label} {description}>
    <ToggleSwitch {checked} onToggle={(value) => (checked = value)} {disabled} ariaLabel={label} />
  </SettingsRow>
</div>
