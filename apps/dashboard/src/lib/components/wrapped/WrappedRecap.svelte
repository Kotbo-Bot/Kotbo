<script lang="ts">
  /** Récap final : grille bento des chiffres de l'année, puis un bouton qui ouvre les crédits de la musique (attribution CC BY). */
  import type { RecapTile } from '../../wrapped/recap';
  import type { StoryRoute } from '../../wrapped/stories';
  import { m } from '../../i18n';
  import UserDisplay from '../UserDisplay.svelte';
  import { Button } from '../ui';
  import CreditsModal from './CreditsModal.svelte';

  const { tiles, route }: { tiles: RecapTile[]; route: StoryRoute } = $props();
  let open = $state(false);
</script>

<div class="wr-recap-tiles">
  {#each tiles as tile, i (tile.id)}
    <div class="stat-kpi wr-tile wr-s{tile.span} a-{tile.accent}" style="--k:{i}">
      <span class="l">{tile.label}</span>
      {#if tile.image}<img class="tarch" src={tile.image} alt="" />{/if}
      {#if tile.bars}
        {@const top = Math.max(...tile.bars.values, 1)}
        <div class="flex items-end gap-px" style="height:48px;margin-top:8px" role="img" aria-label={tile.value}>
          {#each tile.bars.values as v, h (h)}<i class="flex-1 rounded-t-sm" style="height:{(v / top) * 100}%;background:{h === tile.bars.peak ? 'var(--a)' : 'color-mix(in srgb, var(--a) 30%, var(--surface-container-high))'}"></i>{/each}
        </div>
      {/if}
      {#if tile.people}
        <div class="mt-1.5 grid gap-2">
          {#each tile.people as p (p.userId)}
            <UserDisplay userId={p.userId} name={p.displayName} avatarUrl={p.avatarUrl} subtitle={p.note ?? null} size="sm" resolve={false} onClick={null} tag={false} boost={false} />
          {/each}
        </div>
      {/if}
      {#if tile.rows}
        <div class="section-card-flush list-rows mt-2" style="box-shadow:none">
          {#each tile.rows as row (row.label)}
            <div class="list-row" style="min-height:2.75rem"><span class="list-row__label">{row.label}</span><span class="list-row__control">{row.value}</span></div>
          {/each}
        </div>
      {/if}
      {#if tile.value}<span class="v" class:w={tile.value.length > 7}>{tile.value}</span>{/if}
      {#if tile.sub}<span class="s">{tile.sub}</span>{/if}
    </div>
  {/each}
</div>

<div class="mt-4 flex justify-center">
  <Button variant="ghost" size="sm" onclick={() => (open = true)}>{m.wr_credits_open()}</Button>
</div>

<CreditsModal bind:open {route} />
