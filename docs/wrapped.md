# Kotbo Wrapped 2026

Bilan annuel façon Spotify Wrapped, gratuit pour tous, ouvert au public le 25/12/2026. Ce document couvre le noyau serveur (vague 1) ; le front et la console admin sont en vague 2.

## Parcours

| Parcours | Snapshot | Qui le lit |
|---|---|---|
| Membre (par serveur) | `member`, une ligne par serveur et par membre | Son propriétaire seul. Partage explicite : lien public à jeton |
| Serveur | `server` | Les membres du serveur. Version publique si un admin l'active (sans le podium nominatif) |
| Global | `global`, une ligne par utilisateur | Son propriétaire |
| Staff | `staff` | Le staff : bilan d'équipe et sa seule fiche. Les admins : toutes les fiches (consultation journalisée) |
| Kotbo en 2026 | aucun, `WRAPPED_RELEASES` dans le contrat | Statique |
| Petit serveur | snapshot `route: 'small'` | Remplace le parcours serveur et membre sous le seuil |

Seuil plancher (`WRAPPED_THRESHOLDS`) : 30 membres actifs et 5 000 messages sur l'année, sinon « rendez-vous l'an prochain ». `Guild.analyticsEnabled = false` : aucun Wrapped (403). Les slides sont adaptatives : une slide n'existe que si ses données suffisent, 15 maximum, priorités dans `WRAPPED_SLIDE_PRIORITY` (on retire d'abord le plus grand nombre, la dernière du récit en cas d'égalité, priorité 0 intouchable).

Le global couvre les serveurs de l'utilisateur qui ont les stats activées et passent le seuil. La slide `servers` n'existe qu'à partir de deux serveurs.

## Architecture

- Contrat : `packages/contracts/src/types/wrapped.ts` (`WRAPPED_SCHEMA_VERSION`). Un snapshot porte `meta` (dont `since`, les lacunes de collecte), `slides` dans l'ordre du récit et `dropped`.
- Calcul : `apps/bot/src/services/wrapped/` (`computeMember|Server|Staff|Global.ts`). Règles pures (archétypes, slides, séries) dans `wrappedRules.ts`, droits et dates dans `wrappedPolicy.ts`.
- Stockage : `wrapped_snapshots` (clé guilde + utilisateur + année + type, JSON, `computedAt`, `frozenAt`, `shareToken`) et `wrapped_guild_settings` (version publique du serveur, override du verrou). Migrations `20270213090000_wrapped_snapshots` puis `20270214090000_wrapped_reactions_annonces` (réactions emoji et table d'annonce).
- Lectures : `wrappedReads.ts` (verrou, appartenance, staff, jeton). Routes : `api/routes/wrapped.ts` (public et connecté), `api/routes/admin/wrapped.ts` (console admin).
- Un membre est calculé à la première ouverture, puis servi depuis la base. Les requêtes sont bornées à l'année (jamais de 2027, même pour un calcul tardif), le rang passe par un agrégat SQL unique, le seuil du serveur est mis en cache 5 minutes.

## Cron nocturne

Job `wrapped-nightly`, tous les jours à 03h30 Europe/Paris (après le Pulse). Avant le gel : recalcule `server` et `staff` de chaque serveur, puis rafraîchit par lots les snapshots `member` déjà ouverts (200 par serveur et par nuit, les plus anciens d'abord : une nuit interrompue reprend la suivante) et jusqu'à 500 `global`. Après le gel : fige ce qui ne l'est pas et ne calcule plus rien. Il supprime aussi les snapshots des serveurs supprimés.

## Gel

À partir de `WRAPPED_FREEZE_AFTER` (défaut : fin du 31/12/2026 à Paris), plus aucun recalcul automatique : les lignes reçoivent `frozenAt`, un snapshot créé après naît figé. Seule une génération admin explicite réécrit une ligne, qui reste figée.

## Verrou de publication

`WRAPPED_PUBLIC_FROM` (défaut `2026-12-24T23:00:00Z`, soit le 25/12 00:00 à Paris). Avant, seuls les admins globaux (`isBotAdmin`) lisent ; après, tout le monde selon les règles de vie privée. Pour un serveur de test, `wrapped_guild_settings.lockOverride` ouvre (`true`) ou ferme (`false`) quelle que soit la date. Les liens de partage et le Wrapped serveur public respectent le même verrou.

## Variables d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `WRAPPED_PUBLIC_FROM` | `2026-12-24T23:00:00Z` | Ouverture au public (ISO avec fuseau) |
| `WRAPPED_FREEZE_AFTER` | `2026-12-31T23:00:00Z` | Gel des snapshots |

Une valeur invalide retombe sur le défaut.

## Routes

| Méthode et chemin | Droits |
|---|---|
| `GET /api/user/wrapped/guilds/:guildId/me` | Session, membre du serveur, verrou ouvert |
| `GET /api/user/wrapped/global` | Session, verrou ouvert |
| `GET /api/user/wrapped/guilds/:guildId/status` | Session, membre du serveur (ou admin Kotbo). Léger, ne calcule rien : `available`, `open`, `publicFrom`, `route` (`full`, `small`, `none`), `hasMemberSnapshot`, `announce` |
| `GET /api/user/wrapped/status` | Session : serveurs où l'utilisateur est actif en 2026, avec `open` et `hasMemberSnapshot` par serveur (100 au plus) |
| `GET /api/user/wrapped/guilds/:guildId/reactions` | Session, membre (ou admin Kotbo), verrou ouvert, stats actives : compteurs par slide et emoji, plus ses propres réactions |
| `PUT` / `DELETE /api/user/wrapped/guilds/:guildId/reactions` | Session, membre uniquement : `{ slideId, emoji }`, 30 écritures par minute et par utilisateur, idempotent |
| `GET /api/user/wrapped/guilds/:guildId/server` | Session, membre du serveur (ou admin Kotbo) |
| `GET /api/user/wrapped/guilds/:guildId/staff` | Accès dashboard du serveur ; admin : toutes les fiches |
| `POST` / `DELETE /api/user/wrapped/guilds/:guildId/me/share` | Propriétaire : crée / révoque le lien |
| `PUT /api/user/wrapped/guilds/:guildId/visibility` | Admin du serveur : version publique du Wrapped serveur |
| `GET /api/public/wrapped/share/:token` | Public, jeton non révoqué |
| `GET /api/public/wrapped/server/:guildId` | Public, seulement si un admin l'a activée |
| `GET /api/admin/wrapped/status?guildId=` | Admin Kotbo |
| `GET /api/admin/wrapped/snapshot?kind=&guildId=&userId=` | Admin Kotbo : snapshot brut, sans recalcul |
| `POST /api/admin/wrapped/generate` | Admin Kotbo : `{ kind, guildId?, userId?, asOf? }`, force même figé |
| `PUT /api/admin/wrapped/lock/:guildId` | Admin Kotbo : `{ open: true \| false \| null }` |
| `DELETE /api/admin/wrapped/guilds/:guildId` | Admin Kotbo : purge les snapshots du serveur |

Réactions : liste blanche de six emojis (`WRAPPED_REACTION_EMOJIS`), slides du Wrapped serveur seulement, une ligne par serveur, slide, emoji et membre dans `wrapped_slide_reactions` (cascade avec le serveur). Les compteurs sortent agrégés, jamais nominatifs. Pour `route`, un serveur sans snapshot serveur est `full` par défaut (il se calcule à l'ouverture).

Toutes les écritures admin sont auditées. Les réponses suivent le socle commun (`send` : ETag, erreurs publiques). Limites : 60 lectures et 20 écritures par minute et par utilisateur, 60 lectures publiques par minute et par IP.

## Vie privée

Aucun contenu de message, uniquement des compteurs. Un Wrapped membre est privé : la route ne lit que la ligne de la session. La lecture publique par jeton retire les complices nommés et la partie staff. Les membres partis ou sans profil n'apparaissent jamais nommément (`displayName` null, la ligne est écartée). Le jeton est un secret de 192 bits, révoquer le supprime. Les snapshots et les réactions sont inclus dans l'export RGPD (`wrappedSnapshot`, `wrappedSlideReaction`) et purgés par `purgeUserWrapped`. L'effacement manuel complet (collectes comprises) passe par `DELETE /api/admin/gdpr/:userId/wrapped`, voir `docs/privacy/rights-procedure.md` ; le texte public est dans `docs/wrapped-confidentialite.md`.

## Décisions prudentes (défauts choisis)

- Les anciens membres du staff ne sont pas couverts (décision produit non tranchée) : les fiches viennent du staff actuel. Ce qui survit à un départ : l'historique de grades (`staff_grade_changes`, par serveur et membre, sans cascade depuis le staff) et les compteurs d'activité ; ni fiche ni bilan d'équipe ne les nomment. Les cascades ne sont pas modifiées. Un effacement manuel du membre retire aussi cet historique.
- « Sanctions annulées en appel » : approximées par les sanctions archivées du modérateur.
- Le MVP du staff est le membre avec le plus de tickets traités (au moins 3 membres du staff), pas d'élection.
- Le vocal par salon n'est pas collecté : `voice.topChannel` vaut toujours `null`.
- Le Wrapped serveur public ne montre pas le podium nominatif.
- Un recalcul admin sur un snapshot figé ne le dégèle pas.
- Les jours (série, calendrier) suivent les clés UTC des cumuls ; les heures et jours de semaine sont convertis dans le fuseau du serveur (`zonedBuckets.ts`).

## Lacunes de données

Certaines stats n'existent que depuis le déploiement des collectes (`WrappedBaseline.takenAt` sert de date) : heures et jours préférés, réactions reçues, XP et pièces gagnés, rôles obtenus, moments forts. Quand elles ne couvrent pas l'année, `meta.since` donne la date de début (`hourly`, `reactionsReceived`, `levels`, `coins`, `roles`, `reactedMessage`, `raid`) ; le front écrit « depuis le … ».

## Déploiement beta (recette)

1. Appliquer les migrations `20270213090000_wrapped_snapshots` et `20270214090000_wrapped_reactions_annonces` sur la base de la recette (la seconde reprend l'annonce stockée provisoirement dans `wrapped_snapshots`, année 202600, puis nettoie ces lignes).
2. Régler `WRAPPED_PUBLIC_FROM` dans le futur (défaut) : seuls les admins Kotbo lisent.
3. Pour un serveur de test, `PUT /api/admin/wrapped/lock/:guildId` avec `{ "open": true }` ; `POST /api/admin/wrapped/generate` pour générer à une date simulée (`asOf`).
4. Après les tests, `DELETE /api/admin/wrapped/guilds/:guildId` puis retirer l'override (`open: null`).
5. Production : ne pas toucher aux deux variables, les défauts sont ceux du produit.
