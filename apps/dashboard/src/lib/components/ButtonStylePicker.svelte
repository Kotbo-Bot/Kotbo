<!--
  Couleur d'un bouton Discord : les quatre couleurs d'un bouton d'action, en pastilles.
  Sert aux rôles-boutons et à la loterie. Avec `onReset`, aucune pastille cochée veut
  dire « couleur par défaut du module », et un lien y revient.
-->
<script lang="ts">
  import { DISCORD_BUTTON_STYLES, type DiscordButtonStyle } from '@kotbo/shared';
  import { m } from '../i18n';

  const {
    label,
    selected,
    onSelect,
    onReset,
    disabled = false,
  }: {
    label: string;
    /** `undefined` : couleur par défaut, aucune pastille cochée. */
    selected: DiscordButtonStyle | undefined;
    onSelect: (style: DiscordButtonStyle) => void;
    /** Revient à la couleur par défaut ; sans lui, une couleur est toujours choisie. */
    onReset?: () => void;
    disabled?: boolean;
  } = $props();

  // Les couleurs Discord des quatre styles, reprises telles quelles pour que la
  // pastille montre ce que les membres verront.
  const SWATCHES: Record<DiscordButtonStyle, string> = {
    secondary: 'bg-[#4e5058] hover:bg-[#6d6f78]',
    primary: 'bg-[#5865f2] hover:bg-[#4752c4]',
    success: 'bg-[#248046] hover:bg-[#1a6334]',
    danger: 'bg-[#da373c] hover:bg-[#a12828]',
  };

  const NAMES: Record<DiscordButtonStyle, () => string> = {
    secondary: () => m.reaction_roles_style_secondary_label(),
    primary: () => m.reaction_roles_style_primary_label(),
    success: () => m.reaction_roles_style_success_label(),
    danger: () => m.reaction_roles_style_danger_label(),
  };
</script>

<div class="space-y-1.5">
  <p class="text-2xs font-semibold text-on-surface-variant">{label}</p>
  <div class="flex items-center gap-2" role="radiogroup" aria-label={label}>
    {#each DISCORD_BUTTON_STYLES as style (style)}
      <button
        type="button"
        role="radio"
        aria-checked={selected === style}
        aria-label={NAMES[style]()}
        title={NAMES[style]()}
        onclick={() => onSelect(style)}
        {disabled}
        class="w-7 h-7 rounded-md transition-shadow cursor-pointer disabled:cursor-not-allowed ring-offset-2 ring-offset-surface-container-low {SWATCHES[style]} {selected === style ? 'ring-2 ring-primary' : ''}"
      ></button>
    {/each}
    {#if onReset && selected && !disabled}
      <button type="button" onclick={onReset} class="text-2xs font-semibold text-primary hover:underline cursor-pointer">
        {m.reaction_roles_embed_color_reset()}
      </button>
    {/if}
  </div>
</div>
