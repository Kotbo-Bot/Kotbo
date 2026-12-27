<script lang="ts">
  /**
   * Bibliothèque : les emojis du serveur, avec les rangées créées par le Studio
   * recomposées en blocs à recopier, et les passerelles vers le reste (icône de
   * rôle, suppression).
   */
  import { onMount } from 'svelte';
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { deleteGuildEmoji, fetchGuildEmojis, setRoleIcon, type GuildEmojiSet } from '../../api';
  import { groupEmojis, mentionBlock, type LibraryEmoji } from '@kotbo/shared/studio';
  import { canvasToPng, imageToCanvas } from '../../studio/render';
  import SectionCard from '../SectionCard.svelte';
  import Button from '../ui/Button.svelte';
  import EmptyState from '../EmptyState.svelte';

  let set = $state<GuildEmojiSet | null>(null);
  let loaded = $state(false);
  let roleId = $state('');
  let busyId = $state('');

  const roles = $derived((dashboardStore.state.discordRoles ?? []) as Array<{ id: string; name: string }>);
  const grouped = $derived(groupEmojis(set?.emojis ?? []));

  async function refresh() {
    set = await fetchGuildEmojis();
    loaded = true;
  }
  onMount(refresh);
  $effect(() => {
    void authStore.selectedGuildId;
    void refresh();
  });

  async function copy(text: string) {
    await navigator.clipboard.writeText(text);
    toast.success(m.studio_copied());
  }

  async function removeAll(list: LibraryEmoji[], title: string) {
    if (!(await confirmDialog.danger(m.studio_delete_title({ name: title }), m.studio_delete_desc({ count: list.length })))) return;
    busyId = list[0].id;
    try {
      // Une par une : Discord limite le débit des suppressions comme des créations.
      for (const emoji of list) if (!(await deleteGuildEmoji(emoji.id))) break;
    } finally {
      busyId = '';
      await refresh();
    }
  }

  /** L'image de l'emoji devient l'icône du rôle : le CDN de Discord autorise la lecture depuis le navigateur. */
  async function useAsRoleIcon(emoji: LibraryEmoji) {
    if (!roleId || busyId) return;
    busyId = emoji.id;
    try {
      // Par une image et non `fetch` : la CSP ouvre `img-src` au CDN, pas `connect-src`.
      const png = await canvasToPng(await imageToCanvas(emoji.url.replace(/size=\d+/, 'size=256'), 256, 256));
      if (await setRoleIcon(roleId, png)) toast.success(m.studio_role_done({ name: roles.find((r) => r.id === roleId)?.name ?? '' }));
    } catch {
      toast.error(m.studio_render_failed());
    } finally {
      busyId = '';
    }
  }
</script>

{#if loaded && (set?.emojis.length ?? 0) === 0}
  <EmptyState title={m.studio_lib_empty()} description={m.studio_lib_empty_desc()} reason="instruction" />
{:else}
  <div class="grid gap-4">
    {#if set?.slots}
      <p class="text-sm text-on-surface-variant">{m.studio_lib_slots({ used: set.slots.staticUsed, total: set.slots.total })}</p>
    {/if}

    <label class="grid max-w-sm gap-1 text-sm">
      {m.studio_pick_role()}
      <select class="input w-full" bind:value={roleId}>
        <option value="">—</option>
        {#each roles as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
      </select>
    </label>

    {#if grouped.groups.length > 0}
      <SectionCard title={m.studio_lib_groups()}>
        <ul class="grid gap-4">
          {#each grouped.groups as group (group.prefix)}
            <li class="grid gap-2">
              <div class="flex items-center overflow-x-auto rounded-md bg-[#313338] p-3">
                {#each group.tiles as tile (tile.id)}<img src={tile.url} alt={tile.name} class="size-12 shrink-0" />{/each}
              </div>
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-sm font-medium">{group.prefix}</span>
                <Button size="sm" icon="copy" onclick={() => copy(mentionBlock(group.tiles))}>{m.studio_copy()}</Button>
                <Button size="sm" variant="danger" loading={busyId === group.tiles[0].id} disabled={!!busyId || set?.canUpload === false} onclick={() => removeAll(group.tiles, group.prefix)}>{m.studio_delete_group()}</Button>
              </div>
            </li>
          {/each}
        </ul>
      </SectionCard>
    {/if}

    {#if grouped.singles.length > 0}
      <SectionCard title={m.studio_lib_singles()}>
        <ul class="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {#each grouped.singles as emoji (emoji.id)}
            <li class="flex items-center gap-2 rounded-md border p-2">
              <img src={emoji.url} alt="" class="size-8 shrink-0" />
              <span class="min-w-0 flex-1 truncate text-sm">{emoji.name}</span>
              <Button size="sm" variant="ghost" icon="copy" onclick={() => copy(emoji.mention)}>{m.studio_copy_one()}</Button>
              <Button size="sm" variant="ghost" disabled={!roleId || !!busyId || emoji.animated} onclick={() => useAsRoleIcon(emoji)}>{m.studio_use_role()}</Button>
              <Button size="sm" variant="ghost" disabled={!!busyId || set?.canUpload === false} aria-label={m.a11y_remove_item({ name: emoji.name })} onclick={() => removeAll([emoji], emoji.name)}>✕</Button>
            </li>
          {/each}
        </ul>
      </SectionCard>
    {/if}
  </div>
{/if}
