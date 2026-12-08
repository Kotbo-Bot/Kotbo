<!--
  Macros du support : réponses pré-écrites que le staff insère depuis un
  ticket, avec leurs actions (type, rôles, satisfaction, fermeture). Onglet
  autonome de la page Tickets : barre d'outils, grille de cartes, éditeur en
  modale (MacroEditorModal) et signature en petite modale.
-->
<script lang="ts">
  import { Message, type MessageView } from '@arcscord/discord-ui-svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { dashboardFetch } from '../../api';
  import { errorMessage } from '@kotbo/shared';
  import { m } from '../../i18n';
  import { bot } from '../../stores/botLocale.svelte';
  import Papicon from '../Papicon.svelte';
  import EmojiText from '../EmojiText.svelte';
  import Modal from '../Modal.svelte';
  import FormTextarea from '../FormTextarea.svelte';
  import FormSelect from '../FormSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import DiscordScope from '../discord/DiscordScope.svelte';
  import { Button, EmptyState } from '../ui';
  import MacroEditorModal, { type TicketMacro } from './MacroEditorModal.svelte';

  const {
    refreshToken = 0,
    ticketTypes = [],
  }: {
    /** Incrémenté par la page pour relire les macros. */
    refreshToken?: number;
    /** Types de tickets de la configuration, pour cibler une macro. */
    ticketTypes?: Array<{ id: string; label: string }>;
  } = $props();

  const discordRoles = $derived(dashboardStore.state.discordRoles || []);

  let macros = $state<TicketMacro[]>([]);
  let loading = $state(false);
  let saving = $state(false);
  let editorOpen = $state(false);
  /** `null` = création. */
  let editing = $state<TicketMacro | null>(null);

  let query = $state('');
  let category = $state('');
  let searchEl = $state<HTMLInputElement | null>(null);

  // ── Chargement ────────────────────────────────────────────────────────────
  async function loadMacros() {
    if (!authStore.selectedGuildId) return;
    loading = true;
    try {
      const res = await dashboardFetch(`/tickets/macros`);
      if (!res.ok) throw new Error(m.tmac_err_load());
      macros = (await res.json()).macros || [];
    } catch (err) {
      toast.error(errorMessage(err) || m.tmac_err_load());
    } finally {
      loading = false;
    }
  }

  // ── Filtres ───────────────────────────────────────────────────────────────
  const categories = $derived([...new Set(macros.map((x) => x.category).filter((c): c is string => !!c))].sort());
  // Une catégorie disparue (dernière macro supprimée) ne doit pas laisser une liste vide filtrée.
  $effect(() => {
    if (category && !categories.includes(category)) category = '';
  });

  const visible = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return macros.filter((x) => {
      if (category && x.category !== category) return false;
      if (!q) return true;
      return [x.name, x.category ?? '', x.content, ...(x.keywords ?? [])].some((s) => s.toLowerCase().includes(q));
    });
  });

  /** « / » met le focus sur la recherche, sauf quand on est déjà en train d'écrire ou qu'une fenêtre est ouverte. */
  function onWindowKeydown(event: KeyboardEvent) {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
    event.preventDefault();
    searchEl?.focus();
  }

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (query) {
        event.stopPropagation();
        query = '';
      } else {
        searchEl?.blur();
      }
    } else if (event.key === 'Enter' && visible[0]) {
      openEdit(visible[0]);
    }
  }

  // ── Présentation ──────────────────────────────────────────────────────────
  const CATEGORY_TONES = [
    'bg-primary/10 text-primary',
    'bg-sky-500/10 text-sky-400',
    'bg-purple-500/10 text-purple-400',
    'bg-warning/10 text-on-warning-container',
    'bg-success/10 text-on-success-container',
    'bg-error/10 text-on-error-container',
  ];

  /** Une couleur stable par catégorie : le même mot garde la même teinte d'une visite à l'autre. */
  function categoryTone(name: string): string {
    let hash = 0;
    for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    return CATEGORY_TONES[hash % CATEGORY_TONES.length];
  }

  const maxUsage = $derived(Math.max(1, ...macros.map((x) => x.usageCount || 0)));

  function actionChips(macro: TicketMacro): string[] {
    const chips: string[] = [];
    if (macro.setTicketTypeId) chips.push(m.tmac_sum_retype());
    if (macro.addRoleId) chips.push(m.tmac_sum_add_role());
    if (macro.removeRoleId) chips.push(m.tmac_sum_remove_role());
    if (macro.requestSatisfaction) chips.push(m.tmac_sum_survey());
    if (macro.closeTicket) chips.push(m.tmac_sum_close());
    return chips;
  }

  // ── Écriture ──────────────────────────────────────────────────────────────
  function openNew() {
    editing = null;
    editorOpen = true;
  }

  function openEdit(macro: TicketMacro) {
    editing = macro;
    editorOpen = true;
  }

  /** Corps complet d'une macro : l'API valide nom et contenu à chaque PATCH, pas seulement à la création. */
  function bodyOf(macro: TicketMacro, patch: Partial<Record<string, unknown>> = {}) {
    return {
      name: macro.name,
      category: macro.category,
      emoji: macro.emoji,
      content: macro.content,
      enabled: macro.enabled,
      position: macro.position,
      ticketTypeIds: macro.ticketTypeIds,
      allowedRoleIds: macro.allowedRoleIds,
      keywords: macro.keywords,
      autoSendOnOpen: macro.autoSendOnOpen,
      setTicketTypeId: macro.setTicketTypeId,
      addRoleId: macro.addRoleId,
      removeRoleId: macro.removeRoleId,
      requestSatisfaction: macro.requestSatisfaction,
      closeTicket: macro.closeTicket,
      ...patch,
    };
  }

  async function send(path: string, method: 'POST' | 'PATCH', payload: Record<string, unknown>): Promise<boolean> {
    const res = await dashboardFetch(path, { method, payload });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || m.tmac_err_save());
    return true;
  }

  async function saveMacro(body: Record<string, unknown>) {
    if (saving) return;
    saving = true;
    try {
      await send(editing ? `/tickets/macros/${editing.id}` : '/tickets/macros', editing ? 'PATCH' : 'POST', body);
      toast.success(editing ? m.tmac_updated() : m.tmac_created());
      editorOpen = false;
      await loadMacros();
    } catch (err) {
      toast.error(errorMessage(err) || m.tmac_err_save());
    } finally {
      saving = false;
    }
  }

  async function toggleEnabled(macro: TicketMacro, enabled: boolean) {
    const previous = macro.enabled;
    macro.enabled = enabled; // optimiste : l'interrupteur répond tout de suite
    try {
      await send(`/tickets/macros/${macro.id}`, 'PATCH', bodyOf(macro, { enabled }));
    } catch (err) {
      macro.enabled = previous;
      toast.error(errorMessage(err) || m.tmac_err_save());
    }
  }

  async function duplicate(macro: TicketMacro) {
    try {
      await send('/tickets/macros', 'POST', bodyOf(macro, { name: m.tkm2_copy_name({ name: macro.name }).slice(0, 100) }));
      toast.success(m.tkm2_duplicated());
      await loadMacros();
    } catch (err) {
      toast.error(errorMessage(err) || m.tmac_err_save());
    }
  }

  async function deleteMacro(macro: TicketMacro) {
    const confirmed = await confirmDialog.ask({
      title: m.tmac_delete_title(),
      description: m.tmac_delete_desc({ name: macro.name }),
      confirmLabel: m.common_delete(),
      variant: 'danger',
    });
    if (!confirmed) return;

    try {
      const res = await dashboardFetch(`/tickets/macros/${macro.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(m.tmac_err_delete());
      toast.success(m.tmac_deleted());
      await loadMacros();
    } catch (err) {
      toast.error(errorMessage(err) || m.tmac_err_delete());
    }
  }

  // ── Signature du staff connecté ───────────────────────────────────────────
  let signature = $state({ content: '', sendAsMe: false });
  let signatureOpen = $state(false);
  let signatureSaving = $state(false);

  async function loadSignature() {
    if (!authStore.selectedGuildId) return;
    const res = await dashboardFetch(`/tickets/signature`).catch(() => null);
    if (res?.ok) signature = await res.json();
  }

  async function saveSignature() {
    if (signatureSaving) return;
    signatureSaving = true;
    try {
      const res = await dashboardFetch(`/tickets/signature`, { method: 'PUT', payload: signature });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || m.tmac_sig_err());
      toast.success(m.tmac_sig_saved());
      signatureOpen = false;
    } catch (err) {
      toast.error(errorMessage(err) || m.tmac_sig_err());
    } finally {
      signatureSaving = false;
    }
  }

  /** Rendu de la signature sous un message, avec le pseudo ou le bot comme auteur selon le choix. */
  const guildName = $derived(authStore.guilds.find((g) => g.id === authStore.selectedGuildId)?.name ?? '');
  const signaturePreview = $derived<MessageView>({
    id: 'signature-preview',
    author: signature.sendAsMe
      ? { id: authStore.user?.id ?? 'me', displayName: authStore.user?.username ?? 'staff', avatarUrl: '/favicon.svg', bot: false }
      : { id: 'kotbo', displayName: 'Kotbo', avatarUrl: '/favicon.svg', bot: true },
    timestamp: new Date().toISOString(),
    body: {
      kind: 'markdown',
      content: (signature.content || ' ')
        .replace('{staff}', `@${authStore.user?.username ?? 'staff'}`)
        .replace('{server}', guildName),
    },
  });

  $effect(() => {
    void refreshToken;
    void loadMacros();
    void loadSignature();
  });
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="space-y-4">
  <!-- Barre d'outils : une recherche, un menu, deux actions. -->
  <div class="flex flex-wrap items-center gap-2.5">
    <label class="relative block min-w-52 flex-1 basis-72">
      <span class="sr-only">{m.tkm2_search_aria()}</span>
      <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
      <input
        bind:this={searchEl}
        bind:value={query}
        type="search"
        class="input w-full macro-search"
        placeholder={m.tkm2_search_ph()}
        aria-keyshortcuts="/"
        onkeydown={onSearchKeydown}
      />
      {#if query}
        <button
          type="button"
          class="absolute inset-y-0 right-2 my-auto flex h-6 w-6 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container hover:text-on-surface"
          aria-label={m.tkm2_clear()}
          onclick={() => { query = ''; searchEl?.focus(); }}
        >
          <Papicon icon="x" size={12} />
        </button>
      {:else}
        <kbd class="kbd-key pointer-events-none absolute inset-y-0 right-3 my-auto hidden h-5 items-center sm:inline-flex" aria-hidden="true">/</kbd>
      {/if}
    </label>

    {#if categories.length > 0}
      <FormSelect ariaLabel={m.tmac_category()} bind:value={category} className="w-auto min-w-44">
        <option value="">{m.tkm2_cat_all()}</option>
        {#each categories as name (name)}<option value={name}>{name}</option>{/each}
      </FormSelect>
    {/if}

    <Button variant="secondary" icon="pencil" onclick={() => (signatureOpen = true)}>{m.tmac_sig_title()}</Button>
    <Button variant="primary" icon="plus" onclick={openNew}>{m.tmac_new()}</Button>
  </div>

  {#if loading && macros.length === 0}
    <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden="true">
      {#each Array(3) as _}
        <div class="h-44 animate-pulse rounded-xl bg-surface-container/40"></div>
      {/each}
    </div>
  {:else if macros.length === 0}
    <EmptyState icon="zap" title={m.tmac_empty_title()} description={m.tmac_empty_desc()} actionLabel={m.tmac_new()} onAction={openNew} />
  {:else if visible.length === 0}
    <EmptyState
      icon="search"
      title={m.tkm2_no_result({ query: query.trim() || category })}
      description={m.tkm2_no_result_desc()}
      actionLabel={m.tkm2_reset()}
      actionIcon="x"
      onAction={() => { query = ''; category = ''; }}
    />
  {:else}
    <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {#each visible as macro (macro.id)}
        {@const chips = actionChips(macro)}
        <article class="macro-card group flex flex-col rounded-xl border border-outline-variant/20 bg-surface-container-low/40 p-4 {macro.enabled ? '' : 'opacity-65'}">
          <div class="flex items-start gap-3">
            <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-container text-xl" aria-hidden="true">
              {#if macro.emoji}<EmojiText value={macro.emoji} size="1.4rem" />{:else}<Papicon icon="zap" size={18} class="text-on-surface-variant" />{/if}
            </span>
            <div class="min-w-0 flex-1">
              <h4 class="truncate text-body-sm font-semibold text-on-surface">{macro.name}</h4>
              <div class="mt-1 flex flex-wrap items-center gap-1.5">
                {#if macro.category}
                  <span class="rounded-full px-2 py-0.5 text-2xs font-semibold {categoryTone(macro.category)}">{macro.category}</span>
                {/if}
                {#if macro.autoSendOnOpen}
                  <span class="rounded-full bg-sky-500/10 px-2 py-0.5 text-2xs font-semibold text-sky-400">{m.tmac_auto()}</span>
                {/if}
              </div>
            </div>
            <ToggleSwitch size="sm" checked={macro.enabled} onToggle={(v) => toggleEnabled(macro, v)} ariaLabel={m.tkm2_toggle({ name: macro.name })} />
          </div>

          <p class="mt-3 line-clamp-3 whitespace-pre-wrap text-xs text-on-surface-variant">{macro.content}</p>

          {#if chips.length}
            <div class="mt-3 flex flex-wrap gap-1.5">
              {#each chips as chip (chip)}
                <span class="rounded-md bg-surface-container px-1.5 py-0.5 text-2xs text-on-surface-variant">{chip}</span>
              {/each}
            </div>
          {/if}

          <div class="mt-auto pt-4">
            <div class="mb-1 flex items-center justify-between text-2xs text-on-surface-variant">
              <span>{macro.usageCount === 1 ? m.tmac_uses_one() : m.tmac_uses_many({ count: macro.usageCount || 0 })}</span>
            </div>
            <div class="h-1 overflow-hidden rounded-full bg-surface-container" role="presentation">
              <div class="usage-bar h-full rounded-full bg-primary/70" style="width: {Math.round(((macro.usageCount || 0) / maxUsage) * 100)}%"></div>
            </div>
            <div class="mt-3 flex items-center gap-1.5">
              <Button size="sm" variant="secondary" icon="pencil" onclick={() => openEdit(macro)}>{m.common_edit()}</Button>
              <Button size="sm" variant="ghost" icon="copy" aria-label={m.tkm2_duplicate()} title={m.tkm2_duplicate()} onclick={() => duplicate(macro)} />
              <Button size="sm" variant="ghost" icon="trash" class="ml-auto text-error" aria-label={m.common_delete()} title={m.common_delete()} onclick={() => deleteMacro(macro)} />
            </div>
          </div>
        </article>
      {/each}
    </div>
  {/if}
</div>

<MacroEditorModal
  bind:open={editorOpen}
  macro={editing}
  {ticketTypes}
  roles={discordRoles}
  signature={signature.content}
  {saving}
  onsave={saveMacro}
/>

<!-- Signature : texte ajouté sous les macros et les réponses de ticket de ce staff. -->
<Modal bind:open={signatureOpen} title={m.tmac_sig_title()} subtitle={m.tmac_sig_desc()} size="md" closeOnBackdropClick={!signatureSaving}>
  <div class="space-y-4">
    <FormTextarea ariaLabel={m.tmac_sig_title()} bind:value={signature.content} rows={3} placeholder={m.bot_ticket_signature_placeholder({ staff: '{staff}', server: '{server}' }, bot())} className="w-full" />
    <div class="flex items-center justify-between gap-3">
      <span class="text-body-sm text-on-surface">{m.tmac_sig_send_as_me()}</span>
      <ToggleSwitch checked={signature.sendAsMe} onToggle={(v) => (signature.sendAsMe = v)} ariaLabel={m.tmac_sig_send_as_me()} />
    </div>
    <div>
      <p class="mb-1.5 text-xs font-semibold text-on-surface-variant">{m.tkm2_sig_render()}</p>
      <div class="overflow-hidden rounded-xl border border-outline-variant">
        <DiscordScope class="macro-preview"><Message message={signaturePreview} /></DiscordScope>
      </div>
    </div>
  </div>
  {#snippet footer()}
    <Button variant="ghost" disabled={signatureSaving} onclick={() => (signatureOpen = false)}>{m.common_cancel()}</Button>
    <Button variant="primary" loading={signatureSaving} onclick={saveSignature}>{signatureSaving ? m.tmac_saving() : m.common_save()}</Button>
  {/snippet}
</Modal>

<style>
  /* `.input` fixe son propre retrait gauche : sans cette règle, plus précise, le texte passait sous la loupe. */
  .macro-search {
    padding-left: 2.5rem;
    padding-right: 2.75rem;
    border-radius: 9999px;
  }
  .macro-card {
    transition: border-color 150ms ease, background-color 150ms ease, opacity 150ms ease;
    animation: macro-in 220ms ease both;
  }
  .macro-card:hover {
    border-color: var(--outline);
  }
  .usage-bar {
    transition: width 300ms ease;
  }
  @keyframes macro-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .macro-card,
    .usage-bar {
      transition: none;
      animation: none;
    }
  }
</style>
