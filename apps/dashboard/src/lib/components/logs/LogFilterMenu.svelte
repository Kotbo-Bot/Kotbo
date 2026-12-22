<!-- Filtre à choix multiple (Qui, Module, Salon) : cases à cocher et nombre d'entrées par choix. -->
<script lang="ts">
  import LogPopover from './LogPopover.svelte';
  import Papicon from '../Papicon.svelte';

  let {
    label,
    tip,
    options,
    selected,
    ontoggle,
    inline = false,
  }: {
    label: string;
    tip: string;
    options: Array<{ value: string; label: string; n: number }>;
    selected: string[];
    ontoggle: (value: string) => void;
    /** Téléphone : la liste seule, sous son titre, dans la feuille des filtres. */
    inline?: boolean;
  } = $props();

  let open = $state(false);
</script>

{#snippet items()}
      {#each options as o (o.value)}
        {@const on = selected.includes(o.value)}
        <button type="button" role={inline ? 'checkbox' : 'menuitemcheckbox'} aria-checked={on} class="lgj-item" onclick={() => ontoggle(o.value)}>
          <span class="flex h-[1.125rem] w-[1.125rem] flex-none items-center justify-center rounded-md border-[1.5px] text-2xs font-extrabold {on ? 'border-primary bg-primary text-on-primary' : 'border-on-surface-variant'}" aria-hidden="true">{on ? '✓' : ''}</span>
          <span class="min-w-0 flex-1 truncate">{o.label}</span>
          <span class="text-xs text-on-surface-variant">{o.n}</span>
        </button>
      {/each}
{/snippet}

{#if inline}
  <div role="group" aria-label={label}>
    <div class="lgj-menu-title">{label}</div>
    {@render items()}
  </div>
{:else}
<LogPopover bind:open {label} align="start">
  {#snippet trigger({ toggle, open })}
    <button type="button" class="inline-flex h-10 items-center gap-2 rounded-full border border-outline-variant bg-surface-container-lowest px-4 text-sm font-semibold text-on-surface" aria-haspopup="menu" aria-expanded={open} data-tip={tip} data-tip-pos="b" onclick={toggle}>
      {label}
      {#if selected.length}<span class="rounded-full bg-primary px-1.5 text-2xs text-on-primary">{selected.length}</span>{/if}
      <Papicon icon="chevron-down" size={16} />
    </button>
  {/snippet}
  {#snippet children()}
    <div class="min-w-60">
      {@render items()}
    </div>
  {/snippet}
</LogPopover>
{/if}
