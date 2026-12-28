<!--
  Après une mention : ce que fait l'heure qui suit un @everyone, un @here ou une
  mention de rôle (messages, membres actifs, départs), face à l'heure d'avant.
-->
<script lang="ts">
  import { untrack } from 'svelte';
  import { Callout, SectionCard } from '../ui';
  import { fetchMentionImpact, type MentionImpact, type MentionImpactStats, type MentionKind } from '../../api';
  import { m, dateLocale } from '../../i18n';
  import { errorMessage } from '@kotbo/shared';
  import { analyticsFilters as filters } from './analyticsFilters.svelte';
  import { fmtNumber, fmtPct } from './analyticsFormat';

  let data = $state<MentionImpact | null>(null);
  let error = $state('');
  let requestId = 0;

  $effect(() => {
    const query = filters.query;
    const id = ++requestId;
    untrack(() => (error = ''));
    fetchMentionImpact(query)
      .then((res) => {
        if (id === requestId) data = res;
      })
      .catch((e) => {
        if (id === requestId) error = errorMessage(e) || m.an_error_generic();
      });
  });

  const kindLabel = (kind: MentionKind) => ({ everyone: '@everyone', here: '@here', role: m.anx_mention_role() })[kind];
  const one = (v: number | null) => (v === null ? '–' : v.toLocaleString(dateLocale(), { maximumFractionDigits: 1 }));
  const change = (before: number | null, after: number | null) =>
    before && after !== null ? `${after >= before ? '+' : ''}${fmtPct(((after - before) / before) * 100, 0)}` : '';
  const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' });

  const rows = $derived.by((): Array<{ label: string; s: MentionImpactStats }> => {
    if (!data) return [];
    return [...data.byKind.map((k) => ({ label: kindLabel(k.kind), s: k })), { label: m.anx_mention_all(), s: data.total }];
  });
</script>

{#if error}
  <Callout variant="danger" title={m.an_error_generic()}>{error}</Callout>
{:else if data}
  <SectionCard title={m.anx_mention_title()} description={m.anx_mention_desc()} flush>
    {#if data.total.pings === 0}
      <p class="empty">{m.anx_mention_empty()}</p>
    {:else}
      <div class="table-wrap">
        <table aria-label={m.anx_mention_title()} class="data-table">
          <thead>
            <tr>
              <th scope="col">{m.anx_mention_kind()}</th>
              <th scope="col" class="num">{m.anx_mention_count()}</th>
              <th scope="col" class="num">{m.anx_mention_messages()}</th>
              <th scope="col" class="num">{m.anx_mention_active()}</th>
              <th scope="col" class="num">{m.anx_mention_leaves()}</th>
            </tr>
          </thead>
          <tbody>
            {#each rows as { label, s } (label)}
              <tr>
                <th scope="row">{label}</th>
                <td class="num">{fmtNumber(s.pings)}</td>
                <td class="num">{one(s.messagesBefore)} → {one(s.messagesAfter)} <small>{change(s.messagesBefore, s.messagesAfter)}</small></td>
                <td class="num">{one(s.activeBefore)} → {one(s.activeAfter)} <small>{change(s.activeBefore, s.activeAfter)}</small></td>
                <td class="num">{s.compared ? `${fmtNumber(s.leavesBefore)} → ${fmtNumber(s.leavesAfter)}` : '–'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      <h4 class="sub">{m.anx_mention_recent()}</h4>
      <div class="table-wrap">
        <table aria-label={m.anx_mention_recent()} class="data-table">
          <thead>
            <tr>
              <th scope="col">{m.anx_mention_date()}</th>
              <th scope="col">{m.anx_top_channel()}</th>
              <th scope="col">{m.anx_mention_kind()}</th>
              <th scope="col" class="num">{m.anx_mention_messages()}</th>
              <th scope="col" class="num">{m.anx_mention_active()}</th>
              <th scope="col" class="num">{m.anx_mention_leaves()}</th>
            </tr>
          </thead>
          <tbody>
            {#each data.recent as r (r.id)}
              <tr>
                <th scope="row">{when(r.sentAt)}</th>
                <td>{r.channelName ? `#${r.channelName}` : m.anx_channel_deleted()}</td>
                <td>{kindLabel(r.kind)}</td>
                <td class="num">{one(r.messagesBefore)} → {one(r.messagesAfter)}</td>
                <td class="num">{one(r.activeBefore)} → {one(r.activeAfter)}</td>
                <td class="num">{one(r.leavesBefore)} → {one(r.leavesAfter)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </SectionCard>
{/if}

<style>
  .empty,
  .sub {
    padding: 0.75rem 1rem;
    font-size: 0.8125rem;
    color: var(--color-on-surface-variant);
  }

  .table-wrap {
    max-height: 22rem;
    overflow: auto;
  }

  .data-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.8125rem;
  }

  .data-table th,
  .data-table td {
    padding: 0.5rem 1rem;
    text-align: left;
    border-bottom: 1px solid var(--color-outline-variant);
    white-space: nowrap;
  }

  .data-table thead th {
    position: sticky;
    top: 0;
    background: var(--color-surface-container-low);
    font-weight: 500;
    color: var(--color-on-surface-variant);
  }

  .data-table .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  small {
    color: var(--color-on-surface-variant);
  }
</style>
