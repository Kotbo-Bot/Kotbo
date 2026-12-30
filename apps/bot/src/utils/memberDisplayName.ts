import type { Client, GuildMember, PartialUser, User } from 'discord.js';

type NamedUser = Pick<User, 'globalName' | 'username'>;

const visibleUserName = (user: NamedUser): string => user.globalName ?? user.username;

/** Nom sous lequel le membre apparaît sur le serveur. */
export function effectiveMemberName(member: Pick<GuildMember, 'nickname'> & { user: NamedUser }): string {
  return member.nickname ?? visibleUserName(member.user);
}

/**
 * Membres dont le nom visible vient de changer avec leur profil Discord.
 *
 * Le nom d'affichage vit sur l'User : discord.js n'émet alors que `UserUpdate`,
 * jamais `GuildMemberUpdate`. Un pseudo de serveur le masque : ces membres-là
 * n'ont pas changé de nom aux yeux du serveur.
 */
export function membersRenamedByUserUpdate(
  client: Pick<Client, 'guilds'>,
  before: User | PartialUser,
  after: User,
): GuildMember[] {
  if (!before.partial && visibleUserName(before) === visibleUserName(after)) return [];
  const renamed: GuildMember[] = [];
  for (const guild of client.guilds.cache.values()) {
    const member = guild.members.cache.get(after.id);
    if (member && !member.nickname) renamed.push(member);
  }
  return renamed;
}
