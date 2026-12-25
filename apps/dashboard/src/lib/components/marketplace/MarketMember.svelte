<script lang="ts">
  import type { MarketMembers } from '../../api';
  import type { OpenMember } from '../../marketplace/marketLabels';
  import UserDisplay from '../UserDisplay.svelte';

  const { userId, members, onOpen }: { userId: string; members: MarketMembers; onOpen: OpenMember } = $props();
  const member = $derived(members[userId]);
</script>

<UserDisplay
  {userId}
  name={member?.displayName ?? null}
  avatarUrl={member?.avatarUrl ?? null}
  size="xs"
  onClick={onOpen ? (id: string) => onOpen(id, member?.displayName ?? id) : null}
/>
