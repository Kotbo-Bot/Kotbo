/**
 * Description OpenAPI de l'API des tickets, servie sur `/api/v1/openapi.json`.
 * Un test vérifie qu'elle liste exactement les routes montées.
 */
type Operation = [method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, summary: string, query?: string[], body?: string[]];

const OPERATIONS: Operation[] = [
  ['get', '/tickets', 'Liste les tickets', ['status', 'priority', 'userId', 'claimedById', 'typeId', 'createdAfter', 'createdBefore', 'limit', 'cursor']],
  ['post', '/tickets', 'Ouvre un ticket', [], ['userId', 'subject', 'description', 'typeId']],
  ['get', '/tickets/{ticketId}', 'Lit un ticket'],
  ['patch', '/tickets/{ticketId}', 'Modifie priorité, étiquettes et note', [], ['priority', 'tags', 'staffNote']],
  ['get', '/tickets/{ticketId}/messages', 'Lit les messages', ['limit', 'before']],
  ['post', '/tickets/{ticketId}/messages', 'Répond dans le ticket', [], ['content']],
  ['get', '/tickets/{ticketId}/transcript', 'Lit la transcription'],
  ['post', '/tickets/{ticketId}/claim', 'Prend en charge', [], ['staffId']],
  ['post', '/tickets/{ticketId}/close', 'Ferme', [], ['staffId']],
  ['post', '/tickets/{ticketId}/reopen', 'Rouvre', [], ['staffId']],
  ['post', '/tickets/{ticketId}/pause', 'Met en pause', [], ['duration', 'staffId']],
  ['post', '/tickets/{ticketId}/resume', 'Reprend les automatisations', [], ['staffId']],
  ['post', '/tickets/{ticketId}/close-request', 'Demande la fermeture', [], ['reason', 'autoCloseHours', 'staffId']],
  ['get', '/ticket-types', 'Liste les types de ticket'],
  ['put', '/ticket-types/{typeId}', 'Crée ou complète un type', [], ['label', 'description', 'emoji', 'categoryId', 'staffRoleIds', 'panelChannelId']],
  ['delete', '/ticket-types/{typeId}', 'Supprime un type'],
  ['get', '/ticket-panel', 'Lit le panneau général'],
  ['patch', '/ticket-panel', 'Modifie le panneau général', [], ['channelId', 'style', 'title', 'description', 'buttonText', 'color']],
  ['post', '/ticket-panel/send', 'Publie le panneau', [], ['typeId']],
  ['get', '/ticket-macros', 'Liste les macros'],
  ['post', '/ticket-macros', 'Crée une macro', [], ['name', 'content', 'category', 'emoji', 'enabled']],
  ['patch', '/ticket-macros/{macroId}', 'Modifie une macro', [], ['name', 'content', 'category', 'emoji', 'enabled']],
  ['delete', '/ticket-macros/{macroId}', 'Supprime une macro'],
  ['get', '/ticket-articles', 'Liste les articles de la base de connaissances'],
  ['post', '/ticket-articles', 'Crée un article', [], ['title', 'content', 'category', 'keywords', 'ticketTypeIds', 'enabled']],
  ['patch', '/ticket-articles/{articleId}', 'Modifie un article', [], ['title', 'content', 'category', 'keywords', 'ticketTypeIds', 'enabled']],
  ['delete', '/ticket-articles/{articleId}', 'Supprime un article'],
  ['get', '/ticket-stats', 'Performance du support', ['days']],
  ['get', '/ticket-satisfaction', 'Évolution de la satisfaction', ['days']],
  ['get', '/ticket-webhooks', 'Liste les webhooks de tickets'],
  ['post', '/ticket-webhooks', 'Crée un webhook', [], ['name', 'url', 'events']],
  ['patch', '/ticket-webhooks/{webhookId}', 'Modifie un webhook', [], ['name', 'url', 'events', 'enabled']],
  ['delete', '/ticket-webhooks/{webhookId}', 'Supprime un webhook'],
  ['post', '/ticket-webhooks/{webhookId}/test', 'Envoie un événement de test'],
  ['get', '/ticket-webhooks/{webhookId}/deliveries', 'Journal des envois', ['cursor']],
  ['post', '/ticket-webhooks/{webhookId}/deliveries/{deliveryId}/redeliver', 'Renvoie un envoi'],
];

export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const [method, path, summary, query = [], body = []] of OPERATIONS) {
    const full = `/api/v1/{guildId}${path}`;
    const inPath = [...full.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
    paths[full] ??= {};
    paths[full][method] = {
      summary,
      'x-permission': method === 'get' && !path.startsWith('/ticket-webhooks') ? 'READ_TICKETS' : 'WRITE_TICKETS',
      parameters: [...inPath, ...query.map((name) => ({ name, in: 'query', required: false, schema: { type: 'string' } }))],
      ...(body.length > 0
        ? { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(body.map((name) => [name, {}])) } } } } }
        : {}),
      responses: { '2XX': { description: 'Succès' }, '4XX': { description: '{ error, error_description }' } },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: 'Kotbo — API des tickets', version: '1.0.0' },
    components: { securitySchemes: { key: { type: 'http', scheme: 'bearer', description: 'Clé `mcp_…` du dashboard' } } },
    security: [{ key: [] }],
    paths,
  };
}
