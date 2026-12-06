<script lang="ts">
  /** Une slide du Wrapped global (tous les serveurs Kotbo de la personne). */
  import type { WrappedGlobalSlides } from '@kotbo/contracts';
  import type { StoryItem } from '../../../wrapped/stories';
  import { archetypeArt } from '../../../wrapped/archetypeArt';
  import { archetypeLabel, archetypePhrase } from '../../../wrapped/labels';
  import { m } from '../../../i18n';
  import Hero from '../Hero.svelte';
  import Lead from '../Lead.svelte';
  import Fill from '../Fill.svelte';
  import Stack from '../Stack.svelte';
  import type { SlideEnv } from './types';

  const { item, env }: { item: StoryItem; env: SlideEnv } = $props();
  const as = <K extends keyof WrappedGlobalSlides>(_id: K) => item.data as WrappedGlobalSlides[K];
  const fmt = (n: number) => new Intl.NumberFormat(env.locale).format(n);
</script>

{#if item.id === 'servers'}
  {@const d = as('servers')}
  <Lead>{m.wr_g_servers_lead()}</Lead>
  <Hero value={d.count} unit={m.wr_g_servers_unit()} d={1} />
  <Fill d={2} rows={d.guilds.slice(0, 5).map((g) => ({ label: g.name, value: g.messages }))} />
{:else if item.id === 'totals'}
  {@const d = as('totals')}
  <Lead>{m.wr_g_totals_lead()}</Lead>
  <Stack d={1} cards={[
    { big: fmt(d.messages), title: m.wr_g_totals_messages(), sub: '' },
    { big: `${fmt(Math.round(d.voiceHours))} h`, title: m.wr_g_totals_voice(), sub: '' },
    { big: fmt(d.activeDays), title: m.wr_g_totals_days(), sub: '' },
    { big: fmt(d.reactionsGiven), title: m.wr_g_totals_reactions(), sub: '' },
  ]} />
{:else if item.id === 'topServer'}
  {@const d = as('topServer')}
  <Lead>{m.wr_g_top_lead()}</Lead>
  <Hero value={d.name} d={1} mode="w" />
  <Lead d={3}>{m.wr_g_top_after({ n: fmt(d.messages), pct: d.percent })}</Lead>
{:else if item.id === 'personality'}
  {@const d = as('personality')}
  <Lead>{m.wr_g_pers_lead()}</Lead>
  <div class="r tw" style="--d:1;--w:100%"><img class="tilt" style="--rot:3deg" src={archetypeArt(d.archetype.id)} alt={archetypeLabel(d.archetype.id)} /></div>
  <Hero value={archetypeLabel(d.archetype.id)} d={2} mode="w" />
  <p class="sub r" style="--d:3">{archetypePhrase(d.archetype.id)}</p>
{/if}
