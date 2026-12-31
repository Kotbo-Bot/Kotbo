<script lang="ts">
  /** Détail d'un paiement : panneau pleine hauteur, liaison à un membre en un clic. */
  import { fly } from 'svelte/transition';
  import { prefersReducedMotion } from 'svelte/motion';
  import { portal } from '../../actions/portal';
  import { dialogFocus } from '../../actions/dialogFocus';
  import Papicon from '../Papicon.svelte';
  import UserDisplay from '../UserDisplay.svelte';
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
  import { money, relativeDay, typeLabel } from './format';

  const {
    payment,
    roles,
    onclose,
    onstep,
    onchanged,
  }: {
    payment: HelloAssoPayment;
    roles: string;
    onclose: () => void;
    onstep: (by: number) => void;
    onchanged: () => Promise<void>;
  } = $props();

  let suggestions = $state<GuildMemberSearchResult[]>([]);
  let query = $state('');
  let busy = $state(false);

  const plain = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const firstName = $derived(payment.member ? '' : (payment.payerName?.split(/\s+/)[0] ?? ''));
  const looksLike = (member: GuildMemberSearchResult) =>
    firstName.length > 1 && [member.username, member.displayName].some((name) => plain(name).startsWith(plain(firstName)));

  $effect(() => {
    void payment.id;
    query = '';
  });

  // Sans saisie, proposer les membres qui portent le prénom du payeur.
  $effect(() => {
    const wanted = query.trim() || firstName;
    suggestions = [];
    if (payment.member || wanted.length < 2) return;
    let stale = false;
    const timer = setTimeout(() => {
      searchGuildMembers(wanted, 3)
        .then((found) => !stale && (suggestions = found.filter((member) => member.isOnServer)))
        .catch(() => {});
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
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
  const heading = 'mb-2 text-2xs font-semibold text-on-surface-variant';
</script>

<div
  use:portal
  use:dialogFocus={{ onEscape: onclose }}
  transition:fly={{ x: 380, opacity: 1, duration: prefersReducedMotion.current ? 0 : 260 }}
  role="dialog"
  aria-label={m.ha_order({ number: payment.orderId })}
  tabindex="-1"
  class="fixed bottom-0 right-0 top-0 flex w-full max-w-[380px] flex-col border-l border-outline-variant bg-surface-container-lowest focus:outline-none"
  style="z-index: calc(var(--layer-modal, 9999) - 1)"
>
  <header class="flex items-center gap-1 border-b border-outline-variant py-2.5 pl-5 pr-3">
    <h2 class="flex-1 text-sm font-semibold text-on-surface">{m.ha_order({ number: payment.orderId })}</h2>
    <button type="button" class={icon} aria-label={m.ha_previous()} onclick={() => onstep(-1)}><Papicon icon="chevron-up" size={16} /></button>
    <button type="button" class={icon} aria-label={m.ha_next()} onclick={() => onstep(1)}><Papicon icon="chevron-down" size={16} /></button>
    <button type="button" class={icon} aria-label={m.common_close()} onclick={onclose}><Papicon icon="x" size={16} /></button>
  </header>

  <div class="flex-1 space-y-6 overflow-y-auto p-5">
    <div class="flex flex-col items-center gap-1.5 text-center">
      <PayerAvatar name={payment.payerName} member={payment.member} large />
      <p class="mt-1 text-base font-semibold text-on-surface">{payment.member?.name ?? payment.payerName ?? m.ha_unknown_payer()}</p>
      <span class="rounded-full px-2.5 py-0.5 text-2xs font-semibold {payment.member ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning'}">
        {payment.member ? m.ha_linked() : m.ha_unlinked()}
      </span>
      <p class="mt-2 text-4xl font-bold text-on-surface">{money(payment.amount)}</p>
      <p class="text-xs leading-relaxed text-on-surface-variant">
        {typeLabel(payment.type)} · {payment.campaign}<br />
        {relativeDay(payment.createdAt)}, {new Date(payment.createdAt).toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}
      </p>
    </div>

    {#if !payment.member}
      <section>
        <h3 class={heading}>{m.ha_link_title()}</h3>
        <label class="mb-1.5 flex h-10 items-center gap-2 rounded-full border border-outline-variant px-4 text-on-surface-variant focus-within:ring-2 focus-within:ring-primary">
          <Papicon icon="search" size={16} />
          <input type="search" class="min-w-0 flex-1 bg-transparent text-body-sm text-on-surface outline-none focus-visible:ring-0" placeholder={m.ha_link_search()} aria-label={m.ha_link_search()} autocomplete="off" bind:value={query} />
        </label>
        {#each suggestions as member (member.id)}
          <button type="button" class="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-surface-container" disabled={busy} onclick={() => link(member.id)}>
            <UserDisplay userId={member.id} name={member.displayName} avatarUrl={member.avatarUrl} username={member.username} handle tag={false} onClick={null} subtitle={looksLike(member) ? m.ha_link_looks_like() : ''} class="min-w-0 flex-1" />
            <span class="text-xs font-semibold text-primary">{m.ha_link_action()}</span>
          </button>
        {:else}
          {#if query.trim().length > 1}
            <p class="p-2 text-xs text-on-surface-variant">{m.ha_link_none()}</p>
          {/if}
        {/each}
      </section>
    {/if}

    <section>
      <h3 class={heading}>{m.ha_payer()}</h3>
      <dl class="divide-y divide-outline-variant">
        <div class={line}><dt class="text-on-surface-variant">{m.ha_name()}</dt><dd class="text-on-surface">{payment.payerName ?? '—'}</dd></div>
        <div class={line}>
          <dt class="text-on-surface-variant">{m.ha_email()}</dt>
          <dd class="flex min-w-0 items-center gap-1 text-on-surface">
            {#if payment.payerEmail}
              <a class="truncate" href={`mailto:${payment.payerEmail}`}>{payment.payerEmail}</a>
              <button type="button" class={icon} aria-label={m.ha_copy_email()} onclick={() => copy(payment.payerEmail!)}><Papicon icon="copy" size={14} /></button>
            {:else}
              —
            {/if}
          </dd>
        </div>
        <div class={line}>
          <dt class="text-on-surface-variant">{m.ha_role()}</dt>
          <dd class="text-right text-on-surface">{roles || (payment.member ? m.ha_no_role() : m.ha_role_pending())}</dd>
        </div>
      </dl>
    </section>
  </div>

  {#if payment.member}
    <footer class="border-t border-outline-variant px-5 py-3">
      <Button size="sm" variant="ghost" onclick={unlink}>{m.ha_unlink()}</Button>
    </footer>
  {/if}
</div>
