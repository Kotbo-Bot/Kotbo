<script lang="ts">
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import { fetchMarketOverview, type MarketOverview } from '../lib/api';
  import MarketHistory from '../lib/components/marketplace/MarketHistory.svelte';
  import MarketListings from '../lib/components/marketplace/MarketListings.svelte';
  import MarketSettings from '../lib/components/marketplace/MarketSettings.svelte';
  import MarketStats from '../lib/components/marketplace/MarketStats.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import { StatTile, Tabs } from '../lib/components/ui';
  import { pageTabItems } from '../lib/config/pageTabs';
  import { m } from '../lib/i18n';
  import { marketNumber, type OpenMember } from '../lib/marketplace/marketLabels';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { memberCaseModal } from '../lib/stores/memberCaseModal.svelte';
  import { gotoTab, resolveTabFromUrl } from '../lib/tabRouting';

  const TABS = ['listings', 'history', 'stats', 'settings'] as const;
  type Tab = (typeof TABS)[number];

  const tab = $derived((void $router.path, resolveTabFromUrl('/marketplace', TABS, 'listings')) as Tab);
  let overview = $state<MarketOverview | null>(null);
  /** Une fois ouverts, les réglages restent montés : changer d'onglet ne perd pas une saisie. */
  let settingsOpened = $state(false);

  const canManage = $derived(
    !!dashboardStore.state.access?.canManageSettings || !!dashboardStore.state.featureAccess?.marketplace?.canConfigure,
  );
  const canModerate = $derived(canManage || !!dashboardStore.state.featureAccess?.marketplace?.canModerate);

  /** Clic sur un membre : ouvre sa fiche, seulement pour qui a accès à « Membres ». */
  const onOpenMember = $derived<OpenMember>(
    memberCaseModal.canOpen ? (userId, name) => void memberCaseModal.show(userId, name) : null,
  );

  $effect(() => {
    if (tab === 'settings') settingsOpened = true;
  });

  async function loadOverview() {
    overview = await fetchMarketOverview().catch(() => null) ?? overview;
  }

  onMount(loadOverview);
</script>

<ModulePage title={m.mar_page_title()} description={m.mar_page_desc()} icon="shopping-bag" featureKey="marketplace">
  {#if overview}
    <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-6">
      <StatTile icon="shopping-bag" tone="bg-success/10 text-on-success-container" value={marketNumber(overview.activeListings)} label={m.mar_active_listings_stat()} />
      <StatTile icon="trending-up" tone="bg-primary/10 text-primary" value={marketNumber(overview.totalTransactions)} label={m.mar_total_tx_stat()} />
      <StatTile icon="dollar-sign" tone="bg-warning/10 text-on-warning-container" value={marketNumber(overview.totalVolume)} label={m.mar_total_volume_stat()} />
      <StatTile icon="coins" tone="bg-primary/10 text-primary" value={marketNumber(overview.totalTax)} label={m.mar_total_tax_stat()} />
    </div>
  {/if}

  <Tabs
    label={m.mar_page_title()}
    tabs={pageTabItems('/marketplace')}
    active={tab}
    onchange={(id) => gotoTab('/marketplace', id, 'listings')}
  />

  {#if tab === 'listings'}
    <MarketListings {canModerate} {onOpenMember} onWithdrawn={loadOverview} />
  {:else if tab === 'history'}
    <MarketHistory {onOpenMember} />
  {:else if tab === 'stats'}
    <MarketStats {onOpenMember} />
  {/if}
  {#if settingsOpened}
    <div class:hidden={tab !== 'settings'}><MarketSettings {canManage} /></div>
  {/if}
</ModulePage>
