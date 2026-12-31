<!-- Sanctions temporaires encore en cours : temps restant, et « Lever » avec annulation possible. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { liftSanction } from '../../api';
  import { m, dateLocale } from '../../i18n';
  import { durationLabel } from '../../sanctions/formatters';
  import type { Sanction } from '../../sanctions/filterSort';
  import { activeTemporary } from '../../sanctions/overview';
  import { authStore } from '../../stores/auth.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { Button } from '../ui';
  import UserDisplay from '../UserDisplay.svelte';
  import SanctionActionBadge from './SanctionActionBadge.svelte';

  const {
    sanctions,
    canLift,
    onOpen,
  }: { sanctions: Sanction[]; canLift: boolean; onOpen: (sanction: Sanction) => void } = $props();

  let now = $state(Date.now());
  onMount(() => {
    const tick = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(tick);
  });

  // Retirées à l'écran pendant le délai d'annulation.
  let lifting = $state<string[]>([]);
  const rows = $derived(activeTemporary(sanctions, now).filter((row) => !lifting.includes(row.entry.id)));

  function lift(entry: Sanction) {
    const guildId = authStore.selectedGuildId;
    if (!guildId) return;
    const restore = () => (lifting = lifting.filter((id) => id !== entry.id));
    lifting = [...lifting, entry.id];
    toast.undoable(m.so_lift_toast({ name: entry.targetTag }), {
      commit: async () => {
        await liftSanction(entry.id, guildId);
        await dashboardStore.refresh();
      },
      onUndo: restore,
      onError: restore,
    });
  }
</script>

<ul class="section-card-flush divide-y divide-outline-variant/30">
  {#each rows as { entry, end, left, share } (entry.id)}
    <li class="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
      <button type="button" class="shrink-0 rounded-lg" onclick={() => onOpen(entry)} aria-label={m.so_open_dossier({ name: entry.targetTag })}>
        <SanctionActionBadge type={entry.type} weight={entry.weight} seconds={entry.durationSeconds} />
      </button>
      <div class="min-w-0 flex-1 basis-56">
        <UserDisplay userId={entry.targetUserId} name={entry.targetTag} size="sm" />
        <p class="mt-1 truncate text-xs text-on-surface-variant">{entry.reason} · {entry.moderatorTag}</p>
      </div>
      <div class="w-44">
        <p class="text-xs font-semibold text-on-surface">{m.so_time_left({ time: durationLabel(Math.round(left / 1000)) })}</p>
        <p class="text-2xs text-on-surface-variant">{m.so_until({ date: new Date(end).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
        <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-container" aria-hidden="true">
          <div class="h-full rounded-full bg-primary" style:width="{share * 100}%"></div>
        </div>
      </div>
      {#if canLift}
        <Button size="sm" onclick={() => lift(entry)}>{m.so_lift()}</Button>
      {/if}
    </li>
  {:else}
    <li class="px-4 py-8 text-body-sm text-on-surface-variant">{m.so_active_empty()}</li>
  {/each}
</ul>
