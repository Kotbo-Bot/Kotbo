<!--
  Types de journaux : une ligne par type, groupée par famille, avec sa
  destination, un salon dédié, un test et l'interrupteur.

  La barre de recherche et de filtre est collée sous la barre du dashboard
  tant qu'on parcourt la liste, jusqu'à la fin de la section. Le brouillon
  (`configs`) et l'enregistrement sont tenus par la page, via la barre
  « modifications non enregistrées ». La destination affichée vient de
  `routeLogEvent`, la fonction que le bot utilise pour envoyer.
-->
<script lang="ts">
  import {
    LOG_EVENT_CATEGORIES,
    LOG_EVENTS,
    routeLogEvent,
    type LogEventCategory,
    type LogEventConfig,
    type LogEventDefinition,
    type LogEventType,
  } from '@kotbo/shared';
  import { m } from '../../i18n';
  import { LOG_CATEGORY_META, LOG_EVENT_LABELS } from '../../logEventLabels';
  import { testLogEvent } from '../../api';
  import { toast } from '../../stores/toast.svelte';
  import { EmptyState, FilterPills, ToggleSwitch } from '../ui';
  import Papicon from '../Papicon.svelte';
  import ChannelSelect from '../ChannelSelect.svelte';
  import { filterTypes, groupByCategory, matchesFilter, type TypeFilter, type TypeRow } from '../../logs/typesFilter';
  import type { SelectChannel } from '../../logs/channelGroups';

  let {
    configs = $bindable(),
    savedConfigs,
    moduleChannels = {},
    defaultChannelId = null,
    categoryChannels = {},
    channels = [],
    categories = [],
    disabled = false,
  }: {
    configs: LogEventConfig[];
    savedConfigs: LogEventConfig[];
    /** Salon réglé dans le module lui-même : prioritaire, voir `routeLogEvent`. */
    moduleChannels?: Partial<Record<string, string | null>>;
    defaultChannelId?: string | null;
    /** Salon de chaque famille (réglages d'affichage). */
    categoryChannels?: Partial<Record<LogEventCategory, string>>;
    channels?: SelectChannel[];
    categories?: Array<{ id: string; name: string }>;
    disabled?: boolean;
  } = $props();

  let query = $state('');
  let filter = $state<TypeFilter>('all');
  let testing = $state<string | null>(null);

  const DEFINITIONS = LOG_EVENTS as readonly LogEventDefinition[];
  const byType = $derived(new Map(configs.map((c) => [c.eventType, c])));
  const savedByType = $derived(new Map(savedConfigs.map((c) => [c.eventType, c])));

  /** Un type sans ligne est publié dans le salon par défaut : même règle que le bot. */
  function configOf(type: string): LogEventConfig {
    return byType.get(type) ?? { eventType: type, enabled: true, channelId: null };
  }

  function update(type: string, patch: Partial<LogEventConfig>) {
    configs = byType.has(type)
      ? configs.map((c) => (c.eventType === type ? { ...c, ...patch } : c))
      : [...configs, { ...configOf(type), ...patch }];
  }

  function isDirty(type: string): boolean {
    const a = configOf(type);
    const b = savedByType.get(type) ?? { enabled: true, channelId: null };
    return a.enabled !== b.enabled || (a.channelId ?? null) !== (b.channelId ?? null);
  }

  const channelNames = $derived(new Map(channels.map((c) => [c.id, c.name])));
  function channelLabel(id: string | null | undefined): string {
    if (!id) return '';
    const name = channelNames.get(id);
    return name ? `#${name}` : m.lg_unknown_channel();
  }

  function destination(def: LogEventDefinition) {
    const cfg = configOf(def.type);
    return routeLogEvent({
      enabled: cfg.enabled,
      moduleChannelId: moduleChannels[def.type] ?? null,
      eventChannelId: cfg.channelId,
      categoryChannelId: categoryChannels[def.category] ?? null,
      guildLogChannelId: defaultChannelId,
    });
  }

  /** Ce qui s'applique quand le type n'a pas de salon propre : salon de la famille, sinon salon par défaut. */
  function inheritedLabel(def: LogEventDefinition): string {
    return channelLabel(categoryChannels[def.category] ?? defaultChannelId) || m.lgs_row_nowhere_short();
  }

  const rows = $derived<Array<TypeRow & { def: LogEventDefinition }>>(
    DEFINITIONS.map((def) => {
      const labels = LOG_EVENT_LABELS[def.type as LogEventType];
      return {
        def,
        type: def.type,
        category: def.category,
        text: [labels.label(), labels.desc(), LOG_CATEGORY_META[def.category].label(), def.type].join(' '),
      };
    }),
  );

  const shown = $derived(filterTypes(rows, configOf, query, filter));
  const groups = $derived(groupByCategory(shown, LOG_EVENT_CATEGORIES));

  const filterOptions = $derived.by(() => {
    const searched = filterTypes(rows, configOf, query, 'all');
    const count = (f: TypeFilter) => searched.filter((r) => matchesFilter(configOf(r.type), f)).length;
    return [
      { value: 'all' as TypeFilter, label: m.lgs_filter_all(), count: searched.length },
      { value: 'on' as TypeFilter, label: m.lgs_filter_on(), count: count('on') },
      { value: 'off' as TypeFilter, label: m.lgs_filter_off(), count: count('off') },
      { value: 'dedicated' as TypeFilter, label: m.lgs_filter_dedicated(), count: count('dedicated') },
    ];
  });

  async function runTest(type: string) {
    testing = type;
    try {
      const result = await testLogEvent(type);
      if (result?.channelId) toast.success(m.lg_test_sent({ channel: channelLabel(result.channelId) }));
    } catch (err) {
      toast.error((err as { userMessage?: string })?.userMessage ?? m.sc_api_error());
    } finally {
      testing = null;
    }
  }

  /** Signale quand la barre est collée sous la navbar : `position: sticky` ne le dit pas. */
  function stuck(node: HTMLElement) {
    const check = () => node.classList.toggle('is-stuck', node.getBoundingClientRect().top <= parseFloat(getComputedStyle(node).top) + 0.5);
    window.addEventListener('scroll', check, { passive: true, capture: true });
    check();
    return { destroy: () => window.removeEventListener('scroll', check, { capture: true }) };
  }
</script>

<div class="types-card">
  <div class="types-bar" use:stuck>
    <label class="search">
      <Papicon icon="Search" size={16} class="shrink-0 text-on-surface-variant" />
      <input
        type="search"
        bind:value={query}
        placeholder={m.lgs_types_search_ph()}
        aria-label={m.lg_routing_search()}
        autocomplete="off"
      />
    </label>
    <FilterPills options={filterOptions} value={filter} onchange={(v) => (filter = v)} label={m.lg_routing_filter()} />
    <span class="ml-auto text-sm text-on-surface-variant" role="status" aria-live="polite">
      {m.lgs_types_count({ shown: shown.length, total: DEFINITIONS.length })}
    </span>
  </div>

  {#if groups.length === 0}
    <EmptyState icon="SearchX" title={m.lg_no_match()} description={m.lg_no_match_hint()} reason="nothing-matches" />
  {:else}
    {#each groups as group (group.category)}
      {@const meta = LOG_CATEGORY_META[group.category as LogEventCategory]}
      <section aria-labelledby="lgs-grp-{group.category}">
        <h3 id="lgs-grp-{group.category}" class="group-title">{meta.label()}</h3>
        <ul>
          {#each group.rows as row (row.type)}
            {@const def = row.def}
            {@const cfg = configOf(def.type)}
            {@const labels = LOG_EVENT_LABELS[def.type as LogEventType]}
            {@const dest = destination(def)}
            {@const toggleId = `lgs-type-${def.type}`}
            <li class="type-row {cfg.enabled ? '' : 'is-off'}">
              <div class="min-w-0 flex-1" style="min-width: 11rem">
                <label for={toggleId} class="block font-semibold text-on-surface">{labels.label()}</label>
                <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-on-surface-variant">
                  {#if !cfg.enabled}
                    <span>{m.lgs_row_off()}</span>
                  {:else if !dest}
                    <span class="text-warning">{m.lgs_row_nowhere()}</span>
                  {:else}
                    <span>{m.lgs_row_dest({ channel: channelLabel(dest) })}</span>
                    {#if cfg.channelId}<span class="badge badge-neutral">{m.lgs_row_dedicated()}</span>{/if}
                  {/if}
                </p>
              </div>

              <ChannelSelect
                {channels}
                {categories}
                value={cfg.channelId ?? ''}
                noneLabel={m.lgs_row_family_channel()}
                noneHint={inheritedLabel(def)}
                placeholder={m.lgs_row_family_channel()}
                label={m.lgs_row_channel_for({ event: labels.label() })}
                disabled={disabled || !cfg.enabled}
                onchange={(next) => update(def.type, { channelId: (next as string) || null })}
              />

              <button
                type="button"
                class="icon-btn"
                title={isDirty(def.type) ? m.lg_test_save_first() : !dest ? m.lg_route_none() : m.lgs_row_test()}
                aria-label={m.lg_test_label({ event: labels.label() })}
                disabled={disabled || !dest || isDirty(def.type) || (testing !== null && testing !== def.type)}
                aria-busy={testing === def.type}
                onclick={() => runTest(def.type)}
              >
                <Papicon icon="Send" size={16} />
              </button>

              <ToggleSwitch
                id={toggleId}
                checked={cfg.enabled}
                {disabled}
                ariaLabel={m.lgs_row_toggle({ event: labels.label() })}
                onToggle={(v: boolean) => update(def.type, { enabled: v })}
              />
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  {/if}
</div>

<style>
  .types-card {
    border-radius: 1.25rem;
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface-container-lowest, var(--color-surface));
  }
  /* Sous la barre fixe du dashboard : à `top: 0` elle passerait dessous. */
  .types-bar {
    position: sticky;
    top: var(--app-navbar-height, 3.5rem);
    z-index: 15;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.625rem 0.75rem;
    padding: 0.75rem 1rem;
    border-radius: 1.25rem 1.25rem 0 0;
    border-bottom: 1px solid var(--color-outline-variant);
    background: var(--color-surface);
  }
  /* Collée sous la navbar : angles droits, et rien ne transparaît dans l'interstice. */
  .types-bar:global(.is-stuck) {
    border-radius: 0;
  }
  .types-bar:global(.is-stuck)::before {
    content: '';
    position: absolute;
    inset: auto -1px 100% -1px;
    height: 0.75rem;
    background: var(--color-surface);
  }
  .search {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex: 1 1 14rem;
    max-width: 21rem;
    height: 2.375rem;
    padding: 0 0.75rem;
    border-radius: 0.75rem;
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface-container);
  }
  .search:focus-within {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
  .search input {
    flex: 1;
    min-width: 0;
    height: 2.25rem;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--color-on-surface);
    font-size: 0.875rem;
  }
  .group-title {
    padding: 0.625rem 1rem 0.5rem;
    font-size: 0.75rem;
    font-weight: 700;
    font-variant-caps: all-small-caps;
    letter-spacing: 0.05em;
    color: var(--color-on-surface-variant);
    background: var(--color-surface-container);
    border-top: 1px solid var(--color-outline-variant);
  }
  .type-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.625rem 1rem;
    padding: 0.625rem 1rem;
    border-top: 1px solid var(--color-outline-variant);
  }
  .type-row.is-off label {
    color: var(--color-on-surface-variant);
  }
  .icon-btn {
    display: inline-grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 999px;
    border: 1px solid var(--color-outline-variant);
    background: var(--color-surface-container);
    color: var(--color-on-surface);
  }
  .icon-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .icon-btn:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }
</style>
