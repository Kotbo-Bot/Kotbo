<!--
  Base de connaissances du support : articles que le staff poste avec /kb et que
  le bot propose au membre avant l'ouverture d'un ticket. Même présentation que
  les réponses types (composants de `library/`).
-->
<script lang="ts">
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { dashboardFetch } from '../../api';
  import { errorMessage } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import { Button } from '../ui';
  import LibraryToolbar from './library/LibraryToolbar.svelte';
  import LibraryGrid from './library/LibraryGrid.svelte';
  import LibraryCard from './library/LibraryCard.svelte';
  import ArticleEditorModal, { type TicketArticle } from './ArticleEditorModal.svelte';

  const {
    refreshToken = 0,
    ticketTypes = [],
  }: {
    refreshToken?: number;
    ticketTypes?: Array<{ id: string; label: string }>;
  } = $props();

  let articles = $state<TicketArticle[]>([]);
  let loading = $state(false);
  let saving = $state(false);
  let editorOpen = $state(false);
  /** `null` = création. */
  let editing = $state<TicketArticle | null>(null);
  let query = $state('');
  let category = $state('');

  async function load() {
    if (!authStore.selectedGuildId) return;
    loading = true;
    try {
      const res = await dashboardFetch('/tickets/articles');
      if (!res.ok) throw new Error(m.kbl_err_load());
      articles = (await res.json()).articles || [];
    } catch (err) {
      toast.error(errorMessage(err) || m.kbl_err_load());
    } finally {
      loading = false;
    }
  }

  const categories = $derived([...new Set(articles.map((a) => a.category).filter((c): c is string => !!c))].sort());
  $effect(() => {
    if (category && !categories.includes(category)) category = '';
  });

  const visible = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return articles.filter((a) => {
      if (category && a.category !== category) return false;
      return !q || [a.title, a.category ?? '', a.content, ...a.keywords].some((s) => s.toLowerCase().includes(q));
    });
  });

  /** Les articles se jugent à ce qu'ils évitent : la jauge suit le nombre de membres aidés, à défaut les envois du staff. */
  const score = (a: TicketArticle) => a.resolvedCount + a.postedCount;
  const maxScore = $derived(Math.max(1, ...articles.map(score)));

  function usageLabel(a: TicketArticle): string {
    return m.kbl_stats({ suggested: a.suggestedCount, solved: a.resolvedCount, posted: a.postedCount });
  }

  /** Corps complet : l'API valide titre et contenu à chaque requête. */
  const bodyOf = (a: TicketArticle, patch: Record<string, unknown> = {}) => ({
    title: a.title, category: a.category, content: a.content, keywords: a.keywords,
    ticketTypeIds: a.ticketTypeIds, enabled: a.enabled, position: a.position, ...patch,
  });

  async function send(path: string, method: 'POST' | 'PATCH', payload: Record<string, unknown>) {
    const res = await dashboardFetch(path, { method, payload });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || m.kbl_err_save());
  }

  function openNew() { editing = null; editorOpen = true; }
  function openEdit(a: TicketArticle) { editing = a; editorOpen = true; }

  async function save(body: Record<string, unknown>) {
    if (saving) return;
    saving = true;
    try {
      await send(editing ? `/tickets/articles/${editing.id}` : '/tickets/articles', editing ? 'PATCH' : 'POST', body);
      toast.success(editing ? m.kbl_updated() : m.kbl_created());
      editorOpen = false;
      await load();
    } catch (err) {
      toast.error(errorMessage(err) || m.kbl_err_save());
    } finally {
      saving = false;
    }
  }

  async function toggle(a: TicketArticle, enabled: boolean) {
    const previous = a.enabled;
    a.enabled = enabled; // optimiste : l'interrupteur répond tout de suite
    try {
      await send(`/tickets/articles/${a.id}`, 'PATCH', bodyOf(a, { enabled }));
    } catch (err) {
      a.enabled = previous;
      toast.error(errorMessage(err) || m.kbl_err_save());
    }
  }

  async function duplicate(a: TicketArticle) {
    try {
      await send('/tickets/articles', 'POST', bodyOf(a, { title: m.tkm2_copy_name({ name: a.title }).slice(0, 100) }));
      toast.success(m.kbl_duplicated());
      await load();
    } catch (err) {
      toast.error(errorMessage(err) || m.kbl_err_save());
    }
  }

  async function remove(a: TicketArticle) {
    const confirmed = await confirmDialog.ask({
      title: m.kbl_delete_title(),
      description: m.kbl_delete_desc({ name: a.title }),
      confirmLabel: m.common_delete(),
      variant: 'danger',
    });
    if (!confirmed) return;
    try {
      const res = await dashboardFetch(`/tickets/articles/${a.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(m.kbl_err_delete());
      toast.success(m.kbl_deleted());
      await load();
    } catch (err) {
      toast.error(errorMessage(err) || m.kbl_err_delete());
    }
  }

  $effect(() => {
    void refreshToken;
    void load();
  });
</script>

<div class="space-y-4">
  <LibraryToolbar
    bind:query
    bind:category
    {categories}
    searchLabel={m.kbl_search_aria()}
    searchPlaceholder={m.kbl_search_ph()}
    clearLabel={m.tkm2_clear()}
    categoryLabel={m.tmac_category()}
    allLabel={m.tkm2_cat_all()}
    onenter={() => visible[0] && openEdit(visible[0])}
  >
    {#snippet actions()}
      <Button variant="primary" icon="plus" onclick={openNew}>{m.kbl_new()}</Button>
    {/snippet}
  </LibraryToolbar>

  <LibraryGrid
    {loading}
    total={articles.length}
    shown={visible.length}
    emptyIcon="file-text"
    emptyTitle={m.kbl_empty_title()}
    emptyDescription={m.kbl_empty_desc()}
    newLabel={m.kbl_new()}
    onnew={openNew}
    noResultTitle={m.tkm2_no_result({ query: query.trim() || category })}
    noResultDescription={m.tkm2_no_result_desc()}
    resetLabel={m.tkm2_reset()}
    onreset={() => { query = ''; category = ''; }}
  >
    {#each visible as article (article.id)}
      <LibraryCard
        enabled={article.enabled}
        title={article.title}
        preview={article.content}
        chips={article.keywords.slice(0, 4)}
        usageLabel={usageLabel(article)}
        usageRatio={score(article) / maxScore}
        toggleLabel={m.tkm2_toggle({ name: article.title })}
        editLabel={m.common_edit()}
        duplicateLabel={m.tkm2_duplicate()}
        deleteLabel={m.common_delete()}
        ontoggle={(v) => toggle(article, v)}
        onedit={() => openEdit(article)}
        onduplicate={() => duplicate(article)}
        ondelete={() => remove(article)}
      >
        {#snippet icon()}<Papicon icon="file-text" size={18} class="text-on-surface-variant" />{/snippet}
        {#snippet badges()}
          {#if article.category}
            <span class="rounded-full bg-primary/10 px-2 py-0.5 text-2xs font-semibold text-primary">{article.category}</span>
          {/if}
        {/snippet}
      </LibraryCard>
    {/each}
  </LibraryGrid>
</div>

<ArticleEditorModal bind:open={editorOpen} article={editing} {ticketTypes} {saving} onsave={save} />
