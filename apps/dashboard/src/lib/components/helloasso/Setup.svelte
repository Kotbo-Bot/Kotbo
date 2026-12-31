<script lang="ts">
  /**
   * La connexion en étapes numérotées : assistant à la première installation,
   * puis, une fois finie, les deux étapes cochées de l'onglet Connexion.
   */
  import Papicon from '../Papicon.svelte';
  import { Button, Field, ToggleSwitch } from '../ui';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { m, dateLocale } from '../../i18n';
  import { deleteHelloAsso, saveHelloAsso, saveHelloAssoFeatures, type HelloAssoFeatures, type HelloAssoState } from '../../api';

  const {
    view,
    wizard,
    onsaved,
    onfinish,
    ondisconnected,
  }: {
    view: HelloAssoState;
    wizard: boolean;
    onsaved: (next: HelloAssoState | null, first: boolean) => void;
    onfinish: (picked: Array<keyof HelloAssoFeatures>) => void;
    ondisconnected: (next: HelloAssoState | null) => void;
  } = $props();

  const connection = $derived(view.connection);
  // svelte-ignore state_referenced_locally
  let open = $state(wizard ? (view.connection ? 2 : 1) : 0);
  let saving = $state(false);
  // svelte-ignore state_referenced_locally
  const saved = view.connection;
  let form = $state({
    organizationSlug: saved?.organizationSlug ?? '',
    clientId: saved?.clientId ?? '',
    clientSecret: '',
    formSlug: saved?.formSlug ?? '',
    minAmount: saved?.minAmount ?? null,
    acceptMemberships: saved?.acceptMemberships ?? true,
  });
  let picked = $state<Partial<Record<keyof HelloAssoFeatures, boolean>>>({});

  /** Le lien de la page suffit : on en garde le dernier segment. */
  const slugOf = (value: string) => value.trim().replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? '';

  const steps = $derived(
    [
      { n: 1, title: m.ha_step_keys(), summary: connection ? m.ha_step_keys_done({ slug: connection.organizationSlug }) : m.ha_step_keys_todo() },
      {
        n: 2,
        title: m.ha_step_url(),
        summary: !connection
          ? m.ha_url_title()
          : connection.lastNotificationAt
            ? m.ha_last_notification({ date: new Date(connection.lastNotificationAt).toLocaleString(dateLocale()) })
            : m.ha_no_notification(),
      },
      { n: 3, title: m.ha_step_features(), summary: m.ha_step_features_todo() },
    ].slice(0, wizard ? 3 : 2),
  );
  const done = (n: number) => !wizard || n < open;

  const CHOICES: Array<{ key: keyof HelloAssoFeatures; title: () => string; desc: () => string }> = [
    { key: 'member', title: () => m.ha_member_role(), desc: () => m.ha_member_desc() },
    { key: 'donor', title: () => m.ha_tiers(), desc: () => m.ha_tiers_desc() },
    { key: 'announce', title: () => m.ha_announce(), desc: () => m.ha_announce_desc() },
    { key: 'goals', title: () => m.ha_goals(), desc: () => m.ha_goals_desc() },
    { key: 'tickets', title: () => m.ha_tickets(), desc: () => m.ha_tickets_desc() },
    { key: 'reminders', title: () => m.ha_reminders(), desc: () => m.ha_reminders_desc() },
  ];

  async function save(event: SubmitEvent) {
    event.preventDefault();
    saving = true;
    try {
      const first = !connection;
      const next = await saveHelloAsso({ ...form, organizationSlug: slugOf(form.organizationSlug) });
      onsaved(next ?? null, first);
      form.clientSecret = '';
      open = first ? 2 : 0;
      toast.success(m.ha_saved());
    } catch (err) {
      const code = (err as { code?: string }).code;
      toast.error(code === 'bad-keys' ? m.ha_bad_keys() : code === 'bad-fields' ? m.ha_bad_fields() : m.ha_save_error());
    } finally {
      saving = false;
    }
  }

  async function finish() {
    const keys = CHOICES.map((choice) => choice.key).filter((key) => picked[key]);
    if (keys.length && connection) {
      saving = true;
      try {
        const features = { ...connection.features };
        for (const key of keys) features[key] = { ...features[key], on: true } as never;
        const next = await saveHelloAssoFeatures(features);
        if (next) onsaved(next, false);
      } catch {
        toast.error(m.ha_save_error());
        return;
      } finally {
        saving = false;
      }
    }
    onfinish(keys);
  }

  async function disconnect() {
    if (!(await confirmDialog.danger(m.ha_disconnect(), m.ha_disconnect_confirm()))) return;
    try {
      ondisconnected((await deleteHelloAsso()) ?? null);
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

<div class="space-y-5">
  <ol class="section-card-flush divide-y divide-outline-variant">
    {#each steps as step (step.n)}
      {@const current = open === step.n}
      <li class={current || done(step.n) ? '' : 'opacity-55'}>
        <button
          type="button"
          class="flex w-full items-center gap-3.5 px-4 py-3 text-left"
          aria-expanded={current}
          disabled={!current && !done(step.n)}
          onclick={() => (open = current && !wizard ? 0 : step.n)}
        >
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm font-bold {current || done(step.n) ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface-variant'}">
            {#if done(step.n) && !current}<Papicon icon="check" size={16} />{:else}{step.n}{/if}
          </span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-medium text-on-surface">{step.title}</span>
            <span class="block truncate text-2xs text-on-surface-variant">{step.summary}</span>
          </span>
          {#if !current && done(step.n)}
            <span class="text-body-sm font-semibold text-primary">{m.ha_edit()}</span>
          {/if}
        </button>

        {#if current && step.n === 1}
          <form class="space-y-3.5 pb-5 pl-4 pr-4 sm:pl-[3.875rem]" onsubmit={save}>
            <Field label={m.ha_slug()} hint={m.ha_slug_hint()} required>
              {#snippet children(id, describedBy)}
                <input {id} aria-describedby={describedBy} class="input w-full" maxlength="300" required placeholder="helloasso.com/associations/mon-association" bind:value={form.organizationSlug} />
              {/snippet}
            </Field>
            <div class="grid gap-3.5 md:grid-cols-2">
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
            </div>
            <a class="inline-block text-body-sm font-semibold text-primary" href={m.ha_keys_doc_url()} target="_blank" rel="noopener">{m.ha_keys_doc()} ↗</a>
            {#if !wizard}
              <details class="space-y-3">
                <summary class="cursor-pointer text-body-sm text-on-surface-variant">{m.ha_filter_title()}</summary>
                <div class="grid gap-3.5 pt-3 md:grid-cols-2">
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
                </div>
                <label class="flex items-center gap-2 text-body-sm text-on-surface">
                  <ToggleSwitch size="sm" checked={form.acceptMemberships} ariaLabel={m.ha_memberships()} onToggle={(value) => (form.acceptMemberships = value)} />
                  {m.ha_memberships()}
                </label>
              </details>
            {/if}
            <div><Button type="submit" variant="primary" loading={saving}>{wizard ? m.ha_verify() : m.ha_save()}</Button></div>
          </form>
        {:else if current && step.n === 2 && connection}
          <div class="space-y-3.5 pb-5 pl-4 pr-4 sm:pl-[3.875rem]">
            <div class="flex flex-wrap gap-2">
              <code class="min-w-0 flex-1 truncate rounded-lg bg-surface-container px-3 py-2 text-xs text-on-surface">{connection.webhookUrl}</code>
              <Button icon="copy" onclick={() => copyUrl(connection.webhookUrl)}>{m.ha_copy()}</Button>
            </div>
            <p class="rounded-xl bg-surface-container-low px-3.5 py-2.5 text-body-sm text-on-surface-variant">{m.ha_url_help()} {m.ha_member_help()}</p>
            {#if wizard}
              <div><Button variant="primary" onclick={() => (open = 3)}>{connection.lastNotificationAt ? m.ha_continue() : m.ha_continue_anyway()}</Button></div>
            {/if}
          </div>
        {:else if current && step.n === 3}
          <div class="space-y-3.5 pb-5 pl-4 pr-4 sm:pl-[3.875rem]">
            <div class="grid gap-2.5 sm:grid-cols-2">
              {#each CHOICES as choice (choice.key)}
                <label class="flex cursor-pointer gap-2.5 rounded-xl border px-3.5 py-3 {picked[choice.key] ? 'border-primary bg-surface-selection' : 'border-outline-variant'}">
                  <input type="checkbox" class="mt-1 accent-primary" bind:checked={picked[choice.key]} />
                  <span>
                    <span class="block text-sm font-medium text-on-surface">{choice.title()}</span>
                    <span class="block text-2xs text-on-surface-variant">{choice.desc()}</span>
                  </span>
                </label>
              {/each}
            </div>
            <div><Button variant="primary" loading={saving} onclick={finish}>{m.ha_finish()}</Button></div>
          </div>
        {/if}
      </li>
    {/each}
  </ol>

  {#if connection && !wizard}
    <div class="section-card-flush">
      <button type="button" class="w-full px-4 py-3 text-left hover:bg-surface-container" onclick={disconnect}>
        <span class="block text-sm font-medium text-error">{m.ha_uninstall()}</span>
        <span class="block text-2xs text-on-surface-variant">{m.ha_uninstall_desc()}</span>
      </button>
    </div>
  {/if}
</div>
