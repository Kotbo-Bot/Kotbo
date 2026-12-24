<!-- Sondages de date : le staff répond aux créneaux proposés, le créateur en choisit un pour créer la réunion ou l'appel. -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { m, dateLocale } from '../../i18n';
  import { Button, Segmented } from '../ui';
  import { toast } from '../../stores/toast.svelte';
  import { toLocalInputValue } from '../../datetimeLocal';
  import { errorMessage } from '@kotbo/shared';
  import { closeDatePoll, createDatePoll, deleteDatePoll, fetchDatePolls, voteDatePoll, type DatePoll } from '../../api/staff';

  const { staff, myId, canManage, onChange }: { staff: { id: string; userId: string; displayName?: string | null; username?: string | null }[]; myId: string | undefined; canManage: boolean; onChange: () => void } = $props();

  type Answer = 'yes' | 'maybe' | 'no';
  const NEXT: Record<Answer, Answer> = { no: 'yes', yes: 'maybe', maybe: 'no' };

  let polls = $state<DatePoll[]>([]);
  let loaded = $state(false);
  let creating = $state(false);
  let busy = $state(false);

  let title = $state('');
  let kind = $state<'MEETING' | 'CALL'>('MEETING');
  let durationMin = $state(60);
  let slotInput = $state(toLocalInputValue(new Date(Date.now() + 86_400_000)));
  let slots = $state<string[]>([]);
  let invitees = $state<string[]>([]);

  const label = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const nameOf = (userId: string) => staff.find((s) => s.userId === userId)?.displayName || staff.find((s) => s.userId === userId)?.username || userId;
  const same = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime();

  async function load() {
    try {
      polls = (await fetchDatePolls()).polls;
    } catch {
      polls = [];
    }
    loaded = true;
  }
  onMount(load);

  function answerOf(poll: DatePoll, slot: string): Answer {
    const vote = poll.votes.find((v) => v.userId === myId);
    return vote?.yes.some((d) => same(d, slot)) ? 'yes' : vote?.maybe.some((d) => same(d, slot)) ? 'maybe' : 'no';
  }

  async function cycle(poll: DatePoll, slot: string) {
    const next = NEXT[answerOf(poll, slot)];
    const mine = poll.votes.find((v) => v.userId === myId) ?? { userId: myId ?? '', yes: [], maybe: [] };
    const without = (list: string[]) => list.filter((d) => !same(d, slot));
    const yes = next === 'yes' ? [...without(mine.yes), slot] : without(mine.yes);
    const maybe = next === 'maybe' ? [...without(mine.maybe), slot] : without(mine.maybe);
    try {
      await voteDatePoll(poll.id, { yes, maybe });
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  function addSlot() {
    const iso = new Date(slotInput).toISOString();
    if (!slotInput || Number.isNaN(new Date(slotInput).getTime())) return;
    if (!slots.some((s) => same(s, iso))) slots = [...slots, iso].sort();
  }

  async function create() {
    if (!title.trim()) return;
    if (slots.length < 2) return toast.error(m.dpoll_min_slots());
    busy = true;
    try {
      await createDatePoll({ title, kind, durationMin, slots, inviteeIds: invitees });
      creating = false;
      title = '';
      slots = [];
      invitees = [];
      await load();
    } catch {
      // Le client d'API affiche déjà l'erreur.
    } finally {
      busy = false;
    }
  }

  async function choose(poll: DatePoll, slot: string) {
    busy = true;
    try {
      await closeDatePoll(poll.id, slot);
      toast.success(m.dpoll_closed_done());
      await load();
      onChange();
    } catch {
      // Message déjà affiché.
    } finally {
      busy = false;
    }
  }

  async function remove(poll: DatePoll) {
    if (await deleteDatePoll(poll.id)) await load();
  }

  const best = (poll: DatePoll) => Math.max(0, ...poll.scores);
</script>

<div class="space-y-4">
  {#if creating}
    <form class="space-y-3" onsubmit={(e) => { e.preventDefault(); void create(); }}>
      <input class="input w-full" placeholder={m.dpoll_field_title()} aria-label={m.dpoll_field_title()} bind:value={title} maxlength="100" required />
      <div class="flex flex-wrap items-center gap-3">
        <Segmented label={m.dpoll_field_kind()} value={kind} onchange={(v) => (kind = v)} options={[{ value: 'MEETING', label: m.dpoll_kind_meeting() }, { value: 'CALL', label: m.dpoll_kind_call() }]} />
        <label class="flex items-center gap-2 text-sm text-on-surface-variant">{m.dpoll_field_duration()}
          <input class="input w-20" type="number" min="15" max="480" step="15" bind:value={durationMin} />
        </label>
      </div>
      <div class="space-y-2">
        <p class="text-sm font-medium text-on-surface">{m.dpoll_slots()}</p>
        <div class="flex gap-2">
          <input class="input flex-1" type="datetime-local" aria-label={m.dpoll_slots()} bind:value={slotInput} />
          <Button type="button" variant="secondary" size="sm" icon="plus" onclick={addSlot}>{m.dpoll_add_slot()}</Button>
        </div>
        <div class="flex flex-wrap gap-2">
          {#each slots as slot (slot)}
            <button type="button" class="chip" title={m.dpoll_remove_slot()} onclick={() => (slots = slots.filter((s) => s !== slot))}>{label(slot)} ✕</button>
          {/each}
        </div>
      </div>
      <fieldset class="space-y-1">
        <legend class="text-sm font-medium text-on-surface">{m.dpoll_invitees()}</legend>
        <div class="max-h-36 overflow-auto rounded-lg border border-outline-variant p-2">
          {#each staff.filter((s) => s.userId !== myId) as person (person.id)}
            <label class="flex items-center gap-2 py-0.5 text-sm">
              <input type="checkbox" value={person.userId} bind:group={invitees} />{person.displayName || person.username}
            </label>
          {/each}
        </div>
      </fieldset>
      <div class="flex justify-end gap-2">
        <Button type="button" variant="ghost" onclick={() => (creating = false)}>{m.dpoll_cancel()}</Button>
        <Button type="submit" variant="primary" disabled={busy}>{m.dpoll_create()}</Button>
      </div>
    </form>
  {:else}
    <div class="flex justify-end"><Button size="sm" variant="primary" icon="plus" onclick={() => (creating = true)}>{m.dpoll_new()}</Button></div>
    {#if loaded && !polls.length}<p class="text-sm text-on-surface-variant">{m.dpoll_empty()}</p>{/if}

    {#each polls as poll (poll.id)}
      <section class="space-y-2 rounded-xl border border-outline-variant p-3">
        <header class="flex items-center gap-2">
          <h3 class="min-w-0 flex-1 truncate font-semibold text-on-surface">{poll.title}</h3>
          <span class="text-xs text-on-surface-variant">{poll.kind === 'MEETING' ? m.dpoll_kind_meeting() : m.dpoll_kind_call()} · {poll.durationMin} min</span>
          {#if poll.status === 'CLOSED'}<span class="text-xs font-medium text-on-surface-variant">{m.dpoll_closed()}</span>{/if}
          {#if poll.creatorId === myId || canManage}
            <Button size="sm" variant="ghost" icon="trash" aria-label={m.dpoll_delete()} onclick={() => remove(poll)} />
          {/if}
        </header>
        <ul class="space-y-1">
          {#each poll.slots as slot, i (slot)}
            {@const mine = answerOf(poll, slot)}
            {@const yes = poll.votes.filter((v) => v.yes.some((d) => same(d, slot)))}
            {@const maybe = poll.votes.filter((v) => v.maybe.some((d) => same(d, slot)))}
            <li class="flex flex-wrap items-center gap-2 rounded-lg px-2 py-1.5 {poll.chosenSlot && same(poll.chosenSlot, slot) ? 'bg-primary/10' : ''}">
              <span class="w-44 text-sm font-medium text-on-surface">{label(slot)}</span>
              <span class="flex-1 text-xs text-on-surface-variant" title={[...yes, ...maybe].map((v) => nameOf(v.userId)).join(', ')}>
                {m.dpoll_counts({ yes: yes.length, maybe: maybe.length })}{#if poll.status === 'OPEN' && poll.scores[i] === best(poll) && best(poll) > 0} · {m.dpoll_best()}{/if}
              </span>
              {#if poll.status === 'OPEN'}
                <Button size="sm" variant={mine === 'no' ? 'secondary' : 'primary'} onclick={() => cycle(poll, slot)}>
                  {mine === 'yes' ? m.dpoll_yes() : mine === 'maybe' ? m.dpoll_maybe() : m.dpoll_no()}
                </Button>
                {#if poll.creatorId === myId || canManage}
                  <Button size="sm" variant="ghost" disabled={busy} onclick={() => choose(poll, slot)}>{m.dpoll_choose()}</Button>
                {/if}
              {:else if poll.chosenSlot && same(poll.chosenSlot, slot)}
                <span class="text-xs font-medium text-primary">{m.dpoll_chosen()}</span>
              {/if}
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
</div>
