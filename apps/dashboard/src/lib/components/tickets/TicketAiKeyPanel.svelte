<!--
  Clé API d'IA du serveur : les demandes d'IA des tickets sont alors facturées chez
  lui. Enregistrée à part du reste de la configuration ; elle ne revient jamais du
  serveur, on n'affiche que le fait qu'elle existe.
-->
<script lang="ts">
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { dashboardFetch } from '../../api';
  import { errorMessage } from '@kotbo/shared';
  import { m } from '../../i18n';
  import FormInput from '../FormInput.svelte';
  import { Button, ListGroup, ListRow } from '../ui';

  let {
    hasKey = $bindable(false),
    onremoved,
  }: {
    hasKey?: boolean;
    /** La suppression de la clé éteint la réponse automatique côté serveur : l'écran suit. */
    onremoved?: () => void;
  } = $props();

  let planOk = $state(true);
  let apiKey = $state('');
  let saving = $state(false);

  async function load() {
    if (!authStore.selectedGuildId) return;
    const res = await dashboardFetch('/tickets/ai-key').catch(() => null);
    if (!res?.ok) return;
    const body = await res.json();
    hasKey = body.hasKey;
    planOk = body.planOk;
  }

  async function save() {
    if (saving || !apiKey.trim()) return;
    saving = true;
    try {
      const res = await dashboardFetch('/tickets/ai-key', { method: 'PUT', payload: { apiKey } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || m.tkak_err_save());
      hasKey = body.hasKey;
      apiKey = '';
      toast.success(m.tkak_saved());
    } catch (err) {
      toast.error(errorMessage(err) || m.tkak_err_save());
    } finally {
      saving = false;
    }
  }

  async function remove() {
    const confirmed = await confirmDialog.ask({ title: m.tkak_remove_title(), description: m.tkak_remove_desc(), confirmLabel: m.common_delete(), variant: 'danger' });
    if (!confirmed) return;
    const res = await dashboardFetch('/tickets/ai-key', { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      toast.error(m.tkak_err_save());
      return;
    }
    hasKey = false;
    onremoved?.();
    toast.success(m.tkak_removed());
  }

  $effect(() => {
    void authStore.selectedGuildId;
    void load();
  });
</script>

<ListGroup title={m.tkak_title()} footer={m.tkak_footer()}>
  <ListRow label={m.tkak_label()} description={hasKey ? m.tkak_kept() : m.tkak_hint()}>
    <div class="flex flex-wrap items-center gap-2">
      <FormInput
        type="password"
        ariaLabel={m.tkak_label()}
        bind:value={apiKey}
        autocomplete="new-password"
        placeholder={hasKey ? '••••••••••••' : 'sk-ant-…'}
        className="w-64"
      />
      <Button variant="primary" loading={saving} disabled={!planOk || !apiKey.trim()} onclick={save}>{m.common_save()}</Button>
      {#if hasKey}
        <Button variant="ghost" icon="trash" class="text-error" onclick={remove}>{m.tkak_remove()}</Button>
      {/if}
    </div>
  </ListRow>
</ListGroup>
