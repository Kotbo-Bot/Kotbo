<script lang="ts">
  import { untrack } from 'svelte';
  import type { ClanEntry } from '../../api';
  import { m } from '../../i18n';
  import { seasonRoleRefusal } from '../seasons/seasonRoleBlockers';
  import { Button, Callout, Field, Modal } from '../ui';
  import ClanChannelField from './ClanChannelField.svelte';
  import ClanSelectField from './ClanSelectField.svelte';
  import { roleOptions, type ClanDiscord } from './clanOptions';

  const {
    clan,
    takenRoleIds,
    discord,
    saving,
    error,
    onclose,
    onsave,
  }: {
    /** `null` pour une création. */
    clan: ClanEntry | null;
    /** Rôles des autres clans : l'API refuse un rôle partagé. */
    takenRoleIds: string[];
    discord: ClanDiscord;
    saving: boolean;
    /** Refus de l'enregistrement : la page l'afficherait derrière la fenêtre. */
    error: string;
    onclose: () => void;
    onsave: (payload: { name: string; description?: string; roleId: string; generalChannelId: string | null; leaderRoleId: string | null }) => void;
  } = $props();

  // Copie prise à l'ouverture : un rechargement de la page ne touche pas la saisie.
  let name = $state(untrack(() => clan?.name ?? ''));
  let description = $state(untrack(() => clan?.description ?? ''));
  let roleId = $state<string | null>(untrack(() => clan?.roleId ?? ''));
  let generalChannelId = $state<string | null>(untrack(() => clan?.generalChannelId ?? ''));
  let leaderRoleId = $state<string | null>(untrack(() => clan?.leaderRoleId ?? ''));

  const refusal = (id: string | null) => seasonRoleRefusal(id, discord.roles, discord.botRoleAccess) ?? '';
  const complete = $derived(!!name.trim() && !!roleId);

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!complete || !roleId || saving) return;
    onsave({
      name: name.trim(),
      description: description.trim() || undefined,
      roleId,
      generalChannelId: generalChannelId || null,
      leaderRoleId: leaderRoleId || null,
    });
  }
</script>

<Modal open onClose={onclose} title={clan ? m.clan_modal_edit_title() : m.clan_modal_create_title()} subtitle={m.clan_modal_desc()} size="md" closeOnBackdropClick={false}>
  <form id="clan-form" onsubmit={submit} class="space-y-4">
    {#if error}<Callout variant="danger">{error}</Callout>{/if}
    <Field id="clan-name" label={m.clan_name_label()} required>
      {#snippet children(id, describedBy)}
        <input {id} aria-describedby={describedBy} class="input" type="text" bind:value={name} placeholder={m.clan_name_placeholder()} required />
      {/snippet}
    </Field>
    <Field id="clan-desc" label={m.clan_desc_label()}>
      {#snippet children(id, describedBy)}
        <textarea {id} aria-describedby={describedBy} class="input h-20" bind:value={description} placeholder={m.clan_desc_placeholder()}></textarea>
      {/snippet}
    </Field>
    <ClanSelectField
      id="clan-role"
      label={m.clan_role_label()}
      error={refusal(roleId)}
      required
      bind:value={roleId}
      options={roleOptions(discord.roles.filter((role) => !takenRoleIds.includes(role.id)))}
      placeholder={m.clan_role_placeholder()}
    />
    <ClanChannelField
      id="clan-channel"
      label={m.clan_general_channel_label()}
      hint={m.clan_general_channel_hint()}
      bind:value={generalChannelId}
      channels={discord.channels}
      noneLabel={m.clan_none_label()}
    />
    <ClanSelectField
      id="clan-leader-role"
      label={m.clan_leader_role_label()}
      hint={m.clan_leader_role_hint()}
      error={refusal(leaderRoleId)}
      bind:value={leaderRoleId}
      options={roleOptions(discord.roles)}
      placeholder={m.clan_none_label()}
    />
  </form>
  {#snippet footer()}
    <Button variant="ghost" onclick={onclose}>{m.clan_cancel_btn()}</Button>
    <Button variant="primary" type="submit" form="clan-form" loading={saving} disabled={!complete} disabledReason={m.common_reason_fill_field()}>{m.clan_save_btn()}</Button>
  {/snippet}
</Modal>
