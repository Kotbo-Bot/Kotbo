<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { BIRTHDAY_MESSAGE_MAX, DEFAULT_BIRTHDAY_SETTINGS, type BirthdaySettings } from '@kotbo/shared';
  import {
    createBirthdayRole,
    fetchBirthdaysData,
    fetchDiscordChannels,
    updateBirthdayConfig,
    type BirthdaysData,
  } from '../lib/api';
  import { toast } from '../lib/stores/toast.svelte';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { authStore } from '../lib/stores/auth.svelte';
  import { unsavedChanges } from '../lib/stores/unsavedChanges.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import Papicon from '../lib/components/Papicon.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import Modal from '../lib/components/Modal.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import Tabs, { type TabItem } from '../lib/components/ui/Tabs.svelte';
  import BirthdayStatusPanel from '../lib/components/birthdays/BirthdayStatusPanel.svelte';
  import BirthdayOverviewTab from '../lib/components/birthdays/BirthdayOverviewTab.svelte';
  import BirthdayAnnouncementTab from '../lib/components/birthdays/BirthdayAnnouncementTab.svelte';
  import BirthdayRewardsTab from '../lib/components/birthdays/BirthdayRewardsTab.svelte';
  import BirthdayMembersTab from '../lib/components/birthdays/BirthdayMembersTab.svelte';
  import { m } from '../lib/i18n';
  import {
    imageValid,
    messagesValid,
    tabDirty,
    toForm,
    toSettings,
    type BirthdayForm,
    type BirthdayTab,
  } from '../lib/birthdayForm';

  let loading = $state(true);
  let data = $state<BirthdaysData | null>(null);
  let savedForm = $state<BirthdayForm>(toForm(DEFAULT_BIRTHDAY_SETTINGS));
  let form = $state<BirthdayForm>(toForm(DEFAULT_BIRTHDAY_SETTINGS));
  let textChannels = $state<Array<{ id: string; name: string }>>([]);
  let creatingRole = $state(false);
  let panelChannelId = $state('');
  let panelText = $state('');

  const canManageSettings = $derived(
    !!dashboardStore.state.featureAccess?.birthdays?.canConfigure
      || !!dashboardStore.state.access?.canManageSettings
  );

  const configDirty = $derived(JSON.stringify(toSettings(form)) !== JSON.stringify(toSettings(savedForm)));

  let activeTab = $state<BirthdayTab>('overview');

  /** Sur grand écran, l'état du module reste à côté du contenu ; sinon il s'ouvre en fenêtre. */
  const wide = new MediaQuery('min-width: 64rem');
  let statusOpen = $state(false);

  const formMessagesValid = $derived(messagesValid(form));
  const formValid = $derived(formMessagesValid && imageValid(form));

  const tabItems = $derived<TabItem[]>([
    { id: 'overview', label: m.bdy_tab_overview(), icon: 'Gift' },
    {
      id: 'announcement',
      label: m.bdy_tab_announcement(),
      icon: 'Megaphone',
      badge: !formValid ? m.bdy_tab_to_fix() : tabDirty('announcement', form, savedForm) ? m.bdy_tab_modified() : undefined,
    },
    { id: 'rewards', label: m.bdy_tab_rewards(), icon: 'Award', badge: tabDirty('rewards', form, savedForm) ? m.bdy_tab_modified() : undefined },
    { id: 'members', label: m.bdy_tab_members(), icon: 'Calendar', badge: tabDirty('members', form, savedForm) ? m.bdy_tab_modified() : undefined },
  ]);

  /** @everyone porte l'id du serveur : il n'a rien à faire comme rôle d'anniversaire. */
  const assignableRoles = $derived<Array<{ id: string; name: string }>>(
    (dashboardStore.state.discordRoles || []).filter((role: { id: string }) => role.id !== authStore.selectedGuildId)
  );

  const channelOptions = $derived(textChannels.map((channel) => ({ id: channel.id, name: `#${channel.name}` })));

  function applyConfig(next: BirthdaySettings) {
    savedForm = toForm(next);
    form = toForm(next);
  }

  async function load() {
    const result = await fetchBirthdaysData();
    if (result) {
      data = result;
      applyConfig(result.config);
    } else {
      toast.error(m.bdy_load_error());
    }
    loading = false;
  }

  /**
   * Crée un rôle que le bot peut donner et l'enregistre aussitôt côté serveur.
   * Seul le rôle est repris : le reste du formulaire, en cours de saisie et pas
   * encore enregistré, ne doit pas disparaître sous le clic.
   */
  async function createRole() {
    creatingRole = true;
    try {
      const result = await createBirthdayRole();
      if (!result) return;
      // La liste des rôles d'abord : le sélecteur pointerait sinon sur un rôle
      // qu'il ne connaît pas encore et afficherait son identifiant brut.
      await dashboardStore.refresh();
      savedForm.roleId = result.config.roleId ?? '';
      form.roleId = result.config.roleId ?? '';
      if (data) data = { ...data, roleManageable: result.roleManageable };
    } finally {
      creatingRole = false;
    }
  }

  /** Appelé par la barre « Modifications non enregistrées » du layout. */
  async function saveConfig(): Promise<boolean> {
    if (!formValid) {
      toast.error(formMessagesValid ? m.bdy_image_invalid() : m.bdy_message_too_long({ max: BIRTHDAY_MESSAGE_MAX }));
      return false;
    }
    const result = await updateBirthdayConfig(toSettings(form));
    if (!result) return false;
    applyConfig(result.config);
    if (data) data = { ...data, config: result.config, roleManageable: result.roleManageable };
    return true;
  }

  $effect(() => {
    if (configDirty && canManageSettings) {
      untrack(() => {
        unsavedChanges.register({
          id: 'birthdays',
          label: m.bdy_unsaved_label(),
          onSave: () => saveConfig(),
          onReset: () => { form = toForm(toSettings(savedForm)); },
        });
      });
    } else if (!configDirty) {
      untrack(() => unsavedChanges.release('birthdays'));
    }
  });

  onMount(async () => {
    await load();
    const channels = await fetchDiscordChannels().catch(() => null);
    textChannels = channels?.textChannels ?? [];
  });

  onDestroy(() => unsavedChanges.release('birthdays'));
</script>

{#snippet statusPanel()}
  <BirthdayStatusPanel {data} {loading} {channelOptions} roles={assignableRoles} />
{/snippet}

<ModulePage
  title={m.bdy_page_title()}
  description={m.bdy_page_desc()}
  icon="gift"
  featureKey="birthdays"
>
  {#if !wide.current}
    <div class="mb-4">
      <Button size="sm" icon="List" onclick={() => (statusOpen = true)}>{m.bdy_status_title()}</Button>
    </div>
    <Modal bind:open={statusOpen} onClose={() => (statusOpen = false)} title={m.bdy_status_title()}>
      {@render statusPanel()}
    </Modal>
  {/if}

  <!-- Sur grand écran, l'état du module reste à côté du contenu, quel que soit l'onglet. -->
  <div class="lg:grid lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
    <div class="min-w-0">
      <Tabs label={m.bdy_tabs_label()} tabs={tabItems} active={activeTab} onchange={(id) => (activeTab = id as BirthdayTab)} class="mb-6" />

      {#if loading}
        <div class="space-y-6">
          <Skeleton height="80px" />
          <Skeleton height="300px" />
        </div>
      {:else if !data}
        <EmptyState icon="gift" title={m.bdy_load_error()} actionLabel={m.bdy_retry()} onAction={() => { loading = true; void load(); }} />
      {:else if activeTab === 'overview'}
        <BirthdayOverviewTab {data} onNavigate={(tab) => (activeTab = tab)} />
      {:else if activeTab === 'announcement'}
        <BirthdayAnnouncementTab bind:form {canManageSettings} {channelOptions} />
      {:else if activeTab === 'rewards'}
        <BirthdayRewardsTab
          bind:form
          {canManageSettings}
          roles={assignableRoles}
          giftItems={data.giftItems}
          roleManageable={data.roleManageable}
          savedRoleId={savedForm.roleId}
          {creatingRole}
          onCreateRole={createRole}
        />
      {:else}
        <BirthdayMembersTab bind:form bind:panelChannelId bind:panelText {canManageSettings} {channelOptions} />
      {/if}
    </div>

    {#if wide.current}
      <aside class="sticky top-4 space-y-4" aria-label={m.bdy_status_title()}>
        <section class="bg-surface-container-low/40 border border-outline-variant/30 p-4 rounded-xl space-y-3">
          <h3 class="text-sm font-semibold flex items-center gap-2"><Papicon icon="List" size={15} /> {m.bdy_status_title()}</h3>
          {@render statusPanel()}
        </section>
      </aside>
    {/if}
  </div>
</ModulePage>
