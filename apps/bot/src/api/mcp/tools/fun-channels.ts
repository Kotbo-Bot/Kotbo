/** Outils MCP - Salons fun : salons de jeu, remises à zéro et rébus. */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const gameChannel = (game: string) => z.string().nullable().optional().describe(`Salon ${game} ; null = aucun`);

export function registerFunChannelTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, remove, channel: channelId, run } = dashboardRoutes(ctx);

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_fun_channels',
      {
        description: 'Salons fun : salons réglés, gains, état des parties en cours et rébus du serveur. Requiert READ_COMMUNITY.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async () => {
        const [fun, { riddles }] = await Promise.all([get(['fun']), get(['fun', 'emoji-riddles'])]);
        return { ...fun, riddles };
      })),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'update_fun_channels',
      {
        description: 'Change les salons fun et leurs gains ; seuls les champs fournis changent. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          counting_channel: gameChannel('du comptage'),
          one_word_story_channel: gameChannel("de l'histoire en un mot"),
          guess_number_channel: gameChannel('du nombre à deviner'),
          word_chain_channel: gameChannel('de la chaîne de mots'),
          emoji_riddle_channel: gameChannel('des rébus'),
          never_say_channel: gameChannel('du « Je n\'ai jamais »'),
          emoji_only_channel: gameChannel('réservé aux emojis'),
          image_of_day_channel: gameChannel("de l'image du jour"),
          punitive_mode: z.boolean().optional().describe('Une erreur remet la partie à zéro'),
          use_default_riddles: z.boolean().optional().describe('Joue aussi les rébus fournis par le bot'),
          reward_coins: z.number().int().min(0).optional(),
          reward_xp: z.number().int().min(0).optional(),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => patch(['fun'], provided({
        funCountingChannelId: channelId(args.counting_channel),
        funOneWordStoryChannelId: channelId(args.one_word_story_channel),
        funGuessNumberChannelId: channelId(args.guess_number_channel),
        funWordChainChannelId: channelId(args.word_chain_channel),
        funEmojiRiddleChannelId: channelId(args.emoji_riddle_channel),
        funNeverSayChannelId: channelId(args.never_say_channel),
        funEmojiOnlyChannelId: channelId(args.emoji_only_channel),
        funImageOfDayChannelId: channelId(args.image_of_day_channel),
        funPunitiveMode: args.punitive_mode,
        funEmojiRiddleUseDefaults: args.use_default_riddles,
        funRewardCoins: args.reward_coins,
        funRewardXp: args.reward_xp,
      })))),
    );

    server.registerTool(
      'reset_fun_game',
      {
        description: "Remet une partie à zéro : comptage, nombre à deviner, chaîne de mots ou rébus en cours. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { game: z.enum(['counting', 'guess-number', 'word-chain', 'emoji-riddle']), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ game }) => post(['fun', game, 'reset']))),
    );

    server.registerTool(
      'save_fun_riddle',
      {
        description: 'Ajoute un rébus en emojis, ou modifie celui de riddle_id. Requiert WRITE_COMMUNITY.',
        inputSchema: {
          riddle_id: z.string().optional().describe('ID du rébus (get_fun_channels)'),
          emojis: z.string(),
          answers: z.array(z.string()).min(1).describe('Réponses acceptées'),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ riddle_id, emojis, answers }) => (riddle_id === undefined
        ? post(['fun', 'emoji-riddles'], { emojis, answers })
        : patch(['fun', 'emoji-riddles', riddle_id], { emojis, answers })))),
    );

    server.registerTool(
      'delete_fun_riddle',
      {
        description: 'Supprime un rébus du serveur. Requiert WRITE_COMMUNITY.',
        inputSchema: { riddle_id: z.string().describe('ID du rébus (get_fun_channels)'), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ riddle_id }) => remove(['fun', 'emoji-riddles', riddle_id]))),
    );
  }
}
