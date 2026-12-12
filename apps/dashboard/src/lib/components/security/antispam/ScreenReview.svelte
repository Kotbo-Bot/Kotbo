<script lang="ts">
  import { onMount } from 'svelte';
  import { m } from '../../../i18n';
  import { authStore } from '../../../stores/auth.svelte';
  import { dashboardStore } from '../../../stores/dashboard.svelte';
  import { fetchSpamSamples, decideSpamSample } from '../../../api';
  import { toast } from '../../../stores/toast.svelte';
  import { Button, Callout, EmptyState } from '../../ui';
  import { formatRelative } from '../../staff/format';
  import type { SpamConfig, SpamSample, SpamStats } from './types';

  let { config, stats, ondecided }: { config: SpamConfig; stats: SpamStats | null; ondecided: () => void } = $props();

  const SIGNAL_LABELS: Record<string, string> = {
    get no_typing() { return m.asp_sig_no_typing(); },
    get paste_burst() { return m.asp_sig_paste_burst(); },
    get inhuman_rate() { return m.asp_sig_inhuman_rate(); },
    get regular_intervals() { return m.asp_sig_regular_intervals(); },
    get cross_channel_burst() { return m.asp_sig_cross_channel_burst(); },
    get attachment_flood() { return m.asp_sig_attachment_flood(); },
    get near_duplicate() { return m.asp_sig_near_duplicate(); },
    get repeat_identical() { return m.asp_sig_repeat_identical(); },
    get mention_burst() { return m.asp_sig_mention_burst(); },
    get everyone_attempt() { return m.asp_sig_everyone_attempt(); },
    get unicode_obfuscation() { return m.asp_sig_unicode_obfuscation(); },
    get invite_link() { return m.asp_sig_invite_link(); },
    get first_message_link() { return m.asp_sig_first_message_link(); },
    get link_from_newcomer() { return m.asp_sig_link_from_newcomer(); },
  };

  let samples = $state<SpamSample[]>([]);
  let pendingOnly = $state(true);
  let decidingId = $state<string | null>(null);

  const channels = $derived((dashboardStore.state.discordChannels ?? []) as { id: string; name: string }[]);

  async function loadSamples() {
    if (!authStore.selectedGuildId) return;
    try {
      const res = await fetchSpamSamples({ pendingOnly }, authStore.selectedGuildId);
      samples = res?.samples ?? [];
    } catch {
      toast.error(m.asp_detections_load_error());
    }
  }

  async function decide(sample: SpamSample, truePositive: boolean) {
    if (decidingId) return;
    decidingId = sample.id;
    try {
      await decideSpamSample(sample.id, truePositive, authStore.selectedGuildId);
      samples = samples.filter((s) => s.id !== sample.id);
      toast.success(truePositive ? m.asp_marked_true_positive() : m.asp_marked_false_positive());
      ondecided();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.common_decision_failed());
    } finally {
      decidingId = null;
    }
  }

  onMount(loadSamples);
</script>

<div class="space-y-4">
  <div class="flex items-center justify-between gap-3">
    <p class="text-sm text-on-surface-variant">{m.asp_review_desc()}</p>
    <label class="flex shrink-0 cursor-pointer select-none items-center gap-2 text-xs text-on-surface-variant">
      <input
        type="checkbox"
        checked={pendingOnly}
        onchange={(e) => {
          pendingOnly = e.currentTarget.checked;
          void loadSamples();
        }}
        class="accent-primary"
      />
      {m.asp_pending_only()}
    </label>
  </div>

  {#if stats && stats.labelsNeeded > 0}
    <Callout variant="info">
      <span class="font-medium">{m.asp_labels_needed_count({ count: stats.labelsNeeded })}</span> {m.asp_labels_needed_desc()}
    </Callout>
  {/if}

  {#if samples.length === 0}
    <EmptyState
      icon="ShieldCheck"
      title={m.asp_no_detection()}
      description={pendingOnly ? m.asp_no_detection_pending() : m.asp_no_detection_all()}
      reason="all-clear"
    />
  {:else}
    <div class="space-y-2.5">
      {#each samples as sample (sample.id)}
        <article class="rounded-xl border border-outline-variant/30 bg-surface-container-low/40 p-3.5">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="rounded bg-surface-container px-1.5 py-0.5 text-xs font-semibold tabular-nums {sample.score >= config.timeoutThreshold ? 'text-error' : 'text-on-surface'}">
                  {sample.score}/100
                </span>
                <span class="text-xs text-on-surface-variant">
                  <code class="text-2xs">{sample.userId}</code> {m.asp_sample_in()}
                  <span class="text-on-surface">#{channels.find((c) => c.id === sample.channelId)?.name ?? sample.channelId}</span>
                </span>
                {#if sample.shadow}
                  <span class="rounded bg-surface-container px-1.5 py-0.5 text-2xs text-on-surface-variant">{m.asp_sample_shadow()}</span>
                {/if}
                {#if sample.label}
                  <span class="rounded bg-surface-container px-1.5 py-0.5 text-2xs text-on-surface-variant">
                    {sample.label === 'TRUE_POSITIVE' ? m.asp_label_true_positive() : m.asp_label_false_positive()}
                  </span>
                {/if}
                <span class="ml-auto text-2xs text-on-surface-variant">{formatRelative(sample.createdAt)}</span>
              </div>

              {#if sample.contentPreview}
                <p class="mt-2 wrap-break-word rounded bg-surface-container/60 px-2.5 py-1.5 font-mono text-xs leading-relaxed text-on-surface-variant">{sample.contentPreview}</p>
              {/if}

              <div class="mt-2 flex flex-wrap gap-1">
                {#each Object.entries(sample.features?.signals ?? {}) as [type, score] (type)}
                  <span class="rounded bg-surface-container px-1.5 py-0.5 text-2xs text-on-surface-variant">
                    {SIGNAL_LABELS[type] ?? type} <span class="tabular-nums opacity-60">{score}</span>
                  </span>
                {/each}
              </div>
            </div>

            {#if !sample.label}
              <div class="flex shrink-0 flex-col gap-1.5">
                <Button size="sm" variant="danger" disabled={decidingId !== null} onclick={() => decide(sample, true)}>{m.asp_btn_true_positive()}</Button>
                <Button size="sm" variant="secondary" disabled={decidingId !== null} onclick={() => decide(sample, false)}>{m.asp_btn_false_positive()}</Button>
              </div>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  {/if}
</div>
