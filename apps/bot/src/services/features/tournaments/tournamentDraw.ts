/**
 * Tirage au sort en direct, côté Discord : un message du salon du tournoi se complète nom
 * après nom. Il ne fait que suivre l'heure : `drawStartsAt` reste posé tant que le tirage
 * n'est pas clos ici, ce qui permet de le reprendre après un redémarrage du bot.
 */
import { EmbedBuilder, type Client, type Message } from 'discord.js';
import { tournamentSeeds, type TournamentDrawState } from '@kotbo/shared';
import prisma from '../../../utils/db.js';
import { COLORS } from '../../../utils/embeds.js';
import { resolveGuildLocale, type BotLocale } from '../../../utils/i18n.js';
import { fetchGuildChannel } from '../../../utils/panelMessage.js';
import * as m from '../../../lib/paraglide/messages.js';
import { boardLabeler } from './tournamentMessage.js';
import { bracketPublicUrl, loadTournament, type LoadedTournament } from './tournamentLoad.js';

/** Discord limite les modifications d'un message : un tirage rapide sort plusieurs noms à la fois. */
const EDIT_EVERY_MS = 3_000;
/** Les derniers noms sortis ; les premiers laissent place à un compte. */
const LISTED_NAMES = 25;

/** Tirages qui se déroulent dans ce processus. */
const running = new Set<string>();

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref?.());

function drawEmbed(loaded: LoadedTournament, draw: TournamentDrawState | null, locale: BotLocale): EmbedBuilder {
  const { tournament, entrants, board } = loaded;
  const labelOf = boardLabeler(entrants);
  const seeds = tournamentSeeds(board);
  const drawn = entrants
    .flatMap((entrant) => (seeds.has(entrant.id) ? [{ seed: seeds.get(entrant.id)!, label: labelOf(entrant.id, entrant.name) }] : []))
    .sort((a, b) => a.seed - b.seed);
  const hidden = Math.max(0, drawn.length - LISTED_NAMES);
  const lines = drawn.slice(hidden).map((row) => `${row.seed}. ${row.label}`);
  if (hidden) lines.unshift(m.tourney_draw_earlier({ count: hidden }, { locale }));
  const url = bracketPublicUrl(tournament.guildId, tournament.id);
  const head = draw
    ? draw.revealed
      ? m.tourney_draw_progress({ count: draw.revealed, total: draw.total }, { locale })
      : m.tourney_draw_soon({ time: `<t:${Math.ceil(Date.parse(draw.startsAt) / 1000)}:R>` }, { locale })
    : m.tourney_draw_done({}, { locale });
  return new EmbedBuilder()
    .setTitle(m.tourney_draw_title({ title: tournament.title }, { locale }))
    .setURL(url)
    .setColor(draw ? COLORS.primary : COLORS.success)
    .setDescription([head, '', ...lines].join('\n'));
}

/** Le message du tirage, retrouvé après un redémarrage ou posé maintenant. Null sans salon où écrire. */
async function drawMessage(client: Client, loaded: LoadedTournament, embed: EmbedBuilder): Promise<Message | null> {
  const { tournament } = loaded;
  const channel = await fetchGuildChannel(client, tournament.guildId, tournament.channelId);
  if (!channel?.isTextBased() || !channel.isSendable()) return null;
  const payload = { embeds: [embed], allowedMentions: { parse: [] } };
  if (tournament.drawMessageId) return channel.messages.edit(tournament.drawMessageId, payload).catch(() => null);
  const message = await channel.send(payload).catch(() => null);
  if (message) await prisma.tournament.update({ where: { id: tournament.id }, data: { drawMessageId: message.id } });
  return message;
}

async function followDraw(client: Client, tournamentId: string): Promise<string | null> {
  let message: Message | null | undefined;
  for (;;) {
    const loaded = await loadTournament(tournamentId);
    // Annulé, rouvert ou supprimé pendant le tirage : il n'y a plus rien à montrer.
    if (loaded?.tournament.status !== 'RUNNING' || !loaded.tournament.drawStartsAt) {
      await message?.delete().catch(() => null);
      return null;
    }
    const { draw, tournament } = loaded;
    const embed = drawEmbed(loaded, draw, await resolveGuildLocale(tournament.guildId));
    if (message === undefined) message = await drawMessage(client, loaded, embed);
    else await message?.edit({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => null);
    if (!draw) {
      await prisma.tournament.updateMany({ where: { id: tournamentId, drawStartsAt: tournament.drawStartsAt }, data: { drawStartsAt: null, drawStepMs: 0, drawMessageId: null } });
      return tournament.guildId;
    }
    const nextName = Date.parse(draw.startsAt) + (draw.revealed + 1) * draw.stepMs - Date.now();
    await wait(Math.max(nextName, EDIT_EVERY_MS));
  }
}

/** Suit le tirage jusqu'au bout. Rend le serveur du tournoi une fois tous les noms sortis, sinon null. */
export async function runTournamentDraw(client: Client, tournamentId: string): Promise<string | null> {
  if (running.has(tournamentId)) return null;
  running.add(tournamentId);
  try {
    return await followDraw(client, tournamentId);
  } finally {
    running.delete(tournamentId);
  }
}
