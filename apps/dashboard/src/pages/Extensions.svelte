<script lang="ts">
  /**
   * Extensions : les services qu'un serveur ajoute à la demande. Ce sont des
   * modules du registre marqués `extension`, éteints tant qu'on ne les installe pas.
   */
  import { router } from 'tinro';
  import { getModuleDefinition } from '@kotbo/contracts';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import { Button, Callout, EmptyState, SectionCard } from '../lib/components/ui';
  import { updateModuleStatus } from '../lib/api';
  import { dashboardStore } from '../lib/stores/dashboard.svelte';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import { moduleDescription, moduleName } from '../lib/moduleLabels';
  import { m } from '../lib/i18n';

  interface Extension {
    id: string;
    name: string;
    description: string;
    status: 'active' | 'inactive' | 'error';
    lockedByPlan?: boolean;
  }

  const extensions = $derived(
    ((dashboardStore.state.modules ?? []) as Extension[]).filter((mod) => getModuleDefinition(mod.id)?.extension),
  );
  const canManage = $derived(!!dashboardStore.state.access?.canManageSettings);
  let pending = $state<string | null>(null);

  const settingsPath = (id: string) => getModuleDefinition(id)?.paths?.[0] ?? '/extensions';

  async function setInstalled(extension: Extension, installed: boolean) {
    const name = moduleName(extension.id, extension.name);
    if (!installed && !(await confirmDialog.danger(m.ext_uninstall_title({ name }), m.ext_uninstall_desc()))) return;
    pending = extension.id;
    try {
      // `false` = refus : l'appel ne lève pas.
      if (!(await updateModuleStatus(extension.id, installed ? 'active' : 'inactive'))) {
        toast.error(m.ext_error({ name }));
        return;
      }
      await dashboardStore.refresh();
      toast.success(installed ? m.ext_installed({ name }) : m.ext_uninstalled({ name }));
      if (installed) router.goto(settingsPath(extension.id));
    } catch {
      toast.error(m.ext_error({ name }));
    } finally {
      pending = null;
    }
  }
</script>

<ModulePage title={m.nav_extensions()} description={m.ext_subtitle()} icon="zap" featureKey="settings">
  {#if extensions.length === 0}
    <EmptyState icon="inbox" title={m.ext_empty()} reason="read-only" />
  {:else}
    <div class="grid gap-4 md:grid-cols-2">
      {#each extensions as extension (extension.id)}
        {@const installed = extension.status === 'active'}
        <SectionCard title={moduleName(extension.id, extension.name)} description={moduleDescription(extension.id, extension.description)}>
          <div class="px-5 pb-5 pt-3 space-y-3">
            {#if extension.lockedByPlan}
              <Callout variant="warning" title={m.ext_locked()} />
            {/if}
            <div class="flex flex-wrap gap-2">
              {#if installed}
                <Button size="sm" variant="primary" onclick={() => router.goto(settingsPath(extension.id))}>{m.ext_configure()}</Button>
                <Button size="sm" variant="ghost" loading={pending === extension.id} disabled={!canManage} onclick={() => setInstalled(extension, false)}>{m.ext_uninstall()}</Button>
              {:else}
                <Button size="sm" variant="primary" loading={pending === extension.id} disabled={!canManage || !!extension.lockedByPlan} onclick={() => setInstalled(extension, true)}>{m.ext_install()}</Button>
              {/if}
            </div>
          </div>
        </SectionCard>
      {/each}
    </div>
  {/if}
</ModulePage>
