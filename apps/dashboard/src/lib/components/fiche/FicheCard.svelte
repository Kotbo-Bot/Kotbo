<!-- Carte d'identité d'une fiche : images, nom, étiquettes et faits cliquables. -->
<script lang="ts" module>
  export type FichePicture = { src: string; alt: string; onclick?: () => void };
  export type FicheFact = { label: string; value: string; image?: string | null; tone?: string; onclick?: () => void };
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import Papicon from '../Papicon.svelte';

  const {
    banner = null,
    pictures = [],
    square = false,
    title,
    subtitle = '',
    badges,
    titleAction,
    facts = [],
  }: {
    banner?: string | null;
    /** La première image est la principale ; les suivantes se chevauchent. */
    pictures?: FichePicture[];
    /** Icône de serveur : coins arrondis plutôt qu'un rond. */
    square?: boolean;
    title: string;
    subtitle?: string;
    badges?: Snippet;
    titleAction?: Snippet;
    facts?: FicheFact[];
  } = $props();
</script>

<section class="section-card-flush identity">
  {#if banner}<img class="identity__banner" src={banner} alt="" />{/if}
  <div class="identity__body">
    {#if pictures.length}
      <div class="identity__pictures" class:identity__pictures--lifted={banner}>
        {#each pictures as picture, index (index)}
          {#if picture.onclick}
            <button type="button" class="identity__picture" class:identity__picture--next={index > 0} onclick={picture.onclick} title={picture.alt} aria-label={picture.alt}>
              <img src={picture.src} alt="" class:square={square && index === 0} />
            </button>
          {:else}
            <span class="identity__picture" class:identity__picture--next={index > 0}><img src={picture.src} alt={picture.alt} class:square={square && index === 0} /></span>
          {/if}
        {/each}
      </div>
    {/if}
    <div class="min-w-0">
      <div class="flex items-center gap-1.5">
        <h2 class="identity__title min-w-0">{title}</h2>
        {@render titleAction?.()}
      </div>
      {#if subtitle}<p class="identity__subtitle">{subtitle}</p>{/if}
    </div>
    {#if badges}<div class="flex flex-wrap items-center gap-1.5">{@render badges()}</div>{/if}
    {#if facts.length}
      <dl class="identity__facts">
        {#each facts as fact (fact.label)}
          <div>
            <dt>{fact.label}</dt>
            <dd class={fact.tone ?? ''}>
              {#if fact.onclick}
                <button type="button" onclick={fact.onclick}>
                  {#if fact.image}<img src={fact.image} alt="" />{/if}<span>{fact.value}</span><Papicon icon="chevron-right" size={12} />
                </button>
              {:else}
                {#if fact.image}<img src={fact.image} alt="" />{/if}<span>{fact.value}</span>
              {/if}
            </dd>
          </div>
        {/each}
      </dl>
    {/if}
  </div>
</section>

<style>
  .identity {
    flex: none;
  }
  .identity__banner {
    display: block;
    width: 100%;
    height: 5.25rem;
    object-fit: cover;
  }
  .identity__body {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    padding: 1rem;
  }
  .identity__pictures {
    display: flex;
    align-items: flex-end;
  }
  .identity__pictures--lifted {
    margin-top: -2.75rem;
  }
  .identity__picture {
    position: relative;
    display: block;
    flex: none;
    border-radius: 999px;
  }
  .identity__picture img {
    width: 4.5rem;
    height: 4.5rem;
    border: 3px solid var(--surface-container-lowest);
    border-radius: 999px;
    background: var(--surface-container);
    object-fit: cover;
  }
  .identity__picture img.square {
    border-radius: 1.375rem;
  }
  .identity__picture--next {
    margin-left: -1.25rem;
  }
  .identity__picture--next img {
    width: 2.75rem;
    height: 2.75rem;
  }
  .identity__title {
    font-family: var(--font-headline);
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  .identity__subtitle {
    color: var(--on-surface-variant);
    font-size: 0.75rem;
    overflow-wrap: anywhere;
  }
  .identity__facts > div {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 2.25rem;
    border-top: 1px solid var(--outline-variant);
  }
  .identity__facts dt {
    color: var(--on-surface-variant);
    font-size: 0.75rem;
  }
  .identity__facts dd,
  .identity__facts button {
    display: inline-flex;
    min-width: 0;
    align-items: center;
    justify-content: flex-end;
    gap: 0.375rem;
    font-size: 0.8125rem;
    text-align: right;
    overflow-wrap: anywhere;
  }
  .identity__facts button {
    min-height: 2rem;
    color: var(--primary-color);
  }
  .identity__facts img {
    width: 1.25rem;
    height: 1.25rem;
    border-radius: 999px;
  }
</style>
