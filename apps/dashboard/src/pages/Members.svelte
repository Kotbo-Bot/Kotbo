<script lang="ts">
  import MemberTag from '../lib/components/MemberTag.svelte';
  import { onMount } from 'svelte';
  import { canModerateFeature, canViewFeature } from '../lib/permissions.svelte';
  import { SvelteMap } from 'svelte/reactivity';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { router } from 'tinro';
  import { authStore } from '../lib/stores/auth.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { bulkMemberRoles, dashboardFetch, fetchMemberProgressionExport } from '../lib/api';
  import MemberProfile from '../lib/components/members/MemberProfile.svelte';
  import MemberCompare from '../lib/components/members/MemberCompare.svelte';
  import ExportDropdown from '../lib/components/analytics/ExportDropdown.svelte';
  import { exportRows } from '../lib/exportData';
  import { toast } from '../lib/stores/toast.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import { memberAvatarSrc } from '../lib/discordMedia';
  import { m, dateLocale } from '../lib/i18n';
  import { slide } from 'svelte/transition';
  import { Button, FilterPills } from '../lib/components/ui';
  import {
    DEFAULT_MEMBERS_FILTERS,
    MEMBERS_INACTIVE_PRESETS,
    MEMBERS_JOINED_PRESETS,
    MEMBERS_PAGE_SIZES,
    membersFiltersFromQuery,
    membersFiltersToQuery,
    relaxedMembersSearches,
    type MembersListFilters,
    type MembersRelaxation,
  } from '../lib/membersFilters';

  let exportingProgression = $state(false);

  async function exportProgression(format: 'csv' | 'json') {
    if (exportingProgression) return;
    exportingProgression = true;
    try {
      const res = await fetchMemberProgressionExport();
      const rows = res?.members ?? [];
      exportRows(format, 'kotbo_progression_membres', rows, [
        { label: m.mcm_discord_id(), value: (r) => r.userId },
        { label: m.home_member(), value: (r) => r.username },
        { label: m.lv_level(), value: (r) => r.level },
        { label: 'XP', value: (r) => r.xp },
        { label: m.export_col_currency(), value: (r) => r.coins },
        { label: m.export_col_rpg_level(), value: (r) => r.rpgLevel },
        { label: m.export_col_rpg_xp(), value: (r) => r.rpgXp },
        { label: m.export_col_daily_streak(), value: (r) => r.dailyStreak },
        { label: m.export_col_quests(), value: (r) => r.questsCompleted },
        { label: m.export_col_rpg_quests(), value: (r) => r.rpgQuestsCompleted },
      ]);
    } catch {
      toast.error(m.common_error());
    } finally {
      exportingProgression = false;
    }
  }

  const userIdFromUrl = $derived.by(() => {
    const parts = $router.path.split('/');
    // parts[0] is empty, parts[1] is 'members', parts[2] is the ID
    return parts[2] || undefined;
  });

  type MemberSearchResult = {
    id: string;
    username: string | null;
    displayName: string | null;
    avatarUrl: string | null;
    isBot: boolean;
    lastSeenAt: string | null;
    messageCount: number;
    guildJoinedAt: string | null;
    guildLeftAt: string | null;
    isOnServer: boolean;
    presenceStatus?: string | null;
    /** Repères de modération ; absent quand il n'y a rien a signaler. */
    moderation?: { activeSanctions: number; recentWarns: number; hasNote: boolean };
  };

  type MembersSearchResponse = {
    members: MemberSearchResult[];
    totalFound: number;
    totalPages: number;
    onServerCount: number;
    leftCount: number;
    botCount: number;
  };

  // ── Selection pour les actions groupees ─────────────────
  /** Meme plafond que l'API : au-dela, une seule demande prendrait trop longtemps. */
  const SELECTION_MAX = 50;
  let selecting = $state(false);
  // Garde les lignes, pas seulement les identifiants : l'export reprend des
  // membres coches sur d'autres pages.
  const selected = new SvelteMap<string, MemberSearchResult>();
  let bulkRoleId = $state('');
  let bulkBusy = $state(false);
  const canModerateMembers = $derived(canModerateFeature('members'));

  function toggleSelected(member: MemberSearchResult) {
    if (selected.has(member.id)) {
      selected.delete(member.id);
    } else if (selected.size >= SELECTION_MAX) {
      toast.error(m.mb_select_limit({ count: SELECTION_MAX }));
    } else {
      selected.set(member.id, member);
    }
  }

  function selectPage() {
    for (const member of members) {
      if (selected.size >= SELECTION_MAX) {
        toast.error(m.mb_select_limit({ count: SELECTION_MAX }));
        break;
      }
      selected.set(member.id, member);
    }
  }

  // Deux membres coches : on peut les comparer cote a cote.
  let compareOpen = $state(false);
  const comparePair = $derived(
    selected.size === 2 ? ([...selected.values()] as [MemberSearchResult, MemberSearchResult]) : null,
  );
  // Sans paire, la fenetre se referme : elle ne doit pas se rouvrir seule au prochain duo coche.
  $effect(() => {
    if (!comparePair) compareOpen = false;
  });

  function stopSelecting() {
    selecting = false;
    selected.clear();
    bulkRoleId = '';
  }

  function exportSelection(format: 'csv' | 'json') {
    exportRows(format, 'kotbo_membres_selection', [...selected.values()], [
      { label: m.mcm_discord_id(), value: (r) => r.id },
      { label: m.home_member(), value: (r) => r.username ?? '' },
      { label: m.mb_col_name(), value: (r) => r.displayName ?? '' },
      { label: m.mb_sort_joined(), value: (r) => r.guildJoinedAt ?? '' },
      { label: m.mb_col_activity(), value: (r) => r.lastSeenAt ?? '' },
      { label: m.mb_col_messages(), value: (r) => r.messageCount },
    ]);
  }

  async function applyBulkRole(action: 'add' | 'remove') {
    const role = roleOptions.find((r) => r.id === bulkRoleId);
    if (!role || selected.size === 0 || bulkBusy) return;
    const count = selected.size;
    const confirmed = await confirmDialog.ask({
      title: action === 'add'
        ? m.mb_bulk_confirm_add({ role: role.name, count })
        : m.mb_bulk_confirm_remove({ role: role.name, count }),
      description: m.mb_bulk_confirm_desc(),
      confirmLabel: action === 'add' ? m.mb_bulk_add() : m.mb_bulk_remove(),
      variant: action === 'add' ? 'default' : 'warning',
    });
    if (!confirmed) return;
    bulkBusy = true;
    try {
      const result = await bulkMemberRoles(action, role.id, [...selected.keys()]);
      const summary = m.mb_bulk_result({ done: result.done, skipped: result.skipped, failed: result.failed });
      if (result.failed > 0) toast.error(summary);
      else toast.success(summary);
      // Les roles changes peuvent faire sortir des membres d'un filtre par role.
      void search();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : m.common_error());
    } finally {
      bulkBusy = false;
    }
  }

  function onCardClick(member: MemberSearchResult) {
    if (selecting) toggleSelected(member);
    else openMemberProfile(member);
  }

  const sortOptions = $derived([
    { value: 'lastSeenAt', label: m.mb_sort_last_activity() },
    { value: 'messageCount', label: m.mb_sort_messages() },
    { value: 'guildJoinedAt', label: m.mb_sort_joined() },
  ] as const);

  // Les filtres partent de l'adresse : une vue filtree survit au rechargement
  // et se partage par un lien.
  const initial = membersFiltersFromQuery(new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search));

  let members = $state<MemberSearchResult[]>([]);
  let searchQuery = $state(initial.q);
  let loadingSearch = $state(false);
  let searchError = $state('');
  let totalFound = $state(0);
  let onServerCount = $state(0);
  let leftCount = $state(0);
  let botCount = $state(0);
  let page = $state(initial.page);
  let limit = $state<MembersListFilters['limit']>(initial.limit);
  let totalPages = $state(1);
  let sortBy = $state<MembersListFilters['sortBy']>(initial.sortBy);
  let sortOrder = $state<MembersListFilters['sortOrder']>(initial.sortOrder);
  let botFilter = $state<MembersListFilters['botFilter']>(initial.botFilter);
  let serverStatus = $state<MembersListFilters['serverStatus']>(initial.serverStatus);
  // Chaines vides : filtre inactif. `role` vaut un identifiant de role ou `none`.
  let roleFilter = $state(initial.role);
  let joinedWithinDays = $state<MembersListFilters['joinedWithinDays']>(initial.joinedWithinDays);
  let inactiveDays = $state<MembersListFilters['inactiveDays']>(initial.inactiveDays);
  let searchRequestId = 0;
  /** Liste vide : les filtres à lever qui donneraient des résultats. */
  let suggestions = $state<{ key: MembersRelaxation; filters: MembersListFilters; total: number }[]>([]);
  let filtersOpen = $state(false);

  /** Roles du serveur, du plus haut au plus bas, sans @everyone. */
  const roleOptions = $derived(
    [...dashboardStore.state.discordRoles]
      .filter((role) => role.id !== authStore.selectedGuildId)
      .sort((a, b) => (b.position ?? 0) - (a.position ?? 0)),
  );

  // Ecarts au reglage par defaut, comptes sur le bouton « Filtres » : un filtre
  // replie ne doit pas pouvoir vider la liste sans qu'on le voie.
  const activeFilterCount = $derived(
    (botFilter !== DEFAULT_MEMBERS_FILTERS.botFilter ? 1 : 0)
      + (serverStatus !== DEFAULT_MEMBERS_FILTERS.serverStatus ? 1 : 0)
      + (limit !== DEFAULT_MEMBERS_FILTERS.limit ? 1 : 0)
      + (roleFilter ? 1 : 0) + (joinedWithinDays ? 1 : 0) + (inactiveDays ? 1 : 0),
  );

  /** Reglages en cours, tels que l'adresse les garde. */
  function currentFilters(): MembersListFilters {
    return {
      q: searchQuery.trim(),
      sortBy,
      sortOrder,
      botFilter,
      serverStatus,
      role: roleFilter,
      joinedWithinDays,
      inactiveDays,
      limit,
      page,
    };
  }

  /** Remplace l'adresse sans nouvelle entree d'historique : le retour arriere quitte la page. */
  function syncAddress() {
    const query = membersFiltersToQuery(new URLSearchParams(window.location.search), currentFilters()).toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
  }

  /** Lien de la vue, avec le serveur : ouvert ailleurs, il tombe sur le bon serveur. */
  async function copyViewLink() {
    const query = membersFiltersToQuery(new URLSearchParams(), currentFilters());
    if (authStore.selectedGuildId) query.set('guild', authStore.selectedGuildId);
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${window.location.pathname}?${query.toString()}`);
      toast.success(m.mb_view_link_copied());
    } catch {
      toast.error(m.common_error());
    }
  }


  const stats = $derived({
    total: totalFound,
    onServer: onServerCount,
    left: leftCount,
    bots: botCount,
  });

  function formatDate(value: string | null) {
    if (!value) return m.mb_never();
    return new Date(value).toLocaleDateString(dateLocale(), {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  function formatRelative(value: string | null) {
    if (!value) return m.mb_unknown();
    const diffMs = Date.now() - new Date(value).getTime();
    if (Number.isNaN(diffMs)) return m.mb_unknown();
    const minutes = Math.max(1, Math.floor(diffMs / 60000));
    if (minutes < 60) return m.mb_ago_minutes({ n: minutes });
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return m.mb_ago_hours({ n: hours });
    const days = Math.floor(hours / 24);
    if (days < 30) return m.mb_ago_days({ n: days });
    return formatDate(value);
  }

  function debounceSearch() {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      void search(true);
    }, 320);
  }

  let searchTimer: ReturnType<typeof setTimeout> | undefined;

  async function fetchMembers(filters: MembersListFilters): Promise<MembersSearchResponse> {
    const params = new URLSearchParams({
      q: filters.q,
      limit: String(filters.limit),
      page: String(filters.page),
      sortBy: filters.sortBy,
      sortOrder: filters.sortOrder,
      botFilter: filters.botFilter,
      serverStatus: filters.serverStatus,
    });
    if (filters.role) params.set('role', filters.role);
    if (filters.joinedWithinDays) params.set('joinedWithinDays', filters.joinedWithinDays);
    if (filters.inactiveDays) params.set('inactiveDays', filters.inactiveDays);

    const response = await dashboardFetch(`/members/search?${params.toString()}`);
    if (!response.ok) throw new Error(m.mb_error_load());
    return (await response.json()) as MembersSearchResponse;
  }

  async function findSuggestions(filters: MembersListFilters, requestId: number) {
    // Une suggestion en échec est simplement absente : la liste vide reste juste.
    const found = await Promise.all(
      relaxedMembersSearches(filters).map(async (candidate) => ({
        ...candidate,
        total: await fetchMembers(candidate.filters).then((data) => data.totalFound, () => 0),
      })),
    );
    if (requestId !== searchRequestId) return;
    const hits = found.filter((hit) => hit.total > 0);
    // « Tout lever » ne sert que si aucun filtre seul ne suffit.
    suggestions = hits.length > 1 ? hits.filter((hit) => hit.key !== 'all') : hits;
  }

  function applySuggestion(filters: MembersListFilters) {
    botFilter = filters.botFilter;
    serverStatus = filters.serverStatus;
    roleFilter = filters.role;
    joinedWithinDays = filters.joinedWithinDays;
    inactiveDays = filters.inactiveDays;
    void search(true);
  }

  const suggestionLabels: Record<MembersRelaxation, () => string> = {
    botFilter: m.mb_suggest_type,
    serverStatus: m.mb_suggest_presence,
    role: m.mb_suggest_role,
    joinedWithinDays: m.mb_suggest_joined,
    inactiveDays: m.mb_suggest_inactive,
    all: m.mb_suggest_all,
  };

  async function search(resetPage = false) {
    if (!authStore.selectedGuildId) return;

    const requestId = ++searchRequestId;
    if (resetPage) page = 1;
    loadingSearch = true;
    searchError = '';
    suggestions = [];

    try {
      if (!userIdFromUrl) syncAddress();

      const filters = currentFilters();
      const data = await fetchMembers(filters);

      if (requestId !== searchRequestId) return;

      members = data.members ?? [];
      totalFound = data.totalFound ?? 0;
      onServerCount = data.onServerCount ?? 0;
      leftCount = data.leftCount ?? 0;
      botCount = data.botCount ?? 0;
      totalPages = data.totalPages ?? 1;
      if (members.length === 0) void findSuggestions(filters, requestId);
    } catch (error) {
      if (requestId !== searchRequestId) return;
      console.error('Erreur de recherche des membres:', error);
      searchError = error instanceof Error ? error.message : m.mb_error_search();
      members = [];
      totalFound = 0;
      onServerCount = 0;
      leftCount = 0;
      botCount = 0;
      totalPages = 1;
    } finally {
      if (requestId === searchRequestId) {
        loadingSearch = false;
      }
    }
  }

  /**
   * Le dossier membre appartient a la section Membres : la fenetre ne s'ouvre
   * pas pour un role a qui le centre de gestion l'a fermee, quelle que soit la
   * page qui la demande.
   */
  const canOpenMemberCase = $derived(canViewFeature('members'));

  /**
   * La fiche d'un membre est une page a part entiere, a son adresse
   * `/members/:id` : on y arrive depuis la liste, un lien de chronologie, un
   * favori. Le dossier detaille reste disponible depuis la fiche.
   */
  function openMemberProfile(member: MemberSearchResult) {
    if (!canOpenMemberCase) return;
    router.goto(`/members/${member.id}`);
  }

  function resetSearch() {
    const d = DEFAULT_MEMBERS_FILTERS;
    searchQuery = d.q;
    sortBy = d.sortBy;
    sortOrder = d.sortOrder;
    botFilter = d.botFilter;
    serverStatus = d.serverStatus;
    roleFilter = d.role;
    joinedWithinDays = d.joinedWithinDays;
    inactiveDays = d.inactiveDays;
    limit = d.limit;
    page = 1;
    void search(true);
  }

  function updateQuery(event: Event) {
    searchQuery = (event.currentTarget as HTMLInputElement).value;
    debounceSearch();
  }

  function changeFilter<T extends string>(setter: (value: T) => void, value: T) {
    setter(value);
    void search(true);
  }

  onMount(() => {
    void search();
  });

  import ModulePage from '../lib/components/ModulePage.svelte';
</script>

<svelte:head>
  <title>{m.mb_head_title()}</title>
</svelte:head>

<ModulePage
  title={m.mb_page_title()}
  description={m.mb_page_desc()}
  icon="users"
  featureKey="members"
>
  {#snippet actions()}
    {#if !userIdFromUrl}
    <div class="flex items-center gap-4">
      <div class="flex -space-x-3">
        {#each members.slice(0, 5) as member}
          <img
            src={memberAvatarSrc(member.avatarUrl, member.displayName || member.username, member.id)}
            alt=""
            class="h-8 w-8 rounded-full border-2 border-surface-container object-cover"
          />
        {/each}
        {#if totalFound > 5}
          <div class="flex h-8 w-8 items-center justify-center rounded-full border-2 border-surface-container bg-surface-container-high text-2xs font-bold text-on-surface-variant">
            +{totalFound - 5}
          </div>
        {/if}
      </div>
      <div class="h-8 w-px bg-outline-variant/20"></div>
      <div class="text-right">
        <div class="text-lg font-semibold text-on-surface">{onServerCount.toLocaleString(dateLocale())}</div>
        <div class="text-xs font-semibold text-on-surface-variant">{m.mb_total_members()}</div>
      </div>
      <ExportDropdown
        onExportCSV={() => void exportProgression('csv')}
        onExportJSON={() => void exportProgression('json')}
      />
    </div>
    {/if}
  {/snippet}

  {#if userIdFromUrl}
    {#if canOpenMemberCase}
      <MemberProfile userId={userIdFromUrl} />
    {/if}
  {:else}

  <!-- Barre d'Action Ergonomique -->
  <section class="sticky top-0 z-10 -mx-4 space-y-4 rounded-b-4xl bg-surface/80 px-4 pb-6 pt-2 md:top-4 md:mx-0 md:rounded-xl md:pt-4">
    <div class="flex flex-col gap-3 lg:flex-row lg:items-center">
      <div class="relative flex-1">
        <span class="pointer-events-none absolute inset-y-0 left-4 flex items-center text-on-surface-variant/40">
          <Papicon icon="search" size={18} />
        </span>
        <input
          type="search"
          value={searchQuery}
          oninput={updateQuery}
          placeholder={m.mb_search_placeholder()}
          aria-label={m.mb_search_placeholder()}
          class="w-full h-10 rounded-lg border border-field-border bg-surface-container-low pl-9 pr-9 text-sm text-on-surface placeholder:text-on-surface-variant outline-hidden focus:border-primary/40 focus:ring-2 focus:ring-primary/40"
        />
        {#if loadingSearch}
          <span class="absolute inset-y-0 right-3 flex items-center text-on-surface-variant">
            <Papicon icon="loader" size={14} class="animate-spin" />
          </span>
        {/if}
      </div>

      <div class="flex items-center gap-2">
        <div class="relative flex-1 sm:flex-none">
          <select
            value={sortBy}
            aria-label={m.mb_sort_label()}
            onchange={(event) => changeFilter((value) => { sortBy = value; }, (event.currentTarget as HTMLSelectElement).value as typeof sortBy)}
            class="w-full h-10 appearance-none rounded-lg border border-field-border bg-surface-container-low pl-3 pr-9 text-sm text-on-surface transition-colors hover:bg-surface-container focus:border-primary/40"
          >
            {#each sortOptions as option}
              <option value={option.value}>{option.label}</option>
            {/each}
          </select>
          <span class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant">
            <Papicon icon="chevron-down" size={14} />
          </span>
        </div>

        <Button
          variant="ghost"
          icon={sortOrder === 'asc' ? 'sort-asc' : 'sort-desc'}
          onclick={() => changeFilter((value) => { sortOrder = value; }, sortOrder === 'asc' ? 'desc' : 'asc')}
          title={sortOrder === 'asc' ? m.mb_sort_asc() : m.mb_sort_desc()}
          aria-label={sortOrder === 'asc' ? m.mb_sort_asc() : m.mb_sort_desc()}
        />

        <Button
          variant={selecting ? 'secondary' : 'ghost'}
          icon="check-square"
          onclick={() => (selecting ? stopSelecting() : (selecting = true))}
          aria-pressed={selecting}
        >
          {selecting ? m.mb_select_done() : m.mb_select_mode()}
        </Button>

        <Button
          variant={filtersOpen ? 'secondary' : 'ghost'}
          icon="sliders-horizontal"
          onclick={() => (filtersOpen = !filtersOpen)}
          aria-expanded={filtersOpen}
          aria-controls="members-filters"
        >
          {m.mb_filters()}
          {#if activeFilterCount > 0}
            <span class="ml-0.5 rounded-full bg-primary px-1.5 text-2xs font-semibold text-on-primary tabular-nums">{activeFilterCount}</span>
          {/if}
        </Button>
      </div>
    </div>

    {#if filtersOpen}
      <div
        id="members-filters"
        transition:slide={{ duration: 160 }}
        class="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-lg border border-outline-variant/30 bg-surface-container-low/60 px-4 py-3"
      >
        <FilterPills
          label={m.mb_filter_type_label()}
          value={botFilter}
          onchange={(value) => changeFilter((v) => { botFilter = v; }, value)}
          options={[
            { value: 'human', label: m.mb_filter_humans() },
            { value: 'bot', label: m.mb_filter_bots() },
            { value: 'all', label: m.common_all() },
          ]}
        />
        <FilterPills
          label={m.mb_filter_presence_label()}
          value={serverStatus}
          onchange={(value) => changeFilter((v) => { serverStatus = v; }, value)}
          options={[
            { value: 'on_server', label: m.mb_status_present() },
            { value: 'left', label: m.mb_status_left() },
            { value: 'all', label: m.common_all() },
          ]}
        />
        <label class="flex items-center gap-2 text-xs text-on-surface-variant">
          {m.mb_filter_role_label()}
          <select
            value={roleFilter}
            onchange={(event) => changeFilter((v) => { roleFilter = v; }, (event.currentTarget as HTMLSelectElement).value)}
            class="h-8 max-w-48 rounded-md border border-field-border bg-surface-container-low px-2 text-xs text-on-surface outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
          >
            <option value="">{m.common_all()}</option>
            <option value="none">{m.mb_filter_role_none()}</option>
            {#each roleOptions as role (role.id)}
              <option value={role.id}>@{role.name}</option>
            {/each}
          </select>
        </label>
        <FilterPills
          label={m.mb_filter_joined_label()}
          value={joinedWithinDays}
          onchange={(value) => changeFilter((v) => { joinedWithinDays = v; }, value)}
          options={[
            { value: '', label: m.common_all() },
            ...MEMBERS_JOINED_PRESETS.map((days) => ({ value: days, label: m.mb_filter_days({ count: Number(days) }) })),
          ]}
        />
        <FilterPills
          label={m.mb_filter_inactive_label()}
          value={inactiveDays}
          onchange={(value) => changeFilter((v) => { inactiveDays = v; }, value)}
          options={[
            { value: '', label: m.common_all() },
            ...MEMBERS_INACTIVE_PRESETS.map((days) => ({ value: days, label: m.mb_filter_days({ count: Number(days) }) })),
          ]}
        />
        <label class="flex items-center gap-2 text-xs text-on-surface-variant">
          {m.mb_per_page()}
          <select
            value={limit}
            onchange={(event) => {
              limit = Number((event.currentTarget as HTMLSelectElement).value) as MembersListFilters['limit'];
              void search(true);
            }}
            class="h-8 rounded-md border border-field-border bg-surface-container-low px-2 text-xs text-on-surface outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
          >
            <!-- Valeurs numeriques : avec des chaines, `limit` (number) ne
                 correspond a aucune option et le select s'affiche vide. -->
            {#each MEMBERS_PAGE_SIZES as size (size)}
              <option value={size}>{size}</option>
            {/each}
          </select>
        </label>
        <Button variant="ghost" size="sm" icon="link" onclick={() => void copyViewLink()} class="ml-auto">
          {m.mb_copy_view_link()}
        </Button>
        {#if activeFilterCount > 0}
          <Button variant="ghost" size="sm" icon="rotate-ccw" onclick={resetSearch}>
            {m.mb_reset_filters()}
          </Button>
        {/if}
      </div>
    {/if}

    {#if selecting}
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3" role="region" aria-label={m.mb_select_mode()}>
        <span class="text-sm font-medium text-on-surface" aria-live="polite">
          {selected.size === 0 ? m.mb_select_hint() : selected.size === 1 ? m.mb_selected_one() : m.mb_selected({ count: selected.size })}
        </span>
        <Button variant="ghost" size="sm" onclick={selectPage} disabled={members.length === 0}>{m.mb_select_page()}</Button>
        {#if selected.size > 0}
          <Button variant="ghost" size="sm" onclick={() => selected.clear()}>{m.mb_select_clear()}</Button>
          <div class="ml-auto flex flex-wrap items-center gap-2">
            {#if canModerateMembers}
              <select
                bind:value={bulkRoleId}
                aria-label={m.mb_bulk_role_ph()}
                class="h-8 max-w-48 rounded-md border border-field-border bg-surface-container-low px-2 text-xs text-on-surface outline-hidden focus-visible:ring-2 focus-visible:ring-primary"
              >
                <option value="">{m.mb_bulk_role_ph()}</option>
                {#each roleOptions as role (role.id)}
                  <option value={role.id}>@{role.name}</option>
                {/each}
              </select>
              <Button size="sm" icon="plus" onclick={() => void applyBulkRole('add')} disabled={!bulkRoleId} loading={bulkBusy}>{m.mb_bulk_add()}</Button>
              <Button size="sm" variant="ghost" icon="minus" onclick={() => void applyBulkRole('remove')} disabled={!bulkRoleId || bulkBusy}>{m.mb_bulk_remove()}</Button>
            {/if}
            <Button
              size="sm"
              variant="ghost"
              icon="git-compare"
              onclick={() => (compareOpen = true)}
              disabled={!comparePair}
              title={comparePair ? undefined : m.mb_cmp_need_two()}
            >
              {m.mb_cmp_action()}
            </Button>
            <ExportDropdown
              onExportCSV={() => exportSelection('csv')}
              onExportJSON={() => exportSelection('json')}
            />
          </div>
        {/if}
      </div>
    {/if}

    <p class="text-xs text-on-surface-variant">
      {m.mb_stat_online({ count: stats.onServer })}
      <span aria-hidden="true" class="mx-1.5 text-on-surface-variant/40">·</span>
      {m.mb_stat_left({ count: stats.left })}
      <span aria-hidden="true" class="mx-1.5 text-on-surface-variant/40">·</span>
      {stats.bots === 1 ? m.mb_stat_bots_one() : m.mb_stat_bots({ count: stats.bots })}
    </p>
  </section>

  {#if searchError}
    <div role="alert" class="rounded-lg border border-error/20 bg-error/5 px-4 py-3 text-sm font-medium text-on-error-container flex items-center gap-3">
      <Papicon icon="alert-circle" size={18} />
      {searchError}
    </div>
  {/if}

  <!-- Grille de résultats (la coque porte deja la zone `main` de la page) -->
  <div>
    {#if loadingSearch && members.length === 0}
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {#each Array(8) as _}
          <div class="animate-pulse rounded-xl border border-outline-variant/10 bg-surface-container-low/40 p-4" aria-hidden="true">
            <div class="flex items-center gap-4">
              <div class="h-12 w-12 rounded-xl bg-on-surface/5"></div>
              <div class="flex-1 space-y-2">
                <div class="h-3 w-3/4 rounded-full bg-on-surface/5"></div>
                <div class="h-2 w-1/2 rounded-full bg-on-surface/5"></div>
              </div>
            </div>
            <div class="mt-4 space-y-2">
              <div class="h-2 rounded-full bg-on-surface/5"></div>
              <div class="h-2 rounded-full bg-on-surface/5"></div>
            </div>
          </div>
        {/each}
      </div>
    {:else if members.length === 0}
      <div class="flex flex-col items-center justify-center py-24 text-center">
        <div class="flex h-16 w-16 items-center justify-center rounded-lg bg-surface-container-low text-on-surface-variant/20">
          <Papicon icon="users" size={32} />
        </div>
        <h3 class="mt-6 text-xl font-bold text-on-surface">{m.mb_no_result()}</h3>
        <p class="mt-2 text-sm text-on-surface-variant max-w-xs">
          {m.mb_no_result_desc()}
        </p>
        {#if suggestions.length > 0}
          <div class="mt-6 flex flex-col items-center gap-2" aria-live="polite">
            <p class="text-sm font-medium text-on-surface">{m.mb_suggest_title()}</p>
            <div class="flex flex-wrap justify-center gap-2">
              {#each suggestions as suggestion (suggestion.key)}
                <Button size="sm" variant="primary" onclick={() => applySuggestion(suggestion.filters)}>
                  {suggestionLabels[suggestion.key]()}
                  <span class="font-normal tabular-nums opacity-80">· {m.mb_suggest_count({ count: suggestion.total.toLocaleString(dateLocale()) })}</span>
                  <Papicon icon="chevron-right" size={14} />
                </Button>
              {/each}
            </div>
          </div>
        {/if}
        <button onclick={resetSearch} class="mt-6 text-body-sm font-medium text-primary hover:underline">
          {m.mb_reset_all()}
        </button>
      </div>
    {:else}
      <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {#each members as member (member.id)}
          <button
            onclick={() => onCardClick(member)}
            aria-pressed={selecting ? selected.has(member.id) : undefined}
            class={`group flex flex-col rounded-xl border ${selecting && selected.has(member.id) ? 'border-primary bg-primary/5' : member.isOnServer ? 'border-outline-variant/10 bg-surface-container-low/40' : 'border-error/10 bg-error/5'} p-4 text-left transition-all duration-300 hover:border-primary/20 hover:bg-surface-container-low hover:shadow-xl hover:shadow-primary/5`}
          >
            <div class="flex items-center gap-3">
              <div class="relative shrink-0">
                <img
                  src={memberAvatarSrc(member.avatarUrl, member.displayName || member.username, member.id)}
                  alt=""
                  class="h-11 w-11 rounded-full object-cover"
                />
                {#if member.isBot}
                  <div class="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-on-primary">
                    <Papicon icon="bot" size={10} />
                  </div>
                {/if}
                <div class={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-surface-container-lowest ${member.presenceStatus === 'online' ? 'bg-success' : member.presenceStatus === 'idle' ? 'bg-warning' : member.presenceStatus === 'dnd' ? 'bg-error' : 'bg-on-surface-variant/40'}`}></div>
              </div>

              <div class="min-w-0 flex-1">
                <div class="flex min-w-0 items-center gap-1.5">
                  <h3 class="truncate text-sm font-semibold text-on-surface group-hover:text-primary transition-colors">{member.displayName || m.mb_no_name()}</h3>
                  <MemberTag userId={member.id} />
                </div>
                <p class="truncate text-xs text-on-surface-variant">@{member.username || member.id.slice(0, 8)}</p>
              </div>
              {#if selecting}
                <!-- En mode selection, la carte se coche au lieu d'ouvrir la fiche -->
                <span
                  class={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected.has(member.id) ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant'}`}
                  aria-hidden="true"
                >
                  {#if selected.has(member.id)}<Papicon icon="check" size={12} />{/if}
                </span>
              {:else}
                <!-- Indique que la carte s'ouvre sur la fiche -->
                <span class="shrink-0 text-on-surface-variant transition-colors group-hover:text-primary" aria-hidden="true">
                  <Papicon icon="chevron-right" size={16} />
                </span>
              {/if}
            </div>

            <!-- Valeurs lisibles, libelles en retrait : on lit « il y a 2 min »,
                 pas « Activite ». L'identifiant Discord brut n'a rien a faire
                 sur la carte ; la recherche l'accepte toujours. -->
            <div class="mt-4 flex items-end gap-2">
              <dl class="flex gap-4">
                <div>
                  <dt class="text-2xs text-on-surface-variant">{m.mb_col_activity()}</dt>
                  <dd class="text-sm text-on-surface">{formatRelative(member.lastSeenAt)}</dd>
                </div>
                <div>
                  <dt class="text-2xs text-on-surface-variant">{m.mb_col_messages()}</dt>
                  <dd class="text-sm text-on-surface tabular-nums">{member.messageCount.toLocaleString(dateLocale())}</dd>
                </div>
              </dl>

              {#if member.moderation}
                <!-- Reperes de moderation : ce que la fiche signale deja, visible sans l'ouvrir -->
                <ul class="ml-auto flex flex-wrap justify-end gap-1" aria-label={m.mb_markers_label()}>
                  {#if member.moderation.activeSanctions > 0}
                    <li class="inline-flex items-center gap-1 rounded-full bg-error/10 px-2 py-0.5 text-2xs font-medium text-on-error-container" title={m.mb_marker_active({ count: member.moderation.activeSanctions })}>
                      <Papicon icon="gavel" size={11} />
                      <span aria-hidden="true" class="tabular-nums">{m.mb_marker_active_short({ count: member.moderation.activeSanctions })}</span>
                      <span class="sr-only">{m.mb_marker_active({ count: member.moderation.activeSanctions })}</span>
                    </li>
                  {/if}
                  {#if member.moderation.recentWarns > 0}
                    <li class="inline-flex items-center gap-1 rounded-full bg-warning/10 px-2 py-0.5 text-2xs font-medium text-on-surface" title={m.mb_marker_warns({ count: member.moderation.recentWarns })}>
                      <Papicon icon="alert-triangle" size={11} />
                      <span aria-hidden="true" class="tabular-nums">{m.mb_marker_warns_short({ count: member.moderation.recentWarns })}</span>
                      <span class="sr-only">{m.mb_marker_warns({ count: member.moderation.recentWarns })}</span>
                    </li>
                  {/if}
                  {#if member.moderation.hasNote}
                    <li class="inline-flex items-center gap-1 rounded-full bg-surface-container-high px-2 py-0.5 text-2xs font-medium text-on-surface-variant">
                      <Papicon icon="sticky-note" size={11} />
                      <span>{m.mb_marker_note()}</span>
                    </li>
                  {/if}
                </ul>
              {/if}
            </div>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <!-- Pagination Minimaliste -->
  {#if totalPages > 1}
    <footer class="flex items-center justify-between border-t border-outline-variant/10 pt-8">
      <p class="text-xs font-bold text-on-surface-variant">
        {m.mb_pagination_count({ shown: members.length, total: totalFound })}
      </p>

      <div class="flex items-center gap-1">
        <button
          aria-label={m.mcx_previous()} onclick={() => { if (page > 1) { page -= 1; void search(); } }}
          disabled={page === 1 || loadingSearch}
          class="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-container-low text-on-surface-variant transition-colors hover:bg-surface-container disabled:opacity-30"
        >
          <Papicon icon="chevron-left" size={16} />
        </button>

        <div class="px-4 text-xs font-semibold text-on-surface">
          {page} <span class="mx-1 text-on-surface-variant">/</span> {totalPages}
        </div>

        <button
          aria-label={m.mcx_next()} onclick={() => { if (page < totalPages) { page += 1; void search(); } }}
          disabled={page === totalPages || loadingSearch}
          class="flex h-10 w-10 items-center justify-center rounded-xl bg-surface-container-low text-on-surface-variant transition-colors hover:bg-surface-container disabled:opacity-30"
        >
          <Papicon icon="chevron-right" size={16} />
        </button>
      </div>
    </footer>
  {/if}

  {/if}

  {#if comparePair}
    <MemberCompare bind:open={compareOpen} members={comparePair} onClose={() => (compareOpen = false)} />
  {/if}

</ModulePage>
