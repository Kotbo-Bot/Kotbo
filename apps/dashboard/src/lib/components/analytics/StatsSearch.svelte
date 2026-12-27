<!--
  « Pose ta question » : la recherche des statistiques (Ctrl J), sur le modèle de
  la palette Ctrl K. Toute question ouvre un mini rapport ; le fermer mène à la
  statistique concernée, mise en évidence sur la page.
-->
<script lang="ts">
  import { tick } from 'svelte';
  import { dialogFocus } from '../../actions/dialogFocus';
  import { portal } from '../../actions/portal';
  import Papicon from '../Papicon.svelte';
  import { consumeAnalyticsAsk, fetchAnalyticsFilterOptions, searchGuildMembers } from '../../api';
  import { isDashboardApiError } from '../../api/client';
  import { toast } from '../../stores/toast.svelte';
  import { authStore } from '../../stores/auth.svelte';
  import { trackEvent } from '../../telemetry/telemetry';
  import { memberCaseModal } from '../../stores/memberCaseModal.svelte';
  import { m } from '../../i18n';
  import { normalize } from '../../utils/paletteSearch';
  import StatReportModal from './StatReportModal.svelte';
  import { channelMention, memberMention, parseStatQuery, searchViews, targetView, titleWords, type StatQuery, type StatView } from './statsSearch';

  const { views, onopen }: { views: StatView[]; onopen: (id: string) => void } = $props();

  interface Row {
    id: string;
    group: string;
    label: string;
    desc: string;
    icon: string;
    run: () => void;
  }

  interface Named { id: string; name: string }
  interface Asked { question: string; view: StatView; parsed: StatQuery; recognized: boolean; channel: Named | null; member: Named | null }

  let open = $state(false);
  let query = $state('');
  let selected = $state(0);
  let people = $state<Row[]>([]);
  let inputEl = $state<HTMLInputElement>();
  let asked = $state<Asked | null>(null);

  const titles = $derived(titleWords(views));
  const examples = $derived([m.anx_ask_ex_week(), m.anx_ask_ex_daily(), m.anx_ask_ex_top(), m.anx_ask_ex_left()]);

  const RECENT_KEY = 'kotbo:analytics-ask-recent';
  const readRecent = (): string[] => {
    try {
      const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
      return Array.isArray(list) ? list.filter((q) => typeof q === 'string').slice(0, 5) : [];
    } catch {
      return [];
    }
  };
  let recent = $state<string[]>(readRecent());

  const PINNED_KEY = 'kotbo:analytics-ask-pinned';
  let pinned = $state<string[]>((() => {
    try {
      const list = JSON.parse(localStorage.getItem(PINNED_KEY) ?? '[]');
      return Array.isArray(list) ? list.filter((q) => typeof q === 'string').slice(0, 10) : [];
    } catch {
      return [];
    }
  })());
  function togglePin(question: string) {
    pinned = pinned.includes(question) ? pinned.filter((q) => q !== question) : [question, ...pinned].slice(0, 10);
    try { localStorage.setItem(PINNED_KEY, JSON.stringify(pinned)); } catch { /* stockage refusé : les épinglées restent en mémoire */ }
  }

  /** Les salons du serveur, lus une fois par serveur et seulement quand une phrase en nomme un. */
  let channelCache: { guildId: string | null; list: Named[] } | null = null;
  async function channelsOf(): Promise<Named[]> {
    const guildId = authStore.selectedGuildId;
    if (channelCache?.guildId !== guildId) {
      const options = await fetchAnalyticsFilterOptions().catch(() => null);
      channelCache = { guildId, list: (options?.categories ?? []).flatMap((c) => c.channels.map(({ id, name }) => ({ id, name }))) };
    }
    return channelCache.list;
  }

  /** « Messages de Léa » : le mot est vérifié auprès des membres, un mot ordinaire ne désigne personne. */
  async function memberOf(question: string): Promise<Named | null> {
    const word = memberMention(question, titles);
    if (!word || !memberCaseModal.canOpen) return null;
    const found = (await searchGuildMembers(word, 5).catch(() => [])).find((x) => [x.displayName, x.username].some((n) => normalize(n).startsWith(word)));
    return found ? { id: found.id, name: found.displayName } : null;
  }

  /** La question posée ouvre son rapport ; sans vue reconnue, celui de l'aperçu. */
  async function ask(question: string, viewId = targetView(question, views), remember = true) {
    const view = views.find((v) => v.id === (viewId ?? 'overview')) ?? views[0];
    if (!view) return;
    // Une nouvelle question compte sur le quota gratuit ; rouvrir un rapport déjà posé, non.
    if (remember) {
      try {
        await consumeAnalyticsAsk();
      } catch (err) {
        if (!isDashboardApiError(err) || err.status !== 402) throw err;
        open = false;
        toast.error(m.anx_ask_quota());
        return;
      }
    }
    // Les questions reconnues seulement : une phrase ratée n'a rien à rejouer.
    if (viewId !== null && remember) {
      recent = [question, ...recent.filter((q) => q !== question)].slice(0, 5);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(recent)); } catch { /* stockage plein ou refusé : l'historique reste en mémoire */ }
    }
    open = false;
    // Compte les questions comprises ou non, jamais leur texte.
    trackEvent('palette', viewId !== null ? 'ask_hit' : 'ask_empty');
    const hasChannel = /#|\b(dans|sur|in|on|salon|channel)\b/i.test(question);
    const [channel, member] = await Promise.all([hasChannel ? channelsOf().then((list) => channelMention(question, list)) : null, memberOf(question)]);
    asked = { question, view, parsed: parseStatQuery(question, titles), recognized: viewId !== null, channel, member };
  }

  /** Le rapport fermé : on affiche la vue, on y descend et on l'entoure un instant. */
  async function land(viewId: string) {
    asked = null;
    onopen(viewId);
    await tick();
    // Après la fermeture de la fenêtre, qui rend le focus au bouton de recherche.
    setTimeout(() => {
      const block = document.querySelector<HTMLElement>('#analytics-export-root .anx-block');
      if (!block) return;
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      // La barre de catégories et ses filtres restent collés en haut.
      block.style.scrollMarginTop = '12rem';
      block.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
      // Le premier bloc de la vue, liseré vers l'intérieur : vers l'extérieur, la page le rognerait.
      const target = (block.children[1] ?? block) as HTMLElement;
      target.style.borderRadius ||= '1rem';
      const frame = { outline: '2px solid var(--color-primary)', outlineOffset: '-2px' };
      target.animate([frame, { ...frame, offset: 0.7 }, { ...frame, outline: '2px solid transparent' }], { duration: 2200 });
    }, 300);
  }

  const rows = $derived.by<Row[]>(() => {
    const text = query.trim();
    if (!text) {
      const pins = pinned.map((q): Row => ({ id: `pin-${q}`, group: m.anx_ask_pinned(), label: q, desc: m.anx_ask_report(), icon: 'star', run: () => ask(q) }));
      const past = recent.filter((q) => !pinned.includes(q)).map((q): Row => ({ id: `recent-${q}`, group: m.anx_ask_recent(), label: q, desc: m.anx_ask_report(), icon: 'clock', run: () => ask(q) }));
      const common = examples.filter((e) => !recent.includes(e) && !pinned.includes(e)).map((example): Row => ({ id: `ex-${example}`, group: m.anx_ask_examples(), label: example, desc: m.anx_ask_report(), icon: 'Search', run: () => ask(example) }));
      return [...pins, ...past, ...common];
    }
    const target = targetView(text, views);
    const view = views.find((v) => v.id === target);
    const report: Row = { id: 'report', group: m.anx_ask_report(), label: text, desc: view ? `${view.section} · ${view.title}` : m.anx_ask_fallback(), icon: 'bar-chart-2', run: () => ask(text) };
    const others = searchViews(text, views)
      .filter((v) => v.id !== target)
      .map((v) => ({ id: `view-${v.id}`, group: m.anx_ask_views(), label: v.title, desc: v.section, icon: 'trending-up', run: () => ask(text, v.id) }));
    // Ce qu'on a déjà demandé ou épinglé complète la phrase en cours de frappe.
    const wanted = normalize(text);
    const completions = [...new Set([...pinned, ...recent, ...examples])]
      .filter((q) => q !== text && normalize(q).includes(wanted))
      .slice(0, 3)
      .map((q): Row => ({ id: `suggest-${q}`, group: m.anx_ask_suggestions(), label: q, desc: m.anx_ask_report(), icon: 'Search', run: () => ask(q) }));
    // Phrase non reconnue : un membre trouvé passe devant l'aperçu.
    return view ? [report, ...completions, ...others] : [...people, report, ...completions, ...others];
  });

  function show() {
    asked = null;
    query = '';
    selected = 0;
    open = true;
    // Après la prise de focus de la fenêtre, comme la palette Ctrl K.
    setTimeout(() => inputEl?.focus(), 50);
  }
  const close = () => (open = false);

  // Un mot qui ne désigne aucune vue peut être le pseudo d'un membre.
  $effect(() => {
    const text = query.trim();
    people = [];
    // Le pseudo se cherche tel qu'il a été tapé, sans correction.
    const name = text.split(/\s+/).at(-1) ?? '';
    if (!open || name.length < 3 || !memberCaseModal.canOpen || targetView(text, views) !== null) return;
    let stale = false;
    const timer = setTimeout(async () => {
      const members = await searchGuildMembers(name, 4).catch(() => []);
      if (stale) return;
      selected = 0;
      people = members.map((member) => ({
        id: `member-${member.id}`,
        group: m.an_tab_members(),
        label: member.displayName,
        desc: `@${member.username}`,
        icon: 'user',
        run: () => {
          close();
          void memberCaseModal.show(member.id, member.displayName);
        },
      }));
    }, 400);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  });

  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (rows.length) selected = (selected + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length;
    } else if (event.key === 'Enter') {
      event.preventDefault();
      rows[selected]?.run();
    }
  }

  function onWindowKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'j') {
      event.preventDefault();
      if (open) close();
      else show();
    }
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

<button type="button" class="btn btn-tonal" onclick={show} aria-haspopup="dialog" aria-keyshortcuts="Control+J">
  <Papicon icon="Search" size={14} />
  <span class="truncate max-sm:sr-only">{m.anx_ask()}</span>
  <span class="hidden 2xl:inline-flex"><kbd class="kbd-key">Ctrl J</kbd></span>
</button>

{#if open}
  <div
    class="command-palette layer-command fixed inset-0 flex items-start justify-center pt-[15vh] px-4"
    use:portal
    use:dialogFocus={{}}
    role="dialog"
    aria-modal="true"
    aria-label={m.anx_ask()}
    tabindex="-1"
    onkeydown={(e) => { if (e.key === 'Escape') close(); }}
  >
    <button type="button" class="absolute inset-0 bg-black/40 border-none cursor-default w-full h-full p-0" onclick={close} aria-label={m.common_close()}></button>

    <div class="command-palette__panel tafac-panel relative z-10 w-full max-w-xl overflow-hidden" role="document">
      <div class="flex items-center gap-2 p-3">
        <label class="flex flex-1 min-w-0 items-center gap-2.5 rounded-full bg-surface-container pl-4 focus-within:ring-2 focus-within:ring-primary/60">
          <Papicon icon="Search" size={16} class="text-on-surface-variant shrink-0" />
          <input
            bind:this={inputEl}
            aria-label={m.anx_ask()}
            bind:value={query}
            oninput={() => (selected = 0)}
            onkeydown={onKeydown}
            role="combobox"
            aria-expanded={rows.length > 0}
            aria-controls="stats-search-list"
            aria-autocomplete="list"
            aria-activedescendant={rows.length > 0 ? `stats-search-list-${selected}` : undefined}
            type="text"
            placeholder={m.anx_ask_ph()}
            class="min-h-11 flex-1 min-w-0 rounded-r-full bg-transparent pr-4 text-sm text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none!"
          />
        </label>
        <button type="button" class="kbd-key hidden sm:inline-flex cursor-pointer" onclick={close} aria-label={m.common_close()}>Esc</button>
      </div>

      <div id="stats-search-list" role="listbox" aria-label={m.anx_ask()} class="max-h-[65vh] overflow-y-auto pb-1.5">
        {#each rows as row, i (row.id)}
          {#if row.group !== rows[i - 1]?.group}
            <p aria-hidden="true" class="px-4 py-1.5 text-xs font-semibold text-on-surface-variant">{row.group}</p>
          {/if}
          <div role="presentation" class="px-1.5">
            <button type="button" id="stats-search-list-{i}" role="option" aria-selected={i === selected} tabindex="-1" class="pick-row" data-selected={i === selected} onclick={row.run} onmouseenter={() => (selected = i)}>
              <span class="icon-disc" aria-hidden="true"><Papicon icon={row.icon} size={15} /></span>
              <span class="flex-1 min-w-0">
                <span class="pick-row__label truncate">{row.label}</span>
                <span class="pick-row__desc truncate">{row.desc}</span>
              </span>
              {#if i === selected}<kbd aria-hidden="true" class="kbd-key hidden sm:inline-flex">↵</kbd>{/if}
            </button>
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

{#if asked}
  {#key asked}
    <StatReportModal {...asked} {views} onask={(id) => ask(views.find((v) => v.id === id)?.title ?? id, id, false)} onalert={() => land('alerts')} pinned={pinned.includes(asked.question)} onpin={() => togglePin(asked!.question)} onclose={() => land(asked!.view.id)} />
  {/key}
{/if}
