<script lang="ts">
  import { m } from '../i18n';
  /**
   * Écran affiché à la place d'une page dont le module est éteint.
   *
   * Sans lui, l'URL restait atteignable : la page se montait, appelait son API,
   * recevait un 403 et affichait une erreur générique - l'administrateur n'avait
   * aucun moyen de comprendre qu'il s'agissait d'un module coupé, ni où le
   * rallumer.
   */
  import { getModuleDefinition, isModulePaused } from '@kotbo/contracts';
  import { dashboardStore } from '../stores/dashboard.svelte';
  import { updateModuleStatus } from '../api';
  import { toast } from '../stores/toast.svelte';
  import Button from './ui/Button.svelte';
  import Callout from './ui/Callout.svelte';

  const { moduleKey = '' }: { moduleKey?: string } = $props();

  const definition = $derived(getModuleDefinition(moduleKey));

  const paused = $derived(isModulePaused(moduleKey));

  const canEnable = $derived(
    !paused && (!!dashboardStore.state.access?.canManageSettings
      || !!dashboardStore.state.featureAccess?.modules?.canConfigure),
  );

  let enabling = $state(false);

  async function enable() {
    if (!canEnable || enabling) return;
    enabling = true;
    const ok = await updateModuleStatus(moduleKey, 'active');
    enabling = false;
    if (!ok) {
      toast.error(m.mdn_activation_failed());
      return;
    }
    toast.success(m.mdn_module_enabled({ name: definition?.name ?? moduleKey }));
    await dashboardStore.refresh();
  }
</script>

<!-- Meme en-tete et meme encadre que ModulePage. -->
<div class="flex flex-col gap-6">
  <header>
    <h1 class="text-2xl font-semibold tracking-tight text-on-surface font-headline leading-tight">
      {definition?.name ?? moduleKey}
    </h1>
    {#if definition?.description}
      <p class="mt-1 max-w-prose text-sm text-on-surface-variant">{definition.description}</p>
    {/if}
  </header>

  <Callout
    variant="warning"
    title={paused ? m.mdn_paused_title({ name: definition?.name ?? moduleKey }) : m.mp_module_off_title()}
  >
    {paused ? m.mdn_paused_body() : m.mdn_off_body()}
    {#snippet actions()}
      <Button href="/modules" variant="secondary" size="sm">{m.mdn_see_modules()}</Button>
      {#if canEnable}
        <Button variant="primary" size="sm" icon="power" loading={enabling} onclick={enable}>
          {m.mp_module_off_action()}
        </Button>
      {/if}
    {/snippet}
  </Callout>
</div>
