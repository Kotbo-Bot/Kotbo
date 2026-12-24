<!--
  Fiche d'un rôle Discord, ouverte par `roleCardModal.show(id)` depuis n'importe
  quelle page et montée une fois dans App.svelte. Même gabarit que les fiches
  salon et membre. Mentionnable et « affiché séparément » sont en lecture seule :
  aucune route du dashboard ne modifie encore un rôle Discord.
-->
<script lang="ts">
  import { m, dateLocale } from '../i18n';
  import Papicon from './Papicon.svelte';
  import FicheShell from './fiche/FicheShell.svelte';
  import FicheNav from './fiche/FicheNav.svelte';
  import FicheCard, { type FicheFact, type FichePicture } from './fiche/FicheCard.svelte';
  import { flatTabs, groupTabs } from '../fiche/groups';
  import { Button, Callout, SectionCard } from './ui';
  import LogAvatar from './logs/LogAvatar.svelte';
  import { memberAvatarSrc } from '../discordMedia';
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
    activeTab = 'resume';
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
  const canOpenMember = $derived(memberCaseModal.canOpen);
  const subtitle = $derived(m.lgj_role_sub());

  let activeTab = $state('resume');
  const groups = $derived(
    groupTabs(
      [
        { id: 'resume', label: m.chd_tab_summary() },
        { id: 'permissions', label: m.lgj_role_permissions() },
      ],
      [
        { id: 'resume', label: m.chd_tab_summary(), tabs: ['resume'] },
        { id: 'permissions', label: m.lgj_role_permissions(), tabs: ['permissions'] },
      ],
    ),
  );
  const sections = $derived(flatTabs(groups));
  const swipe = $derived({
    index: sections.findIndex((t) => t.id === activeTab),
    count: card ? sections.length : 1,
    onselect: (i: number) => (activeTab = sections[i]!.id),
    label: (i: number) => sections[i]?.label ?? '',
  });

  const facts: FicheFact[] = $derived(
    card
      ? [
          { label: m.lgj_role_members(), value: card.memberCount === null ? '—' : String(card.memberCount) },
          { label: m.lgj_role_position(), value: `${card.position} / ${card.positionCount}` },
          { label: m.lgj_role_color(), value: color },
          { label: m.lgj_role_created(), value: card.createdAt ? fmtDate(card.createdAt) : '—' },
          ...(card.mentionable === null ? [] : [{ label: m.lgj_role_mentionable(), value: card.mentionable ? m.common_yes() : m.common_no() }]),
          ...(card.hoist === null ? [] : [{ label: m.lgj_role_hoist(), value: card.hoist ? m.common_yes() : m.common_no() }]),
        ]
      : [],
  );
  const pictures: FichePicture[] = $derived(
    (card?.members ?? []).slice(0, 4).map((person) => ({
      src: memberAvatarSrc(person.avatarUrl, person.displayName, person.id),
      alt: person.displayName,
      onclick: canOpenMember ? () => openMember(person.id, person.displayName) : undefined,
    })),
  );

  function close() {
    roleCardModal.close();
  }

  // Comme la fiche d'un salon : on se ferme avant d'ouvrir la fiche membre.
  function openMember(userId: string, userName: string) {
    close();
    void memberCaseModal.show(userId, userName);
  }
</script>

<FicheShell open={open} onClose={close} title={name || m.common_loading()} {subtitle} sectionKey={activeTab} pages={sections.map((t) => t.id)} {swipe}>
  {#snippet avatar()}
    <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-surface-container" style="color:{color}"><Papicon icon="shield" size={20} /></span>
  {/snippet}
  {#snippet rail()}
    <FicheCard title={name || m.common_loading()} {subtitle} {pictures} {facts} />
    {#if roleCardModal.onSeeActions && card}
      <Button onclick={() => { const f = roleCardModal.onSeeActions; const c = card; close(); if (f && c) f({ id: c.id, name: c.name }); }}>{m.lgj_role_all_actions()}</Button>
    {/if}
    <Button variant="primary" iconRight="arrow-up-right" href="/staff-management/roles" onclick={close}>{m.lgj_role_open_page()}</Button>
  {/snippet}
  {#snippet nav()}
    {#if card}<FicheNav {groups} active={activeTab} onchange={(id) => (activeTab = id)} label={subtitle} />{/if}
  {/snippet}

  {#snippet children(tab: string)}
    {#if loading && !card}
      <div class="section-card h-64 animate-pulse" role="status" aria-busy="true"><span class="lgj-sr">{m.lgj_loading_sr()}</span></div>
    {:else if failed || !card}
      <Callout variant="warning">{m.lgj_role_unavailable()}</Callout>
    {:else if tab === 'resume'}
      <div class="space-y-4">
        {#if card.members.length}
          <SectionCard title={m.lgj_role_members_n({ n: card.memberCount ?? card.members.length })} flush>
            <ul class="divide-y divide-outline-variant">
              {#each card.members as member (member.id)}
                <li>
                  <button type="button" class="sheet-row" disabled={!canOpenMember} onclick={() => openMember(member.id, member.displayName)}>
                    <LogAvatar userId={member.id} name={member.displayName} size={32} /><span class="min-w-0 flex-1 truncate text-sm font-medium text-on-surface">{member.displayName}</span>
                  </button>
                </li>
              {/each}
            </ul>
            {#if card.memberCount !== null && card.memberCount > card.members.length}
              <p class="px-5 py-2 text-xs text-on-surface-variant">{m.lgj_role_more({ n: card.memberCount - card.members.length })}</p>
            {/if}
          </SectionCard>
        {/if}

        {#if card.recentEntries.length}
          <SectionCard title={m.lgj_role_in_log()} flush>
            <ul class="divide-y divide-outline-variant">
              {#each card.recentEntries as e (e.id)}
                <li>
                  <button type="button" class="sheet-row" disabled={!roleCardModal.onOpenEntry} onclick={() => { const f = roleCardModal.onOpenEntry; close(); f?.(e.id); }}>
                    <span class="w-24 flex-none text-xs text-on-surface-variant">{fmtWhen(e.at)}</span>
                    <span class="min-w-0 flex-1 truncate text-sm text-on-surface">{e.actor.name} · {e.verb}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </SectionCard>
        {/if}
      </div>
    {:else}
      <SectionCard title={m.lgj_role_permissions()} description={m.lgj_role_readonly()}>
        <ul class="flex flex-wrap gap-2">
          {#each card.permissions as p (p.key)}
            <li class="inline-flex min-h-7 items-center gap-1.5 rounded-full border px-3 text-sm {p.granted ? 'border-primary bg-primary/10' : 'border-outline-variant opacity-60'}">
              <span aria-hidden="true">{p.granted ? '✓' : '✕'}</span>
              <span class="sr-only">{p.granted ? m.lgj_role_granted() : m.lgj_role_denied()}</span>
              {p.label}
              {#if p.recentlyChanged}<span class="lgj-tag lgj-tag--warn">{m.lgj_role_changed()}</span>{/if}
            </li>
          {/each}
        </ul>
      </SectionCard>
    {/if}
  {/snippet}
</FicheShell>
