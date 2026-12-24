<script lang="ts">
  import type { Snippet } from 'svelte';
  import { Papicon as KotboPapicon } from '@kotbo/ui/icons';
  import Sailboat from 'lucide-svelte/icons/sailboat';
  import DiscordIcon from './DiscordIcon.svelte';

  const {
    icon = '',
    name = '',
    size = 24,
    class: className = '',
    className: classNameAlias = '',
    class_: legacyClassName = '',
    style = '',
    children,
  }: {
    icon?: string;
    name?: string;
    size?: number;
    class?: string;
    className?: string;
    class_?: string;
    style?: string;
    children?: Snippet;
  } = $props();

  /** Icônes absentes de @kotbo/ui, dessinées avec les mêmes réglages. */
  const EXTRA_ICONS: Record<string, typeof Sailboat> = { sailboat: Sailboat, discord: DiscordIcon as unknown as typeof Sailboat };
  const Extra = $derived(EXTRA_ICONS[icon || name]);
</script>

{#if Extra}
  <Extra {size} class="{className} {classNameAlias} {legacyClassName}" style="flex-shrink:0;{style}" stroke-width={2.25} aria-hidden="true" />
{:else}
  <KotboPapicon {icon} {name} {size} class={className} className={classNameAlias} class_={legacyClassName} {style} {children} />
{/if}
