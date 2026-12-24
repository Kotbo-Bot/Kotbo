<script lang="ts">
  import { BIRTHDAY_GIFT_MAX, XP_BOOST_MAX_MULTIPLIER } from '@kotbo/shared';
  import type { BirthdaysData } from '../../api';
  import { withNone, type BirthdayForm } from '../../birthdayForm';
  import SearchableSelect from '../SearchableSelect.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import Callout from '../ui/Callout.svelte';
  import Field from '../ui/Field.svelte';
  import Button from '../ui/Button.svelte';
  import BirthdaySectionHeader from './BirthdaySectionHeader.svelte';
  import { m } from '../../i18n';

  let {
    form = $bindable(),
    canManageSettings,
    roles,
    giftItems,
    roleManageable,
    savedRoleId,
    creatingRole,
    onCreateRole,
  }: {
    form: BirthdayForm;
    canManageSettings: boolean;
    roles: Array<{ id: string; name: string }>;
    giftItems: BirthdaysData['giftItems'];
    roleManageable: boolean | null;
    /** Rôle enregistré : l'avertissement ne vaut que pour lui, pas pour un choix en cours. */
    savedRoleId: string;
    creatingRole: boolean;
    onCreateRole: () => void;
  } = $props();

  const roleOptions = $derived(withNone(roles.map((role) => ({ id: role.id, name: `@${role.name}` })), m.bdy_role_none()));
  const itemOptions = $derived(withNone(giftItems.map((item) => ({ id: item.id, name: `${item.emoji} ${item.name}` })), m.bdy_gift_item_none()));
</script>

<div class="space-y-6">
  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <BirthdaySectionHeader icon="Award" title={m.bdy_role_label()} description={m.bdy_role_hint()} />
    <Field id="bdy-role" label={m.bdy_role_label()}>
      {#snippet children(id, describedBy)}
        <SearchableSelect {describedBy}
          {id}
          bind:value={form.roleId}
          options={roleOptions}
          placeholder={m.bdy_role_placeholder()}
          disabled={!canManageSettings}
        />
      {/snippet}
    </Field>

    {#if canManageSettings && !form.roleId}
      <div class="flex flex-wrap items-center gap-3">
        <Button size="sm" icon="Sparkles" loading={creatingRole} disabled={creatingRole} onclick={onCreateRole}>
          {creatingRole ? m.bdy_role_creating() : m.bdy_role_create()}
        </Button>
        <p class="text-xs text-on-surface-variant">{m.bdy_role_create_hint()}</p>
      </div>
    {/if}

    {#if roleManageable === false && form.roleId === savedRoleId}
      <Callout variant="warning" title={m.bdy_role_unmanageable_title()}>
        {m.bdy_role_unmanageable_body()}
      </Callout>
    {/if}
  </section>

  <section class="bg-surface-container-low/40 border border-outline-variant/30 p-6 rounded-xl space-y-5">
    <BirthdaySectionHeader icon="Coins" title={m.bdy_section_gift_title()} description={m.bdy_section_gift_desc()} />
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <Field id="bdy-gift-coins" label={m.bdy_gift_coins_label()} hint={m.bdy_gift_coins_hint()}>
        {#snippet children(id, describedBy)}
          <input {id} aria-describedby={describedBy} class="input max-w-40" type="number" min="0" max={BIRTHDAY_GIFT_MAX} step="1" bind:value={form.giftCoins} disabled={!canManageSettings} />
        {/snippet}
      </Field>
      <Field id="bdy-gift-xp" label={m.bdy_gift_xp_label()} hint={m.bdy_gift_xp_hint()}>
        {#snippet children(id, describedBy)}
          <input {id} aria-describedby={describedBy} class="input max-w-40" type="number" min="0" max={BIRTHDAY_GIFT_MAX} step="1" bind:value={form.giftXp} disabled={!canManageSettings} />
        {/snippet}
      </Field>
      <Field id="bdy-gift-xp-boost" label={m.bdy_gift_xp_boost_label()} hint={m.bdy_gift_xp_boost_hint({ max: String(XP_BOOST_MAX_MULTIPLIER) })}>
        {#snippet children(id, describedBy)}
          <input {id} aria-describedby={describedBy} class="input max-w-40" type="number" min="0" max={XP_BOOST_MAX_MULTIPLIER} step="0.1" bind:value={form.giftXpBoost} disabled={!canManageSettings} />
        {/snippet}
      </Field>
      <Field id="bdy-gift-role" label={m.bdy_gift_role_label()} hint={m.bdy_gift_role_hint()}>
        {#snippet children(id, describedBy)}
          <SearchableSelect {describedBy}
            {id}
            bind:value={form.giftRoleId}
            options={roleOptions}
            placeholder={m.bdy_role_placeholder()}
            disabled={!canManageSettings}
          />
        {/snippet}
      </Field>
      <Field id="bdy-gift-item" label={m.bdy_gift_item_label()} hint={m.bdy_gift_item_hint()}>
        {#snippet children(id, describedBy)}
          <SearchableSelect {describedBy}
            {id}
            bind:value={form.giftItemId}
            options={itemOptions}
            placeholder={m.bdy_gift_item_none()}
            disabled={!canManageSettings}
          />
        {/snippet}
      </Field>
    </div>
    <div class="flex items-center justify-between gap-4">
      <div>
        <p class="text-sm font-medium text-on-surface">{m.bdy_member_gifts_label()}</p>
        <p class="text-xs text-on-surface-variant">{m.bdy_member_gifts_hint()}</p>
      </div>
      <ToggleSwitch checked={form.memberGifts} disabled={!canManageSettings} ariaLabel={m.bdy_member_gifts_label()} onToggle={(value) => (form.memberGifts = value)} />
    </div>
  </section>
</div>
