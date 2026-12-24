<script lang="ts">
  /** Stickers : image et texte, puis envoi direct sur le serveur. */
  import { m } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import StickerEditor from '../lib/components/studio/StickerEditor.svelte';
  import { Button, Callout, SectionCard } from '../lib/components/ui';
  import { canvasToPng, downloadBlob, svgToCanvas } from '../lib/studio/render';
  import { buildStickerSvg, isDrawable, newStickerLayer, STICKER_MAX_BYTES, STICKER_SIZE, type StickerLayer } from '../lib/studio/sticker';
  import { fetchGuildStickers, uploadGuildSticker, type GuildStickerSet } from '../lib/api';

  let layers = $state<StickerLayer[]>([newStickerLayer('text', { text: 'GG', size: 130 })]);
  let name = $state('');
  let tag = $state('🙂');
  let set = $state<GuildStickerSet | null>(null);
  let busy = $state(false);

  $effect(() => {
    void authStore.selectedGuildId;
    set = null;
    void fetchGuildStickers().then((next) => (set = next));
  });

  const svg = $derived(buildStickerSvg(layers));
  const empty = $derived(!layers.some(isDrawable));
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
  <div class="grid gap-4">
    <SectionCard title={m.studio_preview()}>
      <StickerEditor bind:layers />
    </SectionCard>

    <SectionCard title={m.banner_settings()}>
      <div class="grid gap-3 sm:grid-cols-2">
        <label class="grid gap-1 text-sm">
          {m.sticker_name()}
          <input class="input w-full" maxlength="30" bind:value={name} />
        </label>
        <label class="grid gap-1 text-sm">
          {m.sticker_tag()}
          <input class="input w-full" maxlength="32" bind:value={tag} />
        </label>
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
</ModulePage>
