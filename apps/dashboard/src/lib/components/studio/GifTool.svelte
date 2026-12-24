<script lang="ts">
  /** Texte défilant en emoji animé : aperçu, envoi sur le serveur ou téléchargement. */
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { sanitizeEmojiName, uploadGuildEmoji } from '../../api';
  import { downloadBlob, readImageAsDataUrl } from '../../studio/render';
  import { renderMarquee, type MarqueeStyle } from '../../studio/marquee';
  import FormColorPicker from '../FormColorPicker.svelte';
  import { Button, SectionCard } from '../ui';

  let style = $state<MarqueeStyle>({ text: 'GG !', color: '#ffffff', background: '#4f46e5', speed: 10 });
  let name = $state('defile');
  let preview = $state('');
  let file = $state<File | null>(null);
  let busy = $state(false);

  // Léger différé : encoder un GIF à chaque frappe figerait la saisie.
  $effect(() => {
    const current = $state.snapshot(style);
    const fileName = sanitizeEmojiName(name) || 'defile';
    file = null;
    if (!current.text.trim()) return void (preview = '');
    const timer = setTimeout(async () => {
      try {
        const next = new File([renderMarquee(current) as BlobPart], `${fileName}.gif`, { type: 'image/gif' });
        preview = await readImageAsDataUrl(next);
        file = next;
      } catch {
        toast.error(m.studio_render_failed());
      }
    }, 300);
    return () => clearTimeout(timer);
  });

  async function create() {
    if (!file) return;
    busy = true;
    try {
      await uploadGuildEmoji(file, name);
      toast.success(m.studio_created({ count: 1 }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.studio_failed());
    } finally {
      busy = false;
    }
  }
</script>

<div class="grid gap-4 lg:grid-cols-2">
  <SectionCard title={m.banner_settings()}>
    <div class="grid gap-3">
      <label class="grid gap-1 text-sm">{m.studio_label_text()}<input class="input w-full" maxlength="24" bind:value={style.text} /></label>
      <label class="grid gap-1 text-sm">{m.studio_label_prefix()}<input class="input w-full" maxlength="32" bind:value={name} /></label>
      <div class="grid grid-cols-2 gap-3">
        <label class="grid gap-1 text-sm">{m.studio_text_color()}<FormColorPicker bind:value={style.color} /></label>
        <label class="grid gap-1 text-sm">{m.studio_label_background()}<FormColorPicker bind:value={style.background} /></label>
      </div>
      <label class="grid gap-1 text-sm">{m.gif_speed()}<input type="range" min="4" max="24" class="w-full" bind:value={style.speed} /></label>
    </div>
  </SectionCard>
  <SectionCard title={m.studio_preview()}>
    <div class="flex min-h-40 items-center justify-center rounded-md bg-[#313338] p-4">
      {#if preview}<img src={preview} alt={style.text} class="size-32" />{/if}
    </div>
    <div class="mt-3 flex flex-wrap gap-2">
      <Button variant="primary" icon="plus" loading={busy} disabled={busy || !file} onclick={create}>{m.studio_create({ count: 1 })}</Button>
      <Button icon="download" disabled={!file} onclick={() => file && downloadBlob(file, file.name)}>{m.gif_download()}</Button>
    </div>
  </SectionCard>
</div>
