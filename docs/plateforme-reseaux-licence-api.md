# Plateforme : API Hono, réseaux de serveurs, licence auto-hébergée

Ce document décrit l'état actuel de la couche « plateforme » du bot : comment
l'API est organisée, comment fonctionnent les réseaux de serveurs, comment une
instance auto-hébergée prouve qu'elle est autorisée, et quelles variables et
migrations viennent avec. Les chemins cités sont ceux du dépôt.

Pour le reste : Stripe et la facturation dans [`stripe.md`](./stripe.md),
les domaines personnalisés dans [`domaines-perso.md`](./domaines-perso.md),
les droits MCP dans [`mcp-droits-et-outils.md`](./mcp-droits-et-outils.md).

## 1. API du bot (Hono)

L'API vit dans `apps/bot/src/api`. Elle est servie par une `OpenAPIHono`
construite dans `hono/app.ts` (`createHonoApp(client)`). L'ancien routeur
« maison » (`routes/`, `dashboardApi.ts`) existe encore pour ce qui n'a pas été
migré, et partage avec Hono les mêmes contrôles.

### Chaîne de middlewares (dans l'ordre)

1. `dashboardCors()` : CORS et en-têtes de sécurité, toutes les routes.
2. Journal des requêtes (les 404 ne sont pas journalisées).
3. **Instance bloquée** : si l'instance est bloquée (voir section 4), toute
   route répond `403 { code: 'instance_blocked', reason }`, sauf une liste
   blanche (`/health`, `/api/auth/*`, `/api/internal/*`,
   `/api/public/stats/*`, `/api/user/me|guilds|servers`). C'est un 403 et non un
   503, parce que le dashboard lirait un 503 comme une panne.
4. `compress()` sur `/api/public/*`, `/api/admin/*`, `/api/mcp/*`,
   `/api/mcp-direct/*`.
5. `labelHiddenChannels` : donne un libellé lisible aux salons que Discord
   masque. Il est après la compression car il lit le corps en clair.

La documentation OpenAPI et l'interface Swagger sont exposées par l'application
(`@hono/zod-openapi`, `@hono/swagger-ui`).

### Routes du dashboard : `kit` et `guildRoute`

`hono/dashboard/kit.ts` regroupe les outils communs des routes
`/api/dashboard/*`. Une route déplacée doit répondre exactement comme avant :

| Outil | Rôle |
| --- | --- |
| `send` | Réponse JSON ; sur les lectures `GET`, ajoute un `ETag` faible et répond `304` si `If-None-Match` correspond (`Cache-Control: private, no-cache`). |
| `readBody` | Corps JSON strict : `415` si le `Content-Type` n'est pas JSON, `400` si invalide, `null` si vide. |
| `readLenientBody` | Corps tolérant de quelques anciennes routes (`{}` si vide). |
| `fail` | Échec d'une route : un `HttpError` exposé garde son message, le reste passe par `failurePayload` (voir « Erreurs »). |
| `dashboardAuth` | Session obligatoire, `401 { error: 'Non authentifié' }` sinon ; pose `dashboardUser` et l'acteur d'audit. |
| `guildRoute(client, { invalidateCache })` | Garde d'une route `/api/dashboard/guilds/:guildId/...`. |

`guildRoute` enchaîne : session, audit de l'admin global, puis
`evaluateGuildGate` (`routes/dashboard/guildGate.ts`, partagé avec l'ancien
routeur). Il pose `access` (accès réel) et `effectiveAccess` (accès élevé par la
case « Configurer » de la section visée) dans le contexte. Après toute écriture
réussie, le cache du serveur est purgé (`cache.invalidateGuild`) et, pour les
segments du planning, les pages ouvertes sont notifiées (`planning_updated`).

Règle : **`guildRoute` se pose sur chaque route, jamais en `router.use`**. Un
middleware de chemin s'exécuterait aussi pour les routes encore servies par
l'ancien routeur, qui referait l'audit et compterait deux fois la limite de
débit.

### Accès admin global

Un administrateur global a un accès complet aux serveurs qu'il n'administre pas
lui-même (`DASHBOARD_ACCESS_GLOBAL_ADMIN`). Chacune de ses **écritures** est
tracée dans le journal d'audit de l'administration, avant tout sous-routeur :
action `dashboard.global_admin_write`, avec méthode, route et IP
(`auditGlobalAdminWrite`).

### Erreurs

- Les routes écrivent leurs refus en français ; la traduction est faite en un
  seul point, à la sortie (`shared/apiErrorLocale.ts`). Un texte connu de
  `shared/apiErrorCatalogEn.ts` est remplacé, sur toute l'API
  (`hono/middleware/responses.ts`), quand la page annonce
  l'anglais, un texte inconnu passe tel quel. Un nouveau texte d'erreur
  s'ajoute au catalogue ; le test `apiErrorLocale` échoue tant qu'il n'y est pas.
- Jamais de `err.message` brut vers l'extérieur : passer par `fail` /
  `failurePayload`, ou lever une `HttpError` volontairement exposée.

### Limites de débit

`shared/rateLimit.ts` : `checkRateLimit` (compteur en mémoire par processus) et
`checkSharedRateLimit`, commun à toutes les instances du bot via Redis (fenêtre
fixe qui expire). Sans Redis, ou s'il ne répond pas, la limite locale prend le
relais au lieu de tout refuser.

### Routes publiques sans connexion

Montées dans `app.ts`, sous `/api/public/` :

| Route | Contenu |
| --- | --- |
| `GET /api/public/widget-data` | Statistiques de widget (Scriptable, KWGT, widget Windows). Mode sans clé : `guildId` + `userId`, valable seulement si le membre a activé son widget ; sinon jeton `wgt_…` (en-tête `Authorization: Bearer` ou paramètre `token`). 30 requêtes par 5 minutes et par jeton. |
| `GET /api/public/widgets/:guildId/embed` | Widget HTML pour iframe : `type=stats\|messages\|leaderboard`, `theme=dark\|light`, `accent=#rrggbb`, `days=7\|14\|30`. |
| `/api/public/tickets/...` | Formulaire de tickets web (hors Discord) : infos, création, suivi par jeton, réponse, e-mail entrant. Voir [`api-tickets.md`](./api-tickets.md) pour l'API authentifiée. |
| `GET /api/public/shop/:guildId` | Boutique web. |
| `/api/public/stats/...` | Statistiques et ping des instances (voir section 4). |

D'autres routes publiques existent (profil, invitations, calendrier de
planning, formulaires, fichiers, pages de fonctionnalités, OG, sites
communautaires) ; la liste complète est dans `hono/app.ts`.

### API REST et MCP

`/api/v1/:guildId/tickets` (clés `mcp_…`, voir `api-tickets.md`) et le serveur
MCP (`api/mcp/mcpServer.ts`) partagent les clés du dashboard (page MCP). Côté
MCP, l'outil `get_guide` (`mcp/tools/guides.ts`) renvoie un mode d'emploi par
sujet (outils à appeler, ordre, pièges) ; si la clé est valide, le ton choisi
par le serveur (`Guild.mcpTone`) est appliqué au guide.

## 2. Réseaux de serveurs

Un réseau regroupe plusieurs serveurs sous **un serveur principal**. Les autres
serveurs (« sous-serveurs », rôle `MEMBER`) partagent les données du principal.

### Modèle

- `GuildNetwork` (nom, propriétaire, offre, `maxGuilds`, état de facturation)
  et `GuildNetworkMember` (`guildId`, rôle `PRIMARY` ou `MEMBER`).
- Les réseaux sont publics sous un même abonnement : l'offre est portée par le
  réseau.

### Redirection des données (`services/network/networkScope.ts`)

Plutôt que de copier les tables d'un serveur à l'autre, tout ce qui est lu ou
écrit au nom d'un sous-serveur est redirigé vers le `guildId` du principal, dans
une extension Prisma (`networkScope`, dans `utils/db.ts`).

- **Règle : un modèle indexé par `guildId` est partagé par défaut.** Une
  fonctionnalité future se synchronise donc sans qu'on y retouche.
- Un modèle reste propre à chaque serveur seulement s'il figure dans
  `LOCAL_MODELS` : offre et facturation, réglages et accès du dashboard, mesures
  et journaux, état Discord éphémère (salons vocaux temporaires, invitations,
  panneaux), configurations qui pointent des salons ou rôles propres au serveur,
  dossiers confidentiels du bien-être. Ajouter un modèle qui contient des
  identifiants Discord à cette liste.
- La résolution du principal est mise en cache 30 s (`invalidateNetworkScope()`
  après chaque changement d'appartenance).
- `shortcut` connu : seules les égalités `guildId: "<id>"` sont redirigées (y
  compris dans les clés composées et les `AND/OR/NOT`). Un filtre
  `guildId: { in: [...] }` et les requêtes SQL brutes ne le sont pas.

### Serveur d'origine

Sur les modèles qui portent `originGuildId` (sanctions, tickets, candidatures,
réponses de formulaires ; migration `20270302090000_reseau_serveur_origine`), une
création note le serveur d'où elle vient (`stampOrigin`). Le dashboard affiche
une pastille du serveur d'origine dans les listes d'un réseau.

### Rattacher un serveur

Routes de `hono/routes/billing.ts`, sous
`/api/dashboard/guilds/:guildId/billing/network` :

| Route | Effet |
| --- | --- |
| `GET .../network` | Réseau du serveur et membres ; `canEdit` vaut vrai pour le principal (ou sans réseau). |
| `POST .../network` | Crée le réseau (ce serveur devient principal) ou le renomme. Exige une offre payante sur le principal (`402` sinon). |
| `POST .../network/guilds` | Rattache `targetGuildId` avec `mode: 'merge'` (défaut) ou `'fresh'`. |
| `DELETE .../network/guilds/:targetGuildId` | Retire un serveur. |

Conditions du rattachement : appelant principal (`403` sinon), limite
`maxGuilds`, serveur cible pas déjà dans un réseau (`409`), appelant
administrateur du serveur cible, offre payante sur le serveur cible.

- `merge` : `mergeGuildIntoPrimary` (`networkMergeService.ts`) déplace les
  données du sous-serveur vers le principal **avant** l'adhésion, sans perte :
  une ligne qui entrerait en conflit avec une clé unique du principal reste en
  place ; les niveaux et profils de membres en doublon sont additionnés. Le
  rapport (`moved`, `combined`, `kept`, `skipped`) est renvoyé.
- `fresh` : le sous-serveur repart des données du principal.

### Quitter le réseau

Un serveur rattaché peut se retirer lui-même (seule exception à « seul le
principal modifie le réseau »). Le principal ne peut pas être retiré. Le retrait
supprime seulement l'appartenance : les données déjà redirigées restent chez le
principal (à vérifier au cas par cas avant de communiquer une promesse de
restitution). La page **Réseau** du dashboard est dans le groupe Intégration.

### Autres modules qui s'appuient sur le réseau

Cellule bien-être partagée (référents et dossiers du réseau), export RGPD qui
couvre les réseaux, tickets hors Discord.

## 3. Facturation : points à retenir

Détail dans [`stripe.md`](./stripe.md). Ce que la couche API apporte :

- **Délai de grâce** : après un prélèvement refusé (`past_due`), l'offre reste
  ouverte `PAYMENT_GRACE_DAYS = 3` jours
  (`services/billing/entitlingStatuses.ts`), puis se ferme.
- **Statuts** : `active`, `trialing`, `past_due` ouvrent le service ;
  `canceled` et `unpaid` ferment sans attendre.
- **Freemium** : la frontière est `FREE` (`FREE_MODULES` dans
  `packages/contracts/src/types/plans.ts`).
- **Transfert d'abonnement** : `POST .../billing/transfer`
  (`transferSubscription`). Même client Stripe, même abonnement, même échéance ;
  l'appelant doit administrer le serveur de destination, qui ne doit pas avoir
  d'abonnement (`409`). Un abonnement clos ne se transfère pas. Le transfert ne
  rouvre pas de délai de grâce (`paymentFailedAt` suit). Limité à 5 appels par
  minute.
- **Vue d'ensemble** : `GET /api/dashboard/billing/overview` liste tous les
  serveurs payés par l'utilisateur (montants du catalogue, sans remise Stripe).

## 4. Licence des instances auto-hébergées

Une instance auto-hébergée doit prouver qu'elle est autorisée. Le mécanisme est
dans `services/system/instanceRegistry.ts`, `statsService.ts` et
`instanceBlock.ts`.

### Principe

1. L'instance envoie un **ping** au serveur maître (`MASTER_API_URL`,
   `POST /api/public/stats/ping`) avec son identifiant de bot, la version, le
   nombre de serveurs et une empreinte machine.
2. Le maître vérifie la **liste blanche** (`AuthorizedInstance`) et répond avec
   un **bail** : un jeton signé Ed25519 `{ botClientId, machineFingerprint, exp }`.
3. L'instance vérifie le bail avec la clé publique embarquée dans le code et le
   conserve en base (`LocalInstanceIdentity.lease`).
4. Le bail vaut `LEASE_TTL_MS` = 72 h : une panne du maître de trois jours est
   sans conséquence, y compris avec un redémarrage pendant la panne.

Le contrôle **échoue fermé** : sans bail valide (ping qui n'aboutit pas, faux
maître qui ne peut pas signer, bail expiré), l'instance est bloquée.

### Instance bloquée

`global.KOTBO_INSTANCE_BANNED` est posé (mode `DISABLE_FEATURES`). Sont alors
coupés : l'API (sauf la liste blanche de la section 1), les événements discord.js
(seuls les interactions et les journaux passent) et les tâches planifiées. Restent
actives : le ping (seul moyen de retrouver un bail) et les purges
(`data-retention`, `*-prune`). Un bannissement par l'administration peut aussi
demander l'arrêt du processus (mode `SHUTDOWN`).

### Administration (maître)

La console admin liste les instances (`GET /api/admin/instances`), permet de les
bannir et de les **autoriser / révoquer**
(`POST /api/admin/instances/:botClientId/authorize`). L'exigence de
liste blanche n'est active que si `KOTBO_REQUIRE_INSTANCE_AUTH=true` : on
l'active après avoir autorisé les instances légitimes.

### Limite assumée

Le code est ouvert : quelqu'un qui retire ces vérifications de sa copie les
retire. Le verrou qui tient sans condition est la licence du dépôt ; ce module
rend l'usage non autorisé volontaire et net.

## 5. Variables d'environnement

| Variable | Où | Rôle |
| --- | --- | --- |
| `MASTER_API_URL` | instance | URL du maître vers lequel remonter le ping. |
| `IS_SELF_HOSTED` | instance | Force la détection auto-hébergée (sinon : dashboard hors `kotbo.fr` et instance par défaut). |
| `STATS_PING_SECRET` | maître et instance | En-tête `X-Kotbo-Ping-Secret` ; simple frein anti-spam, pas une sécurité (le dépôt est public). |
| `KOTBO_REGISTRY_PRIVATE_KEY` | **maître seulement** | Clé privée d'émission des baux (PKCS8 DER en base64, hors dépôt). Elle doit correspondre à la clé publique embarquée, sinon elle est ignorée. À poser avant de déployer : sans elle, le maître ne délivre aucun bail. |
| `KOTBO_REQUIRE_INSTANCE_AUTH` | maître seulement | `true` : une instance hors liste blanche est arrêtée à son prochain ping. |
| `DASHBOARD_URL` | bot | URL publique du dashboard (OAuth). |
| `CUSTOM_DOMAIN_*`, `CLOUDFLARE_*` | bot | Domaines personnalisés (voir `domaines-perso.md`). |

Le reste est commenté dans `.env.example`.

## 6. Migrations notables

Dans `packages/database/prisma/migrations`. Les migrations de ce chantier sont
écrites pour être rejouables (`IF NOT EXISTS`).

| Migration | Contenu |
| --- | --- |
| `20270113090000_instance_registry` | Colonne `lease` sur `local_instance_identity`, table `authorized_instances` (liste blanche, révocation). |
| `20270114090000_support_hors_discord_bien_etre_reseaux` | Tickets hors Discord, cellule bien-être, réseaux, boutique web. |
| `20270127200000_wellbeing_network` | Bien-être au niveau du réseau. |
| `20270302090000_reseau_serveur_origine` | `originGuildId` sur sanctions, tickets, candidatures et réponses de formulaires. |

Appliquer avec `bun x prisma db push` / `bun x prisma generate` en
développement ; en production, les migrations sont appliquées au déploiement.
