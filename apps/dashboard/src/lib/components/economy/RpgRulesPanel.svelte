<script lang="ts">
  /**
   * Règles du jeu RPG réglées par serveur.
   *
   * Ces valeurs étaient écrites en dur dans le bot. Elles vivent dans la configuration de
   * l'économie (même enregistrement, même barre de modifications), mais se règlent depuis
   * la page du jeu : c'est là qu'un admin cherche l'arène ou le village.
   *
   * Toutes les cartes sont dessinées par le même bloc, sur le schéma du module des niveaux :
   * en mode simple, des réglettes à cinq crans aux mêmes libellés partout ; en mode
   * détaillé, les champs. Le catalogue des crans est dans `rpgRuleScales`.
   */
  import { m } from '../../i18n';
  import { RPG_RULE_RANGES, type RpgRuleKey, type RpgRules } from '@kotbo/shared';
  import {
    RULE_CARDS,
    applyStep,
    cardDefaults,
    fishChances,
    isCardModified,
    stepOf,
    streakPreview,
    type RuleCard,
  } from '../../rpgRuleScales';
  import { createSimpleModePreference } from '../../simpleMode.svelte';
  import Papicon from '../Papicon.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';
  import SimpleModeToggle from '../SimpleModeToggle.svelte';
  import SimpleModeNotice from '../SimpleModeNotice.svelte';

  let {
    config = $bindable(),
    canManage = false,
  }: { config: Record<string, unknown>; canManage?: boolean } = $props();

  const rules = $derived(config as unknown as RpgRules);

  /** Mêmes libellés de crans sur toutes les réglettes. */
  const STEP_LABELS = [m.eco_rules_step_1, m.eco_rules_step_2, m.eco_rules_step_3, m.eco_rules_step_4, m.eco_rules_step_5];

  const CARD_TEXT: Record<string, { title: () => string; toggleLabel?: () => string; toggleHint?: () => string }> = {
    arena: { title: m.eco_rules_arena_title, toggleLabel: m.eco_rules_arena_toggle, toggleHint: m.eco_rules_arena_toggle_desc },
    campaign: { title: m.eco_rules_campaign_title, toggleLabel: m.eco_rules_campaign_toggle, toggleHint: m.eco_rules_campaign_toggle_desc },
    village: { title: m.eco_rules_village_title, toggleLabel: m.eco_rules_village_toggle, toggleHint: m.eco_rules_village_toggle_desc },
    daily: { title: m.eco_rules_daily_title },
    dungeons: { title: m.eco_rules_dungeons_title },
    fishing: { title: m.eco_rules_fishing_title },
    costs: { title: m.eco_rules_costs_title },
    progression: { title: m.eco_rules_progression_title },
  };

  const SCALE_LABELS: Record<string, () => string> = {
    duelPace: m.eco_rules_scale_duel_pace,
    campaignRewards: m.eco_rules_scale_campaign_rewards,
    campaignGoals: m.eco_rules_scale_campaign_goals,
    villageCost: m.eco_rules_scale_village_cost,
    villageCaps: m.eco_rules_scale_village_caps,
    streak: m.eco_rules_scale_streak,
    firstWin: m.eco_rules_scale_first_win,
    dungeonTimeout: m.eco_rules_scale_dungeon_timeout,
    raidEqualShare: m.eco_rules_scale_raid_share,
    rareCatches: m.eco_rules_scale_rare_catches,
    servicePrices: m.eco_rules_scale_service_prices,
    statPoints: m.eco_rules_scale_stat_points,
  };

  const FIELD_TEXT: Record<RpgRuleKey, { label: () => string; hint: () => string }> = {
    arenaMinLevel: { label: m.eco_rules_arena_level, hint: m.eco_rules_arena_level_hint },
    arenaEnergyCost: { label: m.eco_rules_arena_energy, hint: m.eco_rules_arena_energy_hint },
    arenaCooldownMin: { label: m.eco_rules_arena_cd, hint: m.eco_rules_arena_cd_hint },
    reclassCost: { label: m.eco_rules_reclass, hint: m.eco_rules_reclass_hint },
    respecCost: { label: m.eco_rules_respec, hint: m.eco_rules_respec_hint },
    disenchantCost: { label: m.eco_rules_disenchant, hint: m.eco_rules_disenchant_hint },
    classUnlockLevel: { label: m.eco_rules_class_level, hint: m.eco_rules_class_level_hint },
    statPointsPerLevel: { label: m.eco_rules_stat_points, hint: m.eco_rules_stat_points_hint },
    dailyStreakEarlyStepPct: { label: m.eco_rules_streak_early_step, hint: m.eco_rules_streak_early_step_hint },
    dailyStreakEarlyDays: { label: m.eco_rules_streak_early_days, hint: m.eco_rules_streak_early_days_hint },
    dailyStreakLateStepPct: { label: m.eco_rules_streak_late_step, hint: m.eco_rules_streak_late_step_hint },
    dailyStreakMaxBonusPct: { label: m.eco_rules_streak_max, hint: m.eco_rules_streak_max_hint },
    firstWinBonusPct: { label: m.eco_rules_first_win, hint: m.eco_rules_first_win_hint },
    dungeonIdleTimeoutMin: { label: m.eco_rules_dungeon_idle, hint: m.eco_rules_dungeon_idle_hint },
    dungeonsPerGuildMax: { label: m.eco_rules_dungeons_max, hint: m.eco_rules_dungeons_max_hint },
    raidEqualSharePct: { label: m.eco_rules_raid_equal, hint: m.eco_rules_raid_equal_hint },
    fishWeightCommon: { label: m.eco_rules_fish_common, hint: m.eco_rules_fish_weight_hint },
    fishWeightUncommon: { label: m.eco_rules_fish_uncommon, hint: m.eco_rules_fish_weight_hint },
    fishWeightRare: { label: m.eco_rules_fish_rare, hint: m.eco_rules_fish_weight_hint },
    fishWeightEpic: { label: m.eco_rules_fish_epic, hint: m.eco_rules_fish_weight_hint },
    fishWeightLegendary: { label: m.eco_rules_fish_legendary, hint: m.eco_rules_fish_weight_hint },
    campaignRewardPct: { label: m.eco_rules_campaign_reward, hint: m.eco_rules_campaign_reward_hint },
    campaignTargetPct: { label: m.eco_rules_campaign_target, hint: m.eco_rules_campaign_target_hint },
    guildBuildingCostPct: { label: m.eco_rules_village_cost, hint: m.eco_rules_village_cost_hint },
    guildShopDiscountCapPct: { label: m.eco_rules_village_shop_cap, hint: m.eco_rules_village_cap_hint },
    guildForgeSuccessCapPct: { label: m.eco_rules_village_forge_cap, hint: m.eco_rules_village_cap_hint },
    guildXpBonusCapPct: { label: m.eco_rules_village_xp_cap, hint: m.eco_rules_village_cap_hint },
    guildCoinBonusCapPct: { label: m.eco_rules_village_coin_cap, hint: m.eco_rules_village_cap_hint },
  };

  const FISH_LABELS = {
    COMMON: m.eco_rules_fish_common,
    UNCOMMON: m.eco_rules_fish_uncommon,
    RARE: m.eco_rules_fish_rare,
    EPIC: m.eco_rules_fish_epic,
    LEGENDARY: m.eco_rules_fish_legendary,
  };

  // Un mode par carte, retenu dans le navigateur comme dans le module des niveaux.
  const modes = Object.fromEntries(
    RULE_CARDS.map((card) => [card.id, createSimpleModePreference(`kotbo_rpg_rules_mode_${card.id}`)]),
  );

  const openCards = RULE_CARDS.filter((card) => !card.folded);
  const foldedCards = RULE_CARDS.filter((card) => card.folded);

  function isOpen(card: RuleCard): boolean {
    return !card.toggle || config[card.toggle] !== false;
  }

  function setStep(card: RuleCard, scaleIndex: number, step: number) {
    Object.assign(config, applyStep(card.scales[scaleIndex], step));
  }

  function reset(card: RuleCard) {
    Object.assign(config, cardDefaults(card));
  }
</script>

{#snippet fieldRow(key: RpgRuleKey, disabled: boolean)}
  <div class="flex items-center justify-between gap-4 py-2.5">
    <div class="min-w-0">
      <label for="rule-{key}" class="text-xs font-semibold">{FIELD_TEXT[key].label()}</label>
      <p class="text-2xs text-on-surface-variant mt-0.5">{FIELD_TEXT[key].hint()}</p>
    </div>
    <input
      id="rule-{key}"
      type="number"
      min={RPG_RULE_RANGES[key].min}
      max={RPG_RULE_RANGES[key].max}
      bind:value={config[key]}
      class="shrink-0 w-24 text-right tabular-nums bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 disabled:cursor-not-allowed"
      {disabled}
    />
  </div>
{/snippet}

{#snippet ruleCard(card: RuleCard)}
  {@const text = CARD_TEXT[card.id]}
  {@const open = isOpen(card)}
  {@const simple = modes[card.id].simple}
  {@const locked = !canManage || !open}
  {@const offGrid = card.scales.some((scale) => stepOf(rules, scale) === null)}
  <section class="bg-surface-container-low/30 border border-outline-variant/10 rounded-xl overflow-hidden">
    <header class="flex items-start justify-between gap-4 px-5 py-4 border-b border-outline-variant/10">
      <div class="flex items-start gap-3 min-w-0">
        <span class="shrink-0 grid place-items-center w-9 h-9 rounded-lg bg-primary/10 text-primary">
          <Papicon icon={card.icon} size={18} />
        </span>
        <div class="min-w-0">
          <h4 class="text-sm font-semibold flex items-center gap-2">
            {text.title()}
            {#if isCardModified(rules, card)}
              <span class="px-2 py-0.5 rounded-full bg-primary/10 text-primary text-2xs font-semibold">{m.eco_rules_modified()}</span>
            {/if}
          </h4>
          {#if text.toggleHint}
            <p class="text-2xs text-on-surface-variant mt-0.5">{text.toggleHint()}</p>
          {/if}
        </div>
      </div>
      {#if card.toggle}
        {@const toggle = card.toggle}
        <ToggleSwitch
          checked={config[toggle] !== false}
          onToggle={(v: boolean) => (config[toggle] = v)}
          disabled={!canManage}
          ariaLabel={text.toggleLabel?.()}
        />
      {/if}
    </header>

    <div class="px-5 py-2 transition-opacity {open ? '' : 'opacity-50'}">
      {#if simple}
        {#each card.scales as scale, scaleIndex (scale.id)}
          {@const current = stepOf(rules, scale)}
          <div class="py-3 space-y-2">
            <div class="flex items-baseline justify-between gap-3">
              <p class="text-xs font-semibold">{SCALE_LABELS[scale.id]()}</p>
              <span class="text-2xs font-semibold text-primary">
                {current === null ? m.eco_rules_step_custom() : STEP_LABELS[current]()}
              </span>
            </div>
            <div class="grid grid-cols-5 gap-1" role="group" aria-label={SCALE_LABELS[scale.id]()}>
              {#each STEP_LABELS as label, step (step)}
                <button
                  type="button"
                  class="rounded-lg border border-outline-variant/30 px-1 py-1.5 text-2xs font-semibold leading-tight text-center text-on-surface-variant transition-colors hover:bg-surface-container-high/40 aria-pressed:bg-primary/15 aria-pressed:border-primary/40 aria-pressed:text-primary disabled:opacity-50 disabled:cursor-not-allowed"
                  aria-pressed={current === step}
                  disabled={locked}
                  onclick={() => setStep(card, scaleIndex, step)}
                >
                  {label()}
                </button>
              {/each}
            </div>
          </div>
        {/each}

        {#if card.preview === 'fishing'}
          {@const chances = fishChances(rules)}
          <p class="py-2 text-2xs text-on-surface-variant">
            {#each Object.entries(chances) as [rarity, pct], index (rarity)}
              {index > 0 ? ' · ' : ''}{m.eco_rules_preview_fish({ rarity: FISH_LABELS[rarity as keyof typeof FISH_LABELS](), pct })}
            {/each}
          </p>
        {:else if card.preview === 'streak'}
          {@const streak = streakPreview(rules)}
          <p class="py-2 text-2xs text-on-surface-variant">
            {streak.capDay === null
              ? m.eco_rules_preview_streak_nocap({ day7: streak.day7Pct })
              : m.eco_rules_preview_streak({ day7: streak.day7Pct, capDay: streak.capDay })}
          </p>
        {/if}

        {#if offGrid}
          <div class="py-2"><SimpleModeNotice message={m.eco_rules_off_grid()} /></div>
        {/if}

        {#if card.extraFields.length > 0}
          <div class="divide-y divide-outline-variant/10 border-t border-outline-variant/10">
            {#each card.extraFields as key (key)}
              {@render fieldRow(key, locked)}
            {/each}
          </div>
        {/if}
      {:else}
        <div class="divide-y divide-outline-variant/10">
          {#each card.fields as key (key)}
            {@render fieldRow(key, locked)}
          {/each}
        </div>
      {/if}
    </div>

    <footer class="flex items-center justify-between gap-3 px-5 py-3 border-t border-outline-variant/10">
      <SimpleModeToggle simple={simple} onchange={(v) => modes[card.id].set(v)} />
      {#if canManage && isCardModified(rules, card)}
        <button type="button" class="text-2xs font-semibold text-primary hover:underline" onclick={() => reset(card)}>
          {m.eco_rules_reset()}
        </button>
      {/if}
    </footer>
  </section>
{/snippet}

<div class="space-y-6">
  <div>
    <h3 class="text-lg font-semibold">{m.eco_rules_title()}</h3>
    <p class="text-xs text-on-surface-variant mt-1">{m.eco_rules_desc()}</p>
  </div>

  <div class="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
    {#each openCards as card (card.id)}
      {@render ruleCard(card)}
    {/each}
  </div>

  <details class="group">
    <summary class="cursor-pointer list-none flex items-center gap-2 text-sm font-semibold text-on-surface-variant">
      <Papicon icon="chevron-down" size={16} class="transition-transform group-open:rotate-180" />
      {m.eco_rules_more()}
    </summary>
    <div class="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start pt-4">
      {#each foldedCards as card (card.id)}
        {@render ruleCard(card)}
      {/each}
    </div>
  </details>
</div>
