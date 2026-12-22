<!-- Lignes fantômes pendant un chargement : annoncées une seule fois, ignorées du lecteur d'écran ensuite. -->
<script lang="ts">
  import { m } from '../../i18n';

  let { rows = 6 }: { rows?: number } = $props();
  const widths = [62, 48, 70, 40, 56, 66, 52, 44];
</script>

<div class="overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest" role="status" aria-live="polite" aria-busy="true">
  <span class="lgj-sr">{m.lgj_loading_sr()}</span>
  <div class="px-4 pb-2 pt-3.5"><span class="lgj-skl" style="width:140px;height:14px;border-radius:6px"></span></div>
  {#each Array.from({ length: rows }, (_, i) => i) as i (i)}
    <div class="lgj-row flex min-h-[3.4rem] items-center gap-3 px-4 py-2" aria-hidden="true">
      <span class="lgj-skl" style="width:42px;height:12px;border-radius:6px"></span>
      <span class="lgj-skl" style="width:28px;height:28px;border-radius:99px"></span>
      <span class="flex flex-1 flex-col gap-1.5">
        <span class="lgj-skl" style="height:12px;width:{widths[i % widths.length]}%;border-radius:6px"></span>
        <span class="lgj-skl" style="height:10px;width:{28 + i * 5}%;border-radius:6px"></span>
      </span>
      <span class="lgj-skl hidden lg:block" style="width:132px;height:28px;border-radius:99px"></span>
    </div>
  {/each}
</div>
