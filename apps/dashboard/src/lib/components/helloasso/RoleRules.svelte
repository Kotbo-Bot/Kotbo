<script lang="ts">
  /** Rôle des adhérents et paliers de don. */
  import { Button, Field, SectionCard } from '../ui';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { m } from '../../i18n';
  import { saveHelloAssoRoles, type HelloAssoState } from '../../api';

  const { state: saved, onsaved }: { state: HelloAssoState; onsaved: (next: HelloAssoState) => void } = $props();

  const roles = $derived(
    ((dashboardStore.state.discordRoles || []) as { id: string; name: string }[]).filter((role) => role.id !== authStore.selectedGuildId),
  );

  let memberRoleId = $state('');
  let tiers = $state<{ min: number | null; roleId: string }[]>([]);
  let saving = $state(false);

  $effect(() => {
    memberRoleId = saved.connection?.memberRoleId ?? '';
    tiers = (saved.connection?.donorTiers ?? []).map((tier) => ({ ...tier }));
  });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    saving = true;
    try {
      const next = await saveHelloAssoRoles({
        memberRoleId: memberRoleId || null,
        donorTiers: tiers.map((tier) => ({ min: tier.min ?? 0, roleId: tier.roleId })),
      });
      if (next) onsaved(next);
      toast.success(m.ha_saved());
    } catch (err) {
      const code = (err as { code?: string }).code;
      toast.error(code === 'bad-role' ? m.ha_bad_role() : code === 'bad-fields' ? m.ha_bad_fields() : m.ha_save_error());
    } finally {
      saving = false;
    }
  }
</script>

{#snippet roleOptions()}
  {#each roles as role (role.id)}
    <option value={role.id}>@{role.name}</option>
  {/each}
{/snippet}

<SectionCard title={m.ha_roles()} icon="users">
  <form class="space-y-4 px-5 pb-5 pt-3" onsubmit={save}>
    <Field label={m.ha_member_role()}>
      {#snippet children(id, describedBy)}
        <select {id} aria-describedby={describedBy} class="input w-full" bind:value={memberRoleId}>
          <option value="">{m.ha_no_role()}</option>
          {@render roleOptions()}
        </select>
      {/snippet}
    </Field>

    <fieldset class="space-y-2">
      <legend class="text-body-sm font-medium text-on-surface">{m.ha_tiers()}</legend>
      {#each tiers as tier, i (i)}
        <div class="flex flex-wrap items-center gap-2">
          <input class="input w-28" type="number" min="1" max="100000" step="0.01" required aria-label={m.ha_tier_from()} placeholder={m.ha_tier_from()} bind:value={tier.min} />
          <select class="input min-w-40 flex-1" required aria-label={m.ha_choose_role()} bind:value={tier.roleId}>
            <option value="">{m.ha_choose_role()}</option>
            {@render roleOptions()}
          </select>
          <Button size="sm" variant="ghost" onclick={() => (tiers = tiers.filter((_, j) => j !== i))}>{m.ha_tier_remove()}</Button>
        </div>
      {/each}
      {#if tiers.length < 10}
        <Button size="sm" onclick={() => (tiers = [...tiers, { min: null, roleId: '' }])}>{m.ha_tier_add()}</Button>
      {/if}
    </fieldset>

    <Button type="submit" variant="primary" loading={saving}>{m.ha_save()}</Button>
  </form>
</SectionCard>
