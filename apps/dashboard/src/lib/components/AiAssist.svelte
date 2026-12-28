<!--
  Aide IA posée à côté d'un champ ou d'un dossier : une consigne facultative,
  une proposition à relire, puis « utiliser » ou « copier ». Rien n'est envoyé
  ni enregistré d'ici. Invisible si l'offre, le module ou le droit manquent.
-->
<script lang="ts">
  import { errorMessage } from '@kotbo/shared';
  import { authStore } from '../stores/auth.svelte';
  import { toast } from '../stores/toast.svelte';
  import { m, getLocale } from '../i18n';
  import { fetchAssistTasks, requestAssist, type AssistTaskId } from '../api/ai';
  import { pseudonymise } from './analytics/aiDigest';
  import Button from './ui/Button.svelte';

  let {
    task,
    context = () => '',
    names = [],
    onuse,
    label = '',
    class: className = '',
  }: {
    task: AssistTaskId;
    /** Lu au moment de rédiger : ce que la personne a sous les yeux. */
    context?: () => string;
    /** Membres cités dans le contexte : ils ne partent pas chez le fournisseur. */
    names?: string[];
    onuse?: (text: string) => void;
    label?: string;
    class?: string;
  } = $props();

  let available = $state(false);
  let open = $state(false);
  let busy = $state(false);
  let instruction = $state('');
  let result = $state('');
  let error = $state('');

  $effect(() => {
    void authStore.selectedGuildId;
    const wanted = task;
    fetchAssistTasks().then((tasks) => (available = tasks.includes(wanted)));
  });

  async function generate() {
    const { text, restore } = pseudonymise(context().slice(0, 12000), names);
    if (!text.trim() && !instruction.trim()) {
      error = m.aia_nothing();
      return;
    }
    busy = true;
    error = '';
    try {
      result = restore((await requestAssist(task, text.slice(0, 12000), instruction.trim(), getLocale())).text);
    } catch (err) {
      error = errorMessage(err) || m.common_error();
    } finally {
      busy = false;
    }
  }

  function use() {
    onuse?.(result);
    open = false;
  }

  async function copy() {
    await navigator.clipboard.writeText(result);
    toast.success(m.aia_copied());
  }
</script>

{#if available}
  <div class="flex flex-col items-start gap-2 {className}">
    <Button variant="ghost" size="sm" icon="sparkles" aria-expanded={open} onclick={() => (open = !open)}>{label || m.aia_button()}</Button>
    {#if open}
      <div class="w-full min-w-64 space-y-2 rounded-xl border border-outline-variant/40 bg-surface-container-low/40 p-3">
        <textarea class="input resize-y" rows="2" maxlength="500" aria-label={m.aia_instruction()} placeholder={m.aia_instruction()} bind:value={instruction}></textarea>
        <Button size="sm" variant="primary" loading={busy} onclick={generate}>{m.aia_generate()}</Button>
        {#if error}<p class="text-sm text-error" role="alert">{error}</p>{/if}
        {#if result}
          <textarea class="input resize-y" rows="8" aria-label={m.aia_result()} bind:value={result}></textarea>
          <div class="flex flex-wrap gap-2">
            {#if onuse}<Button size="sm" variant="primary" onclick={use}>{m.aia_use()}</Button>{/if}
            <Button size="sm" variant="ghost" onclick={copy}>{m.aia_copy()}</Button>
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}
