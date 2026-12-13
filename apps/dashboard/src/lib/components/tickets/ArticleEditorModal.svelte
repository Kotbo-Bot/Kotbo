<!--
  Création et modification d'un article de la base de connaissances :
  formulaire à gauche, rendu Discord en direct à droite. L'enregistrement reste
  dans TicketArticles, qui connaît l'API.
-->
<script lang="ts" module>
  export type TicketArticle = {
    id: string;
    title: string;
    category: string | null;
    content: string;
    keywords: string[];
    ticketTypeIds: string[];
    enabled: boolean;
    position: number;
    suggestedCount: number;
    resolvedCount: number;
    postedCount: number;
  };

  /** Même borne que le bot : au-delà, le texte ne tiendrait pas dans un encart Discord. */
  export const ARTICLE_MAX_LENGTH = 3500;
</script>

<script lang="ts">
  import { Message, type MessageView } from '@arcscord/discord-ui-svelte';
  import { m } from '../../i18n';
  import Modal from '../Modal.svelte';
  import FormInput from '../FormInput.svelte';
  import FormTextarea from '../FormTextarea.svelte';
  import MultiSelect from '../MultiSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import DiscordScope from '../discord/DiscordScope.svelte';
  import { Button } from '../ui';

  let {
    open = $bindable(false),
    article = null,
    ticketTypes = [],
    saving = false,
    onsave,
  }: {
    open?: boolean;
    /** `null` : création. */
    article?: TicketArticle | null;
    ticketTypes?: Array<{ id: string; label: string }>;
    saving?: boolean;
    onsave: (body: Record<string, unknown>) => void;
  } = $props();

  const blank = () => ({ title: '', category: '', content: '', enabled: true, ticketTypeIds: [] as string[] });
  let form = $state(blank());
  /** Saisie libre des mots-clés, convertie en tableau à l'enregistrement. */
  let keywords = $state('');
  let error = $state('');

  $effect(() => {
    if (!open) return;
    error = '';
    if (article) {
      form = { title: article.title, category: article.category || '', content: article.content, enabled: article.enabled, ticketTypeIds: [...article.ticketTypeIds] };
      keywords = article.keywords.join(', ');
    } else {
      form = blank();
      keywords = '';
    }
  });

  function submit() {
    if (!form.title.trim() || !form.content.trim()) {
      error = m.kbl_err_required();
      return;
    }
    if (form.content.length > ARTICLE_MAX_LENGTH) {
      error = m.kbl_err_too_long({ max: ARTICLE_MAX_LENGTH });
      return;
    }
    error = '';
    onsave({
      ...form,
      category: form.category.trim() || null,
      keywords: keywords.split(',').map((k) => k.trim()).filter(Boolean),
    });
  }

  const message = $derived<MessageView>({
    id: 'article-preview',
    author: { id: 'kotbo', displayName: 'Kotbo', avatarUrl: '/favicon.svg', bot: true },
    timestamp: new Date().toISOString(),
    body: { kind: 'markdown', content: `**${form.title || m.kbl_f_title()}**\n\n${form.content || ' '}` },
  });
</script>

<Modal bind:open title={article ? m.kbl_edit_title() : m.kbl_new()} subtitle={m.kbl_modal_subtitle()} size="xl" closeOnBackdropClick={!saving}>
  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
    <div class="min-w-0 space-y-6">
      <section class="space-y-3" aria-labelledby="article-sec-content">
        <h4 id="article-sec-content" class="text-body-sm font-semibold text-on-surface">{m.kbl_section_article()}</h4>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.6fr)]">
          <label class="block">
            <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.kbl_f_title()}</span>
            <FormInput type="text" bind:value={form.title} placeholder={m.kbl_f_title_ph()} className="w-full" />
          </label>
          <label class="block">
            <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.kbl_f_category()}</span>
            <FormInput type="text" bind:value={form.category} placeholder={m.kbl_f_category_ph()} className="w-full" />
          </label>
        </div>
        <div>
          <div class="mb-1.5 flex items-center justify-between gap-2">
            <label for="article-content" class="text-xs font-semibold text-on-surface-variant">{m.kbl_f_content()}</label>
            <span class="text-2xs tabular-nums {form.content.length > ARTICLE_MAX_LENGTH ? 'text-error' : 'text-on-surface-variant'}">
              {m.tkm2_count({ count: form.content.length, max: ARTICLE_MAX_LENGTH })}
            </span>
          </div>
          <FormTextarea id="article-content" bind:value={form.content} rows={8} placeholder={m.kbl_f_content_ph()} className="w-full" />
        </div>
      </section>

      <section class="space-y-3" aria-labelledby="article-sec-when">
        <h4 id="article-sec-when" class="text-body-sm font-semibold text-on-surface">{m.tkm2_section_when()}</h4>
        <label class="block">
          <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.kbl_f_keywords()}</span>
          <FormInput type="text" bind:value={keywords} placeholder={m.kbl_f_keywords_ph()} className="w-full" />
          <span class="mt-1 block text-2xs text-on-surface-variant">{m.kbl_f_keywords_hint()}</span>
        </label>
        <div>
          <span class="mb-1.5 block text-xs font-semibold text-on-surface-variant">{m.tmac_types()}</span>
          <MultiSelect bind:values={form.ticketTypeIds} options={ticketTypes.map((t) => ({ id: t.id, name: t.label }))} placeholder={m.tmac_types_ph()} />
        </div>
      </section>

      <section aria-labelledby="article-sec-options">
        <h4 id="article-sec-options" class="mb-2 text-body-sm font-semibold text-on-surface">{m.tkm2_section_options()}</h4>
        <div class="flex items-center justify-between gap-4 rounded-xl p-2.5">
          <p class="text-body-sm font-semibold text-on-surface">{m.kbl_f_enabled()}</p>
          <ToggleSwitch checked={form.enabled} onToggle={(v) => (form.enabled = v)} ariaLabel={m.kbl_f_enabled()} />
        </div>
      </section>
    </div>

    <aside class="min-w-0 lg:sticky lg:top-0 lg:self-start" aria-label={m.tkm2_preview()}>
      <h4 class="mb-2 text-body-sm font-semibold text-on-surface">{m.tkm2_preview()}</h4>
      <div class="overflow-hidden rounded-xl border border-outline-variant">
        <DiscordScope class="macro-preview"><Message {message} /></DiscordScope>
      </div>
    </aside>
  </div>

  {#if error}
    <p class="mt-4 text-xs text-error" role="alert">{error}</p>
  {/if}

  {#snippet footer()}
    <Button variant="ghost" disabled={saving} onclick={() => (open = false)}>{m.common_cancel()}</Button>
    <Button variant="primary" loading={saving} onclick={submit}>{saving ? m.tmac_saving() : m.common_save()}</Button>
  {/snippet}
</Modal>
