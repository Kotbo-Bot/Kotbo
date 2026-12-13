<script lang="ts">
  /** Anneau de progression (0..1) avec une valeur au centre. */
  const { p, value, label }: { p: number; value: string; label: string } = $props();
</script>

<div class="wr-ring" style="--p:{Math.max(0, Math.min(1, p))};--len:289">
  <svg viewBox="0 0 110 110" aria-hidden="true"><circle class="bgc" cx="55" cy="55" r="46" /><circle class="fgc" cx="55" cy="55" r="46" /></svg>
  <div><b>{value}</b><span>{label}</span></div>
</div>
