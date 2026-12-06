/** Textes qui dépendent d'un identifiant du contrat (archétype, tendance) : toujours passés par les messages. */
import type { WrappedArchetypeId } from '@kotbo/contracts';
import { dynamicMessage } from '../i18n';

export const archetypeLabel = (id: WrappedArchetypeId): string => dynamicMessage(`wr_arch_${id}_label`) ?? id;
/** `isPublic` : la variante à la 3e personne quand elle existe (seules quelques phrases s'adressent à « toi »). */
export const archetypePhrase = (id: WrappedArchetypeId, isPublic = false): string =>
  (isPublic ? dynamicMessage(`wr_arch_${id}_phrase_pub`) : undefined) ?? dynamicMessage(`wr_arch_${id}_phrase`) ?? '';
export const trendLabel = (trend: 'UP' | 'DOWN' | 'STABLE'): string => dynamicMessage(`wr_s_cl_trend_${trend}`) ?? '';
export const emotionLabel = (key: string): string => dynamicMessage(`wr_s_cl_emo_${key}`) ?? key;
