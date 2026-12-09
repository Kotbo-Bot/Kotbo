<!--
  Nom d'un participant dans le tableau : photo du membre (ou initiale), nom, et
  les cas sans participant (place réservée, exemption, vainqueur pas encore connu).
-->
<script lang="ts">
  import type { TournamentEntrant } from '@kotbo/shared';
  import { m } from '../../i18n';

  let {
    entrant,
    avatarUrl = null,
    empty,
  }: {
    entrant: TournamentEntrant | null;
    avatarUrl?: string | null;
    /** Texte quand la place est vide : exemption ou vainqueur à venir. */
    empty: string;
  } = $props();

  const label = $derived(entrant?.placeholder ? m.trn_placeholder({ seed: entrant.seed }) : entrant?.name ?? empty);
</script>

<span class="flex min-w-0 items-center gap-1.5">
  {#if entrant && !entrant.placeholder && avatarUrl}
    <img src={avatarUrl} alt="" class="h-5 w-5 shrink-0 rounded-full" loading="lazy" />
  {:else if entrant && !entrant.placeholder}
    <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-container-high text-2xs font-semibold text-on-surface" aria-hidden="true">{entrant.name.slice(0, 1).toUpperCase()}</span>
  {/if}
  <span class="truncate {entrant && !entrant.placeholder ? '' : 'italic text-on-surface-variant'}">{label}</span>
</span>
