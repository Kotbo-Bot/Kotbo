# MCP : droits des clés et outils de la v10.1

## Droits par module

Une clé MCP garde ses permissions globales tant qu'aucune règle n'existe pour
elle. Dès qu'elle en a une, tout module sans règle lui est fermé. Les règles se
règlent dans la matrice du Centre de gestion, où les clés sont des lignes comme
les rôles.

Le droit demandé par un outil se lit dans son nom (`mcpToolRight`) :

| Préfixe | Droit |
|---|---|
| `get_`, `list_`, `search_`, `read_`, `export_`, `check_`, `analyze_` | `canView` |
| `update_`, `set_`, `save_`, `reorder_` | `canConfigure` |
| `delete_`, `remove_`, `dissolve_`, `void_`, `revoke_`, `cancel_` | `canDelete` |
| le reste | `canModerate` |

Un geste Discord générique est rangé sous un module du noyau, pour les seules
clés qui ont des règles : rôles des membres, vocal et invitations sous
`members`, salons, messages, webhooks et réglages du serveur sous `settings`,
anti-raid sous `raid_protection`, journal sous `activity`, bascule des modules
et matrice sous `modules`. Restent ouverts à toute clé : `get_guide`,
`list_channels`, `list_roles`, `get_server_info` et `request_staff_approval`.
Le rattachement est dans `apps/bot/src/api/mcp/toolModules.ts`.

## Actions soumises à l'accord d'un administrateur

`add_role`, `manage_member_roles`, `create_role` et `update_role_permissions`
refusent d'accorder `Administrator`, `ManageGuild` ou `ManageRoles` sans
`approval_id`. Le refus donne l'`action_name` à passer à
`request_staff_approval` ; l'accord vaut une heure, pour cette action et une
seule fois. Une permission que le membre ou le rôle a déjà ne demande rien.

`promote_staff`, `add_staff_member_to_hierarchy` et `import_staff_role_members`
suivent la même règle : le bot donne ensuite les rôles Discord du grade, de sa
hiérarchie et du staff. Les grades que le membre tient déjà comptent aussi, car
la synchronisation lui en rend les rôles.

Un réglage qui ferait donner un tel rôle par le bot (grade ou hiérarchie staff,
palier de niveau, saison, boutique, anniversaire, RPG, quête, macro de ticket,
réponse automatique, menu d'accueil, automatisation, lot de loterie, menu de rôles,
palier de prestige, vérification de sécurité) est refusé : il se fait
depuis le dashboard. L'API REST des tickets refuse de même la macro.

Une automatisation qui sanctionne, ferme un salon ou touche à un rôle suit les
droits Discord du propriétaire de la clé, comme dans le dashboard. Une clé sans
propriétaire ne peut pas en enregistrer.

Les rôles de la cellule de suivi ne se modifient pas par le MCP, et le salon de
ses alertes reste fermé, fils compris.

## Journal

La ligne du journal porte le nom de la clé utilisée, quoi que l'agent mette dans
`key_name`. Une écriture réussie qui n'a pas sa propre ligne en reçoit une,
« Outil MCP - <nom> », avec les identifiants visés et jamais les textes libres.

## Page Intégrations restreignable

La page Connecter une IA (`/mcp-settings`) correspond à la fonctionnalité
`mcp_integrations` du Centre de gestion. Sans règle, seuls les administrateurs y
accèdent. Un rôle à qui l'on donne « Configurer » peut lire et gérer les clés
sans être administrateur ; la lecture exige aussi ce droit explicite. Une clé
s'arrête quand son propriétaire perd ce droit. Hors administrateur, chacun
n'obtient l'URL directe que de ses propres clés.

## Anti-raid

- `get_antiraid_config` (permission `READ_MODERATION`) : détection de vague
  d'arrivées, action, durée du verrou, comptes trop récents, rôles rendus au
  retour, filtre anti-arnaque.
- `update_antiraid_config` (permission `WRITE_MEMBERS`) : seuls les champs
  fournis changent. Les bornes sont celles du dashboard.

| Champ | Valeurs |
|---|---|
| `action` | `LOCK`, `CAPTCHA`, `KICK` |
| `join_threshold` | 2 à 500 arrivées |
| `join_window_seconds` | 5 à 3 600 |
| `auto_disable_minutes` | 1 à 10 080 |
| `account_age_action` | `ALERT`, `KICK`, `BAN`, `JAIL`, `TEMPBAN` |
| `scam_filter_action` | `DELETE`, `DELETE_AND_WARN`, `DELETE_AND_TIMEOUT`, `DELETE_AND_BAN` |

L'état du raid mode (actif ou non) se lit mais ne se modifie pas par ces outils.

## Rôles : dégradé, holographique, icône

`create_role` et `update_role` acceptent :

- `gradient_end_color` : couleur d'arrivée, combinée à `color` (départ).
  Serveur boost niveau 3.
- `holographic` : style holographique, qui remplace les couleurs. Serveur boost
  niveau 3.
- `icon_url` : URL `https` publique d'une image (256 Ko au plus). Serveur boost niveau 2.
- `unicode_emoji` : emoji Unicode, alternative à `icon_url`.

## Giveaways

`create_giveaway` et `update_giveaway` acceptent les conditions de participation
et l'événement Discord (voir [`giveaways-conditions.md`](./giveaways-conditions.md)).

## Outils adossés au dashboard

Ces modules passent par les routes du dashboard, appelées en interne au nom du
propriétaire de la clé (`apps/bot/src/api/mcp/dashboardRoutes.ts`). Bornes, états,
droits et journal sont donc ceux de la page du module, et le propriétaire ne fait
rien par le MCP qu'il ne pourrait faire dans le dashboard. Une clé sans
propriétaire y est refusée.

| Module | Fichier de `tools/` | Lecture / écriture |
|---|---|---|
| Loterie | `lotteries.ts` | `READ_COMMUNITY` / `WRITE_COMMUNITY` |
| Tournois | `tournaments.ts` | idem |
| Rôles par réaction | `reaction-roles.ts` | idem |
| Confessions | `confessions.ts` | idem |
| Drops | `drops.ts` | idem |
| Salons fun | `fun-channels.ts` | idem |
| L'Archipel | `archipelago.ts` | idem |
| Prestige | `prestige.ts` | idem |
| Campagnes | `campaigns.ts` | idem |
| Actualités | `news.ts` | idem |
| Réseaux sociaux | `social-follows.ts` | idem |
| Rappel de bump | `bump.ts` | `READ_COMMUNITY`, lecture seule, sans passer par une route |
| Listes de suivi | `doing-lists.ts` | `READ_STAFF` / `WRITE_MEMBERS` |
| Tutorat | `tutoring.ts` | idem |
| Logs | `server-logs.ts` | `READ_MODERATION` / `WRITE_MEMBERS` |
| Vérification de sécurité | `security-verification.ts` | idem |

Restent dans le dashboard :

- confessions : l'auteur, les révélations et l'affichage des auteurs au staff ;
- tournois : les codes d'équipe ;
- campagnes : l'envoi vers d'autres serveurs ;
- tutorat : la validation d'un objectif et la décision finale, qui peuvent donner
  des rôles et des accès ;
- logs : la recherche dans le texte des messages, qui couvre des salons privés ;
- vérification : la conservation de l'adresse IP et de l'appareil ;
- prestige : l'échelle des paliers, la création des rôles en série et l'érosion.

## Mode compact

Ajouter `?mode=compact` à l'URL du serveur MCP (URL standard ou directe) :
`https://…/api/mcp/<guildId>?mode=compact`.

`tools/list` ne renvoie alors que trois outils au lieu de la liste complète :

- `search_tools` : cherche un outil par mots-clés et donne ses arguments.
- `call_tool` : lance un outil trouvé.
- `batch_call` : en lance jusqu'à 20 à la suite, arrêt au premier échec.

Permissions, modules et droits de la clé s'appliquent comme en appel direct, et
chaque appel d'un lot compte dans le plafond de 100 par minute. En contrepartie,
le client voit `call_tool` et non le nom de l'outil visé : ses confirmations
avant une action destructrice sont moins précises.
