<script lang="ts">
  /** Connexion HelloAsso : clés de l'association, conditions et URL de notification. */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import { Button, Callout, Field, SectionCard, ToggleSwitch } from '../lib/components/ui';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import { deleteHelloAsso, fetchHelloAsso, saveHelloAsso, type HelloAssoState } from '../lib/api';

  let state = $state<HelloAssoState | null>(null);
  let loading = $state(true);
  let saving = $state(false);
  let form = $state({ organizationSlug: '', clientId: '', clientSecret: '', formSlug: '', minAmount: null as number | null, acceptMemberships: true });

  const connection = $derived(state?.connection ?? null);

  function apply(next: HelloAssoState | null) {
    state = next;
    const saved = next?.connection;
    form = {
      organizationSlug: saved?.organizationSlug ?? '',
      clientId: saved?.clientId ?? '',
      clientSecret: '',
      formSlug: saved?.formSlug ?? '',
      minAmount: saved?.minAmount ?? null,
      acceptMemberships: saved?.acceptMemberships ?? true,
    };
  }

  onMount(async () => {
    try {
      apply(await fetchHelloAsso());
    } catch {
      toast.error(m.ha_load_error());
    } finally {
      loading = false;
    }
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    saving = true;
    try {
      apply(await saveHelloAsso(form));
      toast.success(m.ha_saved());
    } catch (err) {
      const code = (err as { code?: string }).code;
      toast.error(code === 'bad-keys' ? m.ha_bad_keys() : code === 'bad-fields' ? m.ha_bad_fields() : m.ha_save_error());
    } finally {
      saving = false;
    }
  }

  async function disconnect() {
    if (!(await confirmDialog.danger(m.ha_disconnect(), m.ha_disconnect_confirm()))) return;
    try {
      apply(await deleteHelloAsso());
      toast.success(m.ha_disconnected());
    } catch {
      toast.error(m.ha_save_error());
    }
  }

  async function copyUrl(url: string) {
    await navigator.clipboard.writeText(url);
    toast.success(m.ha_copied());
  }
</script>

<ModulePage title={m.ha_title()} description={m.ha_subtitle()} icon="coins" featureKey="helloasso">
  {#if loading}
    <Skeleton height="h-64" />
  {:else if state}
    <div class="space-y-4">
      {#if connection && !state.workflowReady}
        <Callout variant="warning" title={m.ha_workflow_missing()}>
          {#snippet actions()}
            <Button size="sm" onclick={() => router.goto('/workflows')}>{m.ha_workflow_open()}</Button>
          {/snippet}
        </Callout>
      {/if}

      <SectionCard title={m.ha_keys_title()} description={m.ha_keys_help()} icon="key">
        {#snippet actions()}
          <Button size="sm" variant="ghost" iconRight="external-link" href={m.ha_keys_doc_url()} target="_blank">{m.ha_keys_doc()}</Button>
        {/snippet}
        <form class="px-5 pb-5 pt-3 grid gap-3 md:grid-cols-2" onsubmit={save}>
          <Field label={m.ha_slug()} required>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input w-full" maxlength="100" required bind:value={form.organizationSlug} />
            {/snippet}
          </Field>
          <Field label={m.ha_client_id()} required>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input w-full font-mono" maxlength="200" required autocomplete="off" bind:value={form.clientId} />
            {/snippet}
          </Field>
          <Field label={m.ha_client_secret()} hint={connection ? m.ha_secret_kept() : ''} required={!connection}>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input w-full font-mono" type="password" maxlength="200" required={!connection} autocomplete="new-password" bind:value={form.clientSecret} />
            {/snippet}
          </Field>
          <Field label={m.ha_min_amount()} hint={m.ha_min_amount_hint()}>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input w-full" type="number" min="0" max="100000" step="0.01" bind:value={form.minAmount} />
            {/snippet}
          </Field>
          <Field label={m.ha_form_slug()}>
            {#snippet children(id, describedBy)}
              <input {id} aria-describedby={describedBy} class="input w-full" maxlength="100" bind:value={form.formSlug} />
            {/snippet}
          </Field>
          <label class="flex items-center gap-2 text-body-sm text-on-surface md:col-span-2">
            <ToggleSwitch size="sm" checked={form.acceptMemberships} ariaLabel={m.ha_memberships()} onToggle={(value) => (form.acceptMemberships = value)} />
            {m.ha_memberships()}
          </label>
          <div class="flex flex-wrap items-end gap-2 md:col-span-2">
            <Button type="submit" variant="primary" loading={saving}>{m.ha_save()}</Button>
            {#if connection}
              <Button variant="danger" onclick={disconnect}>{m.ha_disconnect()}</Button>
            {/if}
          </div>
        </form>
      </SectionCard>

      {#if connection}
        <SectionCard title={m.ha_url_title()} description={m.ha_url_help()} icon="arrow-up-right">
          <div class="px-5 pb-5 pt-3 space-y-2">
            <p class="font-mono text-body-sm text-on-surface break-all">{connection.webhookUrl}</p>
            <Button size="sm" onclick={() => copyUrl(connection.webhookUrl)}>{m.ha_copy()}</Button>
            <p class="text-2xs text-on-surface-variant">
              {connection.lastNotificationAt
                ? m.ha_last_notification({ date: new Date(connection.lastNotificationAt).toLocaleString(dateLocale()) })
                : m.ha_no_notification()}
            </p>
          </div>
        </SectionCard>

        <SectionCard title={m.ha_member_title()} icon="users">
          <p class="px-5 pb-5 pt-3 text-body-sm text-on-surface-variant">{m.ha_member_help()}</p>
        </SectionCard>
      {/if}
    </div>
  {/if}
</ModulePage>
