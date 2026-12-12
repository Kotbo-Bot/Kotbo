/**
 * Effacement manuel des données Wrapped d'un membre (droit à l'effacement, voir docs/privacy/rights-procedure.md).
 * Couvre tout ce qui rattache le membre au Wrapped : snapshots (les liens de partage meurent avec), réactions
 * aux slides, collectes dédiées (heures, gains, rôles obtenus, XP et solde de référence, vocal partagé) et
 * historique de grades. Les compteurs agrégés par serveur ou par salon, sans identifiant de membre, restent.
 */
import prisma from '../../utils/db.js';

export type WrappedErasureReport = Record<string, number>;

export async function eraseMemberWrapped(userId: string): Promise<WrappedErasureReport> {
  const report: WrappedErasureReport = {};
  const step = async (key: string, run: () => Promise<{ count: number }>) => { report[key] = (await run()).count; };
  await step('wrappedSnapshot', () => prisma.wrappedSnapshot.deleteMany({ where: { userId } }));
  await step('wrappedSlideReaction', () => prisma.wrappedSlideReaction.deleteMany({ where: { userId } }));
  await step('memberHourlyStat', () => prisma.memberHourlyStat.deleteMany({ where: { userId } }));
  await step('memberGainDailyStat', () => prisma.memberGainDailyStat.deleteMany({ where: { userId } }));
  await step('wrappedBaseline', () => prisma.wrappedBaseline.deleteMany({ where: { userId } }));
  await step('memberRoleGain', () => prisma.memberRoleGain.deleteMany({ where: { userId } }));
  await step('voiceCoPresenceDailyStat', () => prisma.voiceCoPresenceDailyStat.deleteMany({ where: { OR: [{ userIdA: userId }, { userIdB: userId }] } }));
  await step('staffGradeChange', () => prisma.staffGradeChange.deleteMany({ where: { userId } }));
  return report;
}
