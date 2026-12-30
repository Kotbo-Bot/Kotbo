<script lang="ts">
  /** Détail d'un paiement : panneau pleine hauteur, liaison à un membre en un clic. */
  import { fly } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import { portal } from '../../actions/portal';
  import { dialogFocus } from '../../actions/dialogFocus';
  import Papicon from '../Papicon.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import MemberSearchSelect from '../MemberSearchSelect.svelte';
  import { Button } from '../ui';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { toast } from '../../stores/toast.svelte';
  import { m, dateLocale } from '../../i18n';
  import {
    linkHelloAssoPayment,
    searchGuildMembers,
    unlinkHelloAssoPayment,
    type GuildMemberSearchResult,
    type HelloAssoPayment,
  } from '../../api';
  import PayerAvatar from './PayerAvatar.svelte';
  import { money, typeLabel } from './format';

  const {
    payment,
    roleName,
    onclose,
    onstep,
    onchanged,
  }: {
    payment: HelloAssoPayment;
    roleName: (roleId: string) => string;
    onclose: () => void;
    onstep: (by: number) => void;
    onchanged: () => Promise<void>;
  } = $props();

  let suggestions = $state<GuildMemberSearchResult[]>([]);
  let chosen = $state('');
  let busy = $state(false);

  // Proposer les membres qui portent le prénom du payeur.
  $effect(() => {
    const firstName = payment.member ? '' : (payment.payerName?.split(/\s+/)[0] ?? '');
    suggestions = [];
    chosen = '';
    if (firstName.length < 2) return;
    let stale = false;
    searchGuildMembers(firstName, 3)
      .then((found) => !stale && (suggestions = found.filter((member) => member.isOnServer)))
      .catch(() => {});
    return () => {
      stale = true;
    };
  });

  async function link(userId: string) {
    if (busy) return;
    busy = true;
    try {
      await linkHelloAssoPayment(payment.id, userId);
      toast.success(m.ha_link_done());
      await onchanged();
    } catch (err) {
      toast.error((err as { code?: string }).code === 'already-claimed' ? m.ha_link_taken() : m.ha_link_error());
    } finally {
      busy = false;
    }
  }

  async function unlink() {
    if (!(await confirmDialog.danger(m.ha_unlink(), m.ha_unlink_confirm()))) return;
    try {
      await unlinkHelloAssoPayment(payment.id);
      toast.success(m.ha_unlink_done());
      await onchanged();
    } catch {
      toast.error(m.ha_save_error());
    }
  }

  async function copy(email: string) {
    await navigator.clipboard.writeText(email);
    toast.success(m.ha_copied());
  }

  const icon = 'grid h-8 w-8 place-items-center rounded-lg text-on-surface-variant hover:bg-surface-container hover:text-on-surface';
  const line = 'flex min-h-10 items-center justify-between gap-3 text-body-sm';
</script>

<div
  use:portal
  use:dialogFocus={{ onEscape: onclose }}
  transition:fly={{ x: 400, opacity: 1, duration: prefersReducedMotion.current ? 0 : 260 }}
  role="dialog"
  aria-label={m.ha_order({ number: payment.orderId })}
  tabindex="-1"
  class="fixed bottom-0 right-0 top-0 flex w-full max-w-sm flex-col border-l border-outline-variant bg-surface-container-lowest shadow-2xl focus:outline-none"
  style="z-index: calc(var(--layer-modal, 9999) - 1)"
>
  <header class="flex items-center gap-1 border-b border-outline-variant px-4 py-3">
    <h2 class="flex-1 text-sm font-semibold text-on-surface">{m.ha_order({ number: payment.orderId })}</h2>
    <button type="button" class={icon} aria-label={m.ha_previous()} onclick={() => onstep(-1)}><Papicon icon="chevron-up" size={16} /></button>
    <button type="button" class={icon} aria-label={m.ha_next()} onclick={() => onstep(1)}><Papicon icon="chevron-down" size={16} /></button>
    <button type="button" class={icon} aria-label={m.common_close()} onclick={onclose}><Papicon icon="x" size={16} /></button>
  </header>

  <div class="flex-1 space-y-6 overflow-y-auto p-5">
    <div class="flex flex-col items-center gap-2 text-center">
      {#if payment.member}
        <UserDisplay userId={payment.member.userId} name={payment.member.name} avatarUrl={payment.member.avatarUrl} size="lg" handle />
      {:else}
        <PayerAvatar name={payment.payerName} large />
        <p class="font-semibold text-on-surface">{payment.payerName ?? m.ha_unknown_payer()}</p>
      {/if}
      <span class="rounded-full px-2.5 py-0.5 text-2xs font-semibold {payment.member ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}">
        {payment.member ? m.ha_linked() : m.ha_unlinked()}
      </span>
      <p class="pt-2 text-3xl font-bold text-on-surface">{money(payment.amount)}</p>
      <p class="text-2xs text-on-surface-variant">
        {typeLabel(payment.type)} · {payment.campaign}<br />{new Date(payment.createdAt).toLocaleString(dateLocale())}
      </p>
    </div>

    {#if !payment.member}
      <section class="space-y-2">
        <h3 class="text-2xs font-semibold text-on-surface-variant">{m.ha_link_title()}</h3>
        <MemberSearchSelect bind:value={chosen} placeholder={m.ha_link_search()} disabled={busy} onselect={(member) => link(member.id)} />
        {#each suggestions as member (member.id)}
          <button type="button" class="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-surface-container" disabled={busy} onclick={() => link(member.id)}>
            <UserDisplay userId={member.id} name={member.displayName} avatarUrl={member.avatarUrl} username={member.username} handle tag={false} onClick={null} class="min-w-0 flex-1" />
            <span class="text-2xs font-semibold text-primary">{m.ha_link_action()}</span>
          </button>
        {/each}
      </section>
    {/if}

    <section>
      <h3 class="text-2xs font-semibold text-on-surface-variant">{m.ha_payer()}</h3>
      <dl class="divide-y divide-outline-variant">
        <div class={line}><dt class="text-on-surface-variant">{m.ha_name()}</dt><dd class="text-on-surface">{payment.payerName ?? '—'}</dd></div>
        <div class={line}>
          <dt class="text-on-surface-variant">{m.ha_email()}</dt>
          <dd class="flex min-w-0 items-center gap-1 text-on-surface">
            {#if payment.payerEmail}
              <a class="truncate underline" href={`mailto:${payment.payerEmail}`}>{payment.payerEmail}</a>
              <button type="button" class={icon} aria-label={m.ha_copy_email()} onclick={() => copy(payment.payerEmail!)}><Papicon icon="copy" size={14} /></button>
            {:else}
              —
            {/if}
          </dd>
        </div>
        <div class={line}><dt class="text-on-surface-variant">{m.ha_roles()}</dt><dd class="text-right text-on-surface">{payment.roleIds.map(roleName).join(', ') || m.ha_no_role()}</dd></div>
      </dl>
    </section>
  </div>

  {#if payment.member}
    <footer class="border-t border-outline-variant px-5 py-3">
      <Button size="sm" variant="ghost" onclick={unlink}>{m.ha_unlink()}</Button>
    </footer>
  {/if}
</div>
