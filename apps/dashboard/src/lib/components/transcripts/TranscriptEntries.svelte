<!--
  Entrées d'une transcription de logs (ou de messages vus comme des entrées).
  Liste à sélection multiple façon Explorateur (clic, Ctrl, Maj, flèches, Ctrl+A,
  Suppr) avec recherche et filtre par type. Sur une copie, la barre d'outils
  agit par lot sur la sélection : retirer/rétablir, masquer un champ,
  pseudonymiser, prendre comme ancre.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { dateLocale, m } from '../../i18n';
  import type { LogTranscriptEntry, TranscriptMask } from '../../api/transcripts';
  import { fieldLabelOf, isMasked, maskableFields, MASK_TEXT, partyId, partyName, pseudonymLabel } from '../../transcripts/entries';
  import { entryMatches, highlightParts, searchTerms } from '../../transcripts/search';
  import { ListSelection, revealRow } from '../../selection/listSelection.svelte';
  import Papicon from '../Papicon.svelte';
  import { roleIdsOf } from '../../logs/logsData';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { roleCardModal } from '../../stores/roleCardModal.svelte';
  import Button from '../ui/Button.svelte';
  import Menu, { type MenuItem } from '../ui/Menu.svelte';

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
    onmask,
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
    onremove?: (ids: string[]) => void;
    onrestore?: (ids: string[]) => void;
    /** `on` vrai : poser le masque sur toutes les entrées ; faux : le lever. */
    onmask?: (ids: string[], field: string, on: boolean) => void;
    onpseudonymize?: (memberIds: string[]) => void;
    onanchor?: (id: string) => void;
  } = $props();

  /** Entrées affichées par tranche : une longue plage s'ouvre sans bloquer la fenêtre. */
  const PAGE = 150;
  let visible = $state(PAGE);
  let query = $state('');
  let types = $state<string[]>([]);
  let focused = $state(false);
  let scroller = $state<HTMLElement | null>(null);

  const uid = `tle${Math.random().toString(36).slice(2, 8)}`;
  const rowId = (id: string) => `${uid}-${id}`;

  const removedSet = $derived(new Set(removed));
  const isGone = (entry: LogTranscriptEntry) => removedSet.has(entry.id) || entry.removed === true;
  const terms = $derived(searchTerms(query));
  const allTypes = $derived([...new Set(entries.map((e) => e.type))].sort());
  const filtered = $derived(entries.filter((e) => (types.length === 0 || types.includes(e.type)) && entryMatches(e, terms)));
  const shown = $derived(filtered.slice(0, visible));
  const byId = $derived(new Map(entries.map((e) => [e.id, e])));

  const selection = new ListSelection(
    () => filtered.map((e) => e.id),
    (ids) => (editable && !busy ? toggleRemoved(ids) : undefined),
  );
  const picked = $derived(selection.ids.map((id) => byId.get(id)).filter((e): e is LogTranscriptEntry => !!e));
  const allGone = $derived(picked.length > 0 && picked.every(isGone));

  function who(party: LogTranscriptEntry['actor']): string {
    const id = partyId(party);
    const rank = id ? pseudonymized.indexOf(id) : -1;
    return rank >= 0 ? pseudonymLabel(rank, m.tl_pseudonym_prefix()) : partyName(party);
  }

  const text = (entry: LogTranscriptEntry, field: string, value: string | null | undefined) =>
    isMasked(masks, entry.id, field) ? MASK_TEXT : (value ?? '');

  const rolesOf = (entry: LogTranscriptEntry) =>
    roleIdsOf(entry.roleIds, entry.content).flatMap((id) => dashboardStore.state.discordRoles.find((r) => r.id === id) ?? []);

  const time = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : `${d.toLocaleDateString(dateLocale())} ${d.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
  };

  /** Retire les entrées encore présentes ; si toutes sont déjà retirées, les rétablit. */
  function toggleRemoved(ids: string[]) {
    const items = ids.map((id) => byId.get(id)).filter((e): e is LogTranscriptEntry => !!e);
    if (items.length > 0 && items.every(isGone)) onrestore?.(items.map((e) => e.id));
    else onremove?.(items.filter((e) => !isGone(e)).map((e) => e.id));
  }

  /** Champs masquables de la sélection, avec l'état « déjà masqué partout ». */
  const maskItems = $derived<MenuItem[]>(
    editable
      ? [...new Set(picked.flatMap((e) => maskableFields(e)))].map((field) => {
          const holders = picked.filter((e) => maskableFields(e).includes(field));
          const on = holders.every((e) => isMasked(masks, e.id, field));
          const label = field === 'summary' ? m.tl_field_summary() : field === 'content' ? m.tl_field_content() : fieldLabelOf(field);
          return { label, icon: on ? 'eye' : 'eye-off', onselect: () => onmask?.(holders.map((e) => e.id), field, !on) };
        })
      : [],
  );

  const toPseudonymize = $derived(
    editable
      ? [...new Set(picked.flatMap((e) => [partyId(e.actor), partyId(e.target)]).filter((id): id is string => !!id && !pseudonymized.includes(id)))]
      : [],
  );

  async function moved() {
    const at = selection.cursor ? filtered.findIndex((e) => e.id === selection.cursor) : -1;
    if (at >= visible) visible = at + 1;
    await tick();
    revealRow(selection.cursor ? rowId(selection.cursor) : null);
  }

  function onkeydown(event: KeyboardEvent) {
    if (selection.key(event)) {
      event.preventDefault();
      void moved();
    }
  }

  function onrowclick(event: MouseEvent, id: string) {
    event.stopPropagation();
    // Un glisser pour copier du texte ne doit pas changer la sélection.
    if (window.getSelection()?.toString()) return;
    selection.click(id, { ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey });
  }

  // Un nouveau filtre ramène en haut de la liste.
  $effect(() => {
    void query; void types;
    visible = PAGE;
    if (scroller) scroller.scrollTop = 0;
  });

  const toggleType = (type: string) => (types = types.includes(type) ? types.filter((t) => t !== type) : [...types, type]);
  const counter = $derived(selection.count === 1 ? m.tls_selected_one() : m.tls_selected({ count: selection.count }));
</script>

{#snippet marked(value: string)}
  {#each highlightParts(value, terms) as part, i (i)}{#if part.hit}<mark class="rounded-sm bg-primary/25 px-0.5 text-inherit">{part.text}</mark>{:else}{part.text}{/if}{/each}
{/snippet}

<div class="flex flex-col overflow-hidden rounded-xl border border-outline-variant/40">
  <div class="flex flex-col gap-2 border-b border-outline-variant/30 bg-surface-container-low/40 p-3">
    <div class="flex flex-wrap items-center gap-2">
      <label class="relative block min-w-48 flex-1">
        <span class="sr-only">{m.tls_search_label()}</span>
        <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
        <input type="search" class="input w-full pl-10" placeholder={m.tls_search_ph()} bind:value={query} />
      </label>
      <p class="text-xs tabular-nums text-on-surface-variant" role="status" aria-live="polite">{m.tls_count_of({ shown: filtered.length, total: entries.length })}</p>
    </div>

    {#if allTypes.length > 1}
      <ul class="flex flex-wrap gap-1.5" aria-label={m.tls_types_label()}>
        {#each allTypes as type (type)}
          {@const on = types.includes(type)}
          <li>
            <button
              type="button"
              class="inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium transition-colors {on ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container'}"
              aria-pressed={on}
              onclick={() => toggleType(type)}
            >{type}</button>
          </li>
        {/each}
      </ul>
    {/if}

    <div class="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label={m.tls_toolbar_label()}>
      {#if editable}
        {#if allGone}
          <Button size="sm" icon="rotate-ccw" disabled={busy || selection.count === 0} title={m.tls_restore_title()} onclick={() => toggleRemoved(selection.ids)}>{m.tl_restore()}</Button>
        {:else}
          <Button size="sm" icon="trash" disabled={busy || selection.count === 0} title={m.tls_remove_title()} onclick={() => toggleRemoved(selection.ids)}>{m.tl_remove()}</Button>
        {/if}
        {#if maskItems.length > 0 && !busy}
          <Menu items={maskItems} label={m.tl_mask_fields()} icon="eye-off" text={m.tl_mask()} />
        {:else}
          <Button size="sm" icon="eye-off" disabled>{m.tl_mask()}</Button>
        {/if}
        <Button size="sm" icon="user" disabled={busy || toPseudonymize.length === 0} title={m.tls_pseudonymize_title()} onclick={() => onpseudonymize?.(toPseudonymize)}>{m.tls_pseudonymize()}</Button>
        {#if onanchor}
          <Button size="sm" icon="map-pin" disabled={busy || selection.count !== 1 || anchorId === selection.ids[0]} onclick={() => onanchor(selection.ids[0])}>{m.tl_use_anchor()}</Button>
        {/if}
      {/if}
      <span class="ml-auto flex items-center gap-1.5">
        <span class="text-xs tabular-nums text-on-surface-variant" role="status" aria-live="polite">{counter}</span>
        <Button size="sm" variant="ghost" icon="check-square" disabled={filtered.length === 0} title={m.tls_select_all_title()} onclick={() => selection.selectAll()}>{m.tls_select_all()}</Button>
        <Button size="sm" variant="ghost" icon="x" disabled={selection.count === 0} title={m.tls_clear_title()} onclick={() => selection.clear()}>{m.tls_clear()}</Button>
      </span>
    </div>
  </div>

  <!-- Le clic dans le vide désélectionne ; le clavier passe par la liste (Échap). -->
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div bind:this={scroller} class="max-h-[60vh] overflow-y-auto overscroll-contain" role="presentation" onclick={() => selection.clear()}>
    {#if filtered.length === 0}
      <p class="p-6 text-sm text-on-surface-variant">{entries.length === 0 ? m.tl_no_entries() : m.tls_no_match()}</p>
    {:else}
      {#if editable}<p id="{uid}-hint" class="sr-only">{m.tls_keys_hint()}</p>{/if}
      <ul
        class="divide-y divide-outline-variant/30 outline-none"
        role="listbox"
        aria-multiselectable="true"
        aria-label={m.tl_entries_label()}
        aria-describedby={editable ? `${uid}-hint` : undefined}
        aria-activedescendant={selection.cursor ? rowId(selection.cursor) : undefined}
        tabindex="0"
        onkeydown={onkeydown}
        onfocus={() => (focused = true)}
        onblur={() => (focused = false)}
      >
        {#each shown as entry (entry.id)}
          {@const gone = isGone(entry)}
          {@const on = selection.isSelected(entry.id)}
          {@const actor = who(entry.actor)}
          {@const target = who(entry.target)}
          {@const roles = isMasked(masks, entry.id, 'content') ? [] : rolesOf(entry)}
          <li
            id={rowId(entry.id)}
            role="option"
            aria-selected={on}
            class="cursor-default px-4 py-3 transition-colors {on ? 'bg-primary/10 shadow-[inset_3px_0_0_0_var(--color-primary)]' : anchorId === entry.id ? 'bg-primary/5' : 'hover:bg-surface-container/50'} {focused && selection.cursor === entry.id ? 'outline outline-1 -outline-offset-2 outline-primary/60' : ''}"
            onclick={(e) => onrowclick(e, entry.id)}
          >
            <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-on-surface-variant {gone ? 'opacity-60' : ''}">
              <time class="tabular-nums" datetime={entry.at}>{time(entry.at)}</time>
              <span class="badge badge-neutral">{entry.type}</span>
              {#if entry.deleted}<span class="badge badge-warning">{m.tl_deleted_badge()}</span>{/if}
              {#if anchorId === entry.id}<span class="badge badge-info">{m.tl_anchor_badge()}</span>{/if}
              {#if gone}<span class="badge badge-danger">{m.tl_removed_badge()}</span>{/if}
            </div>
            <p class="mt-1 text-sm text-on-surface {gone ? 'line-through opacity-60' : ''}">
              {#if actor}<span class="font-semibold">{@render marked(actor)}</span>{/if}
              {#if actor && target}<span class="text-on-surface-variant"> → </span>{/if}
              {#if target}<span class="font-semibold">{@render marked(target)}</span>{/if}
              {#if actor || target}<span class="text-on-surface-variant"> · </span>{/if}
              {@render marked(text(entry, 'summary', entry.summary))}
            </p>
            {#if entry.content}
              <p class="mt-1 whitespace-pre-wrap break-words rounded-lg bg-surface-container px-3 py-2 text-sm text-on-surface {gone ? 'line-through opacity-60' : ''}">{@render marked(text(entry, 'content', entry.content))}</p>
            {/if}
            {#if roles.length > 0}
              <p class="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                <span class="text-on-surface-variant">{m.lgj_role()}</span>
                {#each roles as role (role.id)}
                  <!-- Le clic ouvre la fiche sans changer la sélection de la ligne. -->
                  <button type="button" class="border-b border-dotted border-primary font-bold text-on-surface" aria-label={m.lgj_open_role_named({ name: role.name })} onclick={(e) => { e.stopPropagation(); roleCardModal.show(role.id, { name: role.name }); }} onkeydown={(e) => e.stopPropagation()}>{role.name}</button>
                {/each}
              </p>
            {/if}
            {#if entry.fields && Object.keys(entry.fields).length > 0}
              <dl class="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs {gone ? 'opacity-60' : ''}">
                {#each Object.entries(entry.fields) as [key, value] (key)}
                  <dt class="text-on-surface-variant">{key}</dt>
                  <dd class="break-words text-on-surface">{@render marked(text(entry, `fields.${key}`, value))}</dd>
                {/each}
              </dl>
            {/if}
          </li>
        {/each}
      </ul>
      {#if filtered.length > visible}
        <div class="flex justify-center border-t border-outline-variant/30 p-3">
          <Button size="sm" onclick={(e: MouseEvent) => { e.stopPropagation(); visible += PAGE; }}>{m.d7_ts_show_more({ count: Math.min(PAGE, filtered.length - visible) })}</Button>
        </div>
      {/if}
    {/if}
  </div>
</div>
