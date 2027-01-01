<script lang="ts">
  /**
   * Feuille de partage : interrupteur « public » (lien révocable), copie du lien (affiche ou mosaïque pour le
   * Wrapped serveur), images 1080×1920. L'export vidéo est annoncé « bientôt ».
   */
  import { publicOrigin } from '../../publicPaths';
  import type { WrappedShareState } from '@kotbo/contracts';
  import { Button, ListGroup, ListRow, Modal, Segmented, ToggleSwitch } from '../ui';
  import { m } from '../../i18n';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { revokeMyShare, setServerVisibility, shareMyWrapped, shareUrl } from '../../api/wrapped';
  import { sharePageUrl } from '../../wrapped/shareImages';
  import { downloadBlob, type ShareLayout } from '../../wrapped/shareImage';
  import { WRAPPED_YEAR } from '@kotbo/contracts';
  import DiscordSendModal from './DiscordSendModal.svelte';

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
    onformat,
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
    oncardimage?: () => Promise<void>;
    /** Image de la carte de fin au format choisi (active le sélecteur de format). */
    onformat?: (layout: ShareLayout) => Promise<Blob>;
  } = $props();

  let busy = $state(false);
  let discordOpen = $state(false);
  /** Quelle action tourne, pour n'afficher le chargement que sur son bouton. */
  let pending = $state<'slide' | 'card' | null>(null);
  let layout = $state<'poster' | 'mosaic'>('poster');

  // ---- sélecteur de format ----
  const FORMATS: ShareLayout[] = ['portrait', 'wide', 'list'];
  let format = $state<ShareLayout>('wide');
  let previews = $state<Partial<Record<ShareLayout, string>>>({});
  let working = $state<'save' | 'send' | null>(null);
  const picker = $derived(Boolean(onformat) && !fromSlide);
  const formatLabel = (f: ShareLayout) => (f === 'portrait' ? m.wr_share_fmt_card() : f === 'wide' ? m.wr_share_fmt_wide() : m.wr_share_fmt_list());

  $effect(() => {
    if (!open || !picker || !onformat) return;
    let alive = true;
    const urls: string[] = [];
    void (async () => {
      for (const f of FORMATS) {
        try {
          const url = URL.createObjectURL(await onformat(f));
          urls.push(url);
          if (!alive) { URL.revokeObjectURL(url); return; }
          previews = { ...previews, [f]: url };
        } catch { /* l'aperçu manque, le bouton Enregistrer réessaiera */ }
      }
    })();
    return () => { alive = false; urls.forEach((url) => URL.revokeObjectURL(url)); previews = {}; };
  });

  async function save() {
    if (!onformat) return;
    working = 'save';
    try { downloadBlob(await onformat(format), `wrapped-${WRAPPED_YEAR}-${format}.png`); } catch { toast.error(m.wr_share_image_error()); } finally { working = null; }
  }

  /** Transférer : le partage du système (feuille native) quand il accepte des fichiers, sinon Discord. */
  async function transfer() {
    if (!onformat) return;
    working = 'send';
    try {
      const blob = await onformat(format);
      const file = new File([blob], `wrapped-${WRAPPED_YEAR}-${format}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: `Kotbo Wrapped ${WRAPPED_YEAR}` }); return; }
      if (canSend) { discordOpen = true; return; }
      downloadBlob(blob, file.name);
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') toast.error(m.wr_share_image_error());
    } finally { working = null; }
  }

  const isPublic = $derived(kind === 'server' ? Boolean(visibility?.publicEnabled) : Boolean(share?.shared));
  const link = $derived(
    kind === 'server'
      ? (guildId ? sharePageUrl(publicOrigin(), { type: 'server', guildId }, layout) : '')
      : share?.token ? shareUrl(share.token) : '',
  );
  const canSend = $derived(canShare && Boolean(guildId) && (kind === 'member' || kind === 'server'));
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

  async function run(key: 'slide' | 'card', action: () => Promise<void>) {
    busy = true;
    pending = key;
    try { await action(); } catch { toast.error(m.wr_share_image_error()); } finally { busy = false; pending = null; }
  }
</script>

<Modal bind:open title={m.wr_share_title()} subtitle={fromSlide ? m.wr_share_sub_slide() : m.wr_share_sub_recap()} size={picker ? 'lg' : 'md'} onClose={() => (open = false)}>
  {#if picker}
    <div class="fmt-row" role="radiogroup" aria-label={m.wr_share_fmt_aria()}>
      {#each FORMATS as f (f)}
        <button type="button" role="radio" aria-checked={format === f} class="fmt fmt--{f}" class:is-on={format === f} onclick={() => (format = f)}>
          <span class="fmt-art">{#if previews[f]}<img src={previews[f]} alt="" />{:else}<span class="fmt-wait"></span>{/if}</span>
          <span class="fmt-name">{formatLabel(f)}</span>
        </button>
      {/each}
    </div>
    <div class="fmt-actions">
      <Button variant="primary" icon="share" loading={working === 'send'} disabled={busy || working !== null} onclick={transfer}>{m.wr_share_transfer()}</Button>
      <Button icon="download" loading={working === 'save'} disabled={busy || working !== null} onclick={save}>{m.wr_share_save()}</Button>
    </div>
  {/if}
  <ListGroup>
    {#if canSend && !picker}
      <ListRow label={m.wr_dc_title()} description={m.wr_dc_row_desc()}>
        <Button size="sm" variant="primary" disabled={busy} onclick={() => (discordOpen = true)}>{m.wr_dc_button()}</Button>
      </ListRow>
    {/if}
    {#if showToggle}
      <ListRow label={kind === 'server' ? m.wr_share_server_public() : m.wr_share_public()} description={kind === 'server' ? m.wr_share_server_public_desc() : isPublic ? m.wr_share_public_on() : m.wr_share_public_off()}>
        <ToggleSwitch checked={isPublic} disabled={busy} ariaLabel={m.wr_share_public()} onToggle={togglePublic} />
      </ListRow>
    {/if}
    {#if fromSlide}
      <ListRow label={m.wr_share_slide_image()} description={m.wr_share_slide_image_desc()}>
        <Button size="sm" icon="download" loading={pending === 'slide'} disabled={busy} onclick={() => run('slide', onslideimage)}>{m.wr_share_download()}</Button>
      </ListRow>
    {/if}
    {#if !picker && oncardimage}
      <ListRow label={m.wr_share_card()} description={m.wr_share_card_desc()}>
        <Button size="sm" icon="download" loading={pending === 'card'} disabled={busy} onclick={() => run('card', oncardimage)}>{m.wr_share_download()}</Button>
      </ListRow>
    {/if}
    {#if kind === 'server' && showToggle && isPublic && link}
      <ListRow label={m.wr_share_layout()} description={layout === 'mosaic' ? m.wr_share_layout_mosaic_desc() : m.wr_share_layout_poster_desc()}>
        <Segmented
          label={m.wr_share_layout()}
          options={[{ value: 'poster', label: m.wr_share_layout_poster() }, { value: 'mosaic', label: m.wr_share_layout_mosaic() }]}
          value={layout}
          onchange={(next) => (layout = next)}
        />
      </ListRow>
    {/if}
    {#if showToggle}
      <ListRow label={m.wr_share_link()} description={m.wr_share_link_desc()}>
        <Button size="sm" icon="copy" disabled={!isPublic || !link} onclick={copy}>{m.wr_share_copy()}</Button>
      </ListRow>
    {/if}
    <ListRow label={m.wr_share_video()} description={m.wr_share_video_desc()}><span class="badge">{m.wr_share_soon()}</span></ListRow>
  </ListGroup>
</Modal>

{#if canSend && guildId && (kind === 'member' || kind === 'server')}
  <DiscordSendModal bind:open={discordOpen} {kind} {guildId} {share} {visibility} {canManageVisibility} {onvisibility} />
{/if}

<style>
  /* Trois formats côte à côte, celui du choix passe devant (comme le sélecteur de Discord). */
  .fmt-row { display: flex; align-items: flex-end; justify-content: center; gap: 18px; padding: 8px 0 18px; }
  .fmt { display: grid; justify-items: center; gap: 8px; padding: 0; border: 0; background: none; color: inherit; cursor: pointer; opacity: .75; transition: opacity .2s, transform .35s cubic-bezier(.34, 1.56, .64, 1); }
  .fmt.is-on { opacity: 1; transform: scale(1.08); }
  .fmt:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 6px; border-radius: 18px; }
  .fmt-art { display: grid; place-items: center; overflow: hidden; border-radius: 18px; background: var(--surface-container); box-shadow: 0 0 0 1px var(--outline-variant); transition: box-shadow .2s; }
  .fmt.is-on .fmt-art { box-shadow: 0 0 0 3px var(--primary-color), 0 16px 34px -16px rgb(0 0 0 / .55); }
  .fmt--portrait .fmt-art { width: 96px; height: 170px; }
  .fmt--wide .fmt-art { width: 250px; height: 141px; }
  .fmt--list .fmt-art { width: 150px; height: 150px; }
  .fmt-art img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .fmt-wait { width: 100%; height: 100%; background: linear-gradient(100deg, transparent 30%, rgb(255 255 255 / .35) 50%, transparent 70%) 0 0 / 250% 100%; animation: fmt-shimmer 1.2s linear infinite; }
  @keyframes fmt-shimmer { to { background-position: -150% 0; } }
  .fmt-name { font-size: 13px; font-weight: 700; }
  .fmt-actions { display: flex; justify-content: center; gap: 10px; padding-bottom: 18px; }
  @media (max-width: 560px) {
    .fmt-row { gap: 10px; }
    .fmt--portrait .fmt-art { width: 64px; height: 114px; }
    .fmt--wide .fmt-art { width: 150px; height: 84px; }
    .fmt--list .fmt-art { width: 90px; height: 90px; }
  }
  @media (prefers-reduced-motion: reduce) { .fmt, .fmt-wait { transition: none; animation: none; } }
</style>
