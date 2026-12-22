<script lang="ts">
  /**
   * Journaux : les actions du staff, les événements Discord et les transcriptions
   * dans une seule page. La chronologie vit dans `LogsFeed`, les réglages dans
   * `/logs/settings`. Restent ici deux outils plus anciens, gardés en onglets :
   * les modifications structurelles du serveur et l'AutoMod de Discord.
   */
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import { m } from '../lib/i18n';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { resolveTabFromUrl, gotoTab } from '../lib/tabRouting';
  import { Button, Tabs } from '../lib/components/ui';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import RefreshButton from '../lib/components/RefreshButton.svelte';
  import DiscordAutomodEvents from '../lib/components/automod/DiscordAutomodEvents.svelte';
  import AuditDiffViewer from '../lib/components/logs/AuditDiffViewer.svelte';
  import LogsFeed from '../lib/components/logs/LogsFeed.svelte';
  import LogSourceSwitch from '../lib/components/logs/LogSourceSwitch.svelte';
  import RoleModal from '../lib/components/RoleModal.svelte';
  import TranscriptsList from '../lib/components/transcripts/TranscriptsList.svelte';
  import { paramsToView } from '../lib/logs/logsView';
  import type { LogSourceKey } from '../lib/logs/types';
  import '../lib/components/logs/logsPage.css';

  const TABS = ['logs', 'transcripts', 'audit', 'config', 'automod'] as const;
  type LogsTab = (typeof TABS)[number];

  const tab = $derived(resolveTabFromUrl('/logs', TABS, 'logs', $router.path) as LogsTab);
  // La page des réglages vit à la même adresse de base, dans son propre fichier.
  const isSettings = $derived($router.path.startsWith('/logs/settings'));

  // La configuration a sa page à part ; l'ancienne adresse y renvoie.
  $effect(() => {
    if (tab === 'config') router.goto('/logs/settings', true);
  });

  const params = new URLSearchParams(window.location.search);
  const initial = paramsToView(params);
  const initialEntry = params.get('entry');
  // Les outils de la chronologie s'affichent dans l'en-tête, mais leur état vit dans `LogsFeed`.
  let toolsSlot = $state<HTMLElement>();
  let feedSource = $state<'staff' | 'discord'>(initial.source);

  const canWriteTranscripts = $derived(
    !!dashboardStore.state.featureAccess?.logs?.canModerate ||
      !!dashboardStore.state.featureAccess?.logs?.canConfigure ||
      !!dashboardStore.state.access?.canManageSettings,
  );
  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.logs?.canConfigure ||
      !!dashboardStore.state.featureAccess?.settings?.canConfigure ||
      !!dashboardStore.state.access?.canManageSettings,
  );

  const source = $derived<LogSourceKey>(tab === 'transcripts' ? 'transcripts' : feedSource);
  function pickSource(next: LogSourceKey) {
    if (next === 'transcripts') {
      gotoTab('/logs', 'transcripts', 'logs');
      return;
    }
    feedSource = next;
    if (tab !== 'logs') gotoTab('/logs', 'logs', 'logs');
  }

  const secondary = $derived(tab === 'audit' || tab === 'automod');

  onMount(() => {
    void dashboardStore.ensureFullState();
  });
</script>

{#if !isSettings && tab !== 'config'}
  <ModulePage title={m.lg_page_title()} icon="List" featureKey="logs">
    {#snippet actions()}
      {#if !secondary}<LogSourceSwitch value={source} onchange={pickSource} />{/if}
      <div bind:this={toolsSlot} class="contents"></div>
      <RefreshButton onClick={() => dashboardStore.refresh()} loading={dashboardStore.state.loading} label={m.common_refresh()} />
      {#if canManageSettings}
        <Button icon="sliders-horizontal" href="/logs/settings" data-tip={m.lgj_settings_tip()} data-tip-pos="bend">{m.lgj_settings()}</Button>
      {/if}
    {/snippet}

    {#if secondary}
      <Tabs
        label={m.lg_page_title()}
        tabs={[
          { id: 'logs', label: m.lg_tab_journal(), icon: 'file-text' },
          { id: 'audit', label: m.audit_tab(), icon: 'history' },
          { id: 'automod', label: m.dam_tab(), icon: 'shield-alert' },
        ]}
        active={tab}
        onchange={(id) => gotoTab('/logs', id, 'logs')}
      />
      {#if tab === 'audit'}<AuditDiffViewer />{:else}<DiscordAutomodEvents />{/if}
    {:else}
      {#if tab === 'transcripts'}
        <div class="lgj-enter flex flex-col gap-4">
          <TranscriptsList canWrite={canWriteTranscripts} />
        </div>
      {:else}
        <LogsFeed {toolsSlot} source={feedSource} onsource={pickSource} {initial} {initialEntry} initialViewToken={params.get('view')} {canWriteTranscripts} />
      {/if}
      <p class="mt-2 flex flex-wrap gap-4 text-sm text-on-surface-variant">
        <a class="font-semibold text-primary hover:underline" href="/logs/audit">{m.audit_tab()}</a>
        <a class="font-semibold text-primary hover:underline" href="/logs/automod">{m.dam_tab()}</a>
      </p>
    {/if}
    <RoleModal />
  </ModulePage>
{/if}
