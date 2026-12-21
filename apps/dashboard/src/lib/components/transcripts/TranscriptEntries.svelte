<!--
  Entrées d'une transcription de logs (ou de messages vus comme des entrées).
  En lecture seule, une simple liste datée ; sur une copie, chaque entrée porte
  ses actions : retirer, masquer un champ (remplacé par ███), pseudonymiser un
  membre, prendre l'entrée comme ancre de la fenêtre.
-->
<script lang="ts">
  import { dateLocale, m } from '../../i18n';
  import type { LogTranscriptEntry, TranscriptMask } from '../../api/transcripts';
  import { fieldLabelOf, isMasked, maskableFields, MASK_TEXT, partyId, partyName, pseudonymLabel } from '../../transcripts/entries';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';

  const {
    entries,
    editable = false,
    removed = [],
    masks = [],
    pseudonymized = [],
    anchorId = '',
    busy = false,
    onremove,
    onrestore,
    ontogglemask,
    onpseudonymize,
    onanchor,
  }: {
    entries: LogTranscriptEntry[];
    editable?: boolean;
    removed?: string[];
    masks?: TranscriptMask[];
    /** Identifiants des membres pseudonymisés, dans l'ordre : leur rang donne « Membre A », « Membre B »… */
    pseudonymized?: string[];
    anchorId?: string;
    busy?: boolean;
    onremove?: (id: string) => void;
    onrestore?: (id: string) => void;
    ontogglemask?: (id: string, field: string) => void;
    onpseudonymize?: (memberId: string) => void;
    onanchor?: (id: string) => void;
  } = $props();

  /** Entrées affichées par tranche : une longue plage s'ouvre sans bloquer la fenêtre. */
  const PAGE = 150;
  let visible = $state(PAGE);
  let maskOpen = $state('');

  const removedSet = $derived(new Set(removed));
  const shown = $derived(entries.slice(0, visible));

  function who(party: LogTranscriptEntry['actor']): string {
    const id = partyId(party);
    const rank = id ? pseudonymized.indexOf(id) : -1;
    return rank >= 0 ? pseudonymLabel(rank, m.tl_pseudonym_prefix()) : partyName(party);
  }

  const text = (entry: LogTranscriptEntry, field: string, value: string | null | undefined) =>
    isMasked(masks, entry.id, field) ? MASK_TEXT : (value ?? '');

  const time = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : `${d.toLocaleDateString(dateLocale())} ${d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  };
</script>

<ul class="divide-y divide-outline-variant/30" aria-label={m.tl_entries_label()}>
  {#each shown as entry (entry.id)}
    {@const gone = removedSet.has(entry.id) || entry.removed === true}
    {@const actor = who(entry.actor)}
    {@const target = who(entry.target)}
    <li class="px-4 py-3 {gone ? 'opacity-50' : ''} {anchorId === entry.id ? 'bg-primary/5' : ''}">
      <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-on-surface-variant">
        <time class="tabular-nums" datetime={entry.at}>{time(entry.at)}</time>
        <span class="badge badge-neutral">{entry.type}</span>
        {#if entry.deleted}<span class="badge badge-warning">{m.tl_deleted_badge()}</span>{/if}
        {#if anchorId === entry.id}<span class="badge badge-info">{m.tl_anchor_badge()}</span>{/if}
        {#if gone}<span class="badge badge-danger">{m.tl_removed_badge()}</span>{/if}
      </div>
      <p class="mt-1 text-sm text-on-surface {gone ? 'line-through' : ''}">
        {#if actor}<span class="font-semibold">{actor}</span>{/if}
        {#if actor && target}<span class="text-on-surface-variant"> → </span>{/if}
        {#if target}<span class="font-semibold">{target}</span>{/if}
        {#if actor || target}<span class="text-on-surface-variant"> · </span>{/if}
        {text(entry, 'summary', entry.summary)}
      </p>
      {#if entry.content}
        <p class="mt-1 whitespace-pre-wrap break-words rounded-lg bg-surface-container px-3 py-2 text-sm text-on-surface {gone ? 'line-through' : ''}">{text(entry, 'content', entry.content)}</p>
      {/if}
      {#if entry.fields && Object.keys(entry.fields).length > 0}
        <dl class="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
          {#each Object.entries(entry.fields) as [key, value] (key)}
            <dt class="text-on-surface-variant">{key}</dt>
            <dd class="break-words text-on-surface">{text(entry, `fields.${key}`, value)}</dd>
          {/each}
        </dl>
      {/if}

      {#if editable}
        <div class="mt-2 flex flex-wrap items-center gap-1.5">
          {#if gone}
            <Button size="sm" icon="rotate-ccw" disabled={busy} onclick={() => onrestore?.(entry.id)}>{m.tl_restore()}</Button>
          {:else}
            <Button size="sm" variant="ghost" icon="trash" disabled={busy} onclick={() => onremove?.(entry.id)}>{m.tl_remove()}</Button>
            <Button size="sm" variant="ghost" icon="eye-off" aria-expanded={maskOpen === entry.id} disabled={busy} onclick={() => (maskOpen = maskOpen === entry.id ? '' : entry.id)}>{m.tl_mask()}</Button>
            {#each [entry.actor, entry.target] as party, i (i)}
              {@const id = partyId(party)}
              {#if id && !pseudonymized.includes(id)}
                <Button size="sm" variant="ghost" icon="user" disabled={busy} onclick={() => onpseudonymize?.(id)}>{m.tl_pseudonymize({ name: partyName(party) })}</Button>
              {/if}
            {/each}
            {#if onanchor && anchorId !== entry.id}
              <Button size="sm" variant="ghost" icon="map-pin" onclick={() => onanchor(entry.id)}>{m.tl_use_anchor()}</Button>
            {/if}
          {/if}
        </div>
        {#if maskOpen === entry.id && !gone}
          <ul class="mt-2 flex flex-wrap gap-1.5" aria-label={m.tl_mask_fields()}>
            {#each maskableFields(entry) as field (field)}
              {@const on = isMasked(masks, entry.id, field)}
              <li>
                <button
                  type="button"
                  class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors {on ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'}"
                  aria-pressed={on}
                  disabled={busy}
                  onclick={() => ontogglemask?.(entry.id, field)}
                >
                  <Papicon icon={on ? 'eye' : 'eye-off'} size={12} />{field === 'summary' ? m.tl_field_summary() : field === 'content' ? m.tl_field_content() : fieldLabelOf(field)}
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      {/if}
    </li>
  {/each}
</ul>
{#if entries.length > visible}
  <div class="flex justify-center border-t border-outline-variant/30 p-3">
    <Button size="sm" onclick={() => (visible += PAGE)}>{m.d7_ts_show_more({ count: Math.min(PAGE, entries.length - visible) })}</Button>
  </div>
{/if}
