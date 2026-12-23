<!--
  Dessin d'une créature du RPG sur les pages du livre. Tant que rien n'est choisi, le bot
  prend celui que le nom suggère : l'aperçu le montre et suit la saisie du nom.
-->
<script lang="ts">
  import { creatureArtwork, guessCreatureArtwork, parseCreatureArtwork, RPG_ARTWORKS } from '@kotbo/shared';
  import { m } from '../../i18n';
  import { rpgArtworkLabel, rpgArtworkPreview } from '../../rpgArtworkLabel';

  let {
    name,
    value = $bindable(),
  }: {
    /** Nom de la créature, dont se déduit le dessin automatique. */
    name: string;
    /** `null` : automatique. */
    value: string | null;
  } = $props();

  let open = $state(false);

  const galleryId = $props.id();
  const chosen = $derived(parseCreatureArtwork(value));
  const shown = $derived(creatureArtwork({ name, artwork: value }));
  const suggested = $derived(guessCreatureArtwork(name));

  // `null` ouvre la galerie : c'est le choix automatique.
  const options = [null, ...RPG_ARTWORKS];
</script>

<div class="space-y-2">
  <p class="text-xs font-semibold text-on-surface-variant ml-2">{m.eco_artwork_label()}</p>
  <div class="flex items-center gap-3 bg-surface-container-high/40 border border-field-border rounded-lg p-3">
    <img src={rpgArtworkPreview(shown)} alt="" width="64" height="64" class="w-16 h-16 shrink-0 object-contain" />
    <div class="min-w-0 flex-1 space-y-0.5">
      <p class="text-xs font-semibold text-on-surface break-words">
        {chosen ? rpgArtworkLabel(chosen) : m.eco_artwork_auto({ name: rpgArtworkLabel(suggested) })}
      </p>
      <p class="text-2xs text-on-surface-variant leading-relaxed">{m.eco_artwork_hint()}</p>
    </div>
    <button
      type="button"
      aria-expanded={open}
      aria-controls={galleryId}
      onclick={() => (open = !open)}
      class="shrink-0 text-xs font-semibold text-primary hover:underline cursor-pointer"
    >
      {open ? m.eco_artwork_close() : m.eco_artwork_change()}
    </button>
  </div>

  {#if open}
    <div
      id={galleryId}
      role="radiogroup"
      aria-label={m.eco_artwork_label()}
      class="grid grid-cols-3 sm:grid-cols-5 gap-2 max-h-72 overflow-y-auto p-1"
    >
      {#each options as option (option)}
        <button
          type="button"
          role="radio"
          aria-checked={chosen === option}
          onclick={() => (value = option)}
          class="flex flex-col items-center gap-1 rounded-lg border p-2 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary {chosen === option
            ? 'border-primary bg-primary/10'
            : 'border-outline-variant/20 hover:bg-surface-container-high/60'}"
        >
          <img
            src={rpgArtworkPreview(option ?? suggested)}
            alt=""
            width="56"
            height="56"
            loading="lazy"
            class="w-14 h-14 object-contain {option ? '' : 'opacity-60'}"
          />
          <span class="text-2xs text-on-surface-variant text-center leading-tight">
            {option ? rpgArtworkLabel(option) : m.eco_artwork_auto_option()}
          </span>
        </button>
      {/each}
    </div>
  {/if}
</div>
