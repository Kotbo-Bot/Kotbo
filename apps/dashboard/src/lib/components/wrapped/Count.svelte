<script lang="ts">
  /** Compteur qui monte de 0 à `value` (ease-out cubique). Sans animation si le mouvement est réduit. */
  import { onMount } from 'svelte';
  import { dateLocale } from '../../i18n';
  import { compact } from '../../wrapped/format';

  const { value, delay = 300, duration = 1300 }: { value: number; delay?: number; duration?: number } = $props();

  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // svelte-ignore state_referenced_locally
  let shown = $state(reduced ? value : 0);
  const text = $derived(compact(shown, dateLocale()));

  onMount(() => {
    if (reduced) return;
    const target = value;
    const start = performance.now() + delay;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.max(0, Math.min(1, (now - start) / duration));
      shown = Math.round(target * (1 - (1 - p) ** 3));
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  });
</script>

<span class="sr-only">{compact(value, dateLocale())}</span><span aria-hidden="true">{text}</span>
