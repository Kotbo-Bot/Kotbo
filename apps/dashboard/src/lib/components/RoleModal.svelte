<!--
  Fiche d'un rôle Discord, ouverte par `roleCardModal.show(id)` depuis n'importe
  quelle page : couleur, position, membres, permissions (les récemment modifiées
  sont marquées), entrées récentes du journal. À monter une fois (App.svelte, ou
  la page qui s'en sert). Mentionnable et « affiché séparément » sont en lecture
  seule : aucune route du dashboard ne modifie encore un rôle Discord.
-->
<script lang="ts">
  import { m, dateLocale } from '../i18n';
  import Modal from './Modal.svelte';
  import { Button, Callout } from './ui';
  import LogAvatar from './logs/LogAvatar.svelte';
  import { roleCardModal } from '../stores/roleCardModal.svelte';
  import { fetchRoleCard, type LogRoleCardData } from '../logs/logsData';
  import { memberCaseModal } from '../stores/memberCaseModal.svelte';

  let card = $state<LogRoleCardData | null>(null);
  let loading = $state(false);
  let failed = $state(false);

  const open = $derived(roleCardModal.open);

  $effect(() => {
    const id = roleCardModal.roleId;
    if (!roleCardModal.open || !id) return;
    card = null;
    failed = false;
    loading = true;
    let live = true;
    void fetchRoleCard(id)
      .then((c) => {
        if (!live) return;
        card = c;
        failed = !c;
      })
      .catch(() => live && (failed = true))
      .finally(() => live && (loading = false));
    return () => {
      live = false;
    };
  });

  const name = $derived(card?.name ?? roleCardModal.roleName ?? '');
  const color = $derived(card?.color ?? roleCardModal.roleColor ?? '#64748b');
  const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' });
  const fmtWhen = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const facts = $derived(
    card
      ? [
          { l: m.lgj_role_members(), v: card.memberCount === null ? '—' : String(card.memberCount), swatch: null as string | null },
          { l: m.lgj_role_position(), v: `${card.position} / ${card.positionCount}` },
          { l: m.lgj_role_color(), v: color, swatch: color },
          { l: m.lgj_role_created(), v: card.createdAt ? fmtDate(card.createdAt) : '—' },
        ]
      : [],
  );
  const canOpenMember = $derived(memberCaseModal.canOpen);

  function close() {
    roleCardModal.close();
  }
</script>

<Modal open={open} onClose={close} title={name || m.common_loading()} subtitle={m.lgj_role_sub()} size="md">
  <div class="flex flex-col gap-5">
    {#if loading && !card}
      <div class="flex flex-col gap-3" role="status" aria-busy="true" aria-live="polite">
        <span class="lgj-sr">{m.lgj_loading_sr()}</span>
        {#each [60, 90, 75] as w (w)}<span class="lgj-skl" style="height:14px;width:{w}%;border-radius:6px"></span>{/each}
      </div>
    {:else if failed || !card}
      <Callout variant="warning">{m.lgj_role_unavailable()}</Callout>
    {:else}
      <dl class="m-0 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        {#each facts as f (f.l)}
          <div>
            <dt class="mb-0.5 text-xs font-bold text-on-surface-variant">{f.l}</dt>
            <dd class="m-0 flex items-center gap-1.5 text-sm font-semibold text-on-surface">
              {#if f.swatch}<span class="h-3.5 w-3.5 flex-none rounded-full border border-outline-variant" style="background:{f.swatch}" aria-hidden="true"></span>{/if}{f.v}
            </dd>
          </div>
        {/each}
      </dl>

      {#if card.permissions.length}
        <div>
          <span class="mb-2 block text-xs font-bold text-on-surface-variant">{m.lgj_role_permissions()}</span>
          <ul class="flex flex-wrap gap-2">
            {#each card.permissions as p (p.key)}
              <li class="inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-sm {p.granted ? 'border-primary bg-primary/10' : 'border-outline-variant opacity-60'}">
                <span aria-hidden="true">{p.granted ? '✓' : '✕'}</span>
                <span class="sr-only">{p.granted ? m.lgj_role_granted() : m.lgj_role_denied()}</span>
                {p.label}
                {#if p.recentlyChanged}<span class="lgj-tag lgj-tag--warn">{m.lgj_role_changed()}</span>{/if}
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      <div class="flex flex-col gap-1">
        {#each [{ label: m.lgj_role_mentionable(), on: card.mentionable }, { label: m.lgj_role_hoist(), on: card.hoist }] as o (o.label)}
          {#if o.on !== null}
            <div class="flex items-center justify-between gap-3 text-sm"><span>{o.label}</span><span class="font-semibold {o.on ? 'text-primary' : 'text-on-surface-variant'}">{o.on ? m.common_yes() : m.common_no()}</span></div>
          {/if}
        {/each}
        <p class="text-xs text-on-surface-variant">{m.lgj_role_readonly()}</p>
      </div>

      {#if card.members.length}
        <div>
          <span class="mb-1 block text-xs font-bold text-on-surface-variant">{m.lgj_role_members_n({ n: card.memberCount ?? card.members.length })}</span>
          {#each card.members as member (member.id)}
            <button type="button" class="lgj-item" disabled={!canOpenMember} onclick={() => memberCaseModal.show(member.id, member.displayName)}>
              <LogAvatar userId={member.id} name={member.displayName} size={26} /><span class="flex-1 truncate">{member.displayName}</span>
            </button>
          {/each}
          {#if card.memberCount !== null && card.memberCount > card.members.length}
            <p class="px-2.5 py-1.5 text-xs text-on-surface-variant">{m.lgj_role_more({ n: card.memberCount - card.members.length })}</p>
          {/if}
        </div>
      {/if}

      {#if card.recentEntries.length}
        <div>
          <span class="mb-1 block text-xs font-bold text-on-surface-variant">{m.lgj_role_in_log()}</span>
          {#each card.recentEntries as e (e.id)}
            <button type="button" class="lgj-item" disabled={!roleCardModal.onOpenEntry} onclick={() => { const f = roleCardModal.onOpenEntry; close(); f?.(e.id); }}>
              <span class="w-24 flex-none text-xs text-on-surface-variant">{fmtWhen(e.at)}</span>
              <span class="min-w-0 flex-1 truncate">{e.actor.name} · {e.verb}</span>
            </button>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
  {#snippet footer()}
    {#if roleCardModal.onSeeActions && card}
      <Button onclick={() => { const f = roleCardModal.onSeeActions; const c = card; close(); if (f && c) f({ id: c.id, name: c.name }); }}>{m.lgj_role_all_actions()}</Button>
    {/if}
    <Button variant="primary" iconRight="arrow-up-right" href="/staff-management/roles" onclick={close}>{m.lgj_role_open_page()}</Button>
  {/snippet}
</Modal>
