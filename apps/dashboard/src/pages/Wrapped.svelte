<script lang="ts">
  import { brandingStore } from '../lib/stores/branding.svelte';
  import { pageTitle } from '../lib/pageFocus';
  /**
   * Accueil du Wrapped, façon Spotify : la carte du membre lance son Wrapped au toucher, les autres sont des
   * pochettes. Rien d'autre à lire ; la carte du membre se partage d'ici. Les stories s'ouvrent par-dessus.
   * Sans la coquille du dashboard : les membres sans accès au dashboard y ont droit aussi.
   * Rien de la console admin (verrou, génération) ici.
   */
  import { onMount, tick, untrack } from 'svelte';
  import { router } from 'tinro';
  import type { SessionGuild, WrappedGlobalSnapshot, WrappedServerReadResponse, WrappedShareState, WrappedStaffReadResponse, WrappedStaffSnapshot } from '@kotbo/contracts';
  import { WRAPPED_YEAR } from '@kotbo/contracts';
  import { m, dateLocale } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import { markWrappedSeen, wrappedStore } from '../lib/stores/wrapped.svelte';
  import { fetchGlobalWrapped, fetchMemberGuilds, fetchServerWrapped, fetchStaffWrapped, wrappedFailure } from '../lib/api/wrapped';
  import { toast } from '../lib/stores/toast.svelte';
  import { get } from 'svelte/store';
  import { throughPortal, wrappedPortal } from '../lib/stores/wrappedPortal';
  import { Button, Callout } from '../lib/components/ui';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import WrappedExperience, { type ExperienceKind, type ExperienceSnapshot } from '../lib/components/wrapped/WrappedExperience.svelte';
  import CreditsModal from '../lib/components/wrapped/CreditsModal.svelte';
  import WrappedLogo from '../lib/components/wrapped/WrappedLogo.svelte';
  import ServerSwitcherModal from '../lib/components/ServerSwitcherModal.svelte';
  import { serverSwitcherStore } from '../lib/stores/serverSwitcher.svelte';
  import WrappedSticker from '../lib/components/wrapped/WrappedSticker.svelte';
  import ShareSheet from '../lib/components/wrapped/ShareSheet.svelte';
  import { recapBlob, type ShareLayout } from '../lib/wrapped/shareImage';
  import { shareSource } from '../lib/wrapped/shareImages';
  import { memberRecap } from '../lib/wrapped/recap';
  import { demoAvatar } from '../lib/wrapped/archetypeArt';
  import { archetypeLabel } from '../lib/wrapped/labels';
  import { countdown, stateOf, type HubChoice } from '../lib/wrapped/hub';
  import { memberStory, staffStory, type StoryAccent } from '../lib/wrapped/stories';
  import { discordReasonKey, parseSentReturn } from '../lib/wrapped/discordSend';
  import { dynamicMessage } from '../lib/i18n';
  import { DEMO_MODE } from '../lib/demo/mode';
  import { loadPage } from '../lib/lazyRoutes';
  import { resolveGuildIconSrc, resolveUserAvatarSrc } from '../lib/discordMedia';

  // Un simple membre n'a aucun serveur dans `authStore` : la page lit la sienne et garde sa propre sélection,
  // sans toucher à celle du dashboard.
  type PickableGuild = Pick<SessionGuild, 'id' | 'name' | 'icon'> & Partial<SessionGuild>;
  let memberGuilds = $state<PickableGuild[] | null>(null);
  let memberGuildsFailed = $state(false);
  let pickedId = $state<string | null>(null);
  const guilds = $derived<PickableGuild[]>([
    ...authStore.guilds,
    ...(memberGuilds ?? []).filter((g) => !authStore.guilds.some((a) => a.id === g.id)),
  ]);
  const guildId = $derived(pickedId ?? authStore.selectedGuildId ?? guilds[0]?.id ?? null);
  const currentGuild = $derived(guilds.find((g) => g.id === guildId) ?? null);

  async function loadMemberGuilds() {
    memberGuildsFailed = false;
    memberGuilds = null;
    try {
      memberGuilds = (await fetchMemberGuilds()).guilds;
    } catch {
      memberGuilds = [];
      memberGuildsFailed = true;
    }
  }

  function selectGuild(id: string) {
    const mine = authStore.guilds.some((g) => g.id === id);
    pickedId = mine ? null : id;
    if (mine) authStore.setGuild(id);
  }

  const avail = $derived(wrappedStore.stateOf(guildId));
  const status = $derived(wrappedStore.statusOf(guildId));
  const member = $derived(wrappedStore.memberOf(guildId));
  const locale = $derived(dateLocale());

  let playing = $state<{ kind: ExperienceKind; snapshot: ExperienceSnapshot } | null>(null);
  let share = $state<WrappedShareState | null>(null);
  let serverRead = $state<WrappedServerReadResponse | null>(null);
  let visibility = $state<{ publicEnabled: boolean } | null>(null);
  let launching = $state<HubChoice | null>(null);
  let creditsOpen = $state(false);
  let shareOpen = $state(false);
  let staffRead = $state<WrappedStaffReadResponse | null>(null);
  const staffSnap = $derived(staffRead?.snapshot ?? null);
  let now = $state(Date.now());

  // Le bouton de l'annonce du bot ouvre `/wrapped?guild=<id>` : on sélectionne ce serveur une fois la session lue.
  $effect(() => {
    if (!authStore.initialized || memberGuilds === null) return;
    const params = new URLSearchParams(window.location.search);
    const wanted = params.get('guild');
    if (!wanted) return;
    // Consommé : sinon il annulerait le prochain changement de serveur.
    params.delete('guild');
    history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
    if (guilds.some((g) => g.id === wanted)) selectGuild(wanted);
  });
  // Les entrées de l'accueil attendent que le portail s'ouvre.
  const covered = $derived($wrappedPortal !== null && !$wrappedPortal.leaving);
  onMount(() => {
    // Arrivée directe (bouton de l'annonce, rechargement) : le portail s'ouvre quand même.
    if (!get(wrappedPortal)) void throughPortal(null, () => {});
    // Retour de l'autorisation Discord (envoi sur n'importe quel serveur) : un toast, puis on nettoie l'adresse.
    const back = parseSentReturn(window.location.search);
    if (back) {
      if (back.ok) toast.success(m.wr_dc_sent());
      else toast.error(dynamicMessage(discordReasonKey(back.reason)) ?? m.wr_dc_reason_failed());
      const params = new URLSearchParams(window.location.search);
      params.delete('sent'); params.delete('reason');
      history.replaceState(null, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
    }
    void loadMemberGuilds();
    const tick = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(tick);
  });

  $effect(() => {
    if (!guildId) return;
    void wrappedStore.load(guildId);
    untrack(() => markWrappedSeen(guildId));
  });

  // Une fois ouvert, on lit le Wrapped membre pour la carte, et celui du staff pour sa pochette.
  $effect(() => {
    const id = guildId;
    serverRead = null;
    staffRead = null;
    if (!id || avail !== 'open') return;
    void wrappedStore.loadMember(id).catch(() => null);
    if (authStore.hasGuildAccess) void fetchStaffWrapped(id).then((read) => { if (guildId === id) staffRead = read; }).catch(() => null);
  });
  $effect(() => {
    share = member?.share ?? null;
  });

  const memberSnap = $derived(member?.snapshot ?? null);
  const route = $derived(status?.route);
  const hubAvail = $derived<'open' | 'locked' | 'unavailable'>(avail === 'locked' ? 'locked' : avail === 'unavailable' ? 'unavailable' : 'open');
  const opensIn = $derived(avail === 'locked' ? countdown(now, status?.publicFrom ?? '2026-12-25T00:00:00+01:00') : null);

  const fmt = (n: number) => new Intl.NumberFormat(locale).format(n);
  const slideOf = <T,>(snap: { slides: Array<{ id: string; data: unknown }> } | null, id: string) => (snap?.slides.find((s) => s.id === id)?.data ?? null) as T | null;
  const messages = $derived(slideOf<{ total: number; topPercent: number }>(memberSnap, 'messages'));
  const voice = $derived(slideOf<{ hours: number }>(memberSnap, 'voice'));
  const streak = $derived(slideOf<{ longestDays: number }>(memberSnap, 'streak'));
  const archetype = $derived(memberSnap?.archetype ?? null);
  // Un admin Kotbo lit tous les serveurs : sans fiche à lui, il n'est pas dans cette équipe.
  const inStaff = $derived.by(() => {
    if (hubAvail === 'locked') return authStore.hasGuildAccess;
    const read = staffRead;
    const viewerId = authStore.user?.id ?? '';
    if (!read || (read.viewer === 'botAdmin' && !read.snapshot.sheets[viewerId])) return false;
    return staffStory(read.snapshot, viewerId).items.length > 0;
  });
  const covers = $derived.by(() => {
    const cover = (id: HubChoice, title: string, accent: StoryAccent) => ({ id, title, accent, state: stateOf(id, hubAvail, route) });
    return [
      cover('server', m.wr_pick_server(), 'green'),
      cover('global', m.wr_pick_global(), 'blue'),
      ...(inStaff ? [cover('staff', m.wr_pick_staff(), 'orange')] : []),
      cover('trailer', m.wr_pick_trailer(), 'violet'),
    ].filter((c) => c.state === 'open' || c.state === 'locked');
  });

  // Triés par identifiant : la pochette ne doit rien dire du classement que le Wrapped staff révèle.
  const staffFaces = $derived.by(() => {
    const people = [
      ...Object.values(staffSnap?.sheets ?? {}).map((sheet) => sheet.person),
      ...(slideOf<{ people: WrappedStaffSnapshot['sheets'][string]['person'][] }>(staffSnap, 'arrivals')?.people ?? []),
      ...(slideOf<{ items: WrappedStaffSnapshot['sheets'][string]['person'][] }>(staffSnap, 'promotions')?.items ?? []),
    ];
    const faces = new Map(people.flatMap((p) => (p.avatarUrl ? [[p.userId, p.avatarUrl] as const] : [])));
    return [...faces].sort(([a], [b]) => a.localeCompare(b)).slice(0, 3).map(([, url]) => url);
  });
  const otherGuilds = $derived(guilds.slice(0, 3));

  const avatar = $derived(memberSnap?.subject.avatarUrl ?? (DEMO_MODE ? demoAvatar(authStore.user?.username ?? 'toi') : resolveUserAvatarSrc(authStore.user?.id, authStore.user?.avatar)));
  const guildName = $derived(currentGuild?.name ?? '');
  const locked = $derived(avail === 'locked');
  const heroState = $derived(stateOf('member', hubAvail, route));
  const memberName = $derived(memberSnap?.subject.displayName ?? authStore.user?.username ?? '');
  const guildIcon = $derived(resolveGuildIconSrc(guildId, currentGuild?.icon));
  const closed = (state: string) => state === 'locked' || state === 'unavailable';

  // Un serveur trop petit n'a pas de carte à montrer.
  const canShareCard = $derived(heroState === 'open' && memberSnap !== null && memberStory(memberSnap).route !== 'small');
  async function formatImage(layout: ShareLayout): Promise<Blob> {
    if (!memberSnap) throw new Error('no snapshot');
    const guild = memberSnap.guild.name;
    return recapBlob(shareSource('member', guildId, share, null), {
      kicker: `${guild} · ${WRAPPED_YEAR}`,
      title: m.wr_recap_member_title({ guild }),
      hero: archetype ? archetypeLabel(archetype.id) : String(WRAPPED_YEAR),
      tiles: memberRecap(memberSnap, locale, false),
    }, layout);
  }

  async function read(id: string, choice: HubChoice): Promise<NonNullable<typeof playing>> {
    if (choice === 'member') return { kind: 'member', snapshot: (await wrappedStore.loadMember(id)).snapshot };
    if (choice === 'server') {
      const server = serverRead ?? (await fetchServerWrapped(id));
      serverRead = server;
      visibility = server.visibility;
      return { kind: 'server', snapshot: server.snapshot };
    }
    if (choice === 'global') return { kind: 'global', snapshot: (await fetchGlobalWrapped()).snapshot };
    if (choice === 'staff') return { kind: 'staff', snapshot: (await fetchStaffWrapped(id)).snapshot };
    return { kind: 'trailer', snapshot: null };
  }

  async function launch(choice: HubChoice, from: Element | null) {
    const id = guildId;
    if (!id || launching) return;
    launching = choice;
    const cover = covers.find((c) => c.id === choice);
    try {
      await throughPortal(from, async () => {
        const next = await read(id, choice);
        return () => (playing = next);
      }, { tone: cover?.accent ?? 'holo', title: cover?.title ?? m.wr_pick_member() });
    } catch (err) {
      toast.error(wrappedFailure(err) === 'locked' ? m.wr_locked_title() : m.wr_error_title());
    } finally {
      launching = null;
    }
  }

  // Un fondu, pas le portail : ses effets saccadaient pendant le montage du dashboard.
  async function toDashboard() {
    // Chargé avant de partir : ni squelette ni écran vide entre les deux.
    if (authStore.hasGuildAccess) await loadPage('/', () => import('./Home.svelte')).catch(() => null);
    const go = async () => { router.goto('/'); await tick(); };
    if (document.startViewTransition) document.startViewTransition(go);
    else await go();
  }

  const loadGlobal = async (): Promise<WrappedGlobalSnapshot> => (await fetchGlobalWrapped()).snapshot;
  function leave() {
    playing = null;
    if (guildId && member) wrappedStore.setShare(guildId, share ?? member.share);
  }
  const retry = () => guildId && wrappedStore.load(guildId, true);
  const when = (c: NonNullable<typeof opensIn>) => (c.days > 0 ? m.wr_hub_in_days({ d: c.days, h: c.hours }) : m.wr_hub_in_hours({ h: c.hours, min: c.minutes }));
</script>

<svelte:head><title>{pageTitle(m.wr_hub_title(), brandingStore.brandName)}</title></svelte:head>

{#snippet guildTile(id: string | null, name: string, hash: string | null | undefined)}
  {@const icon = resolveGuildIconSrc(id, hash)}
  {#if icon}<img class="tile" src={icon} alt="" />{:else}<span class="tile">{name.slice(0, 1)}</span>{/if}
{/snippet}

<div class="flex min-h-screen flex-col bg-background text-on-surface">
  <header class="flex items-center justify-between gap-3 px-[max(4vw,16px)] py-3">
    <div class="flex shrink-0 items-center gap-2">
      <Button variant="secondary" icon="arrow-left" onclick={toDashboard}>{authStore.hasGuildAccess ? m.me_back_dashboard() : m.me_title()}</Button>
      <span class="max-sm:hidden"><WrappedLogo size={48} /></span>
    </div>
    {#if !playing && guilds.length > 1}
      <button type="button" class="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-full border border-outline-variant bg-surface-container-low py-1 pl-1.5 pr-3 transition-colors hover:bg-surface-container-high" aria-haspopup="dialog" onclick={serverSwitcherStore.show}>
        {#if guildIcon}
          <img src={guildIcon} alt="" width="32" height="32" class="h-8 w-8 shrink-0 rounded-full object-cover" />
        {:else}
          <span class="icon-disc text-sm font-bold" aria-hidden="true">{guildName.slice(0, 1)}</span>
        {/if}
        <span class="sr-only">{m.sbx_switch_server()}</span>
        <span class="truncate text-sm font-semibold">{guildName || m.sbx_server()}</span>
        <Papicon icon="chevron-down" size={16} class="shrink-0 text-on-surface-variant" />
      </button>
    {/if}
  </header>

  <main class="flex flex-1 flex-col">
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
          {loadGlobal}
          onexit={leave}
        />
      </div>
    {:else}
      <div class="mx-auto grid w-full max-w-[1040px] gap-6 px-[max(4vw,16px)] pb-10 pt-2" class:wr-held={covered}>
        <h1 class="sr-only">{m.wr_hub_title()}</h1>
        {#if launching}<p class="text-center text-sm text-on-surface-variant" role="status">{m.wr_wait()}</p>{/if}
        {#if !guildId && memberGuildsFailed}
          <section class="grid justify-items-start gap-3" aria-live="polite">
            <h2 class="text-2xl font-extrabold">{m.wr_error_title()}</h2>
            <p class="text-on-surface-variant">{m.wr_error_desc()}</p>
            <Button variant="primary" onclick={loadMemberGuilds}>{m.wr_retry()}</Button>
          </section>
        {:else if !guildId && memberGuilds !== null}
          <p class="text-on-surface-variant">{m.wr_no_guild()}</p>
        {:else if !guildId || avail === 'unknown' || avail === 'loading'}
          <div class="wr-hub-grid" role="status" aria-busy="true" aria-label={m.wr_loading()}>
            <Skeleton height="h-[520px]" rounded="rounded-3xl" />
            <Skeleton height="h-[520px]" rounded="rounded-3xl" />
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

          {#key guildId}
          <div class="wr-hub-grid wr-deal">
            <section class="grid content-start gap-3" aria-label={m.wr_pick_member()}>
              <article class="wr-pass holo-sticker" class:closed={closed(heroState)}>
                <header class="wr-pass-head">
                  <span class="wr-pass-guild">
                    {#if guildIcon}<img src={guildIcon} alt="" width="22" height="22" />{/if}
                    <span>{guildName}</span>
                  </span>
                </header>
                <div class="wr-pass-seal"><WrappedSticker size={232} /></div>
                <div class="wr-pass-who">
                  {#if avatar}<img src={avatar} alt="" width="52" height="52" />{/if}
                  <div class="min-w-0">
                    <p class="wr-pass-name">{memberName}</p>
                    {#if archetype}<p class="wr-pass-type">{archetypeLabel(archetype.id)}</p>{/if}
                  </div>
                </div>
                {#if messages || voice || streak}
                  <dl class="wr-pass-figs">
                    {#if messages}<div><dt>{m.wr_hub_fig_messages()}</dt><dd>{fmt(messages.total)}</dd></div>{/if}
                    {#if voice}<div><dt>{m.wr_hub_fig_voice()}</dt><dd>{fmt(Math.round(voice.hours))} h</dd></div>{/if}
                    {#if streak}<div><dt>{m.wr_hub_fig_streak()}</dt><dd>{streak.longestDays} {m.wr_hub_fig_days()}</dd></div>{/if}
                  </dl>
                {/if}
                <span class="wr-pass-go" aria-hidden="true">{locked ? m.wr_hub_soon() : m.wr_launch()}</span>
                <button type="button" class="wr-pass-hit" aria-label={locked ? m.wr_hub_soon() : m.wr_launch()} aria-busy={launching === 'member'} disabled={closed(heroState)} onclick={(e) => launch('member', e.currentTarget.parentElement)}></button>
              </article>
              {#if canShareCard}
                <div class="mx-auto w-full max-w-[380px]"><Button icon="share" fullWidth onclick={() => (shareOpen = true)}>{m.wr_share()}</Button></div>
              {/if}
            </section>

            <div class="wr-covers">
              {#each covers as cover, i (cover.id)}
                <button type="button" class="wr-cover a-{cover.accent}" style="--i:{i}" aria-busy={launching === cover.id} disabled={cover.state === 'locked'} onclick={(e) => launch(cover.id, e.currentTarget)}>
                  {#if cover.state === 'locked'}<span class="wr-cover-soon">{m.wr_hub_soon()}</span>{/if}
                  <span class="wr-cover-art" aria-hidden="true">
                    {#if cover.id === 'server'}
                      {@render guildTile(guildId, guildName, currentGuild?.icon)}
                    {:else if cover.id === 'global'}
                      {#each otherGuilds as g (g.id)}{@render guildTile(g.id, g.name, g.icon)}{/each}
                    {:else if cover.id === 'staff'}
                      {#each staffFaces as face (face)}<img class="face" src={face} alt="" />{:else}<span class="tile"><Papicon icon="shield" size={40} /></span>{/each}
                    {:else}
                      <img class="logo" src="{import.meta.env.BASE_URL}favicon.svg" alt="" />
                    {/if}
                  </span>
                  <span class="wr-cover-title">{cover.title}</span>
                </button>
              {/each}
            </div>
          </div>
          {/key}
        {/if}
      </div>
    {/if}
  </main>

  <!-- Les attributions CC BY de la musique doivent rester accessibles. -->
  <footer class="mt-auto flex justify-center px-4 py-3">
    <Button variant="ghost" size="sm" onclick={() => (creditsOpen = true)}>{m.wr_credits_open()}</Button>
  </footer>
</div>

<!-- Sans rechargement : la page suit le serveur choisi et redistribue ses cartes. -->
<ServerSwitcherModal reload={false} {guilds} selectedId={guildId} onselect={selectGuild} />
<CreditsModal bind:open={creditsOpen} route="member" />
{#if canShareCard && !playing}
  <ShareSheet
    bind:open={shareOpen}
    kind="member"
    {guildId}
    {share}
    onshare={(next) => { share = next; if (guildId) wrappedStore.setShare(guildId, next); }}
    onslideimage={async () => {}}
    onformat={formatImage}
  />
{/if}
