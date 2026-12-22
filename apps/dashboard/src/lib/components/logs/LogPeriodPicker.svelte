<!--
  Choix d'une plage de dates pour la période personnalisée.

  Deux champs de date natifs pour l'instant : le composant DateRangePicker de
  @kotbo/ui viendra les remplacer ici, dans ce seul fichier. Le contrat reste
  le même : des jours `AAAA-MM-JJ`, bornes comprises, jamais dans le futur.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { m } from '../../i18n';
  import { Button } from '../ui';
  import { dayKey, parseDayKey } from '../../logs/logsView';

  let {
    from = '',
    to = '',
    onapply,
    oncancel,
  }: {
    from?: string;
    to?: string;
    onapply: (range: { from: string; to: string }) => void;
    oncancel: () => void;
  } = $props();

  const today = dayKey(new Date());
  // Les bornes d'ouverture ne se resynchronisent pas : le brouillon appartient à l'utilisateur.
  let start = $state(untrack(() => from || today));
  let end = $state(untrack(() => to || today));

  const a = $derived(parseDayKey(start));
  const b = $derived(parseDayKey(end));
  const valid = $derived(!!a && !!b && a <= b && end <= today);
  const days = $derived(valid && a && b ? Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1 : 0);
</script>

<div class="flex w-72 max-w-full flex-col gap-3 p-2">
  <div class="grid grid-cols-2 gap-3">
    <label class="flex flex-col gap-1 text-xs font-bold text-on-surface-variant">
      {m.lgj_range_from()}
      <input type="date" class="input" bind:value={start} max={today} />
    </label>
    <label class="flex flex-col gap-1 text-xs font-bold text-on-surface-variant">
      {m.lgj_range_to()}
      <input type="date" class="input" bind:value={end} min={start} max={today} />
    </label>
  </div>
  <p class="min-h-4 text-xs text-on-surface-variant" role="status" aria-live="polite">
    {#if valid}{m.lgj_range_days({ n: days })}{:else}{m.lgj_range_invalid()}{/if}
  </p>
  <div class="flex justify-end gap-2">
    <Button size="sm" onclick={oncancel}>{m.common_cancel()}</Button>
    <Button size="sm" variant="primary" disabled={!valid} onclick={() => onapply({ from: start, to: end })}>{m.lgj_range_apply()}</Button>
  </div>
</div>
