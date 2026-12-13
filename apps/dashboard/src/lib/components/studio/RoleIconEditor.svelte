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
    type IconSet,
    type Layer,
    type RoleShape,
    type ShapeSpec,
  } from '../../studio/roleIcon';
  import { MAX_IMAGE_BYTES, downloadBlob, readImageAsDataUrl, svgToPng } from '../../studio/render';
  import SectionCard from '../SectionCard.svelte';
  import Button from '../ui/Button.svelte';
  import Callout from '../ui/Callout.svelte';
  import FormColorPicker from '../FormColorPicker.svelte';
  import FillEditor from './FillEditor.svelte';
  import IconPicker from './IconPicker.svelte';

  const SHAPES: RoleShape[] = ['none', 'circle', 'rounded', 'hexagon', 'shield', 'star', 'diamond', 'scallop'];
  const shapeLabels: Record<RoleShape, () => string> = {
    none: m.studio_shape_none,
    circle: m.studio_shape_circle,
    rounded: m.studio_shape_rounded,
    hexagon: m.studio_shape_hexagon,
    shield: m.studio_shape_shield,
    star: m.studio_shape_star,
    diamond: m.studio_shape_diamond,
    scallop: m.studio_shape_scallop,
  };
  const FONTS = ['Arial, sans-serif', 'Georgia, serif', "'Courier New', monospace", 'Impact, sans-serif', "'Trebuchet MS', sans-serif"];

  let icons = $state<IconSet | null>(null);
  let shape = $state<ShapeSpec>(defaultShape());
  const firstLayer = newLayer('icon', { name: 'crown' });
  let layers = $state<Layer[]>([firstLayer]);
  let selectedId = $state(firstLayer.id);
  let pickerOpen = $state(false);
  let roleId = $state('');
  let emojiName = $state('role_icon');
  let busy = $state(false);

  const selected = $derived(layers.find((l) => l.id === selectedId) ?? null);
  const roles = $derived((dashboardStore.state.discordRoles ?? []) as Array<{ id: string; name: string; color?: string }>);
  const svg = $derived(icons ? buildRoleIconSvg(shape, layers, icons) : '');
  const previewSrc = $derived(svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : '');
  const role = $derived(roles.find((r) => r.id === roleId));

  onMount(async () => {
    icons = (await import('../../studio/lucideIcons.json')).default as IconSet;
  });

  function addLayer(kind: Layer['kind'], patch: Partial<Layer> = {}) {
    const layer = newLayer(kind, patch);
    layers = [...layers, layer];
    selectedId = layer.id;
  }

  function pickIcon(name: string) {
    // Choisir dans la bibliothèque remplace l'icône sélectionnée, ou en ajoute une.
    if (selected?.kind === 'icon') selected.name = name;
    else addLayer('icon', { name });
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
    const copy = { ...layer, id: Math.random().toString(36).slice(2, 8), fill: { ...layer.fill }, x: layer.x + 12, y: layer.y + 12 };
    layers = [...layers, copy];
    selectedId = copy.id;
  }

  function remove(id: string) {
    layers = layers.filter((l) => l.id !== id);
    if (selectedId === id) selectedId = layers.at(-1)?.id ?? '';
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

<div class="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
  <div class="grid content-start gap-4">
    <SectionCard title={m.studio_shape_title()}>
      <div class="grid gap-3">
        <label class="grid gap-1 text-sm">
          {m.studio_shape_type()}
          <select class="input w-full" bind:value={shape.type}>
            {#each SHAPES as s (s)}<option value={s}>{shapeLabels[s]()}</option>{/each}
          </select>
        </label>
        {#if shape.type !== 'none'}
          {#if shape.type === 'rounded'}
            <label class="grid gap-1 text-sm">
              {m.studio_label_radius({ value: shape.radius })}
              <input type="range" min="0" max="100" class="w-full" bind:value={shape.radius} />
            </label>
          {/if}
          <label class="grid gap-1 text-sm">
            {m.studio_shape_scale({ value: shape.scale })}
            <input type="range" min="40" max="100" class="w-full" bind:value={shape.scale} />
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
        {/if}
      </div>
    </SectionCard>

    <SectionCard title={m.studio_layers()}>
      <ul class="mb-3 grid gap-1">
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
      <div class="flex flex-wrap gap-2">
        <Button size="sm" icon="plus" onclick={() => (pickerOpen = !pickerOpen)}>{m.studio_add_icon()}</Button>
        <Button size="sm" icon="plus" onclick={() => addLayer('text')}>{m.studio_add_text()}</Button>
        <label class="inline-flex cursor-pointer items-center gap-1 rounded-md border px-3 py-1.5 text-sm">
          {m.studio_add_image()}
          <input type="file" accept="image/*" class="sr-only" onchange={upload} />
        </label>
      </div>
      {#if pickerOpen}
        <div class="mt-3"><IconPicker {icons} selected={selected?.kind === 'icon' ? selected.name : ''} onpick={pickIcon} /></div>
      {/if}
    </SectionCard>

    {#if selected}
      <SectionCard title={m.studio_layer_settings()}>
        <div class="grid gap-3">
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
          <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={selected.shadow} />{m.studio_layer_shadow()}</label>
          <label class="flex items-center gap-2 text-sm"><input type="checkbox" bind:checked={selected.flipX} />{m.studio_layer_flip()}</label>
        </div>
      </SectionCard>
    {/if}
  </div>

  <div class="grid content-start gap-4 lg:sticky lg:top-4">
    <SectionCard title={m.studio_preview()}>
      <div class="flex justify-center rounded-md p-4" style="background: repeating-conic-gradient(#8883 0% 25%, transparent 0% 50%) 50% / 20px 20px">
        {#if previewSrc}<img src={previewSrc} alt={m.studio_preview()} width={ICON_SIZE} height={ICON_SIZE} class="size-56" />{/if}
      </div>
      <!-- Le rendu réel d'une icône de rôle : 20 px à côté du nom, sur fond Discord. -->
      <div class="mt-3 flex items-center gap-2 rounded-md bg-[#313338] px-3 py-2 text-sm font-semibold" style:color={role?.color && role.color !== '#000000' ? role.color : '#f2f3f5'}>
        {#if previewSrc}<img src={previewSrc} alt="" class="size-5" />{/if}
        {role?.name ?? 'Captain Astro'}
      </div>
    </SectionCard>

    <SectionCard title={m.studio_export()}>
      <div class="grid gap-3">
        <Button icon="copy" onclick={download}>{m.studio_download_png()}</Button>

        <label class="grid gap-1 text-sm">
          {m.studio_pick_role()}
          <select class="input w-full" bind:value={roleId}>
            <option value="">—</option>
            {#each roles as r (r.id)}<option value={r.id}>{r.name}</option>{/each}
          </select>
        </label>
        <Button variant="primary" loading={busy} disabled={!roleId || busy || !svg} onclick={applyToRole}>{m.studio_apply_role()}</Button>
        <Callout variant="info">{m.studio_role_requirement()}</Callout>

        <label class="grid gap-1 text-sm">
          {m.studio_emoji_name()}
          <input class="input w-full" maxlength="32" bind:value={emojiName} />
        </label>
        <Button loading={busy} disabled={busy || !svg} onclick={sendAsEmoji}>{m.studio_send_emoji()}</Button>
      </div>
    </SectionCard>
  </div>
</div>
