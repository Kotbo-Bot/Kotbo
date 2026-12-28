<script lang="ts">
  import AiAssist from '../lib/components/AiAssist.svelte';
  import { onMount } from 'svelte';
  import { fetchDiscordChannels } from '../lib/api';
  import {
    addDailyQuestion,
    approveDailyQuestion,
    deleteDailyQuestion,
    deleteDailyQuestionSeries,
    fetchDailyQuestions,
    saveDailyQuestionSeries,
    type DailyQuestionItem,
    type DailyQuestionSeries,
    type DailyQuestionSeriesSettings,
  } from '../lib/api/dailyQuestions';
  import { confirmDialog } from '../lib/stores/confirmDialog.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import EmptyState from '../lib/components/EmptyState.svelte';
  import Skeleton from '../lib/components/Skeleton.svelte';
  import Modal from '../lib/components/Modal.svelte';
  import ChannelSelect from '../lib/components/ChannelSelect.svelte';
  import ToggleSwitch from '../lib/components/ToggleSwitch.svelte';
  import Button from '../lib/components/ui/Button.svelte';
  import { m, dateLocale } from '../lib/i18n';

  let loading = $state(true);
  let saving = $state(false);
  let series = $state<DailyQuestionSeries[]>([]);
  let channels = $state<Array<{ id: string; name: string }>>([]);

  let seriesOpen = $state(false);
  let editingId = $state<string | null>(null);
  let form = $state<DailyQuestionSeriesSettings>(blank());

  let questionFor = $state<string | null>(null);
  let prompt = $state('');
  let choices = $state('');
  let answer = $state('');

  /** `datetime-local` attend l'heure du navigateur, sans fuseau. */
  function toLocal(iso: string | Date): string {
    const date = new Date(iso);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  }

  function blank(): DailyQuestionSeriesSettings {
    return {
      name: '', channelId: '', enabled: true, intervalHours: 24, revealAfterHours: 23,
      rewardCoins: 0, rewardXp: 0, rewardClanPoints: 0, allowMemberSubmissions: false, nextRunAt: toLocal(new Date()),
    };
  }

  async function load() {
    const data = await fetchDailyQuestions().catch(() => null);
    series = data?.series ?? [];
    loading = false;
  }

  onMount(async () => {
    await load();
    const data = await fetchDiscordChannels().catch(() => null);
    channels = data?.textChannels ?? [];
  });

  /** Les erreurs sont déjà annoncées par `dashboardRequest`. */
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    saving = true;
    try {
      await action();
      await load();
      return true;
    } catch {
      return false;
    } finally {
      saving = false;
    }
  }

  function openSeries(item: DailyQuestionSeries | null) {
    editingId = item?.id ?? null;
    if (item) {
      const { id: _id, questions: _questions, ...settings } = item;
      form = { ...settings, nextRunAt: toLocal(settings.nextRunAt) };
    } else {
      form = blank();
    }
    seriesOpen = true;
  }

  async function submitSeries(event: SubmitEvent) {
    event.preventDefault();
    const payload = { ...form, nextRunAt: new Date(form.nextRunAt).toISOString() };
    if (await run(() => saveDailyQuestionSeries(editingId, payload))) seriesOpen = false;
  }

  function openQuestion(seriesId: string) {
    prompt = choices = answer = '';
    questionFor = seriesId;
  }

  /** La proposition arrive en trois parties : question, choix, réponses. */
  function fillQuestion(text: string) {
    [prompt = '', choices = '', answer = ''] = text.split(/^\s*---\s*$/m).map((part) => part.trim());
    prompt = prompt.slice(0, 1000);
  }

  async function submitQuestion(event: SubmitEvent) {
    event.preventDefault();
    const seriesId = questionFor;
    if (!seriesId) return;
    const payload = { prompt, choices: choices.split('\n'), answers: answer.split('\n') };
    if (await run(() => addDailyQuestion(seriesId, payload))) questionFor = null;
  }

  async function removeSeries(item: DailyQuestionSeries) {
    if (await confirmDialog.danger(m.qotd_delete_series(), m.qotd_delete_series_hint({ name: item.name }))) {
      await run(() => deleteDailyQuestionSeries(item.id));
    }
  }

  async function removeQuestion(question: DailyQuestionItem) {
    if (await confirmDialog.danger(m.qotd_delete_question(), question.prompt)) {
      await run(() => deleteDailyQuestion(question.id));
    }
  }

  const statusLabel = (status: DailyQuestionItem['status']) => ({
    PENDING: m.qotd_status_pending(),
    QUEUED: m.qotd_status_queued(),
    OPEN: m.qotd_status_open(),
    REVEALED: m.qotd_status_revealed(),
  })[status];

  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });

  const numbers = [
    ['intervalHours', () => m.qotd_field_interval(), 1, 720],
    ['revealAfterHours', () => m.qotd_field_reveal(), 1, 720],
    ['rewardCoins', () => m.qotd_field_coins(), 0, 100000],
    ['rewardXp', () => m.qotd_field_xp(), 0, 100000],
    ['rewardClanPoints', () => m.qotd_field_clan_points(), 0, 100000],
  ] as const;
</script>

<ModulePage title={m.nav_daily_questions()} description={m.qotd_description()} featureKey="events">
  {#snippet actions()}
    <Button variant="primary" icon="Plus" onclick={() => openSeries(null)}>{m.qotd_new_series()}</Button>
  {/snippet}

  {#if loading}
    <Skeleton />
  {:else if series.length === 0}
    <EmptyState title={m.qotd_empty_title()} description={m.qotd_empty_hint()} actionLabel={m.qotd_new_series()} onAction={() => openSeries(null)} />
  {:else}
    <div class="space-y-4">
      {#each series as item (item.id)}
        <section class="card p-4 space-y-3">
          <header class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 class="font-semibold">{item.name}</h2>
              <p class="text-sm opacity-70">
                {item.enabled ? m.qotd_next({ when: when(item.nextRunAt) }) : m.qotd_paused()}
              </p>
            </div>
            <div class="flex gap-2">
              <Button size="sm" icon="Plus" onclick={() => openQuestion(item.id)}>{m.qotd_add_question()}</Button>
              <Button size="sm" variant="ghost" icon="Pencil" aria-label={m.qotd_edit_series()} onclick={() => openSeries(item)} />
              <Button size="sm" variant="ghost" icon="Trash" aria-label={m.qotd_delete_series()} onclick={() => removeSeries(item)} />
            </div>
          </header>

          {#if item.questions.length === 0}
            <p class="text-sm opacity-70">{m.qotd_no_question()}</p>
          {:else}
            <ul class="divide-y divide-white/10">
              {#each item.questions as question (question.id)}
                <li class="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div class="min-w-0">
                    <p class="break-words">{question.prompt}</p>
                    <p class="text-sm opacity-70">
                      {statusLabel(question.status)}
                      {#if question.authorName} · {question.authorName}{/if}
                      {#if question.status === 'OPEN' || question.status === 'REVEALED'} · {m.qotd_responses({ count: question.responseCount })}{/if}
                      {#if question.choices.length} · {question.choices.join(', ')}{/if}
                      {#if question.answers.length} · ✓ {question.answers.join(', ')}{/if}
                    </p>
                  </div>
                  <div class="flex gap-2">
                    {#if question.status === 'PENDING'}
                      <Button size="sm" variant="primary" disabled={saving} onclick={() => run(() => approveDailyQuestion(question.id))}>{m.qotd_approve()}</Button>
                    {/if}
                    <Button size="sm" variant="ghost" icon="Trash" aria-label={m.qotd_delete_question()} onclick={() => removeQuestion(question)} />
                  </div>
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
    </div>
  {/if}
</ModulePage>

<Modal bind:open={seriesOpen} onClose={() => seriesOpen = false} title={editingId ? m.qotd_edit_series() : m.qotd_new_series()}>
  <form class="space-y-3" onsubmit={submitSeries}>
    <label class="block space-y-1">
      <span>{m.qotd_field_name()}</span>
      <input class="input w-full" bind:value={form.name} maxlength="80" required />
    </label>
    <div class="space-y-1">
      <span>{m.qotd_field_channel()}</span>
      <ChannelSelect {channels} bind:value={form.channelId} label={m.qotd_field_channel()} />
    </div>
    <label class="block space-y-1">
      <span>{m.qotd_field_next()}</span>
      <input class="input w-full" type="datetime-local" bind:value={form.nextRunAt} required />
    </label>
    <div class="grid gap-3 sm:grid-cols-2">
      {#each numbers as [key, label, min, max] (key)}
        <label class="block space-y-1">
          <span>{label()}</span>
          <input class="input w-full" type="number" {min} {max} step="1" bind:value={form[key]} required />
        </label>
      {/each}
    </div>
    <div class="flex items-center justify-between gap-3">
      <span>{m.qotd_field_submissions()}</span>
      <ToggleSwitch checked={form.allowMemberSubmissions} onToggle={(value) => form.allowMemberSubmissions = value} />
    </div>
    <div class="flex items-center justify-between gap-3">
      <span>{m.qotd_field_enabled()}</span>
      <ToggleSwitch checked={form.enabled} onToggle={(value) => form.enabled = value} />
    </div>
    <Button type="submit" variant="primary" loading={saving} disabled={!form.channelId}>{m.qotd_save()}</Button>
  </form>
</Modal>

<Modal bind:open={() => questionFor !== null, (value) => { if (!value) questionFor = null; }} onClose={() => questionFor = null} title={m.qotd_add_question()}>
  <form class="space-y-3" onsubmit={submitQuestion}>
    <label class="block space-y-1">
      <span>{m.qotd_field_question()}</span>
      <textarea class="input w-full" rows="3" maxlength="1000" bind:value={prompt} required></textarea>
    </label>
    <label class="block space-y-1">
      <span>{m.qotd_field_choices()}</span>
      <textarea class="input w-full" rows="4" bind:value={choices}></textarea>
    </label>
    <label class="block space-y-1">
      <span>{m.qotd_field_answers()}</span>
      <textarea class="input w-full" rows="2" bind:value={answer}></textarea>
    </label>
    <AiAssist task="daily_question" context={() => prompt} onuse={fillQuestion} />
    <Button type="submit" variant="primary" loading={saving}>{m.qotd_save()}</Button>
  </form>
</Modal>
