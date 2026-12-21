<!--
  Panneau « Copie » : re-sélection de la fenêtre (dates et heures, ou N entrées
  avant et après une ancre), messages supprimés inclus ou non, puis création
  d'une copie modifiable. Les modifications déjà faites (retraits, masques,
  pseudonymes) sont reprises dans la nouvelle copie.
-->
<script lang="ts">
  import { dateLocale, m } from '../../i18n';
  import type { CopyTranscriptInput, LogTranscriptEntry, TranscriptMeta } from '../../api/transcripts';
  import { fromLocalInput, toLocalInput } from '../../transcripts/entries';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import Field from '../ui/Field.svelte';
  import Segmented from '../ui/Segmented.svelte';

  const { meta, entries, anchorId = '', busy = false, canResync = false, oncopy, onresync, onclearanchor }: {
    meta: TranscriptMeta;
    entries: LogTranscriptEntry[];
    anchorId?: string;
    busy?: boolean;
    canResync?: boolean;
    oncopy: (input: CopyTranscriptInput) => void;
    onresync: () => void;
    onclearanchor: () => void;
  } = $props();

  type Mode = 'window' | 'anchor';

  let title = $state('');
  let from = $state('');
  let to = $state('');
  let before = $state(10);
  let after = $state(10);
  let includeDeleted = $state(true);
  let userMode = $state<Mode | null>(null);

  // Repart des bornes de la transcription affichée à chaque changement de transcription.
  let seenId = '';
  $effect(() => {
    if (seenId === meta.id) return;
    seenId = meta.id;
    title = meta.title ? m.tl_copy_title_default({ title: meta.title }) : '';
    from = toLocalInput(meta.startTime);
    to = toLocalInput(meta.endTime);
    userMode = null;
  });

  // Choisir une ancre dans la liste bascule en mode ancre ; le choix manuel reste prioritaire.
  const mode = $derived<Mode>(userMode ?? (anchorId ? 'anchor' : 'window'));
  const anchorEntry = $derived(entries.find((entry) => entry.id === anchorId));
  const purgedBefore = $derived(meta.gaps.map((gap) => new Date(gap.before)).sort((a, b) => b.getTime() - a.getTime())[0]);
  const reachesPurged = $derived(mode === 'window' && !!purgedBefore && !!from && new Date(from).getTime() < purgedBefore.getTime());
  const invalid = $derived(mode === 'window' ? !from || !to || new Date(from) >= new Date(to) : !anchorId);

  function submit() {
    const base: CopyTranscriptInput = { ...(title.trim() ? { title: title.trim() } : {}), includeDeleted };
    oncopy(
      mode === 'anchor'
        ? { ...base, anchorEntryId: anchorId, contextBefore: before, contextAfter: after }
        : { ...base, from: fromLocalInput(from), to: fromLocalInput(to) },
    );
  }
</script>

<section class="flex flex-col gap-3 rounded-xl border border-outline-variant/40 bg-surface-container-low/40 p-4" aria-label={m.tl_copy_panel()}>
  <h3 class="text-sm font-semibold text-on-surface">{m.tl_copy_panel()}</h3>

  {#if meta.gaps.length > 0}
    <Callout variant="warning" icon="clock">
      {m.tl_gap_banner({ date: purgedBefore.toLocaleString(dateLocale()) })}
    </Callout>
  {/if}

  <Field label={m.tl_title_label()}>
    {#snippet children(id)}<input {id} class="input" bind:value={title} maxlength="120" />{/snippet}
  </Field>

  <Segmented
    label={m.tl_window_mode()}
    options={[{ value: 'window', label: m.tl_mode_window() }, { value: 'anchor', label: m.tl_mode_anchor() }]}
    value={mode}
    onchange={(next) => (userMode = next)}
    stretch
  />

  {#if mode === 'window'}
    <div class="grid gap-3 sm:grid-cols-2">
      <Field label={m.tl_from()}>
        {#snippet children(id)}<input {id} type="datetime-local" class="input" bind:value={from} />{/snippet}
      </Field>
      <Field label={m.tl_to()}>
        {#snippet children(id)}<input {id} type="datetime-local" class="input" bind:value={to} />{/snippet}
      </Field>
    </div>
    {#if reachesPurged}<p class="text-xs text-warning">{m.tl_window_reaches_purged()}</p>{/if}
  {:else}
    <p class="text-sm text-on-surface-variant">
      {#if anchorEntry}
        {m.tl_anchor_is({ summary: anchorEntry.summary.slice(0, 80) })}
        <Button size="sm" variant="ghost" onclick={onclearanchor}>{m.tl_anchor_clear()}</Button>
      {:else}
        {m.tl_anchor_none()}
      {/if}
    </p>
    <div class="grid gap-3 sm:grid-cols-2">
      <Field label={m.tl_before()}>
        {#snippet children(id)}<input {id} type="number" min="0" max="1000" class="input" bind:value={before} />{/snippet}
      </Field>
      <Field label={m.tl_after()}>
        {#snippet children(id)}<input {id} type="number" min="0" max="1000" class="input" bind:value={after} />{/snippet}
      </Field>
    </div>
  {/if}

  <div class="flex items-center justify-between gap-3">
    <span class="text-sm text-on-surface">{m.tl_include_deleted()}</span>
    <ToggleSwitch checked={includeDeleted} onToggle={(next) => (includeDeleted = next)} ariaLabel={m.tl_include_deleted()} />
  </div>

  <div class="flex flex-wrap items-center gap-2">
    <Button variant="primary" icon="copy" loading={busy} disabled={invalid} onclick={submit}>{m.tl_create_copy()}</Button>
    {#if canResync}
      <Button icon="refresh-cw" disabled={busy} onclick={onresync}>{m.tl_resync()}</Button>
    {/if}
  </div>
</section>
