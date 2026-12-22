<script lang="ts">
  /**
   * Règles du jeu RPG réglées par serveur.
   *
   * Ces valeurs étaient écrites en dur dans le bot. Elles vivent dans la configuration de
   * l'économie (même enregistrement, même barre de modifications), mais se règlent depuis
   * la page du jeu : c'est là qu'un admin cherche l'arène ou le village, pas à côté de la
   * monnaie. Une carte par thème, chacune avec son interrupteur quand le thème se ferme.
   * Les bornes des champs sont celles que le bot applique (`RPG_RULE_RANGES`).
   */
  import { m } from '../../i18n';
  import { RPG_RULE_RANGES, type RpgRuleKey, type RpgRuleSwitch } from '@kotbo/shared';
  import Papicon from '../Papicon.svelte';
  import ToggleSwitch from '../ToggleSwitch.svelte';

  let {
    config = $bindable(),
    canManage = false,
  }: { config: Record<string, unknown>; canManage?: boolean } = $props();

  type RuleGroup = {
    id: string;
    icon: string;
    title: () => string;
    /** Interrupteur du thème : coupé, ses champs ne se règlent plus. */
    toggle?: { key: RpgRuleSwitch; label: () => string; hint: () => string };
    fields: { key: RpgRuleKey; label: () => string; hint: () => string }[];
  };

  const GROUPS: RuleGroup[] = [
    {
      id: 'arena',
      icon: 'Swords',
      title: m.eco_rules_arena_title,
      toggle: { key: 'arenaEnabled', label: m.eco_rules_arena_toggle, hint: m.eco_rules_arena_toggle_desc },
      fields: [
        { key: 'arenaMinLevel', label: m.eco_rules_arena_level, hint: m.eco_rules_arena_level_hint },
        { key: 'arenaEnergyCost', label: m.eco_rules_arena_energy, hint: m.eco_rules_arena_energy_hint },
        { key: 'arenaCooldownMin', label: m.eco_rules_arena_cd, hint: m.eco_rules_arena_cd_hint },
      ],
    },
    {
      id: 'campaign',
      icon: 'Scroll',
      title: m.eco_rules_campaign_title,
      toggle: { key: 'campaignEnabled', label: m.eco_rules_campaign_toggle, hint: m.eco_rules_campaign_toggle_desc },
      fields: [
        { key: 'campaignRewardPct', label: m.eco_rules_campaign_reward, hint: m.eco_rules_campaign_reward_hint },
        { key: 'campaignTargetPct', label: m.eco_rules_campaign_target, hint: m.eco_rules_campaign_target_hint },
      ],
    },
    {
      id: 'village',
      icon: 'Home',
      title: m.eco_rules_village_title,
      toggle: { key: 'villageEnabled', label: m.eco_rules_village_toggle, hint: m.eco_rules_village_toggle_desc },
      fields: [
        { key: 'guildBuildingCostPct', label: m.eco_rules_village_cost, hint: m.eco_rules_village_cost_hint },
        { key: 'guildShopDiscountCapPct', label: m.eco_rules_village_shop_cap, hint: m.eco_rules_village_cap_hint },
        { key: 'guildForgeSuccessCapPct', label: m.eco_rules_village_forge_cap, hint: m.eco_rules_village_cap_hint },
        { key: 'guildXpBonusCapPct', label: m.eco_rules_village_xp_cap, hint: m.eco_rules_village_cap_hint },
        { key: 'guildCoinBonusCapPct', label: m.eco_rules_village_coin_cap, hint: m.eco_rules_village_cap_hint },
      ],
    },
    {
      id: 'daily',
      icon: 'Gift',
      title: m.eco_rules_daily_title,
      fields: [
        { key: 'dailyStreakEarlyStepPct', label: m.eco_rules_streak_early_step, hint: m.eco_rules_streak_early_step_hint },
        { key: 'dailyStreakEarlyDays', label: m.eco_rules_streak_early_days, hint: m.eco_rules_streak_early_days_hint },
        { key: 'dailyStreakLateStepPct', label: m.eco_rules_streak_late_step, hint: m.eco_rules_streak_late_step_hint },
        { key: 'dailyStreakMaxBonusPct', label: m.eco_rules_streak_max, hint: m.eco_rules_streak_max_hint },
        { key: 'firstWinBonusPct', label: m.eco_rules_first_win, hint: m.eco_rules_first_win_hint },
      ],
    },
    {
      id: 'dungeons',
      icon: 'DoorOpen',
      title: m.eco_rules_dungeons_title,
      fields: [
        { key: 'dungeonIdleTimeoutMin', label: m.eco_rules_dungeon_idle, hint: m.eco_rules_dungeon_idle_hint },
        { key: 'dungeonsPerGuildMax', label: m.eco_rules_dungeons_max, hint: m.eco_rules_dungeons_max_hint },
        { key: 'raidEqualSharePct', label: m.eco_rules_raid_equal, hint: m.eco_rules_raid_equal_hint },
      ],
    },
    {
      id: 'fishing',
      icon: 'Fish',
      title: m.eco_rules_fishing_title,
      fields: [
        { key: 'fishWeightCommon', label: m.eco_rules_fish_common, hint: m.eco_rules_fish_weight_hint },
        { key: 'fishWeightUncommon', label: m.eco_rules_fish_uncommon, hint: m.eco_rules_fish_weight_hint },
        { key: 'fishWeightRare', label: m.eco_rules_fish_rare, hint: m.eco_rules_fish_weight_hint },
        { key: 'fishWeightEpic', label: m.eco_rules_fish_epic, hint: m.eco_rules_fish_weight_hint },
        { key: 'fishWeightLegendary', label: m.eco_rules_fish_legendary, hint: m.eco_rules_fish_weight_hint },
      ],
    },
    {
      id: 'costs',
      icon: 'Coins',
      title: m.eco_rules_costs_title,
      fields: [
        { key: 'reclassCost', label: m.eco_rules_reclass, hint: m.eco_rules_reclass_hint },
        { key: 'respecCost', label: m.eco_rules_respec, hint: m.eco_rules_respec_hint },
        { key: 'disenchantCost', label: m.eco_rules_disenchant, hint: m.eco_rules_disenchant_hint },
      ],
    },
    {
      id: 'progression',
      icon: 'TrendingUp',
      title: m.eco_rules_progression_title,
      fields: [
        { key: 'classUnlockLevel', label: m.eco_rules_class_level, hint: m.eco_rules_class_level_hint },
        { key: 'statPointsPerLevel', label: m.eco_rules_stat_points, hint: m.eco_rules_stat_points_hint },
      ],
    },
  ];

  function isOpen(group: RuleGroup): boolean {
    return !group.toggle || config[group.toggle.key] !== false;
  }
</script>

<div class="space-y-6">
  <div>
    <h3 class="text-lg font-semibold">{m.eco_rules_title()}</h3>
    <p class="text-xs text-on-surface-variant mt-1">{m.eco_rules_desc()}</p>
  </div>

  <div class="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
    {#each GROUPS as group (group.id)}
      {@const open = isOpen(group)}
      <section class="bg-surface-container-low/30 border border-outline-variant/10 rounded-xl overflow-hidden">
        <header class="flex items-start justify-between gap-4 px-5 py-4 border-b border-outline-variant/10">
          <div class="flex items-start gap-3 min-w-0">
            <span class="shrink-0 grid place-items-center w-9 h-9 rounded-lg bg-primary/10 text-primary">
              <Papicon icon={group.icon} size={18} />
            </span>
            <div class="min-w-0">
              <h4 class="text-sm font-semibold">{group.title()}</h4>
              {#if group.toggle}
                <p class="text-2xs text-on-surface-variant mt-0.5">{group.toggle.hint()}</p>
              {/if}
            </div>
          </div>
          {#if group.toggle}
            {@const toggle = group.toggle}
            <ToggleSwitch
              checked={config[toggle.key] !== false}
              onToggle={(v: boolean) => (config[toggle.key] = v)}
              disabled={!canManage}
              ariaLabel={toggle.label()}
            />
          {/if}
        </header>

        <div class="divide-y divide-outline-variant/10 transition-opacity {open ? '' : 'opacity-50'}">
          {#each group.fields as field (field.key)}
            <div class="flex items-center justify-between gap-4 px-5 py-3">
              <div class="min-w-0">
                <label for="rule-{field.key}" class="text-xs font-semibold">{field.label()}</label>
                <p class="text-2xs text-on-surface-variant mt-0.5">{field.hint()}</p>
              </div>
              <input
                id="rule-{field.key}"
                type="number"
                min={RPG_RULE_RANGES[field.key].min}
                max={RPG_RULE_RANGES[field.key].max}
                bind:value={config[field.key]}
                class="shrink-0 w-24 text-right tabular-nums bg-surface-container-high/40 border border-field-border rounded-lg px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 disabled:cursor-not-allowed"
                disabled={!canManage || !open}
              />
            </div>
          {/each}
        </div>
      </section>
    {/each}
  </div>
</div>
