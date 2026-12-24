<!-- Prochaine réunion : une ligne, ma réponse et le rappel. Le parent la monte et la démonte. -->
<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { m } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import { Button, Menu } from '../ui';

  type Delay = '15m' | '1h' | '3h' | '1d' | 'before';

  const {
    title,
    countdown,
    detail,
    answer,
    onAnswer,
    onRemind,
    onOpen,
    compact = false,
  }: {
    title: string;
    countdown: string;
    detail: string;
    answer: 'PRESENT' | 'ABSENT' | null;
    onAnswer: (answer: 'PRESENT' | 'ABSENT') => void;
    onRemind: (delay: Delay) => void;
    onOpen: () => void;
    /** Téléphone : deux réponses et une cloche (appui court : 1 h ; appui long : choisir). */
    compact?: boolean;
  } = $props();

  let menu = $state(false);
  let held = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = () => clearTimeout(timer);
  function press(event: PointerEvent) {
    held = false;
    if (event.button === 0) timer = setTimeout(() => ((held = true), (menu = true)), 450);
  }
  function contextmenu(event: MouseEvent) {
    event.preventDefault();
    release();
    held = menu = true;
  }
  function tap(event: MouseEvent) {
    // `detail` vaut 0 au clavier : un appui long antérieur ne doit pas l'avaler.
    if (held && event.detail !== 0) held = false;
    else onRemind('1h');
  }
  const focus = (node: HTMLElement) => node.focus();
  $effect(() => release);

  const status = $derived(
    answer === 'PRESENT' ? m.pln_c_rsvp_coming() : answer === 'ABSENT' ? m.pln_c_rsvp_away() : m.pln_c_rsvp_waiting(),
  );

  const delays = $derived(
    (
      [
        ['15m', m.pln_c_remind_15m()],
        ['1h', m.pln_c_remind_1h()],
        ['3h', m.pln_c_remind_3h()],
        ['1d', m.pln_c_remind_1d()],
        ['before', m.pln_c_remind_before()],
      ] as const
    ).map(([delay, label]) => ({ label, icon: 'clock', onselect: () => onRemind(delay) })),
  );

  /** La hauteur et la marge se replient : ce qui suit remonte sans à-coup. */
  function collapse(node: HTMLElement) {
    const height = node.offsetHeight;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return {
      duration: reduced ? 0 : 340,
      easing: cubicOut,
      css: (t: number, u: number) =>
        `overflow:hidden;height:${t * height}px;opacity:${t};margin-bottom:${-14 * u}px;transform:translateY(${-14 * u}px) scale(${1 - 0.03 * u})`,
    };
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (menu = false)} />

<div class="meeting-banner-wrap" class:compact transition:collapse|global>
  {#if compact}
    <div class="meeting-banner meeting-banner--compact bg-surface-container-lowest">
      <button type="button" class="flex min-h-11 items-center gap-2 px-1 text-left text-sm" onclick={onOpen}>
        <span class="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
        <span class="min-w-0 flex-1">
          <span class="block truncate"><b>{title}</b> <b class="text-primary">{countdown}</b></span>
          <span class="block truncate text-xs text-on-surface-variant">{detail}</span>
        </span>
      </button>
      <div class="grid grid-cols-[1fr_1fr_auto] gap-2">
        <Button class="!min-h-11 !rounded-full" icon="check" variant="secondary" onclick={() => onAnswer('PRESENT')}>{m.planning_rsvp_present()}</Button>
        <Button class="!min-h-11 !rounded-full" icon="x" variant="secondary" onclick={() => onAnswer('ABSENT')}>{m.planning_rsvp_absent()}</Button>
        <button
          type="button"
          class="bell btn btn-tonal"
          aria-label={m.pln_m_bell()}
          aria-haspopup="menu"
          aria-expanded={menu}
          onpointerdown={press}
          onpointerup={release}
          onpointerleave={release}
          onpointercancel={release}
          oncontextmenu={contextmenu}
          onclick={tap}
        >
          <Papicon icon="bell" size={17} /><Papicon icon="chevron-down" size={11} />
        </button>
      </div>
      {#if menu}
        <!-- Sans voile : le planning reste lisible derrière le choix du délai. -->
        <button type="button" class="fixed inset-0 z-30 cursor-default" aria-label={m.common_close()} onclick={() => (menu = false)}></button>
        <div class="delays bg-surface-container-lowest" role="menu" aria-label={m.pln_c_remind_choose()}>
          {#each delays as delay, i (delay.label)}
            {#if i === 0}
              <button type="button" role="menuitem" use:focus onclick={() => ((menu = false), delay.onselect())}><Papicon icon="clock" size={16} />{delay.label}</button>
            {:else}
              <button type="button" role="menuitem" onclick={() => ((menu = false), delay.onselect())}><Papicon icon="clock" size={16} />{delay.label}</button>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {:else}
  <div class="meeting-banner bg-surface-container-lowest">
    <span class="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true"></span>
    <button type="button" class="min-w-[13rem] flex-1 text-left text-sm" onclick={onOpen}>
      <b>{title}</b>
      <b class="text-primary">{countdown}</b>
      <span class="text-xs text-on-surface-variant">· {detail} · <span aria-live="polite">{status}</span></span>
    </button>
    <div class="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        class="!rounded-full"
        icon="check"
        variant={answer === 'PRESENT' ? 'primary' : 'secondary'}
        aria-pressed={answer === 'PRESENT'}
        onclick={() => onAnswer('PRESENT')}>{m.planning_rsvp_present()}</Button
      >
      <Button
        size="sm"
        class="!rounded-full"
        icon="x"
        variant={answer === 'ABSENT' ? 'danger' : 'secondary'}
        aria-pressed={answer === 'ABSENT'}
        onclick={() => onAnswer('ABSENT')}>{m.planning_rsvp_absent()}</Button
      >
      <span class="split">
        <Button size="sm" variant="ghost" icon="clock" onclick={() => onRemind('1h')}>{m.pln_c_remind_later()}</Button>
        <Menu items={delays} label={m.pln_c_remind_choose()} icon="chevron-down" />
      </span>
    </div>
  </div>
  {/if}
</div>

<style>
  .meeting-banner-wrap {
    padding: 2px;
  }

  .meeting-banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    padding: 0.5rem 0.5rem 0.5rem 1.125rem;
    border: 1px solid color-mix(in srgb, var(--primary-color) 35%, transparent);
    /* Pilule sur une ligne ; sur téléphone, où elle en prend plusieurs, les coins restent lisibles. */
    border-radius: 1.75rem;
    box-shadow: var(--glass-quiet-shadow);
  }

  /* Bouton et flèche d'un seul tenant. */
  .split {
    display: flex;
    overflow: hidden;
    border: 1px solid var(--outline-variant);
    border-radius: 9999px;
  }

  .split :global(.btn) {
    border: 0;
    border-radius: 0;
  }

  .split :global(.btn + .btn) {
    border-left: 1px solid var(--outline-variant);
  }

  .compact {
    flex: none;
    padding: 0 0.625rem 0.5rem;
  }

  .meeting-banner--compact {
    position: relative;
    flex-direction: column;
    align-items: stretch;
    gap: 0.25rem;
    padding: 0.375rem 0.625rem 0.625rem;
    border-radius: 1.25rem;
  }

  .bell {
    width: 3.25rem;
    min-height: 2.75rem;
    gap: 0.125rem;
    padding: 0;
    border-radius: 9999px;
    touch-action: manipulation;
    user-select: none;
    -webkit-touch-callout: none;
  }

  .delays {
    position: absolute;
    top: calc(100% - 0.25rem);
    right: 0.25rem;
    z-index: 40;
    width: 16.5rem;
    max-width: 100%;
    padding: 0.5rem;
    border: 1px solid var(--outline-variant);
    border-radius: 1.375rem;
    box-shadow: 0 20px 44px -14px color-mix(in srgb, black 40%, transparent);
    transform-origin: top right;
    animation: delays-in 0.22s cubic-bezier(0.3, 1.4, 0.5, 1);
  }

  .delays button {
    display: flex;
    width: 100%;
    min-height: 3rem;
    align-items: center;
    gap: 0.75rem;
    padding: 0 0.75rem;
    border-radius: 0.875rem;
    font-size: 0.875rem;
    text-align: left;
  }

  @keyframes delays-in {
    from { opacity: 0; transform: scale(0.85); }
  }

  @media (prefers-reduced-motion: reduce) {
    .delays {
      animation: none;
    }
  }
</style>
