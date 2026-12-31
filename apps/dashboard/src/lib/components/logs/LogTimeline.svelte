<!--
  Chronologie groupée par jour : l'heure, l'auteur, la phrase, son détail, puis
  à droite le contexte (membre visé, rôle, salon) et la pastille du module.
  Six lignes par jour, le reste se déplie.
-->
<script lang="ts">
  import { m, dateLocale } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import UserDisplay from '../UserDisplay.svelte';
  import BoosterBadge from '../BoosterBadge.svelte';
  import LogAvatar from './LogAvatar.svelte';
  import LogKindIcon from './LogKindIcon.svelte';
  import { memberIdentities } from '../../stores/memberIdentities.svelte';
  import { readableLogText } from '../../logDetails';
  import { logModuleHref } from '../../logModuleLinks';
  import { moduleColor } from '../../logs/moduleColor';
  import { slide } from 'svelte/transition';
  import { prefersReducedMotion } from '../../stores/media.svelte';
  import { dayKey } from '../../logs/logsView';
  import type { LogDayGroup } from '../../logs/logsView';
  import type { LogEntry, LogFeedSource } from '../../logs/types';

  const PER_DAY = 6;

  let {
    groups,
    selectedId,
    expanded,
    expandAll = false,
    channelLabel,
    unitSource,
    onselect,
    onexpand,
  }: {
    groups: LogDayGroup[];
    selectedId: string | null;
    expanded: ReadonlySet<string>;
    expandAll?: boolean;
    channelLabel: (channelId: string | null) => string | null;
    unitSource: LogFeedSource;
    onselect: (id: string) => void;
    onexpand: (dayKey: string) => void;
  } = $props();

  const fmt = (options: Intl.DateTimeFormatOptions, date: Date) => new Intl.DateTimeFormat(dateLocale(), options).format(date);
  const today = $derived(dayKey(new Date()));
  const yesterday = $derived(dayKey(new Date(Date.now() - 86_400_000)));

  function dayLabel(g: LogDayGroup): string {
    if (g.key === today) return m.lgj_today();
    if (g.key === yesterday) return m.lgj_yesterday();
    const label = fmt({ weekday: 'long', day: 'numeric', month: 'long' }, g.date);
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  function count(n: number): string {
    const unit = unitSource === 'staff' ? (n === 1 ? m.lgj_unit_action_one() : m.lgj_unit_action_many()) : n === 1 ? m.lgj_unit_event_one() : m.lgj_unit_event_many();
    return `${n} ${unit}`;
  }

  const time = (e: LogEntry) => fmt({ hour: '2-digit', minute: '2-digit' }, new Date(e.at));
  const handleOf = (e: LogEntry) => {
    const id = e.target?.kind === 'member' ? e.target.id : null;
    const known = memberIdentities.get(id);
    return known?.username ? `@${known.username}` : null;
  };
</script>

{#each groups as g (g.key)}
  {@const cap = expandAll || expanded.has(g.key) ? g.entries.length : PER_DAY}
  <div class="border-t-[3px] border-outline-variant first:border-t-0">
    <h3 class="flex items-baseline gap-2.5 px-4 pb-2 pt-3.5">
      <b class="text-sm text-on-surface">{dayLabel(g)}</b>
      <span class="text-xs text-on-surface-variant">{count(g.entries.length)}</span>
    </h3>
    <ul>
      {#each g.entries.slice(0, cap) as e (e.id)}
        {@const href = logModuleHref(e.module, e.verb)}
        {@const on = selectedId === e.id}
        {@const place = channelLabel(e.channelId)}
        <li class="lgj-row flex items-center gap-3 px-4" data-selected={on} style={e.undone ? 'opacity:.6' : ''} transition:slide={{ duration: expandAll || $prefersReducedMotion ? 0 : 220 }}>
          <button type="button" class="lgj-row__main flex min-h-[3.4rem] min-w-0 flex-1 items-center gap-3 py-2 text-left outline-none" aria-pressed={on} onclick={() => onselect(e.id)}>
            <span class="w-11 flex-none text-xs tabular-nums text-on-surface-variant max-md:hidden">{time(e)}</span>
            <LogAvatar userId={e.actor.userId} name={e.actor.name} />
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="text-sm text-on-surface max-md:line-clamp-2 md:truncate">
                <b>{e.actor.name}</b>
                <span class="text-on-surface-variant">· <LogKindIcon verb={e.verb} module={e.module} /> {e.verb}</span>
                {#if e.target}
                  <span class="text-on-surface-variant" aria-hidden="true">→</span>
                  {#if e.target.kind === 'member'}
                    <UserDisplay userId={e.target.id} name={e.target.label} size="xs" tag={false} boost={false} class="align-middle" />
                  {:else}<b>{e.target.label}</b>{/if}
                {/if}
              </span>
              {#if e.detail}<span class="truncate text-xs text-on-surface-variant">{readableLogText(e.detail)}</span>{/if}
              <!-- Téléphone : l'heure, le module et les étiquettes passent sous la phrase. -->
              <span class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-on-surface-variant md:hidden">
                <span class="tabular-nums">{time(e)}</span>
                <span class="flex items-center gap-1"><span class="lgj-dot" style="background:{moduleColor(e.module)}" aria-hidden="true"></span>{e.module}</span>
                {#if e.undone}<span class="lgj-tag">{m.lgj_tag_undone()}</span>{/if}
                {#if e.sensitive}<span class="lgj-tag lgj-tag--warn">{m.lgj_tag_sensitive()}</span>{/if}
              </span>
            </span>
            {#if e.undone}<span class="lgj-tag max-md:hidden">{m.lgj_tag_undone()}</span>{/if}
            {#if e.sensitive}<span class="lgj-tag lgj-tag--warn max-md:hidden">{m.lgj_tag_sensitive()}</span>{/if}
          </button>
          {#if e.target?.kind === 'member'}
            {@const handle = handleOf(e)}
            <span class="lgj-ent"><span class="truncate">{handle ?? e.target.label}</span>{#if memberIdentities.get(e.target.id)?.boostingSince}<BoosterBadge since={memberIdentities.get(e.target.id)?.boostingSince ?? null} size={14} />{/if}</span>
          {:else if e.target?.kind === 'role'}
            <span class="lgj-ent lgj-ent--solid"><span class="lgj-dot" style="background:{moduleColor(e.target.label)}" aria-hidden="true"></span><span class="truncate">{e.target.label}</span></span>
          {:else if place}
            <span class="lgj-ent"><span class="truncate">{place}</span></span>
          {:else}
            <span class="lgj-ent invisible" aria-hidden="true"></span>
          {/if}
          {#if href}
            <a class="lgj-chip" style="--chip:{moduleColor(e.module)}" {href} aria-label={m.lgj_open_module({ module: e.module })}>
              <span>{e.module}</span><span class="lgj-chip__arrow"><Papicon icon="arrow-up-right" size={14} /></span>
            </a>
          {:else}
            <span class="lgj-chip" style="--chip:{moduleColor(e.module)}"><span>{e.module}</span></span>
          {/if}
        </li>
      {/each}
    </ul>
    {#if g.entries.length > cap}
      <button type="button" class="flex w-full items-center justify-center border-t border-outline-variant py-3 text-sm font-semibold text-primary hover:bg-surface-container" onclick={() => onexpand(g.key)}>
        {m.lgj_show_more({ n: g.entries.length - cap })}
      </button>
    {/if}
  </div>
{/each}
