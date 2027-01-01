<!-- Fichier de preuve : en-tête et aperçu, en page entière, en iframe ou dans une fenêtre. -->
<script lang="ts">
  import { publicOrigin } from '../../publicPaths';
  import { onMount } from 'svelte';
  import { API_BASE_URL } from '../../api';
  import { dateLocale, m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import ImageStage from './ImageStage.svelte';

  const { fileId, share = null, onClose }: { fileId: string; share?: string | null; onClose?: () => void } = $props();

  let signedUrl = $state('');
  let error = $state('');
  let loading = $state(true);
  let needsLogin = $state(false);
  let mimeType = $state('');
  let fileName = $state('');
  let size = $state(0);
  let ownShare = $state('');
  let copied = $state(false);

  onMount(async () => {
    try {
      const query = share ? `?share=${encodeURIComponent(share)}` : '';
      const access = await fetch(`${API_BASE_URL}/api/public/sanction-evidence/${fileId}/access${query}`, { credentials: 'include' });
      if (access.status === 401) {
        needsLogin = true;
      } else if (access.ok) {
        const file = (await access.json()) as { signedUrl: string; fileName: string; mimeType: string; size: number; share?: string };
        signedUrl = `${API_BASE_URL}${file.signedUrl}`;
        fileName = file.fileName || m.sef_default_name();
        mimeType = file.mimeType;
        size = file.size;
        ownShare = file.share ?? '';
      } else {
        error = m.sef_err_load();
      }
    } catch (err) {
      console.error(err);
      error = m.sef_err_fetch();
    } finally {
      loading = false;
    }
  });

  const loginUrl = $derived(
    `${API_BASE_URL}/api/auth/discord/login?returnTo=${encodeURIComponent(`/sanction-evidence/${fileId}`)}`
  );
  const isImage = $derived(mimeType.startsWith('image/'));
  const isVideo = $derived(mimeType.startsWith('video/'));
  const isPdf = $derived(mimeType === 'application/pdf');
  const downloadUrl = $derived(`${signedUrl}&download=1`);
  const details = $derived(
    [mimeType.split('/')[1]?.toUpperCase(), size && new Intl.NumberFormat(dateLocale(), { style: 'unit', unit: size < 1e6 ? 'kilobyte' : 'megabyte', maximumFractionDigits: 1 }).format(size / (size < 1e6 ? 1e3 : 1e6))]
      .filter(Boolean)
      .join(' · '),
  );

  async function copyShareLink() {
    await navigator.clipboard.writeText(`${publicOrigin()}/sanction-evidence/${fileId}?share=${ownShare}`);
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }
</script>

<div class="w-full h-full min-h-0 bg-[#1e1f22] overflow-hidden flex flex-col font-sans text-white">
  <header class="flex items-center gap-3 h-14 shrink-0 px-3 sm:px-4 bg-[#2b2d31] border-b border-black/30">
    <Papicon icon={isImage ? 'image' : 'file-text'} size={18} class="shrink-0 text-white/70" />
    <div class="min-w-0 flex-1 flex flex-col sm:flex-row sm:items-baseline sm:gap-2">
      <h1 class="text-sm font-semibold truncate" title={fileName}>{fileName || m.sef_loading()}</h1>
      <p class="text-xs text-white/70 whitespace-nowrap">{details || (loading ? m.sef_detecting() : '')}</p>
    </div>

    <div class="flex shrink-0 items-center gap-1">
      {#if ownShare}
        <button type="button" class="action" title={m.sef_share_hint()} onclick={copyShareLink}>
          <Papicon icon={copied ? 'check' : 'link'} size={16} />
          <span class="hidden sm:inline" aria-live="polite">{copied ? m.sef_copied() : m.sef_share()}</span>
        </button>
      {/if}
      {#if signedUrl}
        <a href={signedUrl} target="_blank" rel="noopener noreferrer" class="action" title={m.sef_open_original()} aria-label={m.sef_open_original()}>
          <Papicon icon="external-link" size={16} />
        </a>
        <a href={downloadUrl} class="action" title={m.sef_download()} aria-label={m.sef_download()}>
          <Papicon icon="download" size={16} />
        </a>
      {/if}
      {#if onClose}
        <button type="button" class="action" title={m.sef_close()} aria-label={m.sef_close()} onclick={onClose}>
          <Papicon icon="x" size={16} />
        </button>
      {/if}
    </div>
  </header>

  <!-- Content / Preview Area -->
  <div class="relative flex-1 min-h-0 flex items-center justify-center p-4 bg-[#1a1b1e] overflow-auto">
    {#if loading}
      <div class="flex flex-col items-center gap-3">
        <div class="w-10 h-10 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
        <p class="text-xs text-white/70 font-medium">{m.sef_loading_evidence()}</p>
      </div>
    {:else if needsLogin}
      <a href={loginUrl} class="btn btn-primary">{m.d7_ts_login_discord()}</a>
    {:else if error}
      <div class="max-w-md w-full bg-[#2b2d31] border border-error/10 rounded-2xl p-8 text-center shadow-2xl animate-in fade-in zoom-in-95 duration-300">
        <div class="w-16 h-16 bg-error-container text-on-error-container rounded-full flex items-center justify-center mx-auto mb-5 border border-error/20">
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        </div>
        <h2 class="text-base font-bold text-white mb-2">{m.sef_error_title()}</h2>
        <p class="text-xs text-white/70 leading-relaxed mb-6">{error}</p>
        <button
          onclick={() => (onClose ? onClose() : window.close())}
          class="bg-white/10 hover:bg-white/15 text-white border border-white/10 px-5 py-2.5 rounded-lg text-xs font-semibold tracking-wide transition-all active:scale-[0.98]"
        >
          {onClose ? m.sef_close() : m.sef_close_tab()}
        </button>
      </div>
    {:else if signedUrl && isImage}
      <ImageStage src={signedUrl} alt={fileName} />
    {:else if signedUrl && isVideo}
      <!-- svelte-ignore a11y_media_has_caption -->
      <video src={signedUrl} controls autoplay playsinline class="max-w-full max-h-full rounded-xl shadow-2xl"></video>
    {:else if signedUrl && isPdf}
      <iframe src={signedUrl} title={fileName} class="w-full h-full border-none rounded-xl bg-white"></iframe>
    {:else if signedUrl}
      <div class="max-w-sm w-full bg-[#2b2d31] border border-white/5 rounded-2xl p-8 text-center shadow-2xl">
        <h2 class="text-base font-bold text-white mb-2 break-words">{fileName}</h2>
        <p class="text-xs text-white/70 mb-6">{m.sef_no_preview()}</p>
        <a href={downloadUrl} class="btn btn-primary">{m.sef_download_file()}</a>
      </div>
    {/if}
  </div>
</div>

<style>
  .action {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    min-width: 2.25rem;
    height: 2.25rem;
    padding: 0 0.5rem;
    border-radius: 0.5rem;
    font-size: 0.8125rem;
    color: rgb(255 255 255 / 0.8);
  }
  .action:hover {
    background: rgb(255 255 255 / 0.1);
    color: #fff;
  }
</style>
