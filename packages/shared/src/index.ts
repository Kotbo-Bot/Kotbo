/**
 * Logique pure partagée entre le bot et le dashboard.
 *
 * Ce package ne dépend de rien : ni Prisma, ni discord.js, ni API navigateur.
 * Il accueille les algorithmes utilisés des deux côtés, que le bot peut tester
 * et que le dashboard peut embarquer dans son bundle.
 */
export * from './textDiff.js';
export * from './regexSafety.js';
export * from './staffSeparator.js';
export * from './discordAppearance.js';
export * from './workflow/types.js';
export * from './workflow/cron.js';
export * from './workflow/catalog.js';
export * from './workflow/layout.js';
export * from './workflow/validate.js';
export * from './workflow/recipe.js';
export * from './workflow/recipeTemplates.js';
export * from './workflow/library.js';
export * from './workflow/compile.js';
export * from './workflow/decompile.js';
export * from './workflow/share.js';
export * from './simulation/types.js';
export * from './leveling/curve.js';
export * from './leveling/clanPoints.js';
export * from './clans/bets.js';
export * from './drops/policy.js';
export * from './lottery/policy.js';
export * from './lottery/wheel.js';
export * from './lottery/stats.js';
export * from './lottery/publicView.js';
export * from './tournaments/index.js';
export * from './seasonalEvents/policy.js';
export * from './customEvents/policy.js';
export * from './economy/rewards.js';
export * from './economy/rpgRules.js';
export * from './pagination/timeCursor.js';
export * from './archipelago/config.js';
export * from './birthdays/config.js';
export * from './staffPoleScope.js';
export * from './reputation/config.js';
export * from './reputation/tiers.js';
export * from './seasons/config.js';
export * from './suggestions/policy.js';
export * from './starboard/policy.js';
export * from './seasons/announcement.js';
export * from './leveling/dailyCap.js';
export * from './leveling/xpBoost.js';
export * from './ranked/ladder.js';
export * from './ranked/ladderCurve.js';
export * from './ranked/presets.js';
export * from './ranked/streaks.js';
export * from './ranked/decay.js';
export * from './ranked/gains.js';
export * from './rankCard/types.js';
export * from './rankCard/presets.js';
export * from './rankCard/fonts.js';
export * from './rankCard/normalize.js';
export * from './rankCard/achievements.js';
export * from './rankCard/decor.js';
export * from './automod/presets.js';
export * from './automod/hateSymbols.js';
export * from './automod/serverTag.js';
export * from './automod/tagPresetLists.js';
export * from './tempVoice/types.js';
export * from './tempVoice/diff.js';
export * from './autoThread/index.js';
export * from './threadPanel/index.js';
export * from './errors.js';
export * from './site/index.js';
export * from './logEvents/index.js';
export * from './logEvents/render.js';
export * from './recruitmentFlow.js';
export * from './recruitmentAutoReject.js';
export * from './sanctionGroups.js';
export * from './scheduledTasks.js';
export * from './transcripts/index.js';
export * from './logs/index.js';
