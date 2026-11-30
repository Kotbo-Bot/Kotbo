<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { BIRTHDAY_MESSAGE_MAX, BIRTHDAY_UPCOMING_DAYS, type BirthdaySettings } from '@kotbo/shared';
  import { createBirthdayRole, fetchBirthdaysData, fetchDiscordChannels, updateBirthdayConfig, type BirthdaysData } from '../lib/api';
  import { toast } from '../lib/stores/toast.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import UserDisplay from '../lib/components/UserDisplay.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import SearchableSelect from '../lib/components/SearchableSelect.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import Field from '../lib/components/ui/Field.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import { insertTokenInField, type MacroOption } from '../lib/macros';

  const EMPTY_CONFIG: BirthdaySettings = { channelId: null, roleId: null, message: null };

  let loading = $state(true);
  let data = $state<BirthdaysData | null>(null);
  let savedConfig = $state<BirthdaySettings>({ ...EMPTY_CONFIG });
  let config = $state<BirthdaySettings>({ ...EMPTY_CONFIG });
  let textChannels = $state<Array<{ id: string; name: string }>>([]);
  let messageField = $state<HTMLTextAreaElement | null>(null);
  let creatingRole = $state(false);

  const messageMacros: MacroOption[] = [
    { token: '{user}', get label() { return m.bdy_var_user(); } },
    { token: '{nom}', get label() { return m.bdy_var_name(); } },
    { token: '{serveur}', get label() { return m.bdy_var_server(); } },
  ];

  function insertMacro(token: string) {
    config.message = insertTokenInField(messageField, config.message ?? '', token);
  }

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.birthdays?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  /** Forme comparable : « aucun » s'écrit `''` dans les sélecteurs et `null` en base. */
  function comparable(source: BirthdaySettings): string {
    return JSON.stringify({
      channelId: source.channelId || null,
      roleId: source.roleId || null,
      message: source.message?.trim() || null,
    });
  }

  const configDirty = $derived(comparable(config) !== comparable(savedConfig));
  const messageLength = $derived((config.message ?? '').trim().length);
  const messageValid = $derived(messageLength <= BIRTHDAY_MESSAGE_MAX);

  /** @everyone porte l'id du serveur : il n'a rien à faire comme rôle d'anniversaire. */
  const assignableRoles = $derived(
    (dashboardStore.state.discordRoles || []).filter((role: { id: string }) => role.id !== authStore.selectedGuildId)
  );

  function formatDate(day: number, month: number): string {
    return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2000, month - 1, day)));
  }

  function whenLabel(inDays: number): string {
    return inDays === 0 ? m.bdy_today() : m.bdy_in_days({ days: inDays });
  }

  function applyConfig(next: BirthdaySettings) {
    savedConfig = { ...next };
    config = { ...next };
  }

  async function load() {
    const result = await fetchBirthdaysData();
    if (result) {
      data = result;
      applyConfig(result.config);
    } else {
      toast.error(m.bdy_load_error());
    }
    loading = false;
  }

  /**
   * Crée un rôle que le bot peut donner et l'enregistre aussitôt côté serveur.
   * Seul le rôle est repris : le salon ou le message en cours de saisie, pas
   * encore enregistrés, ne doivent pas disparaître sous le clic.
   */
  async function createRole() {
    creatingRole = true;
    try {
      const result = await createBirthdayRole();
      if (!result) return;
      // La liste des rôles d'abord : le sélecteur pointerait sinon sur un rôle
      // qu'il ne connaît pas encore et afficherait son identifiant brut.
      await dashboardStore.refresh();
      savedConfig.roleId = result.config.roleId;
      config.roleId = result.config.roleId;
      if (data) data = { ...data, roleManageable: result.roleManageable };
    } finally {
      creatingRole = false;
    }
  }

  /** Appelé par la barre « Modifications non enregistrées » du layout. */
  async function saveConfig(): Promise<boolean> {
    if (!messageValid) {
      toast.error(m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX }));
      return false;
    }
    const result = await updateBirthdayConfig({
      channelId: config.channelId || null,
      roleId: config.roleId || null,
      message: config.message?.trim() || null,
    });
    if (!result) return false;
    applyConfig(result.config);
    if (data) data = { ...data, config: result.config, roleManageable: result.roleManageable };
    return true;
  }

  $effect(() => {
    if (configDirty && canManageSettings) {
      untrack(() => {
        unsavedChanges.register({
          id: 'birthdays',
          label: m.bdy_unsaved_label(),
          onSave: () => saveConfig(),
          onReset: () => { config = { ...savedConfig }; },
        });
      });
    } else if (!configDirty) {
      untrack(() => unsavedChanges.release('birthdays'));
    }
  });

  onMount(async () => {
    await load();
    const channels = await fetchDiscordChannels().catch(() => null);
    textChannels = channels?.textChannels ?? [];
  });

  onDestroy(() => unsavedChanges.release('birthdays'));
</script>

<ModulePage
  title={m.bdy_page_title()}
  description={m.bdy_page_desc()}
  icon="gift"
  featureKey="birthdays"
>
  {#if loading}
    <div class="space-y-4">
      <Skeleton height="80px" />
      <Skeleton height="300px" />
    </div>
  {:else if data}
    <div class="space-y-6">
      <Callout variant="info" title={m.bdy_how_title()}>
        {m.bdy_how_body()}
      </Callout>

      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
        <h2 class="text-base font-semibold">{m.bdy_settings_heading()}</h2>

        <Field id="bdy-channel" label={m.bdy_channel_label()} hint={m.bdy_channel_hint()}>
          {#snippet children(id, describedBy)}
            <SearchableSelect {describedBy}
              {id}
              bind:value={config.channelId}
              options={[{ id: '', name: m.bdy_channel_none() }, ...textChannels.map((channel) => ({ id: channel.id, name: `#${channel.name}` }))]}
              placeholder={m.bdy_channel_placeholder()}
              disabled={!canManageSettings}
            />
          {/snippet}
        </Field>

        <Field id="bdy-role" label={m.bdy_role_label()} hint={m.bdy_role_hint()}>
          {#snippet children(id, describedBy)}
            <SearchableSelect {describedBy}
              {id}
              bind:value={config.roleId}
              options={[{ id: '', name: m.bdy_role_none() }, ...assignableRoles.map((role: { id: string; name: string }) => ({ id: role.id, name: `@${role.name}` }))]}
              placeholder={m.bdy_role_placeholder()}
              disabled={!canManageSettings}
            />
          {/snippet}
        </Field>

        {#if canManageSettings && !config.roleId}
          <div class="flex flex-wrap items-center gap-3 -mt-2">
            <Button variant="secondary" size="sm" icon="sparkles" loading={creatingRole} disabled={creatingRole} onclick={createRole}>
              {creatingRole ? m.bdy_role_creating() : m.bdy_role_create()}
            </Button>
            <p class="text-xs text-on-surface-variant">{m.bdy_role_create_hint()}</p>
          </div>
        {/if}

        {#if data.roleManageable === false && config.roleId === savedConfig.roleId}
          <Callout variant="warning" title={m.bdy_role_unmanageable_title()}>
            {m.bdy_role_unmanageable_body()}
          </Callout>
        {/if}

        <Field
          id="bdy-message"
          label={m.bdy_message_label()}
          hint={m.bdy_message_hint({ max: BIRTHDAY_MESSAGE_MAX })}
          error={messageValid ? '' : m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX })}
        >
          {#snippet children(id, describedBy)}
            <textarea
              {id}
              bind:this={messageField}
              aria-describedby={describedBy}
              class="input min-h-24"
              rows="3"
              bind:value={config.message}
              placeholder={m.bdy_message_placeholder()}
              disabled={!canManageSettings}
            ></textarea>
          {/snippet}
        </Field>

        <ul class="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-on-surface-variant" aria-label={m.bdy_vars_label()}>
          {#each messageMacros as macro (macro.token)}
            <li class="flex items-center gap-1.5">
              <button
                type="button"
                onclick={() => insertMacro(macro.token)}
                disabled={!canManageSettings}
                class="px-2 py-1 rounded-md bg-surface-container-high/50 hover:bg-primary/15 border border-outline-variant/10 font-mono text-primary transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
              >{macro.token}</button>
              {macro.label}
            </li>
          {/each}
        </ul>
      </section>

      <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-4">
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-base font-semibold">{m.bdy_upcoming_heading({ days: BIRTHDAY_UPCOMING_DAYS })}</h2>
          <p class="text-sm text-on-surface-variant">{m.bdy_total({ count: data.total })}</p>
        </div>

        {#if data.upcoming.length === 0}
          <EmptyState
            title={m.bdy_upcoming_empty_title()}
            description={m.bdy_upcoming_empty_desc()}
            reason="accumulating"
          />
        {:else}
          <ul class="divide-y divide-outline-variant/20">
            {#each data.upcoming as entry (entry.userId)}
              <li class="flex items-center justify-between gap-3 py-2.5">
                <UserDisplay
                  userId={entry.userId}
                  name={entry.displayName}
                  avatarUrl={entry.avatarUrl}
                  subtitle={formatDate(entry.day, entry.month)}
                  size="sm"
                />
                <span class="flex items-center gap-1.5 text-sm {entry.inDays === 0 ? 'text-primary font-semibold' : 'text-on-surface-variant'}">
                  {#if entry.inDays === 0}<Papicon icon="gift" size={14} />{/if}
                  {whenLabel(entry.inDays)}
                </span>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    </div>
  {:else}
    <EmptyState
      title={m.bdy_load_error()}
      actionLabel={m.bdy_retry()}
      onAction={() => { loading = true; void load(); }}
    />
  {/if}
</ModulePage>
