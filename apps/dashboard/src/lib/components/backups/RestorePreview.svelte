<script lang="ts">
  /**
   * Ce qu'une restauration changerait, affiché avant de la confirmer. L'aperçu
   * informe : s'il échoue, la restauration reste possible.
   */
  import { onMount } from 'svelte';
  import type { RestoreChangeKey, RestoreItemsPreview, RestorePreview } from '@kotbo/contracts';
  import { m } from '../../i18n';
  import { fetchRestorePreview } from '../../api';
  import { moduleName } from '../../moduleLabels';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import { Button, Callout } from '../ui';

  const { backupId }: { backupId: string } = $props();

  let preview = $state<RestorePreview | null>(null);
  let failed = $state(false);

  const CHANGE_LABELS: Record<RestoreChangeKey, () => string> = {
    name: m.backups_change_name,
    color: m.backups_change_color,
    hoist: m.backups_change_hoist,
    position: m.backups_change_position,
    permissions: m.backups_change_permissions,
    mentionable: m.backups_change_mentionable,
    icon: m.backups_change_icon,
    unicodeEmoji: m.backups_change_unicode_emoji,
    topic: m.backups_change_topic,
    nsfw: m.backups_change_nsfw,
    rateLimitPerUser: m.backups_change_rate_limit_per_user,
    bitrate: m.backups_change_bitrate,
    userLimit: m.backups_change_user_limit,
    parent: m.backups_change_parent,
  };

  const onlyCreated = (created: string[]): RestoreItemsPreview => ({ created, updated: [] });

  const sections = $derived(preview
    ? [
        { key: 'roles', label: m.backups_opt_roles(), items: preview.roles },
        { key: 'channels', label: m.backups_opt_channels(), items: preview.channels },
        { key: 'emojis', label: m.backups_opt_emojis(), items: onlyCreated(preview.emojis) },
        { key: 'stickers', label: m.backups_opt_stickers(), items: onlyCreated(preview.stickers) },
      ].filter(({ items }) => items.created.length + items.updated.length > 0)
    : []);
  const isEmpty = $derived(!!preview && sections.length === 0 && preview.modules.length === 0
    && preview.members === 0 && preview.messages === 0);

  /** « Recréés : 2 · Modifiés : 1 », sans les compteurs à zéro. */
  function summary(counts: { settings?: number; created: number; updated: number }): string {
    return [
      counts.settings ? m.backups_preview_settings({ count: counts.settings }) : '',
      counts.created ? m.backups_preview_created({ count: counts.created }) : '',
      counts.updated ? m.backups_preview_updated({ count: counts.updated }) : '',
    ].filter(Boolean).join(' · ');
  }

  async function load() {
    failed = false;
    preview = null;
    try {
      preview = await fetchRestorePreview(backupId);
      failed = preview === null;
    } catch {
      failed = true;
    }
  }

  onMount(load);
</script>

{#if failed}
  <Callout variant="warning">
    <p>{m.backups_preview_error()}</p>
    <Button variant="ghost" size="sm" icon="refresh-cw" onclick={load}>{m.backups_preview_retry()}</Button>
  </Callout>
{:else if !preview}
  <div class="space-y-2" aria-busy="true">
    <p class="text-xs text-on-surface-variant" role="status">{m.backups_preview_loading()}</p>
    <Skeleton height="h-10" />
    <Skeleton height="h-10" />
  </div>
{:else if isEmpty}
  <p class="text-sm text-on-surface-variant">{m.backups_preview_none()}</p>
{:else}
  <section class="space-y-3">
    <h3 class="text-sm font-semibold text-on-surface">{m.backups_preview_title()}</h3>
    <div class="max-h-80 overflow-y-auto rounded-lg border border-outline-variant/10 divide-y divide-outline-variant/10">
      {#each sections as section (section.key)}
        <details class="group px-4 py-3">
          <summary class="cursor-pointer list-none flex items-center gap-2 text-sm">
            <Papicon icon="chevron-down" size={16} class="transition-transform group-open:rotate-180" />
            <span class="font-semibold text-on-surface">{section.label}</span>
            <span class="ml-auto text-right text-xs text-on-surface-variant">
              {summary({ created: section.items.created.length, updated: section.items.updated.length })}
            </span>
          </summary>
          <ul class="mt-2 space-y-1 pl-6 text-xs text-on-surface-variant">
            <!-- Discord accepte les homonymes : pas de clé par nom. -->
            {#each section.items.created as name}
              <li class="break-words"><span class="font-semibold text-on-surface">{name}</span> · {m.backups_preview_new()}</li>
            {/each}
            {#each section.items.updated as item}
              <li class="break-words">
                <span class="font-semibold text-on-surface">
                  {item.restoredName ? m.backups_preview_renamed({ name: item.name, restored: item.restoredName }) : item.name}
                </span>
                · {item.changes.map((change) => CHANGE_LABELS[change]()).join(', ')}
              </li>
            {/each}
          </ul>
        </details>
      {/each}

      {#if preview.modules.length > 0}
        <div class="px-4 py-3">
          <p class="text-sm font-semibold text-on-surface">{m.backups_preview_modules()}</p>
          <ul class="mt-2 space-y-1 text-xs">
            {#each preview.modules as entry (entry.module)}
              <li class="flex items-baseline justify-between gap-3">
                <span class="text-on-surface">{moduleName(entry.module)}</span>
                <span class="text-right text-on-surface-variant">{summary(entry)}</span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      {#if preview.members > 0}
        <p class="px-4 py-3 text-xs text-on-surface-variant">{m.backups_preview_members({ count: preview.members })}</p>
      {/if}
      {#if preview.messages > 0}
        <p class="px-4 py-3 text-xs text-on-surface-variant">{m.backups_preview_messages({ count: preview.messages })}</p>
      {/if}
    </div>
    <p class="text-xs text-on-surface-variant">{m.backups_preview_kept()}</p>
  </section>
{/if}
