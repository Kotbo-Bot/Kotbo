<!-- Pilotage d'un quiz : la question en cours, les commandes, le classement et le déroulé. -->
<script lang="ts">
  import { router } from 'tinro';
  import Papicon from '../Papicon.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import { Button, EmptyState, SectionCard } from '../ui';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { m } from '../../i18n';
  import { quizPosition, type QuizQuestion } from './quizPosition';

  type Participant = {
    id: string;
    userId: string;
    userTag: string | null;
    username: string | null;
    score: number;
    profile?: { displayName?: string | null; avatarUrl?: string | null } | null;
  };

  const {
    status,
    questions,
    participants,
    stats,
    busy,
    editHref,
    onstep,
  }: {
    status: string;
    questions: QuizQuestion[];
    participants: Participant[];
    stats: { questionId?: string; responses?: Array<{ userId: string; optionIndex: number; isCorrect: boolean }> } | null;
    busy: boolean;
    editHref: string;
    onstep: (path: '/next' | '/prev') => void;
  } = $props();

  const pos = $derived(quizPosition(status, questions));
  const current = $derived(pos.current);
  // Des stats d'une autre question (réponse en retard) ne doivent pas s'afficher sur celle-ci.
  const responses = $derived(current && stats?.questionId === current.id ? stats.responses ?? [] : []);
  const counts = $derived((current?.options ?? []).map((_, i) => responses.filter((r) => r.optionIndex === i).length));
  const answerOf = $derived(new Map(responses.map((r) => [r.userId, r])));
  const letter = (i: number) => String.fromCharCode(65 + i);
  const nameOf = (p: Participant) => p.profile?.displayName || p.username || p.userTag;
</script>

<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
  <section class="rounded-xl border border-outline-variant bg-surface-container-low lg:col-span-2" aria-live="polite">
    <header class="space-y-3 border-b border-outline-variant p-5">
      <div class="flex items-center justify-between gap-3 text-sm text-on-surface-variant">
        <span>
          {#if pos.phase === 'running'}{m.evc_progression_value({ current: pos.number, total: questions.length })}
          {:else if pos.phase === 'finished'}{m.evq_finished()}
          {:else}{m.evq_not_started({ count: questions.length })}{/if}
        </span>
        {#if pos.phase === 'running'}<span>{m.evq_answers_count({ count: responses.length })}</span>{/if}
      </div>
      <div class="flex gap-1" aria-hidden="true">
        {#each questions as q (q.id)}
          <span class="h-1.5 flex-1 rounded-full {q.status === 'COMPLETED' || pos.phase === 'finished' ? 'bg-primary' : q.status === 'ONGOING' ? 'bg-success' : 'bg-surface-container-highest'}"></span>
        {/each}
      </div>
    </header>

    <div class="space-y-5 p-5">
      {#if pos.phase === 'draft'}
        <EmptyState icon="Megaphone" title={m.evq_publish_first()} description={m.evq_publish_first_desc()} actionLabel={m.evc_btn_edit()} onAction={() => router.goto(editHref)} />
      {:else if current}
        <h2 class="text-xl font-semibold text-on-surface">{current.text}</h2>
        {#if current.imageUrl}
          <img src={current.imageUrl} alt="" class="max-h-64 rounded-lg object-contain" />
        {/if}
        <ul class="space-y-2">
          {#each current.options as option, i (i)}
            {@const correct = i === current.correctOptionIndex}
            {@const percent = responses.length ? Math.round((counts[i] / responses.length) * 100) : 0}
            <li class="relative overflow-hidden rounded-lg border {correct ? 'border-success/50' : 'border-outline-variant'}">
              <span class="absolute inset-y-0 left-0 transition-all duration-500 {correct ? 'bg-success/15' : 'bg-primary/10'}" style:width="{percent}%"></span>
              <span class="relative flex items-center gap-3 px-4 py-3">
                <span class="w-5 shrink-0 font-semibold text-on-surface-variant">{letter(i)}</span>
                <span class="min-w-0 flex-1 text-on-surface">{option}</span>
                {#if correct}<span class="flex items-center gap-1 text-xs font-medium text-success"><Papicon icon="Check" size={14} />{m.evq_correct()}</span>{/if}
                {#if pos.phase === 'running'}<span class="w-20 shrink-0 text-right text-sm text-on-surface-variant">{counts[i]} ({percent} %)</span>{/if}
              </span>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="text-on-surface-variant">{m.evq_finished_desc()}</p>
      {/if}
    </div>

    {#if pos.phase === 'ready' || pos.phase === 'running'}
      <footer class="flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant p-4">
        <Button variant="secondary" icon="SkipBack" disabled={pos.number <= 1 || busy} disabledReason={m.evc_first_question_reason()} onclick={() => onstep('/prev')}>{m.evc_btn_prev_question()}</Button>
        <Button variant="primary" icon={pos.phase === 'ready' ? 'Play' : pos.isLast ? 'Flag' : 'SkipForward'} loading={busy} onclick={() => onstep('/next')}>
          {pos.phase === 'ready' ? m.evq_start() : pos.isLast ? m.evc_btn_finish_quiz() : m.evc_btn_next_question()}
        </Button>
      </footer>
    {/if}
  </section>

  <div class="space-y-4">
    <SectionCard title={m.evq_ranking({ count: participants.length })} icon="Trophy" flush>
      {#if participants.length}
        <ol class="max-h-96 divide-y divide-outline-variant overflow-y-auto">
          {#each participants as p, i (p.id)}
            {@const answer = answerOf.get(p.userId)}
            <li class="flex items-center gap-3 px-4 py-2">
              <span class="w-6 shrink-0 text-sm text-on-surface-variant">{i + 1}</span>
              <span class="min-w-0 flex-1">
                <UserDisplay userId={p.userId} name={nameOf(p)} avatarUrl={p.profile?.avatarUrl} size="sm" onClick={memberCaseModal.opener(nameOf(p))} />
              </span>
              {#if pos.phase === 'running'}
                <span class="shrink-0 text-xs font-medium {!answer ? 'text-on-surface-variant' : answer.isCorrect ? 'text-success' : 'text-error'}">
                  {answer ? letter(answer.optionIndex) : m.evq_waiting()}
                </span>
              {/if}
              <span class="shrink-0 text-sm font-semibold text-primary">{m.evc_score_points({ count: p.score })}</span>
            </li>
          {/each}
        </ol>
      {:else}
        <EmptyState icon="Users" title={m.evc_no_participants()} reason="accumulating" />
      {/if}
    </SectionCard>

    <SectionCard title={m.evq_rundown()} icon="List" flush>
      <ol class="max-h-72 overflow-y-auto py-1">
        {#each questions as q, i (q.id)}
          <li class="flex items-center gap-3 px-4 py-1.5 text-sm {q.status === 'ONGOING' ? 'bg-success/10 font-semibold text-on-surface' : 'text-on-surface-variant'}" aria-current={q.status === 'ONGOING' ? 'step' : undefined}>
            <span class="w-6 shrink-0">{i + 1}</span>
            <span class="min-w-0 flex-1 truncate">{q.text}</span>
            {#if q.status === 'COMPLETED'}<Papicon icon="Check" size={14} />{/if}
          </li>
        {/each}
      </ol>
    </SectionCard>
  </div>
</div>
