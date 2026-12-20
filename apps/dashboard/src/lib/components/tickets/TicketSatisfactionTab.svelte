<!--
  Satisfaction du support : chiffres clés et courbe sur la période, répartition
  et notes par membre du staff, puis un fil d'avis unique que la barre d'outils
  filtre (recherche, commentaire, note, staff, tri). Onglet autonome de la page
  Tickets.
-->
<script lang="ts">
  import { modKey } from '../../platform';
  import { focusSearchOnShortcut } from '../../searchShortcut';
  import { m, dateLocale } from '../../i18n';
  import { toast } from '../../stores/toast.svelte';
  import { deleteSatisfactionReview, fetchSatisfactionData, fetchSatisfactionReviews, fetchSatisfactionTrend, requestSatisfactionReviewDeletion } from '../../api';
  import { dashboardStore } from '../../stores/dashboard.svelte';
  import { confirmDialog } from '../../stores/confirmDialog.svelte';
  import { guardedLinkClick } from '../../navigationGuard';
  import { Button, EmptyState, FilterPills, SectionCard, type FilterOption } from '../ui';
  import FormSelect from '../FormSelect.svelte';
  import Papicon from '../Papicon.svelte';
  import AnalyticsSkeleton from '../analytics/AnalyticsSkeleton.svelte';
  import MetricTabs, { type MetricTab } from '../analytics/MetricTabs.svelte';
  import MetricHero from '../analytics/MetricHero.svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import SearchSheet from '../mobile/SearchSheet.svelte';
  import { isPhone } from '../../stores/media.svelte';
  import TimeSeriesChart from '../analytics/TimeSeriesChart.svelte';
  import { fmtNumber, fmtPct, shortDate, SERIES } from '../analytics/analyticsFormat';
  import { relativeDelta } from '../analytics/analyticsFilters.svelte';

  const {
    refreshToken = 0,
    onopenmember,
  }: {
    /** Incrémenté par la page (bouton Actualiser) pour relire les données. */
    refreshToken?: number;
    /** Ouvre le dossier d'un membre, que la page affiche. Absent sans accès à « Membres » : les noms ne sont plus cliquables. */
    onopenmember?: (userId: string, name: string) => void;
  } = $props();

  type Person = { userId: string; username?: string | null; displayName?: string | null; avatarUrl?: string | null };
  type Review = {
    id?: string;
    rating: number;
    staffId: string | null;
    userId: string;
    comment: string | null;
    createdAt: string;
    ticketId: string;
    user: Person | null;
    staff?: Person | null;
  };
  type Overview = {
    global: { averageRating: number; totalResponses: number; distribution: { rating: number; count: number }[] };
    byStaff: { staffId: string; staff: Person | null; averageRating: number; totalResponses: number; commentCount: number }[];
  };
  type Summary = { count: number; average: number | null; comments: number };
  type Trend = {
    current: { date: string; count: number; average: number | null; comments: number }[];
    previous: { date: string; count: number; average: number | null; comments: number }[];
    summary: { current: Summary; previous: Summary };
  };

  // ── Période et comparaison ────────────────────────────
  type Period = '7' | '30' | '90';
  let period = $state<Period>('30');
  let compare = $state(true);
  const periodOptions: FilterOption<Period>[] = $derived([
    { value: '7', label: m.th_period_7() },
    { value: '30', label: m.th_period_30() },
    { value: '90', label: m.th_period_90() },
  ]);

  // ── Chiffres, courbe, répartition ─────────────────────
  let overview = $state<Overview | null>(null);
  let trend = $state<Trend | null>(null);
  let loading = $state(true);
  let trendLoading = $state(false);

  $effect(() => {
    void refreshToken;
    loading = true;
    fetchSatisfactionData()
      .then((res) => { overview = res; })
      .catch(() => toast.error(m.e1_tickets_err_load_satisfaction()))
      .finally(() => { loading = false; });
  });

  $effect(() => {
    void refreshToken;
    const days = Number(period);
    trendLoading = true;
    fetchSatisfactionTrend(days)
      .then((res) => { trend = res?.summary && res.current && res.previous ? res : null; })
      .catch(() => toast.error(m.e1_tickets_err_load_satisfaction()))
      .finally(() => { trendLoading = false; });
  });

  type MetricId = 'average' | 'count' | 'comments';
  let active = $state<MetricId>('average');

  const rating = (value: number | null) => (value === null ? '—' : `${value.toLocaleString(dateLocale(), { maximumFractionDigits: 1 })}/5`);
  const deltaOf = (value: number | null, previous: number | null) =>
    value === null || previous === null ? null : relativeDelta(value, previous);
  const commentShare = (s: Summary) => (s.count > 0 ? (s.comments / s.count) * 100 : null);

  const phone = new MediaQuery('max-width: 639px');
  const tiles: MetricTab[] = $derived.by(() => {
    if (!trend) return [];
    const { current, previous } = trend.summary;
    return [
      {
        id: 'average', label: m.tks2_avg(), value: rating(current.average), color: SERIES[4],
        delta: deltaOf(current.average, previous.average), spark: trend.current.map((d) => d.average ?? 0),
      },
      {
        id: 'count', label: m.tks2_responses(), value: fmtNumber(current.count), color: SERIES[0],
        delta: relativeDelta(current.count, previous.count), spark: trend.current.map((d) => d.count),
      },
      {
        id: 'comments', label: m.tks2_with_comment(), value: commentShare(current) === null ? '—' : fmtPct(commentShare(current) ?? 0),
        hint: m.e1_tickets_sat_comments_count({ count: current.comments }), color: SERIES[2],
        delta: deltaOf(commentShare(current), commentShare(previous)), spark: trend.current.map((d) => d.comments),
      },
    ];
  });

  const chart = $derived.by(() => {
    if (!trend) return null;
    const tile = tiles.find((t) => t.id === active);
    const pick = (list: Trend['current']) => list.map((d) => (active === 'average' ? d.average : active === 'count' ? d.count : d.comments));
    return {
      labels: trend.current.map((d) => shortDate(d.date)),
      mode: active === 'average' ? ('line' as const) : ('bar' as const),
      main: { label: tile?.label ?? '', values: pick(trend.current), color: tile?.color ?? SERIES[4] },
      previous: compare ? { label: m.th_previous_period(), values: pick(trend.previous) } : null,
      format: active === 'average' ? (v: number) => rating(v) : fmtNumber,
    };
  });

  // ── Fil d'avis filtré côté serveur ────────────────────
  const PAGE_SIZE = 15;
  type Sort = 'newest' | 'oldest' | 'rating_desc' | 'rating_asc';
  let query = $state('');
  let searchOpen = $state(false);
  let appliedQuery = $state('');
  let commentsOnly = $state(false);
  let ratingFilter = $state('all');
  let staffFilter = $state('all');
  let sort = $state<Sort>('newest');

  let reviews = $state<Review[]>([]);
  let total = $state(0);
  let hasMore = $state(false);
  let feedLoading = $state(false);
  let searchInput = $state<HTMLInputElement>();
  let queryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Une réponse arrivée après un filtre plus récent est ignorée. */
  let feedSeq = 0;

  function filters() {
    return {
      days: Number(period),
      q: appliedQuery || undefined,
      rating: ratingFilter === 'all' ? undefined : Number(ratingFilter),
      staffId: staffFilter === 'all' ? undefined : staffFilter,
      commentsOnly,
      sort,
    };
  }

  async function loadFeed(append: boolean) {
    const seq = ++feedSeq;
    feedLoading = true;
    try {
      const page = await fetchSatisfactionReviews({ ...filters(), limit: PAGE_SIZE, offset: append ? reviews.length : 0 });
      if (seq !== feedSeq) return;
      reviews = append ? [...reviews, ...(page.reviews ?? [])] : (page.reviews ?? []);
      total = page.total ?? 0;
      hasMore = page.hasMore === true;
    } catch {
      if (seq === feedSeq) toast.error(m.e1_tickets_err_load_satisfaction());
    } finally {
      if (seq === feedSeq) feedLoading = false;
    }
  }

  $effect(() => {
    void refreshToken;
    void period; void appliedQuery; void commentsOnly; void ratingFilter; void staffFilter; void sort;
    void loadFeed(false);
  });

  function onQueryInput(value: string) {
    query = value;
    if (queryTimer) clearTimeout(queryTimer);
    queryTimer = setTimeout(() => { appliedQuery = value.trim(); }, 300);
  }

  function clearQuery() {
    if (queryTimer) clearTimeout(queryTimer);
    query = '';
    appliedQuery = '';
  }

  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && query) {
      event.preventDefault();
      clearQuery();
    }
  }

  /** Ctrl/Cmd + F met la recherche au clavier. */
  function onWindowKeydown(event: KeyboardEvent) {
    focusSearchOnShortcut(event, searchInput);
  }

  const filtered = $derived(appliedQuery !== '' || commentsOnly || ratingFilter !== 'all' || staffFilter !== 'all');

  function resetFilters() {
    clearQuery();
    commentsOnly = false;
    ratingFilter = 'all';
    staffFilter = 'all';
  }

  const ratingLabels = $derived(['', m.e1_tickets_sat_rating_1(), m.e1_tickets_sat_rating_2(), m.e1_tickets_sat_rating_3(), m.e1_tickets_sat_rating_4(), m.e1_tickets_sat_rating_5()]);

  const ratingOptions = $derived([
    { value: 'all', label: m.tks2_rating_all() },
    ...[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: `${n} / 5 · ${ratingLabels[n]}` })),
  ]);
  const staffOptions = $derived([
    { value: 'all', label: m.tks2_staff_all() },
    ...(overview?.byStaff ?? []).map((s) => ({ value: s.staffId, label: personName(s.staff, s.staffId) })),
  ]);

  // ── Personnes et notes ────────────────────────────────
  function personName(person: Person | null | undefined, userId: string): string {
    return person?.displayName || person?.username || m.e1_tickets_sat_user_fallback({ userId });
  }

  function initials(person: Person | null | undefined, userId: string): string {
    const parts = personName(person, userId).trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('');
    return parts || userId.slice(0, 2);
  }

  function openMember(userId: string, person: Person | null | undefined) {
    onopenmember?.(userId, personName(person, userId));
  }

  /** Vert à 4,5 et plus, couleur principale dès 3,5, puis avertissement et erreur. */
  function ratingColor(value: number): string {
    if (value >= 4.5) return 'var(--color-success)';
    if (value >= 3.5) return 'var(--color-primary, #5865F2)';
    if (value >= 2.5) return 'var(--color-warning)';
    return 'var(--color-error)';
  }

  function relativeDate(iso: string): string {
    const diff = new Date(iso).getTime() - Date.now();
    const rtf = new Intl.RelativeTimeFormat(dateLocale(), { numeric: 'auto' });
    const minutes = Math.round(diff / 60_000);
    if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute');
    const hours = Math.round(minutes / 60);
    if (Math.abs(hours) < 48) return rtf.format(hours, 'hour');
    return rtf.format(Math.round(hours / 24), 'day');
  }

  // Admin par défaut ; les autres demandent la suppression (le serveur revérifie).
  const canDeleteReviews = $derived(dashboardStore.state.access?.canManageSettings === true);

  async function removeReview(review: Review) {
    if (!review.id) return;
    if (canDeleteReviews) {
      if (!(await confirmDialog.danger(m.tks2_review_delete_title(), m.tks2_review_delete_desc(), m.common_delete()))) return;
    }
    try {
      if (canDeleteReviews) {
        await deleteSatisfactionReview(review.id);
        toast.success(m.tks2_review_deleted());
        void loadFeed(false);
      } else {
        await requestSatisfactionReviewDeletion(review.id);
        toast.success(m.tks2_review_request_sent());
      }
    } catch {
      toast.error(m.tks2_review_action_failed());
    }
  }

  const RING = 2 * Math.PI * 34;
  const maxCount = $derived(Math.max(1, ...(overview?.global.distribution.map((d) => d.count) ?? [1])));
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#snippet reviewRows()}
  <ul>
    {#each reviews as review (review.ticketId + review.userId + review.createdAt)}
      {@const name = personName(review.user, review.userId)}
      <li class="sat-review">
        <span class="sat-score" style="color: {ratingColor(review.rating)}" title={ratingLabels[review.rating]}>{review.rating}</span>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            {@render avatar(review.user, review.userId, 'w-5 h-5')}
            {@render personButton(review.user, review.userId, name, 'text-body-sm font-semibold')}
            {#if review.staffId}
              <span class="text-2xs text-on-surface-variant inline-flex gap-1">
                {m.tks2_handled_by()}
                {@render personButton(review.staff, review.staffId, personName(review.staff, review.staffId), 'text-2xs')}
              </span>
            {/if}
            <span class="text-2xs text-on-surface-variant ml-auto">{relativeDate(review.createdAt)}</span>
          </div>
          {#if review.comment}
            <p class="sat-comment">{review.comment}</p>
          {/if}
          <a class="sat-ticket" href="/tickets?ticket={review.ticketId}" onclick={(e) => guardedLinkClick(e, `/tickets?ticket=${review.ticketId}`)}>
            {m.tks2_view_ticket()}<Papicon icon="arrow-right" size={12} />
          </a>
          {#if review.id}
            <button type="button" class="sat-ticket sat-delete ml-3" onclick={() => removeReview(review)}>
              {canDeleteReviews ? m.tks2_review_delete() : m.tks2_review_request_delete()}
            </button>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
{/snippet}

{#if $isPhone}
  <SearchSheet open={searchOpen} title={m.tks2_search_aria()} {query} placeholder={m.tks2_search_ph()} oninput={onQueryInput} onkeydown={onSearchKeydown} onclose={() => (searchOpen = false)}>
    {#if reviews.length === 0}
      <p class="px-2 py-8 text-body-sm text-on-surface-variant">{feedLoading ? m.common_loading() : filtered ? m.tks2_no_match() : m.e1_tickets_sat_no_review()}</p>
    {:else}
      {@render reviewRows()}
    {/if}
  </SearchSheet>
{/if}

{#snippet avatar(person: Person | null | undefined, userId: string, size: string)}
  {#if person?.avatarUrl}
    <img src={person.avatarUrl} alt="" class="{size} rounded-full object-cover shrink-0" />
  {:else}
    <span class="{size} rounded-full bg-surface-container-high text-on-surface-variant text-2xs font-semibold grid place-items-center shrink-0">{initials(person, userId)}</span>
  {/if}
{/snippet}

{#snippet personButton(person: Person | null | undefined, userId: string, label: string, extra: string)}
  <button
    type="button"
    class="sat-link {extra}"
    disabled={!onopenmember}
    title={onopenmember ? m.tks2_open_profile({ name: label }) : undefined}
    onclick={() => openMember(userId, person)}
  >{label}</button>
{/snippet}

<div class="flex flex-col gap-4 sat-root">
  <div class="flex flex-wrap items-center justify-between gap-3">
    <p class="text-body-sm text-on-surface-variant">{m.tks2_intro()}</p>
    <div class="flex flex-wrap items-center gap-3">
      <label class="flex items-center gap-2 text-body-sm text-on-surface-variant">
        <input type="checkbox" bind:checked={compare} />
        {m.th_compare_previous()}
      </label>
      <FilterPills label={m.th_period()} options={periodOptions} value={period} onchange={(value) => (period = value)} />
    </div>
  </div>

  {#if loading && !overview}
    <AnalyticsSkeleton />
  {:else if !overview || (overview.global.totalResponses === 0 && overview.byStaff.length === 0)}
    <EmptyState icon="smile" title={m.e1_tickets_sat_empty()} description={m.tks2_empty_desc()} reason="accumulating" />
  {:else}
    <div class="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <!-- Note moyenne et répartition : chaque ligne filtre le fil d'avis. -->
      <SectionCard>
        <div class="p-4 flex flex-col gap-4">
          <div class="flex items-center gap-4">
            <svg viewBox="0 0 80 80" width="84" height="84" role="img" aria-label={rating(overview.global.averageRating)} class="shrink-0">
              <circle cx="40" cy="40" r="34" fill="none" stroke="var(--outline-variant)" stroke-width="7" />
              <circle
                cx="40" cy="40" r="34" fill="none" stroke={ratingColor(overview.global.averageRating)} stroke-width="7" stroke-linecap="round"
                stroke-dasharray="{(overview.global.averageRating / 5) * RING} {RING}" transform="rotate(-90 40 40)"
              />
              <text x="40" y="46" text-anchor="middle" class="sat-ring-value" fill="var(--on-surface)">{overview.global.averageRating.toLocaleString(dateLocale(), { maximumFractionDigits: 1 })}</text>
            </svg>
            <div class="min-w-0">
              <p class="text-body-sm font-semibold text-on-surface">{m.tks2_avg()}</p>
              <p class="text-2xs text-on-surface-variant">{m.e1_tickets_sat_responses({ count: overview.global.totalResponses })}</p>
              <p class="text-2xs text-on-surface-variant">{m.tks2_all_time()}</p>
            </div>
          </div>
          <div class="flex flex-col gap-1" role="group" aria-label={m.tks2_distribution()}>
            {#each overview.global.distribution as d (d.rating)}
              <button
                type="button"
                class="sat-dist"
                aria-pressed={ratingFilter === String(d.rating)}
                onclick={() => (ratingFilter = ratingFilter === String(d.rating) ? 'all' : String(d.rating))}
              >
                <span class="text-body-sm tabular-nums">{d.rating}</span>
                <span class="sat-dist__bar"><span style="width: {(d.count / maxCount) * 100}%; background: {ratingColor(d.rating)}"></span></span>
                <span class="text-2xs text-on-surface-variant tabular-nums text-right">{d.count}</span>
              </button>
            {/each}
          </div>
        </div>
      </SectionCard>

      <!-- Évolution sur la période, avec la période d'avant en pointillés. -->
      <SectionCard>
        <div class="p-4 flex flex-col gap-4" class:opacity-60={trendLoading}>
          {#if trend}
            {#if phone.current}
              <MetricHero
                metrics={tiles.map((t) => ({ id: t.id, label: t.label, value: t.value, delta: t.delta }))}
                {active}
                onchange={(id) => (active = id as MetricId)}
                days={trend.current.length}
                {compare}
                label={m.tks2_trend_label()}
              />
            {:else}
              <MetricTabs metrics={tiles} {active} onchange={(id) => (active = id as MetricId)} {compare} label={m.tks2_trend_label()} />
            {/if}
            {#if chart}
              <TimeSeriesChart labels={chart.labels} mode={chart.mode} main={chart.main} previous={chart.previous} format={chart.format} height={220} />
            {/if}
          {:else}
            <AnalyticsSkeleton />
          {/if}
        </div>
      </SectionCard>
    </div>

    <!-- Satisfaction par membre du staff -->
    <SectionCard title={m.e1_tickets_sat_by_staff()} flush>
      {#if overview.byStaff.length === 0}
        <p class="px-5 pb-5 text-body-sm text-on-surface-variant">{m.e1_tickets_sat_no_staff_data()}</p>
      {:else}
        <div class="p-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {#each overview.byStaff as staff (staff.staffId)}
            {@const name = personName(staff.staff, staff.staffId)}
            <div class="sat-staff" class:is-active={staffFilter === staff.staffId}>
              <div class="flex items-center gap-3 min-w-0">
                {@render avatar(staff.staff, staff.staffId, 'w-9 h-9')}
                <div class="min-w-0 flex-1">
                  {@render personButton(staff.staff, staff.staffId, name, 'text-body-sm font-semibold truncate max-w-full')}
                  <p class="text-2xs text-on-surface-variant">{m.e1_tickets_sat_reviews_count({ count: staff.totalResponses })} · {m.e1_tickets_sat_comments_count({ count: staff.commentCount })}</p>
                </div>
                <span class="text-body font-semibold tabular-nums" style="color: {ratingColor(staff.averageRating)}">{staff.averageRating.toLocaleString(dateLocale(), { maximumFractionDigits: 1 })}</span>
              </div>
              <div class="sat-dist__bar"><span style="width: {(staff.averageRating / 5) * 100}%; background: {ratingColor(staff.averageRating)}"></span></div>
              <Button
                variant="secondary"
                size="sm"
                onclick={() => (staffFilter = staffFilter === staff.staffId ? 'all' : staff.staffId)}
              >{staffFilter === staff.staffId ? m.tks2_staff_filter_off() : m.tks2_see_reviews()}</Button>
            </div>
          {/each}
        </div>
      {/if}
    </SectionCard>

    <!-- Fil d'avis : une seule barre d'outils. -->
    <SectionCard title={m.tks2_feed_title()} description={m.e1_tickets_sat_reviews_count({ count: total })} flush>
      <div class="px-4 pb-4 flex flex-col gap-3">
        <div class="sat-filters flex flex-wrap items-center gap-2">
          <label class="relative block flex-1 min-w-52 sat-filters__search">
            <span class="sr-only">{m.tks2_search_aria()}</span>
            <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-on-surface-variant"><Papicon icon="search" size={15} /></span>
            <input
              bind:this={searchInput}
              type="search"
              class="input w-full sat-search"
              placeholder={m.tks2_search_ph()}
              value={query}
              readonly={$isPhone}
              onclick={() => { if ($isPhone) searchOpen = true; }}
              oninput={(event) => onQueryInput(event.currentTarget.value)}
              onkeydown={onSearchKeydown}
            />
            {#if query}
              <button type="button" class="sat-search__end sat-search__clear" aria-label={m.tks2_search_clear()} onclick={clearQuery}><Papicon icon="close" size={12} /></button>
            {:else}
              <kbd class="kbd-key sat-search__end pointer-events-none hidden lg:inline-flex" aria-hidden="true">{modKey} F</kbd>
            {/if}
          </label>
          <FormSelect ariaLabel={m.tks2_filter_aria()} value={commentsOnly ? 'with' : 'all'} onchange={(e) => (commentsOnly = (e.currentTarget as HTMLSelectElement).value === 'with')} className="sat-select">
            <option value="all">{m.tks2_filter_all()}</option>
            <option value="with">{m.tks2_with_comment()}</option>
          </FormSelect>
          <FormSelect ariaLabel={m.tks2_rating_aria()} value={ratingFilter} onchange={(e) => (ratingFilter = (e.currentTarget as HTMLSelectElement).value)} className="sat-select">
            {#each ratingOptions as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
          </FormSelect>
          <FormSelect ariaLabel={m.tks2_staff_aria()} value={staffFilter} onchange={(e) => (staffFilter = (e.currentTarget as HTMLSelectElement).value)} className="sat-select">
            {#each staffOptions as o (o.value)}<option value={o.value}>{o.label}</option>{/each}
          </FormSelect>
          <FormSelect ariaLabel={m.tks2_sort_aria()} value={sort} onchange={(e) => (sort = (e.currentTarget as HTMLSelectElement).value as Sort)} className="sat-select">
            <option value="newest">{m.tks2_sort_newest()}</option>
            <option value="oldest">{m.tks2_sort_oldest()}</option>
            <option value="rating_desc">{m.tks2_sort_best()}</option>
            <option value="rating_asc">{m.tks2_sort_worst()}</option>
          </FormSelect>
        </div>
      </div>

      <div class="sat-feed" class:opacity-60={feedLoading && reviews.length > 0}>
        {#if feedLoading && reviews.length === 0}
          {#each Array(4) as _, i (i)}<div class="h-16 mx-4 my-2 rounded-lg bg-surface-container/40 animate-pulse"></div>{/each}
        {:else if reviews.length === 0}
          <div class="px-5 pb-6">
            <p class="text-body-sm text-on-surface-variant">{filtered ? m.tks2_no_match() : m.e1_tickets_sat_no_review()}</p>
            {#if filtered}
              <Button variant="secondary" size="sm" class="mt-3" onclick={resetFilters}>{m.tks2_reset()}</Button>
            {/if}
          </div>
        {:else}
          {@render reviewRows()}
          {#if hasMore}
            <div class="p-4">
              <Button variant="secondary" fullWidth disabled={feedLoading} onclick={() => loadFeed(true)}>
                {feedLoading ? m.common_loading() : m.e1_tickets_sat_load_more()}
              </Button>
            </div>
          {/if}
        {/if}
      </div>
    </SectionCard>
  {/if}
</div>

<style>
  .sat-ring-value { font-size: 1.35rem; font-weight: 700; }

  /* La recherche garde sa loupe à gauche et son raccourci ou son effacement à droite. */
  .sat-search { padding-left: 2.4rem; padding-right: 4rem; }
  .sat-search__end { position: absolute; top: 50%; right: 0.75rem; transform: translateY(-50%); }
  .sat-search__clear {
    display: grid; place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 999px;
    color: var(--on-surface-variant); background: var(--surface-container);
  }
  .sat-search__clear:hover { color: var(--on-surface); background: var(--surface-container-high); }
  :global(.sat-select) { width: auto; min-width: 9.5rem; }
  /* Téléphone : recherche pleine largeur, puis les filtres sur deux colonnes. */
  @media (max-width: 639px) {
    .sat-filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .sat-filters__search { grid-column: 1 / -1; }
    .sat-filters :global(.sat-select) { width: 100%; min-width: 0; }
  }

  .sat-link { background: none; border: 0; padding: 0; color: var(--on-surface); font: inherit; text-align: left; cursor: pointer; }
  .sat-link:disabled { cursor: default; }
  .sat-link:hover:not(:disabled) { color: var(--primary-color); }

  .sat-dist { display: grid; grid-template-columns: 1rem minmax(0, 1fr) 2rem; align-items: center; gap: 0.6rem; padding: 0.25rem 0.4rem; border-radius: 0.5rem; text-align: left; }
  .sat-dist:hover { background: var(--surface-container); }
  .sat-dist[aria-pressed='true'] { background: color-mix(in srgb, var(--primary-color) 12%, transparent); }
  .sat-dist__bar { height: 0.4rem; border-radius: 999px; background: var(--outline-variant); overflow: hidden; }
  .sat-dist__bar > span { display: block; height: 100%; border-radius: 999px; transition: width 300ms ease; }

  .sat-staff { display: flex; flex-direction: column; gap: 0.6rem; padding: 0.85rem; border: 1px solid var(--outline-variant); border-radius: 0.75rem; align-items: stretch; transition: border-color 160ms ease, background-color 160ms ease; }
  .sat-staff.is-active { border-color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 6%, transparent); }

  .sat-review { display: flex; gap: 0.85rem; padding: 0.85rem 1rem; border-top: 1px solid var(--outline-variant); animation: sat-in 220ms ease both; }
  .sat-score { flex: none; width: 2rem; height: 2rem; border-radius: 0.6rem; display: grid; place-items: center; font-weight: 700; background: var(--surface-container); }
  .sat-comment { margin: 0.3rem 0 0; font-size: 0.85rem; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--on-surface); }
  .sat-ticket { display: inline-flex; align-items: center; gap: 0.25rem; margin-top: 0.3rem; font-size: 0.72rem; font-weight: 600; color: var(--on-surface-variant); }
  .sat-ticket:hover { color: var(--primary-color); }
  .sat-delete:hover { color: var(--color-error); }

  @keyframes sat-in { from { opacity: 0; transform: translateY(4px); } }
  @media (prefers-reduced-motion: reduce) {
    .sat-review { animation: none; }
    .sat-dist__bar > span { transition: none; }
  }
</style>
