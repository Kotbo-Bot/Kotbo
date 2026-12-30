<!-- Mots les plus bloqués par l'AutoMod sur 30 jours, avec autorisation en un clic. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import Skeleton from '../Skeleton.svelte';
  import { SectionCard } from '../ui';
  import Button from '../ui/Button.svelte';
  import { fmtNumber } from '../analytics/analyticsFormat';
  import { m } from '../../i18n';
  import { fetchAutomodBlockedWords, type AllowListKey, type BlockedWord } from '../../api';

  let { lists, canAllow, onallow }: {
    lists: Record<AllowListKey, string[]>;
    canAllow: boolean;
    onallow: (list: AllowListKey, word: string) => Promise<void>;
  } = $props();

  /** Limite Discord d'une liste d'autorisation. */
  const ALLOW_LIMIT = 100;

  let words = $state<BlockedWord[] | null>(null);
  let failed = $state(false);
  let pending = $state(false);

  onMount(async () => {
    try {
      words = (await fetchAutomodBlockedWords())?.words ?? null;
      failed = words === null;
    } catch {
      failed = true;
    }
  });

  async function allow(list: AllowListKey, word: string) {
    pending = true;
    try {
      await onallow(list, word);
    } finally {
      pending = false;
    }
  }
</script>

<SectionCard title={m.dam_words_title()} flush>
  <p class="px-4 py-3 text-body-sm text-on-surface-variant">{m.dam_words_desc()}</p>
  {#if failed}
    <p class="px-4 pb-4 text-body-sm text-error" role="alert">{m.dam_error()}</p>
  {:else if !words}
    <Skeleton class="h-32 w-full" />
  {:else if words.length === 0}
    <p class="px-4 pb-4 text-body-sm text-on-surface-variant">{m.dam_words_empty()}</p>
  {:else}
    <div class="overflow-x-auto">
      <table class="w-full text-left text-sm" aria-label={m.dam_words_title()}>
        <thead class="text-xs uppercase text-on-surface-variant">
          <tr>
            <th scope="col" class="px-4 py-3">{m.dam_words_col_word()}</th>
            <th scope="col" class="px-4 py-3">{m.dam_col_rule()}</th>
            <th scope="col" class="px-4 py-3">{m.dam_words_col_count()}</th>
            <th scope="col" class="px-4 py-3"><span class="sr-only">{m.dam_col_action()}</span></th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant">
          {#each words as row (`${row.ruleName}:${row.word}`)}
            <tr>
              <td class="px-4 py-3 font-mono break-all">{row.word}</td>
              <td class="px-4 py-3">{row.ruleName}</td>
              <td class="px-4 py-3 tabular-nums">{fmtNumber(row.count)}</td>
              <td class="px-4 py-3 text-right whitespace-nowrap">
                {#if row.allowList}
                  {#if lists[row.allowList].includes(row.word)}
                    <span class="text-on-surface-variant">{m.dam_words_allowed()}</span>
                  {:else if lists[row.allowList].length >= ALLOW_LIMIT}
                    <span class="text-on-surface-variant">{m.dam_words_full()}</span>
                  {:else}
                    <Button size="sm" variant="ghost" disabled={!canAllow || pending}
                      aria-label={m.dam_words_allow_named({ word: row.word })}
                      onclick={() => allow(row.allowList!, row.word)}>{m.dam_words_allow()}</Button>
                  {/if}
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</SectionCard>
