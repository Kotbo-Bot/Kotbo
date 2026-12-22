<!-- Les doublons d'un membre : les voir, en donner, en retirer. -->
<script lang="ts">
  import { ARCHIPELAGO_GRANT_MAX, parseDoubloonGrant } from '@kotbo/shared';
  import { fetchDoubloons, grantDoubloons } from '../../api';
  import { m, dateLocale } from '../../i18n';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import { Button } from '../ui';
  import Field from '../ui/Field.svelte';

  let userId = $state('');
  let doubloons = $state<number | null>(null);
  let failed = $state(false);
  let amount = $state<number | null>(null);
  let sending = $state(false);

  const grant = $derived(amount !== null && amount > 0 ? parseDoubloonGrant({ amount }) : null);
  const ready = $derived(doubloons !== null && grant !== null && !sending);

  $effect(() => {
    const target = userId;
    doubloons = null;
    failed = false;
    if (!target) return;
    let stale = false;
    fetchDoubloons(target)
      .then((result) => { if (!stale) { doubloons = result?.doubloons ?? null; failed = !result; } })
      .catch(() => { if (!stale) failed = true; });
    return () => { stale = true; };
  });

  async function change(sign: 1 | -1) {
    if (!ready || grant === null) return;
    const target = userId;
    sending = true;
    try {
      const result = await grantDoubloons(target, sign * grant);
      if (!result || target !== userId) return;
      doubloons = result.doubloons;
      amount = null;
    } catch {
      // Le client de l'API a déjà affiché l'erreur.
    } finally {
      sending = false;
    }
  }
</script>

<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
  <Field id="arc-purse-member" label={m.arcp_purse_member()}>
    {#snippet children(id, describedBy)}
      <MemberSearchSelect {id} {describedBy} bind:value={userId} placeholder={m.arcp_purse_member_ph()} />
    {/snippet}
  </Field>
  <Field id="arc-purse-amount" label={m.arcp_purse_amount()} hint={m.arcp_purse_amount_hint({ max: ARCHIPELAGO_GRANT_MAX.toLocaleString(dateLocale()) })}>
    {#snippet children(id, describedBy)}
      <input {id} aria-describedby={describedBy} type="number" min="1" max={ARCHIPELAGO_GRANT_MAX} step="1" bind:value={amount} class="input max-w-40" />
    {/snippet}
  </Field>
</div>
<div class="flex flex-wrap items-center gap-3">
  <Button variant="primary" icon="Plus" disabled={!ready} onclick={() => change(1)}>{m.arcp_purse_give()}</Button>
  <Button icon="Minus" disabled={!ready || doubloons === 0} onclick={() => change(-1)}>{m.arcp_purse_take()}</Button>
  <p class="text-sm text-on-surface-variant" aria-live="polite">
    {#if failed}
      <span class="text-error">{m.arcp_purse_error()}</span>
    {:else if doubloons !== null}
      {m.arcp_purse_balance({ count: doubloons.toLocaleString(dateLocale()) })}
    {/if}
  </p>
</div>
