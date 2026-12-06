<script lang="ts">
  /**
   * « Ton Wrapped 2026 est prêt » : accueil du Wrapped d'un membre connecté, sans la coquille du dashboard
   * (les membres sans accès au dashboard y ont droit aussi). Les stories se lancent en plein écran par-dessus.
   */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import type { WrappedGlobalSnapshot, WrappedServerReadResponse, WrappedShareState } from '@kotbo/contracts';
  import { m } from '../lib/i18n';
  import { authStore } from '../lib/stores/auth.svelte';
  import { markWrappedSeen, wrappedStore } from '../lib/stores/wrapped.svelte';
  import { fetchGlobalWrapped, fetchServerWrapped, fetchStaffWrapped, wrappedFailure } from '../lib/api/wrapped';
  import { toast } from '../lib/stores/toast.svelte';
  import { Button, Callout, Segmented } from '../lib/components/ui';
  import WrappedExperience, { type ExperienceKind, type ExperienceSnapshot } from '../lib/components/wrapped/WrappedExperience.svelte';
  import { demoAvatar } from '../lib/wrapped/archetypeArt';
  import { DEMO_MODE } from '../lib/demo/mode';
  import { resolveUserAvatarSrc } from '../lib/discordMedia';

  type Choice = Extract<ExperienceKind, 'member' | 'server' | 'global' | 'staff' | 'trailer'>;

  const guildId = $derived(authStore.selectedGuildId);
  const avail = $derived(wrappedStore.stateOf(guildId));
  const response = $derived(wrappedStore.memberOf(guildId));

  let choice = $state<Choice>('member');
  let starting = $state(false);
  let playing = $state<{ kind: ExperienceKind; snapshot: ExperienceSnapshot } | null>(null);
  let share = $state<WrappedShareState | null>(null);
  let serverRead = $state<WrappedServerReadResponse | null>(null);
  let visibility = $state<{ publicEnabled: boolean } | null>(null);

  // Le bouton de l'annonce du bot ouvre `/wrapped?guild=<id>` : on sélectionne ce serveur une fois la session lue.
  $effect(() => {
    if (!authStore.initialized) return;
    const wanted = new URLSearchParams(window.location.search).get('guild');
    if (wanted && wanted !== authStore.selectedGuildId && authStore.guilds.some((g) => g.id === wanted)) authStore.setGuild(wanted);
  });
  onMount(() => {
    if (authStore.selectedGuildId) markWrappedSeen(authStore.selectedGuildId);
  });

  $effect(() => {
    if (guildId) void wrappedStore.load(guildId);
  });
  $effect(() => {
    share = response?.share ?? null;
  });

  const options = $derived<Array<{ value: Choice; label: string }>>([
    { value: 'member', label: m.wr_pick_member() },
    { value: 'server', label: m.wr_pick_server() },
    { value: 'global', label: m.wr_pick_global() },
    ...(authStore.hasGuildAccess ? [{ value: 'staff' as const, label: m.wr_pick_staff() }] : []),
    { value: 'trailer', label: m.wr_pick_trailer() },
  ]);

  const avatar = $derived(response?.snapshot.subject.avatarUrl ?? (DEMO_MODE ? demoAvatar(authStore.user?.username ?? 'toi') : resolveUserAvatarSrc(authStore.user?.id, authStore.user?.avatar)));

  async function launch() {
    if (!guildId || starting) return;
    starting = true;
    try {
      if (choice === 'member') {
        const member = await wrappedStore.loadMember(guildId);
        playing = { kind: 'member', snapshot: member.snapshot };
      }
      else if (choice === 'server') {
        serverRead = await fetchServerWrapped(guildId);
        visibility = serverRead.visibility;
        playing = { kind: 'server', snapshot: serverRead.snapshot };
      } else if (choice === 'global') playing = { kind: 'global', snapshot: (await fetchGlobalWrapped()).snapshot };
      else if (choice === 'staff') playing = { kind: 'staff', snapshot: (await fetchStaffWrapped(guildId)).snapshot };
      else if (choice === 'trailer') playing = { kind: 'trailer', snapshot: null };
    } catch (err) {
      toast.error(wrappedFailure(err) === 'locked' ? m.wr_locked_title() : m.wr_error_title());
    } finally {
      starting = false;
    }
  }

  const loadGlobal = async (): Promise<WrappedGlobalSnapshot> => (await fetchGlobalWrapped()).snapshot;
  function leave() {
    playing = null;
    if (guildId && response) wrappedStore.setShare(guildId, share ?? response.share);
  }
  const retry = () => guildId && wrappedStore.load(guildId, true);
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
        {loadGlobal}
        onexit={leave}
      />
    </div>
  {:else}
  <div class="grid min-h-[calc(100dvh-60px)] place-items-center px-4 py-8">
    <section class="grid max-w-xl justify-items-center gap-3.5 text-center" aria-live="polite">
      {#if !guildId}
        <p class="text-on-surface-variant">{m.wr_no_guild()}</p>
      {:else if avail === 'unknown' || avail === 'loading'}
        <p class="text-on-surface-variant">{m.wr_loading()}</p>
      {:else if avail === 'locked'}
        <h1 class="text-3xl font-extrabold tracking-tight">{m.wr_locked_title()}</h1>
        <p class="text-on-surface-variant">{m.wr_locked_desc_nodate()}</p>
      {:else if avail === 'unavailable'}
        <h1 class="text-3xl font-extrabold tracking-tight">{m.wr_unavailable_title()}</h1>
        <p class="text-on-surface-variant">{m.wr_unavailable_desc()}</p>
      {:else if avail === 'none'}
        <h1 class="text-3xl font-extrabold tracking-tight">{m.wr_error_title()}</h1>
        <p class="text-on-surface-variant">{m.wr_error_desc()}</p>
        <Button variant="primary" onclick={retry}>{m.wr_retry()}</Button>
      {:else}
        {#if avatar}<img src={avatar} alt="" class="h-24 w-24 rounded-[30%] object-cover shadow-xl" />{/if}
        <p class="text-sm font-semibold text-on-surface-variant">{authStore.currentGuild?.name ?? ''} · 2026</p>
        <h1 class="text-[clamp(28px,6vw,40px)] font-extrabold leading-tight tracking-tight">{m.wr_ready_title()}</h1>
        <p class="text-on-surface-variant">{m.wr_ready_desc()}</p>
        <Button variant="primary" loading={starting} onclick={launch}>{m.wr_launch()}</Button>
        <Segmented label={m.wr_pick_label()} {options} value={choice} onchange={(next) => (choice = next)} />
      {/if}
    </section>
  </div>
  {/if}
</div>
