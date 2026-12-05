<!-- Prochaine réunion : une ligne, ma réponse et le rappel. Le parent la monte et la démonte. -->
<script lang="ts">
  import { cubicOut } from 'svelte/easing';
  import { m } from '../../i18n';
  import { Button, Menu } from '../ui';

  type Delay = '15m' | '1h' | '3h' | 'before';

  const {
    title,
    countdown,
    detail,
    answer,
    onAnswer,
    onRemind,
    onOpen,
  }: {
    title: string;
    countdown: string;
    detail: string;
    answer: 'PRESENT' | 'ABSENT' | null;
    onAnswer: (answer: 'PRESENT' | 'ABSENT') => void;
    onRemind: (delay: Delay) => void;
    onOpen: () => void;
  } = $props();

  const status = $derived(
    answer === 'PRESENT' ? m.pln_c_rsvp_coming() : answer === 'ABSENT' ? m.pln_c_rsvp_away() : m.pln_c_rsvp_waiting(),
  );

  const delays = $derived(
    (
      [
        ['15m', m.pln_c_remind_15m()],
        ['1h', m.pln_c_remind_1h()],
        ['3h', m.pln_c_remind_3h()],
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

<div class="meeting-banner-wrap" transition:collapse|global>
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
      <span class="flex items-center gap-0.5">
        <Button size="sm" class="!rounded-full" icon="clock" onclick={() => onRemind('1h')}>{m.pln_c_remind_later()}</Button>
        <Menu items={delays} label={m.pln_c_remind_choose()} icon="chevron-down" />
      </span>
    </div>
  </div>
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
</style>
