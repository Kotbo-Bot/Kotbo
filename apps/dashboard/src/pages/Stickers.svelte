<script lang="ts">
  /** Stickers : image et texte, puis envoi direct sur le serveur. */
  import { m } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import ImagePicker from '../lib/components/ImagePicker.svelte';
  import FormColorPicker from '../lib/components/FormColorPicker.svelte';
  import { Button, Callout, SectionCard } from '../lib/components/ui';
  import { canvasToPng, downloadBlob, measureText, svgDataUrl, svgToCanvas } from '../lib/studio/render';
  import { BANNER_FONT, fitFontSize } from '../lib/studio/banner';
  import { buildStickerSvg, STICKER_MAX_BYTES, STICKER_SIZE, type StickerStyle } from '../lib/studio/sticker';
  import { fetchGuildStickers, uploadGuildSticker, type GuildStickerSet } from '../lib/api';

  let style = $state<StickerStyle>({ text: 'GG', image: '', color: '#ffffff', outline: '#111827' });
  let name = $state('');
  let tag = $state('🙂');
  let set = $state<GuildStickerSet | null>(null);
  let busy = $state(false);

  $effect(() => {
    void authStore.selectedGuildId;
    set = null;
    void fetchGuildStickers().then((next) => (set = next));
  });

  const svg = $derived(
    buildStickerSvg(
      style,
      fitFontSize(style.text, STICKER_SIZE * 0.86, style.image ? 64 : 130, (t) => measureText(t, BANNER_FONT, 800, false, 100, 0)),
    ),
  );
  const empty = $derived(!style.image && !style.text.trim());
  const full = $derived(set !== null && set.used >= set.total);
  const ready = $derived(!empty && !full && set?.canUpload === true && name.trim().length >= 2 && tag.trim().length >= 2);

  async function png(): Promise<Blob> {
    const blob = await canvasToPng(await svgToCanvas(svg, STICKER_SIZE, STICKER_SIZE));
    if (blob.size > STICKER_MAX_BYTES) throw new Error(m.sticker_too_big());
    return blob;
  }

  async function run(action: (blob: Blob) => Promise<void> | void) {
    busy = true;
    try {
      await action(await png());
    } catch (err) {
      toast.error(err instanceof Error && err.message !== 'canvas' ? err.message : m.studio_render_failed());
    } finally {
      busy = false;
    }
  }

  const create = () =>
    run(async (blob) => {
      set = await uploadGuildSticker(blob, name.trim(), tag.trim());
      toast.success(m.sticker_created());
    });
  const download = () => run((blob) => downloadBlob(blob, `${name.trim() || 'sticker'}.png`));
</script>

<ModulePage title={m.sticker_title()} description={m.sticker_desc()} icon="sticker" featureKey="settings">
  <div class="grid gap-4 lg:grid-cols-2">
    <SectionCard title={m.banner_settings()}>
      <div class="grid gap-3">
        <ImagePicker label={m.sticker_image()} allowLink={false} bind:value={style.image} />
        <label class="grid gap-1 text-sm">
          {m.studio_label_text()}
          <input class="input w-full" maxlength="20" bind:value={style.text} />
        </label>
        <div class="grid grid-cols-2 gap-3">
          <label class="grid gap-1 text-sm">{m.studio_text_color()}<FormColorPicker bind:value={style.color} /></label>
          <label class="grid gap-1 text-sm">{m.studio_outline_color()}<FormColorPicker bind:value={style.outline} /></label>
        </div>
        <label class="grid gap-1 text-sm">
          {m.sticker_name()}
          <input class="input w-full" maxlength="30" bind:value={name} />
        </label>
        <label class="grid gap-1 text-sm">
          {m.sticker_tag()}
          <input class="input w-full" maxlength="32" bind:value={tag} />
        </label>
      </div>
    </SectionCard>

    <div class="grid content-start gap-4">
      <SectionCard title={m.studio_preview()}>
        <div class="flex justify-center rounded-md bg-[#313338] p-4">
          <img src={svgDataUrl(svg)} alt={name || style.text} class="size-40" />
        </div>
        {#if set}<p class="mt-2 text-xs text-on-surface-variant">{m.sticker_slots({ used: set.used, total: set.total })}</p>{/if}
        {#if full}<Callout variant="warning" class="mt-3">{m.sticker_full()}</Callout>{/if}
        {#if set && !set.canUpload}<Callout variant="warning" class="mt-3">{m.studio_no_permission()}</Callout>{/if}
        <div class="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" icon="plus" loading={busy} disabled={busy || !ready} onclick={create}>{m.sticker_create()}</Button>
          <Button icon="download" disabled={busy || empty} onclick={download}>{m.banner_download()}</Button>
        </div>
      </SectionCard>
    </div>
  </div>
</ModulePage>
