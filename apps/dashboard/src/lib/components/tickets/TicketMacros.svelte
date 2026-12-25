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
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import LibraryToolbar from './library/LibraryToolbar.svelte';
  import LibraryGrid from './library/LibraryGrid.svelte';
  import LibraryCard from './library/LibraryCard.svelte';
  import DiscordScope from '../discord/DiscordScope.svelte';
  import { Button } from '../ui';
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

  // ── Présentation ──────────────────────────────────────────────────────────
  const CATEGORY_TONES = [
    'bg-primary/10 text-primary',
    'bg-sky-500/10 text-sky-800 dark:text-sky-300',
    'bg-purple-500/10 text-purple-800 dark:text-purple-300',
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

<div class="space-y-4">
  <LibraryToolbar
    bind:query
    bind:category
    {categories}
    searchLabel={m.tkm2_search_aria()}
    searchPlaceholder={m.tkm2_search_ph()}
    clearLabel={m.tkm2_clear()}
    categoryLabel={m.tmac_category()}
    allLabel={m.tkm2_cat_all()}
    onenter={() => visible[0] && openEdit(visible[0])}
  >
    {#snippet actions()}
      <Button variant="secondary" icon="pencil" onclick={() => (signatureOpen = true)}>{m.tmac_sig_title()}</Button>
      <Button variant="primary" icon="plus" onclick={openNew}>{m.tmac_new()}</Button>
    {/snippet}
  </LibraryToolbar>

  <LibraryGrid
    {loading}
    total={macros.length}
    shown={visible.length}
    emptyIcon="zap"
    emptyTitle={m.tmac_empty_title()}
    emptyDescription={m.tmac_empty_desc()}
    newLabel={m.tmac_new()}
    onnew={openNew}
    noResultTitle={m.tkm2_no_result({ query: query.trim() || category })}
    noResultDescription={m.tkm2_no_result_desc()}
    resetLabel={m.tkm2_reset()}
    onreset={() => { query = ''; category = ''; }}
  >
    {#each visible as macro (macro.id)}
      <LibraryCard
        enabled={macro.enabled}
        title={macro.name}
        preview={macro.content}
        chips={actionChips(macro)}
        usageLabel={macro.usageCount === 1 ? m.tmac_uses_one() : m.tmac_uses_many({ count: macro.usageCount || 0 })}
        usageRatio={(macro.usageCount || 0) / maxUsage}
        toggleLabel={m.tkm2_toggle({ name: macro.name })}
        editLabel={m.common_edit()}
        duplicateLabel={m.tkm2_duplicate()}
        deleteLabel={m.common_delete()}
        ontoggle={(v) => toggleEnabled(macro, v)}
        onedit={() => openEdit(macro)}
        onduplicate={() => duplicate(macro)}
        ondelete={() => deleteMacro(macro)}
      >
        {#snippet icon()}
          {#if macro.emoji}<EmojiText value={macro.emoji} size="1.4rem" />{:else}<Papicon icon="zap" size={18} class="text-on-surface-variant" />{/if}
        {/snippet}
        {#snippet badges()}
          {#if macro.category}
            <span class="rounded-full px-2 py-0.5 text-2xs font-semibold {categoryTone(macro.category)}">{macro.category}</span>
          {/if}
          {#if macro.autoSendOnOpen}
            <span class="rounded-full bg-sky-500/10 px-2 py-0.5 text-2xs font-semibold text-sky-800 dark:text-sky-300">{m.tmac_auto()}</span>
          {/if}
        {/snippet}
      </LibraryCard>
    {/each}
  </LibraryGrid>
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
