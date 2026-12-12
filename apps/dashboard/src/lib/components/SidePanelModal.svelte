<!--
  Fenêtre modale avec un volet secondaire qui s'ouvre sur le côté, par un onglet collé
  à son bord droit (comme les options secondaires des rôles-boutons).

  Le Modal de @kotbo/ui rogne ce qui dépasse de sa fenêtre et ne piège le focus qu'à
  l'intérieur : un volet posé à côté serait coupé, hors d'atteinte au clavier et caché
  aux lecteurs d'écran par `aria-modal`. Ici, l'élément `role="dialog"` englobe la
  fenêtre, l'onglet et le volet ; seule la fenêtre visible rogne son contenu.
-->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import { fly } from 'svelte/transition';
  import { portal } from '../actions/portal';
  import { dialogFocus } from '../actions/dialogFocus';
  import { scrollLock } from '../scrollLock';
  import { m } from '../i18n';
  import Papicon from './Papicon.svelte';

  let {
    open = $bindable(false),
    sideOpen = $bindable(false),
    onClose = () => {},
    title,
    subtitle = '',
    sideTitle,
    sideDescription = '',
    sideMarked = false,
    children,
    side,
    footer,
  }: {
    open?: boolean;
    /** Volet secondaire ouvert. */
    sideOpen?: boolean;
    onClose?: () => void;
    title: string;
    subtitle?: string;
    /** Titre du volet, et nom de l'onglet qui l'ouvre. */
    sideTitle: string;
    sideDescription?: string;
    /** Un réglage du volet a été changé : l'onglet le signale tant que le volet est fermé. */
    sideMarked?: boolean;
    children: Snippet;
    side: Snippet;
    footer?: Snippet;
  } = $props();

  const titleId = $props.id();
  const sideId = `${titleId}-side`;

  function close() {
    open = false;
    onClose();
  }

  /** Échap ferme d'abord le volet, puis la fenêtre à l'appui suivant. */
  function handleEscape() {
    if (sideOpen) sideOpen = false;
    else close();
  }
</script>

{#if open}
  <div use:portal use:scrollLock class="fixed inset-0 flex items-center justify-center p-4" style="z-index: var(--layer-modal, 9999)" role="presentation">
    <button type="button" class="absolute inset-0 bg-black/40 cursor-default" tabindex="-1" aria-label={m.common_close()} onclick={close}></button>

    <!--
      Englobe la fenêtre, l'onglet et le volet : le piège du focus et `aria-modal` les
      couvrent tous. Le volet est posé en absolu : l'ouvrir ne déplace pas la fenêtre.
    -->
    <div
      use:dialogFocus={{ onEscape: handleEscape }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabindex="-1"
      class="relative w-full max-w-2xl focus:outline-none"
    >
      <div class="flex flex-col max-h-[90vh] overflow-hidden rounded-xl border border-outline-variant bg-surface-container-lowest shadow-2xl">
        <header class="flex items-center justify-between gap-3 px-5 py-4 border-b border-outline-variant">
          <div class="min-w-0 flex-1">
            <h3 id={titleId} class="text-base font-semibold text-on-surface">{title}</h3>
            {#if subtitle}<p class="text-sm text-on-surface-variant mt-0.5">{subtitle}</p>{/if}
          </div>
          <button
            type="button"
            onclick={close}
            class="w-8 h-8 flex items-center justify-center rounded-full bg-surface-container text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors cursor-pointer"
            aria-label={m.common_close()}
          >
            <Papicon icon="Cross" size={14} />
          </button>
        </header>

        <div class="flex-1 min-h-0 overflow-y-auto p-5">
          {@render children()}
        </div>

        {#if footer}
          <footer class="shrink-0 px-5 py-3.5 border-t border-outline-variant bg-surface-container-lowest">
            {@render footer()}
          </footer>
        {/if}
      </div>

      <!-- Onglet collé au bord droit : ouvre le volet. -->
      <button
        type="button"
        onclick={() => { sideOpen = !sideOpen; }}
        aria-expanded={sideOpen}
        aria-controls={sideId}
        aria-label={sideTitle}
        title={sideTitle}
        class="absolute top-24 -right-4 z-20 w-8 h-14 flex items-center justify-center rounded-full bg-surface-container-low border border-outline-variant/30 shadow-sm text-on-surface-variant hover:text-primary hover:border-primary/40 transition-colors cursor-pointer"
      >
        <Papicon icon={sideOpen ? 'ChevronLeft' : 'ChevronRight'} size={16} />
        {#if sideMarked && !sideOpen}
          <span class="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-primary ring-2 ring-surface-container-low"></span>
        {/if}
      </button>

      {#if sideOpen}
        <!--
          Par-dessus le bord droit de la fenêtre ; à côté d'elle seulement quand l'écran
          a la place de loger les deux sans déborder (1400 px).
        -->
        <aside
          id={sideId}
          aria-label={sideTitle}
          class="absolute z-30 inset-y-0 right-0 w-[min(20rem,calc(100%-1rem))] overflow-y-auto rounded-xl bg-surface-container-low border border-outline-variant/20 p-5 space-y-4 shadow-sm min-[1400px]:inset-y-auto min-[1400px]:top-0 min-[1400px]:right-auto min-[1400px]:left-full min-[1400px]:ml-5 min-[1400px]:w-80 min-[1400px]:max-h-[90vh]"
          transition:fly={{ x: -12, duration: 160 }}
        >
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="text-sm font-semibold text-on-surface">{sideTitle}</p>
              {#if sideDescription}<p class="text-2xs text-on-surface-variant mt-0.5">{sideDescription}</p>{/if}
            </div>
            <button
              type="button"
              onclick={() => { sideOpen = false; }}
              class="p-1.5 rounded-full text-on-surface-variant hover:bg-surface-container-high/50 transition-colors cursor-pointer"
              aria-label={m.common_close()}
            >
              <Papicon icon="Cross" size={14} />
            </button>
          </div>
          {@render side()}
        </aside>
      {/if}
    </div>
  </div>
{/if}
