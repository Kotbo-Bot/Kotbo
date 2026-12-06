<script lang="ts">
  /** Parcours « petit serveur » : un seul écran, sans avance automatique. */
  import { WRAPPED_THRESHOLDS, type WrappedSmallInfo } from '@kotbo/contracts';
  import { m } from '../../../i18n';
  import { Button } from '../../ui';
  import Hero from '../Hero.svelte';
  import Lead from '../Lead.svelte';
  import type { SlideEnv } from './types';

  const { small, env }: { small: WrappedSmallInfo | null; env: SlideEnv } = $props();
  const fmt = (n: number) => new Intl.NumberFormat(env.locale).format(n);
</script>

<Lead>{m.wr_s_small_lead()}</Lead>
<Hero value={m.wr_s_small_hero()} d={1} mode="w" />
<p class="sub r" style="--d:2">
  {m.wr_s_small_desc({
    guild: env.guild?.name ?? '', members: fmt(small?.activeMembers ?? 0), messages: fmt(small?.messages ?? 0),
    minMembers: fmt(small?.minActiveMembers ?? WRAPPED_THRESHOLDS.minActiveMembers), minMessages: fmt(small?.minMessages ?? WRAPPED_THRESHOLDS.minMessages),
  })}
</p>
<p class="sub r" style="--d:3">{m.wr_s_small_after()}</p>
<div class="r" style="--d:4"><Button variant="secondary" onclick={() => env.act('home')}>{m.wr_back()}</Button></div>
