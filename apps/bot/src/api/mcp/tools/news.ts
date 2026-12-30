/** Outils MCP - Actualités : articles et salons de publication par catégorie. */
import { z } from 'zod';
import { provided } from '../dashboardRequest.js';
import { dashboardRoutes } from '../dashboardRoutes.js';
import type { McpToolContext } from '../toolkit.js';

const keyName = z.string().optional().describe("Nom de la clé MCP (pour l'audit)");
const articleId = z.string().describe("ID de l'article (get_news)");

const articleFields = {
  summary: z.string().optional().describe('Résumé affiché dans le message Discord'),
  image_url: z.string().optional(),
  category: z.string().optional(),
  subcategory: z.string().optional(),
  key_name: keyName,
};

export function registerNewsTools(ctx: McpToolContext) {
  const { server, shouldRegister, guard, toolMeta } = ctx;
  const { get, post, patch, remove, channel: channelId, run } = dashboardRoutes(ctx);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const articleBody = (args: any) => provided({
    title: args.title,
    content: args.content,
    summary: args.summary,
    imageUrl: args.image_url,
    category: args.category,
    subcategory: args.subcategory,
  });

  if (shouldRegister('READ_COMMUNITY')) {
    server.registerTool(
      'get_news',
      {
        description: 'Articles du serveur, brouillons compris, et salon de publication de chaque catégorie. Requiert READ_COMMUNITY.',
        inputSchema: {},
        _meta: toolMeta,
      },
      guard('READ_COMMUNITY', run(async () => {
        const [articles, categories] = await Promise.all([get(['news']), get(['news', 'category-configs'])]);
        return { articles, categories };
      })),
    );
  }

  if (shouldRegister('WRITE_COMMUNITY')) {
    server.registerTool(
      'create_news_article',
      {
        description: 'Écrit un article en brouillon : il ne paraît qu\'avec publish_news_article. Requiert WRITE_COMMUNITY.',
        inputSchema: { title: z.string(), content: z.string().describe("Corps de l'article, en Markdown"), ...articleFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => post(['news'], articleBody(args)))),
    );

    server.registerTool(
      'update_news_article',
      {
        description: 'Modifie un article ; seuls les champs fournis changent. Requiert WRITE_COMMUNITY.',
        inputSchema: { article_id: articleId, title: z.string().optional(), content: z.string().optional(), ...articleFields },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run((args) => patch(['news', args.article_id], articleBody(args)))),
    );

    server.registerTool(
      'publish_news_article',
      {
        description: "Publie un article sur la page du serveur et l'annonce dans le salon de sa catégorie. Confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: {
          article_id: articleId,
          mode: z.enum(['summary', 'full_embed']).optional().describe("Message Discord : résumé (défaut) ou article entier"),
          key_name: keyName,
        },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ article_id, mode }) => patch(['news', article_id], provided({ published: true, publishMode: mode })))),
    );

    server.registerTool(
      'delete_news_article',
      {
        description: "Supprime un article. Définitif : confirme avec l'utilisateur avant. Requiert WRITE_COMMUNITY.",
        inputSchema: { article_id: articleId, key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ article_id }) => remove(['news', article_id]))),
    );

    server.registerTool(
      'set_news_category_channel',
      {
        description: "Choisit le salon où sont annoncés les articles d'une catégorie. Requiert WRITE_COMMUNITY.",
        inputSchema: { category: z.string(), subcategory: z.string().optional(), channel: z.string(), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ category, subcategory, channel }) =>
        post(['news', 'category-configs'], provided({ category, subcategory, channelId: channelId(channel) })))),
    );

    server.registerTool(
      'remove_news_category_channel',
      {
        description: "Retire le salon d'annonce d'une catégorie. Requiert WRITE_COMMUNITY.",
        inputSchema: { config_id: z.string().describe('ID du réglage (categories de get_news)'), key_name: keyName },
        _meta: toolMeta,
      },
      guard('WRITE_COMMUNITY', run(({ config_id }) => remove(['news', 'category-configs', config_id]))),
    );
  }
}
