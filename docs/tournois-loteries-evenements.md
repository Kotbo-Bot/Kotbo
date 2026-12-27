# Tournois, loteries et événements

Trois modules de la communauté, organisés par le staff : **Tournois** (module
`tournaments`), **Loterie** (module `lottery`) et **Événements** (types `QUIZ`,
`CTF`, `CUSTOM`, `TOURNAMENT`, `ADVENT`, `EGG_HUNT`). Les modèles Prisma sont
dans `packages/database/prisma/` (`tournaments.prisma`, `lottery.prisma`,
`events.prisma`), les règles pures dans `packages/shared/src/` (`tournaments/`,
`lottery/`, `customEvents/`, `seasonalEvents/`), la logique serveur dans
`apps/bot/src/services/features/`.

## Tournois

À ne pas confondre avec le « Tournoi rapide » du module Événements
(`EventTournamentMatch`), qui reste un format simple rattaché à un événement.

### Cycle de vie

`Tournament.status` : `DRAFT` (rien de public), `REGISTRATION` (message posé,
inscriptions par bouton), `RUNNING` (têtes de série figées, résultats saisis, le
tableau avance seul), `FINISHED`, `CANCELLED`. Corriger un résultat peut faire
repasser un tournoi terminé en cours. Le dashboard expose `publish`, `start`,
`reopen` et `cancel`.

### Formats et phases en briques

Un tournoi est une suite de phases (8 au plus, 256 participants au plus), lues
par `readTournamentPhases`. Chaque phase a un format (`TOURNAMENT_PHASE_KINDS`) :

| Format | Principe |
|---|---|
| `SINGLE` | élimination directe, finale au BO distinct, petite finale facultative |
| `DOUBLE` | double élimination, avec ou sans reset de la grande finale |
| `GROUPS` | poules, aller simple ou aller-retour (`legs`) |
| `SWISS` | ronde suisse, nombre de rondes réglable (0 = automatique) |
| `POINTS` | salons de joueurs, plusieurs manches, points par place |
| `HEATS` | tours de salons, les `keep` premiers de chaque salon passent |

Chaque phase puise ses joueurs dans une tranche (`source`) : tous les inscrits,
ou les places `first` à `last` du classement d'une phase plus haute. Le schéma
ne boucle jamais, et plusieurs phases peuvent puiser dans la même (tableau Or,
tableau Argent, consolante). Les formats prêts à l'emploi (`presets.ts`) sont :
élimination simple, double, poules + tableau, suisse + tableau, points, manches
éliminatoires, Or/Argent et consolante. Ils sont réglés selon le nombre de
joueurs, restent modifiables, et le dashboard reconnaît encore le format tant
que la forme des phases ne change pas.

Les affiches du premier tour peuvent être choisies à la main (`layout`). Une
fois le tournoi lancé, seuls le nom des phases et ces affiches bougent.

### Studio d'édition

La page du dashboard (`/tournaments`) édite dans la page, sans modale, un
tournoi en mode simple (format, joueurs, résumé) ou en mode avancé (phases en
briques, canevas du schéma). L'aperçu utilise des joueurs fictifs (64 au plus).
Le studio propose des corrections quand le réglage ne tient pas, et une aide au
choix du format.

### Participants, équipes, forfait

- Inscription par bouton, limitée par `maxEntrants` (0 = sans limite) et par
  `requiredRoleIds`. Le staff ajoute des membres ou des noms libres, en liste
  collée (`entrants/bulk`), et réordonne les têtes de série par glisser-déposer.
- Liste d'attente (`TournamentWaiter`) quand le tournoi est complet : une place
  libérée avant le lancement revient au premier, prévenu en message privé.
- Équipes : `teamSize` joueurs au plus (10 maximum, 1 = individuel). Le
  capitaine crée l'équipe sur Discord (`TournamentTeam`), les joueurs la
  rejoignent avec un code de 6 caractères. Le plus ancien membre est capitaine ;
  s'il part, le suivant le remplace.
- Forfait (`TournamentEntrant.withdrawnAt`) : déclaré ou annulé par le staff,
  les adversaires gagnent les matchs restants.

### Tirage en direct

`drawStartsAt` et `drawStepMs` : l'ordre est déjà figé dans les têtes de série,
l'heure dit seule combien de noms sont sortis. Le tirage est suivi nom par nom
sur la page publique et dans un message Discord (`drawMessageId`).

### Résultats

- Dashboard : saisie par match, effacement, heure et lieu par match
  (`TournamentMatchSlot`), onglet « À jouer ».
- Historique (`TournamentResultChange`) : une ligne par saisie, correction ou
  effacement, avec annulation de la dernière.
- Depuis Discord : **Saisir un résultat**, dans le menu « ... » du message, ouvre,
  pour le seul staff qui clique, la liste des matchs à jouer. Un duel se règle
  d'un bouton par score possible ; une manche à points se classe pas à pas.
  Peuvent saisir : qui gère le serveur et les rôles de `resultRoleIds`
  (réglage par tournoi, modifiable en cours).
- Un résultat n'est retenu que si les participants enregistrés sont toujours
  ceux du match : corriger en amont rend la suite caduque sans cascade.
- Tournoi de votes : `voteMinutes` > 0, le bot poste un vote à boutons par
  match (`votesAtOnce` en parallèle), dépouille à l'heure dite ; égalité au
  tirage au sort, le staff peut toujours saisir le résultat.
- Pronostics : **Ouvrir des pronostics**, dans le même menu, crée un pari libre du
  module Paris par match (`TournamentBet`), tranché au premier résultat,
  remboursé si le tournoi est annulé, rouvert ou supprimé.
- Bouton **Mon match** : adversaire, numéro du match et suite, en réponse privée.

### Surfaces publiques

- Page publique en direct : `/:serverId/brackets/:tournamentId`, alimentée par
  `GET /api/public/guilds/:guildId/brackets/:tournamentId` (tableau tour par
  tour sur téléphone, suivi d'un joueur, tirage en direct). Le tournoi rapide
  d'un événement reste sur `/:serverId/tournaments/:eventId`.
- Message Discord tenu à jour, avec l'image du tableau jointe.
- Espace membre `/me` : parcours du membre dans ses tournois.
- Bloc **Tournoi** des sites `/s/` : état, matchs à jouer ou podium. Sans
  tournoi choisi, il suit le plus récent en cours, sinon le dernier terminé,
  sinon celui dont les inscriptions sont ouvertes. Noms seulement, jamais
  d'identifiant Discord ; ni brouillon ni annulé.
- Planning : un début prévu facultatif (`scheduledAt`) place le tournoi dans le
  calendrier, puis sa vraie période une fois lancé.
- Événement Discord planifié créé à la publication (voir plus bas).
- Workflows : déclencheurs « tournoi lancé », « match joué » (premier résultat
  seulement) et « tournoi terminé ». Le champion n'est annoncé qu'une fois
  (`announcedChampionId`).
- Export RGPD : inscriptions, attente et votes en cours.

### API du dashboard

Base `/api/dashboard/guilds/:guildId/tournaments` : lecture pour le staff,
écritures réservées à `canManageSettings`. Routes : `GET`/`POST` de la liste,
`GET`/`PATCH`/`DELETE` d'un tournoi, `publish`, `start`, `reopen`, `cancel`,
`entrants` (+ `bulk`, `order`, `:entrantId`, `withdrawn`, `members`), résultat et
`schedule` par `:phase/:stage/:round/:position`, `history` et
`history/:changeId/undo`. Un tournoi se duplique depuis le dashboard.

## Loteries

Organisées par le staff depuis le dashboard (`/lotteries`, API
`/api/dashboard/guilds/:guildId/lotteries`). Modèles : `Lottery`,
`LotteryEntry`, `LotteryPurchase`, `LotteryWinner`.

### Cycle de vie

`DRAFT` (tout se modifie), `OPEN`, `DRAWN`, `CANCELLED`. Une fois ouverte,
offres, lots, salon et plafonds sont figés, car des membres ont payé en les
lisant. Titre, description, échéance et apparence restent modifiables. Pour
publier : un salon, une offre, un lot, une échéance suffisamment lointaine
(`LOTTERY_PUBLISH_BLOCKERS`). Échéance de 5 minutes à 90 jours, 7 jours par
défaut. Une loterie se duplique.

### Offres et lots

Jusqu'à 5 offres. Une ou deux ont chacune leur bouton sous le message ; au-delà,
**Prendre des tickets** les propose en réponse privée. **Mes tickets** passe dans le
menu « ... » quand deux offres occupent déjà les boutons. Offres possibles :

- `COINS` : des pièces contre des tickets ;
- `ITEM` : un objet contre des tickets ;
- `FREE` : gratuite, une fois par membre, une seule offre de ce type ;
- `CUSTOM` : billet payé hors Discord, décrit en texte libre. Le membre fait
  une demande, posée dans le salon `requestChannelId` avec boutons pour
  l'accepter ou la refuser (`PENDING`, `PAID`, `REJECTED`). Les demandes
  restées en attente au tirage ou à l'annulation sont refusées.

Jusqu'à 10 lots, par rang : `COINS`, `ITEM`, `ROLE`, ou `CUSTOM` (lot libre que
le staff marque lui-même remis, `winners/:winnerId/delivered`).

Limites : tickets par membre (`maxTicketsPerMember`, 0 = illimité), plafond de
toute la loterie (`maxTickets`, nul = illimité), rôles requis. L'achat
s'incrémente dans une transaction conditionnée à l'état ouvert : aucun achat ne
passe après le tirage.

### Apparence

`appearance` : couleur de l'embed, image, bouton « Mes tickets ». Chaque offre
a son bouton (texte, emoji, style). Un volet latéral du dashboard propose un
aperçu Discord. L'image sert de couverture à l'événement Discord.

### Tirage

Au tirage, le bot choisit un gagnant par rang et remet les lots :

- les participants partis du serveur sont écartés (le lot irait à un absent) ;
- pièces et objets sont remis dans la transaction qui pose `paidAt` ;
- un rôle passe par Discord : un refus laisse le lot en attente, repris
  jusqu'à `LOTTERY_PAYOUT_MAX_ATTEMPTS` (5), relançable par `retry-prizes` ;
- motifs d'échec : `member_left`, `role_blocked`, `item_gone`, `error` ;
- `winners/:winnerId/reroll` retire un nouveau gagnant pour un seul rang : les
  gagnants remplacés (`replacedUserIds`) n'y reviennent pas ;
- l'annonce joint une roue animée (`wheelAnimation`).

Une annulation rembourse ce qui a été payé (`LotteryPurchase.refundedAt`).

### Historique, participants et statistiques

- Cartes avec temps restant, demandes en attente et remplissage du plafond.
- Historique compact et fiche d'un participant (`members/:userId`).
- Onglet Bilan (`/overview`) et statistiques d'une loterie (`/:lotteryId/stats`),
  réservés aux administrateurs et en lecture seule : moments de vente, offres,
  acheteurs, recettes.
- Page publique : `/:serverId/lotteries` et `/:serverId/lotteries/:lotteryId`
  (`GET /api/public/guilds/:guildId/lotteries[/:lotteryId]`), loteries ouvertes
  et vingt dernières tirées.
- Planning : la loterie apparaît à son tirage, réel ou prévu.
- Export RGPD : achats et lots de loterie inclus.

## Événements Discord planifiés (tournois et loteries)

Une loterie publiée crée un événement planifié à l'heure du tirage, un tournoi
publié à son début prévu (module commun `mirrorEvent`, repris par les
giveaways). L'événement suit les changements de texte et de date, passe en
direct au lancement du tournoi (prolongé chaque heure, jusqu'à 48 h sans
activité), et disparaît au tirage, à la fin, à l'annulation ou à la
suppression. Discord exige la permission « Créer des événements » : le
dashboard avertit si le bot ne l'a pas. Le nombre de membres intéressés est
affiché, et le planning n'affiche pas l'événement Discord en double.

## Événements

Page `/events`, un événement par type, cycle brouillon, publié, en cours,
terminé, annulé.

### Événements personnalisés

- Inscription avec formulaire lié facultatif, **désinscription** possible.
- **Places** limitées (`maxEntries`, 1000 au plus, 0 = illimité), contrôlées
  sous verrou ; équipes jusqu'à 10 personnes (`teamSize`).
- **Rappel** envoyé aux inscrits dans le salon d'annonce, 15 min, 30 min, 1 h,
  3 h ou 24 h avant le début (`reminderMinutes`). Il est renvoyé si la date change.
- Déclencheur de publication : nombre de membres ou date. Une publication
  planifiée en échec est réessayée pendant dix minutes.
- L'annonce et l'événement Discord suivent les modifications, la fin et la
  suppression, depuis le dashboard comme par MCP. Republier remplace l'annonce.
- MCP : `create_custom_event`, `update_custom_event`, `update_event_status`,
  `delete_event`, `get_events` (places et rappel réglables).

### Calendrier de l'avent et chasse aux œufs

Deux types saisonniers (`ADVENT`, `EGG_HUNT`), réglés dans `Event.config` et
validés par `packages/shared/src/seasonalEvents/policy.ts`.

- **Avent** : une case par jour (1 à 31) dans le fuseau du serveur, à partir de
  `startDate`. Gain en pièces ou en XP, grosse surprise sur la dernière case,
  message du jour facultatif, rôle de fin pour qui ouvre tout. Une case ne se
  paie qu'une fois (`EventAdventOpening`, unique par événement, membre et jour).
- **Chasse aux œufs** : 1 à 96 œufs par jour posés au hasard dans 10 salons au
  plus, entre `startAt` et `endAt`. Un œuf non trouvé s'envole après 5 à 1440
  minutes. Option d'œufs dorés (chance en %, multiplicateur), objectif d'œufs
  pour un rôle de fin. Le premier clic prend l'œuf par une écriture
  conditionnelle : deux clics simultanés n'ont qu'un gagnant (`EventEgg`).
- Classement en cases ouvertes ou en œufs trouvés, dans le pilotage de l'événement.
- Habillage saisonnier discret du dashboard (neige, œufs, citrouilles),
  désactivable dans les préférences et coupé si les animations le sont.

### Twitch

À la fin d'un live, l'annonce passe en « Live terminé » avec la durée et le lien
de la chaîne, cinq minutes après la coupure. Une panne de l'API Helix ne
réannonce plus un live déjà annoncé.

## Planning

Le calendrier du dashboard (`/planning`) rassemble événements, tournois (au
début prévu, puis sur leur vraie période) et tirages de loterie. Chaque calque
suit les droits de sa page. Vues semaine, équipe et liste, version mobile
dédiée, sondages de date, rappels personnels, export des événements du mois
en image.

## Limites connues

- Les déclencheurs de workflows Loterie et Événements existent mais ne sont pas
  détaillés ici.
- Le tournoi rapide des Événements n'a pas les formats du module Tournois.
