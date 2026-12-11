<!--
  Participants d'un tournoi : le staff ajoute un membre ou un nom libre, renomme,
  remplace un joueur par un autre, retire, et range les têtes de série avant le lancement.
  Une fois lancé, la liste est figée : on ne fait plus que renommer ou remplacer.
-->
<script lang="ts">
  import { TOURNAMENT_ENTRANT_NAME_MAX } from '@kotbo/shared';
  import {
    addTournamentEntrant,
    removeTournamentEntrant,
    reorderTournamentEntrants,
    updateTournamentEntrant,
    type TournamentEntrantRow,
  } from '../../api/tournamentsModule';
  import { m } from '../../i18n';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import EmptyState from '../EmptyState.svelte';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import Button from '../ui/Button.svelte';
  import Field from '../ui/Field.svelte';

  let {
    tournamentId,
    entrants,
    waiters,
    editable,
    /** Ajout, retrait et ordre : seulement avant le lancement. */
    open,
    onChange,
  }: {
    tournamentId: string;
    entrants: TournamentEntrantRow[];
    waiters: Array<{ userId: string; name: string }>;
    editable: boolean;
    open: boolean;
    onChange: () => void;
  } = $props();

  let memberId = $state('');
  let freeName = $state('');
  let busy = $state<string | null>(null);
  /** Ligne en cours de modification et ce qu'on y change. */
  let editing = $state<{ id: string; name: string; userId: string } | null>(null);

  async function run(key: string, task: () => Promise<boolean>) {
    busy = key;
    try {
      if (await task()) onChange();
    } finally {
      busy = null;
    }
  }

  async function addMember() {
    const userId = memberId;
    if (!userId) return;
    await run('add', () => addTournamentEntrant(tournamentId, { userId }));
    memberId = '';
  }

  async function addName() {
    const name = freeName.trim();
    if (!name) return;
    await run('add', () => addTournamentEntrant(tournamentId, { name }));
    freeName = '';
  }

  async function saveEdit(entrant: TournamentEntrantRow) {
    if (!editing) return;
    const changes: { name?: string; userId?: string } = {};
    if (editing.userId && editing.userId !== entrant.userId) changes.userId = editing.userId;
    else if (editing.name.trim() && editing.name.trim() !== entrant.name) changes.name = editing.name.trim();
    if (Object.keys(changes).length) await run(entrant.id, () => updateTournamentEntrant(tournamentId, entrant.id, changes));
    editing = null;
  }

  async function remove(entrant: TournamentEntrantRow) {
    const ok = await confirmDialog.ask({
      title: m.trn_entrant_remove_title(),
      description: m.trn_entrant_remove_desc({ name: entrant.name }),
      confirmLabel: m.trn_entrant_remove(),
      variant: 'danger',
    });
    if (ok) await run(entrant.id, () => removeTournamentEntrant(tournamentId, entrant.id));
  }

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= entrants.length) return;
    const ids = entrants.map((entrant) => entrant.id);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void run('order', () => reorderTournamentEntrants(tournamentId, ids));
  }
</script>

<div class="space-y-4">
  {#if editable && open}
    <div class="grid gap-3 sm:grid-cols-2">
      <Field id="trn-add-member" label={m.trn_add_member()}>
        {#snippet children(id)}
          <div class="flex gap-2">
            <div class="min-w-0 flex-1"><MemberSearchSelect {id} bind:value={memberId} placeholder={m.trn_add_member_ph()} /></div>
            <Button icon="UserPlus" loading={busy === 'add'} disabled={!memberId} onclick={addMember} aria-label={m.trn_add_member()} />
          </div>
        {/snippet}
      </Field>
      <Field id="trn-add-name" label={m.trn_add_name()} hint={m.trn_add_name_hint()}>
        {#snippet children(id, describedBy)}
          <form class="flex gap-2" onsubmit={(event) => { event.preventDefault(); void addName(); }}>
            <input {id} type="text" class="input min-w-0 flex-1" maxlength={TOURNAMENT_ENTRANT_NAME_MAX} placeholder={m.trn_add_name_ph()} bind:value={freeName} aria-describedby={describedBy} />
            <Button type="submit" icon="Plus" loading={busy === 'add'} disabled={!freeName.trim()} aria-label={m.trn_add_name()} />
          </form>
        {/snippet}
      </Field>
    </div>
  {/if}

  {#if entrants.length === 0}
    <EmptyState icon="Users" title={m.trn_entrants_empty()} description={m.trn_entrants_empty_desc()} reason="accumulating" />
  {:else}
    {#if editable && open}<p class="text-xs text-on-surface-variant">{m.trn_entrants_order_hint()}</p>{/if}
    <ol class="divide-y divide-outline-variant rounded-xl border border-outline-variant">
      {#each entrants as entrant, index (entrant.id)}
        <li class="flex flex-wrap items-center gap-3 px-3 py-2">
          <span class="w-6 shrink-0 text-right text-xs tabular-nums text-on-surface-variant">{entrant.seed}</span>
          {#if editing?.id === entrant.id}
            <div class="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
              <input type="text" class="input" maxlength={TOURNAMENT_ENTRANT_NAME_MAX} aria-label={m.trn_entrant_rename()} bind:value={editing.name} />
              <MemberSearchSelect bind:value={editing.userId} placeholder={m.trn_entrant_replace_ph()} />
            </div>
            <Button size="sm" variant="primary" icon="Check" loading={busy === entrant.id} onclick={() => saveEdit(entrant)}>{m.trn_btn_save()}</Button>
            <Button size="sm" variant="ghost" onclick={() => editing = null}>{m.trn_btn_close()}</Button>
          {:else}
            {#if entrant.avatarUrl}
              <img src={entrant.avatarUrl} alt="" class="h-7 w-7 shrink-0 rounded-full" loading="lazy" />
            {:else}
              <span class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-container-high text-xs font-semibold" aria-hidden="true">{entrant.name.slice(0, 1).toUpperCase()}</span>
            {/if}
            <span class="min-w-0 flex-1">
              <span class="block truncate text-sm font-medium">{entrant.name}</span>
              <span class="block text-xs text-on-surface-variant">{entrant.userId ? m.trn_entrant_member() : m.trn_entrant_free()}</span>
            </span>
            {#if editable}
              <div class="flex items-center gap-1">
                {#if open}
                  <Button size="sm" variant="ghost" icon="ArrowUp" disabled={index === 0 || busy !== null} aria-label={m.trn_entrant_up({ name: entrant.name })} onclick={() => move(index, -1)} />
                  <Button size="sm" variant="ghost" icon="ArrowDown" disabled={index === entrants.length - 1 || busy !== null} aria-label={m.trn_entrant_down({ name: entrant.name })} onclick={() => move(index, 1)} />
                {/if}
                <Button size="sm" variant="ghost" icon="Pencil" aria-label={m.trn_entrant_edit({ name: entrant.name })} onclick={() => editing = { id: entrant.id, name: entrant.name, userId: '' }} />
                {#if open}
                  <Button size="sm" variant="ghost" icon="Trash" loading={busy === entrant.id} aria-label={m.trn_entrant_remove_named({ name: entrant.name })} onclick={() => remove(entrant)} />
                {/if}
              </div>
            {/if}
          {/if}
        </li>
      {/each}
    </ol>
  {/if}

  {#if waiters.length}
    <section class="space-y-2" aria-labelledby="trn-waiters">
      <h3 id="trn-waiters" class="text-sm font-semibold">{m.trn_waiters_heading({ count: waiters.length })}</h3>
      <p class="text-xs text-on-surface-variant">{open ? m.trn_waiters_hint() : m.trn_waiters_hint_started()}</p>
      <ol class="divide-y divide-outline-variant rounded-xl border border-outline-variant">
        {#each waiters as waiter, index (waiter.userId)}
          <li class="flex items-center gap-3 px-3 py-2">
            <span class="w-6 shrink-0 text-right text-xs tabular-nums text-on-surface-variant">{index + 1}</span>
            <span class="min-w-0 flex-1 truncate text-sm font-medium">{waiter.name}</span>
            {#if editable && open}
              <Button size="sm" variant="ghost" icon="UserPlus" loading={busy === waiter.userId} aria-label={m.trn_waiter_admit({ name: waiter.name })} onclick={() => run(waiter.userId, () => addTournamentEntrant(tournamentId, { userId: waiter.userId }))} />
            {/if}
          </li>
        {/each}
      </ol>
    </section>
  {/if}
</div>
