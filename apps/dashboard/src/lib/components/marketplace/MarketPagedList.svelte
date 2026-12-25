<script lang="ts" generics="Row extends { id: string }">
  import type { Snippet } from 'svelte';
  import type { MarketPage } from '../../marketplace/marketPage.svelte';
  import { m } from '../../i18n';
  import { Button } from '../ui';
  import EmptyState from '../EmptyState.svelte';
  import FormInput from '../FormInput.svelte';
  import Skeleton from '../Skeleton.svelte';

  const { list, emptyTitle, emptyDescription, listClass, filters, row }: {
    list: MarketPage<Row>;
    emptyTitle: string;
    emptyDescription: string;
    listClass: string;
    filters?: Snippet;
    row: Snippet<[Row]>;
  } = $props();
</script>

<div class="space-y-4">
  <div class="flex flex-col lg:flex-row lg:items-center gap-3">
    <div class="flex-1 min-w-0">
      <FormInput
        type="search"
        icon="search"
        bind:value={list.search}
        placeholder={m.mar_search_placeholder()}
        ariaLabel={m.mar_search_placeholder()}
        oninput={() => list.searchSoon()}
      />
    </div>
    {@render filters?.()}
  </div>

  {#if list.failed}
    <EmptyState icon="alert-triangle" title={m.mar_load_error()} actionLabel={m.common_retry()} onAction={() => void list.load(list.page)} />
  {:else if list.loading && list.rows.length === 0}
    <Skeleton height="240px" />
  {:else if list.rows.length === 0}
    {#if list.search.trim()}
      <EmptyState icon="search" title={m.mar_no_match()} reason="nothing-matches" />
    {:else}
      <EmptyState icon="shopping-bag" title={emptyTitle} description={emptyDescription} reason="instruction" />
    {/if}
  {:else}
    <div class={listClass} aria-busy={list.loading}>
      {#each list.rows as entry (entry.id)}
        {@render row(entry)}
      {/each}
    </div>
  {/if}

  {#if !list.failed && list.pageCount > 1}
    <nav class="flex items-center justify-between gap-3" aria-label={m.mar_pages()}>
      <Button size="sm" icon="chevron-left" disabled={list.page === 0 || list.loading} onclick={() => void list.load(list.page - 1)}>{m.mar_previous()}</Button>
      <span class="text-xs text-on-surface-variant">{m.mar_page_of({ page: list.page + 1, count: list.pageCount })}</span>
      <Button size="sm" iconRight="chevron-right" disabled={list.page >= list.pageCount - 1 || list.loading} onclick={() => void list.load(list.page + 1)}>{m.common_next()}</Button>
    </nav>
  {/if}
</div>
