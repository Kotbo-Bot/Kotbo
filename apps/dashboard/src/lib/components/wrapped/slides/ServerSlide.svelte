<script lang="ts">
  /** Une slide du Wrapped serveur. */
  import type { WrappedServerSlides } from '@kotbo/contracts';
  import { WRAPPED_RELEASES } from '@kotbo/contracts';
  import type { StoryItem } from '../../../wrapped/stories';
  import { dayMonth, initials, maxOf } from '../../../wrapped/format';
  import { emotionLabel, trendLabel } from '../../../wrapped/labels';
  import { m } from '../../../i18n';
  import { Button } from '../../ui';
  import Hero from '../Hero.svelte';
  import Emoji from '../Emoji.svelte';
  import Lead from '../Lead.svelte';
  import Foot from '../Foot.svelte';
  import Fill from '../Fill.svelte';
  import Ring from '../Ring.svelte';
  import Stack from '../Stack.svelte';
  import type { SlideEnv } from './types';

  const { item, env }: { item: StoryItem; env: SlideEnv } = $props();
  const as = <K extends keyof WrappedServerSlides>(_id: K) => item.data as WrappedServerSlides[K];
  const guildName = $derived(env.guild?.name ?? '');
  const fmt = (n: number) => new Intl.NumberFormat(env.locale).format(n);
  const MEDALS = ['🥇', '🥈', '🥉'];
  const trophyLabel = (key: string) => ({
    markdown: m.wr_s_tr_markdown(), mentions: m.wr_s_tr_mentions(), replies: m.wr_s_tr_replies(), commands: m.wr_s_tr_commands(),
    gifs: m.wr_s_tr_gifs(), links: m.wr_s_tr_links(), roleChanges: m.wr_s_tr_role_changes(), mostRoles: m.wr_s_tr_most_roles(),
  }[key] ?? '');
</script>

{#if item.id === 'intro'}
  {@const d = as('intro')}
  {#if env.guild?.iconUrl}<div class="r tw" style="--d:0;--w:30%"><img class="tilt round" style="--rot:8deg" src={env.guild.iconUrl} alt="" /></div>{/if}
  <Lead d={2}>{m.wr_s_intro_lead({ guild: guildName })}</Lead>
  <Hero value={d.members} d={3} />
  <Lead d={4}>{m.wr_s_intro_after()}</Lead>
{:else if item.id === 'activity'}
  {@const d = as('activity')}
  <Lead>{m.wr_s_act_lead()}</Lead>
  <Hero value={d.messages} d={1} mode="m" />
  <Lead d={2}>{m.wr_s_act_after({ hours: fmt(Math.round(d.voiceHours)) })}</Lead>
  <Fill d={3} rows={[{ label: m.wr_s_act_joined(), value: d.joined, text: `+${fmt(d.joined)}` }, { label: m.wr_s_act_left(), value: d.left, text: `−${fmt(d.left)}` }]} />
  {#if d.peakMembers}<Foot d={4} items={[[fmt(d.peakMembers.count), m.wr_s_act_peak({ date: dayMonth(d.peakMembers.date, env.locale) })]]} />{/if}
{:else if item.id === 'recordDay'}
  {@const d = as('recordDay')}
  <Lead>{m.wr_s_rec_lead({ date: dayMonth(d.date, env.locale) })}</Lead>
  <Hero value={d.messages} d={1} />
  <Lead d={2}>{m.wr_s_rec_after()}</Lead>
{:else if item.id === 'podium'}
  {@const d = as('podium')}
  {@const order = [d.top[1], d.top[0], d.top[2]]}
  {@const heights = [56, 100, 40]}
  <Lead>{m.wr_s_pod_lead()}</Lead>
  <div class="r" style="--d:1">
    <div class="podium">
      {#each order as p, i (i)}
        {#if p}
          {@const rank = i === 1 ? 0 : i === 0 ? 1 : 2}
          <div class="pcol">
            {#if p.avatarUrl}<img src={p.avatarUrl} alt="" />{:else}<span class="av">{initials(p.displayName)}</span>{/if}
            <b>{p.displayName ?? '—'}</b>
            <i style="height:{heights[i]}%;--k:{rank}"><span aria-hidden="true">{MEDALS[rank]}</span></i>
          </div>
        {/if}
      {/each}
    </div>
  </div>
  <Foot d={3} items={d.channels.slice(0, 2).map((c) => [`#${c.name}`, `${fmt(c.messages)} ${m.wr_tile_messages().toLowerCase()}`] as const)} />
{:else if item.id === 'highlights'}
  {@const d = as('highlights')}
  <Lead>{m.wr_s_hi_lead()}</Lead>
  <Stack d={1} cards={[
    ...(d.raid ? [{ big: fmt(d.raid.refused), title: m.wr_s_hi_raid(), sub: m.wr_s_hi_raid_sub({ date: dayMonth(d.raid.date, env.locale) }) }] : []),
    ...(d.giveaway ? [{ big: fmt(d.giveaway.participants), title: m.wr_s_hi_giveaway(), sub: m.wr_s_hi_giveaway_sub() }] : []),
    ...(d.reactedMessage ? [{ big: fmt(d.reactedMessage.reactions), title: m.wr_s_hi_react(), sub: m.wr_s_hi_react_sub() }] : []),
  ]} />
{:else if item.id === 'eventsGiveaways'}
  {@const d = as('eventsGiveaways')}
  <Lead>{m.wr_s_ev_lead()}</Lead>
  <Hero value={d.events} unit={m.wr_s_ev_unit()} d={1} mode="m" />
  {#if d.topEvents.length}
    <Fill d={2} rows={d.topEvents.slice(0, 3).map((e) => ({ label: e.title, value: e.participants, text: m.wr_s_ev_people({ n: fmt(e.participants) }) }))} />
  {/if}
  <Foot d={4} items={[[d.eventParticipations, m.wr_s_ev_parts()], [d.giveaways, m.wr_s_ev_giveaways()], [d.winners, m.wr_s_ev_winners()]]} />
{:else if item.id === 'rpg'}
  {@const d = as('rpg')}
  <Lead>{m.wr_s_rpg_lead()}</Lead>
  <Hero value={d.adventurers} unit={m.wr_s_rpg_unit()} d={1} mode="m" />
  <Foot d={3} items={[[d.battles, m.wr_s_rpg_battles()], [d.dungeons, m.wr_s_rpg_dungeons()], ...(d.topGuild ? [[d.topGuild, m.wr_s_rpg_guild()] as const] : [])]} />
{:else if item.id === 'reactions'}
  {@const d = as('reactions')}
  {@const top = maxOf(d.monthly)}
  {@const peak = d.monthly.indexOf(top)}
  <Lead>{m.wr_s_re_lead({ guild: guildName })}</Lead>
  {#if d.top[0]}<Hero value={d.top[0].count} unit={m.wr_s_re_unit()} d={1} mode="m" />{/if}
  <Fill d={2} rows={d.top.map((e) => ({ label: `${e.emoji}`, value: e.count }))} />
  {#if d.monthly.length}
    <div class="r" style="--d:4">
      <div class="mbars" role="img" aria-label={m.wr_s_re_peak()}>{#each d.monthly as v, i (i)}<i class={i === peak ? 'pk' : ''} style="--h:{top ? v / top : 0};--k:{i}"></i>{/each}</div>
      <div class="max"><span>{new Intl.DateTimeFormat(env.locale, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 1)))}</span><span>{m.wr_s_re_peak()}</span><span>{new Intl.DateTimeFormat(env.locale, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 11, 1)))}</span></div>
    </div>
  {/if}
  <Foot d={5} items={[[d.total, m.wr_s_re_total()], [d.mentions, m.wr_s_re_mentions()]]} />
{:else if item.id === 'markdown'}
  {@const d = as('markdown')}
  <div class="coll r" style="--d:0">
    {#each d.topEmojis.slice(0, 4) as e, i (i)}<span style="--rot:{[-8, 6, -4, 9][i % 4]}deg"><span class="ce" aria-hidden="true"><Emoji value={e.emoji} /></span><b>{fmt(e.count)}</b></span>{/each}
  </div>
  <Lead d={1}>{m.wr_s_md_lead()}</Lead>
  <Hero value={d.percent} unit={m.wr_m_md_unit()} d={2} />
  <Lead d={3}>{m.wr_s_md_after()}</Lead>
  <Fill d={4} rows={[
    { label: m.wr_m_md_bold(), value: d.breakdown.bold }, { label: m.wr_m_md_code(), value: d.breakdown.code },
    { label: m.wr_m_md_quote(), value: d.breakdown.quote }, { label: m.wr_m_md_spoiler(), value: d.breakdown.spoiler },
  ]} />
{:else if item.id === 'climate'}
  {@const d = as('climate')}
  <Lead>{m.wr_s_cl_lead()}</Lead>
  <div class="r" style="--d:1">
    <div class="duo">
      {#if d.pulseAverage !== null}<Ring p={d.pulseAverage / 100} value={String(Math.round(d.pulseAverage))} label={m.wr_s_cl_label()} />{/if}
      {#if d.trend}<div><Lead>{m.wr_s_cl_trend()}</Lead><div class="hero w" style="font-size:calc(12 * var(--u))">{trendLabel(d.trend)}</div></div>{/if}
    </div>
  </div>
  {#if d.emotions?.length}
    <Fill d={3} rows={d.emotions.map((e) => ({ label: emotionLabel(e.key), value: e.percent, text: `${Math.round(e.percent)} %` }))} />
  {/if}
{:else if item.id === 'roles'}
  {@const d = as('roles')}
  <Lead>{m.wr_s_ro_lead({ role: d.top[0]?.name ?? '' })}</Lead>
  {#if d.top[0]}<Hero value={d.top[0].count} unit={m.wr_s_ro_unit()} d={1} mode="m" />{/if}
  <Fill d={2} rows={d.top.map((r) => ({ label: r.name, value: r.count, color: r.color }))} />
{:else if item.id === 'trophiesTalk'}
  {@const d = as('trophiesTalk')}
  <Lead>{m.wr_s_tr_talk_lead()}</Lead>
  <Stack d={1} cards={d.items.map((t) => ({ big: fmt(t.count), title: t.person.displayName ?? '—', sub: trophyLabel(t.key) }))} />
{:else if item.id === 'trophiesShare'}
  {@const d = as('trophiesShare')}
  <Lead>{m.wr_s_tr_share_lead()}</Lead>
  <Stack d={1} cards={d.items.map((t) => ({ big: fmt(t.count), title: t.person.displayName ?? '—', sub: trophyLabel(t.key) }))} />
{:else if item.id === 'unusedAssets'}
  {@const d = as('unusedAssets')}
  {@const never = d.emojis.never + d.stickers.never}
  <div class="coll r" style="--d:0">
    {#each d.emojis.sample.slice(0, 4) as e, i (e.id)}<span style="--rot:{[-8, 6, -4, 9][i % 4]}deg"><span class="ce" aria-hidden="true"><Emoji value={e.id} /></span></span>{/each}
  </div>
  <Lead d={1}>{m.wr_s_un_lead({ guild: guildName })}</Lead>
  <Hero value={never} unit={m.wr_s_un_unit()} d={2} mode="m" />
  <Lead d={3}>{m.wr_s_un_after()}</Lead>
  {#if d.emojis.lonely || d.stickers.lonely}
    <Stack d={4} cards={[
      ...(d.emojis.lonely ? [{ big: '1', title: d.emojis.lonely.name, sub: m.wr_s_un_lonely_emoji() }] : []),
      ...(d.stickers.lonely ? [{ big: '1', title: d.stickers.lonely.name, sub: m.wr_s_un_lonely_sticker() }] : []),
    ]} />
  {/if}
{:else if item.id === 'staffSummary'}
  {@const d = as('staffSummary')}
  <Lead>{m.wr_s_st_lead()}</Lead>
  <Hero value={d.ticketsResolved} d={1} />
  <Lead d={2}>{d.firstResponseMedianMinutes !== null ? m.wr_s_st_after({ n: Math.round(d.firstResponseMedianMinutes) }) : m.wr_s_st_after_nomedian()}</Lead>
  <Foot d={4} items={[[d.staffCount, m.wr_s_st_members()], [d.poles, m.wr_s_st_poles()]]} />
{:else if item.id === 'kotboMoved'}
  <Lead>{m.wr_s_moved_lead()}</Lead>
  <Hero value={WRAPPED_RELEASES.length} unit={m.wr_s_moved_unit()} d={1} />
  <div class="fan r" style="--d:2" aria-hidden="true">
    {#each [['10.0', '#7c3aed', '#be123c'], ['10.1', '#0e7490', '#4f46e5'], ['10.2', '#9a3412', '#be185d']] as [v, c1, c2], i (v)}<span style="--i:{i};--c1:{c1};--c2:{c2}">v{v}</span>{/each}
  </div>
  <Lead d={3}>{m.wr_s_moved_after()}</Lead>
{:else if item.id === 'kotboUsed'}
  {@const d = as('kotboUsed')}
  <Lead>{m.wr_s_used_lead({ guild: guildName })}</Lead>
  <Stack d={1} cards={d.items.map((i) => ({
    big: fmt(i.count),
    title: { giveaways: m.wr_s_used_giveaways(), site: m.wr_s_used_site(), shield: m.wr_s_used_shield(), quests: m.wr_s_used_quests(), tickets: m.wr_s_used_tickets() }[i.key],
    sub: { giveaways: m.wr_s_used_giveaways_sub(), site: m.wr_s_used_site_sub(), shield: m.wr_s_used_shield_sub(), quests: m.wr_s_used_quests_sub(), tickets: m.wr_s_used_tickets_sub() }[i.key],
  }))} />
  <div class="r" style="--d:5"><Button variant="primary" onclick={() => env.act('trailer')}>{m.wr_s_used_trailer()}</Button></div>
{:else if item.id === 'end'}
  <Lead>{m.wr_s_end_lead()}</Lead>
  <Hero value={m.wr_s_end_hero({ guild: guildName })} d={1} mode="w" />
  <p class="sub r" style="--d:2">{m.wr_s_end_sub()}</p>
  <div class="r" style="--d:3"><Button variant="primary" onclick={() => env.act('recap')}>{m.wr_recap_view_server()}</Button></div>
{/if}
