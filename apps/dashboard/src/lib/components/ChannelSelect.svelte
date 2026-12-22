<!--
  Sélecteur de salons : menu déroulant avec recherche en tête, salons groupés
  par catégorie Discord (les vocaux dans leur propre groupe, sans « # »), et
  une option « aucun / par défaut » à part qui rappelle le salon hérité.

  Deux formes : un seul salon (`value`) ou plusieurs (`multiple`, `values`),
  où les salons choisis restent affichés en puces retirables.

  Clavier : ↑ ↓ pour se déplacer, Entrée pour choisir, Échap pour fermer,
  la recherche filtre à mesure de la frappe.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { m } from '../i18n';
  import { channelDisplayName } from '../channelUtils';
  import { channelGlyph, groupChannels, type SelectChannel } from '../logs/channelGroups';
  import Papicon from './Papicon.svelte';

  let {
    channels,
    categories = [],
    value = $bindable(''),
    values = $bindable<string[]>([]),
    multiple = false,
    /** Libellé de l'option « aucun » ; sans lui, la sélection ne peut pas être vidée. */
    noneLabel = '',
    /** À droite de l'option « aucun » : le salon qui s'applique quand rien n'est choisi. */
    noneHint = '',
    placeholder = '',
    /** Nom accessible du bouton (obligatoire : le bouton seul n'a pas de texte fixe). */
    label,
    id = '',
    disabled = false,
    class: className = '',
    onchange,
  }: {
    channels: SelectChannel[];
    categories?: Array<{ id: string; name: string }>;
    value?: string;
    values?: string[];
    multiple?: boolean;
    noneLabel?: string;
    noneHint?: string;
    placeholder?: string;
    label: string;
    id?: string;
    disabled?: boolean;
    class?: string;
    onchange?: (next: string | string[]) => void;
  } = $props();

  const uid = $props.id();
  const listId = `${uid}-list`;

  let open = $state(false);
  let query = $state('');
  let active = $state(0);
  let root = $state<HTMLDivElement>();
  let trigger = $state<HTMLButtonElement>();
  let searchInput = $state<HTMLInputElement>();
  let listEl = $state<HTMLDivElement>();

  const byId = $derived(new Map(channels.map((c) => [c.id, c])));
  const selectedChannel = $derived(value ? byId.get(value) : undefined);
  const triggerText = $derived(
    selectedChannel ? channelDisplayName(selectedChannel) : value ? m.lg_unknown_channel() : placeholder,
  );

  const groups = $derived(
    groupChannels(
      channels,
      categories,
      query,
      { uncategorized: m.lgs_ch_uncategorized(), voice: m.lgs_ch_voice() },
      multiple ? new Set(values) : new Set(),
    ),
  );
  const showNone = $derived(!multiple && !!noneLabel && !query.trim());

  /** Ligne par ligne, dans l'ordre d'affichage : la source des flèches du clavier. */
  const flat = $derived([
    ...(showNone ? [{ id: '', none: true }] : []),
    ...groups.flatMap((g) => g.items.map((c) => ({ id: c.id, none: false }))),
  ]);

  function optionDomId(index: number): string {
    return `${uid}-opt-${index}`;
  }

  async function openList() {
    if (disabled || open) return;
    open = true;
    query = '';
    const current = flat.findIndex((o) => o.id === value && (!multiple));
    active = Math.max(0, current);
    await tick();
    searchInput?.focus();
    scrollActive();
  }

  function closeList(refocus = false) {
    if (!open) return;
    open = false;
    if (refocus) trigger?.focus();
  }

  function scrollActive() {
    listEl?.querySelector<HTMLElement>(`#${CSS.escape(optionDomId(active))}`)?.scrollIntoView({ block: 'nearest' });
  }

  function pick(channelId: string) {
    if (multiple) {
      if (channelId && !values.includes(channelId)) {
        values = [...values, channelId];
        onchange?.(values);
      }
    } else {
      value = channelId;
      onchange?.(channelId);
    }
    closeList(true);
  }

  function removeChip(channelId: string) {
    values = values.filter((v) => v !== channelId);
    onchange?.(values);
  }

  function move(step: number) {
    if (flat.length === 0) return;
    active = (active + step + flat.length) % flat.length;
    void tick().then(scrollActive);
  }

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
    else if (event.key === 'Home') { event.preventDefault(); active = 0; scrollActive(); }
    else if (event.key === 'End') { event.preventDefault(); active = Math.max(0, flat.length - 1); scrollActive(); }
    else if (event.key === 'Enter') {
      event.preventDefault();
      const target = flat[active];
      if (target) pick(target.id);
    } else if (event.key === 'Escape') {
      // Ne pas laisser Échap fermer aussi une boîte de dialogue parente.
      event.preventDefault();
      event.stopPropagation();
      closeList(true);
    } else if (event.key === 'Tab') closeList();
  }

  function onTriggerKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      void openList();
    }
  }

  function onWindowPointerDown(event: PointerEvent) {
    if (open && root && !root.contains(event.target as Node)) closeList();
  }

  $effect(() => {
    // Une recherche qui change repart de la première ligne.
    void query;
    active = 0;
  });

  const chipItems = $derived(values.map((v) => ({ id: v, channel: byId.get(v) })));
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div bind:this={root} class="relative {multiple ? 'flex flex-wrap items-center justify-end gap-2' : 'inline-block'} {className}">
  {#if multiple}
    {#each chipItems as chip (chip.id)}
      {@const name = chip.channel ? channelDisplayName(chip.channel) : m.lg_unknown_channel()}
      <button
        type="button"
        class="chip"
        {disabled}
        title={m.lgs_ch_remove({ channel: name })}
        aria-label={m.lgs_ch_remove({ channel: name })}
        onclick={() => removeChip(chip.id)}
      >
        <span class="truncate">{name}</span>
        <Papicon icon="X" size={13} />
      </button>
    {/each}
  {/if}

  <button
    bind:this={trigger}
    {id}
    type="button"
    class={multiple ? 'chip chip-add' : 'trigger'}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={open ? listId : undefined}
    aria-label={multiple ? label : `${label} : ${triggerText || m.lgs_ch_none_selected()}`}
    {disabled}
    onclick={() => (open ? closeList() : void openList())}
    onkeydown={onTriggerKeydown}
  >
    {#if multiple}
      <Papicon icon="Plus" size={13} />
      <span>{m.lgs_ch_add()}</span>
    {:else}
      <span class="truncate {selectedChannel ? '' : 'text-on-surface-variant'}">{triggerText || m.lgs_ch_none_selected()}</span>
      <Papicon icon="ChevronDown" size={16} class="shrink-0 text-on-surface-variant" />
    {/if}
  </button>

  {#if open}
    <div class="popup" role="presentation">
      <div class="search">
        <Papicon icon="Search" size={15} class="shrink-0 text-on-surface-variant" />
        <input
          bind:this={searchInput}
          bind:value={query}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={flat.length ? optionDomId(active) : undefined}
          aria-autocomplete="list"
          aria-label={m.lgs_ch_search()}
          placeholder={m.lgs_ch_search()}
          autocomplete="off"
          spellcheck="false"
          onkeydown={onSearchKeydown}
        />
      </div>

      <div bind:this={listEl} id={listId} class="list" role="listbox" aria-label={label} aria-multiselectable={multiple || undefined}>
        {#if showNone}
          <button
            type="button"
            id={optionDomId(0)}
            role="option"
            tabindex="-1"
            aria-selected={!value}
            class="option {active === 0 ? 'is-active' : ''}"
            onpointerdown={(e) => e.preventDefault()}
            onclick={() => pick('')}
          >
            <span class="flex-1 font-semibold">{noneLabel}</span>
            {#if noneHint}<span class="text-xs text-on-surface-variant">{noneHint}</span>{/if}
            <span class="tick" aria-hidden="true">{!value ? '✓' : ''}</span>
          </button>
          <div class="my-1.5 h-px bg-outline-variant" role="separator"></div>
        {/if}

        {#each groups as group (group.key)}
          <div role="group" aria-label={group.title || undefined}>
            {#if group.title}
              <div class="group-title" aria-hidden="true">{group.title}</div>
            {/if}
            {#each group.items as channel (channel.id)}
              {@const index = flat.findIndex((o) => o.id === channel.id)}
              {@const selected = multiple ? false : channel.id === value}
              <button
                type="button"
                id={optionDomId(index)}
                role="option"
                tabindex="-1"
                aria-selected={selected}
                class="option {active === index ? 'is-active' : ''} {selected ? 'is-selected' : ''}"
                onpointerdown={(e) => e.preventDefault()}
                onclick={() => pick(channel.id)}
              >
                <span class="w-3 text-on-surface-variant" aria-hidden="true">{channelGlyph(channel.type)}</span>
                <span class="flex-1 truncate">{channel.name}</span>
                <span class="tick" aria-hidden="true">{selected ? '✓' : ''}</span>
              </button>
            {/each}
          </div>
        {/each}

        {#if flat.length === 0}
          <p class="px-4 py-4 text-center text-sm text-on-surface-variant" role="status">{m.lgs_ch_empty()}</p>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    width: 100%;
    min-width: 12.5rem;
    height: 2.25rem;
    padding: 0 0.75rem 0 0.875rem;
    border-radius: 0.75rem;
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface-container);
    color: var(--color-on-surface);
    font-size: 0.875rem;
    font-weight: 500;
    text-align: left;
  }
  .trigger:disabled,
  .chip:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .trigger:focus-visible,
  .chip:focus-visible,
  .search input:focus-visible,
  .option:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    max-width: 14rem;
    height: 1.875rem;
    padding: 0 0.625rem 0 0.75rem;
    border-radius: 999px;
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface-container);
    color: var(--color-on-surface);
    font-size: 0.8125rem;
    font-weight: 500;
  }
  .chip-add {
    padding: 0 0.75rem;
    color: var(--color-on-surface-variant);
  }
  .popup {
    position: absolute;
    z-index: 30;
    top: 100%;
    right: 0;
    margin-top: 0.375rem;
    width: min(20rem, calc(100vw - 2rem));
    display: flex;
    flex-direction: column;
    max-height: 22rem;
    border-radius: 1rem;
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface);
    box-shadow: 0 18px 44px -12px rgb(0 0 0 / 0.3);
    overflow: hidden;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0.5rem 0.5rem 0.25rem;
    padding: 0 0.625rem;
    height: 2.25rem;
    border-radius: 0.75rem;
    background: var(--color-surface-container);
  }
  .search input {
    flex: 1;
    min-width: 0;
    height: 2.125rem;
    border: 0;
    background: transparent;
    color: var(--color-on-surface);
    font-size: 0.875rem;
    outline-offset: 6px;
  }
  .list {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 0.25rem 0.5rem 0.5rem;
  }
  .group-title {
    padding: 0.625rem 0.625rem 0.25rem;
    font-size: 0.6875rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    font-variant-caps: all-small-caps;
    color: var(--color-on-surface-variant);
  }
  .option {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    padding: 0.5rem 0.625rem;
    border-radius: 0.625rem;
    font-size: 0.875rem;
    text-align: left;
    color: var(--color-on-surface);
  }
  .option.is-active {
    background: var(--color-surface-container);
  }
  .option.is-selected {
    font-weight: 600;
  }
  .tick {
    width: 1rem;
    text-align: right;
    font-weight: 800;
    color: var(--color-primary);
  }
  @media (prefers-reduced-motion: no-preference) {
    .popup {
      animation: channel-select-pop 0.14s ease;
    }
  }
  @keyframes channel-select-pop {
    from { opacity: 0; transform: translateY(-4px); }
    to { opacity: 1; transform: none; }
  }
</style>
