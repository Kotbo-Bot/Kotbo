<!-- Segmented à colonnes égales dont la pastille blanche glisse d'un choix à l'autre. -->
<script lang="ts" generics="T extends string">
  import Papicon from '../Papicon.svelte';

  const {
    options,
    value,
    onchange,
    label,
    stretch = false,
    stacked = false,
  }: {
    /** `now` colore le choix (aujourd'hui), `dot` signale qu'il contient quelque chose. */
    options: ReadonlyArray<{ value: T; label: string; icon?: string; sub?: string; title?: string; now?: boolean; dot?: boolean }>;
    value: T;
    onchange: (value: T) => void;
    label: string;
    stretch?: boolean;
    /** Icône, libellé et sous-titre les uns sous les autres. */
    stacked?: boolean;
  } = $props();

  let track = $state<HTMLDivElement>();
  const selected = $derived(options.findIndex((option) => option.value === value));

  /** Flèches : le choix et le focus avancent ensemble, comme un groupe de boutons radio. */
  function onkeydown(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    event.stopPropagation();
    const index = (Math.max(0, selected) + step + options.length) % options.length;
    onchange(options[index].value);
    track?.querySelectorAll('button')[index]?.focus();
  }
</script>

<div
  bind:this={track}
  class="segmented sliding"
  class:sliding--stretch={stretch}
  class:sliding--stacked={stacked}
  role="radiogroup"
  aria-label={label}
  tabindex="-1"
  {onkeydown}
>
  {#if selected >= 0}
    <span class="thumb" aria-hidden="true" style="transform: translateX({selected * 100}%)"></span>
  {/if}
  {#each options as option, index (option.value)}
    <button
      type="button"
      role="radio"
      aria-checked={index === selected}
      tabindex={index === Math.max(0, selected) ? 0 : -1}
      title={option.title}
      class="segmented__option"
      class:now={option.now}
      style="grid-column: {index + 1}"
      onclick={() => onchange(option.value)}
    >
      {#if option.icon}<Papicon icon={option.icon} size={13} />{/if}
      <span class="text">{option.label}</span>
      {#if option.sub}<span class="sub">{option.sub}</span>{/if}
      {#if option.dot !== undefined}<span class="dot" class:dot--on={option.dot} aria-hidden="true"></span>{/if}
    </button>
  {/each}
</div>

<style>
  .sliding {
    position: relative;
    display: inline-grid;
    grid-auto-columns: 1fr;
    gap: 0;
  }
  .sliding--stretch {
    display: grid;
    width: 100%;
    grid-auto-columns: minmax(0, 1fr);
  }
  .thumb {
    position: absolute;
    grid-column: 1 / 2;
    grid-row: 1 / 2;
    inset: 0;
    border-radius: 9999px;
    background: var(--surface-container-lowest);
    box-shadow: 0 0 0 1px var(--glass-quiet-outer), 0 1px 3px color-mix(in srgb, black 14%, transparent);
    transition: transform 0.36s cubic-bezier(0.3, 1.35, 0.5, 1);
  }
  :global(:root.dark) .thumb {
    background: var(--surface-container-highest);
  }
  .sliding button.segmented__option[aria-checked] {
    position: relative;
    grid-row: 1;
    min-width: 0;
    background: transparent;
    box-shadow: none;
    transition: color 0.25s, transform 0.12s;
  }
  .sliding button.segmented__option:active {
    transform: scale(0.97);
  }
  .sliding--stacked button.segmented__option[aria-checked] {
    flex-direction: column;
    gap: 0.125rem;
    padding-block: 0.375rem;
    line-height: 1.15;
  }
  .text,
  .sub {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    font-size: 0.6875rem;
    font-weight: 500;
    color: var(--on-surface-variant);
  }
  .now .sub,
  .now .dot--on {
    color: var(--primary-color);
  }
  .dot {
    width: 5px;
    height: 5px;
    border-radius: 9999px;
  }
  .dot--on {
    background: currentColor;
  }
  /* Six ou sept colonnes sur téléphone : les marges internes mangeraient les libellés. */
  @media (max-width: 767px) {
    .sliding--stacked button.segmented__option[aria-checked] {
      padding-inline: 0.0625rem;
      font-size: 0.6rem;
      letter-spacing: -0.015em;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .thumb {
      transition: none;
    }
  }
</style>
