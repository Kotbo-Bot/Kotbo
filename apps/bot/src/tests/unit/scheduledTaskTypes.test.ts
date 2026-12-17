/**
 * Types de tâches planifiées et ce que chacun doit désigner pour s'exécuter.
 * L'API, le MCP et le dashboard tenaient chacun leur propre liste : une tâche
 * acceptée par l'un échouait des heures plus tard, à l'heure dite.
 */
import { describe, expect, test } from 'bun:test';
import { XP_BOOST_TASK_MAX_HOURS, isScheduledTaskType, scheduledXpBoostFields, missingScheduledTaskTarget, scheduledTaskTargets } from '@kotbo/shared';

describe('types de tâches planifiées', () => {
  test('reconnaît les types connus, dont les nouveaux, et refuse le reste', () => {
    for (const type of ['CHANNEL_RESET', 'SERVER_BACKUP', 'DATA_EXPORT', 'SEND_MESSAGE', 'LAUNCH_GIVEAWAY', 'CHANNEL_LOCK', 'CHANNEL_UNLOCK', 'LAUNCH_XP_BOOST']) {
      expect(isScheduledTaskType(type)).toBe(true);
    }
    expect(isScheduledTaskType('DELETE_SERVER')).toBe(false);
    expect(isScheduledTaskType(undefined)).toBe(false);
  });

  test('la sauvegarde ne vise aucun salon, le giveaway en accepte un sans l\'exiger', () => {
    expect(scheduledTaskTargets('SERVER_BACKUP').channel).toBe('none');
    expect(scheduledTaskTargets('LAUNCH_GIVEAWAY').channel).toBe('optional');
    expect(scheduledTaskTargets('CHANNEL_LOCK').channel).toBe('required');
    expect(scheduledTaskTargets('LAUNCH_GIVEAWAY').giveawayTemplate).toBe(true);
    expect(scheduledTaskTargets('SEND_MESSAGE').giveawayTemplate).toBe(false);
  });

  test('signale la cible manquante', () => {
    expect(missingScheduledTaskTarget({ type: 'CHANNEL_UNLOCK', targetId: null, giveawayTemplateId: null })).toBe('channel');
    expect(missingScheduledTaskTarget({ type: 'LAUNCH_GIVEAWAY', targetId: null, giveawayTemplateId: null })).toBe('giveawayTemplate');
    expect(missingScheduledTaskTarget({ type: 'LAUNCH_GIVEAWAY', targetId: null, giveawayTemplateId: 'tpl' })).toBeNull();
    expect(missingScheduledTaskTarget({ type: 'SERVER_BACKUP', targetId: null, giveawayTemplateId: null })).toBeNull();
    expect(missingScheduledTaskTarget({ type: 'CHANNEL_LOCK', targetId: '123', giveawayTemplateId: null })).toBeNull();
  });

  test('le boost d\'XP planifié annonce dans un salon facultatif et exige multiplicateur et durée', () => {
    expect(scheduledTaskTargets('LAUNCH_XP_BOOST').channel).toBe('optional');
    const base = { type: 'LAUNCH_XP_BOOST' as const, targetId: null, giveawayTemplateId: null };
    expect(missingScheduledTaskTarget({ ...base, xpBoostMultiplier: 2, xpBoostHours: 48 })).toBeNull();
    expect(missingScheduledTaskTarget({ ...base, xpBoostMultiplier: null, xpBoostHours: 48 })).toBe('xpBoost');
    expect(missingScheduledTaskTarget({ ...base, xpBoostMultiplier: 2, xpBoostHours: 0 })).toBe('xpBoost');
    expect(missingScheduledTaskTarget({ ...base, xpBoostMultiplier: 9, xpBoostHours: 48 })).toBe('xpBoost');
    expect(missingScheduledTaskTarget({ ...base, xpBoostMultiplier: 2, xpBoostHours: XP_BOOST_TASK_MAX_HOURS + 1 })).toBe('xpBoost');
  });

  test('les réglages du boost sont lus en nombres, et vidés pour un autre type', () => {
    expect(scheduledXpBoostFields('LAUNCH_XP_BOOST', '1.5', 24)).toEqual({ xpBoostMultiplier: 1.5, xpBoostHours: 24 });
    expect(scheduledXpBoostFields('LAUNCH_XP_BOOST', 2.004, 12.6)).toEqual({ xpBoostMultiplier: 2, xpBoostHours: 13 });
    expect(scheduledXpBoostFields('LAUNCH_XP_BOOST', null, 'abc')).toEqual({ xpBoostMultiplier: null, xpBoostHours: null });
    expect(scheduledXpBoostFields('CHANNEL_LOCK', 2, 24)).toEqual({ xpBoostMultiplier: null, xpBoostHours: null });
  });
});
