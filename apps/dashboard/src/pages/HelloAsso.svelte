<script lang="ts">
  /** Extension HelloAsso : aperçu, paiements, fonctionnalités, déclencheurs et connexion. */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import { Button, Callout, Field, SectionCard, Tabs, ToggleSwitch } from '../lib/components/ui';
  import Overview from '../lib/components/helloasso/Overview.svelte';
  import Journal from '../lib/components/helloasso/Journal.svelte';
  import PaymentDrawer from '../lib/components/helloasso/PaymentDrawer.svelte';
  import Features from '../lib/components/helloasso/Features.svelte';
  import Triggers from '../lib/components/helloasso/Triggers.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import { deleteHelloAsso, fetchHelloAsso, fetchHelloAssoPayments, saveHelloAsso, type HelloAssoPayment, type HelloAssoState } from '../lib/api';

  let state = $state<HelloAssoState | null>(null);
  let loading = $state(true);
  let saving = $state(false);
  let form = $state({ organizationSlug: '', clientId: '', clientSecret: '', formSlug: '', minAmount: null as number | null, acceptMemberships: true });

  const connection = $derived(state?.connection ?? null);

  let tab = $state('overview');
  let payments = $state<HelloAssoPayment[]>([]);
  let selectedId = $state<string | null>(null);
  let shownIds: string[] = [];
  const selected = $derived(payments.find((p) => p.id === selectedId) ?? null);
  const activeTab = $derived(connection ? tab : 'settings');
  /** Assistant de première connexion : clés, URL à coller, puis choix des fonctionnalités. */
  let setup = $state(0);
  const steps = $derived([m.ha_step_keys(), m.ha_step_url(), m.ha_step_features()]);
  const currentStep = $derived(connection ? setup : 1);
  const anyFeature = $derived(Object.values(connection?.features ?? {}).some((feature) => feature.on));
  const roleName = (roleId: string) =>
    `@${((dashboardStore.state.discordRoles || []) as { id: string; name: string }[]).find((role) => role.id === roleId)?.name ?? roleId}`;

  async function loadPayments() {
    try {
      payments = (await fetchHelloAssoPayments())?.payments ?? [];
    } catch {
      toast.error(m.ha_load_error());
    }
  }

  function openPayment(id: string) {
    tab = 'payments';
    selectedId = id;
  }

  function step(by: number) {
    const at = shownIds.indexOf(selectedId ?? '');
    selectedId = shownIds[Math.max(0, Math.min(shownIds.length - 1, at + by))] ?? selectedId;
  }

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
      if (state?.connection) await loadPayments();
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
      const first = !connection;
      apply(await saveHelloAsso(form));
      if (first) setup = 2;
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
      setup = 0;
      tab = 'overview';
      payments = [];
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

{#snippet webhook(current: NonNullable<HelloAssoState['connection']>)}
  <SectionCard title={m.ha_url_title()} description={m.ha_url_help()} icon="arrow-up-right">
    <div class="px-5 pb-5 pt-3 space-y-2">
      <p class="font-mono text-body-sm text-on-surface break-all">{current.webhookUrl}</p>
      <Button size="sm" onclick={() => copyUrl(current.webhookUrl)}>{m.ha_copy()}</Button>
      <p class="text-2xs text-on-surface-variant">
        {current.lastNotificationAt
          ? m.ha_last_notification({ date: new Date(current.lastNotificationAt).toLocaleString(dateLocale()) })
          : m.ha_no_notification()}
      </p>
    </div>
  </SectionCard>
{/snippet}

<ModulePage title={m.ha_title()} description={m.ha_subtitle()} icon="coins" featureKey="helloasso">
  {#if loading}
    <Skeleton height="h-64" />
  {:else if state}
    <div class="space-y-4">
      {#if currentStep}
        <ol class="flex flex-wrap gap-4 text-body-sm">
          {#each steps as label, i (label)}
            <li class={i + 1 === currentStep ? 'font-semibold text-on-surface' : 'text-on-surface-variant'} aria-current={i + 1 === currentStep ? 'step' : undefined}>{i + 1}. {label}</li>
          {/each}
        </ol>
      {:else if connection}
        <Tabs
          label={m.ha_title()}
          tabs={[
            { id: 'overview', label: m.ha_tab_overview() },
            { id: 'payments', label: m.ha_tab_payments() },
            { id: 'features', label: m.ha_tab_features() },
            { id: 'triggers', label: m.ha_tab_triggers() },
            { id: 'settings', label: m.ha_tab_connection() },
          ]}
          active={activeTab}
          onchange={(id) => {
            tab = id;
            selectedId = null;
          }}
        />
      {/if}

      {#if connection && setup === 2}
        {@render webhook(connection)}
        <Button variant="primary" onclick={() => { setup = 0; tab = 'features'; }}>{m.ha_step_next()}</Button>
      {:else if activeTab === 'overview'}
        <Overview {payments} onopen={openPayment} />
      {:else if activeTab === 'payments'}
        <Journal {payments} selected={selectedId} onopen={openPayment} onshown={(ids) => (shownIds = ids)} />
        {#if selected}
          <PaymentDrawer payment={selected} {roleName} onclose={() => (selectedId = null)} onstep={step} onchanged={loadPayments} />
        {/if}
      {:else if activeTab === 'features' && connection}
        <Features features={connection.features} {payments} onsaved={apply} />
      {:else if activeTab === 'triggers'}
        <Triggers />
      {:else}
      {#if connection && !state.workflowReady && !anyFeature}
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
        {@render webhook(connection)}

        <SectionCard title={m.ha_member_title()} icon="users">
          <p class="px-5 pb-5 pt-3 text-body-sm text-on-surface-variant">{m.ha_member_help()}</p>
        </SectionCard>
      {/if}
      {/if}
    </div>
  {/if}
</ModulePage>
