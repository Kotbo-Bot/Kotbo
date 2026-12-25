<script lang="ts">
  import { pageTitle } from '../lib/pageFocus';
  import { m } from '../lib/i18n';
  /**
   * Mes serveurs : la liste des serveurs Discord que la personne administre,
   * qu'ils aient Kotbo ou non.
   *
   * Le selecteur de serveurs ne montre que les serveurs deja equipes - c'est ce
   * qu'il doit faire, mais on ne peut donc jamais y ajouter le bot ailleurs.
   * Cette page comble le trou : les serveurs sans Kotbo y ont un bouton
   * d'invitation qui preselectionne deja le bon serveur dans la fenetre Discord.
   */
  import { onMount, onDestroy } from 'svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import {
    fetchManageableServers,
    buildBotInviteUrl,
    buildBotInstallUrl,
    ADMIN_INVITE_PERMISSIONS,
    type ManageableServer,
  } from '../lib/api';
  import { resolveGuildIconSrc } from '../lib/discordMedia';
  import { Button, ListGroup, ListRow } from '../lib/components/ui';
  import { fly } from 'svelte/transition';
  import { prefersReducedMotion } from '../lib/stores/media.svelte';
  import { swipeDirection } from '../lib/planning/mobile';
  import SlidingTabs from '../lib/components/planning/SlidingTabs.svelte';
  import { BottomSheet } from '@kotbo/ui';
  import Papicon from '../lib/components/Papicon.svelte';
  import { brandingStore } from '../lib/stores/branding.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import KotboMark from '../lib/components/onboarding/KotboMark.svelte';
  import BotInviteModal from '../lib/components/onboarding/BotInviteModal.svelte';

  import { DEMO_MODE } from '../lib/demo/mode';
  import { errorMessage } from '@kotbo/shared';
  let servers = $state<ManageableServer[]>([]);
  let clientId = $state('');
  let oauthUnavailable = $state(false);
  let loading = $state(true);
  let query = $state('');
  let tab = $state<'with' | 'add' | null>(null);
  let searchOpen = $state(false);
  /** Le champ a le focus : la feuille passe en plein écran, comme le menu Parcourir. */
  let searching = $state(false);
  let searchInput = $state<HTMLInputElement | null>(null);

  let inviteModalOpen = $state(false);
  let selectedServerForInvite = $state<ManageableServer | null>(null);

  async function installInDemo(server: ManageableServer) {
    await fetch(`/api/demo/guilds/${server.id}/install`, { method: 'POST' });
    toast.success(m.bim_added_demo_server({ server: server.name }));
    enterServer(server.id);
  }

  /** Serveur dont l'invitation part : le bouton tourne le temps de quitter la page. */
  let leavingFor = $state<string | null>(null);

  /**
   * Un clic, l'écran d'autorisation Discord, puis retour direct sur la prise en
   * main. Les permissions au détail restent un choix à part, sous la liste.
   */
  function install(server: ManageableServer) {
    if (DEMO_MODE) {
      void installInDemo(server);
      return;
    }
    // Domaine perso : autre application Discord, sans retour automatique.
    // L'onglet courant attend donc l'arrivée du bot.
    if (brandingStore.isWhiteLabel) {
      watchForArrival(server.id);
      window.open(buildBotInviteUrl(clientId, ADMIN_INVITE_PERMISSIONS, server.id), '_blank', 'noopener,noreferrer');
      return;
    }
    leavingFor = server.id;
    window.location.href = buildBotInstallUrl(server.id);
  }

  function openInviteModal(server: ManageableServer | null) {
    selectedServerForInvite = server;
    inviteModalOpen = true;
  }

  /** Retour arrière depuis Discord : la page restaurée ne doit pas rester bloquée. */
  function resetLeaving() {
    leavingFor = null;
  }

  const RECENT_KEY = 'kotbo_servers_recent';
  let recents = $state<string[]>([]);

  function rememberServer(guildId: string) {
    recents = [guildId, ...recents.filter((id) => id !== guildId)].slice(0, 8);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recents));
    } catch {
      // Stockage indisponible : l'ordre n'est qu'un confort.
    }
  }

  /** Les serveurs ouverts récemment passent devant, le reste garde l'ordre de Discord. */
  function byRecent(list: ManageableServer[]): ManageableServer[] {
    const rank = (id: string) => {
      const at = recents.indexOf(id);
      return at === -1 ? recents.length : at;
    };
    return [...list].sort((a, b) => rank(a.id) - rank(b.id));
  }

  const equipped = $derived(byRecent(servers.filter((server) => server.botPresent)));
  const missing = $derived(servers.filter((server) => !server.botPresent));
  const isFirstTime = $derived(servers.length > 0 && equipped.length === 0);
  const activeTab = $derived(tab ?? (equipped.length > 0 ? 'with' : 'add'));
  const rows = $derived(activeTab === 'with' ? equipped : missing);
  const otherTab = $derived(activeTab === 'with' ? 'add' : 'with');
  const otherCount = $derived(activeTab === 'with' ? missing.length : equipped.length);

  const tabOptions = $derived([
    { value: 'with' as const, label: `${m.srv_tab_with()} ${equipped.length}` },
    { value: 'add' as const, label: `${m.srv_tab_add()} ${missing.length}` },
  ]);

  /** Sans saisie, les serveurs récents ; sinon les correspondances, équipés d'abord. */
  const results = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return equipped.slice(0, 4);
    const found = servers.filter((server) => server.name.toLowerCase().includes(needle));
    return [...found.filter((server) => server.botPresent), ...found.filter((server) => !server.botPresent)];
  });

  let slide = $state(1);
  function goTab(next: 'with' | 'add') {
    if (next === activeTab) return;
    slide = next === 'add' ? 1 : -1;
    tab = next;
  }

  /** Un clic qui suit un glissé n'ouvre pas un serveur par erreur. */
  let swipedAt = 0;
  let swipeFrom: { x: number; y: number } | null = null;
  function swipeDown(event: PointerEvent) {
    swipeFrom = { x: event.clientX, y: event.clientY };
  }
  function swipeMove(event: PointerEvent) {
    if (!swipeFrom) return;
    const dx = event.clientX - swipeFrom.x;
    const dy = event.clientY - swipeFrom.y;
    if (Math.abs(dx) < 22 || Math.abs(dx) < Math.abs(dy) * 1.1) return;
    swipeFrom = null;
    swipedAt = Date.now();
    const direction = swipeDirection(dx, 0);
    if (direction === 1) goTab('add');
    else if (direction === -1) goTab('with');
  }
  const swipeEnd = () => (swipeFrom = null);

  function act(server: ManageableServer) {
    if (Date.now() - swipedAt < 350) return;
    if (server.botPresent) enterServer(server.id);
    else if (canInvite && leavingFor !== server.id && pendingGuildId !== server.id) install(server);
  }

  function closeSearch() {
    searchOpen = false;
    searching = false;
    query = '';
  }

  function cancelSearch() {
    searching = false;
    query = '';
    searchInput?.blur();
  }

  /** Sans identifiant d'application, aucun lien d'invitation n'est constructible. */
  const canInvite = $derived(!!clientId);

  async function load(refresh = false) {
    loading = true;
    try {
      const result = await fetchManageableServers({ refresh });
      applyServers(result);
    } catch (err) {
      toast.error(errorMessage(err) || m.srv_list_unavailable());
      if (servers.length === 0) {
        servers = [];
      }
    } finally {
      loading = false;
    }
  }

  function applyServers(result: Awaited<ReturnType<typeof fetchManageableServers>>) {
    if (result.oauthUnavailable) {
      if (servers.length > 0) {
        toast.error(m.srv_refresh_failed());
        return;
      }
      oauthUnavailable = true;
      clientId = result.clientId;
      servers = [];
      return;
    }

    servers = result.guilds;
    clientId = result.clientId;
    oauthUnavailable = false;
  }

  /**
   * Redemander la liste sans passer par l'ecran de chargement.
   *
   * Un rafraichissement de fond ne doit jamais vider ce qui est affiche : la
   * liste a l'ecran reste valable tant que la nouvelle n'est pas arrivee, et un
   * appel rate n'est pas une raison de la faire disparaitre.
   */
  async function syncServers() {
    try {
      const result = await fetchManageableServers();
      applyServers(result);

      const awaited = pendingGuildId;
      if (awaited && result.guilds.find((guild) => guild.id === awaited)?.botPresent) {
        stopWatching();
        enterServer(awaited);
      }
    } catch {
      // Silencieux : c'est un rafraichissement d'arriere-plan.
    }
  }

  /**
   * Domaine perso seulement : l'autorisation s'ouvre dans un autre onglet et ne
   * renvoie nulle part. On attend donc ici l'arrivee du bot, annoncee par l'API
   * (`bot_guilds_changed`) ; le sondage n'est que le filet.
   */
  let pendingGuildId = $state<string | null>(null);
  let pollTimer: ReturnType<typeof setInterval> | null = null;

  const POLL_EVERY_MS = 6000;
  /** Deux minutes : au-dela, l'autorisation a ete abandonnee ou a echoue. */
  const POLL_MAX_TRIES = 20;

  function stopWatching() {
    if (pollTimer) clearInterval(pollTimer);
    pollTimer = null;
    pendingGuildId = null;
  }

  function watchForArrival(guildId: string) {
    stopWatching();
    pendingGuildId = guildId;
    let tries = 0;

    pollTimer = setInterval(() => {
      tries += 1;
      if (tries > POLL_MAX_TRIES) {
        stopWatching();
        return;
      }

      // L'onglet est en arriere-plan pendant l'autorisation : inutile de
      // sonder tant que la personne n'est pas revenue.
      if (document.hidden) return;

      void syncServers();
    }, POLL_EVERY_MS);
  }

  /**
   * L'arrivee ou le depart du bot est annonce a tous les onglets ouverts, sans
   * savoir qui administre quoi : c'est ici qu'on trie. Redemander la liste a
   * chaque serveur qui equipe le bot quelque part dans le monde ferait autant
   * d'appels inutiles.
   *
   * Un serveur en cours d'installation ne figure pas encore comme equipe, mais
   * il est bien dans la liste - elle contient aussi ceux ou le bot manque.
   */
  let unsubscribeRealtime: (() => void) | null = null;

  function concernsMe(guildId: unknown): boolean {
    if (typeof guildId !== 'string') return false;
    return pendingGuildId === guildId || servers.some((server) => server.id === guildId);
  }

  onDestroy(() => {
    stopWatching();
    unsubscribeRealtime?.();
  });

  /**
   * Ouvrir un serveur, quel que soit son etat.
   *
   * Toujours par un rechargement complet, et jamais par `router.goto` :
   * `setGuild` change bien la guilde retenue, mais `dashboardStore` continue de
   * decrire la precedente - son offre, ses modules, et donc la reponse a
   * « ce serveur a-t-il un tableau de bord ou un parcours de configuration ».
   * Depuis un serveur deja paye, la garde aurait laisse passer vers le
   * dashboard complet celui qui venait tout juste d'installer le bot ailleurs.
   *
   * `/` suffit comme destination : un serveur qui n'a rien pris y sera
   * accueilli par son parcours, un serveur equipe par son tableau de bord.
   * C'est la garde qui tranche, pas cette page.
   */
  function enterServer(guildId: string) {
    rememberServer(guildId);
    authStore.setGuild(guildId);
    window.location.href = '/';
  }

  onMount(async () => {
    try {
      const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      if (Array.isArray(saved)) recents = saved.filter((id): id is string => typeof id === 'string');
    } catch {
      // Ordre mémorisé illisible : on repart de celui de Discord.
    }
    unsubscribeRealtime = subscribeRealtime({
      types: ['bot_guilds_changed'],
      // La page parle de tous les serveurs, pas de celui qui est selectionne.
      guildScoped: false,
      onUpdate: (event) => {
        // Un rattrapage (reconnexion, retour d'onglet) n'a pas d'evenement :
        // on ne sait pas ce qui a bouge, donc on redemande.
        if (event && !concernsMe(event.guildId)) return;
        void syncServers();
      },
    });

    await load();
  });
</script>

<svelte:head><title>{pageTitle(isFirstTime ? m.srv_title_first() : m.srv_title_list(), brandingStore.brandName)}</title></svelte:head>

<!--
  Cette page se rend sans MainLayout (voir App.svelte) : elle porte donc
  elle-meme son cadre. Le lien de deconnexion est la pour la meme raison : sans
  barre laterale ni en-tete, c'est la seule sortie de la page.
-->
<svelte:window onpageshow={resetLeaving} />

{#snippet serverIcon(server: ManageableServer)}
  {@const icon = resolveGuildIconSrc(server.id, server.icon)}
  {#if icon}
    <img src={icon} alt="" referrerpolicy="no-referrer" class="w-10 h-10 rounded-full object-cover shrink-0" />
  {:else}
    <span class="icon-disc !w-10 !h-10 text-sm font-bold" aria-hidden="true">{server.name.charAt(0).toUpperCase()}</span>
  {/if}
{/snippet}

<!-- Une ligne de serveur : s'ouvre si Kotbo y est, sinon porte le bouton d'ajout. -->
{#snippet serverRow(server: ManageableServer, primary: boolean)}
  <ListRow
    label={server.name}
    description={server.owner ? m.srv_owner() : m.srv_admin()}
    onclick={server.botPresent ? () => act(server) : undefined}
  >
    {#snippet media()}{@render serverIcon(server)}{/snippet}
    {#if !server.botPresent && canInvite}
      {#if pendingGuildId === server.id}
        <span class="flex items-center gap-1.5">
          <Button variant="secondary" size="sm" loading disabled>{m.srv_waiting()}</Button>
          <Button variant="ghost" size="sm" icon="x" aria-label={m.srv_cancel_add()} onclick={stopWatching} />
        </span>
      {:else}
        <Button
          variant={primary ? 'primary' : 'secondary'}
          size="sm"
          icon="Plus"
          loading={leavingFor === server.id}
          aria-label={m.srv_add_named({ server: server.name })}
          onclick={() => act(server)}
        >
          {primary ? m.srv_add_first() : m.srv_add()}
        </Button>
      {/if}
    {/if}
  </ListRow>
{/snippet}

<main class="min-h-screen bg-background text-on-background">
  <div class="mx-auto w-full max-w-2xl px-4 sm:px-6 py-8 space-y-4">
    <!-- Cette page se rend sans barre laterale : l'en-tete porte aussi la sortie. -->
    <section class="section-card flex items-center justify-between gap-4">
      <div class="flex min-w-0 items-center gap-3.5">
        <KotboMark size={46} />
        <div class="min-w-0">
          <h1 class="text-2xl sm:text-3xl font-bold tracking-tight text-on-surface font-headline leading-tight">
            {isFirstTime ? m.srv_title_first() : m.srv_title_list()}
          </h1>
          <p class="mt-1 text-sm text-on-surface-variant" role="status">
            {#if loading && servers.length === 0}
              {m.srv_loading()}
            {:else if isFirstTime}
              {m.srv_sub_first()}
            {:else}
              {m.srv_sub_count({ withCount: equipped.length, addCount: missing.length })}
            {/if}
          </p>
        </div>
      </div>
      <Button variant="ghost" size="sm" icon="log-out" aria-label={m.cp_logout()} onclick={() => authStore.logout()}>
        <span class="hidden sm:inline">{m.cp_logout()}</span>
      </Button>
    </section>

    {#if loading && servers.length === 0}
      <!-- La liste vient de Discord : un squelette, pour ne pas faire croire qu'on n'administre rien. -->
      <section class="section-card-flush" role="status" aria-label={m.srv_loading()}>
        {#each [45, 35, 50] as width}
          <div class="flex items-center gap-3 px-4 py-3.5">
            <span class="h-10 w-10 shrink-0 animate-pulse rounded-full bg-surface-container-highest"></span>
            <span class="flex-1 space-y-2">
              <span class="block h-3.5 animate-pulse rounded-full bg-surface-container-highest" style="width: {width}%"></span>
              <span class="block h-2.5 w-1/4 animate-pulse rounded-full bg-surface-container-highest"></span>
            </span>
          </div>
        {/each}
      </section>
    {:else if oauthUnavailable}
      <EmptyState
        icon="alert-triangle"
        title={m.srv_oauth_title()}
        description={m.srv_oauth_desc()}
        actionLabel={m.common_retry()}
        onAction={() => void load(true)}
      />
    {:else}
      <!-- Le glissé n'est qu'un raccourci tactile : les onglets restent la commande accessible. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <section class="section-card-flush touch-pan-y" onpointerdown={swipeDown} onpointermove={swipeMove} onpointerup={swipeEnd} onpointercancel={swipeEnd}>
        <div class="flex items-center gap-2.5 p-3">
          <div class="min-w-0 flex-1">
            <SlidingTabs options={tabOptions} value={activeTab} onchange={goTab} label={m.srv_tabs_label()} stretch />
          </div>
          <Button variant="secondary" icon="search" aria-label={m.srv_search_title()} onclick={() => (searchOpen = true)}>
            <span class="hidden sm:inline">{m.srv_search()}</span>
          </Button>
        </div>

        {#key activeTab}
          <div class="list-rows border-t border-outline-variant" in:fly={{ x: $prefersReducedMotion ? 0 : slide * 28, duration: $prefersReducedMotion ? 0 : 300 }}>
            {#each rows as server, index (server.id)}
              {@render serverRow(server, isFirstTime && index === 0)}
            {:else}
              <div class="flex flex-col items-start gap-3 p-4">
                <p class="text-sm text-on-surface">
                  {servers.length === 0 ? m.srv_ready_none() : activeTab === 'with' ? m.srv_empty_with() : m.srv_ready_all()}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  onclick={() => (otherCount > 0 ? goTab(otherTab) : void load(true))}
                >
                  {otherCount > 0
                    ? m.srv_see_tab({ tab: otherTab === 'with' ? m.srv_tab_with() : m.srv_tab_add(), count: otherCount })
                    : m.srv_refresh()}
                </Button>
              </div>
            {/each}
          </div>
        {/key}
      </section>

      <section class="section-card flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="min-w-0">
          <p class="text-sm font-medium text-on-surface">{m.srv_miss_title()}</p>
          <p class="mt-0.5 text-sm text-on-surface-variant">{isFirstTime ? m.srv_miss_desc_first() : m.srv_miss_desc()}</p>
        </div>
        <div class="flex shrink-0 gap-2 [&>*]:flex-1 sm:[&>*]:flex-none">
          <Button variant="secondary" size="sm" icon="refresh-cw" onclick={() => void load(true)}>{m.srv_refresh()}</Button>
          {#if canInvite}
            <Button variant="secondary" size="sm" icon="shield" onclick={() => openInviteModal(null)}>{m.srv_permissions()}</Button>
          {/if}
        </div>
      </section>
    {/if}
  </div>

  <!-- La recherche : une feuille qui monte du bas, plein écran dès que le champ a le focus. -->
  <BottomSheet open={searchOpen} immersive={searching} start="half" title={m.srv_search_title()} onclose={closeSearch}>
    <div class="srvsearch">
      <div class="srvsearch__bar">
        <div class="srvsearch__field">
          <Papicon icon="search" size={16} class="srvsearch__icon" />
          <input
            bind:this={searchInput}
            bind:value={query}
            type="search"
            inputmode="search"
            enterkeyhint="go"
            autocomplete="off"
            autocorrect="off"
            spellcheck={false}
            placeholder={m.srv_search_title()}
            aria-label={m.srv_search_title()}
            onfocus={() => (searching = true)}
            onkeydown={(event) => {
              if (event.key === 'Enter' && results[0]) act(results[0]);
            }}
          />
          {#if query}
            <button type="button" class="srvsearch__clear" aria-label={m.common_clear()} onclick={() => { query = ''; searchInput?.focus(); }}>
              <Papicon icon="x" size={16} />
            </button>
          {/if}
        </div>
        {#if searching}
          <button type="button" class="srvsearch__cancel" onclick={cancelSearch}>{m.common_cancel()}</button>
        {/if}
      </div>

      {#if results.length === 0}
        <p class="px-3 pt-2 text-sm text-on-surface-variant" role="status">{m.d7_no_server_found()}</p>
      {:else}
        {@const groups = query.trim()
          ? [
              { title: m.srv_tab_with(), list: results.filter((server) => server.botPresent) },
              { title: m.srv_tab_add(), list: results.filter((server) => !server.botPresent) },
            ]
          : [{ title: m.srv_recent(), list: results }]}
        {#each groups.filter((group) => group.list.length > 0) as group (group.title)}
          <ListGroup title={group.title}>
            {#each group.list as server (server.id)}
              {@render serverRow(server, false)}
            {/each}
          </ListGroup>
        {/each}
      {/if}
    </div>
  </BottomSheet>

  <BotInviteModal
    bind:open={inviteModalOpen}
    guild={selectedServerForInvite}
    {clientId}
    onInviteStarted={(guildId) => {
      if (guildId && brandingStore.isWhiteLabel) watchForArrival(guildId);
    }}
  />
</main>

<style>
  .srvsearch__bar {
    position: sticky;
    z-index: 2;
    top: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding-bottom: 0.75rem;
    background: var(--surface-container-lowest);
  }
  .srvsearch__field {
    position: relative;
    display: flex;
    min-width: 0;
    flex: 1 1 auto;
    align-items: center;
  }
  .srvsearch__field :global(.srvsearch__icon) {
    position: absolute;
    left: 0.75rem;
    color: var(--on-surface-variant);
    pointer-events: none;
  }
  .srvsearch__field input {
    width: 100%;
    height: 2.75rem;
    padding: 0 2.75rem 0 2.5rem;
    border: 1px solid var(--field-border-color);
    border-radius: 0.75rem;
    background: var(--surface-container);
    color: var(--on-surface);
    /* 16 px : en dessous, Safari iOS zoome la page au focus. */
    font-size: 1rem;
  }
  .srvsearch__field input::placeholder {
    color: var(--on-surface-variant);
  }
  .srvsearch__field input:focus {
    border-color: var(--primary-color);
    box-shadow: 0 0 0 1px var(--primary-color);
    outline: none;
  }
  .srvsearch__field input::-webkit-search-cancel-button {
    display: none;
  }
  .srvsearch__clear {
    position: absolute;
    right: 0;
    display: grid;
    width: 2.75rem;
    height: 2.75rem;
    place-items: center;
    border-radius: 999px;
    color: var(--on-surface-variant);
  }
  .srvsearch__cancel {
    min-height: 2.75rem;
    flex: none;
    padding: 0 0.25rem;
    color: var(--primary-color);
    font-size: 1rem;
    font-weight: 500;
  }
</style>
