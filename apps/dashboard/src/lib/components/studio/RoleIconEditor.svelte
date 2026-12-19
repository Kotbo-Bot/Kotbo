<script lang="ts">
  /**
   * Éditeur d'icône de rôle : une forme, des calques (icône, texte, image),
   * puis export PNG, pose directe sur un rôle ou envoi comme emoji.
   */
  import { onMount } from 'svelte';
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { setRoleIcon, uploadGuildEmoji, sanitizeEmojiName } from '../../api';
  import {
    ICON_SIZE,
    buildRoleIconSvg,
    defaultShape,
    newLayer,
    shapeMarkup,
    type IconSet,
    type Layer,
    type RoleShape,
    type ShapeSpec,
  } from '@kotbo/shared/studio';
  import { MAX_IMAGE_BYTES, downloadBlob, readImageAsDataUrl, svgToPng } from '../../studio/render';
  import SectionCard from '../SectionCard.svelte';
  import Button from '../ui/Button.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import FormColorPicker from '../FormColorPicker.svelte';
  import FillEditor from './FillEditor.svelte';
  import IconPicker from './IconPicker.svelte';
  import ShadowEditor from './ShadowEditor.svelte';

  const SHAPES: RoleShape[] = [
    'none', 'circle', 'rounded', 'flower', 'seal', 'scallop', 'shield', 'crest', 'shieldWide', 'shieldRound', 'banner', 'hexagon', 'diamond', 'star', 'triangle',
  ];
  const shapeLabels: Record<RoleShape, () => string> = {
    none: m.studio_shape_none,
    circle: m.studio_shape_circle,
    rounded: m.studio_shape_rounded,
    hexagon: m.studio_shape_hexagon,
    shield: m.studio_shape_shield,
    star: m.studio_shape_star,
    diamond: m.studio_shape_diamond,
    scallop: m.studio_shape_scallop,
    flower: m.studio_shape_flower,
    seal: m.studio_shape_seal,
    crest: m.studio_shape_crest,
    shieldWide: m.studio_shape_shield_wide,
    shieldRound: m.studio_shape_shield_round,
    banner: m.studio_shape_banner,
    triangle: m.studio_shape_triangle,
  };
  type Step = 'icons' | 'shape' | 'layers';
  const FONTS = ['Arial, sans-serif', 'Georgia, serif', "'Courier New', monospace", 'Impact, sans-serif', "'Trebuchet MS', sans-serif"];

  let icons = $state<IconSet | null>(null);
  let shape = $state<ShapeSpec>(defaultShape());
  const firstLayer = newLayer('icon', { name: 'crown' });
  let layers = $state<Layer[]>([firstLayer]);
  let selectedId = $state(firstLayer.id);
  let step = $state<Step>('icons');
  let multi = $state(false);
  let freeSize = $state(false);
  let canvas = $state<HTMLDivElement>();
  let guideX = $state(false);
  let guideY = $state(false);
  let roleId = $state('');
  let emojiName = $state('role_icon');
  let busy = $state(false);

  const selected = $derived(layers.find((l) => l.id === selectedId) ?? null);
  const roles = $derived((dashboardStore.state.discordRoles ?? []) as Array<{ id: string; name: string; color?: string }>);
  const svg = $derived(icons ? buildRoleIconSvg(shape, layers, icons) : '');
  const previewSrc = $derived(svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : '');
  const role = $derived(roles.find((r) => r.id === roleId));

  onMount(async () => {
    icons = (await import('@kotbo/shared/studio/icons.json')).default as IconSet;
  });

  function addLayer(kind: Layer['kind'], patch: Partial<Layer> = {}) {
    const layer = newLayer(kind, patch);
    layers = [...layers, layer];
    selectedId = layer.id;
  }

  function pickIcon(name: string) {
    // Choisir dans la bibliothèque remplace l'icône sélectionnée, ou en ajoute une ;
    // en mode « plusieurs icônes », chaque clic en ajoute une.
    if (!multi && selected?.kind === 'icon') selected.name = name;
    else addLayer('icon', { name });
    if (!multi) step = 'layers';
  }

  function move(id: string, delta: number) {
    const i = layers.findIndex((l) => l.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= layers.length) return;
    const next = [...layers];
    [next[i], next[j]] = [next[j], next[i]];
    layers = next;
  }

  function duplicate(layer: Layer) {
    const copy = { ...layer, id: Math.random().toString(36).slice(2, 8), fill: { ...layer.fill }, shadowStyle: { ...layer.shadowStyle }, x: layer.x + 12, y: layer.y + 12 };
    layers = [...layers, copy];
    selectedId = copy.id;
  }

  function remove(id: string) {
    layers = layers.filter((l) => l.id !== id);
    if (selectedId === id) selectedId = layers.at(-1)?.id ?? '';
  }

  // --- Édition directe sur l'aperçu : déplacer, redimensionner, tourner.
  type Drag = { mode: 'move' | 'resize' | 'rotate'; id: string; sx: number; sy: number; x0: number; y0: number; cx: number; cy: number; k: number };
  let drag: Drag | null = null;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  function begin(e: PointerEvent, layer: Layer, mode: Drag['mode']) {
    if (!canvas) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    selectedId = layer.id;
    step = 'layers';
    const r = canvas.getBoundingClientRect();
    const k = r.width / ICON_SIZE;
    drag = { mode, id: layer.id, sx: e.clientX, sy: e.clientY, x0: layer.x, y0: layer.y, cx: r.left + (ICON_SIZE / 2 + layer.x) * k, cy: r.top + (ICON_SIZE / 2 + layer.y) * k, k };
  }

  function onmove(e: PointerEvent) {
    const layer = drag && layers.find((l) => l.id === drag!.id);
    if (!drag || !layer) return;
    if (drag.mode === 'move') {
      let x = clamp(drag.x0 + (e.clientX - drag.sx) / drag.k, -128, 128);
      let y = clamp(drag.y0 + (e.clientY - drag.sy) / drag.k, -128, 128);
      // Aimant au centre du cadre, avec un repère visible.
      guideX = Math.abs(x) < 4;
      guideY = Math.abs(y) < 4;
      if (guideX) x = 0;
      if (guideY) y = 0;
      layer.x = Math.round(x);
      layer.y = Math.round(y);
    } else if (drag.mode === 'resize') {
      // La poignée d'un coin est à `taille × √2 / 2` du centre.
      layer.size = Math.round(clamp((Math.hypot(e.clientX - drag.cx, e.clientY - drag.cy) * 2) / Math.SQRT2 / drag.k, 16, 256));
    } else {
      let a = (Math.atan2(e.clientY - drag.cy, e.clientX - drag.cx) * 180) / Math.PI + 90;
      a = ((((a + 180) % 360) + 360) % 360) - 180;
      layer.rotation = Math.round(e.shiftKey ? Math.round(a / 15) * 15 : a);
    }
  }

  function onend() {
    drag = null;
    guideX = guideY = false;
  }

  /** Flèches : 1 px (10 avec Maj) ; Suppr retire le calque. */
  function onkey(e: KeyboardEvent, layer: Layer) {
    const d = e.shiftKey ? 10 : 1;
    const move: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
    if (move[e.key]) {
      e.preventDefault();
      layer.x = clamp(layer.x + move[e.key][0], -128, 128);
      layer.y = clamp(layer.y + move[e.key][1], -128, 128);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      remove(layer.id);
    }
  }

  const boxStyle = (l: Layer) => {
    const size = (l.size / ICON_SIZE) * 100;
    return `left:${((ICON_SIZE / 2 + l.x - l.size / 2) / ICON_SIZE) * 100}%;top:${((ICON_SIZE / 2 + l.y - l.size / 2) / ICON_SIZE) * 100}%;width:${size}%;height:${size}%;transform:rotate(${l.rotation}deg)`;
  };

  /** Taille simple : largeur et hauteur ensemble. Dimensions libres : chacune son curseur. */
  function setShapeSize(e: Event & { currentTarget: HTMLInputElement }) {
    const v = Number(e.currentTarget.value);
    shape.width = v;
    shape.height = v;
  }

  async function upload(e: Event & { currentTarget: HTMLInputElement }) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast.error(m.studio_not_image());
    addLayer('image', { image: await readImageAsDataUrl(file), size: 150 });
  }

  /** Le PNG final, ou une erreur lisible si Discord le refuserait. */
  async function makePng(): Promise<Blob | null> {
    try {
      const blob = await svgToPng(svg);
      if (blob.size > MAX_IMAGE_BYTES) {
        toast.error(m.studio_too_big());
        return null;
      }
      return blob;
    } catch {
      toast.error(m.studio_render_failed());
      return null;
    }
  }

  async function download() {
    const blob = await makePng();
    if (blob) downloadBlob(blob, 'role-icon.png');
  }

  async function applyToRole() {
    if (!roleId || busy) return;
    busy = true;
    try {
      const blob = await makePng();
      if (blob && (await setRoleIcon(roleId, blob))) toast.success(m.studio_role_done({ name: role?.name ?? '' }));
    } finally {
      busy = false;
    }
  }

  async function sendAsEmoji() {
    if (busy) return;
    busy = true;
    try {
      const blob = await makePng();
      if (!blob) return;
      const name = sanitizeEmojiName(emojiName) || 'role_icon';
      const result = await uploadGuildEmoji(new File([blob], `${name}.png`, { type: 'image/png' }), name);
      toast.success(m.studio_emoji_done({ mention: result.created?.mention ?? name }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.studio_failed());
    } finally {
      busy = false;
    }
  }
</script>

<div class="grid gap-4 lg:h-[calc(100dvh-12rem)] lg:min-h-[34rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
  <section class="section-card flex min-h-0 flex-col gap-3 p-4">
    <Segmented
      stretch
      label={m.studio_tab_role()}
      value={step}
      onchange={(v) => (step = v)}
      options={[
        { value: 'icons', label: m.studio_step_icons() },
        { value: 'shape', label: m.studio_step_shape() },
        { value: 'layers', label: m.studio_step_layers({ count: layers.length }) },
      ]}
    />

    <div class="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto pr-1">
      {#if step === 'icons'}
        <div class="flex flex-wrap items-center justify-between gap-2">
          <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={multi} />{m.studio_multi_icons()}</label>
          <div class="flex flex-wrap gap-2">
            <Button size="sm" icon="plus" onclick={() => { addLayer('text'); step = 'layers'; }}>{m.studio_add_text()}</Button>
            <label class="inline-flex cursor-pointer items-center gap-1 rounded-md border px-3 py-1.5 text-sm">
              {m.studio_add_image()}
              <input type="file" accept="image/*" class="sr-only" onchange={upload} />
            </label>
          </div>
        </div>
        <IconPicker {icons} selected={!multi && selected?.kind === 'icon' ? selected.name : ''} onpick={pickIcon} />
      {:else if step === 'shape'}
        <div class="grid grid-cols-5 gap-2 sm:grid-cols-6 xl:grid-cols-8" role="group" aria-label={m.studio_shape_type()}>
          {#each SHAPES as s (s)}
            <button
              type="button"
              title={shapeLabels[s]()}
              aria-label={shapeLabels[s]()}
              aria-pressed={shape.type === s}
              class="flex aspect-square items-center justify-center rounded-xl border p-2 hover:bg-surface-hover"
              class:border-primary={shape.type === s}
              class:bg-surface-selection={shape.type === s}
              onclick={() => (shape.type = s)}
            >
              {#if s === 'none'}
                <span class="text-xs text-on-surface-variant">{m.studio_shape_none()}</span>
              {:else}
                <!-- eslint-disable-next-line svelte/no-at-html-tags -- contours calculés par roleIcon.ts, jamais saisis -->
                <svg viewBox="0 0 256 256" class="size-full" aria-hidden="true">{@html shapeMarkup({ ...defaultShape(), type: s, scale: 96 }, 'currentColor')}</svg>
              {/if}
            </button>
          {/each}
        </div>
        {#if shape.type !== 'none'}
          <div class="grid gap-3 border-t pt-4">
            {#if shape.type === 'rounded'}
              <label class="grid gap-1 text-sm">
                {m.studio_label_radius({ value: shape.radius })}
                <input type="range" min="0" max="100" class="w-full" bind:value={shape.radius} />
              </label>
            {/if}
            <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={freeSize} />{m.studio_shape_free()}</label>
            {#if freeSize}
              <label class="grid gap-1 text-sm">
                {m.studio_shape_width({ value: shape.width })}
                <input type="range" min="30" max="130" class="w-full" bind:value={shape.width} />
              </label>
              <label class="grid gap-1 text-sm">
                {m.studio_shape_height({ value: shape.height })}
                <input type="range" min="30" max="130" class="w-full" bind:value={shape.height} />
              </label>
            {:else}
              <label class="grid gap-1 text-sm">
                {m.studio_shape_size({ value: shape.width })}
                <input type="range" min="30" max="130" class="w-full" value={shape.width} oninput={setShapeSize} />
              </label>
            {/if}
            <label class="grid gap-1 text-sm">
              {m.studio_layer_rotation({ value: shape.rotation })}
              <input type="range" min="-180" max="180" class="w-full" bind:value={shape.rotation} />
            </label>
            <FillEditor label={m.studio_shape_fill()} bind:fill={shape.fill} />
            <div class="grid grid-cols-2 gap-3">
              <label class="grid gap-1 text-sm">
                {m.studio_border_color()}
                <FormColorPicker bind:value={shape.stroke} />
              </label>
              <label class="grid gap-1 text-sm">
                {m.studio_border_width({ value: shape.strokeWidth })}
                <input type="range" min="0" max="16" class="w-full" bind:value={shape.strokeWidth} />
              </label>
            </div>
          </div>
        {/if}
      {:else}
        <ul class="grid gap-1">
          {#each layers as layer, i (layer.id)}
            <li class="flex items-center gap-1 rounded-md border p-1 text-sm" class:bg-primary-container={layer.id === selectedId}>
              <button type="button" class="flex-1 truncate px-2 py-1 text-left" onclick={() => (selectedId = layer.id)}>
                {layer.kind === 'icon' ? layer.name : layer.kind === 'text' ? `« ${layer.text} »` : m.studio_layer_image()}
              </button>
              <button type="button" class="px-1" aria-label={m.studio_layer_up()} disabled={i === layers.length - 1} onclick={() => move(layer.id, 1)}>↑</button>
              <button type="button" class="px-1" aria-label={m.studio_layer_down()} disabled={i === 0} onclick={() => move(layer.id, -1)}>↓</button>
              <button type="button" class="px-1" aria-label={m.studio_layer_duplicate()} onclick={() => duplicate(layer)}>⧉</button>
              <button type="button" class="px-1" aria-label={m.studio_layer_remove()} onclick={() => remove(layer.id)}>✕</button>
            </li>
          {/each}
        </ul>
        {#if layers.length === 0}
          <p class="py-6 text-center text-sm text-on-surface-variant">{m.studio_layers_empty()}</p>
        {/if}

        {#if selected}
          <div class="grid gap-3 border-t pt-4">
            {#if selected.kind === 'text'}
              <label class="grid gap-1 text-sm">
                {m.studio_text_content()}
                <input class="input w-full" maxlength="6" bind:value={selected.text} />
              </label>
              <label class="grid gap-1 text-sm">
                {m.studio_label_font()}
                <select class="input w-full" bind:value={selected.font}>
                  {#each FONTS as f (f)}<option value={f}>{f.split(',')[0].replaceAll("'", '')}</option>{/each}
                </select>
              </label>
            {/if}
            {#if selected.kind !== 'image'}
              <FillEditor label={m.studio_layer_color()} bind:fill={selected.fill} />
            {/if}
            <label class="grid gap-1 text-sm">
              {m.studio_layer_size({ value: selected.size })}
              <input type="range" min="16" max="256" class="w-full" bind:value={selected.size} />
            </label>
            <div class="grid grid-cols-2 gap-3">
              <label class="grid gap-1 text-sm">
                {m.studio_layer_x({ value: selected.x })}
                <input type="range" min="-128" max="128" class="w-full" bind:value={selected.x} />
              </label>
              <label class="grid gap-1 text-sm">
                {m.studio_layer_y({ value: selected.y })}
                <input type="range" min="-128" max="128" class="w-full" bind:value={selected.y} />
              </label>
            </div>
            <label class="grid gap-1 text-sm">
              {m.studio_layer_rotation({ value: selected.rotation })}
              <input type="range" min="-180" max="180" class="w-full" bind:value={selected.rotation} />
            </label>
            <label class="grid gap-1 text-sm">
              {m.studio_layer_opacity({ value: selected.opacity })}
              <input type="range" min="0" max="100" class="w-full" bind:value={selected.opacity} />
            </label>
            {#if selected.kind === 'icon'}
              <label class="grid gap-1 text-sm">
                {m.studio_layer_stroke({ value: selected.strokeWidth })}
                <input type="range" min="0.5" max="4" step="0.25" class="w-full" bind:value={selected.strokeWidth} />
              </label>
              <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={selected.filled} />{m.studio_layer_filled()}</label>
            {/if}
            <ShadowEditor bind:enabled={selected.shadow} bind:spec={selected.shadowStyle} max={32} />
            <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={selected.flipX} />{m.studio_layer_flip()}</label>
          </div>
        {/if}
      {/if}
    </div>
  </section>

  <div class="grid min-h-0 content-start gap-4 overflow-y-auto pr-1">
    <SectionCard title={m.studio_preview()}>
      <!-- Le canvas montre l'image finale ; les cadres par-dessus ne servent qu'à saisir un calque. -->
      <div class="flex justify-center rounded-md p-3" style="background: repeating-conic-gradient(#8883 0% 25%, transparent 0% 50%) 50% / 20px 20px">
        <div bind:this={canvas} class="relative aspect-square w-full max-w-56 touch-none select-none">
          {#if previewSrc}<img src={previewSrc} alt={m.studio_preview()} width={ICON_SIZE} height={ICON_SIZE} class="pointer-events-none size-full" draggable="false" />{/if}
          {#if guideX}<div class="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-error"></div>{/if}
          {#if guideY}<div class="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-error"></div>{/if}
          {#each layers as layer (layer.id)}
            {@const on = layer.id === selectedId}
            <div
              role="button"
              tabindex="0"
              aria-pressed={on}
              aria-label={layer.kind === 'icon' ? layer.name : layer.kind === 'text' ? layer.text : m.studio_layer_image()}
              class="absolute cursor-move focus-visible:outline-2 focus-visible:outline-primary"
              class:outline-2={on}
              class:outline-primary={on}
              style={boxStyle(layer)}
              onpointerdown={(e) => begin(e, layer, 'move')}
              onpointermove={onmove}
              onpointerup={onend}
              onpointercancel={onend}
              onkeydown={(e) => onkey(e, layer)}
              onfocus={() => (selectedId = layer.id)}
            >
              {#if on}
                {#each ['-left-1.5 -top-1.5 cursor-nwse-resize', '-right-1.5 -top-1.5 cursor-nesw-resize', '-bottom-1.5 -left-1.5 cursor-nesw-resize', '-bottom-1.5 -right-1.5 cursor-nwse-resize'] as pos (pos)}
                  <span class="absolute size-3 rounded-sm border-2 border-primary bg-surface {pos}" onpointerdown={(e) => begin(e, layer, 'resize')} role="presentation"></span>
                {/each}
                <span class="pointer-events-none absolute -top-6 left-1/2 h-4 w-px bg-primary"></span>
                <span class="absolute -top-8 left-1/2 size-3.5 -translate-x-1/2 cursor-grab rounded-full border-2 border-primary bg-surface" onpointerdown={(e) => begin(e, layer, 'rotate')} role="presentation"></span>
              {/if}
            </div>
          {/each}
        </div>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!selected} onclick={() => selected && ((selected.x = 0), (selected.y = 0))}>{m.studio_center()}</Button>
        <Button size="sm" disabled={!selected} onclick={() => selected && duplicate(selected)}>{m.studio_layer_duplicate()}</Button>
        <Button size="sm" variant="danger" disabled={!selected} onclick={() => selected && remove(selected.id)}>{m.studio_layer_remove()}</Button>
        <span class="ml-auto text-xs text-on-surface-variant">{m.studio_edit_hint()}</span>
      </div>
      <!-- Le rendu réel d'une icône de rôle : 20 px à côté du nom, sur fond Discord. -->
      <div class="mt-3 flex items-center gap-2 rounded-md bg-[#313338] px-3 py-2 text-sm font-semibold" style:color={role?.color && role.color !== '#000000' ? role.color : '#f2f3f5'}>
        {#if previewSrc}<img src={previewSrc} alt="" class="size-5" />{/if}
        {role?.name ?? 'Captain Astro'}
      </div>
    </SectionCard>

    <SectionCard title={m.studio_export()}>
      <div class="grid gap-3">
        <label class="grid gap-1 text-sm font-medium">
          {m.studio_pick_role()}
          <select class="input w-full" bind:value={roleId}>
            <option value="">—</option>
            {#each roles as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
          </select>
        </label>
        <Button variant="primary" fullWidth loading={busy} disabled={!roleId || busy || !svg} onclick={applyToRole}>{m.studio_apply_role()}</Button>
        <p class="text-xs text-on-surface-variant">{m.studio_role_requirement()}</p>
        <div class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t pt-3">
          <input class="input w-full" maxlength="32" aria-label={m.studio_emoji_name()} placeholder={m.studio_emoji_name()} bind:value={emojiName} />
          <Button loading={busy} disabled={busy || !svg} onclick={sendAsEmoji}>{m.studio_send_emoji()}</Button>
        </div>
        <Button icon="copy" fullWidth onclick={download}>{m.studio_download_png()}</Button>
      </div>
    </SectionCard>
  </div>
</div>
