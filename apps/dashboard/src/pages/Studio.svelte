<script lang="ts">
  /**
   * Studio : des emojis à assembler pour un mot ou un badge.
   *
   * Discord n'affiche que des emojis carrés ; un tag ou un badge devient donc
   * une rangée de tuiles créées sur le serveur, à coller d'un seul bloc. Le
   * dessin se fait ici (canvas), l'envoi passe par la route d'emojis existante.
   */
  import { onMount } from 'svelte';
  import { m } from '../lib/i18n';
  import { toast } from '../lib/stores/toast.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { fetchGuildEmojis, uploadGuildEmoji, type GuildEmojiSet } from '../lib/api';
  import {
    mentionBlock,
    renderBadgeTiles,
    renderTextTiles,
    tileNames,
    tileToFile,
    type BadgeShape,
    type StudioStyle,
  } from '../lib/studio/emojiStudio';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import SectionCard from '../lib/components/SectionCard.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import Field from '../lib/components/ui/Field.svelte';
  import Tabs from '../lib/components/ui/Tabs.svelte';

  type Tool = 'text' | 'badge';

  let tool = $state<Tool>('badge');
  let text = $state('Kotbo.fr');
  let color = $state('#ffffff');
  let background = $state('#5865f2');
  let shape = $state<BadgeShape>('pill');
  let font = $state('Arial, sans-serif');
  let prefix = $state('kotbo');

  let slots = $state<GuildEmojiSet | null>(null);
  let busy = $state(false);
  let block = $state('');

  const style = $derived<StudioStyle>({
    text,
    color,
    // Un texte sur fond transparent est le cas courant ; le badge a toujours un fond.
    background: tool === 'text' ? 'transparent' : background,
    font,
    shape,
  });

  const tiles = $derived(tool === 'text' ? renderTextTiles(style) : text.trim() ? renderBadgeTiles(style) : []);
  const previews = $derived(tiles.map((t) => t.toDataURL('image/png')));
  const free = $derived(slots ? slots.slots.total - slots.slots.staticUsed : null);
  const notEnoughRoom = $derived(free !== null && tiles.length > free);

  async function refreshSlots() {
    slots = await fetchGuildEmojis();
  }
  onMount(refreshSlots);
  // Le serveur change : les emplacements libres ne sont plus ceux d'avant.
  $effect(() => {
    void authStore.selectedGuildId;
    block = '';
    void refreshSlots();
  });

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
</script>

<ModulePage title={m.studio_title()} description={m.studio_desc()} icon="palette" featureKey="studio">
  <Tabs
    label={m.studio_title()}
    active={tool}
    onchange={(id) => (tool = id as Tool)}
    tabs={[
      { id: 'badge', label: m.studio_tab_badge() },
      { id: 'text', label: m.studio_tab_text() },
    ]}
    class="mb-4"
  />

  <div class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
    <SectionCard title={m.studio_settings()}>
      <div class="grid gap-3">
        <Field label={tool === 'badge' ? m.studio_label_badge_text() : m.studio_label_text()}>
          {#snippet children(id)}
            <input {id} class="input w-full" bind:value={text} maxlength="24" />
          {/snippet}
        </Field>
        <Field label={m.studio_label_prefix()} hint={m.studio_hint_prefix()}>
          {#snippet children(id, describedBy)}
            <input {id} aria-describedby={describedBy} class="input w-full" bind:value={prefix} maxlength="24" />
          {/snippet}
        </Field>
        <div class="grid grid-cols-2 gap-3">
          <Field label={m.studio_label_color()}>
            {#snippet children(id)}<input {id} type="color" class="h-9 w-full rounded-md" bind:value={color} />{/snippet}
          </Field>
          {#if tool === 'badge'}
            <Field label={m.studio_label_background()}>
              {#snippet children(id)}<input {id} type="color" class="h-9 w-full rounded-md" bind:value={background} />{/snippet}
            </Field>
          {/if}
        </div>
        {#if tool === 'badge'}
          <Field label={m.studio_label_shape()}>
            {#snippet children(id)}
              <select {id} class="input w-full" bind:value={shape}>
                <option value="pill">{m.studio_shape_pill()}</option>
                <option value="rounded">{m.studio_shape_rounded()}</option>
                <option value="square">{m.studio_shape_square()}</option>
              </select>
            {/snippet}
          </Field>
        {/if}
        <Field label={m.studio_label_font()}>
          {#snippet children(id)}
            <select {id} class="input w-full" bind:value={font}>
              <option value="Arial, sans-serif">Arial</option>
              <option value="Georgia, serif">Georgia</option>
              <option value="'Courier New', monospace">Courier</option>
              <option value="Impact, sans-serif">Impact</option>
            </select>
          {/snippet}
        </Field>
      </div>
    </SectionCard>

    <SectionCard title={m.studio_preview()}>
      <!-- Fond Discord sombre, tuiles collées : c'est le rendu réel dans un message. -->
      <div class="flex min-h-24 items-center overflow-x-auto rounded-md bg-[#313338] p-4">
        {#each previews as src, i (i)}
          <img {src} alt="" class="size-12 shrink-0" />
        {/each}
      </div>
      <p class="mt-2 text-xs text-on-surface-variant">
        {m.studio_slots({ count: tiles.length, free: free ?? '—' })}
      </p>
      {#if notEnoughRoom}
        <Callout variant="warning" class="mt-3">{m.studio_no_room()}</Callout>
      {/if}
      {#if slots && !slots.canUpload}
        <Callout variant="warning" class="mt-3">{m.studio_no_permission()}</Callout>
      {/if}
      <div class="mt-4">
        <Button variant="primary" icon="plus" loading={busy} disabled={busy || tiles.length === 0 || notEnoughRoom || slots?.canUpload === false} onclick={create}>
          {m.studio_create({ count: tiles.length })}
        </Button>
      </div>
      {#if block}
        <div class="mt-4 grid gap-2">
          <code class="block break-all rounded-md bg-surface-container p-3 text-xs">{block}</code>
          <div><Button size="sm" icon="copy" onclick={copy}>{m.studio_copy()}</Button></div>
        </div>
      {/if}
    </SectionCard>
  </div>
</ModulePage>
