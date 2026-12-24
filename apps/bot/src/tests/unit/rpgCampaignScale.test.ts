import { describe, expect, test } from 'bun:test';
import { scaleCampaignChapter, type CampaignChapter } from '../../services/features/rpg/rpgCampaign.js';

const chapter: CampaignChapter = {
  id: 'ch',
  title: 'Chapitre',
  emoji: '📜',
  intro: 'Intro',
  levelHint: 1,
  steps: [
    { id: 's1', title: 'Tuer', narration: '', objective: 'MONSTER_KILLS', target: 10, reward: { coins: 100, xp: 50, itemName: 'Potion de Vie' } },
    { id: 's2', title: 'Monter', narration: '', objective: 'REACH_LEVEL', target: 5, reward: { coins: 200, xp: 100 } },
    { id: 's3', title: 'Acheter', narration: '', objective: 'SHOP_PURCHASES', target: 1, reward: { coins: 15, xp: 5 } },
  ],
  reward: { coins: 300, xp: 150, itemName: 'Veste de cuir' },
};

describe('scaleCampaignChapter', () => {
  test('à 100 %, le chapitre ne change pas', () => {
    expect(scaleCampaignChapter(chapter, { rewardPct: 100, targetPct: 100 })).toEqual(chapter);
  });

  test('les objectifs comptés suivent le pourcentage, arrondis, jamais sous 1', () => {
    const scaled = scaleCampaignChapter(chapter, { rewardPct: 100, targetPct: 50 });
    expect(scaled.steps[0].target).toBe(5);
    expect(scaled.steps[2].target).toBe(1);
  });

  test('le niveau à atteindre reste un niveau', () => {
    expect(scaleCampaignChapter(chapter, { rewardPct: 100, targetPct: 300 }).steps[1].target).toBe(5);
  });

  test('pièces et XP des étapes et du chapitre suivent le pourcentage, l objet reste', () => {
    const scaled = scaleCampaignChapter(chapter, { rewardPct: 150, targetPct: 100 });
    expect(scaled.steps[0].reward).toEqual({ coins: 150, xp: 75, itemName: 'Potion de Vie' });
    expect(scaled.steps[2].reward).toEqual({ coins: 23, xp: 8 });
    expect(scaled.reward).toEqual({ coins: 450, xp: 225, itemName: 'Veste de cuir' });
  });

  test('à 0 %, plus de pièces ni d XP, mais les objets restent', () => {
    const scaled = scaleCampaignChapter(chapter, { rewardPct: 0, targetPct: 100 });
    expect(scaled.steps[0].reward).toEqual({ coins: 0, xp: 0, itemName: 'Potion de Vie' });
  });

  test('ne modifie pas le catalogue d origine', () => {
    scaleCampaignChapter(chapter, { rewardPct: 200, targetPct: 200 });
    expect(chapter.steps[0].target).toBe(10);
    expect(chapter.steps[0].reward.coins).toBe(100);
  });
});
