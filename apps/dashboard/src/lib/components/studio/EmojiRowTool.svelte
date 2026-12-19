<script lang="ts">
  /**
   * Badge ou texte en emojis : on règle le dessin, l'aperçu montre la rangée de
   * tuiles telle que Discord l'affichera, puis on crée les emojis sur le
   * serveur ou on télécharge les images.
   */
  import { onMount } from 'svelte';
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { fetchGuildEmojis, uploadGuildEmoji, type GuildEmojiSet } from '../../api';
  import {
    TILE,
    badgeMetrics,
    buildBadgeSvg,
    buildGlyphSvgs,
    defaultBadge,
    defaultGlyph,
    mentionBlock,
    tagBadge,
    tileNames,
    type BadgeStyle,
    type Cap,
    type GlyphStyle,
  } from '@kotbo/shared/studio';
  import type { IconSet } from '@kotbo/shared/studio';
  import { canvasToPng, downloadBlob, measureText, sliceTiles, svgToCanvas, tileToFile } from '../../studio/render';
  import { zipStore } from '../../studio/zip';
  import SectionCard from '../SectionCard.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import FormColorPicker from '../FormColorPicker.svelte';
  import FillEditor from './FillEditor.svelte';
  import IconPicker from './IconPicker.svelte';

  let { mode }: { mode: 'badge' | 'text' } = $props();

  const FONTS = ['Arial, sans-serif', 'Georgia, serif', "'Courier New', monospace", 'Impact, sans-serif', "'Trebuchet MS', sans-serif", "'Times New Roman', serif", "'Comic Sans MS', cursive"];
  const CAPS: Cap[] = ['round', 'chevron', 'arrow', 'notch', 'zigzag', 'ticket'];
  const capLabels: Record<Cap, () => string> = {
    round: m.studio_cap_round,
    chevron: m.studio_cap_chevron,
    arrow: m.studio_cap_arrow,
    notch: m.studio_cap_notch,
    zigzag: m.studio_cap_zigzag,
    ticket: m.studio_cap_ticket,
  };

  let badge = $state<BadgeStyle>(defaultBadge());
  let glyph = $state<GlyphStyle>(defaultGlyph());
  let prefix = $state('kotbo');
  let icons = $state<IconSet | null>(null);
  let iconPickerOpen = $state(false);

  let tiles = $state<HTMLCanvasElement[]>([]);
  let previews = $state<string[]>([]);
  let slots = $state<GuildEmojiSet | null>(null);
  let busy = $state(false);
  type Step = 'main' | 'look' | 'extra';
  let step = $state<Step>('main');
  let block = $state('');

  const free = $derived(slots?.slots ? slots.slots.total - slots.slots.staticUsed : null);
  const notEnoughRoom = $derived(free !== null && tiles.length > free);

  onMount(async () => {
    icons = (await import('@kotbo/shared/studio/icons.json')).default as IconSet;
  });

  async function refreshSlots() {
    slots = await fetchGuildEmojis();
  }
  $effect(() => {
    void authStore.selectedGuildId;
    block = '';
    void refreshSlots();
  });

  // Le rendu est asynchrone (SVG → image) : seul le dernier calcul compte, sinon
  // un réglage tapé vite laisserait l'aperçu d'avant.
  let generation = 0;
  $effect(() => {
    const current = ++generation;
    const b = $state.snapshot(badge);
    const g = $state.snapshot(glyph);
    const set = icons;
    void (async () => {
      let next: HTMLCanvasElement[] = [];
      if (mode === 'badge') {
        if (!b.text.trim() || !set) return void ((tiles = []), (previews = []));
        const label = b.uppercase ? b.text.toUpperCase() : b.text;
        const width = measureText(label, b.font, b.weight, b.italic, badgeMetrics(b.heightPct).fontSize, b.letterSpacing);
        const { svg, count } = buildBadgeSvg(b, width, set);
        next = sliceTiles(await svgToCanvas(svg, count * TILE, TILE), count, TILE);
      } else {
        next = await Promise.all(buildGlyphSvgs(g).map((svg) => svgToCanvas(svg, TILE, TILE)));
      }
      if (current !== generation) return;
      tiles = next;
      previews = next.map((t) => t.toDataURL('image/png'));
    })().catch(() => {
      if (current === generation) toast.error(m.studio_render_failed());
    });
  });

  /** Un seul clic pour retrouver le look d'un tag de serveur Discord. */
  function applyTag() {
    badge = tagBadge();
    prefix = 'tag';
  }

  async function create() {
    if (busy || tiles.length === 0) return;
    busy = true;
    block = '';
    const names = tileNames(prefix, tiles.length);
    const created: Array<{ id: string; name: string; animated?: boolean }> = [];
    try {
      // Une par une : en parallèle, Discord limite le débit et refuse la moitié.
      for (let i = 0; i < tiles.length; i++) {
        const result = await uploadGuildEmoji(await tileToFile(tiles[i], names[i]), names[i]);
        if (result.created) created.push(result.created);
        slots = result;
      }
      block = mentionBlock(created);
      toast.success(m.studio_created({ count: created.length }));
    } catch (err) {
      // Un envoi partiel reste utile : on garde ce qui est déjà sur le serveur.
      if (created.length > 0) block = mentionBlock(created);
      toast.error(err instanceof Error && err.message !== 'too-big' && err.message !== 'canvas' ? err.message : m.studio_failed());
    } finally {
      busy = false;
    }
  }

  async function copy() {
    await navigator.clipboard.writeText(block);
    toast.success(m.studio_copied());
  }

  async function downloadZip() {
    const names = tileNames(prefix, tiles.length);
    const files = await Promise.all(
      tiles.map(async (tile, i) => ({ name: `${names[i]}.png`, data: new Uint8Array(await (await canvasToPng(tile)).arrayBuffer()) })),
    );
    downloadBlob(new Blob([zipStore(files) as BlobPart], { type: 'application/zip' }), `${prefix || 'studio'}.zip`);
  }

  async function downloadStrip() {
    const strip = document.createElement('canvas');
    strip.width = tiles.length * TILE;
    strip.height = TILE;
    const ctx = strip.getContext('2d')!;
    tiles.forEach((tile, i) => ctx.drawImage(tile, i * TILE, 0));
    downloadBlob(await canvasToPng(strip), `${prefix || 'studio'}.png`);
  }
</script>

<div class="grid gap-4 lg:h-[calc(100dvh-12rem)] lg:min-h-[34rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
  <section class="section-card flex min-h-0 flex-col gap-3 p-4">
    <Segmented
      stretch
      label={mode === 'badge' ? m.studio_tab_badge() : m.studio_tab_text()}
      value={step}
      onchange={(v) => (step = v)}
      options={[
        { value: 'main', label: m.studio_step_text() },
        { value: 'look', label: mode === 'badge' ? m.studio_step_shape() : m.studio_step_style() },
        { value: 'extra', label: mode === 'badge' ? m.studio_step_badge_icon() : m.studio_step_background() },
      ]}
    />

    <div class="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto pr-1">
      {#if step === 'main'}
        {#if mode === 'badge'}
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-xs text-on-surface-variant">{m.studio_tag_desc()}</p>
            <Button size="sm" onclick={applyTag}>{m.studio_tag_apply()}</Button>
          </div>
        {/if}
        {#if mode === 'badge'}
          <label class="grid gap-1 text-sm">
            {m.studio_label_badge_text()}
            <input class="input w-full" maxlength="24" bind:value={badge.text} />
          </label>
        {:else}
          <label class="grid gap-1 text-sm">
            {m.studio_label_text()}
            <input class="input w-full" maxlength="12" bind:value={glyph.text} />
          </label>
        {/if}
        {#if mode === 'badge'}
        <div class="grid grid-cols-2 gap-3">
          <label class="grid gap-1 text-sm">
            {m.studio_label_font()}
            <select class="input w-full" bind:value={badge.font}>
              {#each FONTS as f (f)}<option value={f}>{f.split(',')[0].replaceAll("'", '')}</option>{/each}
            </select>
          </label>
          <label class="grid gap-1 text-sm">
            {m.studio_label_weight()}
            <select class="input w-full" bind:value={badge.weight}>
              <option value={400}>{m.studio_weight_regular()}</option>
              <option value={700}>{m.studio_weight_bold()}</option>
              <option value={900}>{m.studio_weight_black()}</option>
            </select>
          </label>
        </div>
        <div class="flex flex-wrap gap-4 text-sm">
          <label class="flex items-center gap-2"><input type="checkbox" bind:checked={badge.uppercase} />{m.studio_uppercase()}</label>
          <label class="flex items-center gap-2"><input type="checkbox" bind:checked={badge.italic} />{m.studio_italic()}</label>
        </div>
        <label class="grid gap-1 text-sm">
          {m.studio_letter_spacing({ value: badge.letterSpacing })}
          <input type="range" min="-4" max="20" class="w-full" bind:value={badge.letterSpacing} />
        </label>
        <FillEditor label={m.studio_text_color()} bind:fill={badge.fill} />
        {:else}
        <div class="grid grid-cols-2 gap-3">
          <label class="grid gap-1 text-sm">
            {m.studio_label_font()}
            <select class="input w-full" bind:value={glyph.font}>
              {#each FONTS as f (f)}<option value={f}>{f.split(',')[0].replaceAll("'", '')}</option>{/each}
            </select>
          </label>
          <label class="grid gap-1 text-sm">
            {m.studio_label_weight()}
            <select class="input w-full" bind:value={glyph.weight}>
              <option value={400}>{m.studio_weight_regular()}</option>
              <option value={700}>{m.studio_weight_bold()}</option>
              <option value={900}>{m.studio_weight_black()}</option>
            </select>
          </label>
        </div>
        <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={glyph.italic} />{m.studio_italic()}</label>
        <label class="grid gap-1 text-sm">
          {m.studio_glyph_size({ value: glyph.sizePct })}
          <input type="range" min="30" max="100" class="w-full" bind:value={glyph.sizePct} />
        </label>
        {/if}
      {:else if mode === 'badge' && step === 'look'}
        <label class="grid gap-1 text-sm">
          {m.studio_cap()}
          <select class="input w-full" bind:value={badge.cap}>
            {#each CAPS as c (c)}<option value={c}>{capLabels[c]()}</option>{/each}
          </select>
        </label>
        {#if badge.cap === 'round'}
          <label class="grid gap-1 text-sm">
            {m.studio_label_radius({ value: badge.radius })}
            <input type="range" min="0" max="100" class="w-full" bind:value={badge.radius} />
          </label>
        {/if}
        <label class="grid gap-1 text-sm">
          {m.studio_badge_height({ value: badge.heightPct })}
          <input type="range" min="40" max="100" class="w-full" bind:value={badge.heightPct} />
        </label>
        <FillEditor label={m.studio_label_background()} bind:fill={badge.bgFill} />
        <div class="grid grid-cols-2 gap-3">
          <label class="grid gap-1 text-sm">
            {m.studio_border_color()}
            <FormColorPicker bind:value={badge.borderColor} />
          </label>
          <label class="grid gap-1 text-sm">
            {m.studio_border_width({ value: badge.borderWidth })}
            <input type="range" min="0" max="12" class="w-full" bind:value={badge.borderWidth} />
          </label>
        </div>
        <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={badge.shadow} />{m.studio_layer_shadow()}</label>
      {:else if mode === 'badge'}
      <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={badge.icon.enabled} />{m.studio_icon_enabled()}</label>
      {#if badge.icon.enabled}
        <div class="grid grid-cols-2 gap-3">
          <label class="grid gap-1 text-sm">
            {m.studio_icon_position()}
            <select class="input w-full" bind:value={badge.icon.position}>
              <option value="left">{m.studio_pos_left()}</option>
              <option value="right">{m.studio_pos_right()}</option>
              <option value="both">{m.studio_pos_both()}</option>
            </select>
          </label>
          <label class="mt-6 flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={badge.icon.filled} />{m.studio_layer_filled()}</label>
        </div>
        <FillEditor label={m.studio_layer_color()} bind:fill={badge.icon.fill} />
        <Button size="sm" onclick={() => (iconPickerOpen = !iconPickerOpen)}>{m.studio_icon_choose({ name: badge.icon.name })}</Button>
        {#if iconPickerOpen}
          <IconPicker {icons} selected={badge.icon.name} onpick={(name) => (badge.icon.name = name)} />
        {/if}
      {/if}
      {:else if step === 'look'}
        <FillEditor label={m.studio_text_color()} bind:fill={glyph.fill} />
        <div class="grid grid-cols-2 gap-3">
          <label class="grid gap-1 text-sm">
            {m.studio_outline_color()}
            <FormColorPicker bind:value={glyph.outlineColor} />
          </label>
          <label class="grid gap-1 text-sm">
            {m.studio_outline_width({ value: glyph.outlineWidth })}
            <input type="range" min="0" max="16" class="w-full" bind:value={glyph.outlineWidth} />
          </label>
        </div>
      {:else}
        <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={glyph.bgEnabled} />{m.studio_bg_enabled()}</label>
        {#if glyph.bgEnabled}<FillEditor label={m.studio_label_background()} bind:fill={glyph.bgFill} />{/if}
        <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={glyph.shadow} />{m.studio_layer_shadow()}</label>
      {/if}
    </div>
  </section>

  <div class="grid min-h-0 content-start gap-4 overflow-y-auto pr-1">
    <SectionCard title={m.studio_preview()}>
      <!-- Fond Discord sombre, tuiles collées : c'est le rendu réel dans un message. -->
      <div class="flex min-h-24 items-center overflow-x-auto rounded-md bg-[#313338] p-4">
        {#each previews as src, i (i)}<img {src} alt="" class="size-12 shrink-0" />{/each}
      </div>
      <p class="mt-2 text-xs text-on-surface-variant">{m.studio_slots({ count: tiles.length, free: free ?? '—' })}</p>
      {#if notEnoughRoom}<Callout variant="warning" class="mt-3">{m.studio_no_room()}</Callout>{/if}
      {#if slots && !slots.canUpload}<Callout variant="warning" class="mt-3">{m.studio_no_permission()}</Callout>{/if}
    </SectionCard>

    <SectionCard title={m.studio_export()}>
      <div class="grid gap-3">
        <label class="grid gap-1 text-sm">
          {m.studio_label_prefix()}
          <input class="input w-full" maxlength="24" bind:value={prefix} aria-describedby="studio-prefix-hint" />
          <span id="studio-prefix-hint" class="text-xs text-on-surface-variant">{m.studio_hint_prefix()}</span>
        </label>
        <Button variant="primary" icon="plus" fullWidth loading={busy} disabled={busy || tiles.length === 0 || notEnoughRoom || slots?.canUpload === false} onclick={create}>
          {m.studio_create({ count: tiles.length })}
        </Button>
        <Button icon="copy" fullWidth disabled={tiles.length === 0} onclick={downloadZip}>{m.studio_download_zip()}</Button>
        <Button icon="copy" fullWidth disabled={tiles.length === 0} onclick={downloadStrip}>{m.studio_download_strip()}</Button>
      {#if block}
        <div class="grid gap-2">
          <code class="block break-all rounded-md bg-surface-container p-3 text-xs">{block}</code>
          <div><Button size="sm" icon="copy" onclick={copy}>{m.studio_copy()}</Button></div>
          <p class="text-xs text-on-surface-variant">{m.studio_where_to_use()}</p>
        </div>
      {/if}
      </div>
    </SectionCard>
  </div>
</div>
