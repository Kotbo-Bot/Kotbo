<script lang="ts">
  /** Une slide du Wrapped membre ; `item.id` dit laquelle, les données viennent du snapshot. */
  import type { WrappedMemberSlides } from '@kotbo/contracts';
  import type { StoryItem } from '../../../wrapped/stories';
  import { archetypeArt } from '../../../wrapped/archetypeArt';
  import { archetypeLabel, archetypePhrase } from '../../../wrapped/labels';
  import { dayMonth, hourLabel, nightShare, sinceDate, weekdayName, wholeDays } from '../../../wrapped/format';
  import { m } from '../../../i18n';
  import { Button } from '../../ui';
  import Hero from '../Hero.svelte';
  import Emoji from '../Emoji.svelte';
  import Lead from '../Lead.svelte';
  import Foot from '../Foot.svelte';
  import Fill from '../Fill.svelte';
  import Rank from '../Rank.svelte';
  import type { SlideEnv } from './types';

  const { item, env }: { item: StoryItem; env: SlideEnv } = $props();
  const as = <K extends keyof WrappedMemberSlides>(_id: K) => item.data as WrappedMemberSlides[K];
  const name = $derived(env.subject?.displayName ?? '');
  // Page publique : 3e personne. `who` ouvre une phrase (« Léa a écrit »), `whoMid` s'insère en milieu de phrase.
  const who = $derived(name || m.wr_pub_someone());
  const whoMid = $derived(name || m.wr_pub_someone_mid());
  /** Texte à la 2e personne en privé, sa variante `_pub` en 3e personne sur la page publique. */
  const pub = $derived(env.isPublic);
  const guildName = $derived(env.guild?.name ?? '');
  /** Cases vides avant le 1er janvier (la grille commence le lundi). */
  const JAN_OFFSET = (new Date(Date.UTC(2026, 0, 1)).getUTCDay() + 6) % 7;
  const fmt = (n: number) => new Intl.NumberFormat(env.locale).format(n);

  // Quiz du salon préféré : le choix est local à la slide.
  let picked = $state<string | null>(null);
  function pick(channelId: string) {
    if (picked) return;
    picked = channelId;
    env.unlock();
  }
</script>

{#if item.id === 'intro'}
  {@const d = as('intro')}
  {#if env.subject?.avatarUrl}
    <div class="r tw" style="--d:0;--w:46%"><img class="tilt round" style="--rot:-7deg" src={env.subject.avatarUrl} alt="" /></div>
  {/if}
  <Lead d={1}>{env.isPublic ? m.wr_m_intro_public({ guild: guildName }) : m.wr_m_intro_hello({ name, guild: guildName })}</Lead>
  <Hero value="2026" d={2} />
  {#if !env.isPublic}<Lead d={3}>{m.wr_m_intro_private()}</Lead>{:else if name}<Lead d={3}>{name}</Lead>{/if}
  {#if d.joinedAt}<span class="wr-sr">{dayMonth(d.joinedAt, env.locale)}</span>{/if}
{:else if item.id === 'messages'}
  {@const d = as('messages')}
  <Lead>{pub ? m.wr_m_messages_lead_pub({ who: whoMid }) : m.wr_m_messages_lead()}</Lead>
  <Hero value={d.total} d={1} />
  <Lead d={2}>{m.wr_m_messages_unit()}</Lead>
  <Foot d={4} items={[[m.wr_m_messages_top_n({ n: d.topPercent }), m.wr_m_messages_top()], [m.wr_m_messages_rank({ rank: d.rank }), m.wr_m_messages_rank_of({ of: fmt(d.ofMembers) })]]} />
{:else if item.id === 'voice'}
  {@const d = as('voice')}
  {@const days = wholeDays(d.hours)}
  <Lead>{pub ? m.wr_m_voice_lead_pub({ who: whoMid }) : m.wr_m_voice_lead()}</Lead>
  <Hero value={Math.round(d.hours)} unit={m.wr_m_voice_unit()} d={1} />
  <Lead d={2}>{m.wr_m_voice_after()}{#if days}{' '}<b>{m.wr_m_voice_days({ n: days })}</b>{/if}</Lead>
  {#if d.topChannel}<Foot d={4} items={[[`${Math.round(d.topChannel.hours)} h`, pub ? m.wr_m_voice_top_pub({ channel: d.topChannel.name }) : m.wr_m_voice_top({ channel: d.topChannel.name })]]} />{/if}
{:else if item.id === 'streak'}
  {@const d = as('streak')}
  <Lead>{pub ? m.wr_m_streak_lead_pub() : m.wr_m_streak_lead()}</Lead>
  <Hero value={d.longestDays} unit={m.wr_m_streak_unit()} d={1} />
  <Lead d={2}>{m.wr_m_streak_after({ from: dayMonth(d.from, env.locale), to: dayMonth(d.to, env.locale) })}</Lead>
  <div class="r" style="--d:3">
    <div class="well">
      <div class="cal" role="img" aria-label={m.wr_m_streak_cal({ n: d.activeDays })}>
        {#each Array(JAN_OFFSET) as _, i (i)}<i class="e"></i>{/each}
        {#each d.calendar as v, i (i)}<i class={v === 2 ? 's' : v ? 'a' : ''} style="--k:{i}"></i>{/each}
      </div>
    </div>
  </div>
  <Foot d={4} items={[[d.activeDays, m.wr_m_streak_active()]]} />
{:else if item.id === 'peak'}
  {@const d = as('peak')}
  {@const top = Math.max(...d.hourly, 1)}
  <Lead>{pub ? m.wr_m_peak_lead_pub() : m.wr_m_peak_lead()}</Lead>
  <Hero value={d.peakHour} unit=" h" d={1} />
  <div class="r" style="--d:2">
    <div class="well">
      <div class="hist" role="img" aria-label={hourLabel(d.peakHour)}>
        {#each d.hourly as v, i (i)}<i style="height:{(v / top) * 100}%;--k:{i}" class={i === d.peakHour ? 'm' : i >= 23 || i < 4 ? 'n' : ''}></i>{/each}
      </div>
      <div class="hax"><span>0 h</span><span>6 h</span><span>12 h</span><span>18 h</span><span>23 h</span></div>
    </div>
  </div>
  <Foot d={3} items={[[`${d.nightPercent || nightShare(d.hourly)} %`, pub ? m.wr_m_peak_night_pub() : m.wr_m_peak_night()], [weekdayName(d.strongestWeekday, env.locale), pub ? m.wr_m_peak_day_pub({ pct: d.weekdayPercent }) : m.wr_m_peak_day({ pct: d.weekdayPercent })]]} />
{:else if item.id === 'favoriteChannel'}
  {@const d = as('favoriteChannel')}
  <Lead>{pub ? m.wr_m_quiz_lead_pub({ who: whoMid }) : m.wr_m_quiz_lead()}</Lead>
  <p class="sub r" style="--d:1">{m.wr_m_quiz_sub()}</p>
  <div class="opts r" style="--d:2" role="group" aria-label={pub ? m.wr_m_quiz_lead_pub({ who: whoMid }) : m.wr_m_quiz_lead()}>
    {#each d.options as option (option.channelId)}
      {@const good = option.channelId === d.top.channelId}
      <button class="opt" class:ok={picked && good} class:no={picked && !good} disabled={picked !== null} onclick={() => pick(option.channelId)}>
        <span>#{option.name}</span>
        {#if picked && good}<small>{m.wr_quiz_good()}</small>{:else if picked === option.channelId}<small>{m.wr_quiz_mine()}</small>{/if}
      </button>
    {/each}
  </div>
  <div style="min-height:6em" aria-live="polite">
    {#if picked}
      <div class="r" style="--d:0;opacity:1;transform:none">
        <Hero value={d.top.messages} d={0} mode="m" />
        <p class="sub">{pub ? m.wr_m_quiz_reveal_pub({ channel: d.top.name, pct: d.top.percent }) : m.wr_m_quiz_reveal({ channel: d.top.name, pct: d.top.percent })} {picked === d.top.channelId ? m.wr_quiz_win() : m.wr_quiz_lose()}</p>
      </div>
    {/if}
  </div>
{:else if item.id === 'markdown'}
  {@const d = as('markdown')}
  <Hero value={d.percent} unit={m.wr_m_md_unit()} d={0} />
  <Lead d={1}>{pub ? m.wr_m_md_lead_pub() : m.wr_m_md_lead()}</Lead>
  <Fill d={2} rows={[
    { label: m.wr_m_md_bold(), value: d.breakdown.bold }, { label: m.wr_m_md_code(), value: d.breakdown.code },
    { label: m.wr_m_md_quote(), value: d.breakdown.quote }, { label: m.wr_m_md_spoiler(), value: d.breakdown.spoiler },
    { label: m.wr_m_md_heading(), value: d.breakdown.heading },
  ]} />
{:else if item.id === 'emojis'}
  {@const d = as('emojis')}
  {@const since = sinceDate(env.since, 'reactionsReceived')}
  {#if d.signature}<span class="bigemo r" style="--d:0;--rot:-10deg" aria-hidden="true"><Emoji value={d.signature.emoji} /></span>{/if}
  <Lead d={1}>{pub ? m.wr_m_emoji_lead_pub() : m.wr_m_emoji_lead()}</Lead>
  {#if d.signature}<Hero value={d.signature.count} unit={m.wr_m_emoji_unit()} d={2} mode="m" />{/if}
  <div class="coll r" style="--d:3">
    {#each d.top as e, i (i)}<span style="--rot:{[-8, 6, -4, 9][i % 4]}deg"><span class="ce" aria-hidden="true"><Emoji value={e.emoji} /></span><b>{fmt(e.count)}</b></span>{/each}
  </div>
  <Foot d={5} items={[
    [d.reactionsGiven, m.wr_m_emoji_given()],
    ...(d.reactionsReceived !== null ? [[d.reactionsReceived, since ? m.wr_m_emoji_received_since({ date: dayMonth(since, env.locale) }) : m.wr_m_emoji_received()] as const] : []),
  ]} />
{:else if item.id === 'accomplices'}
  {@const d = as('accomplices')}
  <Lead>{m.wr_m_acc_lead()}</Lead>
  <Rank d={1} rows={d.top.map((p) => ({ name: p.displayName, avatarUrl: p.avatarUrl, sub: '', value: fmt(p.exchanges) }))} />
  <Lead d={4}>{m.wr_m_acc_after()}</Lead>
  <Foot d={5} items={[[d.mentionsGiven, m.wr_m_acc_given()], [d.mentionsReceived, m.wr_m_acc_received()]]} />
{:else if item.id === 'levels'}
  {@const d = as('levels')}
  <Lead>{pub ? m.wr_m_lvl_lead_pub({ who }) : m.wr_m_lvl_lead()}</Lead>
  <Hero value={`+${d.toLevel - d.fromLevel}`} unit={m.wr_m_lvl_unit()} d={1} />
  <Lead d={2}>{m.wr_m_lvl_range({ from: d.fromLevel, to: d.toLevel })}</Lead>
  <Foot d={4} items={[[d.xpGained, m.wr_m_lvl_xp()], [d.coinsGained, m.wr_m_lvl_coins()]]} />
{:else if item.id === 'roles'}
  {@const d = as('roles')}
  <Lead>{pub ? m.wr_m_roles_lead_pub({ who }) : m.wr_m_roles_lead()}</Lead>
  <Hero value={d.total} unit={m.wr_m_roles_unit()} d={1} />
  {#if d.gained.length}
    <Lead d={2}>{m.wr_m_roles_gained({ n: d.gained.length })}</Lead>
    <div class="rolec r" style="--d:3">
      {#each d.gained as role (role.roleId)}<span><i style="--c:{role.color}"></i>{role.name} <small>{dayMonth(role.date, env.locale)}</small></span>{/each}
    </div>
  {/if}
{:else if item.id === 'eventsGiveaways'}
  {@const d = as('eventsGiveaways')}
  <Lead>{pub ? m.wr_m_ev_lead_pub({ who: whoMid }) : m.wr_m_ev_lead()}</Lead>
  <Hero value={d.events} unit={m.wr_m_ev_unit()} d={1} mode="m" />
  <Foot d={3} items={[[d.giveawaysEntered, m.wr_m_ev_giveaways({ won: d.giveawaysWon })], [d.giveawaysOfYear, m.wr_m_ev_of_year()]]} />
{:else if item.id === 'rpg'}
  {@const d = as('rpg')}
  <Lead>{pub ? m.wr_m_rpg_lead_pub({ who: whoMid }) : m.wr_m_rpg_lead()}</Lead>
  <Hero value={d.level} d={1} />
  <Foot d={3} items={[[d.battles, m.wr_m_rpg_battles()], [d.dungeons, m.wr_m_rpg_dungeons()], [d.fish, m.wr_m_rpg_fish()]]} />
{:else if item.id === 'staff'}
  {@const d = as('staff')}
  <p class="kick r">{m.wr_m_staff_kick()}</p>
  <Lead d={1}>{m.wr_m_staff_lead()}</Lead>
  <Hero value={d.ticketsHandled} unit={m.wr_m_staff_unit()} d={2} />
  {#if d.promotions.length}<Lead d={3}>{m.wr_m_staff_promo({ grade: d.promotions[d.promotions.length - 1].toGrade, date: dayMonth(d.promotions[d.promotions.length - 1].date, env.locale) })}</Lead>{/if}
  <Foot d={4} items={[[d.promotions.length, m.wr_m_staff_promotions()], [d.absences.count, m.wr_m_staff_absences({ days: d.absences.days })]]} />
{:else if item.id === 'personality'}
  {@const d = as('personality')}
  <Lead>{pub ? m.wr_m_pers_lead_pub({ who: whoMid }) : m.wr_m_pers_lead()}</Lead>
  <div class="r tw" style="--d:4;--w:100%"><img class="tilt" style="--rot:-3deg" src={archetypeArt(d.archetype.id)} alt={archetypeLabel(d.archetype.id)} /></div>
  <Hero value={archetypeLabel(d.archetype.id)} d={7} mode="w" />
  <p class="sub r" style="--d:9">
    {#if d.archetype.id === 'night_owl' && d.archetype.evidence.nightPercent}{pub ? m.wr_arch_night_percent_pub({ n: d.archetype.evidence.nightPercent }) : m.wr_arch_night_percent({ n: d.archetype.evidence.nightPercent })}{' '}{/if}{archetypePhrase(d.archetype.id, pub)}
  </p>
{:else if item.id === 'end'}
  <Lead>{m.wr_m_end_lead({ guild: guildName })}</Lead>
  <Hero value={m.wr_m_end_hero()} d={1} mode="w" />
  <div class="r" style="--d:2"><Button variant="primary" onclick={() => env.act('recap')}>{m.wr_recap_view()}</Button></div>
{/if}
