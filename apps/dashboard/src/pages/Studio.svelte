<script lang="ts">
  /**
   * Studio : fabrique d'éléments visuels pour le serveur.
   *
   * - Badge et Texte : une rangée d'emojis collés (Discord n'a pas d'emoji
   *   plus large que carré), à poster d'un bloc.
   * - Icône de rôle : une forme, des calques, posés directement sur un rôle.
   * - Bibliothèque : les emojis du serveur, avec les rangées recomposées.
   */
  import { m } from '../lib/i18n';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Tabs from '../lib/components/ui/Tabs.svelte';
  import EmojiRowTool from '../lib/components/studio/EmojiRowTool.svelte';
  import RoleIconEditor from '../lib/components/studio/RoleIconEditor.svelte';
  import EmojiLibrary from '../lib/components/studio/EmojiLibrary.svelte';
  import EmojiCatalogTab from '../lib/components/studio/EmojiCatalogTab.svelte';

  type Tool = 'badge' | 'text' | 'role' | 'emojis' | 'library';

  let tool = $state<Tool>('badge');
</script>

<ModulePage title={m.studio_title()} description={m.studio_desc()} icon="palette" featureKey="studio">
  <Tabs
    label={m.studio_title()}
    active={tool}
    onchange={(id) => (tool = id as Tool)}
    tabs={[
      { id: 'badge', label: m.studio_tab_badge() },
      { id: 'text', label: m.studio_tab_text() },
      { id: 'role', label: m.studio_tab_role() },
      { id: 'emojis', label: m.studio_tab_emojis() },
      { id: 'library', label: m.studio_tab_library() },
    ]}
    class="mb-4"
  />

  {#if tool === 'badge' || tool === 'text'}
    <!-- Un montage par outil : badge et texte ont chacun leurs réglages. -->
    {#key tool}<EmojiRowTool mode={tool} />{/key}
  {:else if tool === 'role'}
    <RoleIconEditor />
  {:else if tool === 'emojis'}
    <EmojiCatalogTab />
  {:else}
    <EmojiLibrary />
  {/if}
</ModulePage>
