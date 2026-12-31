<script lang="ts">
  import { fetchClanSeason, type ClanSeasonRank } from '../../api';
  import { m, dateLocale } from '../../i18n';
  import Papicon from '../Papicon.svelte';
  import Skeleton from '../Skeleton.svelte';
  import { Button, EmptyState, FilterPills, SectionCard } from '../ui';

  /** Saison en cours : l'historique s'arrête juste avant elle. */
  const { currentSeason }: { currentSeason: number } = $props();

  let chosen = $state<string | null>(null);
  // Annuler une clôture retire une saison : le choix revient alors à la dernière terminée.
  const season = $derived(chosen !== null && Number(chosen) < currentSeason ? Number(chosen) : currentSeason - 1);
  const RECENT_SEASONS = 6;
  let showAll = $state(false);
  const options = $derived(Array.from({ length: showAll ? currentSeason - 1 : Math.min(RECENT_SEASONS, currentSeason - 1) }, (_, index) => {
    const n = currentSeason - 1 - index;
    return { value: String(n), label: m.clan_history_season({ n }) };
  }));

  let ranking = $state<ClanSeasonRank[] | null>(null);
  let failed = $state(false);
  let loading = $state(true);
  let attempt = $state(0);

  $effect(() => {
    void attempt;
    // Une réponse en retard ne remplace pas la saison choisie depuis.
    let stale = false;
    // Le classement affiché reste en place, grisé : la page ne saute pas d'une saison à l'autre.
    loading = true;
    failed = false;
    fetchClanSeason(season)
      .then((result) => { if (!stale) ({ ranking, failed } = { ranking: result?.ranking ?? null, failed: !result }); })
      .catch((err) => {
        console.error(err);
        if (!stale) failed = true;
      })
      .finally(() => { if (!stale) loading = false; });
    return () => { stale = true; };
  });

  const points = (amount: number) => m.clan_points_amount({ amount: amount.toLocaleString(dateLocale()) });
  const scored = $derived(ranking?.some((clan) => clan.total > 0) ?? false);
</script>

<SectionCard icon="Clock" title={m.clan_history_heading()} description={m.clan_history_desc()}>
  <div class="space-y-4">
    <div class="flex flex-wrap items-center gap-2">
      <FilterPills label={m.clan_history_pick()} {options} value={String(season)} onchange={(value) => (chosen = value)} />
      {#if !showAll && currentSeason - 1 > RECENT_SEASONS}
        <Button variant="ghost" size="sm" onclick={() => (showAll = true)}>{m.clan_history_older()}</Button>
      {/if}
    </div>

    {#if failed}
      <EmptyState icon="AlertTriangle" title={m.clan_history_failed()} actionLabel={m.common_retry()} onAction={() => (attempt += 1)} />
    {:else if ranking === null}
      <Skeleton height="128px" />
    {:else if !scored}
      <p class="text-xs text-on-surface-variant" class:opacity-50={loading} aria-busy={loading}>{m.clan_history_empty()}</p>
    {:else}
      <div class="overflow-x-auto transition-opacity" class:opacity-50={loading} aria-busy={loading}>
        <table aria-label={m.clan_history_season({ n: season })} class="w-full min-w-120 border-collapse text-left">
          <thead>
            <tr class="border-b border-outline-variant/30 text-xs font-semibold text-on-surface-variant">
              <th scope="col" class="pb-3 pr-4">{m.clan_col_name()}</th>
              <th scope="col" class="pb-3 pr-4">{m.clan_history_best()}</th>
              <th scope="col" class="pb-3 text-right">{m.clan_col_total_xp()}</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant/20">
            {#each ranking as clan (clan.id)}
              <tr>
                <td class="py-3 pr-4 text-sm font-semibold {clan.won ? 'text-primary' : 'text-on-surface'}">
                  {#if clan.won}<Papicon icon="Crown" size={14} class="mr-1 inline-block align-[-2px]" /><span class="sr-only">{m.clan_history_winner()}</span>{/if}
                  {clan.name}
                </td>
                <td class="py-3 pr-4 text-xs text-on-surface">
                  {#if clan.best}
                    {clan.best.members.map((member) => member.displayName ?? member.userId).join(', ')}
                    <span class="text-on-surface-variant">· {points(clan.best.xp)}</span>
                  {:else}
                    <span class="text-on-surface-variant">{m.clan_history_nobody()}</span>
                  {/if}
                </td>
                <td class="py-3 text-right text-sm tabular-nums text-on-surface">{points(clan.total)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </div>
</SectionCard>
