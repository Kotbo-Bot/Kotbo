<script lang="ts">
  /** Crédits de la bande-son d'un parcours (attribution CC BY : toujours accessible en un clic). */
  import type { StoryMood, StoryRoute } from '../../wrapped/stories';
  import { creditsOf } from '../../wrapped/music';
  import { m } from '../../i18n';
  import { Modal } from '../ui';

  let { open = $bindable(false), route }: { open: boolean; route: StoryRoute } = $props();
  const MOOD_LABEL: Record<StoryMood, () => string> = {
    intro: m.wr_mood_intro, chill: m.wr_mood_chill, douce: m.wr_mood_douce,
    epique: m.wr_mood_epique, fete: m.wr_mood_fete, relais: m.wr_mood_relais,
  };
  const credits = $derived(creditsOf(route));
</script>

<Modal bind:open title={m.wr_credits_title()} subtitle={credits.length ? m.wr_credits_desc() : m.wr_credits_none()} size="md" onClose={() => (open = false)}>
  {#if credits.length}
    <div class="section-card-flush list-rows">
      {#each credits as { slug, mood, track } (slug)}
        <div class="list-row">
          <span>
            <span class="list-row__label">{m.wr_credits_track({ title: track.title })}</span>
            <span class="list-row__desc">
              {track.artist}{track.album === 'incompetech.com' ? '' : `, ${track.album}`} ·
              <a href={track.licenseUrl} target="_blank" rel="noopener noreferrer" class="underline">{track.license}</a> ·
              <a href={track.sourceUrl} target="_blank" rel="noopener noreferrer" class="underline">{m.wr_credits_source()}</a>
            </span>
          </span>
          <span class="list-row__control" style="font-weight:500;color:var(--on-surface-variant)">{MOOD_LABEL[mood]()}</span>
        </div>
      {/each}
    </div>
  {/if}
</Modal>
