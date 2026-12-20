<script lang="ts">
  /** Éditeur de stickers à calques : on glisse, redimensionne et fait pivoter directement sur l'aperçu. */
  import { m } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { importImageFile } from '../../imageImport';
  import { measureText, svgDataUrl } from '../../studio/render';
  import { BANNER_FONT } from '../../studio/banner';
  import { buildStickerSvg, newStickerLayer, STICKER_MAX_LAYERS, STICKER_SIZE, type StickerLayer } from '../../studio/sticker';
  import FormColorPicker from '../FormColorPicker.svelte';
  import Papicon from '../Papicon.svelte';
  import { Button } from '../ui';

  let { layers = $bindable([]) }: { layers: StickerLayer[] } = $props();

  let selectedId = $state<string | null>(null);
  let overlay = $state<SVGSVGElement | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let drag: { mode: 'move' | 'scale' | 'rotate'; dx: number; dy: number; ax: number; ay: number; bw: number; bh: number; size: number; w: number; h: number } | null = null;

  // Historique : un instantané avant chaque geste (glisser, saisie, bouton), 50 pas au plus.
  let past = $state<string[]>([]);
  let future = $state<string[]>([]);
  const snap = () => JSON.stringify($state.snapshot(layers));
  function commit() {
    past.push(snap());
    if (past.length > 50) past.shift();
    future = [];
  }
  function restore(from: string[], to: string[]) {
    const prev = from.pop();
    if (prev === undefined) return;
    to.push(snap());
    layers = JSON.parse(prev) as StickerLayer[];
    if (!layers.some((l) => l.id === selectedId)) selectedId = null;
  }
  const undo = () => restore(past, future);
  const redo = () => restore(future, past);

  const selected = $derived(layers.find((l) => l.id === selectedId) ?? null);
  const svg = $derived(buildStickerSvg(layers));
  const full = $derived(layers.length >= STICKER_MAX_LAYERS);

  function bounds(l: StickerLayer): { w: number; h: number } {
    if (l.kind === 'image') return { w: l.w, h: l.h };
    return { w: measureText(l.text.trim() || ' ', BANNER_FONT, 800, false, l.size, 0) + l.size * 0.2, h: l.size * 1.2 };
  }

  const label = (l: StickerLayer) => (l.kind === 'text' ? l.text.trim() || m.sticker_layer_text() : m.sticker_layer_image());

  function add(layer: StickerLayer) {
    commit();
    layers.push(layer);
    selectedId = layer.id;
  }

  const addText = () => add(newStickerLayer('text', { text: m.sticker_new_text() }));

  async function addImage(file: File | undefined) {
    if (!file) return;
    const result = await importImageFile(file, 1024);
    if ('error' in result) return void toast.error(m.imgp_unreadable());
    const img = new Image();
    img.src = result.dataUrl;
    try {
      await img.decode();
    } catch {
      return void toast.error(m.imgp_unreadable());
    }
    const scale = (STICKER_SIZE * 0.75) / Math.max(img.naturalWidth, img.naturalHeight);
    add(newStickerLayer('image', { src: result.dataUrl, w: img.naturalWidth * scale, h: img.naturalHeight * scale }));
  }

  function duplicate() {
    if (!selected || full) return;
    add({ ...selected, id: newStickerLayer('text').id, x: selected.x + 14, y: selected.y + 14 });
  }

  function remove() {
    if (!selected) return;
    commit();
    layers.splice(layers.indexOf(selected), 1);
    selectedId = null;
  }

  function reorder(l: StickerLayer, by: number) {
    const from = layers.indexOf(l);
    const to = from + by;
    if (to < 0 || to >= layers.length) return;
    commit();
    layers.splice(from, 1);
    layers.splice(to, 0, l);
  }

  function point(e: PointerEvent): { x: number; y: number } {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(overlay!.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  }

  function start(e: PointerEvent, l: StickerLayer, mode: 'move' | 'scale' | 'rotate') {
    e.stopPropagation();
    selectedId = l.id;
    const p = point(e);
    const b = bounds(l);
    const a = (l.rot * Math.PI) / 180;
    // Coin haut gauche (opposé à la poignée), une fois le calque pivoté.
    const ax = l.x + (-b.w / 2) * Math.cos(a) - (-b.h / 2) * Math.sin(a);
    const ay = l.y + (-b.w / 2) * Math.sin(a) + (-b.h / 2) * Math.cos(a);
    commit();
    drag = { mode, dx: l.x - p.x, dy: l.y - p.y, ax, ay, bw: b.w, bh: b.h, size: l.size, w: l.w, h: l.h };
    overlay!.setPointerCapture(e.pointerId);
  }

  function onMove(e: PointerEvent) {
    if (!drag || !selected) return;
    const p = point(e);
    if (drag.mode === 'move') {
      selected.x = Math.round(Math.min(STICKER_SIZE, Math.max(0, p.x + drag.dx)));
      selected.y = Math.round(Math.min(STICKER_SIZE, Math.max(0, p.y + drag.dy)));
    } else if (drag.mode === 'rotate') {
      let deg = (Math.atan2(p.y - selected.y, p.x - selected.x) * 180) / Math.PI + 90;
      // Aimante aux angles droits, comme Canva.
      for (const snap of [0, 90, 180, 270, 360, -90, -180]) if (Math.abs(deg - snap) < 4) deg = snap;
      selected.rot = Math.round(((deg % 360) + 360) % 360);
    } else {
      let k = Math.max(0.1, Math.hypot(p.x - drag.ax, p.y - drag.ay) / Math.hypot(drag.bw, drag.bh));
      if (selected.kind === 'text') {
        selected.size = Math.round(Math.min(300, Math.max(12, drag.size * k)));
        k = selected.size / drag.size;
      } else {
        selected.w = Math.max(16, drag.w * k);
        selected.h = Math.max(16, drag.h * k);
        k = selected.w / drag.w;
      }
      // Le centre suit pour que le coin opposé reste en place.
      const a = (selected.rot * Math.PI) / 180;
      selected.x = drag.ax + (drag.bw * k / 2) * Math.cos(a) - (drag.bh * k / 2) * Math.sin(a);
      selected.y = drag.ay + (drag.bw * k / 2) * Math.sin(a) + (drag.bh * k / 2) * Math.cos(a);
    }
  }

  function onKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && !(e.target as HTMLElement).closest('input,textarea')) {
      const key = e.key.toLowerCase();
      if (key === 'z') (e.shiftKey ? redo : undo)();
      else if (key === 'y') redo();
      else return;
      return e.preventDefault();
    }
    if (!selected || (e.target as HTMLElement).closest('input,textarea')) return;
    const step = e.shiftKey ? 10 : 1;
    if (e.key.startsWith('Arrow') && !e.repeat) commit();
    if (e.key === 'Delete' || e.key === 'Backspace') remove();
    else if (e.key === 'ArrowLeft') selected.x -= step;
    else if (e.key === 'ArrowRight') selected.x += step;
    else if (e.key === 'ArrowUp') selected.y -= step;
    else if (e.key === 'ArrowDown') selected.y += step;
    else return;
    e.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]" role="application" aria-label={m.sticker_canvas()} tabindex="0" onkeydown={onKey}>
  <div class="grid content-start gap-3">
    <div class="flex flex-wrap gap-2">
      <Button size="sm" icon="plus" disabled={full} onclick={addText}>{m.sticker_add_text()}</Button>
      <Button size="sm" icon="image" disabled={full} onclick={() => fileInput?.click()}>{m.sticker_add_image()}</Button>
      <span class="ml-auto flex gap-1">
        <Button size="sm" variant="ghost" icon="undo" aria-label={m.sticker_undo()} disabled={!past.length} onclick={undo} />
        <Button size="sm" variant="ghost" class="[&_svg]:-scale-x-100" icon="undo" aria-label={m.sticker_redo()} disabled={!future.length} onclick={redo} />
      </span>
      <input bind:this={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" class="hidden" onchange={(e) => { void addImage(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
    </div>

    <div class="relative mx-auto aspect-square w-full max-w-[26rem] overflow-hidden rounded-md bg-[#313338] [background-image:conic-gradient(#3a3d44_25%,transparent_0_50%,#3a3d44_0_75%,transparent_0)] [background-size:20px_20px]">
      <img src={svgDataUrl(svg)} alt="" class="pointer-events-none absolute inset-0 size-full select-none" draggable="false" />
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <svg
        bind:this={overlay}
        viewBox="0 0 {STICKER_SIZE} {STICKER_SIZE}"
        class="absolute inset-0 size-full touch-none"
        onpointermove={onMove}
        onpointerup={() => (drag = null)}
        onpointerdown={() => (selectedId = null)}
      >
        {#each layers as l (l.id)}
          {@const b = bounds(l)}
          {#if !l.hidden}
            <g transform="rotate({l.rot} {l.x} {l.y})">
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <rect
                x={l.x - b.w / 2} y={l.y - b.h / 2} width={b.w} height={b.h}
                fill="transparent" class="cursor-move"
                stroke={l.id === selectedId ? '#6366f1' : 'none'} stroke-width="1.5"
                onpointerdown={(e) => start(e, l, 'move')}
              />
              {#if l.id === selectedId}
                <line x1={l.x} y1={l.y - b.h / 2} x2={l.x} y2={l.y - b.h / 2 - 18} stroke="#6366f1" stroke-width="1.5" />
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <circle cx={l.x} cy={l.y - b.h / 2 - 18} r="6" fill="#fff" stroke="#6366f1" stroke-width="2" class="cursor-grab" onpointerdown={(e) => start(e, l, 'rotate')} />
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <rect x={l.x + b.w / 2 - 6} y={l.y + b.h / 2 - 6} width="12" height="12" fill="#fff" stroke="#6366f1" stroke-width="2" class="cursor-nwse-resize" onpointerdown={(e) => start(e, l, 'scale')} />
              {/if}
            </g>
          {/if}
        {/each}
      </svg>
    </div>

    {#if selected}
      <!-- Un instantané au début de chaque saisie ou glissé de curseur. -->
      <div class="grid gap-3 rounded-md border border-outline-variant p-3" role="group" aria-label={m.sticker_layers()} onpointerdowncapture={commit} onfocusincapture={(e) => { if ((e.target as HTMLElement).matches('input[type=text],input:not([type])')) commit(); }}>
        {#if selected.kind === 'text'}
          <label class="grid gap-1 text-sm">{m.studio_label_text()}<input class="input w-full" maxlength="20" bind:value={selected.text} /></label>
          <div class="grid grid-cols-2 gap-3">
            <label class="grid gap-1 text-sm">{m.studio_text_color()}<FormColorPicker bind:value={selected.color} /></label>
            <label class="grid gap-1 text-sm">{m.studio_outline_color()}<FormColorPicker bind:value={selected.outline} /></label>
          </div>
          <label class="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={!!selected.color2} onchange={(e) => (selected.color2 = e.currentTarget.checked ? '#fbbf24' : '')} />
            {m.sticker_gradient()}
          </label>
          {#if selected.color2}<label class="grid gap-1 text-sm">{m.sticker_gradient_end()}<FormColorPicker bind:value={selected.color2} /></label>{/if}
          <label class="grid gap-1 text-sm">{m.sticker_size()}<input type="range" min="12" max="300" bind:value={selected.size} /></label>
        {/if}
        <label class="grid gap-1 text-sm">{m.sticker_rotation()}<input type="range" min="0" max="359" bind:value={selected.rot} /></label>
        <label class="grid gap-1 text-sm">{m.sticker_opacity()}<input type="range" min="0.1" max="1" step="0.05" bind:value={selected.opacity} /></label>
        <label class="grid gap-1 text-sm">{m.sticker_blur()}<input type="range" min="0" max="12" bind:value={selected.blur} /></label>
        <label class="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!!selected.shadow} onchange={(e) => (selected.shadow = e.currentTarget.checked ? '#000000' : '')} />
          {m.sticker_shadow()}
        </label>
        {#if selected.shadow}<label class="grid gap-1 text-sm">{m.sticker_shadow_color()}<FormColorPicker bind:value={selected.shadow} /></label>{/if}
      </div>
    {/if}
  </div>

  <div class="grid content-start gap-2">
    <h3 class="text-sm font-medium">{m.sticker_layers()} ({layers.length}/{STICKER_MAX_LAYERS})</h3>
    {#each [...layers].reverse() as l (l.id)}
      <div class="flex items-center gap-1 rounded-md border px-2 py-1 {l.id === selectedId ? 'border-primary bg-primary/10' : 'border-outline-variant'}">
        <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left text-sm" onclick={() => (selectedId = l.id)}>
          {#if l.kind === 'image'}<img src={l.src} alt="" class="size-6 rounded object-cover" />{:else}<Papicon icon="type" size={16} />{/if}
          <span class="truncate" class:opacity-50={l.hidden}>{label(l)}</span>
        </button>
        <Button size="sm" variant="ghost" icon={l.hidden ? 'eye-off' : 'eye'} aria-label={l.hidden ? m.sticker_show() : m.sticker_hide()} onclick={() => (l.hidden = !l.hidden)} />
        <Button size="sm" variant="ghost" icon="arrow-up" aria-label={m.sticker_front()} disabled={layers.indexOf(l) === layers.length - 1} onclick={() => reorder(l, 1)} />
        <Button size="sm" variant="ghost" icon="arrow-down" aria-label={m.sticker_back()} disabled={layers.indexOf(l) === 0} onclick={() => reorder(l, -1)} />
      </div>
    {:else}
      <p class="text-xs text-on-surface-variant">{m.sticker_no_layer()}</p>
    {/each}
    {#if selected}
      <div class="flex gap-2">
        <Button size="sm" icon="copy" disabled={full} onclick={duplicate}>{m.sticker_duplicate()}</Button>
        <Button size="sm" variant="danger" icon="trash-2" onclick={remove}>{m.sticker_delete()}</Button>
      </div>
    {/if}
  </div>
</div>
