<script lang="ts">
  // Bandeau « Ton Wrapped est prêt » sur toutes les pages du dashboard, sur le modèle de PaymentAlertBanner.
  // Il charge aussi la disponibilité : la barre latérale s'en sert pour montrer ou non l'entrée « Wrapped ».
  import { router } from 'tinro';
  import { authStore } from '../../stores/auth.svelte';
  import { markWrappedSeen, wrappedSeen, wrappedStore } from '../../stores/wrapped.svelte';
  import { m } from '../../i18n';
  import Callout from '../ui/Callout.svelte';
  import Button from '../ui/Button.svelte';

  const guildId = $derived(authStore.selectedGuildId);
  let dismissed = $state<Record<string, boolean>>({});

  $effect(() => {
    if (guildId && authStore.isAuthenticated) void wrappedStore.load(guildId);
  });

  const visible = $derived(Boolean(guildId) && wrappedStore.isOpen(guildId) && !dismissed[guildId ?? ''] && !wrappedSeen(guildId ?? ''));

  function dismiss() {
    if (!guildId) return;
    markWrappedSeen(guildId);
    dismissed[guildId] = true;
  }
  function open() {
    dismiss();
    router.goto('/wrapped');
  }
</script>

{#if visible}
  <div class="holo-sticker rounded-2xl mb-5" role="status">
    <Callout variant="info" icon="sparkles" title={m.wr_banner_title()}>
      {m.wr_banner_desc({ guild: authStore.currentGuild?.name ?? '' })}
      {#snippet actions()}
        <Button variant="primary" size="sm" onclick={open}>{m.wr_banner_open()}</Button>
        <Button variant="secondary" size="sm" onclick={dismiss}>{m.wr_banner_dismiss()}</Button>
      {/snippet}
    </Callout>
  </div>
{/if}
