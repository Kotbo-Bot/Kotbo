<script lang="ts">
  /** Extension HelloAsso : aperçu, paiements, fonctionnalités, déclencheurs et connexion. */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import { Button, Menu } from '../lib/components/ui';
  import Overview from '../lib/components/helloasso/Overview.svelte';
  import Journal from '../lib/components/helloasso/Journal.svelte';
  import PaymentDrawer from '../lib/components/helloasso/PaymentDrawer.svelte';
  import Features from '../lib/components/helloasso/Features.svelte';
  import Triggers from '../lib/components/helloasso/Triggers.svelte';
  import Setup from '../lib/components/helloasso/Setup.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { userPrefs } from '../lib/stores/userPreferences.svelte';
  import { m, dateLocale } from '../lib/i18n';
  import { fetchHelloAsso, fetchHelloAssoPayments, type HelloAssoFeatures, type HelloAssoPayment, type HelloAssoState } from '../lib/api';

  type Tab = 'overview' | 'payments' | 'features' | 'triggers' | 'settings';

  let view = $state<HelloAssoState | null>(null);
  let loading = $state(true);
  let tab = $state<Tab>('overview');
  let feature = $state<keyof HelloAssoFeatures>('member');
  let filter = $state<'all' | 'membership' | 'donation' | 'ticket' | 'unlinked'>('all');
  let payments = $state<HelloAssoPayment[]>([]);
  let selectedId = $state<string | null>(null);
  let shownIds: string[] = [];
  /** Assistant de première connexion : reste ouvert jusqu'au choix des fonctionnalités. */
  let installing = $state(false);

  const connection = $derived(view?.connection ?? null);
  const wizard = $derived(!connection || installing);
  const selected = $derived(tab === 'payments' ? (payments.find((p) => p.id === selectedId) ?? null) : null);
  const unlinked = $derived(payments.filter((p) => !p.member).length);

  const rolesOf = (payment: HelloAssoPayment) =>
    payment.roleIds
      .map((roleId) => `@${((dashboardStore.state.discordRoles || []) as { id: string; name: string }[]).find((role) => role.id === roleId)?.name ?? roleId}`)
      .join(', ');

  const FEATURE_NAMES: Record<keyof HelloAssoFeatures, () => string> = {
    member: () => m.ha_member_role(),
    donor: () => m.ha_tiers(),
    announce: () => m.ha_announce(),
    goals: () => m.ha_goals(),
    tickets: () => m.ha_tickets(),
    reminders: () => m.ha_reminders(),
  };

  const FEATURE_DESCRIPTIONS: Record<keyof HelloAssoFeatures, () => string> = {
    member: () => m.ha_member_desc(),
    donor: () => m.ha_tiers_desc(),
    announce: () => m.ha_announce_desc(),
    goals: () => m.ha_goals_desc(),
    tickets: () => m.ha_tickets_desc(),
    reminders: () => m.ha_reminders_desc(),
  };

  const todos = $derived.by(() => {
    if (!connection) return [];
    const list: Array<{ label: string; detail: string; action: string; run: () => void }> = [];
    if (unlinked) {
      list.push({
        label: m.ha_todo_unlinked({ count: unlinked }),
        detail: m.ha_todo_unlinked_desc(),
        action: m.ha_link_action(),
        run: () => goTo('payments', () => (filter = 'unlinked')),
      });
    }
    const keys = Object.keys(FEATURE_NAMES) as Array<keyof HelloAssoFeatures>;
    const rules = (key: keyof HelloAssoFeatures) => (key === 'donor' ? connection.features.donor.tiers : connection.features[key].rules);
    const empty = keys.filter((key) => connection.features[key].on && !rules(key).length);
    if (empty.length) {
      list.push({
        label: empty.length > 1 ? m.ha_todo_setup_many({ count: empty.length }) : m.ha_todo_setup({ name: FEATURE_NAMES[empty[0]!]() }),
        detail: empty.length > 1 ? empty.map((key) => FEATURE_NAMES[key]()).join(', ') : FEATURE_DESCRIPTIONS[empty[0]!](),
        action: m.ha_todo_setup_action(),
        run: () => goTo('features', () => (feature = empty[0]!)),
      });
    } else if (!view?.workflowReady && !keys.some((key) => connection.features[key].on)) {
      list.push({ label: m.ha_todo_activate(), detail: m.ha_todo_activate_desc(), action: m.ha_todo_choose(), run: () => goTo('features') });
    }
    if (!connection.lastNotificationAt) {
      list.push({ label: m.ha_todo_check(), detail: m.ha_no_notification(), action: m.ha_todo_see(), run: () => goTo('settings') });
    }
    return list;
  });

  const tabs = $derived<Array<{ id: Tab; label: string; badge?: number }>>([
    { id: 'overview', label: m.ha_tab_overview() },
    { id: 'payments', label: m.ha_tab_payments(), badge: unlinked },
    { id: 'features', label: m.ha_tab_features() },
    { id: 'triggers', label: m.ha_tab_triggers() },
    { id: 'settings', label: m.ha_tab_connection() },
  ]);

  function goTo(next: Tab, also?: () => void) {
    also?.();
    selectedId = null;
    tab = next;
  }

  function tabKeys(event: KeyboardEvent) {
    const by = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!by) return;
    event.preventDefault();
    const at = tabs.findIndex((entry) => entry.id === tab);
    goTo(tabs[(at + by + tabs.length) % tabs.length]!.id);
    document.getElementById(`ha-tab-${tab}`)?.focus();
  }

  async function loadPayments() {
    try {
      payments = (await fetchHelloAssoPayments())?.payments ?? [];
    } catch {
      toast.error(m.ha_load_error());
    }
  }

  function openPayment(id: string) {
    filter = 'all';
    tab = 'payments';
    selectedId = id;
  }

  function step(by: number) {
    const at = shownIds.indexOf(selectedId ?? '');
    selectedId = shownIds[Math.max(0, Math.min(shownIds.length - 1, at + by))] ?? selectedId;
  }

  /** `/` pour chercher, flèches pour passer d'un paiement à l'autre. */
  function shortcuts(event: KeyboardEvent) {
    if (tab !== 'payments' || wizard || (event.target as HTMLElement).closest('input, select, textarea, [contenteditable="true"]')) return;
    if (event.key === '/' && userPrefs.prefs.singleKeyShortcuts) {
      event.preventDefault();
      document.getElementById('ha-search')?.focus();
    } else if (selectedId && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      step(event.key === 'ArrowDown' ? 1 : -1);
    }
  }

  onMount(async () => {
    try {
      view = await fetchHelloAsso();
      if (view?.connection) await loadPayments();
    } catch {
      toast.error(m.ha_load_error());
    } finally {
      loading = false;
    }
  });
</script>

<svelte:window onkeydown={shortcuts} />

<ModulePage title={m.ha_title()} featureKey="helloasso" headless>
  {#snippet children({ pageMenu, menuLabel })}
    <div class="motion-safe:transition-[padding] motion-safe:duration-300 {selected ? 'min-[1101px]:pr-[396px]' : ''}">
      <button type="button" class="mb-3 inline-flex items-center gap-1 text-body-sm text-on-surface-variant hover:text-on-surface" onclick={() => router.goto('/extensions')}>
        <Papicon icon="chevron-left" size={14} />{m.ha_extensions()}
      </button>

      <div class="mb-3.5 flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="flex items-center gap-2.5 text-2xl font-semibold tracking-tight text-on-surface">
            <span aria-hidden="true">{m.ha_title()}</span>
            {#if connection && !wizard}
              <span class="rounded-full bg-success/15 px-2.5 py-0.5 text-2xs font-semibold text-on-success-container">{m.ha_active()}</span>
            {/if}
          </p>
          <p class="mt-1 text-sm text-on-surface-variant">
            {#if !connection || wizard}
              {m.ha_subtitle()}
            {:else}
              {connection.organizationSlug} ·
              {connection.lastNotificationAt ? m.ha_last_notification({ date: new Date(connection.lastNotificationAt).toLocaleString(dateLocale()) }) : m.ha_waiting()}
            {/if}
          </p>
        </div>
        <div class="flex items-center gap-2">
          <Button href={m.ha_doc_url()} target="_blank">{m.ha_doc()}</Button>
          {#if pageMenu.length}<Menu items={pageMenu} label={menuLabel} />{/if}
        </div>
      </div>

      {#if loading}
        <Skeleton height="h-64" />
      {:else if view}
        {#if !wizard}
          <div class="segmented mb-4 max-w-full overflow-x-auto" role="tablist" aria-label={m.ha_title()} tabindex="-1" onkeydown={tabKeys}>
            {#each tabs as entry (entry.id)}
              <button
                type="button"
                role="tab"
                id="ha-tab-{entry.id}"
                aria-selected={tab === entry.id}
                tabindex={tab === entry.id ? 0 : -1}
                class="segmented__option aria-selected:bg-surface-container-highest aria-selected:text-on-surface"
                onclick={() => goTo(entry.id)}
              >
                {entry.label}
                {#if entry.badge}
                  <span class="min-w-4 rounded-full bg-warning px-1 text-[11px] font-semibold leading-4 text-black">{entry.badge}</span>
                {/if}
              </button>
            {/each}
          </div>
        {/if}

        {#if wizard || tab === 'settings'}
          {#key wizard}
            <Setup
              {view}
              {wizard}
              onsaved={(next, first) => {
                if (first) installing = true;
                view = next;
              }}
              onfinish={(picked) => {
                installing = false;
                void loadPayments();
                goTo(picked.length ? 'features' : 'overview', () => (feature = picked[0] ?? 'member'));
              }}
              ondisconnected={(next) => {
                view = next;
                payments = [];
                goTo('overview');
              }}
            />
          {/key}
        {:else if tab === 'overview'}
          <Overview {payments} {todos} {rolesOf} onopen={openPayment} />
        {:else if tab === 'payments'}
          <Journal {payments} selected={selectedId} bind:filter {rolesOf} onopen={(id) => (selectedId = selectedId === id ? null : id)} onshown={(ids) => (shownIds = ids)} />
          {#if selected}
            <PaymentDrawer payment={selected} roles={rolesOf(selected)} onclose={() => (selectedId = null)} onstep={step} onchanged={loadPayments} />
          {/if}
        {:else if tab === 'features' && connection}
          <Features bind:current={feature} features={connection.features} {payments} onsaved={(next) => (view = next)} />
        {:else if tab === 'triggers'}
          <Triggers />
        {/if}
      {/if}
    </div>
  {/snippet}
</ModulePage>
