<!-- Photo d'un membre à hauteur de texte, avec repli sur ses initiales. -->
<script lang="ts">
  import { memberAvatarSrc, localInitialAvatar } from '../../discordMedia';
  import { memberIdentities } from '../../stores/memberIdentities.svelte';

  let { userId = null, name, size = 28 }: { userId?: string | null; name: string; size?: number } = $props();

  const known = $derived(memberIdentities.get(userId));
  const src = $derived(memberAvatarSrc(known?.avatarUrl ?? null, name, userId));
  const fallback = $derived(localInitialAvatar(name, userId));
  function onerror(event: Event) {
    const img = event.currentTarget as HTMLImageElement;
    if (img.src !== fallback) img.src = fallback;
  }
</script>

<img {src} alt="" width={size} height={size} loading="lazy" {onerror} class="shrink-0 rounded-full bg-surface-container object-cover" style="width:{size}px;height:{size}px" />
