<script lang="ts">
  /** Les sept déclencheurs HelloAsso, et combien d'automatisations écoutent chacun. */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import { Button } from '../ui';
  import { m } from '../../i18n';
  import { fetchWorkflows } from '../../api/workflows';

  const TRIGGERS = [
    { type: 'OnHelloAssoPayment', label: () => m.ha_trigger_payment() },
    { type: 'OnHelloAssoMembership', label: () => m.ha_trigger_membership() },
    { type: 'OnHelloAssoDonation', label: () => m.ha_trigger_donation() },
    { type: 'OnHelloAssoTicket', label: () => m.ha_trigger_ticket() },
    { type: 'OnHelloAssoGoal', label: () => m.ha_trigger_goal() },
    { type: 'OnHelloAssoExpiring', label: () => m.ha_trigger_expiring() },
    { type: 'OnHelloAssoUnknown', label: () => m.ha_trigger_unknown() },
  ];

  let counts = $state<Record<string, number>>({});

  onMount(async () => {
    try {
      const next: Record<string, number> = {};
      for (const workflow of (await fetchWorkflows()).workflows) {
        if (workflow.enabled) next[workflow.triggerType] = (next[workflow.triggerType] ?? 0) + 1;
      }
      counts = next;
    } catch {
      // Sans le droit sur les automatisations, la liste reste lisible sans les compteurs.
    }
  });
</script>

<ul class="section-card-flush divide-y divide-outline-variant">
  {#each TRIGGERS as trigger (trigger.type)}
    <li class="flex flex-wrap items-center gap-3 px-4 py-3">
      <span class="min-w-0 flex-1 text-body-sm text-on-surface">{trigger.label()}</span>
      {#if counts[trigger.type]}
        <span class="text-2xs text-on-surface-variant">{m.ha_trigger_active({ count: counts[trigger.type]! })}</span>
      {/if}
      <Button size="sm" onclick={() => router.goto('/triggers')}>{m.ha_trigger_create()}</Button>
    </li>
  {/each}
</ul>
