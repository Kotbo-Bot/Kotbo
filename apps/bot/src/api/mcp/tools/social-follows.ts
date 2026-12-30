/** Outils MCP - Réseaux sociaux : comptes et dépôts suivis, annoncés dans un salon. */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const PLATFORMS = ['youtube', 'twitch', 'github', 'huggingface'] as const;

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const message = (event: string) => z.string().nullable().optional().describe(`Texte de l'annonce ${event} ; vide = texte par défaut`);
const REPLACES = 'Si ce compte est déjà suivi, tous ses réglages sont remplacés : reprends ceux de get_social_follows. Requiert WRITE_COMMUNITY.';

const announceFields = {
  channel: z.string().nullable().optional().describe("Salon des annonces ; null = salon par défaut du module"),
  mention: z.string().nullable().optional().describe('ID du rôle prévenu ; vide = personne'),
  key_name: keyName,
};

export function registerSocialFollowTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, remove, channel: channelId, run } = dashboardRoutes(ctx);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const announceBody = (args: any) => provided({ discordChannelId: channelId(args.channel), mention: args.mention });

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_social_follows',
      {
        description: 'Chaînes YouTube et Twitch, dépôts GitHub et comptes Hugging Face suivis, avec leurs réglages. Requiert READ_COMMUNITY.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(() => get(['social-follows']))),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'save_youtube_social_follow',
      {
        description: `Suit une chaîne YouTube : directs, vidéos et shorts. ${REPLACES}`,
        inputSchema: {
          query: z.string().describe('URL, @pseudo ou nom de la chaîne'),
          live_message: message("d'un direct"),
          video_message: message("d'une vidéo"),
          short_message: message("d'un short"),
          ...announceFields,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['social-follows', 'youtube'], {
        ...announceBody(args),
        ...provided({ query: args.query, liveMessage: args.live_message, videoMessage: args.video_message, shortMessage: args.short_message }),
      }))),
    );

    server.registerTool(
      'save_twitch_social_follow',
      {
        description: `Suit une chaîne Twitch et annonce ses directs. ${REPLACES}`,
        inputSchema: { streamer: z.string().describe('Pseudo ou URL Twitch'), live_message: message("d'un direct"), ...announceFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['social-follows', 'twitch'], {
        ...announceBody(args),
        ...provided({ streamerName: args.streamer, liveMessage: args.live_message }),
      }))),
    );

    server.registerTool(
      'save_github_social_follow',
      {
        description: `Suit un dépôt GitHub public. ${REPLACES}`,
        inputSchema: {
          repo: z.string().describe('owner/depot ou URL'),
          branch: z.string().nullable().optional().describe('Branche suivie ; vide = branche par défaut'),
          commits: z.boolean().optional().describe('Oui par défaut'),
          releases: z.boolean().optional().describe('Oui par défaut'),
          pull_requests: z.boolean().optional().describe('Non par défaut'),
          issues: z.boolean().optional().describe('Non par défaut'),
          commit_message: message("d'un commit"),
          release_message: message("d'une version"),
          pull_request_message: message("d'une pull request"),
          issue_message: message("d'une issue"),
          ...announceFields,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['social-follows', 'github'], {
        ...announceBody(args),
        ...provided({
          repo: args.repo,
          branch: args.branch,
          notifyCommits: args.commits,
          notifyReleases: args.releases,
          notifyPullRequests: args.pull_requests,
          notifyIssues: args.issues,
          commitMessage: args.commit_message,
          releaseMessage: args.release_message,
          pullRequestMessage: args.pull_request_message,
          issueMessage: args.issue_message,
        }),
      }))),
    );

    server.registerTool(
      'save_huggingface_social_follow',
      {
        description: `Suit un modèle, un jeu de données, un Space ou un auteur Hugging Face. ${REPLACES}`,
        inputSchema: {
          kind: z.enum(['MODEL', 'DATASET', 'SPACE', 'AUTHOR']),
          target: z.string().describe('owner/nom, auteur ou URL du Hub'),
          message: message('de la nouveauté'),
          ...announceFields,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['social-follows', 'huggingface'], {
        ...announceBody(args),
        ...provided({ kind: args.kind, target: args.target, message: args.message }),
      }))),
    );

    server.registerTool(
      'remove_social_follow',
      {
        description: "Arrête de suivre un compte ou un dépôt. Requiert WRITE_COMMUNITY.",
        inputSchema: { platform: z.enum(PLATFORMS), follow_id: z.string().describe('ID du suivi (get_social_follows)'), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ platform, follow_id }) => remove(['social-follows', platform, follow_id]))),
    );
  }
}
