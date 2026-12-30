<script lang="ts">
  import { explainDisabled } from '../lib/actions/explainDisabled';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { router } from 'tinro';
  import { resolveTabFromUrl, gotoTab } from '../lib/tabRouting';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { Tabs } from '../lib/components/ui';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import Callout from '../lib/components/ui/Callout.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import InlineFeedback from '../lib/components/InlineFeedback.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import LoadingHint from '../lib/components/LoadingHint.svelte';
  import MemberSearchSelect from '../lib/components/MemberSearchSelect.svelte';
  import UserDisplay from '../lib/components/UserDisplay.svelte';
  import NicknameScanPanel from '../lib/components/nicknames/NicknameScanPanel.svelte';
  import NicknameRenameHistory from '../lib/components/nicknames/NicknameRenameHistory.svelte';
  import { m, getLocale } from '../lib/i18n';
  import { createAsyncActionState } from '../lib/asyncAction.svelte';
  import { subscribeRealtime } from '../lib/stores/realtime.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import {
    fetchNicknameModerationConfig,
    updateNicknameModerationConfig,
    updateModuleStatus,
    fetchBannedWords,
    addBannedWord,
    deleteBannedWord,
    toggleBannedWord,
    fetchGuildLanguage,
    searchGuildMembers,
    type GuildMemberSearchResult,
  } from '../lib/api';

  let unsubscribeRealtime: (() => void) | null = null;

  // Le pseudo de remplacement suit la langue du bot sur ce serveur, pas celle du
  // dashboard : afficher la version francaise a qui administre un serveur en
  // anglais annoncerait un pseudo qui ne sera jamais applique.
  let botLocale = $state<'fr' | 'en'>(getLocale() as 'fr' | 'en');

  // ---------------------------------------------------------------------------
  // Types
  // ---------------------------------------------------------------------------

  type BannedWordEntry = {
    id: string;
    word: string;
    category: string;
    enabled: boolean;
    guildId: string | null;
  };

  type CategoryMeta = {
    label: string;
    color: string;
    bg: string;
  };

  const CATEGORIES: Record<string, CategoryMeta> = $derived({
    custom:     { label: m.nm_cat_custom(),     color: 'text-primary',      bg: 'bg-primary/10 border-primary/20' },
    racism:     { label: m.nm_cat_racism(),     color: 'text-error',        bg: 'bg-error/10 border-error/20' },
    threat:     { label: m.nm_cat_threat(),     color: 'text-on-warning-container',   bg: 'bg-orange-400/10 border-orange-400/20' },
    sexual:     { label: m.nm_cat_sexual(),     color: 'text-pink-800 dark:text-pink-300',     bg: 'bg-pink-400/10 border-pink-400/20' },
    lgbtphobia: { label: m.nm_cat_lgbtphobia(), color: 'text-purple-800 dark:text-purple-300',   bg: 'bg-purple-400/10 border-purple-400/20' },
    hate:       { label: m.nm_cat_hate(),       color: 'text-error',      bg: 'bg-error/10 border-error/20' },
    insult:     { label: m.nm_cat_insult(),     color: 'text-warning',   bg: 'bg-warning/10 border-warning/20' },
  });

  /** Catégories de la liste globale : toutes, sauf celle des mots du serveur. */
  const globalCategories = $derived(Object.entries(CATEGORIES).filter(([key]) => key !== 'custom'));

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------

  let enabled = $state(false);
  let onJoin = $state(true);
  let onUpdate = $state(true);
  let checkInvisible = $state(true);
  let checkGlobal = $state(true);
  let checkCustom = $state(true);
  let disabledCategories = $state<string[]>([]);
  let discordAutoModSync = $state(false);
  let globalWords = $state<BannedWordEntry[]>([]);
  let customWords = $state<BannedWordEntry[]>([]);
  let whitelist = $state<string[]>([]);
  let bypass = $state<string[]>([]);
  let loading = $state(true);
  let loadError = $state('');
  /** Incremente quand l'historique des renommages doit etre relu. */
  let historyVersion = $state(0);

  let newWord = $state('');
  let newCategory = $state('custom');
  const nickTabs = ['custom', 'global'] as const;
  let activeTab = $state<'custom' | 'global'>('custom');

  $effect(() => {
    const _path = $router.path;
    activeTab = resolveTabFromUrl('/security/filters/nicknames', nickTabs, 'custom') as typeof activeTab;
  });

  let newWhitelistItem = $state('');
  // Membre choisi dans le menu deroulant : il est exempte des qu'il est choisi.
  let newBypassItem = $state('');
  // Pseudo et avatar des membres exemptes, pour ne plus afficher des identifiants bruts.
  let bypassMembers = $state<Record<string, GuildMemberSearchResult>>({});

  $effect(() => {
    const picked = newBypassItem;
    if (picked) untrack(() => addBypassItem());
  });

  $effect(() => {
    const ids = bypass;
    untrack(() => resolveBypassMembers(ids));
  });

  async function resolveBypassMembers(ids: string[]) {
    const missing = ids.filter((id) => !bypassMembers[id]);
    if (missing.length === 0) return;
    // La recherche accepte un identifiant : elle rend le membre qu'il designe.
    const found = await Promise.all(missing.map(async (id) => {
      const results = await searchGuildMembers(id, 1).catch(() => []);
      return results.find((member) => member.id === id) ?? null;
    }));
    const next = { ...bypassMembers };
    for (const member of found) if (member) next[member.id] = member;
    bypassMembers = next;
  }

  const saveToggleAction = createAsyncActionState();
  const wordAction = createAsyncActionState();
  const exceptionAction = createAsyncActionState();

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async function loadData(showLoading = false) {
    if (showLoading) {
      loading = true;
    }
    try {
      const [config, words] = await Promise.all([
        fetchNicknameModerationConfig(),
        fetchBannedWords(),
      ]);
      if (config) {
        enabled = config.enabled ?? false;
        whitelist = config.whitelist ?? [];
        bypass = config.bypass ?? [];
        onJoin = config.onJoin ?? true;
        onUpdate = config.onUpdate ?? true;
        checkInvisible = config.checkInvisible ?? true;
        checkGlobal = config.checkGlobal ?? true;
        checkCustom = config.checkCustom ?? true;
        disabledCategories = config.disabledCategories ?? [];
        discordAutoModSync = config.discordAutoModSync ?? false;
      }
      if (words) {
        globalWords = words.global ?? [];
        customWords = words.custom ?? [];
      }
      loadError = '';
    } catch (err) {
      loadError = err instanceof Error ? err.message : m.nm_error_load();
    } finally {
      if (showLoading) {
        loading = false;
      }
    }
  }

  onMount(async () => {
    await loadData(true);

    const language = await fetchGuildLanguage();
    if (language?.locale) botLocale = language.locale;

    unsubscribeRealtime = subscribeRealtime({
      reasons: ['nickname_moderation_updated', 'banned_words_updated'],
      onUpdate: () => {
        void loadData(false);
        historyVersion += 1;
      },
    });
  });

  onDestroy(() => {
    unsubscribeRealtime?.();
  });

  // ---------------------------------------------------------------------------
  // Actions
  // ---------------------------------------------------------------------------

  // `enabled` est la colonne du module (`autoNicknameModerationEnabled`) : le
  // menu de ModulePage la bascule avec la ligne du module. L'ancien
  // interrupteur de la page n'ecrivait que la colonne, et a pu laisser des
  // serveurs avec un module « actif » dont le bot ne verifie plus rien. Ce cas
  // s'affiche en encadre, et se repare par la bascule de module.
  const moduleActive = $derived(
    (dashboardStore.state.modules as Array<{ id: string; status: string }>).find((mod) => mod.id === 'nickname_moderation')?.status === 'active'
  );

  async function resumeModule() {
    await saveToggleAction.run(
      async () => {
        const ok = await updateModuleStatus('nickname_moderation', 'active');
        if (!ok) throw new Error(m.nm_error_api());
        await loadData(false);
        return true;
      },
      { successMessage: m.nm_module_enabled() }
    );
  }

  async function saveGranularToggle(field: 'onJoin' | 'onUpdate' | 'checkInvisible' | 'checkGlobal' | 'checkCustom' | 'discordAutoModSync', value: boolean) {
    const previousValue = {
      onJoin,
      onUpdate,
      checkInvisible,
      checkGlobal,
      checkCustom,
      discordAutoModSync,
    }[field];

    if (field === 'onJoin') onJoin = value;
    else if (field === 'onUpdate') onUpdate = value;
    else if (field === 'checkInvisible') checkInvisible = value;
    else if (field === 'checkGlobal') checkGlobal = value;
    else if (field === 'checkCustom') checkCustom = value;
    else discordAutoModSync = value;

    const saved = await saveToggleAction.run(
      async () => {
        const ok = await updateNicknameModerationConfig({ [field]: value });
        if (!ok) throw new Error(m.nm_error_api());
        return true;
      },
      { successMessage: m.nmx_saved() }
    );

    if (!saved) {
      if (field === 'onJoin') onJoin = previousValue;
      else if (field === 'onUpdate') onUpdate = previousValue;
      else if (field === 'checkInvisible') checkInvisible = previousValue;
      else if (field === 'checkGlobal') checkGlobal = previousValue;
      else if (field === 'checkCustom') checkCustom = previousValue;
      else discordAutoModSync = previousValue;
    }
  }

  // Une categorie coupee ne concerne que la liste globale : les mots ajoutes par
  // le serveur restent actifs, quelle que soit leur categorie.
  async function toggleCategory(category: string, active: boolean) {
    const previous = disabledCategories;
    disabledCategories = active ? previous.filter((key) => key !== category) : [...previous, category];

    const saved = await saveToggleAction.run(
      async () => {
        const ok = await updateNicknameModerationConfig({ disabledCategories });
        if (!ok) throw new Error(m.nm_error_api());
        return true;
      },
      { successMessage: m.nmx_saved() }
    );

    if (!saved) disabledCategories = previous;
  }

  const isGlobalWordApplied = (entry: BannedWordEntry) => entry.enabled && !disabledCategories.includes(entry.category);
  const globalListIdle = $derived(!checkGlobal || !globalWords.some(isGlobalWordApplied));

  async function addWord() {
    const trimmed = newWord.trim().toLowerCase();
    if (!trimmed) return;
    if (customWords.some((w) => w.word === trimmed)) {
      wordAction.setError(m.nm_word_exists());
      return;
    }

    newWord = '';

    await wordAction.run(
      async () => {
        const res = await addBannedWord(trimmed, newCategory);
        if (!res?.id) throw new Error(m.nm_error_add());
        if (!customWords.some((w) => w.id === res.id || w.word === trimmed)) {
          customWords = [...customWords, { id: res.id, word: trimmed, category: newCategory, enabled: true, guildId: null }];
        }
        return true;
      },
      { successMessage: m.nm_word_added({ word: trimmed }) }
    );
  }

  async function handleDelete(entry: BannedWordEntry) {
    await wordAction.run(
      async () => {
        const ok = await deleteBannedWord(entry.id);
        if (!ok) throw new Error(m.nm_error_delete());
        customWords = customWords.filter((w) => w.id !== entry.id);

        toast.success(m.nm_word_deleted({ word: entry.word }), 6000, {
          label: m.nm_undo(),
          onClick: async () => {
            await wordAction.run(async () => {
              const res = await addBannedWord(entry.word, entry.category);
              if (!res?.id) throw new Error(m.nm_error_undo());
              if (!customWords.some((w) => w.word === entry.word)) {
                customWords = [...customWords, { id: res.id, word: entry.word, category: entry.category, enabled: true, guildId: null }];
              }
              return true;
            }, { successMessage: m.nm_word_restored({ word: entry.word }) });
          }
        });

        return true;
      },
      {}
    );
  }

  async function handleToggle(entry: BannedWordEntry) {
    const newEnabled = !entry.enabled;
    await wordAction.run(
      async () => {
        const ok = await toggleBannedWord(entry.id, newEnabled);
        if (!ok) throw new Error('Erreur');
        customWords = customWords.map((w) => w.id === entry.id ? { ...w, enabled: newEnabled } : w);
        return true;
      },
      {}
    );
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); addWord(); }
  }

  function getCat(key: string): CategoryMeta {
    return CATEGORIES[key] ?? CATEGORIES.custom;
  }

  async function addWhitelistItem() {
    const trimmed = newWhitelistItem.trim().toLowerCase();
    if (!trimmed) return;
    if (whitelist.includes(trimmed)) {
      exceptionAction.setError(m.nm_nick_exists());
      return;
    }

    const updatedWhitelist = [...whitelist, trimmed];
    await exceptionAction.run(
      async () => {
        const ok = await updateNicknameModerationConfig({ whitelist: updatedWhitelist });
        if (!ok) throw new Error(m.nm_error_api());
        whitelist = updatedWhitelist;
        newWhitelistItem = '';
        return true;
      },
      { successMessage: m.nm_nick_added({ item: trimmed }) }
    );
  }

  async function removeWhitelistItem(item: string) {
    const updatedWhitelist = whitelist.filter((w) => w !== item);
    await exceptionAction.run(
      async () => {
        const ok = await updateNicknameModerationConfig({ whitelist: updatedWhitelist });
        if (!ok) throw new Error(m.nm_error_api());
        
        const previousWhitelist = whitelist;
        whitelist = updatedWhitelist;

        toast.success(m.nm_nick_removed({ item }), 6000, {
          label: m.nm_undo(),
          onClick: async () => {
            await exceptionAction.run(async () => {
              const okUndo = await updateNicknameModerationConfig({ whitelist: previousWhitelist });
              if (!okUndo) throw new Error(m.nm_error_undo());
              whitelist = previousWhitelist;
              return true;
            }, { successMessage: m.nm_nick_restored({ item }) });
          }
        });

        return true;
      },
      {}
    );
  }

  async function addBypassItem() {
    const trimmed = newBypassItem.trim();
    if (!trimmed) return;
    // Le menu se vide aussitot : il sert a choisir le membre suivant.
    newBypassItem = '';
    if (bypass.includes(trimmed)) {
      exceptionAction.setError(m.nm_bypass_exists());
      return;
    }

    if (!/^\d{17,20}$/.test(trimmed)) {
      exceptionAction.setError(m.nm_bypass_invalid());
      return;
    }

    const updatedBypass = [...bypass, trimmed];
    await exceptionAction.run(
      async () => {
        const ok = await updateNicknameModerationConfig({ bypass: updatedBypass });
        if (!ok) throw new Error(m.nm_error_api());
        bypass = updatedBypass;
        return true;
      },
      { successMessage: m.nm_bypass_added({ id: trimmed }) }
    );
  }

  async function removeBypassItem(item: string) {
    const updatedBypass = bypass.filter((b) => b !== item);
    await exceptionAction.run(
      async () => {
        const ok = await updateNicknameModerationConfig({ bypass: updatedBypass });
        if (!ok) throw new Error(m.nm_error_api());
        
        const previousBypass = bypass;
        bypass = updatedBypass;

        toast.success(m.nm_bypass_removed({ id: item }), 6000, {
          label: m.nm_undo(),
          onClick: async () => {
            await exceptionAction.run(async () => {
              const okUndo = await updateNicknameModerationConfig({ bypass: previousBypass });
              if (!okUndo) throw new Error(m.nm_error_undo());
              bypass = previousBypass;
              return true;
            }, { successMessage: m.nm_bypass_restored({ id: item }) });
          }
        });

        return true;
      },
      {}
    );
  }

  function handleWhitelistKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); addWhitelistItem(); }
  }

</script>

<ModulePage
  title={m.nm_page_title()}
  description={m.nm_page_desc()}
  icon="filter"
  featureKey="nickname_moderation"
>
  <!-- Onglet de Filtres rendu comme une page a part : sans la barre de Filtres,
       on perdait le chemin du retour. -->
  <Tabs
    label={m.am_page_title()}
    tabs={pageTabItems('/security/filters')}
    active="nicknames"
    onchange={(id) => gotoTab('/security/filters', id, 'bot')}
  />

  <InlineFeedback state={saveToggleAction} />

  {#if loading}
    <div class="flex flex-col gap-6 animate-pulse">
      {#each [1, 2] as _}
        <div class="h-32 rounded-xl bg-surface-container-low/60"></div>
      {/each}
    </div>
    <div class="flex justify-center mt-4">
      <LoadingHint context="config" />
    </div>
  {:else if loadError}
    <div class="rounded-xl bg-error/10 border border-error/20 p-6 text-on-error-container text-sm font-semibold flex items-center gap-2">
      <Papicon icon="alert-triangle" size={18} />
      <span>{loadError}</span>
    </div>
  {:else}
    <div class="flex flex-col gap-8">
      {#if moduleActive && !enabled}
        <Callout variant="warning" title={m.nm_paused_title()}>
          {m.nm_paused_desc()}
          {#snippet actions()}
            <Button variant="primary" size="sm" icon="power" loading={saveToggleAction.state.loading} onclick={resumeModule}>
              {m.nm_paused_action()}
            </Button>
          {/snippet}
        </Callout>
      {/if}

      <!-- ============================================================ -->
      <!-- Section 1 - Ce que le bot verifie                               -->
    <!-- ============================================================ -->
    <section class="bg-surface-container-low/40 rounded-xl border border-outline-variant/30 p-8 flex flex-col gap-6">
      <div class="flex items-start justify-between gap-6">
        <div class="flex flex-col gap-1">
          <h2 class="text-base font-semibold tracking-tight text-on-surface">{m.nm_activation()}</h2>
          <p class="text-sm text-on-surface-variant">
            {m.nm_activation_desc_1()}
            <code class="font-mono text-primary dark:text-blue-300 bg-primary/10 dark:bg-blue-500/15 px-1.5 py-0.5 rounded-lg text-xs">{m.nm_safe_nickname({}, { locale: botLocale })}</code>.
            <br />
            {m.nm_activation_desc_2()} <code class="font-mono text-primary bg-primary/10 px-1.5 py-0.5 rounded-lg text-xs">/rescan pseudo rescan</code>
          </p>
        </div>
      </div>

      <div class="p-4 rounded-lg bg-surface-container/30 border border-outline-variant/20 flex flex-col gap-5">
        <!-- Deux questions distinctes : quand le bot regarde, et ce qu'il refuse.
             En liste plate, on ne voyait pas que couper un groupe entier eteint
             le module sans eteindre son interrupteur principal. -->
        <div class="flex flex-col gap-2">
          <p class="text-body-sm font-medium text-on-surface-variant">{m.nm_group_when()}</p>
          <div class="flex items-center justify-between gap-4 py-1.5 px-2 rounded-xl hover:bg-surface-container-high/30 transition-colors">
            <span class="text-sm text-on-surface-variant">{m.nm_watch_join()}</span>
            <ToggleSwitch checked={onJoin} onToggle={(value) => saveGranularToggle('onJoin', value)} disabled={saveToggleAction.state.loading} />
          </div>
          <div class="flex items-center justify-between gap-4 py-1.5 px-2 rounded-xl hover:bg-surface-container-high/30 transition-colors">
            <span class="text-sm text-on-surface-variant">{m.nm_watch_update()}</span>
            <ToggleSwitch checked={onUpdate} onToggle={(value) => saveGranularToggle('onUpdate', value)} disabled={saveToggleAction.state.loading} />
          </div>
          {#if enabled && !onJoin && !onUpdate}
            <p class="text-xs text-tertiary flex items-start gap-2 px-2">
              <Papicon icon="alert-triangle" size={14} class="shrink-0 mt-0.5" />
              {m.nm_warn_never()}
            </p>
          {/if}
        </div>

        <div class="flex flex-col gap-2">
          <p class="text-body-sm font-medium text-on-surface-variant">{m.nm_group_what()}</p>
          <div class="flex items-center justify-between gap-4 py-1.5 px-2 rounded-xl hover:bg-surface-container-high/30 transition-colors">
            <span class="text-sm text-on-surface-variant">{m.nm_watch_invisible()}</span>
            <ToggleSwitch checked={checkInvisible} onToggle={(value) => saveGranularToggle('checkInvisible', value)} disabled={saveToggleAction.state.loading} />
          </div>
          <div class="flex items-center justify-between gap-4 py-1.5 px-2 rounded-xl hover:bg-surface-container-high/30 transition-colors">
            <span class="text-sm text-on-surface-variant">{m.nm_watch_global()}</span>
            <ToggleSwitch checked={checkGlobal} onToggle={(value) => saveGranularToggle('checkGlobal', value)} disabled={saveToggleAction.state.loading} />
          </div>
          {#if checkGlobal}
            <div class="ml-4 pl-3 border-l border-outline-variant/30 flex flex-col">
              {#each globalCategories as [key, meta] (key)}
                <div class="flex items-center justify-between gap-4 py-1.5 px-2 rounded-xl hover:bg-surface-container-high/30 transition-colors">
                  <span class="text-sm text-on-surface-variant">{meta.label}</span>
                  <ToggleSwitch
                    size="sm"
                    checked={!disabledCategories.includes(key)}
                    onToggle={(value) => toggleCategory(key, value)}
                    disabled={saveToggleAction.state.loading}
                    ariaLabel={meta.label}
                  />
                </div>
              {/each}
            </div>
          {/if}
          <div class="flex items-center justify-between gap-4 py-1.5 px-2 rounded-xl hover:bg-surface-container-high/30 transition-colors">
            <span class="text-sm text-on-surface-variant">{m.nm_watch_custom()}</span>
            <ToggleSwitch checked={checkCustom} onToggle={(value) => saveGranularToggle('checkCustom', value)} disabled={saveToggleAction.state.loading} />
          </div>
          {#if enabled && !checkInvisible && globalListIdle && !checkCustom}
            <p class="text-xs text-tertiary flex items-start gap-2 px-2">
              <Papicon icon="alert-triangle" size={14} class="shrink-0 mt-0.5" />
              {m.nm_warn_nothing()}
            </p>
          {/if}
        </div>

        <div class="flex items-center justify-between gap-4 py-3 px-2 rounded-xl hover:bg-surface-container-high/30 transition-colors border-t border-outline-variant/10">
          <div class="flex flex-col gap-0.5">
            <span class="text-sm font-semibold text-on-surface">{m.nm_discord_automod()}</span>
            <span class="text-xs text-on-surface-variant">{m.nm_discord_automod_desc()}</span>
          </div>
          <ToggleSwitch checked={discordAutoModSync} onToggle={(value) => saveGranularToggle('discordAutoModSync', value)} disabled={saveToggleAction.state.loading} />
        </div>

        <p class="text-xs text-on-surface-variant italic mt-1">
          {m.nm_owner_limitation()}
        </p>
      </div>
    </section>

    <NicknameScanPanel onRenamed={() => (historyVersion += 1)} />

    <!-- ============================================================ -->
    <!-- Section 2 - Mots bannis                                       -->
    <!-- ============================================================ -->
    <section class="bg-surface-container-low/40 rounded-xl border border-outline-variant/30 p-8 flex flex-col gap-6">
      <div class="flex flex-col gap-1">
        <h2 class="text-base font-semibold tracking-tight text-on-surface">{m.nm_banned_words()}</h2>
        <p class="text-sm text-on-surface-variant">
          {m.nm_banned_words_desc_1()} <strong>{m.nm_banned_words_global()}</strong> {m.nm_banned_words_desc_2()}
          <strong>{m.nm_banned_words_custom()}</strong> {m.nm_banned_words_desc_3()}
          {m.nm_disguise_note()}
        </p>
      </div>

      <Tabs
        label={m.nm_page_title()}
        tabs={pageTabItems('/security/filters/nicknames').map((item) => ({
          ...item,
          badge: item.id === 'custom' ? customWords.length : globalWords.length,
        }))}
        active={activeTab}
        onchange={(id) => gotoTab('/security/filters/nicknames', id, 'custom')}
      />

      <!-- L'interrupteur qui commande la liste est deux sections plus haut : le
           bandeau le ramene ici plutot que d'obliger a remonter. -->
      {#if activeTab === 'custom' ? !checkCustom : !checkGlobal}
        <div class="p-4 rounded-lg bg-tertiary/10 border border-tertiary/20 flex items-center gap-3">
          <span class="text-tertiary shrink-0"><Papicon icon="alert-triangle" size={20} /></span>
          <p class="text-sm text-on-surface flex-1">
            <strong class="text-tertiary">{m.nm_inactive()}</strong>
            {activeTab === 'custom' ? m.nm_custom_disabled() : m.nm_global_disabled()}
          </p>
          <button
            type="button"
            onclick={() => saveGranularToggle(activeTab === 'custom' ? 'checkCustom' : 'checkGlobal', true)}
            disabled={saveToggleAction.state.loading}
            class="shrink-0 px-4 py-2 rounded-lg text-xs font-bold bg-tertiary/20 text-tertiary hover:bg-tertiary/30 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {m.nm_enable_it()}
          </button>
        </div>
      {/if}

      {#if activeTab === 'custom'}

        <!-- Formulaire d'ajout -->
        <div class="flex gap-3 items-start flex-wrap">
          <div class="flex-1 min-w-[200px] relative">
            <input aria-label={m.nm_word_placeholder()}
              id="banned-word-input"
              type="text"
              bind:value={newWord}
              onkeydown={handleKeydown}
              maxlength={100}
              placeholder={m.nm_word_placeholder()}
              class="w-full bg-surface-container/60 border border-field-border rounded-lg px-5 py-3.5 text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary/60 focus:ring-1 focus:ring-primary/20 transition-all"
            />
          </div>
          <select aria-label={m.nm_col_category()}
            bind:value={newCategory}
            class="bg-surface-container/60 border border-field-border rounded-lg px-4 py-3.5 text-sm text-on-surface focus:outline-none focus:border-primary/60 transition-all"
          >
            {#each Object.entries(CATEGORIES) as [key, meta]}
              <option value={key}>{meta.label}</option>
            {/each}
          </select>
          <button
            onclick={addWord}
            disabled={wordAction.state.loading}
            use:explainDisabled={(!newWord.trim()) ? m.common_reason_fill_field() : ''}
            class="btn btn-primary"
          >
            <Papicon icon="plus" size={16} />
            {m.nm_add()}
          </button>
        </div>

        <InlineFeedback state={wordAction} />

        <!-- Liste des mots personnalisés -->
        {#if customWords.length > 0}
          <div class="section-card-flush">
            <div class="overflow-x-auto">
            <table aria-label={m.a11y_tbl_custom_words()} class="data-table">
              <thead>
                <tr>
                  <th scope="col">{m.nm_col_word()}</th>
                  <th scope="col">{m.nm_col_category()}</th>
                  <th scope="col" class="text-center">{m.nm_col_active()}</th>
                  <td></td>
                </tr>
              </thead>
              <tbody>
                {#each customWords as entry (entry.id)}
                  {@const cat = getCat(entry.category)}
                  <tr class={entry.enabled ? '' : 'opacity-80'}>
                    <td class="font-mono font-semibold text-on-surface">{entry.word}</td>
                    <td>
                      <span class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border {cat.bg} {cat.color}">
                        {cat.label}
                      </span>
                    </td>
                    <td class="text-center">
                      <ToggleSwitch checked={entry.enabled} onToggle={() => handleToggle(entry)} disabled={wordAction.state.loading} />
                    </td>
                    <td class="text-right">
                      <button
                        onclick={() => handleDelete(entry)}
                        disabled={wordAction.state.loading}
                        aria-label={m.nm_delete_word({ word: entry.word })}
                        class="p-2 rounded-xl text-on-surface-variant hover:text-error hover:bg-error/10 transition-all disabled:opacity-30 cursor-pointer"
                      >
                        <Papicon icon="trash" size={15} />
                      </button>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
            </div>
          </div>
          <p class="text-xs text-on-surface-variant text-right font-sans">{m.nm_custom_count({ count: customWords.length })}</p>
        {:else}
          <div class="flex flex-col items-center gap-3 py-10 text-on-surface-variant">
            <Papicon icon="filter" size={36} class="opacity-20" />
            <p class="text-sm font-semibold">{m.nm_no_custom_word()}</p>
            <p class="text-xs">{m.nm_global_still_active()}</p>
          </div>
        {/if}

      {:else}
        <!-- Liste globale (read-only) -->
        {#if globalWords.length > 0}
          <div class="section-card-flush">
            <div class="bg-surface-container/30 px-5 py-3 flex items-center gap-2 text-xs text-on-surface-variant border-b border-outline-variant/10">
              <Papicon icon="lock" size={12} />
              <span>{m.nm_global_readonly()}</span>
            </div>
            <div class="overflow-x-auto">
            <table aria-label={m.a11y_tbl_global_words()} class="data-table">
              <thead>
                <tr>
                  <th scope="col">{m.nm_col_word()}</th>
                  <th scope="col">{m.nm_col_category()}</th>
                  <th scope="col" class="text-center">{m.nm_col_active()}</th>
                </tr>
              </thead>
              <tbody>
                {#each globalWords as entry (entry.id)}
                  {@const cat = getCat(entry.category)}
                  {@const applied = isGlobalWordApplied(entry)}
                  <tr class={applied ? '' : 'opacity-80'}>
                    <td class="font-mono font-semibold text-on-surface">{entry.word}</td>
                    <td>
                      <span class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border {cat.bg} {cat.color}">
                        {cat.label}
                      </span>
                    </td>
                    <td class="text-center">
                      <span class="inline-flex items-center gap-1.5 text-xs font-bold {applied ? 'text-primary' : 'text-on-surface-variant'}">
                        <span class="w-2 h-2 rounded-full {applied ? 'bg-primary' : 'bg-on-surface-variant/20'}"></span>
                        {applied ? m.nm_active() : m.nm_inactive()}
                      </span>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
            </div>
          </div>
          <p class="text-xs text-on-surface-variant text-right font-sans">{m.nm_global_count({ count: globalWords.length })}</p>
        {:else}
          <div class="flex flex-col items-center gap-3 py-10 text-on-surface-variant">
            <Papicon icon="filter" size={36} class="opacity-20" />
            <p class="text-sm font-semibold">{m.nm_no_global_word()}</p>
          </div>
        {/if}
      {/if}
    </section>

    <!-- ============================================================ -->
    <!-- Section 3 - Exceptions (Pseudos & Membres autorisés)          -->
    <!-- ============================================================ -->
    <section class="bg-surface-container-low/40 rounded-xl border border-outline-variant/30 p-8 flex flex-col gap-6">
      <div class="flex flex-col gap-1">
        <h2 class="text-base font-semibold tracking-tight text-on-surface">{m.nm_exceptions()}</h2>
        <p class="text-sm text-on-surface-variant">
          {m.nm_exceptions_desc()}
        </p>
      </div>

      <InlineFeedback state={exceptionAction} />

      <div class="grid grid-cols-1 md:grid-cols-2 gap-8">
        <!-- Pseudos autorisés -->
        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1">
            <h3 class="text-sm font-bold text-on-surface">{m.nm_allowed_nicks()}</h3>
            <p class="text-xs text-on-surface-variant">
              {m.nm_allowed_nicks_desc()}
            </p>
          </div>

          <div class="flex gap-2">
            <input aria-label={m.nm_nick_placeholder()}
              type="text"
              bind:value={newWhitelistItem}
              onkeydown={handleWhitelistKeydown}
              placeholder={m.nm_nick_placeholder()}
              class="flex-1 min-w-0 bg-surface-container/60 border border-field-border rounded-lg px-4 py-3 text-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary/60 transition-all"
            />
            <button
              onclick={addWhitelistItem}
              disabled={exceptionAction.state.loading}
              use:explainDisabled={(!newWhitelistItem.trim()) ? m.common_reason_fill_field() : ''}
              class="btn btn-primary shrink-0"
            >
              {m.nm_add()}
            </button>
          </div>

          {#if whitelist.length > 0}
            <div class="flex flex-wrap gap-2 p-4 rounded-lg bg-surface-container/20 border border-outline-variant/10">
              {#each whitelist as item}
                <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-primary/10 text-primary border border-primary/20">
                  {item}
                  <button
                    onclick={() => removeWhitelistItem(item)}
                    disabled={exceptionAction.state.loading}
                    aria-label={m.nm_remove_item({ item })}
                    class="text-primary hover:text-error transition-colors focus:outline-none"
                  >
                    <Papicon icon="x" size={12} />
                  </button>
                </span>
              {/each}
            </div>
          {:else}
            <div class="p-6 rounded-lg bg-surface-container/10 border border-dashed border-outline-variant/20 text-center text-xs text-on-surface-variant">
              {m.nm_no_allowed_nick()}
            </div>
          {/if}
        </div>

        <!-- Membres exemptés -->
        <div class="flex flex-col gap-4">
          <div class="flex flex-col gap-1">
            <h3 class="text-sm font-bold text-on-surface">{m.nm_bypass_members()}</h3>
            <p class="text-xs text-on-surface-variant">
              {m.nm_bypass_members_desc()}
            </p>
          </div>

          <MemberSearchSelect
            id="nm-bypass-member"
            bind:value={newBypassItem}
            placeholder={m.nm_bypass_placeholder()}
            disabled={exceptionAction.state.loading}
          />

          {#if bypass.length > 0}
            <div class="flex flex-wrap gap-2 p-4 rounded-lg bg-surface-container/20 border border-outline-variant/10">
              {#each bypass as item}
                <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-secondary/10 text-on-secondary-container border border-secondary/20">
                  <UserDisplay
                    userId={item}
                    name={bypassMembers[item]?.displayName || bypassMembers[item]?.username || null}
                    avatarUrl={bypassMembers[item]?.avatarUrl ?? null}
                    size="xs"
                  />
                  <button
                    onclick={() => removeBypassItem(item)}
                    disabled={exceptionAction.state.loading}
                    aria-label={m.nm_remove_bypass({ item })}
                    class="text-on-secondary-container hover:text-error transition-colors focus:outline-none"
                  >
                    <Papicon icon="x" size={12} />
                  </button>
                </span>
              {/each}
            </div>
          {:else}
            <div class="p-6 rounded-lg bg-surface-container/10 border border-dashed border-outline-variant/20 text-center text-xs text-on-surface-variant">
              {m.nm_no_bypass()}
            </div>
          {/if}
        </div>
      </div>
    </section>

    <NicknameRenameHistory
      version={historyVersion}
      onRestored={() => {
        historyVersion += 1;
        void loadData(false);
      }}
    />
    </div>
  {/if}
</ModulePage>
