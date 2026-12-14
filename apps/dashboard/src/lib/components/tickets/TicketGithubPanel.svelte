<!--
  Intégration GitHub : dépôt où le staff crée une issue depuis un ticket
  (/ticket issue). Enregistre à part de la configuration des tickets ; le jeton ne
  revient jamais du serveur, on n'affiche que le fait qu'il existe.
-->
<script lang="ts">
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { dashboardFetch } from '../../api';
  import { errorMessage } from '@kotbo/shared';
  import { m, dateLocale } from '../../i18n';
  import FormInput from '../FormInput.svelte';
  import { Button, Callout, ListGroup, ListRow } from '../ui';

  type Status = {
    planOk: boolean; configured: boolean; repo: string; labels: string[]; hasToken: boolean; issuesCreated: number;
    lastOkAt: string | null; lastError: string | null; lastErrorAt: string | null;
  };
  type TestResult = { ok: true; isPrivate: boolean; issuesEnabled: boolean } | { ok: false; error: string };

  let status = $state<Status | null>(null);
  let form = $state({ repo: '', labels: '', token: '' });
  let saving = $state(false);
  let testing = $state(false);
  let testResult = $state<TestResult | null>(null);

  function fill(next: Status) {
    status = next;
    form = { repo: next.repo, labels: next.labels.join(', '), token: '' };
  }

  async function load() {
    if (!authStore.selectedGuildId) return;
    const res = await dashboardFetch('/tickets/github').catch(() => null);
    if (res?.ok) fill(await res.json());
  }

  async function save() {
    if (saving) return;
    saving = true;
    try {
      const res = await dashboardFetch('/tickets/github', {
        method: 'PUT',
        payload: { repo: form.repo, token: form.token, labels: form.labels.split(',').map((l) => l.trim()).filter(Boolean) },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || m.tkgh_err_save());
      fill(body);
      testResult = null;
      toast.success(m.tkgh_saved());
    } catch (err) {
      toast.error(errorMessage(err) || m.tkgh_err_save());
    } finally {
      saving = false;
    }
  }

  async function test() {
    if (testing) return;
    testing = true;
    testResult = null;
    try {
      const res = await dashboardFetch('/tickets/github/test', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || m.tkgh_err_test());
      testResult = body;
      await load();
    } catch (err) {
      testResult = { ok: false, error: errorMessage(err) || m.tkgh_err_test() };
    } finally {
      testing = false;
    }
  }

  async function remove() {
    const confirmed = await confirmDialog.ask({ title: m.tkgh_remove_title(), description: m.tkgh_remove_desc(), confirmLabel: m.common_delete(), variant: 'danger' });
    if (!confirmed) return;
    const res = await dashboardFetch('/tickets/github', { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) {
      toast.error(m.tkgh_err_save());
      return;
    }
    testResult = null;
    await load();
    toast.success(m.tkgh_removed());
  }

  /** Lu dans le script : le typage ne suit pas le rétrécissement dans le contenu d'un composant. */
  const testError = $derived(testResult && 'error' in testResult ? testResult.error : '');

  const stamp = (iso: string) => new Date(iso).toLocaleString(dateLocale());

  $effect(() => {
    void authStore.selectedGuildId;
    void load();
  });
</script>

{#if status && !status.planOk}
  <Callout variant="warning" title={m.tkgh_plan_title()}>{m.tkgh_plan_desc()}</Callout>
{/if}

<ListGroup title={m.tkgh_group()} footer={m.tkgh_footer()}>
  <ListRow stacked label={m.tkgh_repo()} description={m.tkgh_repo_desc()}>
    <FormInput type="text" ariaLabel={m.tkgh_repo()} bind:value={form.repo} placeholder="Kotbo-Bot/Kotbo" className="w-full" />
  </ListRow>
  <ListRow label={m.tkgh_token()} description={status?.hasToken ? m.tkgh_token_kept() : m.tkgh_token_desc()}>
    <FormInput type="password" ariaLabel={m.tkgh_token()} bind:value={form.token} autocomplete="new-password" placeholder={status?.hasToken ? '••••••••••••' : 'github_pat_…'} className="w-64" />
  </ListRow>
  <ListRow label={m.tkgh_labels()} description={m.tkgh_labels_desc()}>
    <FormInput type="text" ariaLabel={m.tkgh_labels()} bind:value={form.labels} placeholder="support" className="w-64" />
  </ListRow>
</ListGroup>

{#if status?.configured}
  <ListGroup title={m.tkgh_status()}>
    <ListRow label={m.tkgh_created()}><span class="text-body-sm tabular-nums text-on-surface">{status.issuesCreated}</span></ListRow>
    {#if status.lastOkAt}
      <ListRow label={m.tkgh_last_ok()}><span class="text-body-sm text-on-surface">{stamp(status.lastOkAt)}</span></ListRow>
    {/if}
    {#if status.lastError}
      <ListRow label={m.tkgh_last_error()} description={status.lastErrorAt ? stamp(status.lastErrorAt) : undefined}>
        <span class="text-body-sm text-error">{status.lastError}</span>
      </ListRow>
    {/if}
  </ListGroup>
{/if}

{#if testResult}
  {@const result = testResult}
  <div role="status" aria-live="polite" class="space-y-3">
    {#if result.ok}
      <Callout variant="success" title={m.tkgh_test_ok()}>{result.isPrivate ? m.tkgh_test_private() : m.tkgh_test_public_desc()}</Callout>
      {#if !result.isPrivate}
        <Callout variant="warning" title={m.tkgh_public_title()}>{m.tkgh_public_desc()}</Callout>
      {/if}
      {#if !result.issuesEnabled}
        <Callout variant="danger" title={m.tkgh_issues_off()}>{m.tkgh_issues_off_desc()}</Callout>
      {/if}
    {:else}
      <Callout variant="danger" title={m.tkgh_test_fail()}>{testError}</Callout>
    {/if}
  </div>
{/if}

<div class="flex flex-wrap items-center gap-2">
  <Button variant="primary" loading={saving} disabled={status ? !status.planOk : true} onclick={save}>{m.common_save()}</Button>
  <Button variant="secondary" icon="zap" loading={testing} disabled={!status?.configured} onclick={test}>{m.tkgh_test()}</Button>
  {#if status?.configured}
    <Button variant="ghost" icon="trash" class="ml-auto text-error" onclick={remove}>{m.tkgh_remove()}</Button>
  {/if}
</div>
