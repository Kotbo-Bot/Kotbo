<script lang="ts">
  // Bandeau « Ton Wrapped est prêt » sur toutes les pages du dashboard, sur le modèle de PaymentAlertBanner.
  // Il charge aussi la disponibilité : la barre latérale s'en sert pour montrer ou non l'entrée « Wrapped ».
  import { router } from 'tinro';
  import { authStore } from '../../stores/auth.svelte';
  import { markWrappedSeen, wrappedSeen, wrappedStore } from '../../stores/wrapped.svelte';
  import { m } from '../../i18n';
  import { openWrapped } from './WrappedPortal.svelte';
  import Button from '../ui/Button.svelte';
  import WrappedLogo from './WrappedLogo.svelte';
  import { scallopPolygon } from '../../wrapped/scallop';

  const guildId = $derived(authStore.selectedGuildId);
  let dismissed = $state<Record<string, boolean>>({});
  let width = $state(0);
  let height = $state(0);

  $effect(() => {
    if (guildId && authStore.isAuthenticated) void wrappedStore.load(guildId);
  });

  const visible = $derived(Boolean(guildId) && wrappedStore.isOpen(guildId) && !dismissed[guildId ?? ''] && !wrappedSeen(guildId ?? ''));

  function dismiss() {
    if (!guildId) return;
    markWrappedSeen(guildId);
    dismissed[guildId] = true;
  }
  function open(event: MouseEvent) {
    // Le portail part du bandeau entier ; on ne le retire qu'une fois à couvert.
    const from = (event.currentTarget as Element).closest('.wr-long');
    void openWrapped(from, () => { dismiss(); router.goto('/wrapped'); });
  }
</script>

{#if visible}
  <!-- Le bandeau est lui-même le sticker, en long. L'ombre est posée sur le parent : le masque la couperait. -->
  <div class="wr-shadow mb-5" role="status">
    <div
      class="holo-sticker wr-long flex flex-wrap items-center gap-4 px-6 py-5"
      bind:offsetWidth={width}
      bind:offsetHeight={height}
      style:clip-path={width ? scallopPolygon(width, height) : undefined}
    >
      <WrappedLogo size={88} />
      <div class="min-w-0 flex-1 basis-56">
        <p class="text-lg font-extrabold">{m.wr_banner_title()}</p>
        <p class="text-body-sm">{m.wr_banner_desc({ guild: authStore.currentGuild?.name ?? '' })}</p>
      </div>
      <div class="flex gap-2">
        <Button variant="primary" size="sm" onclick={open}>{m.wr_banner_open()}</Button>
        <Button variant="secondary" size="sm" onclick={dismiss}>{m.wr_banner_dismiss()}</Button>
      </div>
    </div>
  </div>
{/if}

<style>
  .wr-shadow { filter: drop-shadow(0 3px 10px rgb(0 0 0 / 0.22)); }
  .wr-long {
    border-radius: 30px;
    /* En long, le dégradé conique du sticker rond dessinerait un point au milieu. */
    background:
      linear-gradient(115deg, #0000 30%, rgb(255 255 255 / 0.85) 46%, #0000 62%) 0 0 / 230% 100%,
      linear-gradient(105deg, #d2e9fa, #dcf5e2 24%, #faf4cf 42%, #f9dbe6 62%, #ddd3f8 82%, #dbdee6);
    box-shadow: none;
  }
</style>
