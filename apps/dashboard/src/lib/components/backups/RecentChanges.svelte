<script lang="ts">
  /** Changements récents du serveur : on coche, on lit l'aperçu, puis seuls ceux-là sont annulés. */
  import { onDestroy, onMount } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import type { RecentChange, RecentChanges, RevertGap, RevertPreview, RevertVerb, RestoreChangeKey } from '@kotbo/contracts';
  import { m, dateLocale } from '../../i18n';
  import { fetchRecentChanges, fetchRevertJob, fetchRevertPreview, setRevertAdmins, startRevert } from '../../api';
  import { createAsyncActionState } from '../../asyncAction.svelte';
  import ActionButton from '../ActionButton.svelte';
  import InlineFeedback from '../InlineFeedback.svelte';
  import Modal from '../Modal.svelte';
  import Skeleton from '../Skeleton.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';

  const KIND_LABELS: Record<RecentChange['kind'], () => string> = {
    channelCreate: m.rvt_kind_channel_create,
    channelUpdate: m.rvt_kind_channel_update,
    channelDelete: m.rvt_kind_channel_delete,
    overwriteCreate: m.rvt_kind_overwrite_create,
    overwriteUpdate: m.rvt_kind_overwrite_update,
    overwriteDelete: m.rvt_kind_overwrite_delete,
    roleCreate: m.rvt_kind_role_create,
    roleUpdate: m.rvt_kind_role_update,
    roleDelete: m.rvt_kind_role_delete,
    memberRoles: m.rvt_kind_member_roles,
    ban: m.rvt_kind_ban,
    webhookCreate: m.rvt_kind_webhook_create,
    emojiCreate: m.rvt_kind_emoji_create,
  };
  const VERB_LABELS: Record<RevertVerb, () => string> = {
    unban: m.rvt_verb_unban,
    delete_channel: m.rvt_verb_delete_channel,
    delete_role: m.rvt_verb_delete_role,
    delete_webhook: m.rvt_verb_delete_webhook,
    delete_emoji: m.rvt_verb_delete_emoji,
    create_role: m.rvt_verb_create_role,
    create_channel: m.rvt_verb_create_channel,
    update_role: m.rvt_verb_update_role,
    update_channel: m.rvt_verb_update_channel,
    move_channel: m.rvt_verb_move_channel,
    permissions: m.rvt_verb_permissions,
    add_role: m.rvt_verb_add_role,
    remove_role: m.rvt_verb_remove_role,
  };
  const GAP_LABELS: Record<RevertGap, () => string> = {
    messages: m.rvt_gap_messages,
    permissions: m.rvt_gap_permissions,
    parent: m.rvt_gap_parent,
    position: m.rvt_gap_position,
    icon: m.rvt_gap_icon,
    members: m.rvt_gap_members,
    channelPermissions: m.rvt_gap_channel_permissions,
    duplicate: m.rvt_gap_duplicate,
  };
  const BLOCK_LABELS = {
    hierarchy: m.rvt_block_hierarchy,
    permissions: m.rvt_block_permissions,
    adminLock: m.rvt_block_admin_lock,
  };
  const CHANGE_LABELS: Partial<Record<RestoreChangeKey, () => string>> = {
    name: m.backups_change_name,
    color: m.backups_change_color,
    hoist: m.backups_change_hoist,
    position: m.backups_change_position,
    permissions: m.backups_change_permissions,
    mentionable: m.backups_change_mentionable,
    unicodeEmoji: m.backups_change_unicode_emoji,
    topic: m.backups_change_topic,
    nsfw: m.backups_change_nsfw,
    rateLimitPerUser: m.backups_change_rate_limit_per_user,
    bitrate: m.backups_change_bitrate,
    userLimit: m.backups_change_user_limit,
    parent: m.backups_change_parent,
  };

  const FIELD = 'bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary/30';

  const action = createAsyncActionState();
  let data = $state<RecentChanges | null>(null);
  let loading = $state(true);
  let failed = $state('');
  let author = $state('');
  let from = $state('');
  let to = $state('');
  const selected = new SvelteSet<string>();
  let preview = $state<RevertPreview | null>(null);
  let showPreview = $state(false);
  let poll: ReturnType<typeof setInterval> | undefined;

  const authorNames = $derived(new Map(data?.authors.map((a) => [a.id, a.name])));
  const visible = $derived((data?.changes ?? []).filter((change) => {
    const at = Date.parse(change.at);
    return (!author || change.authorId === author)
      && (!from || at >= new Date(from).getTime())
      // La minute choisie est comprise.
      && (!to || at < new Date(to).getTime() + 60_000);
  }));
  const allChecked = $derived(visible.length > 0 && visible.every((change) => selected.has(change.id)));
  const job = $derived(data?.job ?? null);

  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' });

  function check(changes: RecentChange[]) {
    selected.clear();
    for (const change of changes) selected.add(change.id);
  }

  /** Un filtre posé coche ce qu'il montre ; sans filtre, rien n'est coché d'office. */
  function applyFilters() {
    check(author || from || to ? visible : []);
  }

  async function load() {
    loading = true;
    failed = '';
    try {
      data = await fetchRecentChanges();
      selected.clear();
      if (data?.job?.running) watchJob();
    } catch (error) {
      failed = error instanceof Error && error.message ? error.message : m.rvt_load_error();
    }
    loading = false;
  }

  function watchJob() {
    clearInterval(poll);
    poll = setInterval(async () => {
      const next = (await fetchRevertJob().catch(() => null))?.job;
      if (!next || !data) return;
      data.job = next;
      if (next.running) return;
      clearInterval(poll);
      const finished = next;
      await load();
      if (data) data.job = finished;
    }, 2000);
  }

  async function openPreview() {
    await action.run(async () => {
      preview = await fetchRevertPreview([...selected]);
      showPreview = !!preview;
      return showPreview;
    });
  }

  async function confirm() {
    await action.run(async () => {
      await startRevert([...selected]);
      showPreview = false;
      if (data) data.job = { running: true, total: preview?.lines.reduce((sum, line) => sum + line.count, 0) ?? 0, done: 0, failures: [] };
      watchJob();
      return true;
    });
  }

  async function toggleAdmins(adminsAllowed: boolean) {
    await action.run(async () => {
      const saved = await setRevertAdmins(adminsAllowed);
      if (saved && data) data.adminsAllowed = saved.adminsAllowed;
      return !!saved;
    });
  }

  onMount(load);
  onDestroy(() => clearInterval(poll));
</script>

{#if loading && !data}
  <Skeleton height="h-64" />
{:else if failed || !data}
  <div class="space-y-3">
    <p class="text-sm text-on-surface-variant" role="alert">{failed || m.rvt_load_error()}</p>
    <ActionButton onClick={load} variant="muted" size="sm" label={m.backups_preview_retry()} icon="refresh-cw" />
  </div>
{:else}
  <section class="space-y-4">
    <p class="text-sm text-on-surface-variant">
      {m.rvt_window({ days: data.windowDays })}
      {#if data.truncated}{m.rvt_truncated()}{/if}
    </p>

    {#if data.isOwner}
      <div class="flex items-center gap-3 text-sm">
        <ToggleSwitch checked={data.adminsAllowed} onToggle={toggleAdmins} ariaLabel={m.rvt_admins_toggle()} />
        <span>{m.rvt_admins_toggle()}</span>
      </div>
    {/if}

    {#if job}
      <div class="rounded-lg border border-outline-variant/10 px-4 py-3 text-sm" role="status">
        <p class="font-semibold">
          {job.running ? m.rvt_progress({ done: job.done, total: job.total }) : m.rvt_done({ done: job.done - job.failures.length, total: job.total })}
        </p>
        {#if job.failures.length > 0}
          <details class="mt-1 text-xs text-on-surface-variant">
            <summary class="cursor-pointer">{m.rvt_failures({ count: job.failures.length })}</summary>
            <ul class="mt-2 space-y-1">
              {#each job.failures as failure}
                <li class="break-words">{VERB_LABELS[failure.verb]()} <span class="font-semibold text-on-surface">{failure.name}</span> · {failure.message}</li>
              {/each}
            </ul>
          </details>
        {/if}
      </div>
    {/if}

    <div class="flex flex-wrap items-end gap-3">
      <label class="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
        {m.rvt_author()}
        <select bind:value={author} onchange={applyFilters} class={FIELD}>
          <option value="">{m.rvt_author_all()}</option>
          {#each data.authors as entry (entry.id)}
            <option value={entry.id}>{entry.name}</option>
          {/each}
        </select>
      </label>
      <label class="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
        {m.rvt_from()}
        <input type="datetime-local" bind:value={from} onchange={applyFilters} class={FIELD} />
      </label>
      <label class="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
        {m.rvt_to()}
        <input type="datetime-local" bind:value={to} onchange={applyFilters} class={FIELD} />
      </label>
      <div class="ml-auto">
        <ActionButton onClick={openPreview} variant="primary" label={m.rvt_preview_btn({ count: selected.size })} disabled={selected.size === 0 || job?.running || action.state.loading} />
      </div>
    </div>
    <InlineFeedback state={action} />

    {#if visible.length === 0}
      <p class="text-sm text-on-surface-variant">{m.rvt_empty()}</p>
    {:else}
      <div class="rounded-lg border border-outline-variant/10 divide-y divide-outline-variant/10">
        <label class="flex items-center gap-3 px-4 py-2 text-xs font-semibold text-on-surface-variant cursor-pointer">
          <input type="checkbox" class="accent-primary w-4 h-4" checked={allChecked} onchange={() => check(allChecked ? [] : visible)} />
          {m.rvt_select_all()}
        </label>
        {#each visible as change (change.id)}
          <label class="flex items-start gap-3 px-4 py-2 cursor-pointer text-sm">
            <input
              type="checkbox"
              class="accent-primary w-4 h-4 mt-0.5"
              checked={selected.has(change.id)}
              onchange={() => selected.has(change.id) ? selected.delete(change.id) : selected.add(change.id)}
            />
            <span class="min-w-0 flex-1 break-words">
              {KIND_LABELS[change.kind]()} <span class="font-semibold">{change.targetName}</span>
              {#if change.detail.length > 0}<span class="text-on-surface-variant">· {change.detail.join(', ')}</span>{/if}
            </span>
            <span class="text-right text-xs text-on-surface-variant shrink-0">
              {change.authorId ? authorNames.get(change.authorId) ?? change.authorId : ''}<br />{when(change.at)}
            </span>
          </label>
        {/each}
      </div>
    {/if}
  </section>
{/if}

<Modal bind:open={showPreview} title={m.rvt_preview_title()} size="lg">
  {#if preview && data}
    <div class="space-y-4">
      {#if preview.lines.length === 0}
        <p class="text-sm text-on-surface-variant">{m.rvt_nothing()}</p>
      {:else}
        <ul class="max-h-80 overflow-y-auto rounded-lg border border-outline-variant/10 divide-y divide-outline-variant/10 text-sm">
          {#each preview.lines as line}
            <li class="px-4 py-2 break-words">
              {VERB_LABELS[line.verb]()} <span class="font-semibold">{line.name}</span>
              <span class="text-xs text-on-surface-variant">
                {#if line.verb === 'add_role' || line.verb === 'remove_role'}· {m.rvt_members_count({ count: line.count })}{/if}
                {#if line.changes.length > 0}· {line.changes.map((change) => CHANGE_LABELS[change]?.() ?? change).join(', ')}{/if}
                {#if line.gaps.length > 0}· {line.gaps.map((gap) => GAP_LABELS[gap]()).join(', ')}{/if}
              </span>
              {#if line.blocked}<span class="block text-xs text-error">{BLOCK_LABELS[line.blocked]()}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if preview.backupDate}<p class="text-xs text-on-surface-variant">{m.rvt_backup_used({ date: when(preview.backupDate) })}</p>{/if}
      {#if preview.missing > 0}<p class="text-xs text-on-surface-variant">{m.rvt_missing({ count: preview.missing })}</p>{/if}
      <p class="text-xs text-on-surface-variant">{m.rvt_limits()}</p>
      {#if !data.canExecute}<p class="text-xs text-on-surface-variant">{m.rvt_owner_only()}</p>{/if}
      <div class="flex justify-end gap-3 pt-2">
        <ActionButton onClick={() => showPreview = false} variant="muted" label={m.common_cancel()} />
        <ActionButton onClick={confirm} variant="danger" label={m.rvt_confirm_btn()} disabled={!data.canExecute || action.state.loading || !preview.lines.some((line) => !line.blocked)} />
      </div>
      <InlineFeedback state={action} />
    </div>
  {/if}
</Modal>
