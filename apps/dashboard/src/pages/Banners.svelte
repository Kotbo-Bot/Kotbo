<script lang="ts">
  /** Bannières : un modèle, du texte, une image de fond ; on télécharge ou on l'envoie dans un message. */
  import { router } from 'tinro';
  import { m } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import ImagePicker from '../lib/components/ImagePicker.svelte';
  import FormColorPicker from '../lib/components/FormColorPicker.svelte';
  import { Button, SectionCard, Segmented } from '../lib/components/ui';
  import { canvasToPng, downloadBlob, measureText, svgDataUrl, svgToCanvas } from '../lib/studio/render';
  import { BANNER_FONT, BANNER_SIZES, buildBannerSvg, fitFontSize, type BannerSize, type BannerStyle } from '../lib/studio/banner';
  import { setPendingBanner } from '../lib/studio/pendingBanner.svelte';

  const TEMPLATES = {
    announce: { label: m.banner_tpl_announce, from: '#4f46e5', to: '#0ea5e9' },
    giveaway: { label: m.banner_tpl_giveaway, from: '#db2777', to: '#f59e0b' },
    event: { label: m.banner_tpl_event, from: '#059669', to: '#0f766e' },
    recruit: { label: m.banner_tpl_recruit, from: '#111827', to: '#4338ca' },
  };
  type Template = keyof typeof TEMPLATES;

  let template = $state<Template>('announce');
  let style = $state<BannerStyle>({
    size: 'embed',
    title: TEMPLATES.announce.label(),
    subtitle: '',
    from: TEMPLATES.announce.from,
    to: TEMPLATES.announce.to,
    textColor: '#ffffff',
    align: 'center',
    image: '',
    shade: 45,
  });
  let busy = $state(false);

  function applyTemplate(next: Template) {
    // Un titre déjà personnalisé reste, seul celui d'un modèle est remplacé.
    if (Object.values(TEMPLATES).some((t) => t.label() === style.title)) style.title = TEMPLATES[next].label();
    style.from = TEMPLATES[next].from;
    style.to = TEMPLATES[next].to;
    template = next;
  }

  const size = $derived(BANNER_SIZES[style.size]);
  const svg = $derived.by(() => {
    const fit = (text: string, max: number, weight: number) =>
      fitFontSize(text, size.width * 0.86, max, (t) => measureText(t, BANNER_FONT, weight, false, 100, 0));
    return buildBannerSvg(style, fit(style.title, size.height * 0.24, 800), fit(style.subtitle, size.height * 0.1, 400));
  });

  const render = () => svgToCanvas(svg, size.width, size.height);

  async function run(action: (canvas: HTMLCanvasElement) => Promise<void> | void) {
    busy = true;
    try {
      await action(await render());
    } catch {
      toast.error(m.studio_render_failed());
    } finally {
      busy = false;
    }
  }

  const download = () => run(async (canvas) => downloadBlob(await canvasToPng(canvas), `${template}.png`));
  const useInMessage = () =>
    run((canvas) => {
      setPendingBanner(authStore.selectedGuildId, canvas.toDataURL('image/png'));
      router.goto('/embed-builder');
    });
</script>

<ModulePage title={m.banner_title()} description={m.banner_desc()} icon="image" featureKey="embed_builder">
  <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
    <SectionCard title={m.banner_settings()}>
      <div class="grid gap-3">
        <Segmented
          stretch
          label={m.banner_template()}
          value={template}
          onchange={applyTemplate}
          options={Object.entries(TEMPLATES).map(([value, t]) => ({ value: value as Template, label: t.label() }))}
        />
        <Segmented
          stretch
          label={m.banner_format()}
          value={style.size}
          onchange={(v: BannerSize) => (style.size = v)}
          options={[
            { value: 'embed', label: m.banner_format_embed() },
            { value: 'event', label: m.banner_format_event() },
            { value: 'server', label: m.banner_format_server() },
            { value: 'icon', label: m.banner_format_icon() },
            { value: 'splash', label: m.banner_format_splash() },
          ]}
        />
        <label class="grid gap-1 text-sm">
          {m.banner_label_title()}
          <input class="input w-full" maxlength="60" bind:value={style.title} />
        </label>
        <label class="grid gap-1 text-sm">
          {m.banner_label_subtitle()}
          <input class="input w-full" maxlength="100" bind:value={style.subtitle} />
        </label>
        <Segmented
          label={m.banner_align()}
          value={style.align}
          onchange={(v: BannerStyle['align']) => (style.align = v)}
          options={[
            { value: 'left', label: m.studio_pos_left() },
            { value: 'center', label: m.banner_align_center() },
          ]}
        />
        <div class="grid grid-cols-3 gap-3">
          <label class="grid gap-1 text-sm">{m.banner_color_from()}<FormColorPicker bind:value={style.from} /></label>
          <label class="grid gap-1 text-sm">{m.banner_color_to()}<FormColorPicker bind:value={style.to} /></label>
          <label class="grid gap-1 text-sm">{m.studio_text_color()}<FormColorPicker bind:value={style.textColor} /></label>
        </div>
        <ImagePicker label={m.studio_label_background()} shape="banner" allowLink={false} bind:value={style.image} />
        {#if style.image}
          <label class="grid gap-1 text-sm">
            {m.banner_shade({ value: style.shade })}
            <input type="range" min="0" max="90" class="w-full" bind:value={style.shade} />
          </label>
        {/if}
      </div>
    </SectionCard>

    <div class="grid content-start gap-4 lg:sticky lg:top-4">
      <SectionCard title={m.studio_preview()}>
        <img src={svgDataUrl(svg)} alt={[style.title, style.subtitle].filter(Boolean).join(' - ')} class="w-full rounded-md" />
        <p class="mt-2 text-xs text-on-surface-variant">{size.width} × {size.height} px</p>
        <div class="mt-3 flex flex-wrap gap-2">
          <Button variant="primary" icon="send" loading={busy} disabled={busy} onclick={useInMessage}>{m.banner_use_in_message()}</Button>
          <Button icon="download" disabled={busy} onclick={download}>{m.banner_download()}</Button>
        </div>
      </SectionCard>
    </div>
  </div>
</ModulePage>
