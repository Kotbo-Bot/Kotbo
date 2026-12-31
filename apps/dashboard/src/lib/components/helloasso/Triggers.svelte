<script lang="ts">
  /** Les sept déclencheurs HelloAsso, et combien d'automatisations écoutent chacun. */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import { Button } from '../ui';
  import { m } from '../../i18n';
  import { fetchWorkflows } from '../../api/workflows';

  const TRIGGERS = [
    { type: 'OnHelloAssoPayment', label: () => m.ha_trigger_payment(), detail: () => m.ha_trigger_payment_vars() },
    { type: 'OnHelloAssoMembership', label: () => m.ha_trigger_membership(), detail: () => m.ha_trigger_membership_vars() },
    { type: 'OnHelloAssoDonation', label: () => m.ha_trigger_donation(), detail: () => m.ha_trigger_donation_vars() },
    { type: 'OnHelloAssoTicket', label: () => m.ha_trigger_ticket(), detail: () => m.ha_trigger_ticket_vars() },
    { type: 'OnHelloAssoGoal', label: () => m.ha_trigger_goal(), detail: () => m.ha_trigger_goal_vars() },
    { type: 'OnHelloAssoExpiring', label: () => m.ha_trigger_expiring(), detail: () => m.ha_trigger_expiring_vars() },
    { type: 'OnHelloAssoUnknown', label: () => m.ha_trigger_unknown(), detail: () => m.ha_trigger_unknown_vars() },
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
      <div class="min-w-0 flex-1">
        <p class="text-sm font-medium text-on-surface">{trigger.label()}</p>
        <p class="text-2xs text-on-surface-variant">{trigger.detail()}</p>
      </div>
      {#if counts[trigger.type]}
        <span class="rounded-full bg-success/15 px-2.5 py-0.5 text-2xs font-semibold text-on-success-container">{m.ha_trigger_active({ count: counts[trigger.type]! })}</span>
      {/if}
      <Button size="sm" onclick={() => router.goto('/triggers')}>{m.ha_trigger_create()}</Button>
    </li>
  {/each}
</ul>
