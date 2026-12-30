<script lang="ts">
  /** Payeur sans compte Discord relié : ses initiales, dans un rond en pointillés. */
  const { name, large = false }: { name: string | null; large?: boolean } = $props();
  const initials = $derived(
    (name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join('') || '?',
  );
</script>

<span class="grid shrink-0 place-items-center rounded-full border border-dashed border-outline-variant font-semibold text-on-surface-variant {large ? 'h-16 w-16 text-xl' : 'h-9 w-9 text-sm'}" aria-hidden="true">{initials}</span>
