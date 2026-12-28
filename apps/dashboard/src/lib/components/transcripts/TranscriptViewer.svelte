<!--
  Lecteur et éditeur d'une transcription (messages, tickets ou logs).
  Un original est en lecture seule : on en tire une copie modifiable, qui seule
  accepte retraits, masquages, pseudonymes, note et titre. Le panneau « Copie »
  permet de re-sélectionner la fenêtre dans une nouvelle copie.
-->
<script lang="ts">
  import AiAssist from '../AiAssist.svelte';
  import { untrack } from 'svelte';
  import { MessageList } from '@arcscord/discord-ui-svelte';
  import { dateLocale, m } from '../../i18n';
  import {
    copyTranscript,
    deleteTranscriptItem,
    fetchTranscriptDetail,
    patchTranscript,
    resyncTranscript,
    type CopyTranscriptInput,
    type PatchTranscriptInput,
    type TranscriptDetail,
    type LogTranscriptEntry,
  } from '../../api';
  import { isDashboardApiError } from '../../api/client';
  import { conversationOf, conversationViews } from '../../discordConversation';
  import { conversationEntries, isEditableCopy, setMasks } from '../../transcripts/entries';
  import { themeStore } from '../../stores/theme.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { toast } from '../../stores/toast.svelte';
  import Modal from '../Modal.svelte';
  import DiscordScope from '../discord/DiscordScope.svelte';
  import { Button, Callout, Field } from '../ui';
  import TranscriptCopyPanel from './TranscriptCopyPanel.svelte';
  import TranscriptEntries from './TranscriptEntries.svelte';
  import TranscriptShareDialog from './TranscriptShareDialog.svelte';

  const { transcriptId, canWrite = false, onclose, onchanged, onopen }: {
    transcriptId: string | null;
    canWrite?: boolean;
    onclose: () => void;
    /** La liste doit se relire (titre, partage ou suppression modifiés). */
    onchanged?: () => void;
    /** Ouvre une autre transcription (la copie qu'on vient de créer). */
    onopen?: (id: string) => void;
  } = $props();

  let detail = $state<TranscriptDetail | null>(null);
  let loading = $state(false);
  let failed = $state(false);
  let busy = $state(false);
  let titleDraft = $state('');
  let notesDraft = $state('');
  let anchorId = $state('');
  let shareOpen = $state(false);
  let loadSeq = 0;

  const meta = $derived(detail?.meta ?? null);
  const editable = $derived(canWrite && !!meta && isEditableCopy(meta));
  const isLogs = $derived(meta?.kind === 'logs');
  const entries = $derived<LogTranscriptEntry[]>(
    !detail ? [] : isLogs ? (detail.data.entries ?? []) : conversationEntries(detail.data),
  );
  // Un original de messages garde la mise en page Discord ; on n'édite que les copies, en liste.
  const discordView = $derived(!!detail && !isLogs && !editable);
  const conversation = $derived(detail && discordView ? conversationOf((detail.data as { conversation?: object }).conversation ?? detail.data) : null);
  const views = $derived(conversation ? conversationViews(conversation) : []);
  const dirty = $derived(!!meta && (titleDraft !== (meta.title ?? '') || notesDraft !== (meta.notes ?? '')));
  const partyName = (party: LogTranscriptEntry['actor']) => (typeof party === 'string' ? party : party?.name || party?.tag || '');

  async function load(id: string, keepDrafts = false) {
    const seq = ++loadSeq;
    loading = !detail || detail.meta.id !== id;
    failed = false;
    try {
      const next = await fetchTranscriptDetail(id);
      if (seq !== loadSeq) return;
      if (!next) throw new Error('empty');
      detail = next;
      if (!keepDrafts) {
        titleDraft = next.meta.title ?? '';
        notesDraft = next.meta.notes ?? '';
      }
    } catch {
      if (seq === loadSeq) failed = true;
    } finally {
      if (seq === loadSeq) loading = false;
    }
  }

  $effect(() => {
    const id = transcriptId;
    if (!id) {
      detail = null;
      return;
    }
    detail = null;
    anchorId = '';
    // `load` lit `detail`, qu'il remplit : sans `untrack`, l'effet se relance en boucle.
    untrack(() => void load(id));
  });

  /** Écriture avec message clair : un 409 veut dire que la transcription est un original. */
  async function run<T>(task: () => Promise<T>): Promise<T | null> {
    busy = true;
    try {
      return await task();
    } catch (err) {
      toast.error(isDashboardApiError(err) && err.status === 409 ? m.tl_err_original() : isDashboardApiError(err) ? err.userMessage : m.tl_err_generic());
      return null;
    } finally {
      busy = false;
    }
  }

  async function patch(input: PatchTranscriptInput, keepDrafts = false): Promise<boolean> {
    if (!meta) return false;
    const updated = await run(() => patchTranscript(meta.id, input));
    if (!updated) return false;
    await load(meta.id, keepDrafts);
    onchanged?.();
    return true;
  }

  /** Un seul appel et une seule notification pour toute la sélection. */
  async function batch(count: number, input: PatchTranscriptInput) {
    if (count === 0) return;
    if (await patch(input, true)) toast.success(m.tls_batch_done({ count }));
  }

  const removed = $derived(meta?.removedEntryIds ?? []);
  const masks = $derived(meta?.masks ?? []);
  const pseudonymized = $derived(meta?.pseudonymize ?? []);

  async function makeCopy(input: CopyTranscriptInput = {}) {
    if (!meta) return;
    // Une copie de copie reprend les retraits, masques et pseudonymes déjà posés.
    const carried: CopyTranscriptInput = isEditableCopy(meta)
      ? { removeEntryIds: removed, masks, pseudonymize: pseudonymized }
      : {};
    const created = await run(() => copyTranscript(meta.id, { ...carried, ...input }));
    if (created) {
      onchanged?.();
      onopen?.(created.id);
    }
  }

  async function resync() {
    if (!meta) return;
    if (await run(() => resyncTranscript(meta.id))) {
      await load(meta.id);
      onchanged?.();
    }
  }

  async function remove() {
    if (!meta) return;
    const ok = await confirmDialog.danger(m.tl_delete_title({ title: meta.title || m.tl_untitled() }), m.tl_delete_desc(), m.common_delete());
    if (ok && (await deleteTranscriptItem(meta.id))) {
      onchanged?.();
      onclose();
    }
  }

  const subtitle = $derived(
    meta?.startTime && meta.endTime
      ? m.tl_viewer_sub({ from: new Date(meta.startTime).toLocaleString(dateLocale()), to: new Date(meta.endTime).toLocaleString(dateLocale()), count: meta.messageCount })
      : '',
  );
</script>

<Modal open={!!transcriptId} onClose={onclose} title={meta?.title || m.tl_untitled()} {subtitle} size="full">
  {#if failed}
    <Callout variant="danger" actions={retry}>{m.tl_err_load()}</Callout>
  {:else if loading || !meta}
    <div class="flex items-center justify-center py-20" role="status" aria-label={m.common_loading()}>
      <div class="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent"></div>
    </div>
  {:else}
    <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
      <div class="flex min-w-0 flex-col gap-3">
        {#if canWrite && !editable}
          <Callout variant="info" icon="lock" actions={copyAction}>{m.tl_original_readonly()}</Callout>
        {/if}
        {#if meta.gaps.length > 0}
          <Callout variant="warning" icon="clock">{m.tl_gap_banner({ date: new Date(meta.gaps[0].before).toLocaleString(dateLocale()) })}</Callout>
        {/if}
        {#if meta.notes && !editable}
          <p class="whitespace-pre-wrap rounded-xl border border-outline-variant/40 bg-surface-container-low/40 px-4 py-3 text-sm text-on-surface">{meta.notes}</p>
        {/if}

        {#if discordView && conversation}
          <div class="max-h-[60vh] overflow-y-auto overscroll-contain rounded-xl border border-outline-variant/40 {themeStore.mode === 'light' ? 'bg-[#fbfbfb]' : 'bg-[#313338]'}" role="log" aria-label={m.tl_entries_label()}>
            {#if views.length === 0}
              <p class="p-6 text-sm text-on-surface-variant">{m.tl_no_entries()}</p>
            {:else}
              <DiscordScope class="transcript-reader" entities={conversation.entities}>
                <MessageList messages={views.slice(0, 400)} showDateSeparators />
              </DiscordScope>
            {/if}
          </div>
        {:else}
          <TranscriptEntries
            {entries}
            {editable}
            {removed}
            {masks}
            {pseudonymized}
            {anchorId}
            {busy}
            onremove={(ids) => batch(ids.length, { removedEntryIds: [...new Set([...removed, ...ids])] })}
            onrestore={(ids) => batch(ids.length, { removedEntryIds: removed.filter((x) => !ids.includes(x)) })}
            onmask={(ids, field, on) => batch(ids.length, { masks: setMasks(masks, ids, field, on) })}
            onpseudonymize={(memberIds) => batch(memberIds.length, { pseudonymize: [...pseudonymized, ...memberIds.filter((id) => !pseudonymized.includes(id))] })}
            onanchor={(id) => (anchorId = id)}
          />
        {/if}
      </div>

      <aside class="flex min-w-0 flex-col gap-3">
        {#if editable}
          <section class="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-surface-container-low/40 p-4" aria-label={m.tl_edit_panel()}>
            <h3 class="text-sm font-semibold text-on-surface">{m.tl_edit_panel()}</h3>
            <Field label={m.tl_title_label()}>
              {#snippet children(id)}<input {id} class="input" bind:value={titleDraft} maxlength="120" />{/snippet}
            </Field>
            <Field label={m.tl_notes_label()} hint={m.tl_notes_hint()}>
              {#snippet children(id, describedBy)}<textarea {id} aria-describedby={describedBy} class="input resize-none" rows="4" maxlength="2000" bind:value={notesDraft}></textarea>{/snippet}
            </Field>
            <Button variant="primary" icon="check" loading={busy} disabled={!dirty} onclick={() => patch({ title: titleDraft.trim(), notes: notesDraft }, false)}>{m.common_save()}</Button>
          </section>
        {/if}
        <AiAssist
          task="transcript_summary"
          names={entries.flatMap((e) => [partyName(e.actor), partyName(e.target)])}
          context={() => entries.map((e) => `${partyName(e.actor) || '?'} : ${e.content || e.summary}`).join('\n')}
          onuse={editable ? (text) => (notesDraft = text.slice(0, 2000)) : undefined}
        />
        {#if canWrite}
          <TranscriptCopyPanel
            {meta}
            {entries}
            {anchorId}
            {busy}
            canResync={editable && isLogs}
            oncopy={makeCopy}
            onresync={resync}
            onclearanchor={() => (anchorId = '')}
          />
        {/if}
      </aside>
    </div>
  {/if}

  {#snippet footer()}
    {#if meta}
      <Button icon="share-2" onclick={() => (shareOpen = true)}>{m.tl_share()}</Button>
      {#if canWrite}<Button variant="danger" icon="trash" onclick={remove}>{m.common_delete()}</Button>{/if}
    {/if}
  {/snippet}
</Modal>

{#snippet retry()}
  <Button size="sm" onclick={() => transcriptId && load(transcriptId)}>{m.common_retry()}</Button>
{/snippet}

{#snippet copyAction()}
  <Button size="sm" variant="primary" icon="copy" loading={busy} onclick={() => makeCopy()}>{m.tl_make_editable_copy()}</Button>
{/snippet}

{#if meta}
  <TranscriptShareDialog bind:open={shareOpen} {meta} {canWrite} onchanged={() => { void load(meta.id, true); onchanged?.(); }} />
{/if}
