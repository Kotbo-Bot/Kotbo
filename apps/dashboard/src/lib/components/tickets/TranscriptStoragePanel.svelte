<!--
  Copie des transcriptions dans le stockage du serveur (bucket compatible S3).
  Enregistre à part du reste de la configuration des tickets : la clé secrète ne
  revient jamais du serveur, on n'affiche que le fait qu'elle existe.
-->
<script lang="ts">
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { dashboardFetch } from '../../api';
  import { errorMessage } from '@kotbo/shared';
  import { m, dateLocale } from '../../i18n';
  import FormInput from '../FormInput.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import { Button, Callout, ListGroup, ListRow } from '../ui';

  type Status = {
    planOk: boolean; configured: boolean; enabled: boolean; endpoint: string; region: string; bucket: string;
    prefix: string; accessKeyId: string; hasSecret: boolean; archivedCount: number;
    lastOkAt: string | null; lastError: string | null; lastErrorAt: string | null;
  };

  let status = $state<Status | null>(null);
  let form = $state({ enabled: false, endpoint: '', region: 'auto', bucket: '', prefix: '', accessKeyId: '', secretAccessKey: '' });
  let saving = $state(false);
  let testing = $state(false);
  /** Résultat du dernier test lancé depuis cet écran. */
  let testResult = $state<{ ok: boolean; error?: string } | null>(null);

  function fill(next: Status) {
    status = next;
    form = { enabled: next.enabled, endpoint: next.endpoint, region: next.region, bucket: next.bucket, prefix: next.prefix, accessKeyId: next.accessKeyId, secretAccessKey: '' };
  }

  async function load() {
    if (!authStore.selectedGuildId) return;
    try {
      const res = await dashboardFetch('/tickets/transcript-storage');
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || m.tks_err_load());
      fill(await res.json());
    } catch (err) {
      toast.error(errorMessage(err) || m.tks_err_load());
    }
  }

  async function save() {
    if (saving) return;
    saving = true;
    try {
      const res = await dashboardFetch('/tickets/transcript-storage', { method: 'PUT', payload: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || m.tks_err_save());
      fill(body);
      testResult = null;
      toast.success(m.tks_saved());
    } catch (err) {
      toast.error(errorMessage(err) || m.tks_err_save());
    } finally {
      saving = false;
    }
  }

  async function test() {
    if (testing) return;
    testing = true;
    testResult = null;
    try {
      const res = await dashboardFetch('/tickets/transcript-storage/test', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || m.tks_err_test());
      testResult = body;
      await load();
    } catch (err) {
      testResult = { ok: false, error: errorMessage(err) || m.tks_err_test() };
    } finally {
      testing = false;
    }
  }

  async function remove() {
    const confirmed = await confirmDialog.ask({
      title: m.tks_remove_title(), description: m.tks_remove_desc(), confirmLabel: m.common_delete(), variant: 'danger',
    });
    if (!confirmed) return;
    try {
      const res = await dashboardFetch('/tickets/transcript-storage', { method: 'DELETE' });
      if (!res.ok) throw new Error(m.tks_err_save());
      testResult = null;
      await load();
      toast.success(m.tks_removed());
    } catch (err) {
      toast.error(errorMessage(err) || m.tks_err_save());
    }
  }

  const stamp = (iso: string) => new Date(iso).toLocaleString(dateLocale());

  $effect(() => {
    void authStore.selectedGuildId;
    void load();
  });
</script>

{#if status && !status.planOk}
  <Callout variant="warning" title={m.tks_plan_title()}>{m.tks_plan_desc()}</Callout>
{/if}

<ListGroup title={m.tks_group_connection()} footer={m.tks_footer()}>
  <ListRow label={m.tks_enable()} description={m.tks_enable_desc()}>
    <ToggleSwitch checked={form.enabled} onToggle={(v) => (form.enabled = v)} ariaLabel={m.tks_enable()} />
  </ListRow>
  <ListRow stacked label={m.tks_endpoint()} description={m.tks_endpoint_desc()}>
    <FormInput type="text" ariaLabel={m.tks_endpoint()} bind:value={form.endpoint} placeholder="https://s3.eu-west-1.amazonaws.com" className="w-full" />
  </ListRow>
  <ListRow label={m.tks_region()} description={m.tks_region_desc()}>
    <FormInput type="text" ariaLabel={m.tks_region()} bind:value={form.region} placeholder="auto" className="w-48" />
  </ListRow>
  <ListRow label={m.tks_bucket()}>
    <FormInput type="text" ariaLabel={m.tks_bucket()} bind:value={form.bucket} placeholder="archives-tickets" className="w-64" />
  </ListRow>
  <ListRow label={m.tks_prefix()} description={m.tks_prefix_desc()}>
    <FormInput type="text" ariaLabel={m.tks_prefix()} bind:value={form.prefix} placeholder="support" className="w-64" />
  </ListRow>
</ListGroup>

<ListGroup title={m.tks_group_keys()}>
  <ListRow label={m.tks_access_key()}>
    <FormInput type="text" ariaLabel={m.tks_access_key()} bind:value={form.accessKeyId} autocomplete="off" className="w-64" />
  </ListRow>
  <ListRow label={m.tks_secret_key()} description={status?.hasSecret ? m.tks_secret_kept() : undefined}>
    <FormInput
      type="password"
      ariaLabel={m.tks_secret_key()}
      bind:value={form.secretAccessKey}
      autocomplete="new-password"
      placeholder={status?.hasSecret ? '••••••••••••' : ''}
      className="w-64"
    />
  </ListRow>
</ListGroup>

{#if status?.configured}
  <ListGroup title={m.tks_group_status()}>
    <ListRow label={m.tks_archived()}>
      <span class="text-body-sm tabular-nums text-on-surface">{status.archivedCount}</span>
    </ListRow>
    {#if status.lastOkAt}
      <ListRow label={m.tks_last_ok()}><span class="text-body-sm text-on-surface">{stamp(status.lastOkAt)}</span></ListRow>
    {/if}
    {#if status.lastError}
      <ListRow label={m.tks_last_error()} description={status.lastErrorAt ? stamp(status.lastErrorAt) : undefined}>
        <span class="text-body-sm text-error">{status.lastError}</span>
      </ListRow>
    {/if}
  </ListGroup>
{/if}

{#if testResult}
  <div role="status" aria-live="polite">
    <Callout variant={testResult.ok ? 'success' : 'danger'} title={testResult.ok ? m.tks_test_ok() : m.tks_test_fail()}>
      {testResult.ok ? m.tks_test_ok_desc() : testResult.error}
    </Callout>
  </div>
{/if}

<div class="flex flex-wrap items-center gap-2">
  <Button variant="primary" loading={saving} disabled={status ? !status.planOk : true} onclick={save}>{m.common_save()}</Button>
  <Button variant="secondary" icon="zap" loading={testing} disabled={!status?.configured} onclick={test}>{m.tks_test()}</Button>
  {#if status?.configured}
    <Button variant="ghost" icon="trash" class="ml-auto text-error" onclick={remove}>{m.tks_remove()}</Button>
  {/if}
</div>
