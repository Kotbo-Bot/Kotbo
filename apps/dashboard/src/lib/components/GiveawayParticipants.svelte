<script lang="ts">
  /**
   * Participants d'un concours, et les gestes de modération propres aux
   * concours. Les sanctions passent par la fiche membre, ouverte au clic.
   */
  import { m } from '../i18n';
  import Modal from './Modal.svelte';
  import { Button } from './ui';
  import Skeleton from './Skeleton.svelte';
  import { confirmDialog } from '../stores/confirmDialog.svelte';
  import { memberCaseModal } from '../stores/memberCaseModal.svelte';
  import { fetchGiveawayParticipants, removeGiveawayParticipant, setGiveawayBlocked, type GiveawayMember } from '../api';

  let {
    giveawayId,
    prize,
    canManage,
    onClose,
    onChanged,
  }: {
    giveawayId: string;
    prize: string;
    canManage: boolean;
    onClose: () => void;
    /** Un retrait change le compteur de la carte derrière la modale. */
    onChanged: () => void;
  } = $props();

  const PAGE = 50;

  let participants = $state<GiveawayMember[]>([]);
  let blocked = $state<GiveawayMember[]>([]);
  let loading = $state(true);
  let failed = $state(false);
  let busy = $state(false);
  let search = $state('');
  let limit = $state(PAGE);

  const matching = $derived.by(() => {
    const query = search.trim().toLowerCase();
    if (!query) return participants;
    return participants.filter((member) =>
      `${member.displayName} ${member.username ?? ''} ${member.userId}`.toLowerCase().includes(query));
  });

  async function load() {
    const res = await fetchGiveawayParticipants(giveawayId);
    failed = !res;
    if (res) ({ participants, blocked } = res);
    loading = false;
  }
  load();

  async function act(action: () => Promise<boolean>) {
    busy = true;
    if (await action()) {
      await load();
      onChanged();
    }
    busy = false;
  }

  async function remove(member: GiveawayMember) {
    if (!(await confirmDialog.danger(m.giv_part_remove_title({ name: member.displayName }), m.giv_part_remove_desc()))) return;
    await act(() => removeGiveawayParticipant(giveawayId, member.userId));
  }

  async function block(member: GiveawayMember) {
    if (!(await confirmDialog.danger(m.giv_part_block_title({ name: member.displayName }), m.giv_part_block_desc()))) return;
    await act(() => setGiveawayBlocked(member.userId, true));
  }
</script>

{#snippet identity(member: GiveawayMember)}
  <button
    type="button"
    class="flex items-center gap-2 min-w-0 flex-1 text-left {memberCaseModal.canOpen ? 'cursor-pointer hover:text-primary' : 'cursor-default'}"
    disabled={!memberCaseModal.canOpen}
    title={memberCaseModal.canOpen ? m.giv_winner_open_case({ name: member.displayName }) : undefined}
    onclick={() => memberCaseModal.show(member.userId, member.displayName)}
  >
    {#if member.avatarUrl}
      <img src={member.avatarUrl} alt="" class="w-7 h-7 rounded-full object-cover shrink-0" />
    {:else}
      <span class="w-7 h-7 rounded-full bg-surface-container-high text-2xs font-bold flex items-center justify-center shrink-0">
        {member.displayName.slice(0, 2).toUpperCase()}
      </span>
    {/if}
    <span class="truncate text-sm">{member.displayName}</span>
  </button>
{/snippet}

<Modal open {onClose} title={m.giv_part_title({ count: participants.length })} subtitle={prize} size="md">
  {#if loading}
    <Skeleton />
  {:else if failed}
    <p class="text-sm text-error">{m.giv_part_error()}</p>
  {:else}
    <div class="space-y-4">
      {#if participants.length > 0}
        <input type="search" class="input" bind:value={search} placeholder={m.common_search()} aria-label={m.common_search()} />
      {/if}
      <ul class="divide-y divide-outline-variant/20">
        {#each matching.slice(0, limit) as member (member.userId)}
          <li class="flex items-center gap-2 py-2">
            {@render identity(member)}
            {#if canManage}
              <Button variant="ghost" size="sm" disabled={busy} onclick={() => remove(member)}>{m.giv_part_remove()}</Button>
              <Button variant="ghost" size="sm" disabled={busy} onclick={() => block(member)}>{m.giv_part_block()}</Button>
            {/if}
          </li>
        {:else}
          <li class="py-4 text-sm text-on-surface-variant">{m.giv_part_empty()}</li>
        {/each}
      </ul>
      {#if matching.length > limit}
        <Button variant="ghost" size="sm" onclick={() => { limit += PAGE; }}>{m.giv_part_more()}</Button>
      {/if}

      {#if blocked.length > 0}
        <div class="border-t border-outline-variant/20 pt-3">
          <h3 class="text-sm font-semibold text-on-surface">{m.giv_part_blocked_title()}</h3>
          <ul>
            {#each blocked as member (member.userId)}
              <li class="flex items-center gap-2 py-2">
                {@render identity(member)}
                {#if canManage}
                  <Button variant="ghost" size="sm" disabled={busy} onclick={() => act(() => setGiveawayBlocked(member.userId, false))}>{m.giv_part_unblock()}</Button>
                {/if}
              </li>
            {/each}
          </ul>
        </div>
      {/if}
    </div>
  {/if}
</Modal>
