<script lang="ts">
  /**
   * Accueil du Wrapped : un hub, pas un écran avec un bouton. Héros « Ton Wrapped » (archétype, trois chiffres),
   * puis la liste des Wrapped disponibles avec leur état, leur durée et leurs actions. Les stories se lancent en plein
   * écran par-dessus. Sans la coquille du dashboard : les membres sans accès au dashboard y ont droit aussi.
   * Rien de la console admin (verrou, génération) ici.
   */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import {
    WRAPPED_RELEASES,
    type WrappedGlobalSnapshot, type WrappedServerReadResponse, type WrappedShareState,
  } from '@kotbo/contracts';
  import { m, dateLocale } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import { markWrappedSeen, wrappedStore } from '../lib/stores/wrapped.svelte';
  import { fetchGlobalWrapped, fetchServerWrapped, fetchStaffWrapped, shareUrl, wrappedFailure } from '../lib/api/wrapped';
  import { toast } from '../lib/stores/toast.svelte';
  import { Button, Callout, ListGroup, ListRow } from '../lib/components/ui';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import WrappedExperience, { type ExperienceKind, type ExperienceSnapshot } from '../lib/components/wrapped/WrappedExperience.svelte';
  import CreditsModal from '../lib/components/wrapped/CreditsModal.svelte';
  import { archetypeArt, demoAvatar } from '../lib/wrapped/archetypeArt';
  import { archetypeLabel } from '../lib/wrapped/labels';
  import { countdown, estimateMinutes, stateOf, type HubChoice, type HubState } from '../lib/wrapped/hub';
  import { memberStory, serverStory, trailerStory, type StoryAccent } from '../lib/wrapped/stories';
  import { discordReasonKey, parseSentReturn } from '../lib/wrapped/discordSend';
  import { dynamicMessage } from '../lib/i18n';
  import { DEMO_MODE } from '../lib/demo/mode';
  import { resolveGuildIconSrc, resolveUserAvatarSrc } from '../lib/discordMedia';

  const guildId = $derived(authStore.selectedGuildId);
  const avail = $derived(wrappedStore.stateOf(guildId));
  const status = $derived(wrappedStore.statusOf(guildId));
  const member = $derived(wrappedStore.memberOf(guildId));
  const locale = $derived(dateLocale());

  let playing = $state<{ kind: ExperienceKind; snapshot: ExperienceSnapshot; recap: boolean } | null>(null);
  let share = $state<WrappedShareState | null>(null);
  let serverRead = $state<WrappedServerReadResponse | null>(null);
  let visibility = $state<{ publicEnabled: boolean } | null>(null);
  let launching = $state<HubChoice | null>(null);
  let creditsOpen = $state(false);
  let now = $state(Date.now());

  // Le bouton de l'annonce du bot ouvre `/wrapped?guild=<id>` : on sélectionne ce serveur une fois la session lue.
  $effect(() => {
    if (!authStore.initialized) return;
    const wanted = new URLSearchParams(window.location.search).get('guild');
    if (wanted && wanted !== authStore.selectedGuildId && authStore.guilds.some((g) => g.id === wanted)) authStore.setGuild(wanted);
  });
  onMount(() => {
    // Retour de l'autorisation Discord (envoi sur n'importe quel serveur) : un toast, puis on nettoie l'adresse.
    const back = parseSentReturn(window.location.search);
    if (back) {
      if (back.ok) toast.success(m.wr_dc_sent());
      else toast.error(dynamicMessage(discordReasonKey(back.reason)) ?? m.wr_dc_reason_failed());
      const params = new URLSearchParams(window.location.search);
      params.delete('sent'); params.delete('reason');
      history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
    }
    if (authStore.selectedGuildId) markWrappedSeen(authStore.selectedGuildId);
    const tick = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(tick);
  });

  $effect(() => {
    if (guildId) void wrappedStore.load(guildId);
  });

  // Une fois ouvert, on lit le Wrapped membre et serveur pour montrer de vrais chiffres (une lecture par serveur).
  $effect(() => {
    const id = guildId;
    serverRead = null;
    if (!id || avail !== 'open') return;
    void wrappedStore.loadMember(id).catch(() => null);
    void fetchServerWrapped(id).then((read) => { if (guildId === id) { serverRead = read; visibility = read.visibility; } }).catch(() => null);
  });
  $effect(() => {
    share = member?.share ?? null;
  });

  const memberSnap = $derived(member?.snapshot ?? null);
  const serverSnap = $derived(serverRead?.snapshot ?? null);
  const route = $derived(status?.route);
  const hubAvail = $derived<'open' | 'locked' | 'unavailable'>(avail === 'locked' ? 'locked' : avail === 'unavailable' ? 'unavailable' : 'open');
  const opensIn = $derived(avail === 'locked' ? countdown(now, status?.publicFrom ?? '2026-12-25T00:00:00+01:00') : null);

  const fmt = (n: number) => new Intl.NumberFormat(locale).format(n);
  const slideOf = <T,>(snap: { slides: Array<{ id: string; data: unknown }> } | null, id: string) => (snap?.slides.find((s) => s.id === id)?.data ?? null) as T | null;
  const messages = $derived(slideOf<{ total: number; topPercent: number }>(memberSnap, 'messages'));
  const voice = $derived(slideOf<{ hours: number }>(memberSnap, 'voice'));
  const streak = $derived(slideOf<{ longestDays: number }>(memberSnap, 'streak'));
  const archetype = $derived(memberSnap?.archetype ?? null);
  const serverActivity = $derived(slideOf<{ messages: number }>(serverSnap, 'activity'));
  const serverMembers = $derived(slideOf<{ members: number }>(serverSnap, 'intro'));

  interface Row { id: HubChoice; title: string; line: string; accent: StoryAccent; slides: number | null; minutes: number | null; state: HubState; badge: string | null }
  const trailer = trailerStory();

  const rows = $derived.by((): Row[] => {
    const mine = memberSnap ? memberStory(memberSnap) : null;
    const srv = serverSnap ? serverStory(serverSnap) : null;
    const stateFor = (choice: HubChoice) => stateOf(choice, hubAvail, route);
    const list: Row[] = [
      {
        id: 'member', title: m.wr_pick_member(), accent: 'violet', state: stateFor('member'),
        line: messages ? m.wr_hub_line_member({ messages: fmt(messages.total), top: messages.topPercent }) : m.wr_hub_line_member_empty(),
        slides: mine?.items.length ?? null, minutes: mine ? estimateMinutes(mine.items) : null,
        badge: share?.shared ? m.wr_hub_shared() : m.wr_hub_private(),
      },
      {
        id: 'server', title: m.wr_pick_server(), accent: 'green', state: stateFor('server'),
        line: serverActivity && serverMembers ? m.wr_hub_line_server({ members: fmt(serverMembers.members), messages: fmt(serverActivity.messages) }) : m.wr_hub_line_server_empty(),
        slides: srv?.items.length ?? null, minutes: srv ? estimateMinutes(srv.items) : null,
        badge: visibility?.publicEnabled ? m.wr_hub_public() : null,
      },
      { id: 'global', title: m.wr_pick_global(), accent: 'blue', state: stateFor('global'), line: m.wr_hub_line_global(), slides: null, minutes: null, badge: null },
    ];
    if (authStore.hasGuildAccess) list.push({ id: 'staff', title: m.wr_pick_staff(), accent: 'orange', state: stateFor('staff'), line: m.wr_hub_line_staff(), slides: null, minutes: null, badge: null });
    list.push({ id: 'trailer', title: m.wr_pick_trailer(), accent: 'cyan', state: 'open', line: m.wr_hub_line_trailer({ n: WRAPPED_RELEASES.length }), slides: trailer.items.length, minutes: estimateMinutes(trailer.items), badge: null });
    return list;
  });

  const avatar = $derived(memberSnap?.subject.avatarUrl ?? (DEMO_MODE ? demoAvatar(authStore.user?.username ?? 'toi') : resolveUserAvatarSrc(authStore.user?.id, authStore.user?.avatar)));
  const guildName = $derived(authStore.currentGuild?.name ?? '');
  const locked = $derived(avail === 'locked');
  const heroState = $derived(rows[0]?.state);

  async function launch(choice: HubChoice, recap = false) {
    if (!guildId || launching) return;
    launching = choice;
    try {
      if (choice === 'member') playing = { kind: 'member', snapshot: (await wrappedStore.loadMember(guildId)).snapshot, recap };
      else if (choice === 'server') {
        const read = serverRead ?? (await fetchServerWrapped(guildId));
        serverRead = read;
        visibility = read.visibility;
        playing = { kind: 'server', snapshot: read.snapshot, recap };
      } else if (choice === 'global') playing = { kind: 'global', snapshot: (await fetchGlobalWrapped()).snapshot, recap };
      else if (choice === 'staff') playing = { kind: 'staff', snapshot: (await fetchStaffWrapped(guildId)).snapshot, recap };
      else playing = { kind: 'trailer', snapshot: null, recap };
    } catch (err) {
      toast.error(wrappedFailure(err) === 'locked' ? m.wr_locked_title() : m.wr_error_title());
    } finally {
      launching = null;
    }
  }

  async function copyLink() {
    if (!share?.token) return;
    try {
      await navigator.clipboard.writeText(shareUrl(share.token));
      toast.success(m.wr_share_copied());
    } catch {
      toast.error(m.wr_share_copy_failed({ url: shareUrl(share.token) }));
    }
  }

  const loadGlobal = async (): Promise<WrappedGlobalSnapshot> => (await fetchGlobalWrapped()).snapshot;
  function leave() {
    playing = null;
    if (guildId && member) wrappedStore.setShare(guildId, share ?? member.share);
  }
  const retry = () => guildId && wrappedStore.load(guildId, true);
  const when = (c: NonNullable<typeof opensIn>) => (c.days > 0 ? m.wr_hub_in_days({ d: c.days, h: c.hours }) : m.wr_hub_in_hours({ h: c.hours, min: c.minutes }));
  const stateLabel = (s: HubState) => ({ open: m.wr_hub_state_open(), locked: m.wr_hub_state_locked(), insufficient: m.wr_hub_state_insufficient(), unavailable: m.wr_hub_state_unavailable() })[s];
</script>

<div class="min-h-screen bg-background text-on-surface">
  <header class="flex items-center justify-between gap-3 border-b border-outline-variant px-[max(4vw,16px)] py-3">
    <span class="font-semibold">{m.wr_title()}</span>
    {#if authStore.hasGuildAccess}<Button variant="ghost" size="sm" onclick={() => router.goto('/')}>{m.wr_back()}</Button>{/if}
  </header>

  {#if playing}
    <div class="px-[max(4vw,16px)] py-8">
      <WrappedExperience
        kind={playing.kind}
        snapshot={playing.snapshot}
        {guildId}
        viewerId={authStore.user?.id ?? null}
        bind:share
        bind:visibility
        canManageVisibility={serverRead?.canManageVisibility ?? false}
        startAt={playing.recap ? 'recap' : 'story'}
        {loadGlobal}
        onexit={leave}
      />
    </div>
  {:else}
    <div class="mx-auto grid w-full max-w-[1280px] gap-6 px-[max(4vw,16px)] py-6 lg:py-10">
      <div class="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p class="text-sm font-semibold text-on-surface-variant">2026</p>
          <h1 class="text-[clamp(28px,5vw,40px)] font-extrabold leading-tight tracking-tight">{m.wr_hub_title()}</h1>
        </div>
        {#if authStore.guilds.length > 1}
          <div class="wr-hub-guilds" role="radiogroup" aria-label={m.wr_hub_guilds()}>
            {#each authStore.guilds as g (g.id)}
              {@const icon = resolveGuildIconSrc(g.id, g.icon)}
              <button type="button" role="radio" aria-checked={g.id === guildId} class="wr-hub-guild" onclick={() => authStore.setGuild(g.id)}>
                {#if icon}<img src={icon} alt="" width="22" height="22" />{:else}<span class="ini" aria-hidden="true">{g.name.slice(0, 1)}</span>{/if}
                <span>{g.name}</span>
              </button>
            {/each}
          </div>
        {/if}
      </div>

      {#if !guildId}
        <p class="text-on-surface-variant">{m.wr_no_guild()}</p>
      {:else if avail === 'unknown' || avail === 'loading'}
        <div class="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" aria-busy="true" aria-label={m.wr_loading()}>
          <Skeleton height="h-[460px]" rounded="rounded-3xl" />
          <div class="grid gap-3"><Skeleton height="h-[88px]" rounded="rounded-2xl" /><Skeleton height="h-[88px]" rounded="rounded-2xl" /><Skeleton height="h-[88px]" rounded="rounded-2xl" /><Skeleton height="h-[88px]" rounded="rounded-2xl" /></div>
        </div>
      {:else if avail === 'none'}
        <section class="grid justify-items-start gap-3" aria-live="polite">
          <h2 class="text-2xl font-extrabold">{m.wr_error_title()}</h2>
          <p class="text-on-surface-variant">{m.wr_error_desc()}</p>
          <Button variant="primary" onclick={retry}>{m.wr_retry()}</Button>
        </section>
      {:else}
        {#if locked}
          <Callout variant="info" title={m.wr_hub_locked_title()}>
            {opensIn ? m.wr_hub_locked_desc({ when: when(opensIn) }) : m.wr_locked_desc_nodate()}
          </Callout>
        {:else if avail === 'unavailable'}
          <Callout variant="warning" title={m.wr_unavailable_title()}>{m.wr_unavailable_desc()}</Callout>
        {/if}

        <div class="grid items-start gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <section class="wr-hub-hero a-{archetype ? 'violet' : 'blue'}" aria-labelledby="wr-hub-hero-title">
            <p class="text-sm font-semibold">{guildName} · 2026</p>
            <h2 id="wr-hub-hero-title" class="text-[clamp(26px,4vw,34px)] font-extrabold leading-tight tracking-tight">{m.wr_ready_title()}</h2>
            {#if archetype}
              <img class="wr-hub-art" src={archetypeArt(archetype.id)} alt={archetypeLabel(archetype.id)} />
              <p class="text-lg font-bold">{archetypeLabel(archetype.id)}</p>
            {:else if avatar}
              <img class="wr-hub-art avatar" src={avatar} alt="" />
            {/if}
            {#if messages || voice || streak}
              <dl class="wr-hub-figs">
                {#if messages}<div><dd>{fmt(messages.total)}</dd><dt>{m.wr_hub_fig_messages()}</dt></div>{/if}
                {#if voice}<div><dd>{fmt(Math.round(voice.hours))} h</dd><dt>{m.wr_hub_fig_voice()}</dt></div>{/if}
                {#if streak}<div><dd>{streak.longestDays} {m.wr_hub_fig_days()}</dd><dt>{m.wr_hub_fig_streak()}</dt></div>{/if}
              </dl>
            {:else}
              <p class="opacity-80">{m.wr_ready_desc()}</p>
            {/if}
            <div class="flex flex-wrap gap-2">
              <Button variant="primary" disabled={heroState !== 'open' && heroState !== 'insufficient'} loading={launching === 'member'} onclick={() => launch('member')}>{locked ? m.wr_hub_soon() : m.wr_launch()}</Button>
              <Button variant="secondary" onclick={() => (creditsOpen = true)}>{m.wr_credits_open()}</Button>
            </div>
          </section>

          <section aria-labelledby="wr-hub-list-title" class="grid gap-3">
            <h2 id="wr-hub-list-title" class="text-lg font-bold">{m.wr_hub_list_title()}</h2>
            <ListGroup>
              {#each rows as row (row.id)}
                <ListRow label={row.title} description={row.line} stacked>
                  {#snippet media()}
                    <span class="wr-hub-thumb a-{row.accent}" aria-hidden="true">{row.slides ?? ''}</span>
                  {/snippet}
                  <div class="flex flex-wrap items-center gap-2">
                    <span class="badge">{stateLabel(row.state)}</span>
                    {#if row.state === 'open' && row.badge}<span class="badge">{row.badge}</span>{/if}
                    {#if row.slides !== null}<span class="text-xs text-on-surface-variant">{m.wr_hub_meta({ n: row.slides, min: row.minutes ?? 1 })}</span>{/if}
                    <span class="grow"></span>
                    {#if (row.id === 'member' || row.id === 'server') && row.state === 'open' && !locked}
                      <Button size="sm" variant="ghost" icon="share" onclick={() => launch(row.id, true)}>{m.wr_share()}</Button>
                    {/if}
                    {#if row.id === 'member' && share?.shared && share.token}
                      <Button size="sm" variant="ghost" icon="copy" onclick={copyLink}>{m.wr_hub_copy()}</Button>
                    {/if}
                    <Button size="sm" variant={row.id === 'trailer' ? 'secondary' : 'primary'} disabled={row.state === 'locked' || row.state === 'unavailable'} loading={launching === row.id} onclick={() => launch(row.id)}>
                      {row.state === 'locked' ? m.wr_hub_soon() : row.state === 'insufficient' ? m.wr_hub_see() : m.wr_hub_play()}
                    </Button>
                  </div>
                </ListRow>
              {/each}
            </ListGroup>
          </section>
        </div>
      {/if}
    </div>
  {/if}
</div>

<CreditsModal bind:open={creditsOpen} route="member" />
