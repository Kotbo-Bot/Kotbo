import { Events, type Client, type GuildMember, type PartialUser, type User } from 'discord.js';
import { isSafeNickname } from '../services/moderation/nicknameModerationService.js';
import { loadNicknameRules, moderateMemberNickname } from '../services/moderation/nicknameRenameService.js';
import { invalidateBannedWordsCache } from '../services/moderation/bannedWordsService.js';
import { isModuleEnabled } from '../services/core/moduleGate.js';
import { effectiveMemberName, membersRenamedByUserUpdate } from '../utils/memberDisplayName.js';
import { logger } from '../utils/logger.js';
import { admitJoiningMember } from '../services/moderation/joinAdmissionService.js';
import { cache } from '../utils/cache.js';

/** Invalide la configuration en cache d'un serveur et ses mots bannis. */
export function invalidateNicknameModerationCache(guildId?: string): void {
  if (guildId) {
    cache.invalidateGuild(guildId);
    invalidateBannedWordsCache(guildId);
    return;
  }
  invalidateBannedWordsCache();
}

async function checkMember(member: GuildMember, trigger: 'onJoin' | 'onUpdate'): Promise<void> {
  const rules = await loadNicknameRules(member.guild.id);
  if (!rules?.enabled || !rules[trigger]) return;
  await moderateMemberNickname(member, rules);
}

export function registerNicknameModerationListener(client: Client): void {
  client.on(Events.GuildMemberAdd, async (member) => {
    try {
      if (!(await admitJoiningMember(member))) return;
      await checkMember(member, 'onJoin');
    } catch (err) {
      logger.error('NicknameAutomod', 'Erreur GuildMemberAdd:', err);
    }
  });

  client.on(Events.GuildMemberUpdate, async (oldMember, newMember) => {
    if (oldMember.partial || newMember.partial) return;

    const newName = effectiveMemberName(newMember);
    if (effectiveMemberName(oldMember) === newName) return;
    if (isSafeNickname(newName)) return;

    try {
      await checkMember(newMember, 'onUpdate');
    } catch (err) {
      logger.error('NicknameAutomod', 'Erreur GuildMemberUpdate:', err);
    }
  });

  client.on(Events.UserUpdate, async (oldUser: User | PartialUser, newUser: User) => {
    for (const member of membersRenamedByUserUpdate(client, oldUser, newUser)) {
      try {
        // Un profil n'appartient à aucun serveur : la vue du client filtrée par
        // module laisse passer l'événement, l'état se lit donc ici.
        if (await isModuleEnabled(member.guild.id, 'nickname_moderation')) await checkMember(member, 'onUpdate');
      } catch (err) {
        logger.error('NicknameAutomod', 'Erreur UserUpdate:', err);
      }
    }
  });

  logger.success('NicknameAutomod', 'Listener de modération des pseudos enregistré.');
}
