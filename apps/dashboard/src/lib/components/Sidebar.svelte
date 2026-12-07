<script lang="ts">
  import { modKey } from '../platform';
  import { fade } from 'svelte/transition';
  import { router } from 'tinro';
  import Papicon from './Papicon.svelte';
  import { authStore } from '../stores/auth.svelte';
  import { notificationsStore } from '../stores/notifications.svelte';
  import { sidebarStore } from '../stores/sidebar.svelte';
  import { searchStore } from '../stores/search.svelte';
  import { navigationStore, isActiveNavItem as matchNavItem } from '../stores/navigation.svelte';
  import { prefetchRoute } from '../lazyRoutes';
  import { portal } from '../actions/portal';
  import { lockBodyScroll, unlockBodyScroll } from '../scrollLock';
  import { pagePlan, type PageConfig } from '../config/pages';
  import { resolveGuildIconSrc } from '../discordMedia';
  import { m } from '../i18n';
  import { wrappedStore } from '../stores/wrapped.svelte';
  import WrappedLogo from './wrapped/WrappedLogo.svelte';
  import { serverSwitcherStore } from '../stores/serverSwitcher.svelte';
  import { brandingStore } from '../stores/branding.svelte';
  import { dashboardStore } from '../stores/dashboard.svelte';
  import { guardedLinkClick } from '../navigationGuard';
  import { userPrefs } from '../stores/userPreferences.svelte';

  let isDesktop = $state(
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true,
  );

  $effect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const handler = (e: MediaQueryListEvent) => { isDesktop = e.matches; };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  });

  const collapsed  = $derived(sidebarStore.collapsed);
  const mobileOpen = $derived(sidebarStore.mobileOpen ?? false);
  const isCollapsed = $derived(collapsed && isDesktop);

  // Shared counter rather than a bare class toggle: a modal opened from the
  // drawer must not release the page when only one of the two closes.
  $effect(() => {
    if (isDesktop || !mobileOpen) return;
    lockBodyScroll();
    return unlockBodyScroll;
  });

  $effect(() => {
    $router.path;
    if (!isDesktop) sidebarStore.closeMobile?.();
  });

  let activeTooltip = $state<{ text: string; top: number } | null>(null);

  function showTooltip(e: MouseEvent, text: string): void {
    if (!isCollapsed) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    activeTooltip = { text, top: rect.top + rect.height / 2 };
  }

  const hideTooltip = (): void => { activeTooltip = null; };

  $effect(() => { if (!isCollapsed) activeTooltip = null; });

  const currentGuild = $derived(
    authStore.guilds.find((g) => g.id === authStore.selectedGuildId),
  );
  const currentGuildIcon = $derived(
    currentGuild ? resolveGuildIconSrc(currentGuild.id, currentGuild.icon) : null,
  );

  const isStaffServerGuild = $derived(navigationStore.isStaffServer);
  const navGroups = $derived(navigationStore.menuGroups);
  const favorites = $derived(navigationStore.favorites);

  /**
   * Le groupe « general » n'a pas d'en-tete : ses quelques pages (accueil,
   * notifications, statistiques) sont celles qu'on ouvre chaque jour, et les
   * ranger derriere un titre n'apprenait rien.
   */
  const primaryGroup = $derived(navGroups.find((g) => g.key === 'general') ?? null);
  const spaces = $derived(navGroups.filter((g) => g.key !== 'general'));

  const pinnedItems = $derived(
    favorites
      .map((href) => navGroups.flatMap((g) => g.items).find((item) => item.href === href))
      .filter((item): item is PageConfig => !!item),
  );

  function isActiveNavItem(href: string): boolean {
    return matchNavItem(href, $router.path, $router.url);
  }

  const activeSpaceKey = $derived(
    spaces.find((g) => g.items.some((i) => isActiveNavItem(i.href)))?.key ?? null,
  );

  /** Page courante d'un espace : la plus precise si deux adresses s'emboitent. */
  const activeSpaceItem = $derived(
    spaces
      .flatMap((g) => g.items)
      .filter((i) => isActiveNavItem(i.href))
      .sort((a, b) => b.href.length - a.href.length)[0] ?? null,
  );

  /**
   * Rangee sous la pastille. Pendant la glissade, la pastille montre l'icone
   * de chaque ligne qu'elle traverse, puis celle de la page d'arrivee.
   */
  let sliderHref = $state<string | null>(null);
  const sliderIcon = $derived(
    spaces.flatMap((g) => g.items).find((i) => i.href === (sliderHref ?? activeSpaceItem?.href))?.icon ?? 'circle',
  );

  /** Duree de `.nav-slider` (280 ms) et de son rebond, avec un peu de marge. */
  const SLIDE_TRACK_MS = 360;

  /**
   * Fait glisser la pastille du fil jusqu'a la rangee de la page courante.
   * Mesure au cadre suivant, une fois la classe active posee. Une pastille
   * qui vient d'apparaitre (espace ouvert, premiere page de l'espace) se pose
   * sans glisser : elle n'a pas de position de depart.
   */
  function slideToActive(thread: HTMLElement, href: string | null) {
    let knob: HTMLElement | null = null;
    let frame = 0;
    let trackFrame = 0;

    // Suit la pastille image par image et retient la rangee qu'elle couvre.
    const track = (target: string, until: number) => {
      if (!knob) return;
      const box = knob.getBoundingClientRect();
      const y = box.top + box.height / 2;
      for (const row of thread.querySelectorAll<HTMLElement>('.nav-row[data-href]')) {
        const rect = row.getBoundingClientRect();
        if (y >= rect.top && y < rect.bottom) {
          sliderHref = row.dataset.href ?? target;
          break;
        }
      }
      if (performance.now() < until) {
        trackFrame = requestAnimationFrame(() => track(target, until));
      } else {
        sliderHref = target;
      }
    };

    const place = (target: string | null) => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(trackFrame);
      frame = requestAnimationFrame(() => {
        const next = thread.querySelector<HTMLElement>('.nav-slider');
        const row = target ? thread.querySelector<HTMLElement>(`.nav-row[data-href="${CSS.escape(target)}"]`) : null;
        if (!next || !row || !target) return;
        const fresh = next !== knob;
        knob = next;
        if (fresh) next.style.transition = 'none';
        next.style.setProperty('--slider-y', `${row.offsetTop + row.offsetHeight / 2}px`);
        if (fresh) {
          next.getBoundingClientRect();
          next.style.transition = '';
          next.classList.add('is-placed');
          sliderHref = target;
          return;
        }
        track(target, performance.now() + SLIDE_TRACK_MS);
      });
    };

    place(href);
    return {
      update: place,
      destroy: () => {
        cancelAnimationFrame(frame);
        cancelAnimationFrame(trackFrame);
      },
    };
  }

  /**
   * Un seul espace ouvert a la fois. La barre listait jusqu'a soixante-dix
   * pages d'un bloc ; elle n'en montre plus que les titres des espaces, et le
   * contenu de celui ou l'on se trouve. Ouvrir un autre espace pour y jeter un
   * oeil referme le precedent, et changer de page ramene l'espace courant.
   */
  let openSpace = $state<string | null>(null);

  $effect(() => {
    openSpace = activeSpaceKey;
  });

  function toggleSpace(key: string): void {
    openSpace = openSpace === key ? null : key;
  }

  function toggleFavorite(href: string, e: Event): void {
    e.preventDefault();
    e.stopPropagation();
    navigationStore.toggleFavorite(href);
  }

  function openSearch(): void {
    sidebarStore.closeMobile?.();
    searchStore.show();
  }

  let swipeStartX = 0;
  let swipeStartY = 0;

  function onTouchStart(e: TouchEvent): void {
    swipeStartX = e.touches[0].clientX;
    swipeStartY = e.touches[0].clientY;
  }

  function onTouchEnd(e: TouchEvent): void {
    const dx = swipeStartX - e.changedTouches[0].clientX;
    const dy = Math.abs(swipeStartY - e.changedTouches[0].clientY);

    if (dx > 60 && dy < 80) sidebarStore.closeMobile?.();
  }

  const LOGO_URL = $derived(brandingStore.logoUrl || '/favicon.svg');

  /** Jours d'essai restants, arrondis au-dessus ; null hors essai ou essai passe. */
  const trialDaysLeft = $derived.by(() => {
    const end = dashboardStore.state.trialEndsAt;
    if (!end) return null;
    const left = Math.ceil((new Date(end).getTime() - Date.now()) / 86_400_000);
    return left >= 0 ? left : null;
  });
  const unread = $derived(notificationsStore.unreadCount);

  function onEdgeMouseDown(e: MouseEvent): void {
    if (!isDesktop || e.button !== 0) return;
    e.preventDefault();
    sidebarStore.setResizing(true);
    if (typeof document !== 'undefined') {
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }

    const onMouseMove = (ev: MouseEvent) => {
      if (collapsed && ev.clientX > 120) {
        sidebarStore.set(false);
      }
      sidebarStore.setWidth(ev.clientX);
    };

    const onMouseUp = () => {
      sidebarStore.setResizing(false);
      if (typeof document !== 'undefined') {
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }

  function onEdgeDblClick(e: MouseEvent): void {
    if (!isDesktop) return;
    e.preventDefault();
    if (collapsed) {
      sidebarStore.set(false);
    }
    sidebarStore.resetWidth();
  }
</script>

{#snippet unreadBadge(href: string)}
  {#if href === '/notifications' && unread > 0}
    <span
      class="min-w-4 h-4 px-1 rounded-full bg-primary text-on-primary text-2xs font-semibold leading-none flex items-center justify-center"
    >
      <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>
      <span class="sr-only">{unread === 1 ? m.home_notifications_one() : m.home_notifications_count({ n: unread })}</span>
    </span>
  {/if}
{/snippet}

{#snippet pageLink(item: PageConfig, withIcon: boolean)}
  {@const active = isActiveNavItem(item.href)}
  {@const off = navigationStore.isModuleDisabled(item.featureKey, item.href)}
  {@const plan = !userPrefs.prefs.showPlanCrowns && dashboardStore.state.plan !== 'FREE' ? null : pagePlan(item)}
  <div data-href={item.href} class="nav-row group relative flex items-center rounded-xl transition-colors duration-150 {active ? 'is-active' : ''}">
    {#if !withIcon}
      <span class="nav-row__node" aria-hidden="true">
        <Papicon icon={item.icon ?? 'circle'} size={12} />
      </span>
    {/if}
    <a
      href={item.href}
      onclick={(e) => guardedLinkClick(e, item.href)}
      onmouseenter={() => prefetchRoute(item.href)}
      onfocus={() => prefetchRoute(item.href)}
      aria-current={active ? 'page' : undefined}
      title={off ? m.mp_module_off_title() : undefined}
      class="flex-1 flex items-center gap-2.5 min-w-0 py-1.5 {withIcon ? 'pl-2.5' : 'pl-3'} pr-1.5 {off ? 'opacity-50' : ''}"
    >
      {#if item.href === '/wrapped'}
        <span class="flex w-4 shrink-0 justify-center"><WrappedLogo size={20} /></span>
      {:else if withIcon}
        <Papicon icon={item.icon} size={16} class="shrink-0 nav-row__icon" />
      {/if}
      <span class="flex-1 min-w-0 truncate text-body-sm">{item.name}</span>
      {#if off}<span class="sr-only">{m.mp_module_off_title()}</span>{/if}
      {#if plan}
        {@const planLabel = plan === 'plus' ? m.nav_plan_plus() : m.nav_plan_freemium()}
        <span title={planLabel} class="shrink-0 flex {plan === 'plus' ? 'text-warning' : 'text-on-surface-variant'}">
          <Papicon icon="crown" size={12} class={plan === 'plus' ? 'fill-current' : ''} />
          <span class="sr-only">{planLabel}</span>
        </span>
      {/if}
      {@render unreadBadge(item.href)}
    </a>
    <button
      type="button"
      onclick={(e) => toggleFavorite(item.href, e)}
      aria-label={m.nav_favorite({ name: item.name })}
      aria-pressed={favorites.includes(item.href)}
      class="nav-row__pin mr-1 flex items-center justify-center w-6 h-6 rounded-md shrink-0 transition-opacity duration-150
        {favorites.includes(item.href) ? 'opacity-100 text-warning' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-on-surface-variant hover:text-warning'}"
    >
      <Papicon icon="star" size={12} class={favorites.includes(item.href) ? 'fill-current' : ''} />
    </button>
  </div>
{/snippet}

{#snippet railLink(href: string, icon: string, label: string, active: boolean)}
  <a
    {href}
    onclick={(e) => guardedLinkClick(e, href)}
    onmouseenter={(e) => { showTooltip(e, label); prefetchRoute(href); }}
    onfocus={() => prefetchRoute(href)}
    onmouseleave={hideTooltip}
    aria-label={label}
    aria-current={active ? 'page' : undefined}
    class="relative flex items-center justify-center w-full h-10 rounded-xl transition-colors duration-150
      {active ? 'text-primary bg-primary/12' : 'text-on-surface-variant hover:text-on-surface hover:bg-surface-container'}"
  >
    {#if href === '/wrapped'}<WrappedLogo size={26} />{:else}<Papicon {icon} size={18} />{/if}
    {#if href === '/notifications' && unread > 0}
      <span class="absolute top-1.5 right-2.5 w-2 h-2 rounded-full bg-primary" aria-hidden="true"></span>
    {/if}
  </a>
{/snippet}

{#if !isDesktop && mobileOpen}
  <div
    role="presentation"
    class="mobile-sidebar-backdrop fixed inset-0 bg-black/30 z-40"
    transition:fade={{ duration: 150 }}
    onclick={() => sidebarStore.closeMobile?.()}
  ></div>
{/if}

<aside
  id="dashboard-sidebar"
  data-telemetry-nav="sidebar"
  inert={!isDesktop && !mobileOpen}
  aria-hidden={!isDesktop && !mobileOpen}
  ontouchstart={onTouchStart}
  ontouchend={onTouchEnd}
  style={isDesktop ? `width: ${isCollapsed ? '4.5rem' : `${sidebarStore.width}px`};` : ''}
  class="
    fixed left-0 top-0 h-dvh flex flex-col z-50
    bg-surface-container-lowest
    border-r border-outline-variant
    will-change-transform {sidebarStore.isResizing ? 'transition-none' : 'transition-[transform,width] duration-200 ease-in-out'}
    app-sidebar w-72
    {!isDesktop && mobileOpen ? 'translate-x-0 shadow-lg' : ''}
    {!isDesktop && !mobileOpen ? '-translate-x-full' : ''}
    lg:translate-x-0 lg:shadow-none
  "
>

  {#if isDesktop}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={isCollapsed ? m.sbx_expand() : m.sbx_collapse()}
      tabindex="-1"
      class="sidebar-edge-handle"
      class:is-resizing={sidebarStore.isResizing}
      onmousedown={onEdgeMouseDown}
      ondblclick={onEdgeDblClick}
    >
      <div class="edge-bar" aria-hidden="true"></div>

      <button
        type="button"
        class="edge-collapse-btn"
        onmousedown={(e) => e.stopPropagation()}
        onclick={(e) => {
          e.stopPropagation();
          sidebarStore.toggle();
        }}
        aria-label={isCollapsed ? m.sbx_expand() : m.sbx_collapse()}
      >
        <Papicon
          icon={isCollapsed ? 'chevron-right' : 'chevron-left'}
          size={12}
        />
      </button>
    </div>
  {/if}

  <div class="flex items-center gap-2.5 px-4 h-14 shrink-0 {isCollapsed ? 'lg:justify-center lg:px-0' : ''}">
    <!-- Le logo ramene a l'accueil du dashboard : c'est la convention que
         chacun attend (loi de Jakob), et jamais vers le site vitrine. -->
    <a href="/" onclick={(e) => guardedLinkClick(e, '/')} class="shrink-0 rounded-lg" aria-label={`${brandingStore.brandName} · ${m.nav_home()}`}>
      <img alt="" src={LOGO_URL} class="w-7 h-7 shrink-0 object-cover rounded-lg" />
    </a>

    {#if !isCollapsed}
      <a href="/" onclick={(e) => guardedLinkClick(e, '/')} class="flex-1 min-w-0 text-sm font-semibold text-on-surface truncate font-headline hover:text-primary transition-colors">{brandingStore.brandName}</a>
      {#if isStaffServerGuild}
        <span class="shrink-0 px-2 py-0.5 rounded-full text-2xs font-semibold bg-primary/12 text-primary">Staff</span>
      {/if}

      <button
        type="button"
        onclick={() => sidebarStore.closeMobile?.()}
        class="flex items-center justify-center w-8 h-8 rounded-md text-on-surface-variant hover:text-on-surface hover:bg-surface-container transition-colors lg:hidden"
        aria-label={m.sbx_close()}
      >
        <Papicon icon="x" size={16} />
      </button>
    {/if}
  </div>

  {#if !isDesktop && !isCollapsed}
    <button
      type="button"
      onclick={() => {
        sidebarStore.closeMobile();
        serverSwitcherStore.show();
      }}
      disabled={authStore.guilds.length <= 1}
      class="mx-3 mb-3 flex min-h-12 items-center gap-3 rounded-xl border border-outline-variant bg-surface-container px-3 text-left transition-colors hover:bg-surface-container-high disabled:cursor-default"
      aria-label={authStore.guilds.length > 1 ? m.sbx_switch_server() : m.sbx_current_server()}
    >
      {#if currentGuildIcon}
        <img src={currentGuildIcon} alt="" width="32" height="32" class="h-8 w-8 shrink-0 rounded-lg object-cover" />
      {:else}
        <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-sm font-semibold text-primary">
          {currentGuild?.name?.charAt(0) ?? '?'}
        </span>
      {/if}
      <span class="min-w-0 flex-1 block truncate text-sm font-semibold text-on-surface">{currentGuild?.name ?? m.sbx_server()}</span>
      {#if authStore.guilds.length > 1}
        <Papicon icon="chevron-right" size={16} class="shrink-0 text-on-surface-variant" />
      {/if}
    </button>
  {/if}

  <!-- Une seule recherche dans tout le dashboard : la barre filtrait le menu
       pendant que la palette cherchait les memes pages, avec deux raccourcis
       differents. Ce bouton ouvre la palette, qui sait aussi lancer des actions. -->
  <div class="px-3 pb-3 {isCollapsed ? 'lg:px-2' : ''}">
    <button
      type="button"
      onclick={openSearch}
      onmouseenter={(e) => showTooltip(e, m.nav_search_pages())}
      onmouseleave={hideTooltip}
      aria-label={isCollapsed ? m.nav_search_pages() : undefined}
      aria-keyshortcuts="Control+K"
      class="nav-search flex items-center gap-2 rounded-full border border-outline-variant bg-surface-container-low text-on-surface-variant hover:text-on-surface hover:border-outline hover:bg-surface-container transition-colors cursor-pointer
        {isCollapsed ? 'lg:w-10 lg:h-10 lg:mx-auto lg:justify-center lg:px-0 w-full h-9 px-3.5' : 'w-full h-9 px-3.5'}"
    >
      <Papicon icon="search" size={14} class="shrink-0" />
      {#if !isCollapsed}
        <span class="flex-1 text-left text-body-sm">{m.sbx_search()}</span>
        <kbd class="kbd-key hidden lg:inline-flex">{modKey} K</kbd>
      {/if}
    </button>
  </div>

  <nav
    class="flex-1 overflow-y-auto overscroll-contain scrollbar-hide pb-3 {isCollapsed ? 'lg:px-2' : 'px-3'}"
    aria-label={m.a11y_main_nav()}
  >
    {#if isCollapsed}
      <div class="flex flex-col gap-1">
        {#each primaryGroup?.items ?? [] as item (item.href)}
          {@render railLink(item.href, item.icon ?? 'circle', item.name, isActiveNavItem(item.href))}
        {/each}
        <div class="h-px bg-outline-variant my-2" aria-hidden="true"></div>
        {#each spaces as space (space.key)}
          {@render railLink(space.items[0].href, space.icon, space.label, activeSpaceKey === space.key)}
          <!-- Sans cela, seule la première page de chaque espace serait atteignable replié. -->
          {#if activeSpaceKey === space.key && space.items.length > 1}
            <div class="flex flex-col gap-1 border-l border-outline-variant ml-2 pl-1">
              {#each space.items as item (item.href)}
                {@render railLink(item.href, item.icon ?? 'circle', item.name, isActiveNavItem(item.href))}
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {:else}
      {#if pinnedItems.length > 0}
        <p class="px-3 pb-1 text-2xs font-medium text-on-surface-variant">{m.nav_pinned()}</p>
        <div class="space-y-px mb-3">
          {#each pinnedItems as item (item.href)}
            {@render pageLink(item, true)}
          {/each}
        </div>
      {/if}

      {#if primaryGroup}
        <div class="space-y-px">
          {#each primaryGroup.items as item (item.href)}
            {@render pageLink(item, true)}
          {/each}
        </div>
      {/if}

      {#if spaces.length > 0}
        <div class="mt-4 space-y-px">
          {#each spaces as space (space.key)}
            {@const open = openSpace === space.key}
            {@const current = activeSpaceKey === space.key}
            <button
              type="button"
              onclick={() => toggleSpace(space.key)}
              aria-expanded={open}
              aria-controls="nav-space-{space.key}"
              class="nav-space w-full flex items-center gap-2.5 pl-2.5 pr-2 py-1.5 rounded-xl text-left transition-colors hover:bg-surface-container cursor-pointer
                {current ? 'text-on-surface' : 'text-on-surface-variant hover:text-on-surface'}"
            >
              <Papicon icon={space.icon} size={16} class="shrink-0 {current ? 'text-primary' : 'text-on-surface-variant'}" />
              <span class="flex-1 min-w-0 truncate text-body-sm {current ? 'font-medium' : ''}">{space.label}</span>
              <span
                aria-hidden="true"
                class="text-on-surface-variant transition-transform duration-150 {open ? '' : '-rotate-90'}"
              >
                <Papicon icon="chevron-down" size={12} />
              </span>
            </button>

            {#if open}
              <div
                id="nav-space-{space.key}"
                class="nav-thread relative ml-[1.1rem] pl-2 mt-px mb-2 space-y-px"
                use:slideToActive={current ? activeSpaceItem?.href ?? null : null}
              >
                {#if current && activeSpaceItem}
                  <span class="nav-slider" aria-hidden="true">
                    {#key sliderIcon}
                      <span class="nav-slider__icon" in:fade={{ duration: 120 }}>
                        <Papicon icon={sliderIcon} size={12} />
                      </span>
                    {/key}
                  </span>
                {/if}
                {#each space.items as item (item.href)}
                  {@render pageLink(item, false)}
                {/each}
              </div>
            {/if}
          {/each}
        </div>
      {/if}
    {/if}
  </nav>

  {#if authStore.isBotAdmin || navigationStore.canViewBilling || wrappedStore.isOpen(authStore.selectedGuildId)}
    <div class="border-t border-outline-variant {isCollapsed ? 'lg:px-2 py-2' : 'px-3 py-2'} space-y-px">
      {#if navigationStore.canViewBilling && trialDaysLeft !== null && !isCollapsed}
        <!-- Le temps d'essai se voit des le premier jour : un essai dont on ne
             voit pas la fin se repousse au dernier jour (loi de Parkinson). -->
        <a href="/billing" onclick={(e) => guardedLinkClick(e, '/billing')} class="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-body-sm text-primary hover:bg-primary/10 transition-colors">
          <Papicon icon="clock" size={14} class="shrink-0" />
          <span class="truncate">
            {trialDaysLeft <= 1 ? m.nav_trial_last_day() : m.nav_trial_days_left({ n: trialDaysLeft })}
          </span>
        </a>
      {/if}
      {#if navigationStore.canViewBilling}
        {#if isCollapsed}
          {@render railLink('/billing', 'credit-card', m.nav_billing(), isActiveNavItem('/billing'))}
        {:else}
          {@render pageLink({ name: m.nav_billing(), icon: 'credit-card', href: '/billing' }, true)}
        {/if}
      {/if}

      <!-- Visible seulement quand le verrou de publication est ouvert pour ce serveur (ou pour un admin du bot). -->
      {#if wrappedStore.isOpen(authStore.selectedGuildId)}
        <div class="holo-sticker rounded-xl">
          {#if isCollapsed}
            {@render railLink('/wrapped', 'trophy', m.wr_nav(), false)}
          {:else}
            {@render pageLink({ name: m.wr_nav(), icon: 'trophy', href: '/wrapped' }, true)}
          {/if}
        </div>
      {/if}

      {#if authStore.isBotAdmin}
        {#if isCollapsed}
          {@render railLink('/admin', 'lock', m.nav_administration(), isActiveNavItem('/admin'))}
        {:else}
          {@render pageLink({ name: m.nav_administration(), icon: 'lock', href: '/admin' }, true)}
        {/if}
      {/if}
    </div>
  {/if}
</aside>

{#if activeTooltip && isCollapsed}
  <div
    use:portal
    role="tooltip"
    class="fixed z-100 -translate-y-1/2 pointer-events-none bg-surface-container-lowest text-on-surface border border-outline-variant rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap animate-in fade-in"
    style="left: calc(4.5rem + 8px); top: {activeTooltip.top}px; box-shadow: var(--glass-quiet-shadow);"
  >
    {activeTooltip.text}
  </div>
{/if}

<style>
  .scrollbar-hide::-webkit-scrollbar { display: none; }
  .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }

  .nav-row {
    color: var(--on-surface-variant);
  }

  .nav-row:hover {
    color: var(--on-surface);
    background: var(--surface-container);
  }

  .nav-row :global(.nav-row__icon) {
    color: color-mix(in srgb, var(--on-surface-variant) 75%, transparent);
  }

  .nav-row.is-active {
    color: var(--on-surface);
    background: color-mix(in srgb, var(--primary-color) 10%, transparent);
    font-weight: 500;
  }

  .nav-row.is-active :global(.nav-row__icon) {
    color: var(--primary-color);
  }

  /* Le fil de l'espace ouvert : une ligne fine relie ses pages a son titre.
     La page courante y porte une pastille ronde de la couleur principale avec
     son icone ; survoler une autre page fait paraitre la sienne, en teinte.
     Les pages d'un espace restent sans icone au repos : la liste se lit d'un
     coup d'oeil, et l'icone n'apparait que la ou se pose l'attention. */
  .nav-thread::before {
    content: "";
    position: absolute;
    left: 0;
    top: 0.25rem;
    bottom: 0.25rem;
    width: 1px;
    background: var(--outline-variant);
  }

  /* Centree sur le fil : la ligne est a 0.5rem a gauche de la rangee. */
  .nav-row__node {
    position: absolute;
    left: calc(-0.5rem - 10px);
    top: 50%;
    width: 20px;
    height: 20px;
    margin-top: -10px;
    display: grid;
    place-items: center;
    border-radius: 9999px;
    background: color-mix(in srgb, var(--primary-color) 18%, var(--surface-container-lowest));
    color: var(--primary-color);
    box-shadow: 0 0 0 2px var(--surface-container-lowest);
    opacity: 0;
    transform: scale(0.6);
    transition: opacity 150ms ease, transform 150ms ease, background-color 150ms ease;
    pointer-events: none;
  }

  .nav-row:hover .nav-row__node,
  .nav-row:focus-within .nav-row__node {
    opacity: 1;
    transform: scale(1);
  }

  /* La pastille de la page courante passe par-dessus : celle de la rangee
     ne doit pas se montrer dessous pendant la glissade. */
  .nav-row.is-active .nav-row__node {
    opacity: 0;
  }

  /* Une seule pastille par espace, qui glisse le long du fil d'une page a
     l'autre. `--slider-y` est le milieu de la rangee active (slideToActive). */
  .nav-slider {
    position: absolute;
    z-index: 1;
    left: -10px;
    top: 0;
    width: 20px;
    height: 20px;
    display: grid;
    place-items: center;
    border-radius: 9999px;
    background: var(--primary-color);
    color: var(--on-primary-color);
    box-shadow: 0 0 0 2px var(--surface-container-lowest);
    transform: translateY(calc(var(--slider-y, 0px) - 10px));
    transition: transform 280ms cubic-bezier(0.34, 1.3, 0.64, 1);
    opacity: 0;
    pointer-events: none;
  }

  .nav-slider:global(.is-placed) {
    opacity: 1;
  }

  .nav-slider__icon {
    display: grid;
    place-items: center;
  }

  @media (prefers-reduced-motion: reduce) {
    .nav-row__node,
    .nav-slider {
      transition: none;
    }
    .nav-row__node {
      transform: none;
    }
  }

  .nav-thread .nav-row.is-active {
    background: transparent;
    color: var(--primary-color);
  }

  .nav-thread .nav-row.is-active:hover {
    background: var(--surface-container);
  }

  .sidebar-edge-handle {
    position: absolute;
    top: 0;
    right: -6px;
    bottom: 0;
    width: 12px;
    z-index: 50;
    cursor: col-resize;
    user-select: none;
  }

  .edge-bar {
    position: absolute;
    left: 5px;
    top: 0;
    bottom: 0;
    width: 1px;
    background: var(--outline);
    opacity: 0;
    transition: opacity 150ms ease, background-color 150ms ease;
    pointer-events: none;
  }

  .sidebar-edge-handle:hover .edge-bar {
    opacity: 1;
  }

  .sidebar-edge-handle.is-resizing .edge-bar {
    opacity: 1;
    width: 2px;
    background: var(--primary-color);
  }

  .edge-collapse-btn {
    position: absolute;
    left: 6px;
    top: 3.5rem;
    transform: translate(-50%, 0);
    width: 24px;
    height: 24px;
    border-radius: 9999px;
    border: 1px solid var(--glass-quiet-outer);
    background: var(--surface-container-lowest);
    color: var(--on-surface-variant);
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    pointer-events: none;
    box-shadow: var(--glass-quiet-shadow);
    cursor: pointer;
    transition: opacity 150ms ease,
                background-color 150ms ease,
                color 150ms ease,
                border-color 150ms ease;
  }

  .sidebar-edge-handle:hover .edge-collapse-btn,
  .sidebar-edge-handle:focus-within .edge-collapse-btn,
  .sidebar-edge-handle.is-resizing .edge-collapse-btn {
    opacity: 1;
    pointer-events: auto;
  }

  .edge-collapse-btn:hover {
    background: var(--surface-container);
    color: var(--on-surface);
    border-color: var(--outline);
  }

  @media (prefers-reduced-motion: reduce) {
    .edge-bar,
    .edge-collapse-btn {
      transition: none;
    }
  }
</style>
