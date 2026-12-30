<script lang="ts">
  /** Derniers pseudos remplaces, avec le retour en arriere. */
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import { m, dateLocale } from '../../i18n';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { fetchNicknameRenames, restoreNickname, type NicknameRename } from '../../api';

  const { version, onRestored }: {
    /** Change quand la liste doit etre relue. */
    version: number;
    onRestored: () => void;
  } = $props();

  let renames = $state<NicknameRename[]>([]);
  let keptDays = $state(90);
  let loaded = $state(false);
  let error = $state('');
  let restoring = $state<string | null>(null);

  $effect(() => {
    void version;
    void load();
  });

  async function load() {
    try {
      const result = await fetchNicknameRenames();
      renames = result?.renames ?? [];
      keptDays = result?.keptDays ?? keptDays;
      error = '';
    } catch (err) {
      error = err instanceof Error ? err.message : m.nm_error_load();
    } finally {
      loaded = true;
    }
  }

  async function restore(rename: NicknameRename) {
    const confirmed = await confirmDialog.ask({
      title: m.nm_restore_title({ name: rename.originalName }),
      description: m.nm_restore_desc(),
      confirmLabel: m.nm_restore(),
    });
    if (!confirmed) return;
    restoring = rename.id;
    try {
      const result = await restoreNickname(rename.id);
      toast.success(result?.authorized ? m.nm_restored_authorized() : m.nm_restored());
      onRestored();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.nm_error_api());
    } finally {
      restoring = null;
    }
  }

  const when = (iso: string) =>
    new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
</script>

<section class="bg-surface-container-low/40 rounded-xl border border-outline-variant/30 p-8 flex flex-col gap-6">
  <div class="flex flex-col gap-1">
    <h2 class="text-base font-semibold tracking-tight text-on-surface">{m.nm_history_title()}</h2>
    <p class="text-sm text-on-surface-variant">{m.nm_history_desc({ days: keptDays })}</p>
  </div>

  {#if error}
    <Callout variant="warning">{error}</Callout>
  {:else if loaded && renames.length === 0}
    <p class="p-6 rounded-lg bg-surface-container/10 border border-dashed border-outline-variant/20 text-center text-xs text-on-surface-variant">
      {m.nm_history_empty()}
    </p>
  {:else}
    <ul class="divide-y divide-outline-variant/20 max-h-96 overflow-y-auto rounded-xl border border-outline-variant/30">
      {#each renames as rename (rename.id)}
        <li class="flex flex-wrap items-center gap-3 px-4 py-3">
          <div class="min-w-0 flex-1">
            <UserDisplay userId={rename.userId} name={rename.originalName} size="sm" handle tag={false} />
            <p class="text-xs text-on-surface-variant mt-1">
              {when(rename.createdAt)} · {rename.source === 'SCAN' ? m.nm_source_scan() : m.nm_source_auto()} ·
              {rename.word === null ? m.nm_reason_invisible() : m.nm_reason_word({ word: rename.word })}
            </p>
          </div>
          {#if rename.restoredAt}
            <span class="text-xs text-on-surface-variant">{m.nm_history_restored({ date: when(rename.restoredAt) })}</span>
          {:else}
            <Button size="sm" variant="secondary" loading={restoring === rename.id} disabled={restoring !== null} onclick={() => restore(rename)}>
              {m.nm_restore()}
            </Button>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
