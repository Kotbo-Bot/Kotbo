<script lang="ts">
  /**
   * Verification des membres deja presents : un apercu d'abord, puis le
   * renommage des seuls membres gardes coches.
   */
  import { SvelteSet } from 'svelte/reactivity';
  import Modal from '../Modal.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import LoadingHint from '../LoadingHint.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { applyNicknameScan, scanNicknames, NICKNAME_RENAME_BATCH, type NicknameScanPreview } from '../../api';

  const { onRenamed }: { onRenamed: () => void } = $props();

  let open = $state(false);
  let scanning = $state(false);
  let error = $state('');
  let preview = $state<NicknameScanPreview | null>(null);
  const selected = new SvelteSet<string>();
  /** Membres deja traites pendant le renommage, `null` hors renommage. */
  let done = $state<number | null>(null);

  const allSelected = $derived(!!preview && preview.matches.length > 0 && selected.size === preview.matches.length);

  async function openPreview() {
    open = true;
    // Fenetre fermee puis rouverte pendant la lecture : la premiere continue.
    if (scanning) return;
    scanning = true;
    error = '';
    preview = null;
    selected.clear();
    try {
      preview = await scanNicknames();
      for (const match of preview?.matches ?? []) selected.add(match.userId);
    } catch (err) {
      error = err instanceof Error ? err.message : m.nm_scan_failed();
    } finally {
      scanning = false;
    }
  }

  function toggle(userId: string) {
    if (!selected.delete(userId)) selected.add(userId);
  }

  function toggleAll() {
    const select = !allSelected;
    selected.clear();
    if (select) for (const match of preview?.matches ?? []) selected.add(match.userId);
  }

  async function apply() {
    const userIds = [...selected];
    let renamed = 0;
    error = '';
    done = 0;
    try {
      // Discord limite les renommages : de petits lots, pour montrer l'avancee.
      for (let start = 0; start < userIds.length; start += NICKNAME_RENAME_BATCH) {
        const batch = userIds.slice(start, start + NICKNAME_RENAME_BATCH);
        renamed += (await applyNicknameScan(batch))?.renamed ?? 0;
        done = start + batch.length;
      }
      if (renamed === userIds.length) toast.success(m.nm_scan_done({ count: renamed }));
      else toast.info(m.nm_scan_done_partial({ count: renamed, total: userIds.length }));
      open = false;
    } catch (err) {
      error = err instanceof Error ? err.message : m.nm_scan_failed();
    } finally {
      done = null;
      if (renamed > 0) onRenamed();
    }
  }
</script>

<section class="bg-surface-container-low/40 rounded-xl border border-outline-variant/30 p-8 flex flex-wrap items-center justify-between gap-4">
  <div class="flex flex-col gap-1 min-w-0 flex-1">
    <h2 class="text-base font-semibold tracking-tight text-on-surface">{m.nm_scan_title()}</h2>
    <p class="text-sm text-on-surface-variant">{m.nm_scan_desc()}</p>
  </div>
  <Button variant="secondary" icon="search" onclick={openPreview}>{m.nm_scan_open()}</Button>
</section>

<!-- Ouverte jusqu'au bout du renommage : la fermer ne l'arreterait pas. -->
<Modal
  bind:open
  title={m.nm_scan_title()}
  subtitle={m.nm_scan_subtitle()}
  size="lg"
  showCloseButton={done === null}
  closeOnBackdropClick={done === null}
  closeOnEscape={done === null}
  onClose={() => (open = false)}
>
  <div class="flex flex-col gap-4">
    {#if error}
      <Callout variant="warning">{error}</Callout>
    {/if}
    {#if scanning}
      <p class="text-sm text-on-surface-variant py-8 text-center">{m.nm_scan_running()}</p>
      <div class="flex justify-center"><LoadingHint context="members" /></div>
    {:else if preview}
      <p class="text-sm text-on-surface-variant">
        {m.nm_scan_summary({ scanned: preview.scanned, total: preview.total, skipped: preview.skipped })}
      </p>
      {#if preview.total === 0}
        <Callout variant="info">{m.nm_scan_none()}</Callout>
      {:else}
        <label class="flex items-center gap-3 px-3 text-sm text-on-surface cursor-pointer">
          <input type="checkbox" checked={allSelected} disabled={done !== null} onchange={toggleAll} />
          {m.nm_scan_select_all()}
        </label>
        <ul class="divide-y divide-outline-variant/20 max-h-80 overflow-y-auto rounded-xl border border-outline-variant/30">
          {#each preview.matches as match (match.userId)}
            <li>
              <label class="flex items-center gap-3 px-3 py-2 cursor-pointer">
                <input type="checkbox" checked={selected.has(match.userId)} disabled={done !== null} onchange={() => toggle(match.userId)} />
                <span class="min-w-0 flex-1">
                  <UserDisplay userId={match.userId} name={match.name} username={match.username} avatarUrl={match.avatarUrl} size="sm" handle tag={false} onClick={null} />
                </span>
                <span class="text-xs text-on-surface-variant text-right">
                  {match.word === null ? m.nm_reason_invisible() : m.nm_reason_word({ word: match.word })}
                </span>
              </label>
            </li>
          {/each}
        </ul>
        {#if preview.total > preview.matches.length}
          <p class="text-xs text-on-surface-variant">{m.nm_scan_truncated({ shown: preview.matches.length, total: preview.total })}</p>
        {/if}
      {/if}
    {/if}
  </div>
  {#snippet footer()}
    <div class="flex justify-end gap-2 w-full">
      <Button variant="ghost" disabled={done !== null} onclick={() => (open = false)}>{m.nm_scan_close()}</Button>
      {#if preview && preview.total > 0}
        <Button
          variant="primary"
          loading={done !== null}
          disabled={selected.size === 0}
          disabledReason={selected.size === 0 ? m.nm_scan_pick_one() : ''}
          onclick={apply}
        >
          {done === null ? m.nm_scan_apply({ count: selected.size }) : m.nm_scan_progress({ done, total: selected.size })}
        </Button>
      {/if}
    </div>
  {/snippet}
</Modal>
