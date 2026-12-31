<!--
  Volet de détail d'une entrée : qui, quoi, sur qui, quand, les modifications
  avant → après et les liens vers les autres modules. « Annuler l'action »
  n'apparaît que si l'entrée le permet (l'API ne l'annonce pas encore).
-->
<script lang="ts">
  import { m, dateLocale } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import BoosterBadge from '../BoosterBadge.svelte';
  import LogDetails from './LogDetails.svelte';
  import LogAvatar from './LogAvatar.svelte';
  import LogKindIcon from './LogKindIcon.svelte';
  import { Button } from '../ui';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { memberIdentities } from '../../stores/memberIdentities.svelte';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { readableLogText } from '../../logDetails';
  import { logModuleHref } from '../../logModuleLinks';
  import { moduleColor } from '../../logs/moduleColor';
  import type { LogEntry } from '../../logs/types';

  let {
    entry,
    related,
    channelLabel,
    canTranscribe,
    onclose,
    onselect,
    onfilter,
    ontranscribe,
    oncopylink,
    onopenrole,
    onundo,
    inSheet = false,
  }: {
    entry: LogEntry;
    related: LogEntry[];
    channelLabel: (channelId: string | null) => string | null;
    canTranscribe: boolean;
    onclose: () => void;
    onselect: (id: string) => void;
    onfilter: (kind: 'module' | 'who', value: string) => void;
    ontranscribe: (entry: LogEntry) => void;
    oncopylink: (entry: LogEntry) => void;
    onopenrole: (roleId: string, name: string) => void;
    onundo?: (entry: LogEntry) => void;
    /** Dans la feuille basse : elle porte déjà le cadre et la fermeture. */
    inSheet?: boolean;
  } = $props();

  const fmt = (options: Intl.DateTimeFormatOptions, date: Date) => new Intl.DateTimeFormat(dateLocale(), options).format(date);
  const at = $derived(new Date(entry.at));
  const when = $derived(`${fmt({ weekday: 'long', day: 'numeric', month: 'long' }, at)} · ${fmt({ hour: '2-digit', minute: '2-digit' }, at)}`);
  const relative = $derived.by(() => {
    const minutes = Math.round((at.getTime() - Date.now()) / 60_000);
    const rtf = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' });
    if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
    if (Math.abs(minutes) < 1440) return rtf.format(Math.round(minutes / 60), 'hour');
    return rtf.format(Math.round(minutes / 1440), 'day');
  });
  const place = $derived(channelLabel(entry.channelId));
  const href = $derived(logModuleHref(entry.module, entry.verb));
  const roles = $derived((entry.roleIds ?? []).flatMap((id) => dashboardStore.state.discordRoles.find((r) => r.id === id) ?? []));
  const actorIdentity = $derived(memberIdentities.get(entry.actor.userId));
  const targetIdentity = $derived(entry.target?.kind === 'member' ? memberIdentities.get(entry.target.id) : undefined);
  const canOpenMember = $derived(memberCaseModal.canOpen);

  function openMember(userId: string | null, name: string) {
    // La raison proposée pour une sanction depuis la fiche : l'action journalisée.
    if (userId && canOpenMember) void memberCaseModal.show(userId, name, m.lg_action_from_log({ action: entry.verb }));
  }
</script>

<aside class={['flex min-w-0 flex-col gap-3', inSheet ? 'lgj-sheet pb-4' : 'lgj-side rounded-2xl border border-outline-variant bg-surface-container-lowest p-4 lg:sticky lg:top-[calc(var(--app-navbar-height)+1rem)] lg:max-h-[calc(100dvh-var(--app-navbar-height)-2rem)] lg:overflow-y-auto']} aria-label={m.lgj_detail_label()}>
  <div class="flex items-center gap-2.5">
    <button
      type="button"
      class="-m-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1.5 text-left hover:bg-surface-container disabled:cursor-default disabled:hover:bg-transparent"
      disabled={!entry.actor.userId || !canOpenMember}
      aria-label={m.lgj_open_card({ name: entry.actor.name })}
      onclick={() => openMember(entry.actor.userId, entry.actor.name)}
    >
      <LogAvatar userId={entry.actor.userId} name={entry.actor.name} size={36} />
      <span class="min-w-0 flex-1">
        <span class="flex items-center gap-1.5 font-bold text-on-surface"><span class="truncate">{entry.actor.name}</span>{#if actorIdentity?.boostingSince}<BoosterBadge since={actorIdentity.boostingSince} size={14} />{/if}</span>
        {#if actorIdentity?.username}<span class="block text-xs text-on-surface-variant">@{actorIdentity.username}</span>{/if}
      </span>
      {#if entry.actor.userId && canOpenMember}<Papicon icon="arrow-up-right" size={14} class="text-on-surface-variant" />{/if}
    </button>
    {#if !inSheet}
    <button type="button" class="flex h-9 w-9 flex-none items-center justify-center rounded-full border border-outline-variant text-on-surface-variant hover:bg-surface-container" aria-label={m.lgj_close_detail()} data-tip={m.lgj_close_detail()} data-tip-pos="bend" onclick={onclose}>
      <Papicon icon="x" size={16} />
    </button>
    {/if}
  </div>

  <p class="mt-1 text-base leading-snug text-on-surface">
    <LogKindIcon verb={entry.verb} module={entry.module} />
    {entry.verb}
    {#if entry.target}<span class="text-on-surface-variant" aria-hidden="true">→</span>{/if}
    {#if entry.target?.kind === 'member'}
      <button type="button" class="inline-flex items-center gap-1.5 align-bottom font-bold hover:underline disabled:no-underline" disabled={!canOpenMember || !entry.target.id} aria-label={m.lgj_open_card({ name: entry.target.label })} onclick={() => openMember(entry.target?.id ?? null, entry.target?.label ?? '')}>
        <LogAvatar userId={entry.target.id} name={entry.target.label} size={22} />{entry.target.label}
        {#if targetIdentity?.username}<span class="text-sm font-medium text-on-surface-variant">@{targetIdentity.username}</span>{/if}
        {#if targetIdentity?.boostingSince}<BoosterBadge since={targetIdentity.boostingSince} size={15} />{/if}
      </button>
    {:else if entry.target?.kind === 'role' && entry.target.id}
      <button type="button" class="border-b border-dotted border-primary font-bold" aria-label={m.lgj_open_role_card()} data-tip={m.lgj_open_role_card()} onclick={() => onopenrole(entry.target?.id ?? '', entry.target?.label ?? '')}>{entry.target.label}</button>
    {:else if entry.target}<b>{entry.target.label}</b>{/if}
  </p>

  <div class="flex flex-wrap gap-2">
    {#if entry.sensitive}<button type="button" class="lgj-tag lgj-tag--warn" data-tip={m.lgj_tip_sensitive()} data-tip-pos="start">{m.lgj_tag_sensitive()}</button>{/if}
    {#if entry.undone}<button type="button" class="lgj-tag" data-tip={m.lgj_tip_undone()} data-tip-pos="start">{m.lgj_tag_undone()}</button>{/if}
  </div>

  <dl class="m-0 grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-2 border-t border-outline-variant py-3 text-sm">
    <dt class="text-on-surface-variant">{m.lgj_when()}</dt>
    <dd class="m-0">{when}<span class="text-on-surface-variant"> · {relative}</span></dd>
    <dt class="text-on-surface-variant">{m.lgj_module()}</dt>
    <dd class="m-0 flex items-center gap-2"><span class="lgj-dot" style="background:{moduleColor(entry.module)}" aria-hidden="true"></span>{entry.module}</dd>
    <dt class="text-on-surface-variant">{m.lgj_channel()}</dt>
    <dd class="m-0">{place ?? '—'}</dd>
    {#if roles.length}
      <dt class="text-on-surface-variant">{m.lgj_role()}</dt>
      <dd class="m-0 flex flex-wrap gap-x-3 gap-y-1">
        {#each roles as role (role.id)}
          <button type="button" class="border-b border-dotted border-primary font-bold" aria-label={m.lgj_open_role_named({ name: role.name })} data-tip={m.lgj_open_role_named({ name: role.name })} onclick={() => onopenrole(role.id, role.name)}>{role.name}</button>
        {/each}
      </dd>
    {/if}
  </dl>

  {#if entry.changes.length}
    <div>
      <b class="text-xs text-on-surface-variant">{m.lgj_changes()}</b>
      {#each entry.changes as c (c.key + c.before + c.after)}
        <div class="flex flex-wrap items-center gap-2 border-t border-outline-variant py-2.5 first:mt-1.5">
          <span class="w-full text-xs text-on-surface-variant">{c.key}</span>
          {#if c.lines}
            <div class="w-full whitespace-pre-wrap break-words font-mono text-xs">
              {#each c.lines as line, i (i)}
                <div class={line.type === 'added' ? 'bg-success/10 text-on-success-container' : line.type === 'removed' ? 'bg-error/10 text-on-error-container' : 'text-on-surface-variant'}>{line.type === 'added' ? '+ ' : line.type === 'removed' ? '− ' : ''}{line.content}</div>
              {/each}
            </div>
          {:else}
          {#each [{ v: c.before, id: c.beforeRoleId, cls: 'lgj-diff-before' }, { v: c.after, id: c.afterRoleId, cls: 'lgj-diff-after' }] as side, i (i)}
            {#if i === 1}<span aria-hidden="true">→</span>{/if}
            {#if side.id}
              <button type="button" class={side.cls} aria-label={m.lgj_open_role_named({ name: side.v })} data-tip={m.lgj_open_role_named({ name: side.v })} onclick={() => onopenrole(side.id ?? '', side.v)}>{side.v}</button>
            {:else}<span class={side.cls}>{side.v}</span>{/if}
          {/each}
          {/if}
        </div>
      {/each}
    </div>
  {:else if entry.rawDetails}
    <div class="border-t border-outline-variant pt-3"><LogDetails details={entry.rawDetails} channelId={entry.channelId} /></div>
  {/if}

  <div class="border-t border-outline-variant pt-3">
    <b class="text-xs text-on-surface-variant">{m.lgj_other_modules()}</b>
    <div class="mt-1 flex flex-col">
      {#if entry.actor.userId && canOpenMember}
        <button type="button" class="lgj-item" onclick={() => openMember(entry.actor.userId, entry.actor.name)}>
          <span class="lgj-dot" style="background:{moduleColor('Membres')}" aria-hidden="true"></span><span class="flex-1">{m.lgj_card_of({ name: entry.actor.name })}</span><Papicon icon="arrow-up-right" size={14} class="text-on-surface-variant" />
        </button>
      {/if}
      {#if href}
        <a class="lgj-item" {href}><span class="lgj-dot" style="background:{moduleColor(entry.module)}" aria-hidden="true"></span><span class="flex-1">{m.lgj_page_of({ module: entry.module })}</span><Papicon icon="arrow-up-right" size={14} class="text-on-surface-variant" /></a>
      {/if}
      <button type="button" class="lgj-item" onclick={() => onfilter('module', entry.module)}>
        <span class="lgj-dot" style="background:{moduleColor(entry.module)}" aria-hidden="true"></span><span class="flex-1">{m.lgj_more_on_module({ module: entry.module })}</span>
      </button>
      <button type="button" class="lgj-item" onclick={() => onfilter('who', entry.actor.name)}>
        <span class="lgj-dot" style="background:{moduleColor(entry.actor.name)}" aria-hidden="true"></span><span class="flex-1">{m.lgj_more_by_actor({ name: entry.actor.name })}</span>
      </button>
    </div>
  </div>

  <div class="flex flex-wrap gap-2">
    {#if entry.undoable && onundo}
      <Button variant="primary" icon="rotate-ccw" onclick={() => onundo(entry)}>{entry.undone ? m.lgj_redo() : m.lgj_undo()}</Button>
    {/if}
    {#if canTranscribe}
      <Button icon="file-text" onclick={() => ontranscribe(entry)} data-tip={m.lgj_transcribe_tip()} data-tip-pos="start">{m.lgj_transcribe_around()}</Button>
    {/if}
    <button type="button" class="flex h-10 w-10 items-center justify-center rounded-full border border-outline-variant text-on-surface-variant hover:bg-surface-container" aria-label={m.lgj_copy_entry_link()} data-tip={m.lgj_copy_entry_link()} data-tip-pos="start" onclick={() => oncopylink(entry)}>
      <Papicon icon="link" size={16} />
    </button>
  </div>

  {#if related.length}
    <div class="border-t border-outline-variant pt-3">
      <b class="text-xs text-on-surface-variant">{m.lgj_same_person_day()}</b>
      {#each related as r (r.id)}
        <button type="button" class="lgj-item mt-0.5" onclick={() => onselect(r.id)}>
          <span class="w-10 flex-none text-xs tabular-nums text-on-surface-variant">{fmt({ hour: '2-digit', minute: '2-digit' }, new Date(r.at))}</span>
          <span class="min-w-0 flex-1 truncate">{r.verb}{r.detail ? ` · ${readableLogText(r.detail)}` : ''}</span>
        </button>
      {/each}
    </div>
  {/if}
</aside>
