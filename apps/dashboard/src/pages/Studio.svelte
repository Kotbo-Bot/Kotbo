<script lang="ts">
  /**
   * Studio : fabrique d'éléments visuels pour le serveur.
   *
   * - Badge et Texte : une rangée d'emojis collés (Discord n'a pas d'emoji
   *   plus large que carré), à poster d'un bloc.
   * - Icône de rôle : une forme, des calques, posés directement sur un rôle.
   * - Emojis Discord : tout le catalogue, copie en un clic.
   * - Bibliothèque : les emojis du serveur, avec les rangées recomposées.
   */
  import { m } from '../lib/i18n';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Segmented from '../lib/components/ui/Segmented.svelte';
  import Menu, { type MenuItem } from '../lib/components/ui/Menu.svelte';
  import EmojiRowTool from '../lib/components/studio/EmojiRowTool.svelte';
  import RoleIconEditor from '../lib/components/studio/RoleIconEditor.svelte';
  import EmojiLibrary from '../lib/components/studio/EmojiLibrary.svelte';
  import GifTool from '../lib/components/studio/GifTool.svelte';
  import EmojiCatalogTab from '../lib/components/studio/EmojiCatalogTab.svelte';
  import { fetchGuildEmojis, type GuildEmojiSet } from '../lib/api';
  import { authStore } from '../lib/stores/auth.svelte';

  type Tool = 'badge' | 'text' | 'role' | 'gif' | 'emojis' | 'library';

  let tool = $state<Tool>('badge');
  let slots = $state<GuildEmojiSet['slots'] | null>(null);

  // Le compteur reste visible partout : c'est lui qui borne ce qu'on peut créer.
  $effect(() => {
    void authStore.selectedGuildId;
    void fetchGuildEmojis().then((set) => (slots = set?.slots ?? null));
  });
  const usedPct = $derived(slots && slots.total > 0 ? Math.min(100, (slots.staticUsed / slots.total) * 100) : 0);
</script>

<ModulePage title={m.studio_title()} description={m.studio_desc()} icon="palette" featureKey="studio" headless>
  {#snippet children({ pageMenu, menuLabel }: { pageMenu: MenuItem[]; menuLabel: string })}
    <!-- Pas d'en-tête de page : l'outil, le compteur d'emplacements et le menu du module tiennent sur une rangée. -->
    <div class="mb-4 flex flex-wrap items-center gap-x-6 gap-y-3">
      <Segmented
        label={m.studio_title()}
        value={tool}
        onchange={(id) => (tool = id)}
        options={[
          { value: 'badge', label: m.studio_tab_badge() },
          { value: 'text', label: m.studio_tab_text() },
          { value: 'role', label: m.studio_tab_role() },
          { value: 'gif', label: 'GIF' },
          { value: 'emojis', label: m.studio_tab_emojis() },
          { value: 'library', label: m.studio_tab_library() },
        ]}
      />
      <div class="ml-auto flex items-center gap-3 text-sm text-on-surface-variant">
        {#if slots && typeof slots.total === 'number'}
          <span>{m.studio_slots_meter()}</span>
          <b class="text-base font-semibold text-on-surface">{slots.staticUsed} / {slots.total}</b>
          <div class="h-1.5 w-24 overflow-hidden rounded-full bg-surface-container-high" role="presentation">
            <div class="h-full rounded-full bg-on-surface transition-all" style:width="{usedPct}%"></div>
          </div>
        {/if}
        {#if pageMenu.length > 0}<Menu items={pageMenu} label={menuLabel} />{/if}
      </div>
    </div>

    {#if tool === 'badge' || tool === 'text'}
      <!-- Un montage par outil : badge et texte ont chacun leurs réglages. -->
      {#key tool}<EmojiRowTool mode={tool} />{/key}
    {:else if tool === 'role'}
      <RoleIconEditor />
    {:else if tool === 'gif'}
      <GifTool />
    {:else if tool === 'emojis'}
      <EmojiCatalogTab />
    {:else}
      <EmojiLibrary />
    {/if}
  {/snippet}
</ModulePage>
