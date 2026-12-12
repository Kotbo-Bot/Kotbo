<!--
  Participants d'un tournoi : le staff ajoute un membre ou un nom libre, renomme,
  remplace un joueur par un autre, retire, et range les têtes de série avant le lancement
  (en glissant les lignes ou avec les flèches). Une fois lancé, la liste est figée : on
  renomme, on remplace ou on déclare forfait. Par équipes, chaque ligne a ses joueurs et le
  code qui permet de la rejoindre.
-->
<script lang="ts">
  import { TOURNAMENT_ENTRANT_NAME_MAX, moveInList, parseTournamentNames } from '@kotbo/shared';
  import {
    addTeamPlayer,
    addTournamentEntrant,
    addTournamentEntrants,
    removeTeamPlayer,
    removeTournamentEntrant,
    reorderTournamentEntrants,
    setEntrantWithdrawn,
    updateTournamentEntrant,
    type TournamentEntrantRow,
  } from '../../api/tournamentsModule';
  import { m } from '../../i18n';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import EmptyState from '../EmptyState.svelte';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import Modal from '../Modal.svelte';
  import Papicon from '../Papicon.svelte';
  import Button from '../ui/Button.svelte';
  import Field from '../ui/Field.svelte';

  let {
    tournamentId,
    entrants,
    waiters,
    editable,
    /** Ajout, retrait et ordre : seulement avant le lancement. */
    open,
    canWithdraw,
    teamSize,
    onChange,
  }: {
    tournamentId: string;
    entrants: TournamentEntrantRow[];
    waiters: Array<{ userId: string; name: string }>;
    editable: boolean;
    open: boolean;
    /** Lancé, même terminé : un forfait se déclare et s'annule. */
    canWithdraw: boolean;
    /** Joueurs par équipe ; 1 = tournoi individuel. */
    teamSize: number;
    onChange: () => void;
  } = $props();

  const teams = $derived(teamSize > 1);

  let memberId = $state('');
  let freeName = $state('');
  let busy = $state<string | null>(null);
  /** Ligne en cours de modification et ce qu'on y change. */
  let editing = $state<{ id: string; name: string; userId: string } | null>(null);

  let pasteOpen = $state(false);
  let pasted = $state('');
  const parsed = $derived(parseTournamentNames(pasted, entrants.map((entrant) => entrant.name)));
  /** Équipe dont on ajoute un joueur, et le membre choisi. */
  let joining = $state<{ id: string; userId: string } | null>(null);
  /** Glisser-déposer : ligne saisie par sa poignée, et place visée. */
  let dragIndex = $state<number | null>(null);
  let dropIndex = $state<number | null>(null);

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

  function move(from: number, to: number) {
    if (from === to || busy !== null) return;
    void run('order', () => reorderTournamentEntrants(tournamentId, moveInList(entrants.map((entrant) => entrant.id), from, to)));
  }

  function drop() {
    if (dragIndex !== null && dropIndex !== null) move(dragIndex, dropIndex);
    dragIndex = null;
    dropIndex = null;
  }

  async function addPasted() {
    await run('paste', async () => {
      if ((await addTournamentEntrants(tournamentId, parsed.names)) === null) return false;
      pasteOpen = false;
      pasted = '';
      return true;
    });
  }

  async function toggleWithdrawn(entrant: TournamentEntrantRow) {
    const ok = entrant.withdrawn || await confirmDialog.ask({
      title: m.trn_withdraw_confirm_title({ name: entrant.name }),
      description: m.trn_withdraw_confirm_desc(),
      confirmLabel: m.trn_withdraw(),
      variant: 'danger',
    });
    if (ok) await run(entrant.id, () => setEntrantWithdrawn(tournamentId, entrant.id, !entrant.withdrawn));
  }

  async function addPlayer() {
    if (!joining?.userId) return;
    const { id, userId } = joining;
    await run(id, () => addTeamPlayer(tournamentId, id, userId));
    joining = null;
  }

  function subtitle(entrant: TournamentEntrantRow): string {
    const kind = teams ? m.trn_team_players({ count: entrant.members.length, size: teamSize }) : entrant.userId ? m.trn_entrant_member() : m.trn_entrant_free();
    return entrant.withdrawn ? `${kind} · ${m.trn_withdrawn()}` : kind;
  }
</script>

<div class="space-y-4">
  {#if editable && open}
    <div class="grid gap-3 sm:grid-cols-2">
      {#if !teams}
        <Field id="trn-add-member" label={m.trn_add_member()}>
          {#snippet children(id)}
            <div class="flex gap-2">
              <div class="min-w-0 flex-1"><MemberSearchSelect {id} bind:value={memberId} placeholder={m.trn_add_member_ph()} /></div>
              <Button icon="UserPlus" loading={busy === 'add'} disabled={!memberId} onclick={addMember} aria-label={m.trn_add_member()} />
            </div>
          {/snippet}
        </Field>
      {/if}
      <Field id="trn-add-name" label={teams ? m.trn_add_team() : m.trn_add_name()} hint={teams ? m.trn_add_team_hint() : m.trn_add_name_hint()}>
        {#snippet children(id, describedBy)}
          <form class="flex gap-2" onsubmit={(event) => { event.preventDefault(); void addName(); }}>
            <input {id} type="text" class="input min-w-0 flex-1" maxlength={TOURNAMENT_ENTRANT_NAME_MAX} placeholder={m.trn_add_name_ph()} bind:value={freeName} aria-describedby={describedBy} />
            <Button type="submit" icon="Plus" loading={busy === 'add'} disabled={!freeName.trim()} aria-label={teams ? m.trn_add_team() : m.trn_add_name()} />
          </form>
        {/snippet}
      </Field>
    </div>
    <Button size="sm" variant="ghost" icon="ClipboardList" onclick={() => pasteOpen = true}>{m.trn_paste_btn()}</Button>
  {/if}

  {#if entrants.length === 0}
    <EmptyState icon="Users" title={m.trn_entrants_empty()} description={m.trn_entrants_empty_desc()} reason="accumulating" />
  {:else}
    {#if editable && open}<p class="text-xs text-on-surface-variant">{m.trn_entrants_order_hint()}</p>{/if}
    <ol class="divide-y divide-outline-variant rounded-xl border border-outline-variant">
      {#each entrants as entrant, index (entrant.id)}
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <li
          class="flex flex-wrap items-center gap-3 px-3 py-2 {dragIndex !== null && dropIndex === index && dragIndex !== index ? 'ring-2 ring-inset ring-primary' : ''} {dragIndex === index ? 'opacity-50' : ''}"
          ondragover={(event) => { if (dragIndex === null) return; event.preventDefault(); dropIndex = index; }}
          ondrop={(event) => { event.preventDefault(); drop(); }}
        >
          {#if editable && open && entrants.length > 1}
            <!-- À la souris seulement : les flèches de la ligne font le même déplacement au clavier et au doigt. -->
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <span
              draggable="true"
              ondragstart={(event) => {
                dragIndex = index;
                if (event.dataTransfer) {
                  event.dataTransfer.effectAllowed = 'move';
                  event.dataTransfer.setData('text/plain', entrant.name);
                }
              }}
              ondragend={() => { dragIndex = null; dropIndex = null; }}
              aria-hidden="true"
              title={m.trn_entrant_drag()}
              class="hidden h-8 w-6 shrink-0 cursor-grab items-center justify-center text-on-surface-variant active:cursor-grabbing sm:flex"
            ><Papicon icon="GripVertical" size={14} /></span>
          {/if}
          <span class="w-6 shrink-0 text-right text-xs tabular-nums text-on-surface-variant">{entrant.seed || ''}</span>
          {#if editing?.id === entrant.id}
            <div class="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
              <input type="text" class="input" maxlength={TOURNAMENT_ENTRANT_NAME_MAX} aria-label={m.trn_entrant_rename()} bind:value={editing.name} />
              {#if !teams}<MemberSearchSelect bind:value={editing.userId} placeholder={m.trn_entrant_replace_ph()} />{/if}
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
              <span class="block truncate text-sm font-medium {entrant.withdrawn ? 'line-through' : ''}">{entrant.name}</span>
              <span class="block text-xs text-on-surface-variant">{subtitle(entrant)}</span>
            </span>
            {#if editable || canWithdraw}
              <div class="flex items-center gap-1">
                {#if open}
                  <Button size="sm" variant="ghost" icon="ArrowUp" disabled={index === 0 || busy !== null} aria-label={m.trn_entrant_up({ name: entrant.name })} onclick={() => move(index, index - 1)} />
                  <Button size="sm" variant="ghost" icon="ArrowDown" disabled={index === entrants.length - 1 || busy !== null} aria-label={m.trn_entrant_down({ name: entrant.name })} onclick={() => move(index, index + 1)} />
                {/if}
                {#if editable}
                  <Button size="sm" variant="ghost" icon="Pencil" aria-label={m.trn_entrant_edit({ name: entrant.name })} onclick={() => editing = { id: entrant.id, name: entrant.name, userId: '' }} />
                {/if}
                {#if canWithdraw}
                  <Button size="sm" variant="ghost" icon={entrant.withdrawn ? 'RotateCcw' : 'Flag'} loading={busy === entrant.id} onclick={() => toggleWithdrawn(entrant)}>{entrant.withdrawn ? m.trn_reinstate() : m.trn_withdraw()}</Button>
                {/if}
                {#if open}
                  <Button size="sm" variant="ghost" icon="Trash" loading={busy === entrant.id} aria-label={m.trn_entrant_remove_named({ name: entrant.name })} onclick={() => remove(entrant)} />
                {/if}
              </div>
            {/if}
          {/if}
          {#if teams}
            <div class="flex w-full flex-wrap items-center gap-2 pl-9 text-xs">
              {#each entrant.members as member, rank (member.userId)}
                <span class="flex items-center gap-1 rounded-full border border-outline-variant bg-surface-container px-2 py-0.5">
                  {#if rank === 0}<Papicon icon="Crown" size={11} /><span class="sr-only">{m.trn_team_captain()}</span>{/if}
                  {member.name}
                  {#if editable}
                    <button type="button" class="text-on-surface-variant hover:text-error" aria-label={m.trn_team_player_remove({ name: member.name, team: entrant.name })} disabled={busy !== null} onclick={() => run(entrant.id, () => removeTeamPlayer(tournamentId, entrant.id, member.userId))}><Papicon icon="X" size={12} /></button>
                  {/if}
                </span>
              {/each}
              {#if editable && entrant.members.length < teamSize}
                {#if joining?.id === entrant.id}
                  <span class="w-56"><MemberSearchSelect bind:value={joining.userId} placeholder={m.trn_add_member_ph()} /></span>
                  <Button size="sm" variant="primary" icon="Check" disabled={!joining.userId} loading={busy === entrant.id} aria-label={m.trn_team_player_add({ team: entrant.name })} onclick={addPlayer} />
                  <Button size="sm" variant="ghost" onclick={() => joining = null}>{m.trn_btn_close()}</Button>
                {:else}
                  <Button size="sm" variant="ghost" icon="UserPlus" aria-label={m.trn_team_player_add({ team: entrant.name })} onclick={() => joining = { id: entrant.id, userId: '' }} />
                {/if}
              {/if}
              {#if open && entrant.teamCode}<span class="text-on-surface-variant">{m.trn_team_code()} <code class="font-semibold text-on-surface">{entrant.teamCode}</code></span>{/if}
            </div>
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

<Modal open={pasteOpen} onClose={() => pasteOpen = false} size="md" title={m.trn_paste_title()}>
  <Field id="trn-paste" label={m.trn_paste_label()} hint={m.trn_paste_hint()}>
    {#snippet children(id, describedBy)}
      <textarea {id} class="input min-h-48" bind:value={pasted} aria-describedby={describedBy}></textarea>
    {/snippet}
  </Field>
  {#if parsed.duplicates}<p class="mt-2 text-xs text-on-surface-variant" role="status">{m.trn_paste_duplicates({ count: parsed.duplicates })}</p>{/if}
  {#snippet footer()}
    <div class="flex justify-end gap-2">
      <Button variant="ghost" onclick={() => pasteOpen = false}>{m.trn_btn_close()}</Button>
      <Button variant="primary" icon="Plus" loading={busy === 'paste'} disabled={!parsed.names.length} onclick={addPasted}>{m.trn_paste_submit({ count: parsed.names.length })}</Button>
    </div>
  {/snippet}
</Modal>
