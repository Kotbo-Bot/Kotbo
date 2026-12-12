<!--
  Catalogue des niveaux d'habilitation : bouton de la barre d'outils des
  Rôles du personnel et sa fenêtre. Les niveaux sont informatifs ; la fiche
  d'un membre les choisit dans cette liste.
-->
<script lang="ts">
  import Modal from '../Modal.svelte';
  import { Button, Field } from '../ui';
  import { clearanceLevels } from './clearanceLevels.svelte';
  import { staff } from './staffStore.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import type { StaffClearanceLevel } from '../../types';
  import { m } from '../../i18n';

  let open = $state(false);
  let editing = $state<StaffClearanceLevel | null>(null);
  let name = $state('');
  let color = $state('');
  // Vide (null) : l'API place le niveau au-dessus des autres.
  let rank = $state<number | null>(null);
  let saving = $state(false);

  $effect(() => {
    if (open && staff.guildId) void clearanceLevels.load(staff.guildId);
  });

  function resetForm() {
    editing = null;
    name = '';
    color = '';
    rank = null;
  }

  function edit(level: StaffClearanceLevel) {
    editing = level;
    name = level.name;
    color = level.color ?? '';
    rank = level.rank;
  }

  async function submit() {
    if (!name.trim() || saving) return;
    saving = true;
    const ok = await clearanceLevels.save(
      { name: name.trim(), color: color.trim() || null, ...(rank == null ? {} : { rank: Number(rank) }) },
      editing?.id,
    );
    saving = false;
    if (ok) resetForm();
  }

  async function remove(level: StaffClearanceLevel) {
    if (!(await confirmDialog.danger(m.sx_clr_delete_title({ name: level.name }), m.sx_clr_delete_desc()))) return;
    if (editing?.id === level.id) resetForm();
    await clearanceLevels.remove(level);
  }
</script>

<Button icon="shield" onclick={() => { resetForm(); open = true; }}>{m.sx_clr_button()}</Button>

<Modal {open} onClose={() => (open = false)} title={m.sx_clr_title()} subtitle={m.sx_clr_subtitle()}>
  <div class="space-y-5">
    {#if clearanceLevels.levels.length === 0 && !clearanceLevels.loading}
      <p class="rounded-lg bg-surface-container px-3 py-4 text-center text-sm text-on-surface-variant">{m.sx_clr_empty()}</p>
    {:else}
      <ul class="divide-y divide-outline-variant/40 rounded-lg border border-outline-variant">
        {#each [...clearanceLevels.levels].reverse() as level (level.id)}
          <li class="flex items-center gap-3 px-3 py-2">
            <span class="h-3 w-3 shrink-0 rounded-full border border-outline-variant" style:background={level.color || 'transparent'}></span>
            <span class="min-w-0 flex-1 truncate text-sm font-medium text-on-surface">{level.name}</span>
            <span class="text-xs tabular-nums text-on-surface-variant">{m.sx_clr_rank_value({ rank: level.rank })}</span>
            <Button size="sm" variant="ghost" icon="edit" aria-label={m.sx_clr_edit({ name: level.name })} onclick={() => edit(level)} />
            <Button size="sm" variant="danger" icon="trash" aria-label={m.sx_clr_delete_title({ name: level.name })} onclick={() => void remove(level)} />
          </li>
        {/each}
      </ul>
    {/if}

    <div class="space-y-3 rounded-lg border border-outline-variant p-3">
      <p class="text-sm font-semibold text-on-surface">{editing ? m.sx_clr_form_edit({ name: editing.name }) : m.sx_clr_form_new()}</p>
      <Field label={m.sx_clr_name()} required>
        {#snippet children(id)}
          <input {id} class="input" type="text" maxlength="50" placeholder={m.sx_clr_name_placeholder()} bind:value={name} />
        {/snippet}
      </Field>
      <div class="grid gap-3 sm:grid-cols-2">
        <Field label={m.sm_field_color_hex_optional()}>
          {#snippet children(id)}
            <div class="flex gap-2">
              <input type="color" class="h-9 w-11 cursor-pointer rounded-lg border border-outline-variant bg-surface-container p-1" value={color || '#949ba4'} oninput={(e) => (color = (e.currentTarget as HTMLInputElement).value)} aria-label={m.sm_field_color()} />
              <input {id} class="input" type="text" placeholder="#3b82f6" bind:value={color} />
            </div>
          {/snippet}
        </Field>
        <Field label={m.sx_clr_rank()} hint={m.sx_clr_rank_hint()}>
          {#snippet children(id, describedBy)}
            <input {id} aria-describedby={describedBy} class="input tabular-nums" type="number" min="0" max="1000" bind:value={rank} />
          {/snippet}
        </Field>
      </div>
      <div class="flex justify-end gap-2">
        {#if editing}
          <Button variant="ghost" onclick={resetForm}>{m.common_cancel()}</Button>
        {/if}
        <Button variant="primary" loading={saving} disabled={!name.trim()} disabledReason={m.sx_name_required()} onclick={submit}>
          {editing ? m.common_save() : m.sx_clr_create()}
        </Button>
      </div>
    </div>
  </div>
</Modal>
