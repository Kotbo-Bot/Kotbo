<script lang="ts">
  /**
   * Feuille de partage : interrupteur « public » (lien révocable), copie du lien, images 1080×1920.
   * L'export vidéo est annoncé « bientôt ».
   */
  import type { WrappedShareState } from '@kotbo/contracts';
  import { Button, ListGroup, ListRow, Modal, ToggleSwitch } from '../ui';
  import { m } from '../../i18n';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { revokeMyShare, setServerVisibility, shareMyWrapped, shareUrl } from '../../api/wrapped';

  let {
    open = $bindable(false),
    kind,
    guildId,
    share,
    visibility = null,
    canManageVisibility = false,
    canShare = true,
    fromSlide = false,
    onshare,
    onvisibility,
    onslideimage,
    oncardimage,
  }: {
    open: boolean;
    kind: 'member' | 'server' | 'global' | 'staff' | 'trailer';
    guildId: string | null;
    share: WrappedShareState | null;
    visibility?: { publicEnabled: boolean } | null;
    canManageVisibility?: boolean;
    /** Faux pour une lecture publique ou un aperçu admin : seules les images restent. */
    canShare?: boolean;
    fromSlide?: boolean;
    onshare?: (share: WrappedShareState) => void;
    onvisibility?: (visibility: { publicEnabled: boolean }) => void;
    onslideimage: () => Promise<void>;
    oncardimage: () => Promise<void>;
  } = $props();

  let busy = $state(false);

  const isPublic = $derived(kind === 'server' ? Boolean(visibility?.publicEnabled) : Boolean(share?.shared));
  const link = $derived(
    kind === 'server'
      ? (guildId ? `${window.location.origin}/w/s/${guildId}` : '')
      : share?.token ? shareUrl(share.token) : '',
  );
  const showToggle = $derived(canShare && ((kind === 'member' && guildId) || (kind === 'server' && canManageVisibility)));

  async function togglePublic(next: boolean) {
    if (!guildId || busy) return;
    if (next && !(await confirmDialog.ask({ title: m.wr_share_confirm_title(), description: m.wr_share_confirm_desc(), confirmLabel: m.wr_share_confirm_ok(), variant: 'default' }))) return;
    busy = true;
    try {
      if (kind === 'server') {
        const response = await setServerVisibility(guildId, { publicEnabled: next });
        onvisibility?.(response.visibility);
      } else {
        const response = next ? await shareMyWrapped(guildId) : await revokeMyShare(guildId);
        onshare?.(response.share);
        if (!next) toast.success(m.wr_share_revoked());
      }
    } catch {
      toast.error(m.wr_share_error());
    } finally {
      busy = false;
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(m.wr_share_copied());
    } catch {
      toast.error(m.wr_share_copy_failed({ url: link }));
    }
  }

  async function run(action: () => Promise<void>) {
    busy = true;
    try { await action(); } catch { toast.error(m.wr_share_image_error()); } finally { busy = false; }
  }
</script>

<Modal bind:open title={m.wr_share_title()} subtitle={fromSlide ? m.wr_share_sub_slide() : m.wr_share_sub_recap()} size="md" onClose={() => (open = false)}>
  <ListGroup>
    {#if showToggle}
      <ListRow label={kind === 'server' ? m.wr_share_server_public() : m.wr_share_public()} description={kind === 'server' ? m.wr_share_server_public_desc() : isPublic ? m.wr_share_public_on() : m.wr_share_public_off()}>
        <ToggleSwitch checked={isPublic} disabled={busy} ariaLabel={m.wr_share_public()} onToggle={togglePublic} />
      </ListRow>
    {/if}
    {#if fromSlide}
      <ListRow label={m.wr_share_slide_image()} description={m.wr_share_slide_image_desc()}>
        <Button size="sm" icon="download" disabled={busy} onclick={() => run(onslideimage)}>{m.wr_share_download()}</Button>
      </ListRow>
    {/if}
    <ListRow label={m.wr_share_card()} description={m.wr_share_card_desc()}>
      <Button size="sm" icon="download" disabled={busy} onclick={() => run(oncardimage)}>{m.wr_share_download()}</Button>
    </ListRow>
    {#if showToggle}
      <ListRow label={m.wr_share_link()} description={m.wr_share_link_desc()}>
        <Button size="sm" icon="copy" disabled={!isPublic || !link} onclick={copy}>{m.wr_share_copy()}</Button>
      </ListRow>
    {/if}
    <ListRow label={m.wr_share_video()} description={m.wr_share_video_desc()}><span class="badge">{m.wr_share_soon()}</span></ListRow>
  </ListGroup>
</Modal>
