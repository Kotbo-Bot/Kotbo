<script lang="ts">
  /**
   * Éditeur des cartes d'arrivée, de départ et de boost : on déplace les éléments
   * sur l'aperçu, la page Annonces garde la main sur l'enregistrement.
   */
  import {
    CARD_HEIGHT, CARD_WIDTH, MAX_CARD_ELEMENTS, cardPalette, defaultCardDesign,
    type CardDesign, type CardElement, type CardKind,
  } from '@kotbo/shared/welcomeCard';
  import { m } from '../../i18n';
  import { contrastRatio } from '../../studio/contrast';
  import { Button, Modal } from '../ui';
  import CardCanvas from './CardCanvas.svelte';

  let { open = $bindable(false), design = $bindable(), fallback, imageUrl = null, kind, disabled = false }: {
    open?: boolean;
    /** `null` = carte par défaut. */
    design: CardDesign | null;
    fallback: CardDesign;
    imageUrl?: string | null;
    kind: CardKind;
    disabled?: boolean;
  } = $props();

  const current = $derived(design ?? fallback);
  let selectedId = $state('');
  const selected = $derived(current.elements.find((e) => e.id === selectedId) ?? null);
  let stage = $state<HTMLDivElement>();

  // Toujours remplacé, jamais modifié sur place : la page compare à son dernier état enregistré.
  const commit = (next: CardDesign) => {
    if (!disabled) design = next;
  };
  const patch = (id: string, changes: Record<string, unknown>) =>
    commit({ ...current, elements: current.elements.map((e) => (e.id === id ? ({ ...e, ...changes } as CardElement) : e)) });

  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)));
  const move = (e: CardElement, x: number, y: number) => patch(e.id, { x: clamp(x, 0, CARD_WIDTH), y: clamp(y, 0, CARD_HEIGHT) });

  function resize(e: CardElement, dx: number, dy: number) {
    if (e.type === 'avatar') patch(e.id, { size: clamp(e.size + dx * 2, 24, CARD_HEIGHT) });
    else if (e.type === 'text') patch(e.id, { size: clamp(e.size + dy, 8, 96) });
    else patch(e.id, { width: clamp(e.width + dx * 2, 1, CARD_WIDTH), height: clamp(e.height + dy * 2, 1, CARD_HEIGHT) });
  }

  let drag: { element: CardElement; mode: 'move' | 'resize'; sx: number; sy: number; k: number } | null = null;

  function begin(event: PointerEvent, element: CardElement, mode: 'move' | 'resize') {
    if (!stage || disabled) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    selectedId = element.id;
    drag = { element, mode, sx: event.clientX, sy: event.clientY, k: stage.getBoundingClientRect().width / CARD_WIDTH };
  }

  function onmove(event: PointerEvent) {
    if (!drag) return;
    const dx = (event.clientX - drag.sx) / drag.k;
    const dy = (event.clientY - drag.sy) / drag.k;
    if (drag.mode === 'resize') return resize(drag.element, dx, dy);
    // Aimant sur l'axe central.
    const x = drag.element.x + dx;
    move(drag.element, Math.abs(x - CARD_WIDTH / 2) < 8 ? CARD_WIDTH / 2 : x, drag.element.y + dy);
  }

  const onend = () => (drag = null);

  /** Flèches : 1 px (10 avec Maj) ; Suppr retire l'élément. */
  function onkey(event: KeyboardEvent, element: CardElement) {
    const d = event.shiftKey ? 10 : 1;
    const step: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
    if (step[event.key]) {
      event.preventDefault();
      move(element, element.x + step[event.key][0], element.y + step[event.key][1]);
    } else if (event.key === 'Delete') {
      event.preventDefault();
      remove(element.id);
    }
  }

  function box(e: CardElement): string {
    let width: number, height: number, top: number;
    if (e.type === 'avatar') [width, height] = [e.size, e.size];
    else if (e.type === 'rect') [width, height] = [e.width, e.height];
    // shortcut: largeur d'un texte estimée ; mesurer avec `measureText` si la saisie gêne.
    else [width, height] = [Math.min(CARD_WIDTH, Math.max(3, e.text.length) * e.size * 0.7), e.size * 1.2];
    top = e.type === 'text' ? e.y - e.size : e.y - height / 2;
    return `left:${((e.x - width / 2) / CARD_WIDTH) * 100}%;top:${(top / CARD_HEIGHT) * 100}%;width:${(width / CARD_WIDTH) * 100}%;height:${(height / CARD_HEIGHT) * 100}%`;
  }

  const label = (e: CardElement) => (e.type === 'avatar' ? m.wce_avatar() : e.type === 'rect' ? m.wce_shape() : e.text || m.wce_text());

  function add(type: 'text' | 'rect') {
    const id = `${type}-${Math.random().toString(36).slice(2, 8)}`;
    const element: CardElement = type === 'text'
      ? { id, type, x: 400, y: 150, size: 24, color: '#ffffff', bold: false, upper: false, text: m.wce_new_text() }
      : { id, type, x: 400, y: 250, width: 200, height: 4, radius: 2, color: '#5865f2' };
    commit({ ...current, elements: [...current.elements, element] });
    selectedId = id;
  }

  function remove(id: string) {
    commit({ ...current, elements: current.elements.filter((e) => e.id !== id) });
  }

  /** Les éléments se peignent dans l'ordre de la liste : reculer place derrière. */
  function reorder(id: string, delta: number) {
    const i = current.elements.findIndex((e) => e.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= current.elements.length) return;
    const elements = [...current.elements];
    [elements[i], elements[j]] = [elements[j], elements[i]];
    commit({ ...current, elements });
  }

  /** Le sélecteur ne connaît que `#rrggbb` : la transparence d'origine est conservée. */
  const withAlpha = (picked: string, previous: string) => picked + (previous.slice(7) === '00' ? '40' : previous.slice(7));

  const lowContrast = $derived(
    current.elements.some((e) => e.type === 'text'
      && Math.min(contrastRatio(e.color.slice(0, 7), current.background.from.slice(0, 7)), contrastRatio(e.color.slice(0, 7), current.background.to.slice(0, 7))) < 3),
  );

  const themes = $derived([
    { id: 'KOTBO' as const, label: m.wa_bg_kotbo() },
    { id: 'LIGHT' as const, label: m.wa_bg_light() },
    { id: 'DARK' as const, label: m.wa_bg_dark() },
  ]);

  const inputClass = 'w-full bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-sm text-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  const colorClass = 'h-9 w-full rounded-lg border border-field-border bg-transparent';
</script>

{#snippet colorInput(name: string, value: string, onpick: (color: string) => void)}
  <label class="grid gap-1 text-xs text-on-surface-variant">
    {name}
    <input type="color" class={colorClass} value={value.slice(0, 7)} oninput={(e) => onpick(e.currentTarget.value)} {disabled} />
  </label>
{/snippet}

{#snippet slider(name: string, value: number, min: number, max: number, onpick: (value: number) => void)}
  <label class="grid gap-1 text-xs text-on-surface-variant">
    {name} · {value}
    <input type="range" class="w-full" {min} {max} {value} oninput={(e) => onpick(Number(e.currentTarget.value))} {disabled} />
  </label>
{/snippet}

<Modal bind:open title={m.wce_title()} subtitle={m.wce_subtitle()} size="full">
  <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
    <div class="space-y-3">
      <div bind:this={stage} class="relative touch-none select-none">
        <CardCanvas design={current} {imageUrl} {kind} />
        {#each current.elements as element (element.id)}
          {@const on = element.id === selectedId}
          <div
            role="button"
            tabindex="0"
            aria-pressed={on}
            aria-label={label(element)}
            class="absolute cursor-move focus-visible:outline-2 focus-visible:outline-primary {on ? 'outline-2 outline-primary' : ''}"
            style={box(element)}
            onpointerdown={(e) => begin(e, element, 'move')}
            onpointermove={onmove}
            onpointerup={onend}
            onpointercancel={onend}
            onkeydown={(e) => onkey(e, element)}
            onfocus={() => (selectedId = element.id)}
          >
            {#if on}
              <span role="presentation" class="absolute -bottom-1.5 -right-1.5 size-3 cursor-nwse-resize rounded-sm border-2 border-primary bg-surface" onpointerdown={(e) => begin(e, element, 'resize')}></span>
            {/if}
          </div>
        {/each}
      </div>
      <p class="text-xs text-on-surface-variant">{m.wce_hint()}</p>
      {#if lowContrast}
        <p class="text-xs font-semibold text-error" role="status">{m.wce_low_contrast()}</p>
      {/if}

      <div class="flex flex-wrap gap-2">
        <Button size="sm" icon="plus" disabled={disabled || current.elements.length >= MAX_CARD_ELEMENTS} onclick={() => add('text')}>{m.wce_add_text()}</Button>
        <Button size="sm" icon="plus" disabled={disabled || current.elements.length >= MAX_CARD_ELEMENTS} onclick={() => add('rect')}>{m.wce_add_shape()}</Button>
        {#if !current.elements.some((e) => e.type === 'avatar')}
          <Button size="sm" icon="plus" {disabled} onclick={() => { commit({ ...current, elements: [defaultCardDesign().elements[0], ...current.elements] }); selectedId = 'avatar'; }}>{m.wce_avatar()}</Button>
        {/if}
        <Button size="sm" variant="ghost" disabled={disabled || !design} onclick={() => (design = null)}>{m.wce_reset()}</Button>
      </div>

      <ul class="flex flex-wrap gap-1.5">
        {#each current.elements as element (element.id)}
          <li>
            <button
              type="button"
              class="max-w-40 truncate rounded-lg border px-2.5 py-1 text-xs {element.id === selectedId ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant/30'}"
              aria-pressed={element.id === selectedId}
              onclick={() => (selectedId = element.id)}
            >{label(element)}</button>
          </li>
        {/each}
      </ul>
    </div>

    <div class="space-y-5">
      {#if selected}
        <section class="space-y-3">
          <p class="text-sm font-semibold text-on-surface">{label(selected)}</p>
          {#if selected.type === 'text'}
            <label class="grid gap-1 text-xs text-on-surface-variant">
              {m.wce_text()}
              <input class={inputClass} maxlength="100" value={selected.text} oninput={(e) => patch(selected.id, { text: e.currentTarget.value })} {disabled} />
              <span>{m.wce_variables({ list: '{title} {username} {subtitle} {server} {memberCount}' })}</span>
            </label>
            {@render slider(m.wce_size(), selected.size, 8, 96, (size) => patch(selected.id, { size }))}
            {@render colorInput(m.wce_color(), selected.color, (color) => patch(selected.id, { color }))}
            <div class="flex gap-4 text-sm">
              <label class="flex items-center gap-2"><input type="checkbox" checked={selected.bold} onchange={(e) => patch(selected.id, { bold: e.currentTarget.checked })} {disabled} />{m.wce_bold()}</label>
              <label class="flex items-center gap-2"><input type="checkbox" checked={selected.upper} onchange={(e) => patch(selected.id, { upper: e.currentTarget.checked })} {disabled} />{m.wce_upper()}</label>
            </div>
          {:else if selected.type === 'avatar'}
            {@render slider(m.wce_size(), selected.size, 24, CARD_HEIGHT, (size) => patch(selected.id, { size }))}
            {@render slider(m.wce_rounding(), selected.radius, 0, 50, (radius) => patch(selected.id, { radius }))}
            {@render colorInput(m.wce_ring(), selected.ring, (ring) => patch(selected.id, { ring }))}
            {@render slider(m.wce_ring_width(), selected.ringWidth, 0, 20, (ringWidth) => patch(selected.id, { ringWidth }))}
          {:else}
            {@render slider(m.wce_width(), selected.width, 1, CARD_WIDTH, (width) => patch(selected.id, { width }))}
            {@render slider(m.wce_height(), selected.height, 1, CARD_HEIGHT, (height) => patch(selected.id, { height }))}
            {@render slider(m.wce_rounding(), selected.radius, 0, CARD_HEIGHT / 2, (radius) => patch(selected.id, { radius }))}
            {@render colorInput(m.wce_color(), selected.color, (color) => patch(selected.id, { color }))}
          {/if}
          <div class="flex flex-wrap gap-2">
            <Button size="sm" {disabled} onclick={() => reorder(selected.id, -1)}>{m.wce_backward()}</Button>
            <Button size="sm" {disabled} onclick={() => reorder(selected.id, 1)}>{m.wce_forward()}</Button>
            <Button size="sm" variant="ghost" icon="trash" {disabled} onclick={() => remove(selected.id)}>{m.common_delete()}</Button>
          </div>
        </section>
      {/if}

      <section class="space-y-3">
        <p class="text-sm font-semibold text-on-surface">{m.wa_bg_label()}</p>
        <div class="flex flex-wrap gap-2">
          {#each themes as theme (theme.id)}
            <Button size="sm" {disabled} onclick={() => commit(defaultCardDesign(cardPalette(theme.id, null)))}>{theme.label}</Button>
          {/each}
        </div>
        <div class="grid grid-cols-2 gap-3">
          {@render colorInput(m.wce_gradient_from(), current.background.from, (from) => commit({ ...current, background: { ...current.background, from } }))}
          {@render colorInput(m.wce_gradient_to(), current.background.to, (to) => commit({ ...current, background: { ...current.background, to } }))}
          {@render colorInput(m.wce_border(), current.border, (c) => commit({ ...current, border: withAlpha(c, current.border) }))}
          {@render colorInput(m.wce_glow(), current.glow, (c) => commit({ ...current, glow: withAlpha(c, current.glow) }))}
        </div>
        {@render slider(m.wce_image_opacity(), current.imageOpacity, 0, 100, (imageOpacity) => commit({ ...current, imageOpacity }))}
      </section>
    </div>
  </div>
</Modal>
