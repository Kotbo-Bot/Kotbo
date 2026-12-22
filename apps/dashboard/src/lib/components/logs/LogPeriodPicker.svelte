<!--
  Choix d'une plage de dates pour la période personnalisée.

  Le contenu de bulle DateRangePicker de @kotbo/ui : raccourcis, calendrier en
  deux clics, Annuler et Appliquer. Le contrat avec la bande d'activité reste
  des jours `AAAA-MM-JJ`, bornes comprises, jamais dans le futur ni au-delà de
  la durée que l'API accepte.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { DateRangePicker, type DateRange } from '@kotbo/ui';
  import { dayKey, parseDayKey } from '../../logs/logsView';

  // Même plafond que LOG_MAX_RETENTION_DAYS côté API : au-delà, rien à afficher.
  const MAX_DAYS_BACK = 365;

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

  const today = new Date();
  const oldest = new Date(today.getFullYear(), today.getMonth(), today.getDate() - MAX_DAYS_BACK);
  // L'ouverture ne se resynchronise pas : le brouillon appartient à l'utilisateur.
  let value = $state<DateRange>(untrack(() => ({ from: parseDayKey(from), to: parseDayKey(to) })));
</script>

<DateRangePicker
  bind:value
  min={oldest}
  max={today}
  onapply={(r) => onapply({ from: dayKey(r.from), to: dayKey(r.to) })}
  {oncancel}
/>
