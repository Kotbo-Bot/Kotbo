<script lang="ts">
  import { onMount } from 'svelte';
  import { errorMessage } from '@kotbo/shared';
  import { fetchBotStatus, updateBotStatus, type BotStatusSettings } from '../../api';
  import { toast } from '../../stores/toast.svelte';
  import AdminCard from './AdminCard.svelte';
  import { Button, Callout, Field } from '../ui';
  import { m } from '../../i18n';

  let settings = $state<BotStatusSettings | null>(null);
  let saving = $state(false);
  let error = $state<string | null>(null);

  const presences = [
    ['ONLINE', m.admin_botstatus_online],
    ['IDLE', m.admin_botstatus_idle],
    ['DND', m.admin_botstatus_dnd],
    ['INVISIBLE', m.admin_botstatus_invisible],
  ] as const;
  const types = [
    ['CUSTOM', m.admin_botstatus_custom],
    ['PLAYING', m.admin_botstatus_playing],
    ['WATCHING', m.admin_botstatus_watching],
    ['LISTENING', m.admin_botstatus_listening],
    ['COMPETING', m.admin_botstatus_competing],
    ['STREAMING', m.admin_botstatus_streaming],
  ] as const;

  onMount(async () => {
    try {
      settings = await fetchBotStatus();
    } catch (err) {
      error = errorMessage(err);
    }
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!settings) return;
    saving = true;
    try {
      settings = await updateBotStatus($state.snapshot(settings));
      toast.success(m.admin_botstatus_saved());
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      saving = false;
    }
  }
</script>

<AdminCard title={m.admin_botstatus_title()} description={m.admin_botstatus_desc()}>
  {#if error}
    <Callout variant="danger" title={m.d7_loading_error()}>{error}</Callout>
  {:else if settings}
    <form class="space-y-4" onsubmit={save}>
      <div class="grid gap-3 sm:grid-cols-2">
        <Field label={m.admin_botstatus_presence()}>
          {#snippet children(id)}
            <select {id} class="input" bind:value={settings!.status}>
              {#each presences as [value, label] (value)}<option {value}>{label()}</option>{/each}
            </select>
          {/snippet}
        </Field>
        <Field label={m.admin_botstatus_interval()}>
          {#snippet children(id)}
            <input {id} class="input" type="number" min="15" max="3600" step="1" required bind:value={settings!.intervalSeconds} />
          {/snippet}
        </Field>
      </div>

      <p class="text-body-sm text-on-surface-variant">{m.admin_botstatus_variables()}</p>

      {#each settings.entries as entry, index (entry)}
        <div class="flex flex-wrap items-center gap-2">
          <select class="input sm:!w-44" aria-label={m.admin_botstatus_type()} bind:value={entry.type}>
            {#each types as [value, label] (value)}<option {value}>{label()}</option>{/each}
          </select>
          <input class="input !w-auto flex-1 min-w-48" aria-label={m.admin_botstatus_text()} placeholder={m.admin_botstatus_text()} maxlength="128" required bind:value={entry.text} />
          {#if entry.type === 'STREAMING'}
            <input class="input !w-auto flex-1 min-w-48" type="url" aria-label={m.admin_botstatus_url()} placeholder={m.admin_botstatus_url()} required bind:value={entry.url} />
          {/if}
          <Button variant="danger" onclick={() => settings!.entries.splice(index, 1)}>{m.admin_botstatus_remove()}</Button>
        </div>
      {:else}
        <p class="text-body-sm text-on-surface-variant">{m.admin_botstatus_empty()}</p>
      {/each}

      <div class="flex flex-wrap justify-between gap-2">
        <Button variant="secondary" disabled={settings.entries.length >= 20} onclick={() => settings!.entries.push({ type: 'CUSTOM', text: '' })}>
          {m.admin_botstatus_add()}
        </Button>
        <Button variant="primary" type="submit" loading={saving}>{m.admin_botstatus_save()}</Button>
      </div>
    </form>
  {/if}
</AdminCard>
