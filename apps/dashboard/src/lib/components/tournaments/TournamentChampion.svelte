<!--
  Le vainqueur du tournoi, mis en avant une fois la dernière phase jouée.
-->
<script lang="ts">
  import type { TournamentEntrant } from '@kotbo/shared';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';

  let { champion, avatarUrl = null, class: className = '' }: { champion: TournamentEntrant; avatarUrl?: string | null; class?: string } = $props();
</script>

<p class="flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-sm font-semibold text-on-warning-container {className}">
  <Papicon icon="Crown" size={16} />
  {#if avatarUrl}<img src={avatarUrl} alt="" class="h-6 w-6 shrink-0 rounded-full" loading="lazy" />{/if}
  {m.trn_champion({ name: champion.name })}
</p>
