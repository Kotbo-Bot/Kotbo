<!--
  Fonctionnalités IA du serveur : ses clés API, leurs plafonds, et la clé que
  chaque module utilise. Une clé ne revient jamais du serveur.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { authStore } from '../lib/stores/auth.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { m } from '../lib/i18n';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import FormInput from '../lib/components/FormInput.svelte';
  import FormSelect from '../lib/components/FormSelect.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import { Button, Callout, ListGroup, ListRow } from '../lib/components/ui';
  import { addAiKey, fetchAiModels, fetchAiSettings, removeAiKey, saveAiKeyModel, saveAiKeyLimits, saveAiModule, type AiKey, type AiModule, type AiSettings } from '../lib/api/ai';

  const PROVIDER_NAMES: Record<string, string> = { anthropic: 'Anthropic', openai: 'OpenAI', mistral: 'Mistral', gemini: 'Google Gemini', groq: 'Groq', openrouter: 'OpenRouter' };
  const MODULES: Array<{ id: AiModule; label: () => string; desc: () => string }> = [
    { id: 'tickets', label: m.aif_mod_tickets, desc: m.aif_mod_tickets_desc },
    { id: 'analytics', label: m.aif_mod_analytics, desc: m.aif_mod_analytics_desc },
    { id: 'level_import', label: m.aif_mod_level_import, desc: m.aif_mod_level_import_desc },
    { id: 'moderation', label: m.aif_mod_moderation, desc: m.aif_mod_moderation_desc },
    { id: 'management', label: m.aif_mod_management, desc: m.aif_mod_management_desc },
    { id: 'writing', label: m.aif_mod_writing, desc: m.aif_mod_writing_desc },
  ];

  let data = $state<AiSettings | null>(null);
  let error = $state('');
  let busy = $state(false);
  let label = $state('');
  let provider = $state('anthropic');
  let apiKey = $state('');

  const providerName = (id: string) => PROVIDER_NAMES[id] ?? id;
  const needsModel = (key: AiKey) => key.provider !== 'anthropic' && !key.model;

  /** Modèles ouverts par chaque clé hors Anthropic, demandés une fois au fournisseur. */
  let models = $state<Record<string, string[]>>({});
  $effect(() => {
    for (const key of data?.keys ?? []) {
      if (key.provider === 'anthropic' || untrack(() => models[key.id])) continue;
      untrack(() => (models[key.id] = []));
      fetchAiModels(key.id)
        .then((res) => (models[key.id] = res.models))
        .catch((err) => toast.error(errorMessage(err) || m.common_error()));
    }
  });

  /** Chaque écriture rend la page entière à jour : un seul chemin pour l'état. */
  async function run(action: () => Promise<AiSettings>, done?: string): Promise<boolean> {
    if (busy) return false;
    busy = true;
    try {
      data = await action();
      if (done) toast.success(done);
      return true;
    } catch (err) {
      toast.error(errorMessage(err) || m.common_error());
      return false;
    } finally {
      busy = false;
    }
  }

  async function add() {
    if (await run(() => addAiKey({ label, provider, apiKey }), m.aif_key_saved())) {
      label = '';
      apiKey = '';
    }
  }

  async function remove(key: AiKey) {
    const confirmed = await confirmDialog.ask({ title: m.aif_remove_title({ name: key.label }), description: m.aif_remove_desc(), confirmLabel: m.common_delete(), variant: 'danger' });
    if (confirmed) await run(() => removeAiKey(key.id), m.aif_key_removed());
  }

  function setLimit(key: AiKey, field: 'hourlyLimit' | 'monthlyLimit', raw: string) {
    const value = Number.parseInt(raw, 10);
    if (!Number.isFinite(value) || value === key[field]) return;
    const next = { ...key, [field]: value };
    void run(() => saveAiKeyLimits(key.id, next.hourlyLimit, next.monthlyLimit), m.aif_saved());
  }

  $effect(() => {
    const guildId = authStore.selectedGuildId;
    untrack(() => {
      data = null;
      error = '';
      if (!guildId) return;
      fetchAiSettings()
        .then((res) => (data = res))
        .catch((err) => (error = errorMessage(err) || m.common_error()));
    });
  });
</script>

<ModulePage title={m.aif_title()} description={m.aif_desc()} icon="sparkles" featureKey="settings">
  {#if error}
    <Callout variant="danger" title={m.common_error()}>{error}</Callout>
  {:else if !data}
    <Skeleton height="320px" radius="1rem" />
  {:else}
    <div class="flex flex-col gap-6">
      {#if !data.planOk}
        <Callout variant="info" title={m.aif_plan_title()}>{m.aif_plan_desc()}</Callout>
      {/if}

      <ListGroup title={m.aif_modules()} footer={m.aif_modules_footer()}>
        {#each MODULES as module (module.id)}
          <ListRow label={module.label()} description={module.desc()}>
            <FormSelect
              id={`ai-${module.id}`}
              ariaLabel={module.label()}
              value={data.modules[module.id]}
              disabled={!data.planOk || busy}
              onchange={(e: Event) => void run(() => saveAiModule(module.id, (e.currentTarget as HTMLSelectElement).value), m.aif_saved())}
              className="w-64"
            >
              <option value="off">{m.aif_choice_off()}</option>
              {#if data.kotboAvailable || data.modules[module.id] === 'kotbo'}
                <option value="kotbo">{m.aif_choice_kotbo({ max: data.kotboHourlyLimits[module.id] })}</option>
              {/if}
              {#each data.keys as key (key.id)}
                <option value={key.id} disabled={needsModel(key)}>{key.label} ({providerName(key.provider)}){needsModel(key) ? ` · ${m.aif_model_needed()}` : ''}</option>
              {/each}
            </FormSelect>
          </ListRow>
        {/each}
        <ListRow label="AegisAI" description={m.aif_aegis_desc()}>
          <a class="btn btn-tonal" href="/security/aegis">{m.aif_open()}</a>
        </ListRow>
      </ListGroup>

      {#if data.keys.length}
        <ListGroup title={m.aif_keys()} footer={m.aif_limits_footer()}>
          {#each data.keys as key (key.id)}
            <ListRow label={key.label} description={m.aif_key_usage({ provider: providerName(key.provider), count: key.usedThisMonth })}>
              <div class="flex flex-wrap items-end gap-2">
                {#if key.provider !== 'anthropic'}
                  <FormSelect
                    id={`ai-model-${key.id}`}
                    ariaLabel={m.aif_model()}
                    value={key.model ?? ''}
                    disabled={busy}
                    onchange={(e: Event) => void run(() => saveAiKeyModel(key.id, (e.currentTarget as HTMLSelectElement).value), m.aif_saved())}
                    className="w-56"
                  >
                    <option value="" disabled>{m.aif_model_pick()}</option>
                    {#if key.model && !models[key.id]?.includes(key.model)}<option value={key.model}>{key.model}</option>{/if}
                    {#each models[key.id] ?? [] as model (model)}<option value={model}>{model}</option>{/each}
                  </FormSelect>
                {/if}
                <label class="block text-xs text-on-surface-variant">
                  {m.aif_hourly()}
                  <FormInput type="number" value={key.hourlyLimit} onchange={(e: Event) => setLimit(key, 'hourlyLimit', (e.currentTarget as HTMLInputElement).value)} className="w-24" />
                </label>
                <label class="block text-xs text-on-surface-variant">
                  {m.aif_monthly()}
                  <FormInput type="number" value={key.monthlyLimit} onchange={(e: Event) => setLimit(key, 'monthlyLimit', (e.currentTarget as HTMLInputElement).value)} className="w-28" />
                </label>
                <Button variant="ghost" icon="trash" class="text-error" disabled={busy} onclick={() => remove(key)}>{m.common_delete()}</Button>
              </div>
            </ListRow>
          {/each}
        </ListGroup>
      {/if}

      <ListGroup title={m.aif_add()} footer={m.aif_add_footer()}>
        <ListRow label={m.aif_name()}>
          <FormInput type="text" ariaLabel={m.aif_name()} bind:value={label} placeholder={m.aif_name_ph()} className="w-64" />
        </ListRow>
        <ListRow label={m.aif_provider()}>
          <FormSelect id="ai-provider" ariaLabel={m.aif_provider()} bind:value={provider} className="w-64">
            {#each data.providers as id (id)}<option value={id}>{providerName(id)}</option>{/each}
          </FormSelect>
        </ListRow>
        <ListRow label={m.aif_key()}>
          <div class="flex flex-wrap items-center gap-2">
            <FormInput type="password" ariaLabel={m.aif_key()} bind:value={apiKey} autocomplete="new-password" className="w-64" />
            <Button variant="primary" loading={busy} disabled={!data.planOk || !label.trim() || !apiKey.trim()} onclick={add}>{m.common_save()}</Button>
          </div>
        </ListRow>
      </ListGroup>
    </div>
  {/if}
</ModulePage>
