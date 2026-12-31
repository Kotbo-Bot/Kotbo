<script lang="ts">
  /**
   * Pp d'un payeur avec sa pastille d'état : coche quand un membre est relié,
   * initiales en pointillés et « ! » sinon.
   */
  import Papicon from '../Papicon.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import type { HelloAssoPayment } from '../../api';

  const { name, member = null, linked = false, large = false }: { name: string | null; member?: HelloAssoPayment['member']; linked?: boolean; large?: boolean } = $props();
  // `linked` sans `member` : les blocs d'accueil ne connaissent que le statut.
  const ok = $derived(linked || !!member);
  const initials = $derived(
    (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join('') || '?',
  );
</script>

<span class="relative inline-grid shrink-0 place-items-center {large ? 'h-16 w-16' : 'h-9 w-9'}" aria-hidden="true">
  {#if member}
    <UserDisplay
      userId={member.userId}
      name={member.name}
      avatarUrl={member.avatarUrl}
      tag={false}
      onClick={null}
      class="h-full w-full [&>:not(img)]:hidden [&>img]:!h-full [&>img]:!w-full [&>img]:rounded-full"
    />
  {:else}
    <span class="grid h-full w-full place-items-center rounded-full border border-dashed border-outline-variant font-semibold text-on-surface-variant {large ? 'text-xl' : 'text-sm'}">{initials}</span>
  {/if}
  <span class="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border-2 border-surface-container-low text-[10px] font-bold leading-none text-black {ok ? 'bg-success' : 'bg-warning'}">
    {#if ok}<Papicon icon="check" size={9} />{:else}!{/if}
  </span>
</span>
