<script lang="ts" module>
  import type {
    WrappedGlobalSnapshot, WrappedMemberSnapshot, WrappedServerSnapshot, WrappedShareState, WrappedStaffSnapshot,
  } from '@kotbo/contracts';

  export type ExperienceKind = 'member' | 'server' | 'global' | 'staff' | 'trailer';
  export type ExperienceSnapshot = WrappedMemberSnapshot | WrappedServerSnapshot | WrappedGlobalSnapshot | WrappedStaffSnapshot | null;
</script>

<script lang="ts">
  /**
   * Un Wrapped de bout en bout : lecteur de stories plein écran, puis récap, avec partage, comparaison et
   * parcours bonus. Ne sait rien de la manière dont on a obtenu le snapshot (page connectée, lien public,
   * aperçu admin) : tout passe par les props.
   */
  import { Button } from '../ui';
  import { m, dateLocale } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { throughPortal } from '../../stores/wrappedPortal';
  import { onDestroy } from 'svelte';
  import { WrappedAudio } from '../../wrapped/audio';
  import SoundControl from './SoundControl.svelte';
  import StoryPlayer from './StoryPlayer.svelte';
  import WrappedRecap from './WrappedRecap.svelte';
  import WrappedSticker from './WrappedSticker.svelte';
  import ShareSheet from './ShareSheet.svelte';
  import CompareSheet from './CompareSheet.svelte';
  import MemberSlide from './slides/MemberSlide.svelte';
  import ServerSlide from './slides/ServerSlide.svelte';
  import GlobalSlide from './slides/GlobalSlide.svelte';
  import StaffSlide from './slides/StaffSlide.svelte';
  import TrailerSlide from './slides/TrailerSlide.svelte';
  import SmallSlide from './slides/SmallSlide.svelte';
  import ReactionBar from './ReactionBar.svelte';
  import { WrappedReactions } from '../../stores/wrappedReactions.svelte';
  import type { SlideEnv } from './slides/types';
  import { globalStory, memberStory, serverStory, staffStory, trailerStory, type StoryItem, type StoryRoute } from '../../wrapped/stories';
  import { globalRecap, memberRecap, serverRecap, staffRecap, trailerRecap, type RecapTile } from '../../wrapped/recap';
  import { downloadBlob, readSlideText, recapBlob, renderCard, type ShareLayout } from '../../wrapped/shareImage';
  import { fetchShareImage, shareImageUrl, shareSlideIndex, shareSource, type ShareKind } from '../../wrapped/shareImages';
  import { API_BASE_URL } from '../../api/client';
  import { archetypeLabel } from '../../wrapped/labels';
  import { WRAPPED_YEAR } from '@kotbo/contracts';

  let {
    kind,
    snapshot,
    guildId = null,
    viewerId = null,
    isPublic = false,
    share = $bindable(null),
    visibility = $bindable(null),
    canManageVisibility = false,
    canShare = true,
    loadGlobal = null,
    onexit,
  }: {
    kind: ExperienceKind;
    snapshot: ExperienceSnapshot;
    guildId?: string | null;
    viewerId?: string | null;
    isPublic?: boolean;
    share?: WrappedShareState | null;
    visibility?: { publicEnabled: boolean } | null;
    canManageVisibility?: boolean;
    canShare?: boolean;
    /** Charge le Wrapped global (bonus après le Wrapped membre). */
    loadGlobal?: (() => Promise<WrappedGlobalSnapshot>) | null;
    onexit: () => void;
  } = $props();

  // Le parcours joué peut changer en cours de route (bande-annonce, bonus) sans quitter l'écran.
  let override = $state<{ kind: ExperienceKind; snapshot: ExperienceSnapshot } | null>(null);
  const activeKind = $derived(override?.kind ?? kind);
  const activeSnapshot = $derived(override ? override.snapshot : snapshot);
  const detour = $derived(override !== null);

  let phase = $state<'story' | 'recap'>('story');
  let run = $state(0);
  let shareOpen = $state(false);
  let shareFromSlide = $state<number | null>(null);
  let compareOpen = $state(false);
  let player = $state<{ finishAudio: () => void }>();
  // La bande-son vit avec l'expérience, pas avec le lecteur : elle continue sur le récap.
  const audio = new WrappedAudio();
  onDestroy(() => audio.dispose());

  const locale = $derived(dateLocale());

  const story = $derived.by((): { route: StoryRoute; items: StoryItem[] } => {
    const s = activeSnapshot;
    if (activeKind === 'trailer' || !s) return trailerStory();
    if (activeKind === 'member') return memberStory(s as WrappedMemberSnapshot);
    if (activeKind === 'server') return serverStory(s as WrappedServerSnapshot);
    if (activeKind === 'global') return globalStory(s as WrappedGlobalSnapshot);
    return staffStory(s as WrappedStaffSnapshot, viewerId);
  });

  // Réactions : seulement sur le Wrapped serveur d'un membre connecté (ni page publique, ni aperçu admin).
  const reactions = new WrappedReactions();
  const reactable = $derived(activeKind === 'server' && Boolean(guildId) && canShare && !isPublic && !detour && story.route !== 'small');
  $effect(() => {
    void reactions.load(reactable ? guildId : null);
  });

  const guildInfo = $derived(activeSnapshot && 'guild' in activeSnapshot ? activeSnapshot.guild : null);
  const subject = $derived(activeSnapshot && 'subject' in activeSnapshot ? activeSnapshot.subject : null);
  const since = $derived(activeSnapshot?.meta.since ?? {});
  const smallInfo = $derived(activeSnapshot && 'small' in activeSnapshot ? activeSnapshot.small : null);

  const who = $derived(
    activeKind === 'trailer' ? m.wr_pick_trailer()
      : activeKind === 'global' ? m.wr_pick_global()
        : `${guildInfo?.name ?? 'Kotbo'} · ${WRAPPED_YEAR}`,
  );

  const tiles = $derived.by((): RecapTile[] => {
    const s = activeSnapshot;
    if (activeKind === 'trailer' || !s) return trailerRecap(locale);
    if (activeKind === 'member') return memberRecap(s as WrappedMemberSnapshot, locale, isPublic);
    if (activeKind === 'server') return serverRecap(s as WrappedServerSnapshot, locale);
    if (activeKind === 'global') return globalRecap(s as WrappedGlobalSnapshot, locale);
    return staffRecap(s as WrappedStaffSnapshot, viewerId, locale);
  });

  const recapTitle = $derived(
    activeKind === 'member' ? m.wr_recap_member_title({ guild: guildInfo?.name ?? '' })
      : activeKind === 'server' ? m.wr_recap_server_title({ guild: guildInfo?.name ?? '' })
        : activeKind === 'global' ? m.wr_recap_global_title()
          : activeKind === 'staff' ? m.wr_recap_staff_title({ guild: guildInfo?.name ?? '' })
            : m.wr_recap_trailer_title(),
  );
  const recapSub = $derived(
    activeKind === 'member' ? (isPublic ? '' : m.wr_recap_member_sub())
      : activeKind === 'server' ? m.wr_recap_server_sub()
        : activeKind === 'global' ? m.wr_recap_global_sub()
          : activeKind === 'staff' ? m.wr_recap_staff_sub()
            : m.wr_recap_trailer_sub(),
  );

  const faceUrl = $derived(subject?.avatarUrl ?? guildInfo?.iconUrl ?? null);

  const env = $derived<Omit<SlideEnv, 'unlock'>>({
    guild: guildInfo, subject, isPublic, since, locale,
    act: (action) => {
      if (action === 'recap') finish();
      else if (action === 'trailer') void throughPortal(document.querySelector('.wr-stage'), () => () => playOther('trailer', null), { tone: 'violet', title: m.wr_pick_trailer() });
      else if (action === 'share') { shareFromSlide = null; shareOpen = true; }
      else if (action === 'home') onexit();
      else if (action === 'add') window.open('/servers', '_blank', 'noopener');
      else if (action === 'news') window.open('/news', '_blank', 'noopener');
    },
  });

  function finish() {
    phase = 'recap';
    player?.finishAudio();
  }
  function replay(event: MouseEvent) {
    void throughPortal(event.currentTarget as Element, () => () => { phase = 'story'; run++; });
  }
  function playOther(next: ExperienceKind, snap: ExperienceSnapshot) {
    override = { kind: next, snapshot: snap };
    phase = 'story';
    run++;
  }
  function backToMine() {
    override = null;
    phase = 'recap';
  }
  async function bonus(event: MouseEvent) {
    const load = loadGlobal;
    if (!load) return;
    try {
      await throughPortal(event.currentTarget as Element, async () => {
        const next = await load();
        return () => playOther('global', next);
      }, { tone: 'blue', title: m.wr_pick_global() });
    } catch { toast.error(m.wr_error_title()); }
  }
  /** Fermeture du récap : un court fondu, puis on quitte. */
  let leaving = $state(false);
  function closeRecap() {
    if (leaving) return;
    leaving = true;
    setTimeout(() => { leaving = false; close(); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420);
  }
  function close() {
    if (activeSnapshot && 'small' in activeSnapshot && activeSnapshot.small) { onexit(); return; }
    if (phase === 'story' && detour) { backToMine(); return; }
    onexit();
  }

  // ---- images à partager ----
  // Le serveur dessine les images (route publique) quand le lien est public ; sinon, ou si la route échoue, le canvas.
  const accentOf = (i: number | null) => (i === null ? 'violet' : story.items[i]?.accent ?? 'violet');
  const source = $derived(detour ? null : shareSource(activeKind as ShareKind, guildId, share, visibility));

  async function fromServer(file: number | 'recap'): Promise<Blob | null> {
    if (!source) return null;
    try {
      return await fetchShareImage(shareImageUrl(source, file, API_BASE_URL));
    } catch {
      return null;
    }
  }

  async function slideImage() {
    const index = shareFromSlide ?? 0;
    const item = story.items[index];
    const n = item ? shareSlideIndex(activeKind as ShareKind, activeSnapshot, item.id) : null;
    const remote = n === null ? null : await fromServer(n);
    if (remote) { downloadBlob(remote, `wrapped-${WRAPPED_YEAR}-${index + 1}.png`); return; }
    const scene = document.querySelector('.wr-scene .sc:not(.out)');
    const text = readSlideText(scene);
    const blob = await renderCard({ accent: accentOf(index), kicker: who, ...text, footer: 'Kotbo Wrapped 2026' });
    downloadBlob(blob, `wrapped-${WRAPPED_YEAR}-${index + 1}.png`);
  }
  async function formatImage(layout: ShareLayout): Promise<Blob> {
    const s = activeSnapshot;
    const arch = s && 'archetype' in s ? s.archetype : null;
    return recapBlob(source, { kicker: who, title: recapTitle, hero: arch ? archetypeLabel(arch.id) : String(WRAPPED_YEAR), tiles }, layout);
  }

  const isSmall = $derived(story.route === 'small');
  const sharing = $derived(!isSmall && activeKind !== 'staff');
</script>

{#if phase === 'story'}
  {#key `${run}-${activeKind}`}
    <StoryPlayer
      bind:this={player}
      {audio}
      items={story.items}
      route={story.route}
      {who}
      {sharing}
      paused={shareOpen || compareOpen}
      onclose={close}
      onfinish={() => (isSmall ? onexit() : finish())}
      onshare={(index) => { shareFromSlide = index; shareOpen = true; }}
    >
      {#snippet slide({ item, unlock })}
        {@const e = { ...env, unlock }}
        {#if isSmall}
          <SmallSlide small={smallInfo} env={e} />
        {:else if activeKind === 'member'}
          <MemberSlide {item} env={e} />
        {:else if activeKind === 'server'}
          <ServerSlide {item} env={e} />
        {:else if activeKind === 'global'}
          <GlobalSlide {item} env={e} />
        {:else if activeKind === 'staff'}
          <StaffSlide {item} env={e} />
        {:else}
          <TrailerSlide {item} env={e} />
        {/if}
      {/snippet}
      {#snippet overlay({ item })}
        {#if reactable && reactions.available}<ReactionBar {reactions} slideId={item.id} />{/if}
      {/snippet}
    </StoryPlayer>
  {/key}
{:else}
  <div class="wr-overlay wr-recap" class:wr-closing={leaving} style:--wr-hi="#b9a2ff">
    <div class="sc a-violet on">
      <div class="wr-top">
        <div class="wr-who"><span>{who}</span></div>
        <div class="wr-tools">
          <SoundControl {audio} />
          <button type="button" class="wr-sq" aria-label={m.wr_close()} onclick={closeRecap}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
      </div>
      <div class="wr-recap-in">
    <div class="wr-final">
      <div class="wr-final-side">
        <article class="wr-pass holo-sticker">
          <header class="wr-pass-head"><span class="wr-pass-guild"><span>{who}</span></span></header>
          <div class="wr-pass-seal"><WrappedSticker size={200} /></div>
          <div class="wr-pass-who">
            {#if faceUrl}<img src={faceUrl} alt="" width="52" height="52" />{/if}
            <div class="min-w-0">
              <h2 class="wr-final-title">{recapTitle}</h2>
              {#if recapSub}<p class="wr-pass-type">{recapSub}</p>{/if}
            </div>
          </div>
        </article>
        <Button variant="primary" icon="share" fullWidth onclick={() => { shareFromSlide = null; shareOpen = true; }}>{m.wr_share()}</Button>
        <div class="flex flex-wrap justify-center gap-2">
          <Button icon="play" onclick={replay}>{m.wr_recap_replay()}</Button>
          {#if activeKind === 'member' && !isPublic && canShare}<Button icon="users" onclick={() => (compareOpen = true)}>{m.wr_recap_compare()}</Button>{/if}
          {#if activeKind === 'member' && loadGlobal && !detour}<Button onclick={bonus}>{m.wr_recap_bonus()}</Button>{/if}
          {#if detour}<Button onclick={backToMine}>{m.wr_back()}</Button>{:else}<Button variant="ghost" onclick={onexit}>{m.wr_home()}</Button>{/if}
        </div>
      </div>
      <div class="grid gap-4">
        <WrappedRecap {tiles} route={story.route} />
        {#if reactable && reactions.available}<ReactionBar {reactions} slideId="recap" inline />{/if}
      </div>
    </div>
      </div>
    </div>
  </div>
{/if}

<ShareSheet
  bind:open={shareOpen}
  kind={activeKind}
  {guildId}
  {share}
  {visibility}
  {canManageVisibility}
  canShare={canShare && !detour}
  fromSlide={shareFromSlide !== null}
  onshare={(next) => (share = next)}
  onvisibility={(next) => (visibility = next)}
  onslideimage={slideImage}
  onformat={formatImage}
/>
{#if activeKind === 'member' && activeSnapshot}
  <CompareSheet bind:open={compareOpen} mine={activeSnapshot as WrappedMemberSnapshot} {locale} />
{/if}
