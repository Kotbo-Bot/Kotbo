<script lang="ts">
  /** Aperçu d'une carte, dessinée par le même moteur que celle qu'envoie le bot. */
  import { CARD_HEIGHT, CARD_WIDTH, drawCard, type CardDesign, type CardKind } from '@kotbo/shared/welcomeCard';
  import { m } from '../../i18n';

  let { design, imageUrl = null, kind }: { design: CardDesign; imageUrl?: string | null; kind: CardKind } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let background = $state<HTMLImageElement | null>(null);

  $effect(() => {
    background = null;
    const url = imageUrl?.trim();
    if (!url) return;
    // Sans `crossOrigin` : le canvas n'est jamais relu, et la plupart des hébergeurs n'envoient pas de CORS.
    const img = new Image();
    img.onload = () => (background = img);
    img.src = url;
    return () => (img.onload = null);
  });

  const sample = (template: string) =>
    template
      .replaceAll('{title}', kind === 'leave' ? m.wce_preview_leave_title() : kind === 'boost' ? m.announcements_preview_boost_title() : m.announcements_preview_welcome_title())
      .replaceAll('{subtitle}', m.announcements_preview_welcome_sub({ count: '1,234', server: 'KOTBO SERVER' }))
      .replace(/\{(user|utilisateur|username|pseudo|displayName|nom)\}/g, 'JeanDupont')
      .replace(/\{(server|serveur)\}/g, 'Kotbo Server')
      .replace(/\{(memberCount|membres|members|server\.human_count)\}/g, '1,234')
      .replace(/\{(boostCount|boosts)\}/g, '18');

  const avatar = (() => {
    const img = new Image();
    img.src = `${import.meta.env.BASE_URL}favicon.svg`;
    return img;
  })();
  let avatarReady = $state(false);
  avatar.decode().then(() => (avatarReady = true), () => {});

  $effect(() => {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    drawCard(ctx, design, {
      avatar: avatarReady ? avatar : null,
      background,
      text: sample,
      font: (size, weight) => `${weight === 'bold' ? 'bold ' : ''}${size}px "DejaVu Sans", Arial, sans-serif`,
    });
  });
</script>

<canvas bind:this={canvas} width={CARD_WIDTH} height={CARD_HEIGHT} class="block h-auto w-full rounded-xl" aria-label={m.wce_preview()}></canvas>
