<!-- Messages d'un membre, cherchés sur Discord dans les salons que le lecteur peut lire. -->
<script lang="ts">
  import { Button, EmptyState, Field, SectionCard } from '../ui';
  import { fetchMemberMessages, type MemberMessageHit } from '../../api/memberProfile';
  import { m, dateLocale } from '../../i18n';

  const { userId }: { userId: string } = $props();

  let query = $state('');
  /** Texte de la recherche affichée : « Afficher plus » ne suit pas la saisie en cours. */
  let searched = '';
  let results = $state<MemberMessageHit[]>([]);
  let nextOffset = $state<number | null>(null);
  let indexing = $state(false);
  let loading = $state(false);
  let done = $state(false);
  let error = $state('');

  async function search(offset: number) {
    loading = true;
    error = '';
    if (offset === 0) {
      searched = query.trim();
      results = [];
      nextOffset = null;
      done = false;
    }
    try {
      const res = await fetchMemberMessages(userId, searched, offset);
      if (!res) return;
      indexing = res.indexing;
      if (res.indexing) return;
      results = [...results, ...res.results.filter((hit) => !results.some((known) => known.id === hit.id))];
      nextOffset = res.nextOffset;
      done = true;
    } catch (err) {
      error = err instanceof Error ? err.message : m.mp_load_error();
    } finally {
      loading = false;
    }
  }

  const formatTime = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
</script>

<SectionCard title={m.mp_search_title()} description={m.mp_search_desc()} flush>
  <form class="px-5 py-3 border-b border-outline-variant flex flex-wrap items-end gap-2" onsubmit={(e) => { e.preventDefault(); void search(0); }}>
    <Field label={m.mp_search_placeholder()} class="flex-1 min-w-48">
      {#snippet children(id)}
        <input {id} class="input" type="search" maxlength="1024" bind:value={query} />
      {/snippet}
    </Field>
    <Button type="submit" variant="primary" icon="search" {loading}>{m.mp_search_button()}</Button>
  </form>

  <div aria-live="polite">
    {#if error}
      <p class="px-5 py-4 text-body-sm text-error">{error}</p>
    {:else if indexing}
      <p class="px-5 py-4 text-body-sm text-on-surface-variant">{m.mp_search_indexing()}</p>
    {:else if done && results.length === 0 && nextOffset === null}
      <EmptyState icon="message-square" title={m.mp_search_empty()} reason="nothing-matches" />
    {/if}
  </div>

  {#if results.length > 0}
    <ul class="divide-y divide-outline-variant">
      {#each results as hit (hit.id)}
        <li class="px-5 py-3">
          <div class="flex flex-wrap items-baseline justify-between gap-x-3 text-2xs text-on-surface-variant">
            <span>#{hit.channelName} · <time datetime={hit.createdAt}>{formatTime(hit.createdAt)}</time></span>
            <a class="text-primary hover:underline" href={hit.url} target="_blank" rel="noopener noreferrer">{m.mp_search_open()}</a>
          </div>
          <p class="text-body-sm text-on-surface whitespace-pre-line wrap-break-word mt-1">{hit.content || m.mp_search_no_text()}</p>
          {#if hit.attachments > 0}<p class="text-2xs text-on-surface-variant mt-0.5">{m.mp_search_attachments({ count: hit.attachments })}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if nextOffset !== null}
    <div class="p-3 flex justify-center border-t border-outline-variant">
      <Button size="sm" variant="ghost" {loading} onclick={() => search(nextOffset!)}>{m.mp_load_more()}</Button>
    </div>
  {/if}
</SectionCard>
