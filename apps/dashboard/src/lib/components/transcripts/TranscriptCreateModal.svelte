<!--
  Création d'une transcription de logs : sources, fenêtre dates et heures,
  messages supprimés, filtres salon, membre et types d'événements.
-->
<script lang="ts">
  import { m } from '../../i18n';
  import { createTranscriptFromLogs, type LogSource } from '../../api';
  import { isDashboardApiError } from '../../api/client';
  import { channelDisplayName } from '../../channelUtils';
  import { fromLocalInput, toLocalInput, type TranscriptCreateInitial } from '../../transcripts/entries';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import Modal from '../Modal.svelte';
  import SearchableSelect from '../SearchableSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import { Button, Field } from '../ui';

  let { open = $bindable(false), initial = {}, oncreated }: {
    open: boolean;
    initial?: TranscriptCreateInitial;
    oncreated: (id: string) => void;
  } = $props();

  const ALL_SOURCES: LogSource[] = ['moderation', 'server', 'staff', 'custom'];
  const sourceLabel = (source: LogSource) => ({
    moderation: m.tl_src_moderation(),
    server: m.tl_src_server(),
    staff: m.tl_src_staff(),
    custom: m.tl_src_custom(),
  })[source];

  let title = $state('');
  let sources = $state<LogSource[]>([...ALL_SOURCES]);
  let from = $state('');
  let to = $state('');
  let includeDeleted = $state(true);
  let channelId = $state<string | null>(null);
  let memberId = $state('');
  let eventTypes = $state('');
  let busy = $state(false);

  // Chaque ouverture repart des valeurs proposées par l'appelant (fenêtre autour d'un événement, membre).
  let wasOpen = false;
  $effect(() => {
    if (open && !wasOpen) {
      title = initial.title ?? '';
      sources = [...ALL_SOURCES];
      const end = new Date();
      from = toLocalInput(initial.from ?? new Date(end.getTime() - 24 * 3_600_000).toISOString());
      to = toLocalInput(initial.to ?? end.toISOString());
      channelId = initial.channelId ?? null;
      memberId = initial.memberId ?? '';
      eventTypes = '';
      includeDeleted = true;
    }
    wasOpen = open;
  });

  const channels = $derived((dashboardStore.state.discordChannels || []).map((c) => ({ id: c.id, name: channelDisplayName(c) })));
  const invalidWindow = $derived(!from || !to || new Date(from) >= new Date(to));
  const canSubmit = $derived(sources.length > 0 && !invalidWindow);

  function toggleSource(source: LogSource) {
    sources = sources.includes(source) ? sources.filter((s) => s !== source) : [...sources, source];
  }

  async function submit() {
    busy = true;
    try {
      const types = eventTypes.split(',').map((t) => t.trim()).filter(Boolean);
      const created = await createTranscriptFromLogs({
        ...(title.trim() ? { title: title.trim() } : {}),
        sources,
        from: fromLocalInput(from),
        to: fromLocalInput(to),
        filters: {
          ...(channelId ? { channelId } : {}),
          ...(memberId ? { memberId } : {}),
          ...(types.length ? { eventTypes: types } : {}),
        },
        includeDeleted,
      });
      if (created) {
        open = false;
        oncreated(created.id);
      }
    } catch (err) {
      toast.error(isDashboardApiError(err) ? err.userMessage : m.tl_err_generic());
    } finally {
      busy = false;
    }
  }
</script>

<Modal bind:open title={m.tl_create_title()} subtitle={m.tl_create_sub()} size="lg" aboveCase>
  <div class="flex flex-col gap-4">
    <Field label={m.tl_title_label()}>
      {#snippet children(id)}<input {id} class="input" bind:value={title} maxlength="120" placeholder={m.tl_title_ph()} />{/snippet}
    </Field>

    <fieldset class="flex flex-col gap-2">
      <legend class="field-label">{m.tl_sources()}</legend>
      <div class="flex flex-wrap gap-1.5">
        {#each ALL_SOURCES as source (source)}
          {@const on = sources.includes(source)}
          <button
            type="button"
            class="inline-flex items-center rounded-full border px-3 py-1.5 text-xs font-medium transition-colors {on ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'}"
            aria-pressed={on}
            onclick={() => toggleSource(source)}
          >{sourceLabel(source)}</button>
        {/each}
      </div>
    </fieldset>

    <div class="grid gap-3 sm:grid-cols-2">
      <Field label={m.tl_from()} error={from && to && invalidWindow ? m.tl_err_window() : ''}>
        {#snippet children(id, describedBy)}<input {id} aria-describedby={describedBy} type="datetime-local" class="input" bind:value={from} />{/snippet}
      </Field>
      <Field label={m.tl_to()}>
        {#snippet children(id)}<input {id} type="datetime-local" class="input" bind:value={to} />{/snippet}
      </Field>
    </div>

    <div class="grid gap-3 sm:grid-cols-2">
      <Field label={m.tl_filter_channel()}>
        {#snippet children(id)}<SearchableSelect {id} bind:value={channelId} options={channels} placeholder={m.tl_filter_any()} />{/snippet}
      </Field>
      <Field label={m.tl_filter_member()} hint={initial.memberName && memberId === initial.memberId ? initial.memberName : ''}>
        {#snippet children(id, describedBy)}<MemberSearchSelect {id} {describedBy} bind:value={memberId} placeholder={m.tl_filter_any()} />{/snippet}
      </Field>
    </div>
    <Field label={m.tl_filter_types()} hint={m.tl_filter_types_hint()}>
      {#snippet children(id, describedBy)}<input {id} aria-describedby={describedBy} class="input" bind:value={eventTypes} />{/snippet}
    </Field>

    <div class="flex items-center justify-between gap-3">
      <span class="text-sm text-on-surface">{m.tl_include_deleted()}</span>
      <ToggleSwitch checked={includeDeleted} onToggle={(next) => (includeDeleted = next)} ariaLabel={m.tl_include_deleted()} />
    </div>

  </div>

  {#snippet footer()}
    <Button variant="ghost" onclick={() => (open = false)}>{m.common_cancel()}</Button>
    <Button variant="primary" icon="file-text" loading={busy} disabled={!canSubmit} onclick={submit}>{m.tl_create_submit()}</Button>
  {/snippet}
</Modal>
