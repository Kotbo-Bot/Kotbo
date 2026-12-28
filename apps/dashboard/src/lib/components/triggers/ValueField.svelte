<script lang="ts">
  import AiAssist from '../AiAssist.svelte';
  import FormColorPicker from '../FormColorPicker.svelte';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import RoleFilterField from './RoleFilterField.svelte';
  import { tokensOfType, type ContextToken, type FieldKind, type ValueRef } from '@kotbo/shared';

  /**
   * Un trou dans une phrase.
   *
   * Toute la charge d'intuitivité de l'éditeur se joue ici : le contrôle
   * affiché découle de la nature du champ, jamais d'un type de port. Sauf pour
   * le texte, aucune saisie n'est libre - on choisit dans une liste, ce qui
   * rend une étape invalide impossible à écrire à la main.
   */
  const {
    kind,
    value,
    triggerType,
    placeholder = '',
    label = '',
    optional = false,
    ai = false,
    roles = [],
    channels = [],
    onChange,
  }: {
    kind: FieldKind;
    value?: ValueRef;
    triggerType: string;
    placeholder?: string;
    /** Nom accessible du champ, souvent le libelle du champ d'action (RGAA 11.1). */
    label?: string;
    optional?: boolean;
    /** Champ qui porte un message : une aide à la rédaction est proposée. */
    ai?: boolean;
    roles?: { id: string; name: string }[];
    channels?: { id: string; name: string }[];
    onChange: (value: ValueRef) => void;
  } = $props();

  let input = $state<HTMLInputElement | null>(null);

  const contextChoices = $derived.by((): ContextToken[] => {
    if (kind === 'member') return tokensOfType(triggerType, 'Member');
    if (kind === 'role') return tokensOfType(triggerType, 'Role');
    if (kind === 'channel') return tokensOfType(triggerType, 'Channel');
    if (kind === 'message') return tokensOfType(triggerType, 'Message');
    return [];
  });

  /** Jetons proposés sous un champ texte, entités brutes exclues. */
  const textTokens = $derived(
    ['String', 'Number', 'Member', 'Channel', 'Role'].flatMap((type) =>
      tokensOfType(triggerType, type as never),
    ),
  );

  /** Valeur du `select`, préfixée pour distinguer contexte et choix fixe. */
  const selected = $derived.by(() => {
    if (!value) return '';
    if (value.from === 'context') return `ctx:${value.path}`;
    if (value.from === 'role') return `lit:${value.roleId}`;
    if (value.from === 'channel') return `lit:${value.channelId}`;
    return '';
  });

  function pick(raw: string): void {
    // Champ facultatif remis à vide (« tout le serveur » pour une variable).
    if (raw === '') {
      onChange({ from: 'context', path: '' });
      return;
    }
    if (raw.startsWith('ctx:')) {
      onChange({ from: 'context', path: raw.slice(4) });
      return;
    }
    const id = raw.slice(4);
    onChange(kind === 'role' ? { from: 'role', roleId: id } : { from: 'channel', channelId: id });
  }

  /** Insère un jeton à l'endroit du curseur plutôt qu'en fin de champ. */
  function insertToken(path: string): void {
    const template = value?.from === 'text' ? value.template : '';
    const at = input?.selectionStart ?? template.length;
    const next = `${template.slice(0, at)}{${path}}${template.slice(at)}`;
    onChange({ from: 'text', template: next });

    requestAnimationFrame(() => {
      input?.focus();
      const caret = at + path.length + 2;
      input?.setSelectionRange(caret, caret);
    });
  }

  const isEmpty = $derived.by(() => {
    if (!value) return true;
    if (value.from === 'text') return value.template.trim() === '';
    if (value.from === 'role') return !value.roleId;
    if (value.from === 'channel') return !value.channelId;
    if (value.from === 'context') return !value.path;
    return false;
  });

  const chipClass = $derived(
    `inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
      isEmpty && !optional
        ? 'bg-warning/10 border-warning/40 text-on-warning-container'
        : 'bg-surface-container-highest border-outline-variant/25 text-on-surface hover:border-primary/40'
    }`,
  );
</script>

{#if kind === 'richtext'}
  <span class="inline-flex flex-col gap-1 align-middle">
    <input aria-label={label || undefined}
      bind:this={input}
      type="text"
      value={value?.from === 'text' ? value.template : ''}
      {placeholder}
      oninput={(event) => onChange({ from: 'text', template: event.currentTarget.value })}
      class="{chipClass} min-w-52 w-full max-w-md focus:outline-none focus:border-primary/60"
    />
    {#if ai}
      <AiAssist
        task="auto_response"
        class="max-w-md"
        context={() => (value?.from === 'text' ? value.template : '')}
        onuse={(text) => onChange({ from: 'text', template: text.replace(/\s*\n+\s*/g, ' ') })}
      />
    {/if}
    {#if textTokens.length > 0}
      <span class="flex flex-wrap items-center gap-1">
        <span class="text-xs text-on-surface-variant">{m.wf_insert()}</span>
        {#each textTokens.slice(0, 8) as token (token.path)}
          <button
            type="button"
            onclick={() => insertToken(token.path)}
            class="px-1.5 py-0.5 rounded-md text-2xs bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-colors"
          >{token.label}</button>
        {/each}
      </span>
    {/if}
  </span>
{:else if kind === 'lines'}
  <textarea aria-label={label || undefined}
    rows="3"
    value={value?.from === 'text' ? value.template : ''}
    {placeholder}
    oninput={(event) => onChange({ from: 'text', template: event.currentTarget.value })}
    class="{chipClass} min-w-52 w-full max-w-md resize-y focus:outline-none focus:border-primary/60"
  ></textarea>
{:else if kind === 'number'}
  <input aria-label={label || undefined}
    type="number"
    value={value?.from === 'number' ? value.value : ''}
    placeholder={placeholder || '0'}
    oninput={(event) => onChange({ from: 'number', value: Number(event.currentTarget.value) })}
    class="{chipClass} w-24 focus:outline-none focus:border-primary/60"
  />
{:else if kind === 'roles'}
  <span class="inline-block min-w-48 align-middle">
    <RoleFilterField
      compact
      emptyLabel={m.wf_choose_role()}
      value={value?.from === 'text' ? value.template.split(',') : []}
      onChange={(ids) => onChange({ from: 'text', template: ids.join(',') })}
    />
  </span>
{:else if kind === 'color'}
  <FormColorPicker compact ariaLabel={label || undefined}
    value={value?.from === 'text' ? value.template : '#5865F2'}
    onchange={(c) => onChange({ from: 'text', template: c })}
  />
{:else}
  <span class="relative inline-flex">
    <select aria-label={label || undefined}
      value={selected}
      onchange={(event) => pick(event.currentTarget.value)}
      class="{chipClass} appearance-none pr-7 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <option value="" disabled={!optional}>
        {optional && placeholder
          ? placeholder
          : kind === 'role' ? m.wf_choose_role() : kind === 'channel' ? m.wf_choose_channel() : kind === 'message' ? m.wf_choose_message() : m.wf_choose_member()}
      </option>

      {#if contextChoices.length > 0}
        <optgroup label={m.wf_from_trigger()}>
          {#each contextChoices as token (token.path)}
            <option value="ctx:{token.path}">{token.label}</option>
          {/each}
        </optgroup>
      {/if}

      {#if kind === 'role' && roles.length > 0}
        <optgroup label={m.wf_server_roles()}>
          {#each roles as role (role.id)}
            <option value="lit:{role.id}">@{role.name}</option>
          {/each}
        </optgroup>
      {/if}

      {#if kind === 'channel' && channels.length > 0}
        <optgroup label={m.wf_server_channels()}>
          {#each channels as channel (channel.id)}
            <option value="lit:{channel.id}">#{channel.name}</option>
          {/each}
        </optgroup>
      {/if}
    </select>
    <Papicon
      icon="ChevronDown"
      size={12}
      class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-variant"
    />
  </span>
{/if}
