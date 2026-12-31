<script lang="ts">
  import AiAssist from '../lib/components/AiAssist.svelte';
  import ChannelSelect from '../lib/components/ChannelSelect.svelte';
  import '../lib/styles/inbox.css';
  import { Button, Menu, Segmented, Tabs, type MenuItem } from '../lib/components/ui';
  import { formatRelative } from '../lib/components/staff/format';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { gotoTab } from '../lib/tabRouting';
  import { onMount } from 'svelte';
  import { dashboardFetch } from '../lib/api';
  import { authStore } from '../lib/stores/auth.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { memberCaseModal } from '../lib/stores/memberCaseModal.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { useUnsavedChanges } from '../lib/useUnsavedChanges.svelte';
  import type { Sanction } from '../lib/sanctions/filterSort';
  import { activeTemporary } from '../lib/sanctions/overview';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import { m, dateLocale } from '../lib/i18n';

  // ── Types ──────────────────────────────────────────────────────────────────
  type Outcome = 'PENDING' | 'UPHELD' | 'ARCHIVED' | 'DELETED' | 'LOCKED';

  interface AppealItem {
    id: string;
    sanctionId: string | null;
    sanctionType: string;
    sanctionReason: string;
    sanctionCreatedAt: string;
    moderatorTag: string | null;
    memberStatement: string | null;
    outcome: Outcome;
    outcomeNote: string | null;
    decidedByTag: string | null;
  }
  interface Appeal {
    id: string; userId: string; userTag: string | null; avatar: string | null;
    data: Record<string, unknown>; status: string; banReason: string | null;
    infoRequest: string | null; infoResponse: string | null;
    decidedByTag: string | null; decisionReason: string | null; decidedAt: string | null;
    dmDelivered: boolean; createdAt: string;
    messages?: Array<{ author: string; authorTag?: string | null; content: string; createdAt: string }> | null;
    sanctions?: AppealItem[] | null;
  }
  interface AppealDetail {
    appeal: Appeal;
    sanctions: { id: string; type: string; status: string; reason: string; createdAt: string; moderatorTag: string | null; archivedAt: string | null; appealable: boolean }[];
    previousAppeals: { id: string; status: string; createdAt: string; decidedAt: string | null; decisionReason: string | null }[];
  }
  interface AppealConfig {
    enabled: boolean; formId: string | null; staffChannelId: string | null;
    inviteChannelId: string | null; cooldownDays: number;
    welcomeText: string | null; acceptMessage: string | null; denyMessage: string | null;
    notifyOnBanDM?: boolean;
    appealVerification: boolean;
    appealSaveIp: boolean;
    appealSaveDevice: boolean;
    appealVerificationLevel: string;
    appealableTypes: string[];
    maxSanctionsPerAppeal: number;
    appealWindowDays: number | null;
    cooldownByType: Record<string, number> | null;
    formIdByType: Record<string, string> | null;
    notifyOnSanctionDM: boolean;
    excludeIssuingModerator: boolean;
    notifyIssuingModerator: boolean;
    form?: { id: string; name: string } | null;
  }

  /** Ordre d'affichage des types, aligné sur le service côté bot. */
  const SANCTION_TYPES = ['WARN', 'TIMEOUT', 'KICK', 'SOFTBAN', 'TEMP_BAN', 'BAN'] as const;
  interface BlacklistEntry { id: string; userId: string; reason: string | null; addedByTag: string | null; createdAt: string; }

  // ── State ──────────────────────────────────────────────────────────────────
  let tab = $state<'inbox' | 'config' | 'blacklist'>('inbox');
  let view = $state<'queue' | 'history'>('queue');
  let pane = $state<'list' | 'conv' | 'info'>('list');
  let appeals = $state<Appeal[]>([]);
  let loading = $state(true);
  let detail = $state<AppealDetail | null>(null);

  const appealNames = (d: AppealDetail) => [
    d.appeal.userTag ?? '',
    ...d.sanctions.map((s) => s.moderatorTag ?? ''),
    ...(d.appeal.messages ?? []).map((msg) => msg.authorTag ?? ''),
  ];
  const appealText = (d: AppealDetail) => [
    `Appel de ${d.appeal.userTag ?? 'membre'}`,
    ...Object.entries(d.appeal.data || {}).map(([key, value]) => `${key.replace(/^appeal_/, '')} : ${Array.isArray(value) ? value.join(', ') : String(value)}`),
    ...(d.appeal.messages ?? []).map((msg) => `${msg.author === 'staff' ? 'Staff' : 'Membre'} : ${msg.content}`),
    'Sanctions :',
    ...d.sanctions.map((s) => `- ${s.type} du ${s.createdAt.slice(0, 10)} : ${s.reason}`),
    ...d.previousAppeals.map((a) => `Appel précédent du ${a.createdAt.slice(0, 10)} : ${a.status}`),
  ].join('\n');
  let detailLoading = $state(false);
  let actionReason = $state('');
  let actionInProgress = $state(false);
  let config = $state<AppealConfig | null>(null);
  /** Derniere configuration connue du serveur : la barre d'enregistrement compare a elle. */
  let savedConfig = $state<AppealConfig | null>(null);
  let configSaving = $state(false);

  function snapshot(value: AppealConfig | null): AppealConfig | null {
    return value ? structuredClone($state.snapshot(value)) as AppealConfig : null;
  }

  useUnsavedChanges({
    id: 'ban-appeals',
    get label() { return m.nav_ban_appeals(); },
    getConfig: () => config,
    getSaved: () => savedConfig,
    onSave: () => saveConfig(),
    onReset: () => { config = snapshot(savedConfig); },
  });
  let forms = $state<{ id: string; name: string }[]>([]);
  let blacklist = $state<BlacklistEntry[]>([]);
  let staffServerChannels = $state<{ id: string; name: string }[]>([]);
  let staffServerName = $state<string | null>(null);

  const channels = $derived((dashboardStore.state.discordChannels ?? []) as { id: string; name: string; type?: string }[]);
  const textChannels = $derived(channels.filter(c => c.type === undefined || c.type === 'text' || c.type === 'announcement'));
  // Avec un serveur staff lié, les salons des deux serveurs se rangent chacun sous leur nom.
  const staffChannelChoices = $derived(
    staffServerChannels.length === 0
      ? textChannels
      : [...textChannels.map((c) => ({ ...c, parentId: 'here' })), ...staffServerChannels.map((c) => ({ ...c, parentId: 'staff' }))],
  );
  const staffChannelGroups = $derived(
    staffServerChannels.length === 0
      ? undefined
      : [
          { id: 'here', name: m.ba_this_server() },
          { id: 'staff', name: staffServerName ? m.ba_linked_staff_server_named({ name: staffServerName }) : m.ba_linked_staff_server() },
        ],
  );
  const queue = $derived(appeals.filter(a => a.status === 'PENDING' || a.status === 'NEEDS_INFO'));
  const history = $derived(appeals.filter(a => a.status !== 'PENDING' && a.status !== 'NEEDS_INFO'));
  const list = $derived(view === 'queue' ? queue : history);
  const publicUrl = $derived(`${window.location.origin}/appeal/${authStore.selectedGuildId}`);
  // Meme garde que l'onglet Configuration de Sanctions.svelte.
  const canManageSanctionSettings = $derived(
    !!dashboardStore.state.featureAccess?.settings?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  // Verdict choisi (mais pas encore appliqué) pour chaque sanction contestée.
  let itemOutcomes = $state<Record<string, Outcome>>({});
  let itemInProgress = $state<string | null>(null);
  let moderatorStats = $state<{ moderatorUserId: string; moderatorTag: string | null; contested: number; overturned: number; upheld: number; pending: number; overturnRate: number }[]>([]);

  const TYPE_LABELS: Record<string, string> = $derived({
    WARN: m.ba_type_warn(),
    KICK: m.ba_type_kick(),
    TIMEOUT: m.ba_type_timeout(),
    TEMP_BAN: m.ba_type_temp_ban(),
    BAN: m.ba_type_ban(),
    SOFTBAN: m.ba_type_softban(),
  });

  const OUTCOME_META: Record<Outcome, { label: string; classes: string; icon: string }> = $derived({
    PENDING: { label: m.ba_outcome_pending(), classes: 'bg-warning/10 text-on-warning-container border-warning/30', icon: 'clock' },
    UPHELD: { label: m.ba_outcome_upheld(), classes: 'bg-surface-container text-on-surface-variant border-outline-variant/30', icon: 'gavel' },
    ARCHIVED: { label: m.ba_outcome_archived(), classes: 'bg-success/10 text-on-success-container border-success/30', icon: 'inbox' },
    DELETED: { label: m.ba_outcome_deleted(), classes: 'bg-error/10 text-on-error-container border-error/30', icon: 'trash' },
    LOCKED: { label: m.ba_outcome_locked(), classes: 'bg-rose-900/20 text-error border-rose-900/40', icon: 'lock' },
  });

  const STATUS_META: Record<string, { label: string; classes: string }> = $derived({
    PENDING: { label: m.ba_status_pending(), classes: 'bg-warning/10 text-on-warning-container border-warning/30' },
    NEEDS_INFO: { label: m.ba_status_needs_info(), classes: 'bg-blue-500/10 text-on-info-container border-blue-500/30' },
    ACCEPTED: { label: m.ba_status_accepted(), classes: 'bg-success/10 text-on-success-container border-success/30' },
    DENIED: { label: m.ba_status_denied(), classes: 'bg-error/10 text-on-error-container border-error/30' },
    DENIED_PERMANENT: { label: m.ba_status_denied_permanent(), classes: 'bg-rose-900/20 text-error border-rose-900/40' },
  });

  // ── API ────────────────────────────────────────────────────────────────────

  async function loadAppeals() {
    loading = true;
    try {
      const res = await dashboardFetch('/appeals');
      if (res.ok) appeals = (await res.json()).appeals ?? [];
    } catch { /* ignore */ }
    loading = false;
  }
  async function loadConfig() {
    try {
      const [cfgRes, formsRes, staffServerRes] = await Promise.all([
        dashboardFetch(`/appeals/config`),
        dashboardFetch(`/custom-forms`),
        dashboardFetch(`/staff-server/channels`),
      ]);
      if (cfgRes.ok) {
        const fetched = (await cfgRes.json()).config;
        config = fetched ? {
          ...fetched,
          appealVerification: fetched.appealVerification ?? false,
          appealSaveIp: fetched.appealSaveIp ?? true,
          appealSaveDevice: fetched.appealSaveDevice ?? true,
          appealVerificationLevel: fetched.appealVerificationLevel ?? 'HIGH',
          appealableTypes: fetched.appealableTypes?.length ? fetched.appealableTypes : ['BAN'],
          maxSanctionsPerAppeal: fetched.maxSanctionsPerAppeal ?? 3,
          appealWindowDays: fetched.appealWindowDays ?? null,
          cooldownByType: fetched.cooldownByType ?? null,
          formIdByType: fetched.formIdByType ?? null,
          notifyOnSanctionDM: fetched.notifyOnSanctionDM ?? false,
          excludeIssuingModerator: fetched.excludeIssuingModerator ?? true,
          notifyIssuingModerator: fetched.notifyIssuingModerator ?? true,
        } : {
          enabled: false, formId: null, staffChannelId: null, inviteChannelId: null,
          cooldownDays: 30, welcomeText: null, acceptMessage: null, denyMessage: null, notifyOnBanDM: false,
          appealVerification: false, appealSaveIp: true, appealSaveDevice: true, appealVerificationLevel: 'HIGH',
          appealableTypes: ['BAN'], maxSanctionsPerAppeal: 3, appealWindowDays: null,
          cooldownByType: null, formIdByType: null, notifyOnSanctionDM: false,
          excludeIssuingModerator: true, notifyIssuingModerator: true,
        };
        savedConfig = snapshot(config);
      }
      if (formsRes.ok) forms = ((await formsRes.json()).forms ?? []).map((f: { id: string; name: string }) => ({ id: f.id, name: f.name }));
      if (staffServerRes.ok) {
        const data = await staffServerRes.json();
        staffServerChannels = data.channels ?? [];
        staffServerName = data.staffGuildName ?? null;
      }
    } catch { /* ignore */ }
  }

  async function loadBlacklist() {
    try {
      const res = await dashboardFetch(`/appeals/blacklist`);
      if (res.ok) blacklist = (await res.json()).entries ?? [];
    } catch { /* ignore */ }
  }

  async function openDetail(appealId: string) {
    pane = 'conv';
    if (detail?.appeal.id === appealId) return;
    detail = null;
    detailLoading = true;
    actionReason = '';
    try {
      const res = await dashboardFetch(`/appeals/${appealId}`);
      if (res.ok) {
        detail = await res.json();
        // Un verdict déjà rendu reste sélectionné ; sinon on part de « maintenue »,
        // le choix qui ne modifie rien.
        itemOutcomes = Object.fromEntries(
          (detail?.appeal.sanctions ?? []).map((item) => [item.id, item.outcome === 'PENDING' ? 'UPHELD' : item.outcome])
        ) as Record<string, Outcome>;
      }
    } catch { /* ignore */ }
    detailLoading = false;
  }

  /** Applique immédiatement le verdict d'une sanction, sans clore l'appel. */
  async function applyItemOutcome(item: AppealItem) {
    if (!detail) return;
    const outcome = itemOutcomes[item.id] ?? 'UPHELD';
    if (outcome === 'DELETED' && !(await confirmDialog.ask({
      title: m.ba_item_delete_title(),
      description: m.ba_item_delete_desc(),
      confirmLabel: m.ba_item_delete_confirm(),
      variant: 'danger',
    }))) return;

    itemInProgress = item.id;
    try {
      const res = await dashboardFetch(`/appeals/${detail.appeal.id}/items/${item.id}`, {
        method: 'POST',
        body: JSON.stringify({ outcome, note: actionReason.trim() || undefined }),
      });
      if (res.ok) {
        toast.success(m.ba_item_applied());
        const appealId = detail.appeal.id;
        detail = null;
        await openDetail(appealId);
      } else {
        toast.error((await res.json()).error || m.ba_error());
      }
    } catch { toast.error(m.ba_error_network()); }
    itemInProgress = null;
  }

  async function loadModeratorStats() {
    try {
      const res = await dashboardFetch(`/appeals/moderator-stats`);
      if (res.ok) moderatorStats = (await res.json()).stats ?? [];
    } catch { /* ignore */ }
  }

  function toggleAppealableType(type: string, enabled: boolean) {
    if (!config) return;
    const set = new Set(config.appealableTypes);
    if (enabled) set.add(type); else set.delete(type);
    config.appealableTypes = SANCTION_TYPES.filter((t) => set.has(t));
  }

  function setTypeCooldown(type: string, raw: string) {
    if (!config) return;
    const next = { ...(config.cooldownByType ?? {}) };
    const parsed = Number(raw);
    if (raw === '' || !Number.isFinite(parsed) || parsed < 0) delete next[type];
    else next[type] = Math.min(365, Math.round(parsed));
    config.cooldownByType = Object.keys(next).length > 0 ? next : null;
  }

  function setTypeForm(type: string, formId: string) {
    if (!config) return;
    const next = { ...(config.formIdByType ?? {}) };
    if (!formId) delete next[type];
    else next[type] = formId;
    config.formIdByType = Object.keys(next).length > 0 ? next : null;
  }

  async function decide(decision: 'ACCEPTED' | 'DENIED' | 'DENIED_PERMANENT') {
    if (!detail) return;
    if (decision !== 'ACCEPTED' && !actionReason.trim()) {
      toast.error(m.ba_reason_required());
      return;
    }
    if (decision === 'DENIED_PERMANENT' && !(await confirmDialog.ask({ title: m.ba_permanent_title(), description: m.ba_permanent_desc(), confirmLabel: m.ba_permanent_confirm(), variant: 'danger' }))) return;
    actionInProgress = true;
    try {
      const res = await dashboardFetch(`/appeals/${detail.appeal.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reason: actionReason.trim() || undefined,
          outcomes: itemOutcomes,
        }),
      });
      if (res.ok) {
        toast.success(decision === 'ACCEPTED' ? m.ba_accepted_toast() : m.ba_denied_toast());
        detail = null;
        pane = 'list';
        await loadAppeals();
      } else {
        toast.error((await res.json()).error || m.ba_error());
      }
    } catch { toast.error(m.ba_error_network()); }
    actionInProgress = false;
  }

  async function requestInfo() {
    if (!detail || !actionReason.trim()) {
      toast.error(m.ba_ask_question());
      return;
    }
    actionInProgress = true;
    try {
      const res = await dashboardFetch(`/appeals/${detail.appeal.id}/request-info`, {
        method: 'POST',
        body: JSON.stringify({ question: actionReason.trim() }),
      });
      if (res.ok) {
        toast.success(m.ba_info_sent());
        detail = null;
        pane = 'list';
        await loadAppeals();
      } else {
        toast.error((await res.json()).error || m.ba_error());
      }
    } catch { toast.error(m.ba_error_network()); }
    actionInProgress = false;
  }

  async function saveConfig(extra: Record<string, unknown> = {}): Promise<boolean> {
    if (!config) return false;
    let saved = false;
    configSaving = true;
    try {
      const res = await dashboardFetch(`/appeals/config`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: config.enabled,
          formId: config.formId,
          staffChannelId: config.staffChannelId,
          inviteChannelId: config.inviteChannelId,
          cooldownDays: config.cooldownDays,
          welcomeText: config.welcomeText,
          acceptMessage: config.acceptMessage,
          denyMessage: config.denyMessage,
          notifyOnBanDM: config.notifyOnBanDM,
          appealVerification: config.appealVerification,
          appealSaveIp: config.appealSaveIp,
          appealSaveDevice: config.appealSaveDevice,
          appealVerificationLevel: config.appealVerificationLevel,
          appealableTypes: config.appealableTypes,
          maxSanctionsPerAppeal: config.maxSanctionsPerAppeal,
          appealWindowDays: config.appealWindowDays,
          cooldownByType: config.cooldownByType,
          formIdByType: config.formIdByType,
          notifyOnSanctionDM: config.notifyOnSanctionDM,
          excludeIssuingModerator: config.excludeIssuingModerator,
          notifyIssuingModerator: config.notifyIssuingModerator,
          ...extra,
        }),
      });
      if (res.ok) {
        config = (await res.json()).config;
        savedConfig = snapshot(config);
        saved = true;
        toast.success(m.ba_config_saved());
        if (extra.createDefaultForm) await loadConfig();
      } else {
        toast.error((await res.json()).error || m.ba_error());
      }
    } catch { toast.error(m.ba_error_network()); }
    configSaving = false;
    return saved;
  }

  async function removeFromBlacklist(userId: string) {
    try {
      const res = await dashboardFetch(`/appeals/blacklist/${userId}`, { method: 'DELETE' });
      if (res.ok) {
        toast.success(m.ba_blacklist_removed());
        await loadBlacklist();
      }
    } catch { /* ignore */ }
  }

  function copyPublicUrl() {
    navigator.clipboard.writeText(publicUrl);
    toast.success(m.ba_url_copied());
  }

  function formatDate(iso: string): string {
    return new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  onMount(async () => {
    await Promise.all([loadAppeals(), loadConfig(), loadBlacklist(), loadModeratorStats()]);
  });
</script>

<ModulePage title={m.ba_page_title()} icon="gavel" featureKey="ban_appeals" headless>
  {#snippet children({ pageMenu, menuLabel }: { pageMenu: MenuItem[]; menuLabel: string })}
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
      <p class="text-2xl font-semibold tracking-tight text-on-surface font-headline" aria-hidden="true">{m.sc_page_title()}</p>
      <!-- Meme montage que les pseudos dans Filtres : la barre de Sanctions reste. -->
      <Tabs
        label={m.nav_security_sanctions()}
        tabs={pageTabItems('/security/sanctions', (id) =>
          id === 'settings' ? canManageSanctionSettings : id !== 'active' || activeTemporary((dashboardStore.state.sanctions ?? []) as Sanction[]).length > 0)}
        active="appeals"
        onchange={(id) => gotoTab('/security/sanctions', id, 'sanctions')}
      />
      <div class="ml-auto flex flex-wrap items-center gap-2">
        <Button size="sm" icon="link" title={publicUrl} onclick={copyPublicUrl}>{m.ba_copy_public_link()}</Button>
        {#if pageMenu.length > 0}<Menu items={pageMenu} label={menuLabel} />{/if}
      </div>
    </div>

  <Tabs
    label={m.nav_ban_appeals()}
    tabs={[
      { id: 'inbox', label: m.so_appeals_inbox() },
      { id: 'config', label: m.ba_tab_config() },
      { id: 'blacklist', label: m.ba_tab_blacklist({ count: blacklist.length }) },
    ]}
    active={tab}
    onchange={(id) => { tab = id as typeof tab; }}
  />

  {#if loading}
    <div class="flex justify-center py-16">
      <div class="w-10 h-10 rounded-full border-4 border-primary/20 border-t-primary animate-spin"></div>
    </div>

  {:else if tab === 'inbox'}
    <div class="tk-shell" data-pane={pane}>
      <div class="tk-grid">
        <section class="tk-pane tk-list">
          <div class="p-3">
            <Segmented
              label={m.nav_ban_appeals()}
              stretch
              options={[
                { value: 'queue', label: m.ba_tab_queue({ count: queue.length }) },
                { value: 'history', label: m.ba_tab_history() },
              ]}
              value={view}
              onchange={(next) => { view = next; detail = null; pane = 'list'; }}
            />
          </div>
          <div class="flex-1 overflow-y-auto border-t border-outline-variant/40">
            {#each list as appeal, index (appeal.id)}
              {@const meta = STATUS_META[appeal.status] ?? STATUS_META.PENDING}
              <button type="button" class="inbox-row inbox-row--in {detail?.appeal.id === appeal.id ? 'inbox-row--active' : ''}"
                style="--i: {Math.min(index, 8)};" aria-current={detail?.appeal.id === appeal.id ? 'true' : undefined}
                onclick={() => openDetail(appeal.id)}>
                {#if appeal.avatar}
                  <img src={`https://cdn.discordapp.com/avatars/${appeal.userId}/${appeal.avatar}.png?size=64`} alt="" class="w-9 h-9 rounded-full object-cover shrink-0" />
                {:else}
                  <span class="w-9 h-9 rounded-full bg-surface-container flex items-center justify-center text-body-sm font-semibold text-on-surface-variant shrink-0">{(appeal.userTag || '?').charAt(0).toUpperCase()}</span>
                {/if}
                <span class="min-w-0 flex-1">
                  <span class="flex items-baseline justify-between gap-2">
                    <span class="text-body-sm font-semibold text-on-surface truncate">{appeal.userTag || appeal.userId}</span>
                    <span class="text-2xs shrink-0 text-on-surface-variant" title={formatDate(appeal.createdAt)}>{formatRelative(appeal.createdAt)}</span>
                  </span>
                  <span class="block text-body-sm text-on-surface-variant truncate">{view === 'history' ? meta.label : appeal.banReason || meta.label}</span>
                </span>
              </button>
            {:else}
              <p class="px-4 py-8 text-body-sm text-on-surface-variant">{view === 'queue' ? m.ba_empty_queue() : m.ba_empty_history()}</p>
            {/each}
          </div>
        </section>

        <section class="tk-pane tk-conv">
          {#if detailLoading}
            <div class="flex-1 flex items-center justify-center">
              <div class="w-8 h-8 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
            </div>
          {:else if !detail}
            <p class="px-8 py-16 text-body-sm text-on-surface-variant">{m.so_appeals_pick()}</p>
          {:else}
            {@const meta = STATUS_META[detail.appeal.status] ?? STATUS_META.PENDING}
            <div class="shrink-0 flex flex-wrap items-center gap-2 border-b border-outline-variant/40 px-4 py-3">
              <button type="button" class="tk-back -ml-2 p-2 rounded-lg hover:bg-surface-container" aria-label={m.tkt2_back_list()} onclick={() => (pane = 'list')}>
                <Papicon icon="arrow-left" size={18} />
              </button>
              <h3 class="text-base font-semibold text-on-surface break-words">{detail.appeal.userTag || detail.appeal.userId}</h3>
              <span class="px-2 py-0.5 rounded-full text-xs font-semibold border {meta.classes}">{meta.label}</span>
              <span class="ml-auto"><Button size="sm" class="tk-infos" icon="sliders" onclick={() => (pane = 'info')}>{m.tkt2_infos()}</Button></span>
            </div>
            <div class="flex-1 overflow-y-auto p-4 space-y-5">
                  <!-- Sanctions contestées : un verdict par ligne -->
                  {#if detail.appeal.sanctions && detail.appeal.sanctions.length > 0}
                    {@const decided = detail.appeal.status !== 'PENDING' && detail.appeal.status !== 'NEEDS_INFO'}
                    <div>
                      <p class="text-body-sm font-medium text-on-surface-variant mb-2">
                        {m.ba_contested_sanctions({ count: detail.appeal.sanctions.length })}
                      </p>
                      <div class="space-y-2">
                        {#each detail.appeal.sanctions as item (item.id)}
                          {@const ometa = OUTCOME_META[item.outcome] ?? OUTCOME_META.PENDING}
                          <div class="rounded-lg bg-surface border border-outline-variant/15 p-3 space-y-2">
                            <div class="flex items-start justify-between gap-3">
                              <div class="min-w-0">
                                <p class="text-sm font-bold text-on-surface">
                                  {TYPE_LABELS[item.sanctionType] ?? item.sanctionType}
                                  <span class="text-xs font-normal text-on-surface-variant">
                                    · {formatDate(item.sanctionCreatedAt)}{item.moderatorTag ? ` · ${item.moderatorTag}` : ''}
                                  </span>
                                </p>
                                <p class="text-xs text-on-surface-variant mt-0.5 break-words">{item.sanctionReason}</p>
                                {#if !item.sanctionId}
                                  <p class="text-2xs text-error mt-1">{m.ba_item_sanction_gone()}</p>
                                {/if}
                              </div>
                              <span class="px-2 py-0.5 rounded-full text-2xs font-bold border shrink-0 {ometa.classes}">{ometa.label}</span>
                            </div>

                            {#if item.memberStatement}
                              <p class="text-xs text-on-surface-variant italic border-l-2 border-outline-variant/30 pl-2.5">
                                {item.memberStatement}
                              </p>
                            {/if}

                            {#if !decided && item.sanctionId}
                              <div class="flex flex-wrap items-center gap-2 pt-1">
                                <select aria-label={m.ba_item_outcome()} bind:value={itemOutcomes[item.id]}
                                  class="flex-1 min-w-[180px] bg-surface-container rounded-lg px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border">
                                  <option value="UPHELD">{m.ba_outcome_upheld()}</option>
                                  <option value="ARCHIVED">{m.ba_outcome_archived()}</option>
                                  <option value="LOCKED">{m.ba_outcome_locked()}</option>
                                  <option value="DELETED">{m.ba_outcome_deleted()}</option>
                                </select>
                                <button onclick={() => applyItemOutcome(item)} disabled={itemInProgress === item.id}
                                  class="px-3 py-2 rounded-lg bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20 transition-colors disabled:opacity-50">
                                  {m.ba_item_apply()}
                                </button>
                              </div>
                            {:else if item.outcomeNote}
                              <p class="text-2xs text-on-surface-variant">{item.outcomeNote}</p>
                            {/if}
                          </div>
                        {/each}
                      </div>
                      <p class="text-2xs text-on-surface-variant mt-2">{m.ba_contested_hint()}</p>
                    </div>
                  {/if}

                  <!-- Réponses du formulaire -->
                  <div>
                    <p class="text-body-sm font-medium text-on-surface-variant mb-2">{m.ba_answers()}</p>
                    <div class="space-y-2">
                      {#each Object.entries(detail.appeal.data || {}) as [key, value]}
                        <div class="rounded-lg bg-surface border border-outline-variant/15 p-3">
                          <p class="text-2xs font-semibold text-on-surface-variant">{key.replace(/^appeal_/, '').replace(/_/g, ' ')}</p>
                          <p class="text-sm text-on-surface mt-1 whitespace-pre-wrap break-words">{Array.isArray(value) ? value.join(', ') : String(value)}</p>
                        </div>
                      {/each}
                    </div>
                  </div>

                  {#if (detail.appeal.messages && detail.appeal.messages.length > 0) || detail.appeal.infoRequest}
                    <div class="rounded-lg bg-blue-500/5 border border-blue-500/20 p-4 space-y-4">
                      <p class="text-xs font-semibold text-on-info-container flex items-center gap-1.5">
                        <Papicon icon="message-square" size={14} />
                        {m.ba_discussion()}
                      </p>

                      {#if detail.appeal.messages && detail.appeal.messages.length > 0}
                        <div class="space-y-3">
                          {#each detail.appeal.messages as msg}
                            <div class="p-3 rounded-lg border text-sm {msg.author === 'staff' ? 'bg-blue-500/5 border-blue-500/20' : 'bg-surface border-outline-variant/15'}">
                              <div class="flex items-center justify-between text-xs font-semibold text-on-surface-variant mb-1">
                                <span>{msg.author === 'staff' ? m.ba_staff_named({ tag: msg.authorTag || m.ba_unknown() }) : m.ba_member()}</span>
                                <span>{formatDate(msg.createdAt)}</span>
                              </div>
                              <p class="whitespace-pre-wrap text-on-surface">{msg.content}</p>
                            </div>
                          {/each}
                        </div>
                      {:else if detail.appeal.infoRequest}
                        <!-- Fallback pour les anciens appels sans messages -->
                        <div class="space-y-3">
                          <div class="p-3 rounded-lg border text-sm bg-blue-500/5 border-blue-500/20">
                            <div class="flex items-center justify-between text-xs font-semibold text-on-surface-variant mb-1">
                              <span>{m.ba_staff()}</span>
                            </div>
                            <p class="whitespace-pre-wrap text-on-surface">{detail.appeal.infoRequest}</p>
                          </div>
                          {#if detail.appeal.infoResponse}
                            <div class="p-3 rounded-lg border text-sm bg-surface border-outline-variant/15">
                              <div class="flex items-center justify-between text-xs font-semibold text-on-surface-variant mb-1">
                                <span>{m.ba_member()}</span>
                              </div>
                              <p class="whitespace-pre-wrap text-on-surface">{detail.appeal.infoResponse}</p>
                            </div>
                          {/if}
                        </div>
                      {/if}

                      {#if detail.appeal.status === 'NEEDS_INFO' && (!detail.appeal.messages || detail.appeal.messages.length === 0 || detail.appeal.messages[detail.appeal.messages.length - 1]?.author === 'staff')}
                        <p class="text-xs text-on-surface-variant mt-2 italic">{m.ba_waiting_member()}</p>
                      {/if}
                    </div>
                  {/if}
            </div>
            <div class="shrink-0 max-h-[55%] overflow-y-auto border-t border-outline-variant/40 p-4">
                  <!-- Décision -->
                  {#if detail.appeal.status === 'PENDING' || detail.appeal.status === 'NEEDS_INFO'}
                    <div class="space-y-3 ">
                      <textarea aria-label={m.ba_decision_placeholder()} bind:value={actionReason} rows="2"
                        placeholder={m.ba_decision_placeholder()}
                        class="w-full bg-surface rounded-xl px-4 py-3 text-sm outline-none border border-field-border focus:border-primary transition-colors resize-y"></textarea>
                      <AiAssist task="ban_appeal_reply" context={() => appealText(detail!)} names={appealNames(detail!)} onuse={(text) => (actionReason = text)} />
                      <div class="flex flex-wrap gap-2">
                        <button onclick={() => decide('ACCEPTED')} disabled={actionInProgress}
                          class="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition-colors disabled:opacity-50 flex items-center gap-1.5">
                          <Papicon icon="check" size={14} /> {m.ba_accept_unban()}
                        </button>
                        <button onclick={() => decide('DENIED')} disabled={actionInProgress}
                          class="px-4 py-2 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold transition-colors disabled:opacity-50 flex items-center gap-1.5">
                          <Papicon icon="x" size={14} /> {m.ba_deny()}
                        </button>
                        <button onclick={() => decide('DENIED_PERMANENT')} disabled={actionInProgress}
                          class="px-4 py-2 rounded-xl bg-rose-950 hover:bg-rose-900 text-rose-200 text-xs font-bold transition-colors disabled:opacity-50 flex items-center gap-1.5">
                          <Papicon icon="block" size={14} /> {m.ba_deny_permanent()}
                        </button>
                        <button onclick={requestInfo} disabled={actionInProgress}
                          class="btn btn-primary btn-sm">
                          <Papicon icon="message-square" size={14} /> {m.ba_request_info()}
                        </button>
                      </div>
                    </div>
                  {:else}
                    <div class="rounded-lg bg-surface border border-outline-variant/15 p-3 text-sm">
                      <p class="font-semibold text-on-surface">
                        {m.ba_decision_label({ status: STATUS_META[detail.appeal.status]?.label })}
                        {#if detail.appeal.decidedByTag}<span class="text-on-surface-variant font-normal">{m.ba_decided_by({ tag: detail.appeal.decidedByTag })}</span>{/if}
                        {#if detail.appeal.decidedAt}<span class="text-on-surface-variant font-normal">{m.ba_decided_at({ date: formatDate(detail.appeal.decidedAt) })}</span>{/if}
                      </p>
                      {#if detail.appeal.decisionReason}
                        <p class="text-on-surface-variant mt-1">{detail.appeal.decisionReason}</p>
                      {/if}
                      <p class="text-2xs mt-2 flex items-center gap-1.5 {detail.appeal.dmDelivered ? 'text-success' : 'text-warning'}">
                        {#if detail.appeal.dmDelivered}
                          <Papicon icon="check" size={12} />
                          <span>{m.ba_dm_delivered()}</span>
                        {:else}
                          <Papicon icon="warning" size={12} />
                          <span>{m.ba_dm_failed()}</span>
                        {/if}
                      </p>
                    </div>
                  {/if}
            </div>
          {/if}
        </section>

        <aside class="tk-pane tk-side">
          {#if detail}
            <div class="flex-1 overflow-y-auto p-4 space-y-4">
              <button type="button" class="tk-back -ml-2 p-2 rounded-lg hover:bg-surface-container" aria-label={m.tkt2_back_conv()} onclick={() => (pane = 'conv')}>
                <Papicon icon="arrow-left" size={18} />
              </button>
              {#if memberCaseModal.canOpen}
                <Button size="sm" icon="user" onclick={() => memberCaseModal.show(detail!.appeal.userId, detail!.appeal.userTag || detail!.appeal.userId)}>{m.ba_open_member_case()}</Button>
              {/if}
                  <!-- Contexte -->
                  <div class="space-y-4">
                    <div>
                      <p class="text-body-sm font-medium text-on-surface-variant mb-2">
                        {m.ba_sanction_history({ count: detail.sanctions.length })}
                      </p>
                      {#if detail.sanctions.length === 0}
                        <p class="text-xs text-on-surface-variant italic">{m.ba_no_sanction()}</p>
                      {:else}
                        <div class="space-y-1.5">
                          {#each detail.sanctions as s}
                            <div class="rounded-lg bg-surface border border-outline-variant/15 px-3 py-2 text-xs {s.archivedAt ? 'opacity-80' : ''}">
                              <span class="font-bold">{TYPE_LABELS[s.type] ?? s.type}</span>
                              <span class="text-on-surface-variant"> · {formatDate(s.createdAt)}{s.moderatorTag ? ` · ${s.moderatorTag}` : ''}</span>
                              {#if s.archivedAt}<span class="ml-1 text-success font-semibold">· {m.ba_badge_archived()}</span>{/if}
                              {#if !s.appealable}<span class="ml-1 text-error font-semibold">· {m.ba_badge_locked()}</span>{/if}
                              <p class="text-on-surface-variant mt-0.5 truncate">{s.reason}</p>
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                    <div>
                      <p class="text-body-sm font-medium text-on-surface-variant mb-2">
                        {m.ba_previous_appeals({ count: detail.previousAppeals.length })}
                      </p>
                      {#if detail.previousAppeals.length === 0}
                        <p class="text-xs text-on-surface-variant italic">{m.ba_first_appeal()}</p>
                      {:else}
                        <div class="space-y-1.5">
                          {#each detail.previousAppeals as pa}
                            {@const pmeta = STATUS_META[pa.status] ?? STATUS_META.PENDING}
                            <div class="rounded-lg bg-surface border border-outline-variant/15 px-3 py-2 text-xs flex items-center justify-between gap-2">
                              <span class="text-on-surface-variant">{formatDate(pa.createdAt)}</span>
                              <span class="px-2 py-0.5 rounded-full text-2xs font-bold border {pmeta.classes}">{pmeta.label}</span>
                            </div>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  </div>
              <AiAssist task="ban_appeal_summary" context={() => appealText(detail!)} names={appealNames(detail!)} />
            </div>
          {/if}
        </aside>
      </div>
    </div>

  {:else if tab === 'config'}
    {#if config}
      <div class="max-w-2xl space-y-5">
        <label class="flex items-center justify-between rounded-xl border border-outline-variant/20 bg-surface p-4 cursor-pointer">
          <div>
            <p class="font-semibold text-on-surface text-sm">{m.ba_enable()}</p>
            <p class="text-xs text-on-surface-variant mt-0.5">{m.ba_enable_desc({ url: publicUrl })}</p>
          </div>
          <input type="checkbox" bind:checked={config.enabled} class="accent-primary w-5 h-5" />
        </label>

        <div class="rounded-xl border border-outline-variant/20 bg-surface p-4 space-y-4">
          <div>
            <p class="text-xs font-semibold text-on-surface-variant mb-1.5">{m.ba_appeal_form()}</p>
            <div class="flex gap-2">
              <select aria-label={m.ba_appeal_form()} bind:value={config.formId}
                class="flex-1 bg-surface-container rounded-lg px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border">
                <option value={null}>{m.ba_none()}</option>
                {#each forms as f}
                  <option value={f.id}>{f.name}</option>
                {/each}
              </select>
              {#if !config.formId}
                <button onclick={() => saveConfig({ createDefaultForm: true })} disabled={configSaving}
                  class="px-3 py-2 rounded-lg bg-primary/10 text-primary text-xs font-bold hover:bg-primary/20 transition-colors shrink-0">
                  {m.ba_create_default_form()}
                </button>
              {/if}
            </div>
            <p class="text-2xs text-on-surface-variant mt-1.5">
              {m.ba_form_hint()}
            </p>
          </div>

          <div class="grid sm:grid-cols-2 gap-4">
            <div>
              <p class="text-xs font-semibold text-on-surface-variant mb-1.5">{m.ba_staff_channel()}</p>
              <ChannelSelect
                class="w-full"
                channels={staffChannelChoices}
                categories={staffChannelGroups}
                bind:value={config.staffChannelId}
                nullable
                noneLabel={m.ba_none()}
                placeholder={m.ba_none()}
                label={m.ba_staff_channel()}
              />
              {#if staffServerChannels.length > 0}
                <p class="text-2xs text-on-surface-variant mt-1.5">
                  {m.ba_staff_channel_hint()}
                </p>
              {/if}
            </div>
            <div>
              <p class="text-xs font-semibold text-on-surface-variant mb-1.5">{m.ba_invite_channel()}</p>
              <ChannelSelect
                class="w-full"
                channels={textChannels}
                bind:value={config.inviteChannelId}
                nullable
                noneLabel={m.ba_auto()}
                placeholder={m.ba_auto()}
                label={m.ba_invite_channel()}
              />
            </div>
          </div>
          <label class="flex items-center justify-between rounded-xl border border-outline-variant/10 bg-surface-container/40 p-3.5 cursor-pointer">
            <div>
              <p class="font-semibold text-on-surface text-sm">{m.ba_dm_on_ban()}</p>
              <p class="text-xs text-on-surface-variant mt-0.5">
                {m.ba_dm_on_ban_desc({ url: publicUrl })}
              </p>
            </div>
            <input type="checkbox" bind:checked={config.notifyOnBanDM} class="accent-primary w-5 h-5 shrink-0 ml-4" />
          </label>

          <!-- Appeal verification configuration -->
          <div class="space-y-4 p-4 rounded-xl border border-outline-variant/10 bg-surface-container/40">
            <label class="flex items-center justify-between cursor-pointer">
              <div>
                <p class="font-semibold text-on-surface text-sm">{m.ba_verification_required()}</p>
                <p class="text-xs text-on-surface-variant mt-0.5">
                  {m.ba_verification_desc()}
                </p>
              </div>
              <input type="checkbox" bind:checked={config.appealVerification} class="accent-primary w-5 h-5 shrink-0 ml-4" />
            </label>

            {#if config.appealVerification}
              <div class="grid gap-4 grid-cols-1 sm:grid-cols-2 pt-2 border-t border-outline-variant/10">
                <label class="space-y-1.5">
                  <span class="text-xs font-semibold text-on-surface-variant">{m.ba_verification_level()}</span>
                  <select bind:value={config.appealVerificationLevel} class="w-full bg-surface-container rounded-lg px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border">
                    <option value="LOW">{m.ba_level_low()}</option>
                    <option value="MEDIUM">{m.ba_level_medium()}</option>
                    <option value="HIGH">{m.ba_level_high()}</option>
                  </select>
                </label>
                <label class="flex items-center justify-between cursor-pointer pt-4">
                  <div>
                    <p class="font-semibold text-on-surface text-sm">{m.ba_save_ip()}</p>
                    <p class="text-xs text-on-surface-variant">
                      {m.ba_save_ip_desc()}
                    </p>
                  </div>
                  <input type="checkbox" bind:checked={config.appealSaveIp} class="accent-primary w-5 h-5 shrink-0 ml-4" />
                </label>
                <label class="flex items-center justify-between cursor-pointer pt-4">
                  <div>
                    <p class="font-semibold text-on-surface text-sm">{m.ba_save_device()}</p>
                    <p class="text-xs text-on-surface-variant">
                      {m.ba_save_device_desc()}
                    </p>
                  </div>
                  <input type="checkbox" bind:checked={config.appealSaveDevice} class="accent-primary w-5 h-5 shrink-0 ml-4" />
                </label>
              </div>
            {/if}
          </div>
          <div>
            <p class="text-xs font-semibold text-on-surface-variant mb-1.5">
              {config.cooldownDays > 1 ? m.ba_cooldown_other({ days: config.cooldownDays }) : m.ba_cooldown_one({ days: config.cooldownDays })}
            </p>
            <input aria-label={config.cooldownDays > 1 ? m.ba_cooldown_other({ days: config.cooldownDays }) : m.ba_cooldown_one({ days: config.cooldownDays })} type="range" min="0" max="180" bind:value={config.cooldownDays} class="w-full accent-primary" />
          </div>

          <!-- Portée de la contestation : quels types, combien, dans quel délai -->
          <div class="space-y-4 p-4 rounded-xl border border-outline-variant/10 bg-surface-container/40">
            <div>
              <p class="font-semibold text-on-surface text-sm">{m.ba_scope_title()}</p>
              <p class="text-xs text-on-surface-variant mt-0.5">{m.ba_scope_desc()}</p>
            </div>

            <div class="space-y-2">
              {#each SANCTION_TYPES as type}
                {@const active = config.appealableTypes.includes(type)}
                <div class="rounded-lg border border-outline-variant/15 bg-surface p-3">
                  <label class="flex items-center justify-between cursor-pointer">
                    <span class="text-sm font-semibold text-on-surface">{TYPE_LABELS[type] ?? type}</span>
                    <input type="checkbox" checked={active} class="accent-primary w-5 h-5 shrink-0 ml-4"
                      onchange={(e) => toggleAppealableType(type, e.currentTarget.checked)} />
                  </label>

                  {#if active}
                    <div class="grid sm:grid-cols-2 gap-3 mt-3 pt-3 border-t border-outline-variant/10">
                      <label class="space-y-1">
                        <span class="text-2xs font-semibold text-on-surface-variant">{m.ba_type_cooldown()}</span>
                        <input type="number" min="0" max="365"
                          placeholder={String(config.cooldownDays)}
                          value={config.cooldownByType?.[type] ?? ''}
                          oninput={(e) => setTypeCooldown(type, e.currentTarget.value)}
                          class="w-full bg-surface-container rounded-lg px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border" />
                      </label>
                      <label class="space-y-1">
                        <span class="text-2xs font-semibold text-on-surface-variant">{m.ba_type_form()}</span>
                        <select value={config.formIdByType?.[type] ?? ''}
                          onchange={(e) => setTypeForm(type, e.currentTarget.value)}
                          class="w-full bg-surface-container rounded-lg px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border">
                          <option value="">{m.ba_type_form_default()}</option>
                          {#each forms as f}
                            <option value={f.id}>{f.name}</option>
                          {/each}
                        </select>
                      </label>
                    </div>
                  {/if}
                </div>
              {/each}
            </div>

            <div class="grid sm:grid-cols-2 gap-4 pt-2 border-t border-outline-variant/10">
              <label class="space-y-1.5">
                <span class="text-xs font-semibold text-on-surface-variant">{m.ba_max_sanctions()}</span>
                <input type="number" min="1" max="10" bind:value={config.maxSanctionsPerAppeal}
                  class="w-full bg-surface-container rounded-lg px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border" />
              </label>
              <label class="space-y-1.5">
                <span class="text-xs font-semibold text-on-surface-variant">{m.ba_appeal_window()}</span>
                <input type="number" min="0" max="3650" placeholder={m.ba_appeal_window_none()}
                  value={config.appealWindowDays ?? ''}
                  oninput={(e) => { if (config) config.appealWindowDays = e.currentTarget.value === '' ? null : Number(e.currentTarget.value); }}
                  class="w-full bg-surface-container rounded-lg px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border" />
              </label>
            </div>

            <label class="flex items-center justify-between cursor-pointer pt-2 border-t border-outline-variant/10">
              <div>
                <p class="font-semibold text-on-surface text-sm">{m.ba_dm_on_sanction()}</p>
                <p class="text-xs text-on-surface-variant mt-0.5">{m.ba_dm_on_sanction_desc()}</p>
              </div>
              <input type="checkbox" bind:checked={config.notifyOnSanctionDM} class="accent-primary w-5 h-5 shrink-0 ml-4" />
            </label>

            <label class="flex items-center justify-between cursor-pointer">
              <div>
                <p class="font-semibold text-on-surface text-sm">{m.ba_exclude_moderator()}</p>
                <p class="text-xs text-on-surface-variant mt-0.5">{m.ba_exclude_moderator_desc()}</p>
              </div>
              <input type="checkbox" bind:checked={config.excludeIssuingModerator} class="accent-primary w-5 h-5 shrink-0 ml-4" />
            </label>

            <label class="flex items-center justify-between cursor-pointer">
              <div>
                <p class="font-semibold text-on-surface text-sm">{m.ba_notify_moderator()}</p>
                <p class="text-xs text-on-surface-variant mt-0.5">{m.ba_notify_moderator_desc()}</p>
              </div>
              <input type="checkbox" bind:checked={config.notifyIssuingModerator} class="accent-primary w-5 h-5 shrink-0 ml-4" />
            </label>
          </div>

          <!-- Contestations par modérateur : un taux d'annulation élevé
               interroge la qualité des sanctions, pas la clémence du staff. -->
          {#if moderatorStats.length > 0}
            <div class="space-y-2 p-4 rounded-xl border border-outline-variant/10 bg-surface-container/40">
              <div>
                <p class="font-semibold text-on-surface text-sm">{m.ba_mod_stats_title()}</p>
                <p class="text-xs text-on-surface-variant mt-0.5">{m.ba_mod_stats_desc()}</p>
              </div>
              <div class="space-y-1.5 max-h-64 overflow-y-auto pr-1">
                {#each moderatorStats as stat (stat.moderatorUserId)}
                  <div class="rounded-lg bg-surface border border-outline-variant/15 px-3 py-2 text-xs flex items-center justify-between gap-3">
                    <span class="font-semibold text-on-surface truncate">{stat.moderatorTag || stat.moderatorUserId}</span>
                    <span class="text-on-surface-variant shrink-0">
                      {m.ba_mod_stats_row({ contested: stat.contested, overturned: stat.overturned, rate: stat.overturnRate })}
                    </span>
                  </div>
                {/each}
              </div>
            </div>
          {/if}

          <div>
            <p class="text-xs font-semibold text-on-surface-variant mb-1.5">{m.ba_welcome_text()}</p>
            <textarea aria-label={m.ba_welcome_text()} bind:value={config.welcomeText} rows="2"
              placeholder={m.ba_welcome_placeholder()}
              class="w-full bg-surface-container rounded-lg px-3 py-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border resize-none"></textarea>
          </div>
          <div class="grid sm:grid-cols-2 gap-4">
            <div>
              <p class="text-xs font-semibold text-on-surface-variant mb-1.5">{m.ba_dm_accepted()}</p>
              <textarea aria-label={m.ba_dm_accepted()} bind:value={config.acceptMessage} rows="3"
                placeholder={m.ba_dm_accepted_placeholder({ server: '{server}', invite: '{invite}' })}
                class="w-full bg-surface-container rounded-lg px-3 py-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border resize-none"></textarea>
            </div>
            <div>
              <p class="text-xs font-semibold text-on-surface-variant mb-1.5">{m.ba_dm_denied()}</p>
              <textarea aria-label={m.ba_dm_denied()} bind:value={config.denyMessage} rows="3"
                placeholder={m.ba_dm_denied_placeholder({ server: '{server}', reason: '{reason}' })}
                class="w-full bg-surface-container rounded-lg px-3 py-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-primary border border-field-border resize-none"></textarea>
            </div>
          </div>
          <p class="text-2xs text-on-surface-variant">
            {m.ba_variables()} {'{server}'}, {'{reason}'}, {'{invite}'} {m.ba_variables_invite_only()}
          </p>
        </div>

      </div>
    {/if}

  {:else if tab === 'blacklist'}
    {#if blacklist.length === 0}
      <div class="text-center py-16 text-on-surface-variant flex flex-col items-center justify-center">
        <div class="mb-4 text-on-surface-variant/30">
          <Papicon icon="user" size={48} />
        </div>
        <p class="text-sm">{m.ba_no_blacklist()}</p>
      </div>
    {:else}
      <div class="space-y-2 max-w-2xl">
        {#each blacklist as entry (entry.id)}
          <div class="rounded-xl border border-outline-variant/20 bg-surface p-4 flex items-center gap-4">
            <div class="flex-1 min-w-0">
              <p class="font-semibold text-on-surface text-sm">{m.ba_blacklist_id({ id: entry.userId })}</p>
              <p class="text-xs text-on-surface-variant mt-0.5 truncate">
                {entry.reason || m.ba_no_reason()} {entry.addedByTag ? m.ba_blacklist_added_by({ tag: entry.addedByTag, date: formatDate(entry.createdAt) }) : m.ba_blacklist_added({ date: formatDate(entry.createdAt) })}
              </p>
            </div>
            <button onclick={() => removeFromBlacklist(entry.userId)}
              class="px-3 py-1.5 rounded-lg bg-error/10 text-on-error-container text-xs font-bold hover:bg-error/20 transition-colors shrink-0">
              {m.ba_remove()}
            </button>
          </div>
        {/each}
      </div>
    {/if}
  {/if}
  </div>
  {/snippet}
</ModulePage>
