<script lang="ts">
  /** Son du Wrapped : couper / remettre, et curseur de volume (gardé d'une visite à l'autre). */
  import { m } from '../../i18n';
  import type { WrappedAudio } from '../../wrapped/audio';

  const { audio }: { audio: WrappedAudio } = $props();

  // svelte-ignore state_referenced_locally
  let on = $state(audio.isEnabled);
  // svelte-ignore state_referenced_locally
  let level = $state(audio.volume);
  const quiet = $derived(!on || level === 0);

  export function toggle() {
    on = !on;
    audio.setEnabled(on);
  }
  function slide(event: Event) {
    level = Number((event.currentTarget as HTMLInputElement).value);
    audio.setVolume(level);
    if (level > 0 && !on) { on = true; audio.setEnabled(true); }
  }
</script>

{#if audio.available}
  <div class="wr-sound">
    <button type="button" class="wr-sq" aria-pressed={!quiet} aria-label={on ? m.wr_sound_off() : m.wr_sound_on()} onclick={toggle}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 9v6h4l5 4V5L8 9z" />{#if !quiet}<path d="M16.5 8.5a5 5 0 0 1 0 7" />{#if level > .5}<path d="M19 6a8.5 8.5 0 0 1 0 12" />{/if}{:else}<path d="M17 9l5 6M22 9l-5 6" />{/if}
      </svg>
    </button>
    <div class="wr-sound-pop"><div><input type="range" min="0" max="1" step="0.01" value={on ? level : 0} aria-label={m.wr_volume()} oninput={slide} style="--p:{(on ? level : 0) * 100}%" /></div></div>
  </div>
{/if}
