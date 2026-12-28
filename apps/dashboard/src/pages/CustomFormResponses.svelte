<script lang="ts">
  import AiAssist from '../lib/components/AiAssist.svelte';
  import { dialogFocus } from '../lib/actions/dialogFocus';
  import { m, dateLocale } from '../lib/i18n';
  import { Tabs } from '../lib/components/ui';
  import OriginBadge from '../lib/components/ui/OriginBadge.svelte';
  import { onMount } from 'svelte';
  import { router } from 'tinro';
  import { authStore } from '../lib/stores/auth.svelte';
  import { memberCaseModal } from '../lib/stores/memberCaseModal.svelte';
  import { dashboardFetch } from '../lib/api';
  import { exportRows } from '../lib/exportData';
  import { answerColumns, loadAllSubmissions, SUBMISSIONS_PAGE, type FormSubmission } from '../lib/formResponses';
  import Papicon from '../lib/components/Papicon.svelte';
  import ModulePage from '../lib/components/ModulePage.svelte';
  import UserDisplay from '../lib/components/UserDisplay.svelte';
  import { toast } from '../lib/stores/toast.svelte';
  import Chart from '../lib/components/charts/Chart.svelte';

  const { formId }: { formId: string } = $props();

  interface FormField { id: string; label: string; type: string; options?: string[] }
  interface FormInfo { id: string; name: string; structure?: { fields?: FormField[] }; _count?: { submissions?: number } }
  interface FieldAnalytics {
    fieldId: string;
    label: string;
    type: string;
    totalResponses: number;
    optionsCount?: Record<string, number>;
    min?: number;
    max?: number;
    average?: number;
    recentResponses?: string[];
  }

  /** Réponses en texte listées par question : au-delà, la page deviendrait lourde. L'export a tout. */
  const RECENT_ANSWERS = 100;

  let form = $state<FormInfo | null>(null);
  let responses = $state<FormSubmission[]>([]);
  let responseTotal = $state(0);
  let loadingMore = $state(false);
  let loading = $state(true);
  let error = $state('');
  let selectedResponse = $state<FormSubmission | null>(null);
  let searchQuery = $state('');
  let activeTab = $state<'list' | 'analytics'>('list');

  const analytics = $derived(() => {
    if (!form || !form.structure || !form.structure.fields || !responses.length) return [];
    
    return form.structure.fields.map((field): FieldAnalytics => {
      const fieldId = field.id;
      const label = field.label;
      const type = field.type;
      
      const fieldResponses = responses.map(r => r.data?.[fieldId]).filter(v => v !== undefined && v !== null && v !== '');
      const totalResponses = fieldResponses.length;
      
      if (['multiple_choice', 'dropdown', 'checkboxes'].includes(type) || field.options?.length) {
        const optionsCount: Record<string, number> = {};
        // Initialize options with 0
        if (field.options) {
          field.options.forEach((opt: string) => {
            optionsCount[opt] = 0;
          });
        }
        
        fieldResponses.forEach(val => {
          if (Array.isArray(val)) {
            val.forEach(v => {
              const strVal = String(v);
              optionsCount[strVal] = (optionsCount[strVal] ?? 0) + 1;
            });
          } else {
            const strVal = String(val);
            optionsCount[strVal] = (optionsCount[strVal] ?? 0) + 1;
          }
        });
        
        return {
          fieldId,
          label,
          type,
          optionsCount,
          totalResponses
        };
      } else if (type === 'number') {
        const nums = fieldResponses.map(Number).filter(n => !isNaN(n));
        if (nums.length === 0) return { fieldId, label, type, totalResponses: 0 };
        const min = Math.min(...nums);
        const max = Math.max(...nums);
        const sum = nums.reduce((a, b) => a + b, 0);
        const average = parseFloat((sum / nums.length).toFixed(2));
        return {
          fieldId,
          label,
          type,
          totalResponses,
          min,
          max,
          average
        };
      } else {
        // Text responses
        const textResponses = fieldResponses.map(String);
        return {
          fieldId,
          label,
          type,
          totalResponses,
          recentResponses: textResponses.slice(0, RECENT_ANSWERS)
        };
      }
    });
  });

  function getChartData(fieldAnalytics: FieldAnalytics) {
    const labels = Object.keys(fieldAnalytics.optionsCount || {});
    const counts = Object.values(fieldAnalytics.optionsCount || {});
    
    return {
      labels,
      datasets: [
        {
          label: m.cfr_count(),
          data: counts,
          backgroundColor: [
            'rgba(99, 102, 241, 0.6)',
            'rgba(16, 185, 129, 0.6)',
            'rgba(245, 158, 11, 0.6)',
            'rgba(239, 68, 68, 0.6)',
            'rgba(139, 92, 246, 0.6)',
            'rgba(236, 72, 153, 0.6)',
          ],
          borderColor: [
            'rgb(99, 102, 241)',
            'rgb(16, 185, 129)',
            'rgb(245, 158, 11)',
            'rgb(239, 68, 68)',
            'rgb(139, 92, 246)',
            'rgb(236, 72, 153)',
          ],
          borderWidth: 1
        }
      ]
    };
  }

  const fieldLabelMap = $derived<Record<string, string>>(
    Object.fromEntries((form?.structure?.fields || []).map((f) => [f.id, f.label]))
  );

  const filtered = $derived(responses.filter(r => {
    const q = searchQuery.toLowerCase();
    const matchesSearch = !q ||
      r.userId?.includes(q) ||
      r.username?.toLowerCase().includes(q) ||
      r.userTag?.toLowerCase().includes(q) ||
      r.id.toLowerCase().includes(q);
    return matchesSearch;
  }));

  onMount(async () => {
    if (!authStore.selectedGuildId) return;
    try {
      const requestHeaders = { Authorization: `Bearer ${authStore.token}` };
      const [fRes, rRes] = await Promise.all([
        dashboardFetch(`/custom-forms/${formId}`, { headers: requestHeaders }),
        dashboardFetch(`/custom-forms/${formId}/submissions?limit=100`, { headers: requestHeaders }),
      ]);
      if (fRes.ok) {
        const data = await fRes.json();
        form = data.form;
      }

      if (!rRes.ok) throw new Error(m.cfr_load_failed());
      const rData = await rRes.json();
      responses = rData.submissions || [];
      responseTotal = rData.total ?? responses.length;
    } catch (e: unknown) {
      error = e instanceof Error ? e.message : m.cfr_unknown_error();
    } finally {
      loading = false;
    }
  });

  async function loadPage(offset: number, limit: number) {
    const res = await dashboardFetch(`/custom-forms/${formId}/submissions?limit=${limit}&offset=${offset}`);
    if (!res.ok) throw new Error(m.cfr_load_more_failed());
    const data = await res.json();
    const submissions: FormSubmission[] = data.submissions || [];
    return { submissions, total: Number(data.total ?? offset + submissions.length) };
  }

  /** Charge la suite ; `false` si elle n'a pas pu l'être. */
  async function load(next: () => Promise<{ submissions: FormSubmission[]; total: number }>): Promise<boolean> {
    if (responses.length >= responseTotal) return true;
    if (!authStore.selectedGuildId || loadingMore) return false;
    loadingMore = true;
    try {
      const result = await next();
      responses = result.submissions;
      responseTotal = result.total;
      return true;
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : m.d7_loading_error());
      return false;
    } finally {
      loadingMore = false;
    }
  }

  const loadMore = () => load(async () => {
    const page = await loadPage(responses.length, 100);
    return { ...page, submissions: [...responses, ...page.submissions] };
  });

  // L'export et les statistiques portent sur toutes les réponses, pas sur celles déjà affichées.
  const loadAll = () => load(() => loadAllSubmissions(responses, (offset) => loadPage(offset, SUBMISSIONS_PAGE)));

  function openTab(id: string) {
    activeTab = id as typeof activeTab;
    if (activeTab === 'analytics') void loadAll();
  }

  async function exportCsv() {
    if (!responses.length || !(await loadAll())) return;
    exportRows('csv', `responses-${formId}`, filtered, [
      { label: 'ID', value: (r) => r.id },
      { label: m.cfr_discord_id(), value: (r) => r.userId },
      { label: m.cfr_col_user(), value: (r) => r.username },
      { label: m.cfr_tag(), value: (r) => r.userTag },
      { label: m.cfr_col_date(), value: (r) => r.createdAt },
      ...answerColumns(form?.structure?.fields ?? [], filtered),
    ]);
    toast.success(m.cfr_csv_exported());
  }

  function formatDate(iso: string) {
    return new Date(iso).toLocaleDateString(dateLocale(), { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
</script>

<ModulePage
  title={form ? m.cfr_title_named({ name: form.name }) : m.cfr_title()}
  description={m.cfr_desc()}
  icon="assignment"
  featureKey="custom_forms"
>
  <div class="space-y-5">

    <!-- Top bar -->
    <div class="flex flex-wrap items-center gap-3">
      <button onclick={() => router.goto('/forms')}
        class="flex items-center gap-2 text-sm font-semibold text-on-surface-variant hover:text-primary transition-colors">
        <Papicon icon="arrow_back" size={16} />
        {m.cfr_back()}
      </button>
      <div class="flex-1"></div>
      {#if form}
        <span class="text-xs font-semibold text-on-surface-variant bg-surface-container px-3 py-1.5 rounded-full">
          {responseTotal > 1 ? m.cfr_total_other({ count: responseTotal }) : m.cfr_total_one({ count: responseTotal })}
        </span>
      {/if}
      {#if responses.length < responseTotal}
        <button onclick={loadMore} disabled={loadingMore}
          class="px-3 py-1.5 rounded-xl bg-surface-container text-xs font-bold disabled:opacity-50">
          {loadingMore ? m.cfr_loading() : m.cfr_load_more({ count: responses.length, total: responseTotal })}
        </button>
      {/if}
      <button onclick={exportCsv} disabled={loadingMore}
        class="disabled:opacity-50 flex items-center gap-2 px-4 py-2 rounded-xl bg-surface-container hover:bg-surface-container-high text-sm font-bold transition-colors">
        <Papicon icon="download" size={16} />
        {m.cfr_export()}
      </button>
    </div>

    <!-- Tabs Switch -->
    {#if form && responses.length > 0}
      <Tabs
        label={form.name}
        class="mb-4"
        tabs={[
          { id: 'list', label: m.cfr_tab_list(), icon: 'assignment', badge: filtered.length },
          { id: 'analytics', label: m.cfr_tab_stats(), icon: 'pie_chart' },
        ]}
        active={activeTab}
        onchange={openTab}
      />
    {/if}

    {#if loading}
      <div class="flex items-center justify-center py-20">
        <div class="w-10 h-10 border-3 border-primary/20 border-t-primary rounded-full animate-spin"></div>
      </div>
    {:else if error}
      <div class="rounded-lg bg-error/10 border border-error/20 p-5 text-on-error-container text-sm">{error}</div>
    {:else if responses.length === 0}
      <div class="rounded-lg border-2 border-dashed border-outline-variant/20 p-16 text-center text-on-surface-variant">
        <Papicon icon="inbox" size={48} class="mb-3" />
        <p class="text-sm font-sans">{m.cfr_none()}</p>
      </div>
    {:else}
      {#if activeTab === 'list'}
        <!-- Filters -->
        <div class="flex flex-wrap gap-3 mb-4">
          <div class="relative flex-1 min-w-48">
            <Papicon icon="search" size={16} class="absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant/40" />
            <input aria-label={m.cfr_search_ph()} bind:value={searchQuery} placeholder={m.cfr_search_ph()}
              class="w-full bg-surface-container rounded-xl pl-9 pr-4 py-2.5 text-sm outline-none focus:ring-2 ring-primary/20 transition-all" />
          </div>
        </div>

        {#if filtered.length === 0}
          <div class="rounded-lg border-2 border-dashed border-outline-variant/20 p-16 text-center text-on-surface-variant">
            <Papicon icon="inbox" size={48} class="mb-3" />
            <p class="text-sm font-sans">{m.cfr_no_match()}</p>
          </div>
        {:else}
          <div class="rounded-lg border border-outline-variant/20 overflow-x-auto shadow-sm">
            <table aria-label={m.cfr_title()} class="w-full text-sm">
              <thead>
                <tr class="bg-surface-container-low/60 border-b border-outline-variant/10">
                  <th scope="col" class="text-left px-5 py-3 font-semibold text-on-surface-variant text-xs">ID</th>
                  <th scope="col" class="text-left px-5 py-3 font-semibold text-on-surface-variant text-xs">{m.cfr_col_user()}</th>
                  <th scope="col" class="text-left px-5 py-3 font-semibold text-on-surface-variant text-xs">{m.cfr_col_date()}</th>
                  <td class="text-left px-5 py-3 font-semibold text-on-surface-variant text-xs"></td>
                </tr>
              </thead>
              <tbody>
                {#each filtered as r}
                  <tr class="border-b border-outline-variant/5 hover:bg-surface-container-low/40 transition-colors cursor-pointer"
                    onclick={() => selectedResponse = r}>
                    <td class="px-5 py-3 font-mono text-xs text-on-surface-variant">{r.id.slice(0,8)}…</td>
                    <td class="px-5 py-3">
                      {#if r.username || r.userId}
                        <UserDisplay
                          userId={r.userId}
                          name={r.username}
                          avatarUrl={r.avatarUrl}
                          subtitle={r.userTag}
                          size="sm"
                        />
                      {:else}
                        <span class="text-on-surface-variant italic font-sans">{m.cfr_anonymous()}</span>
                      {/if}
                    </td>
                    <td class="px-5 py-3 text-xs text-on-surface-variant font-sans">
                      {formatDate(r.createdAt)}
                      <div class="mt-1"><OriginBadge guildId={r.originGuildId} /></div>
                    </td>
                    <td class="px-5 py-3 text-right">
                      <button type="button" class="rounded-lg p-1.5 text-on-surface-variant hover:bg-surface-container" aria-label={m.a11y_open_response({ name: r.username || r.userId || m.cfr_anonymous() })} onclick={(event) => { event.stopPropagation(); selectedResponse = r; }}>
                        <Papicon icon="chevron_right" size={16} />
                      </button>
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>

          <p class="text-xs text-on-surface-variant text-right font-sans">{m.cfr_results({ count: filtered.length })}</p>
        {/if}
      {:else if activeTab === 'analytics' && loadingMore}
        <div class="flex items-center justify-center py-20" role="status" aria-label={m.cfr_loading()}>
          <div class="w-10 h-10 border-3 border-primary/20 border-t-primary rounded-full animate-spin"></div>
        </div>
      {:else if activeTab === 'analytics'}
        {#if responses.length < responseTotal}
          <p class="text-sm text-warning mb-4">{m.cfr_stats_partial({ count: responses.length, total: responseTotal })}</p>
        {/if}
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {#each analytics() as item}
            <div class="bg-surface-container-low/40 border border-outline-variant/10 rounded-xl p-6 space-y-4 flex flex-col justify-between">
              <div>
                <div class="flex items-start justify-between border-b border-outline-variant/5 pb-2 mb-4">
                  <h3 class="font-semibold text-on-surface font-sans text-sm">{item.label}</h3>
                  <span class="text-xs font-semibold text-on-surface-variant bg-surface-container px-2.5 py-1 rounded-full shrink-0 ml-2">
                    {m.cfr_responses({ count: item.totalResponses })}
                  </span>
                </div>
                
                {#if ['multiple_choice', 'dropdown', 'checkboxes'].includes(item.type) || item.optionsCount}
                  <div class="h-[250px]">
                    <Chart 
                      data={getChartData(item)} 
                      type="bar" 
                      height={250} 
                      options={{ 
                        indexAxis: 'y',
                        plugins: { legend: { display: false } },
                        scales: {
                          x: { ticks: { precision: 0 } }
                        }
                      }} 
                    />
                  </div>
                {:else if item.type === 'number'}
                  <div class="grid grid-cols-3 gap-3 text-center my-4">
                    <div class="bg-surface-container/30 border border-outline-variant/5 rounded-xl p-3">
                      <span class="text-body-sm text-on-surface-variant font-semibold block mb-1">{m.cfr_average()}</span>
                      <span class="text-lg font-bold text-primary">{item.average ?? 0}</span>
                    </div>
                    <div class="bg-surface-container/30 border border-outline-variant/5 rounded-xl p-3">
                      <span class="text-body-sm text-on-surface-variant font-semibold block mb-1">{m.cfr_min()}</span>
                      <span class="text-lg font-bold text-on-surface">{item.min ?? 0}</span>
                    </div>
                    <div class="bg-surface-container/30 border border-outline-variant/5 rounded-xl p-3">
                      <span class="text-body-sm text-on-surface-variant font-semibold block mb-1">{m.cfr_max()}</span>
                      <span class="text-lg font-bold text-on-surface">{item.max ?? 0}</span>
                    </div>
                  </div>
                {:else}
                  <!-- Text responses list -->
                  <div class="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                    {#if item.recentResponses && item.recentResponses.length > 0}
                      {#each item.recentResponses as resp}
                        <div class="bg-surface-container/30 border border-outline-variant/5 rounded-xl p-3 text-xs text-on-surface font-sans leading-relaxed">
                          {resp}
                        </div>
                      {/each}
                    {:else}
                      <span class="text-xs italic text-on-surface-variant">{m.cfr_empty_answer()}</span>
                    {/if}
                  </div>
                {/if}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</ModulePage>

<!-- Detail modal -->
{#if selectedResponse}
  <div class="fixed inset-0 z-50 flex items-center justify-center p-4"
    use:dialogFocus={{}} role="dialog" aria-modal="true" aria-labelledby="cfr-detail-title" tabindex="-1" onkeydown={(e) => { if (e.key === 'Escape') selectedResponse = null; }}>
    <!-- Backdrop -->
    <button
      type="button"
      class="absolute inset-0 bg-black/40 border-none cursor-default w-full h-full text-left p-0"
      onclick={() => selectedResponse = null}
      aria-label={m.common_close()}
    ></button>

    <!-- Detail panel -->
    <div class="relative z-10 bg-surface rounded-xl shadow-sm max-w-lg w-full max-h-[80vh] overflow-y-auto">
      <div class="sticky top-0 bg-surface border-b border-outline-variant/10 px-6 py-4 flex items-start justify-between rounded-t-3xl">
        <div>
          <h2 id="cfr-detail-title" class="font-semibold text-on-surface text-lg font-sans">{m.cfr_detail()}</h2>
          <p class="text-xs font-mono text-on-surface-variant mt-0.5">{selectedResponse.id}</p>
        </div>
        <button onclick={() => selectedResponse = null}
          aria-label={m.common_close()}
          class="p-2 rounded-xl hover:bg-surface-container transition-colors">
          <Papicon icon="close" size={18} />
        </button>
      </div>

      <div class="p-6 space-y-4">
        <!-- Metadata -->
        <div class="grid grid-cols-2 gap-3 text-sm">
          {#if selectedResponse.userId}
            <div class="bg-surface-container rounded-xl p-3">
              <p class="text-xs text-on-surface-variant font-semibold mb-1 font-sans">{m.cfr_discord_id()}</p>
              <p class="font-mono text-xs text-on-surface">{selectedResponse.userId}</p>
            </div>
          {/if}
          {#if selectedResponse.username}
            <div class="bg-surface-container rounded-xl p-3">
              <p class="text-xs text-on-surface-variant font-semibold mb-1 font-sans">{m.cfr_tag()}</p>
              <!-- La ligne du tableau ouvre déjà la réponse : la fiche s'ouvre d'ici. -->
              <UserDisplay
                userId={selectedResponse.userId}
                name={selectedResponse.username}
                avatarUrl={selectedResponse.avatarUrl}
                subtitle={selectedResponse.userTag}
                size="sm"
                onClick={memberCaseModal.opener(selectedResponse.username)}
              />
            </div>
          {/if}
          <div class="bg-surface-container rounded-xl p-3 col-span-2">
            <p class="text-xs text-on-surface-variant font-semibold mb-1 font-sans">{m.cfr_submitted()}</p>
            <p class="text-xs text-on-surface font-sans">{formatDate(selectedResponse.createdAt)}</p>
          </div>
        </div>

        <!-- Answers -->
        <div>
          <h3 class="text-sm font-semibold text-on-surface-variant mb-3 font-sans">{m.cfr_answers()}</h3>
          <AiAssist
            task="application_summary"
            class="mb-3"
            names={[selectedResponse.username ?? '', selectedResponse.userTag ?? '']}
            context={() => Object.entries(selectedResponse?.data || {}).map(([key, value]) => `${fieldLabelMap[key] || key} : ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`).join('\n')}
          />
          <div class="space-y-3">
            {#each Object.entries(selectedResponse.data || {}) as [key, value]}
              <div class="bg-surface-container/60 rounded-xl p-3">
                <p class="text-xs font-bold text-on-surface-variant mb-1 font-sans">{fieldLabelMap[key] || key}</p>
                <p class="text-sm text-on-surface font-sans">
                  {Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value ?? '-')}
                </p>
              </div>
            {/each}
          </div>
        </div>
      </div>
    </div>
  </div>
{/if}
