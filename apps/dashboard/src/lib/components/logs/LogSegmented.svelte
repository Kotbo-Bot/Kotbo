<!-- Choix exclusif à pastille glissante (source, raccourcis, format). Flèches comme un groupe radio. -->
<script lang="ts" generics="T extends string">
  let {
    options,
    value,
    onchange,
    label,
  }: {
    options: ReadonlyArray<{ value: T; label: string; hint?: string }>;
    value: T;
    onchange: (value: T) => void;
    label: string;
  } = $props();

  let track = $state<HTMLDivElement>();
  const index = $derived(Math.max(0, options.findIndex((o) => o.value === value)));

  // Sur téléphone la piste défile : la source choisie doit rester visible.
  $effect(() => {
    const button = track?.querySelectorAll('button')[index];
    if (track && button && track.scrollWidth > track.clientWidth) track.scrollLeft = button.offsetLeft - (track.clientWidth - button.offsetWidth) / 2;
  });

  function onkeydown(event: KeyboardEvent) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    onchange(options[next].value);
    track?.querySelectorAll('button')[next]?.focus();
  }
</script>

<div bind:this={track} class="lgj-seg" role="radiogroup" aria-label={label} tabindex="-1" style="--n:{options.length};--i:{index}" {onkeydown}>
  <span class="lgj-seg__thumb" aria-hidden="true"></span>
  {#each options as option (option.value)}
    {@const checked = option.value === value}
    <button
      type="button"
      role="radio"
      class="lgj-seg__opt"
      aria-checked={checked}
      tabindex={checked ? 0 : -1}
      onclick={() => onchange(option.value)}
    >
      {option.label}{#if option.hint}<span class="text-2xs font-medium text-on-surface-variant">{option.hint}</span>{/if}
    </button>
  {/each}
</div>
