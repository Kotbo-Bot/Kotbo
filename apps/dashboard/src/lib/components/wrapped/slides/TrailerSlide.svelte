<script lang="ts">
  /** « Kotbo en 2026 » : la bande-annonce. Les écrans dans les appareils sont des illustrations. */
  import { WRAPPED_RELEASES } from '@kotbo/contracts';
  import type { StoryItem } from '../../../wrapped/stories';
  import { m } from '../../../i18n';
  import { Button } from '../../ui';
  import Hero from '../Hero.svelte';
  import Lead from '../Lead.svelte';
  import type { SlideEnv } from './types';

  const { item, env }: { item: StoryItem; env: SlideEnv } = $props();
</script>

{#if item.id === 'hook'}
  <Hero value={m.wr_k_hook_1()} d={1} mode="w" />
  <Hero value={WRAPPED_RELEASES.length} unit={m.wr_k_hook_2()} d={2} />
  <Hero value={m.wr_k_hook_3()} d={3} mode="w" />
  <img class="fiche r" style="--d:4" src="{import.meta.env.BASE_URL}wrapped-releases/10.1.webp" alt="Kotbo 10.1" width="1230" height="1100" />
{:else if item.id === 'shield'}
  <p class="kick r">{m.wr_k_shield_kick()}</p>
  <Hero value={m.wr_k_shield_hero()} d={1} mode="w" />
  <Lead d={2}>{m.wr_k_shield_lead()}</Lead>
  <div class="r devw e" style="--d:3"><div class="dev phone" style="--rot:-6deg"><div class="scr">
    <div class="mk"><p class="mk-k">Anti-raid</p><p class="mk-t">{m.wr_k_mk_alert()}</p>
      <div class="mk-seg"><span>Normal</span><span>Vigilance</span><span class="on">Raid</span></div>
      <div class="mk-row"><span>Shield</span><i class="mk-sw on"></i></div><div class="mk-row"><span>Kotbo Vision</span><i class="mk-sw on"></i></div><div class="mk-row"><span>Captcha</span><i class="mk-sw on"></i></div>
      <p class="mk-cmd">/shield</p></div>
  </div></div></div>
{:else if item.id === 'site'}
  <p class="kick r">{m.wr_k_site_kick()}</p>
  <Hero value={m.wr_k_site_hero()} d={1} mode="w" />
  <Lead d={2}>{m.wr_k_site_lead()}</Lead>
  <div class="r devw" style="--d:3"><div class="dev phone" style="--rot:5deg"><div class="scr">
    <div class="mk"><p class="mk-t">{env.guild?.name ?? 'Kotbo'}</p><div class="mk-blk"><b>{m.wr_k_mk_rules()}</b><b>{m.wr_k_mk_events()}</b><b>{m.wr_k_mk_join()}</b></div><div class="mk-drag">+</div></div>
  </div></div></div>
{:else if item.id === 'ident'}
  <p class="kick r">{m.wr_k_ident_kick()}</p>
  <Hero value={m.wr_k_ident_hero()} d={1} mode="w" />
  <Lead d={2}>{m.wr_k_ident_lead()}</Lead>
  <div class="ba r" style="--d:3">
    <div><span class="ba-l">{m.wr_k_before()}</span><div class="ba-row"><span class="pic">K</span><b>Kotbo</b><i>APP</i></div></div>
    <div><span class="ba-l">{m.wr_k_after()}</span><div class="ba-row on"><span class="pic">{(env.guild?.name ?? 'N').slice(0, 1)}</span><b>{env.guild?.name ?? 'Bot'}</b><i>APP</i></div></div>
  </div>
{:else if item.id === 'tickets'}
  <p class="kick r">{m.wr_k_tickets_kick()}</p>
  <Hero value={m.wr_k_tickets_hero()} d={1} mode="w" />
  <Lead d={2}>{m.wr_k_tickets_lead()}</Lead>
  <div class="r devw e sm" style="--d:3"><div class="dev phone" style="--rot:-5deg"><div class="scr">
    <div class="mk"><p class="mk-k">kotbo.fr</p><p class="mk-t">{m.wr_k_mk_ticket()}</p><div class="mk-field">E-mail<span>nom@exemple.fr</span></div><span class="mk-btn">OK</span></div>
  </div></div></div>
{:else if item.id === 'dash'}
  <p class="kick r">{m.wr_k_dash_kick()}</p>
  <Hero value={m.wr_k_dash_hero()} d={1} mode="w" />
  <Lead d={2}>{m.wr_k_dash_lead()}</Lead>
  <div class="r devw wide" style="--d:3"><div class="dev laptop"><div class="scr" role="img" aria-label={m.wr_k_alt_accueil()}>
    <div class="dash"><i></i><div><b>Tickets</b><b>{m.wr_k_mk_sanctions()}</b><b>{m.wr_k_mk_absences()}</b><b>{m.wr_k_mk_meetings()}</b></div></div>
  </div></div></div>
{:else if item.id === 'tournaments'}
  <p class="kick r">{m.wr_k_tour_kick()}</p>
  <Hero value={m.wr_k_tour_hero()} d={1} mode="w" />
  <Lead d={2}>{m.wr_k_tour_lead()}</Lead>
  <div class="r devw e sm" style="--d:3"><div class="dev phone" style="--rot:5deg"><div class="scr">
    <div class="mk"><p class="mk-k">{m.wr_k_mk_final()}</p><p class="mk-t">{env.guild?.name ?? 'Kotbo'}</p><div class="mk-row"><span>Nova</span><span>2</span></div><div class="mk-row"><span>Orion</span><span>1</span></div><span class="mk-btn">{m.wr_k_mk_join()}</span></div>
  </div></div></div>
{:else if item.id === 'end'}
  <p class="kick r">{m.wr_k_end_kick()}</p>
  <Hero value={m.wr_k_end_hero()} d={1} mode="w" />
  <Lead d={2}>{m.wr_k_end_lead()}</Lead>
  <p class="sub r" style="--d:3">{m.wr_k_end_plus()}</p>
  <div class="ctas r" style="--d:4">
    <Button variant="primary" onclick={() => env.act('add')}>{m.wr_k_cta_add()}</Button>
    <Button variant="secondary" onclick={() => env.act('news')}>{m.wr_k_cta_news()}</Button>
    <Button variant="secondary" onclick={() => env.act('share')}>{m.wr_share()}</Button>
  </div>
{/if}
