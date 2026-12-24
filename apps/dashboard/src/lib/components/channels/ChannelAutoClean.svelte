<script lang="ts">
  /**
   * Nettoyage automatique d'un salon : une tâche planifiée CHANNEL_RESET ciblant
   * ce salon (le bot le clone puis supprime l'original). Même API que la page
   * « Tâches planifiées » ; ici on n'expose que les fréquences prédéfinies.
   */
  import { Button, Callout, SectionCard } from '../ui';
  import FormSelect from '../FormSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import { createSchedule, deleteSchedule, fetchSchedules, updateSchedule } from '../../api';
  import { authStore } from '../../stores/auth.svelte';
  import { m, dateLocale } from '../../i18n';

  type Schedule = { id: string; type: string; cron: string; targetId: string | null; enabled: boolean; lastRun: string | null };

  let { channelId, channelName }: { channelId: string; channelName: string } = $props();

  let task = $state<Schedule | null>(null);
  let cron = $state('0 0 * * *');
  let loading = $state(false);
  let busy = $state(false);

  const presets = $derived([
    { value: '0 * * * *', label: m.schedules_freq_hourly() },
    { value: '0 0 * * *', label: m.schedules_freq_daily() },
    { value: '0 0 * * 0', label: m.schedules_freq_weekly() },
    { value: '0 0 1 * *', label: m.schedules_freq_monthly() },
  ]);
  // Une tâche créée depuis la page dédiée peut avoir un cron libre : on le garde affiché tel quel.
  const options = $derived(presets.some((p) => p.value === cron) ? presets : [...presets, { value: cron, label: cron }]);

  $effect(() => {
    void channelId;
    void load();
  });

  async function load() {
    loading = true;
    try {
      const all = ((await fetchSchedules(authStore.selectedGuildId ?? '')) ?? []) as Schedule[];
      task = all.find((s) => s.type === 'CHANNEL_RESET' && s.targetId === channelId) ?? null;
      if (task) cron = task.cron;
    } catch {
      task = null;
    } finally {
      loading = false;
    }
  }

  async function run(action: () => Promise<unknown>) {
    busy = true;
    try {
      await action();
      await load();
    } finally {
      busy = false;
    }
  }

  const enable = () =>
    run(() => createSchedule({ name: m.chd_clean_task_name({ name: channelName }), type: 'CHANNEL_RESET', cron, targetId: channelId, enabled: true }));
  const changeCron = () => task && run(() => updateSchedule(task!.id, { cron }));
  const toggle = (enabled: boolean) => task && run(() => updateSchedule(task!.id, { enabled }));
  const remove = () => task && run(() => deleteSchedule(task!.id));
</script>

<SectionCard title={m.chd_clean_title()} description={m.chd_clean_desc()}>
  <div class="space-y-4">
    <Callout variant="warning">{m.chd_clean_warning()}</Callout>

    <label class="block space-y-1">
      <span class="text-xs font-semibold text-on-surface-variant">{m.chd_clean_frequency()}</span>
      <FormSelect ariaLabel={m.chd_clean_frequency()} bind:value={cron} disabled={loading || busy} onchange={() => task && changeCron()}>
        {#each options as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </FormSelect>
    </label>

    {#if task}
      <div class="flex items-center justify-between gap-3">
        <span class="text-sm text-on-surface">{m.chd_clean_enabled()}</span>
        <ToggleSwitch checked={task.enabled} disabled={busy} onToggle={toggle} ariaLabel={m.chd_clean_enabled()} />
      </div>
      <p class="text-xs text-on-surface-variant">
        {task.lastRun ? m.chd_clean_last_run({ date: new Date(task.lastRun).toLocaleString(dateLocale()) }) : m.chd_clean_never()}
      </p>
      <Button size="sm" variant="danger" icon="trash" disabled={busy} onclick={remove}>{m.chd_clean_remove()}</Button>
    {:else}
      <Button variant="primary" icon="plus" disabled={loading || busy} onclick={enable}>{m.chd_clean_enable()}</Button>
    {/if}
  </div>
</SectionCard>
