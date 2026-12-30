# API REST des tickets

Base : `https://<instance>/api/v1/:guildId/tickets`.

## Authentification

Avec une clé `mcp_…` créée dans le dashboard (page MCP) : `Authorization: Bearer mcp_…` ou `X-API-Key: mcp_…`.

| Permission de la clé | Accès |
| --- | --- |
| `READ_TICKETS` | tous les `GET` |
| `WRITE_TICKETS` | tous les `POST` et `PATCH` |

Comme pour MCP : offre payante, module Tickets actif, droits par module de la clé (`voir` pour lire, `modérer` pour agir), 100 requêtes par minute et par clé. Chaque réponse porte `X-RateLimit-Limit` et `X-RateLimit-Remaining` ; un `429` porte `Retry-After`.

## Réponses

Succès : `{ "data": … }`. La liste ajoute `pagination: { limit, hasMore, nextCursor }`.
Erreur : `{ "error": "code", "error_description": "…" }` avec `400`, `401`, `402`, `403`, `404`, `409`, `429` ou `500`.

Un ticket anonyme ne donne ni `userId` ni `username`, et ses messages ne nomment pas son auteur.

## Routes

| Méthode | Chemin | Effet |
| --- | --- | --- |
| `GET` | `/tickets` | Liste. Filtres : `status`, `priority`, `userId`, `claimedById`, `typeId`, `createdAfter`, `createdBefore`, `limit` (1 à 100), `cursor`. |
| `POST` | `/tickets` | Ouvre un ticket : `userId`, `subject`, `description`, `typeId` facultatif. Blacklist, rôles, quotas et validation préalable s'appliquent. |
| `GET` | `/tickets/:id` | Un ticket. |
| `PATCH` | `/tickets/:id` | `priority`, `tags`, `staffNote` (vide pour l'effacer). |
| `GET` | `/tickets/:id/messages` | Messages, `limit` et `before` (identifiant de message). |
| `POST` | `/tickets/:id/messages` | Répond : `content`. Aucune mention n'est notifiée. |
| `GET` | `/tickets/:id/transcript` | Transcription. |
| `POST` | `/tickets/:id/claim` | Prise en charge. |
| `POST` | `/tickets/:id/close` | Fermeture. |
| `POST` | `/tickets/:id/reopen` | Réouverture d'un ticket fermé ou archivé. |
| `POST` | `/tickets/:id/pause` | `duration` : `1h`, `6h`, `12h`, `1d`, `3d`, `1w`, `30d`, `indefinite` (défaut). |
| `POST` | `/tickets/:id/resume` | Relance les automatisations. |
| `POST` | `/tickets/:id/close-request` | `reason`, `autoCloseHours` (1 à 168). |

## Configuration et chiffres

Chemins sous `/api/v1/:guildId`, mêmes permissions. Avec des droits par module sur la clé, écrire demande `configurer` et supprimer demande `supprimer`.

| Méthode | Chemin | Effet |
| --- | --- | --- |
| `GET` | `/ticket-types` | Types de ticket. |
| `PUT` | `/ticket-types/:typeId` | Crée le type, ou complète ses champs (`label`, `description`, `emoji`, `categoryId`, `staffRoleIds`, `panelChannelId`…). 25 types au plus. |
| `DELETE` | `/ticket-types/:typeId` | Supprime le type. |
| `GET`, `PATCH` | `/ticket-panel` | Panneau général : `channelId`, `style` (`BUTTONS` ou `DROPDOWN`), `title`, `description`, `buttonText`, `color`. |
| `POST` | `/ticket-panel/send` | Publie le panneau, ou celui d'un type avec `typeId`. |
| `GET`, `POST` | `/ticket-macros` | Liste et création. Un `addRoleId` qui donne Administrateur, Gérer le serveur ou Gérer les rôles est refusé (403). |
| `PATCH`, `DELETE` | `/ticket-macros/:macroId` | Modification et suppression. |
| `GET`, `POST` | `/ticket-articles` | Base de connaissances : liste et création (`title`, `content`, `category`, `keywords`, `ticketTypeIds`, `enabled`). |
| `PATCH`, `DELETE` | `/ticket-articles/:articleId` | Modification (les champs absents sont conservés) et suppression. |
| `GET` | `/ticket-stats` | Performance du support, `days` (7 à 90). |
| `GET` | `/ticket-satisfaction` | Évolution de la note, `days` (7 à 90). |

## Webhooks

Recevoir les événements `ticket.*` (catalogue et signature : [outgoing-webhooks.md](outgoing-webhooks.md)). Toutes ces routes, lecture comprise, demandent `WRITE_TICKETS`. Elles ne voient que les webhooks abonnés à des événements de tickets seuls. Un webhook créé par une clé, ou dont elle a changé l'URL, est coupé quand la clé est révoquée.

| Méthode | Chemin | Effet |
| --- | --- | --- |
| `GET`, `POST` | `/ticket-webhooks` | Liste, création (`name`, `url`, `events`). Le secret n'est rendu qu'à la création. |
| `PATCH`, `DELETE` | `/ticket-webhooks/:webhookId` | `name`, `url`, `events`, `enabled`. |
| `POST` | `/ticket-webhooks/:webhookId/test` | Envoie `webhook.ping`. |
| `GET` | `/ticket-webhooks/:webhookId/deliveries` | Journal des envois. |
| `POST` | `/ticket-webhooks/:webhookId/deliveries/:deliveryId/redeliver` | Renvoie à l'identique. |

La description OpenAPI se lit sans clé sur `/api/v1/openapi.json`.

## Au nom de qui

Les actions acceptent `staffId` (identifiant Discord d'un membre autorisé à gérer le ticket). Sans lui, la clé agit au nom de son propriétaire, ou du bot si elle n'en a pas. La prise en charge exige un membre.
