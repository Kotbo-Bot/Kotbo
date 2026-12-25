<!--
  Propriétés du ticket ouvert : personne en charge, priorité, étiquettes,
  ancienneté et échéances de service, en lignes dans l'onglet « Ticket » du
  panneau de droite.
-->
<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import Papicon from '../Papicon.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { m, dateLocale } from '../../i18n';
  import {
    assignTicket,
    fetchTicketAgents,
    updateTicketProperties,
    type SlaClock,
    type TicketAgent,
    type TicketPriority,
    type TicketSla,
  } from '../../api';

  const {
    ticket,
    knownTags = [],
    onchange,
  }: {
    ticket: {
      id: string;
      status: string;
      priority?: TicketPriority;
      tags?: string[];
      claimedById: string | null;
      claimedByName: string | null;
      sla?: TicketSla | null;
      createdAt?: string;
    };
    /** Étiquettes déjà utilisées sur le serveur, proposées à la saisie. */
    knownTags?: string[];
    onchange: (patch: Record<string, unknown>) => void;
  } = $props();

  const active = $derived(ticket.status === 'OPEN' || ticket.status === 'CLAIMED');

  // ── Staff ──────────────────────────────────────────────
  let agents = $state<TicketAgent[]>([]);
  onMount(async () => {
    try {
      agents = (await fetchTicketAgents())?.agents ?? [];
    } catch {
      agents = [];
    }
  });

  let saving = $state(false);

  async function setPriority(priority: TicketPriority) {
    saving = true;
    try {
      const res = await updateTicketProperties(ticket.id, { priority });
      if (res) onchange({ priority: res.ticket.priority });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.th_save_error());
    } finally {
      saving = false;
    }
  }

  async function setAssignee(userId: string) {
    saving = true;
    try {
      const res = await assignTicket(ticket.id, userId || null);
      if (res) {
        onchange({ status: res.ticket.status, claimedById: res.ticket.claimedById, claimedByName: res.ticket.claimedByName });
        toast.success(userId ? m.th_assigned({ name: res.ticket.claimedByName ?? '' }) : m.th_unassigned_done());
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.th_save_error());
    } finally {
      saving = false;
    }
  }

  // ── Étiquettes ─────────────────────────────────────────
  let tagInput = $state('');
  const tags = $derived(ticket.tags ?? []);

  async function saveTags(next: string[]) {
    saving = true;
    try {
      const res = await updateTicketProperties(ticket.id, { tags: next });
      if (res) onchange({ tags: res.ticket.tags });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : m.th_save_error());
    } finally {
      saving = false;
    }
  }

  function addTag() {
    const tag = tagInput.trim().toLowerCase().replace(/\s+/g, '-');
    tagInput = '';
    if (!tag || tags.includes(tag)) return;
    void saveTags([...tags, tag]);
  }

  function onTagKey(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      addTag();
    } else if (event.key === 'Backspace' && !tagInput && tags.length > 0) {
      void saveTags(tags.slice(0, -1));
    }
  }

  // ── Échéances ──────────────────────────────────────────
  let now = $state(Date.now());
  let tick: ReturnType<typeof setInterval> | null = null;
  onMount(() => { tick = setInterval(() => (now = Date.now()), 30_000); });
  onDestroy(() => { if (tick) clearInterval(tick); });

  function span(ms: number): string {
    const minutes = Math.round(Math.abs(ms) / 60_000);
    if (minutes < 60) return m.th_min({ count: Math.max(1, minutes) });
    const hours = Math.round(minutes / 60);
    return hours < 48 ? m.th_hours({ count: hours }) : m.th_days({ count: Math.round(hours / 24) });
  }

  function describe(clock: SlaClock): { text: string; tone: string } {
    if (clock.status === 'met') return { text: m.th_sla_met(), tone: 'text-success' };
    if (clock.completedAt) return { text: m.th_sla_late({ time: span(new Date(clock.completedAt).getTime() - new Date(clock.dueAt).getTime()) }), tone: 'text-error' };
    const left = new Date(clock.dueAt).getTime() - now;
    if (left < 0) return { text: m.th_sla_overdue({ time: span(left) }), tone: 'text-error' };
    return { text: m.th_sla_left({ time: span(left) }), tone: clock.status === 'at_risk' ? 'text-warning' : 'text-on-surface' };
  }

  const PRIORITIES: Array<{ value: TicketPriority; label: () => string }> = [
    { value: 'LOW', label: () => m.th_priority_low() },
    { value: 'NORMAL', label: () => m.th_priority_normal() },
    { value: 'HIGH', label: () => m.th_priority_high() },
    { value: 'URGENT', label: () => m.th_priority_urgent() },
  ];

  const uid = Math.random().toString(36).slice(2);
  const tagListId = `ticket-tags-${uid}`;
  const ids = { assignee: `ticket-assignee-${uid}`, priority: `ticket-priority-${uid}` };
</script>

<div class="tp-list" aria-busy={saving}>
  <div class="tp-row">
    <label for={ids.assignee} class="tp-label">{m.th_assignee()}</label>
    <select id={ids.assignee} class="input tp-select" value={ticket.claimedById ?? ''} disabled={!active} onchange={(event) => setAssignee(event.currentTarget.value)}>
      <option value="">{m.th_nobody()}</option>
      {#if ticket.claimedById && !agents.some((agent) => agent.id === ticket.claimedById)}
        <option value={ticket.claimedById}>{ticket.claimedByName ?? ticket.claimedById}</option>
      {/if}
      {#each agents as agent (agent.id)}
        <option value={agent.id}>{agent.name}{agent.openTickets ? ` · ${m.th_agent_load({ count: agent.openTickets })}` : ''}</option>
      {/each}
    </select>
  </div>

  <div class="tp-row">
    <label for={ids.priority} class="tp-label">{m.th_priority()}</label>
    <select id={ids.priority} class="input tp-select" value={ticket.priority ?? 'NORMAL'} onchange={(event) => setPriority(event.currentTarget.value as TicketPriority)}>
      {#each PRIORITIES as option (option.value)}<option value={option.value}>{option.label()}</option>{/each}
    </select>
  </div>

  <div class="tp-row tp-row--top">
    <span class="tp-label tp-label--top">{m.th_tags()}</span>
    <div class="tp-tags">
      {#each tags as tag (tag)}
        <span class="tp-tag">#{tag}<button type="button" aria-label={m.th_remove_tag({ tag })} onclick={() => saveTags(tags.filter((t) => t !== tag))}><Papicon icon="x" size={10} /></button></span>
      {/each}
      <input aria-label={m.th_add_tag()}
        class="tp-tag-input"
        list={tagListId}
        placeholder={m.th_add_tag()}
        bind:value={tagInput}
        onkeydown={onTagKey}
        onblur={addTag}
        maxlength="30"
      />
      <datalist id={tagListId}>{#each knownTags.filter((tag) => !tags.includes(tag)) as tag (tag)}<option value={tag}></option>{/each}</datalist>
    </div>
  </div>

  {#if ticket.createdAt}
    <div class="tp-row">
      <span class="tp-label">{m.tkt2_opened()}</span>
      <span class="text-body-sm text-on-surface tabular-nums" title={new Date(ticket.createdAt).toLocaleString(dateLocale())}>{m.tkt2_ago({ time: span(now - new Date(ticket.createdAt).getTime()) })}</span>
    </div>
  {/if}

  {#if ticket.sla?.firstResponse}
    {@const d = describe(ticket.sla.firstResponse)}
    <div class="tp-row"><span class="tp-label">{m.th_sla_first()}</span><strong class="text-body-sm font-semibold {d.tone}">{d.text}</strong></div>
  {/if}
  {#if ticket.sla?.resolution}
    {@const d = describe(ticket.sla.resolution)}
    <div class="tp-row"><span class="tp-label">{m.th_sla_resolution()}</span><strong class="text-body-sm font-semibold {d.tone}">{d.text}</strong></div>
  {/if}
</div>

<style>
  .tp-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    min-height: 3.25rem;
    padding: 0.5rem 1.125rem;
  }
  .tp-row + .tp-row {
    border-top: 1px solid color-mix(in srgb, var(--outline-variant) 70%, transparent);
  }
  .tp-row--top {
    align-items: flex-start;
  }
  .tp-label {
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--on-surface);
    white-space: nowrap;
  }
  .tp-label--top {
    padding-top: 0.5rem;
  }
  .tp-select {
    width: 9.5rem;
    padding: 0.35rem 0.55rem;
    font-size: 0.8125rem;
  }
  .tp-tags {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    flex: 1;
  }
  .tp-tag {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    padding: 0.1rem 0.35rem 0.1rem 0.5rem;
    border-radius: 999px;
    background: var(--surface-container);
    color: var(--on-surface);
    font-size: 0.6875rem;
  }
  .tp-tag button {
    display: inline-flex;
    color: var(--on-surface-variant);
  }
  .tp-tag-input {
    width: 5.5rem;
    padding: 0.15rem 0.5rem;
    border: 1px dashed var(--outline-variant);
    border-radius: 999px;
    outline: none;
    background: transparent;
    color: var(--on-surface);
    font-size: 0.6875rem;
  }
  .tp-tag-input:focus {
    border: 1px solid var(--color-primary);
    box-shadow: 0 0 0 1px var(--color-primary);
  }
</style>
