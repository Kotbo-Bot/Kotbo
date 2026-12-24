# Tickets

Le module Tickets (`tickets`) ouvre, suit et archive les demandes de support d'un
serveur. Il fait partie des modules gratuits (`FREE_MODULES`). Restent réservés à
l'offre payante : l'assistance IA, la copie des transcriptions vers un bucket S3,
l'intégration GitHub et l'API REST (voir [api-tickets.md](api-tickets.md), non
dupliquée ici).

Code : services dans `apps/bot/src/services/features/ticket*.ts`, commandes dans
`apps/bot/src/commands/utility/ticket.ts` et `kb.ts`, routes du dashboard dans
`apps/bot/src/api/routes/dashboard/modules/ticket*.ts`, interface dans
`apps/dashboard/src/pages/Tickets.svelte` et `lib/components/tickets/`, schéma
dans `packages/database/prisma/tickets.prisma` (modèles) et `guild.prisma`
(réglages `ticket*` de `Guild`).

## Modèle de données

Un `Ticket` porte un statut (`TicketStatus`) :

| Statut | Sens |
|---|---|
| `PENDING` | demande déposée, en attente de validation préalable ; aucun salon |
| `QUEUED` | acceptée mais sans salon ni fil, une limite Discord est atteinte ; créée dès qu'une place se libère, dans l'ordre d'arrivée |
| `OPEN`, `CLAIMED` | en cours, sans ou avec responsable |
| `CLOSED` | clos, le salon ou la transcription subsiste |
| `ARCHIVED` | clos puis rangé en lecture seule, désarchivable |
| `REJECTED` | refusé à la validation, aucun salon créé |
| `ORPHANED` | salon supprimé hors du bot, historique perdu |

Le mode d'un ticket est `CHANNEL`, `DM` ou `THREAD`. La source est `DISCORD`,
`WEB` ou `EMAIL`. Autres modèles : `TicketBlacklist`, `TicketMacro`,
`TicketKbArticle`, `TicketTranscriptStorage`, `TicketGithubIntegration`,
`TicketStaffSignature`, `TicketWebMessage`, `TicketSatisfaction`.

## Types et panneaux

Un serveur définit jusqu'à 25 types de ticket (JSON `Guild.ticketTypes`,
nettoyé par `sanitizeTicketType`, partagé entre le dashboard et l'API REST). Un
type porte notamment :

- libellé (80 caractères), description, emoji, couleur et style de bouton ;
- catégorie Discord, mode (`CHANNEL`, `DM`, `THREAD`), anonymat, relais vers un
  serveur du staff ;
- rôles staff, superviseurs, rôles mentionnés, rôles autorisés à ouvrir
  (`openerRoleIds`) ;
- message d'accueil et panneau propres (titre, texte, salon `panelChannelId`) ;
- surcharges tri-états (`null` = suit le serveur) pour `lockUntilClaim` et
  `requireApproval`, et surcharges numériques des quotas.

Le panneau général (`ticketChannelId`, style `BUTTONS` ou `DROPDOWN`, titre,
texte, bouton, couleur) peut afficher la liste des types (`ticketPanelShowTypes`)
et un panneau « Mes anciens tickets » (`ticketHistoryPanelEnabled`) où le membre
retrouve ses transcriptions et demande une réouverture ou la suppression.
La liste des types peut être désactivée et l'avertissement honeypot est
modifiable depuis la configuration.

Autres garde-fous à l'ouverture : liste noire (`TicketBlacklist`, durée ou
définitive), quotas indépendants (tickets ouverts, délai entre deux ouvertures,
fenêtre glissante, charge du staff en mode `OFF`, `WARN` ou `BLOCK` avec rôles
dérogatoires, réouvertures), avertissement d'enregistrement affiché au seul
membre avant création (`ticketRecordingNotice*`).

## Questions d'accueil conditionnelles

Un type peut poser jusqu'à 5 questions (`formCustomFields`) : texte court,
paragraphe, menu (25 choix), boutons radio (5 choix), fichier. Chaque question
peut porter `showIf: { fieldId, equals[] }` : elle n'est posée que si la réponse
donnée plus haut à un menu ou à des boutons figure parmi les valeurs attendues
(`fieldVisible`). Seules les questions de style `SELECT` ou `RADIO` placées
avant peuvent conditionner. Une question sautée n'a pas de réponse : celles qui
en dépendent sont sautées à leur tour. Une condition invalide est ignorée et la
question est alors posée à tous.

## Attribution automatique

Avec `ticketAutoAssignEnabled`, un nouveau ticket (ou un ticket transféré sans
responsable) est confié au membre du staff ayant le moins de tickets `OPEN` ou
`CLAIMED` (`autoAssignTicket`, `pickAssignee`). Sont écartés les bots,
l'auteur du ticket, les membres en absence (module Absences) et ceux déjà au
plafond quand la charge du staff est en mode `BLOCK`. Sans candidat, le ticket
reste libre. Les absents sont aussi exclus des alertes SLA (le rôle prend le
relais) et des relances du staff. Autres réglages de prise en charge :
`ticketAutoClaimOnReply`, `ticketAllowOverclaim`, `ticketOverclaimPermission`
(`ANY`, `SUPERIOR_OR_EQUAL`, `NONE`), `ticketLockUntilClaim` (salon verrouillé
tant que personne n'a pris le ticket).

## Validation préalable

Avec `ticketApprovalEnabled` (ou `requireApproval` sur un type), la demande reste
`PENDING` : une carte part dans `ticketApprovalChannelId` (à défaut le salon de
logs) et le salon n'est créé qu'à l'accord. `ticketApprovalsRequired` fixe le
nombre d'accords distincts, de 1 à 3 (`APPROVALS_MAX`). Les validateurs déjà
passés sont mémorisés dans `Ticket.approvedBy`, un même membre ne vote qu'une
fois. Un refus passe le ticket en `REJECTED` avec son motif. Le plafond de 3 et
la règle d'unicité se vérifient dans `ticketHelpdesk.ts` et `ticketService.ts`.

## Transfert de catégorie

`transferTicket` (partagé par `/ticket move` et le dashboard) change le type d'un
ticket `OPEN` ou `CLAIMED` : le salon change de catégorie, les accès de l'équipe
d'origine sont retirés et ceux de la nouvelle accordés, la prise en charge est
libérée, la nouvelle équipe est mentionnée avec le motif (300 caractères au
plus), l'opération est journalisée (`TRANSFERRED`) puis l'attribution automatique
rejoue. Refusé si le type cible est le type actuel. Un ticket relayé sur le
serveur du staff n'a ni rôles ni catégories à changer côté salon.

## Commandes

`/ticket` (nom localisé `c7_ticket_name`) et sous-commandes. Celles de gestion
sont réservées au staff du ticket.

| Sous-commande | Effet |
|---|---|
| `open` | ouvre un ticket, y compris en MP ; option `serveur` |
| `claim`, `info`, `close`, `reopen`, `delete`, `archive`, `unarchive` | cycle de vie |
| `lock`, `unlock` | verrou anti-suppression (`duree`, `raison`) |
| `rename`, `add`, `remove` | nom du salon, participants (`cible`) |
| `close-request` | demande à l'auteur de confirmer que c'est réglé (`raison`, `delai` : fermeture d'office après 1 à 168 h) ; un message de l'auteur annule la demande |
| `pause`, `resume` | suspendent ou rétablissent relance d'inactivité, rappel au staff et fermeture d'office ; durées `1h`, `6h`, `12h`, `1d`, `3d`, `1w`, `30d`, `indefinite` |
| `note` | note interne, jamais montrée à l'auteur ; sans texte elle s'affiche, `-` l'efface |
| `move` | transfert vers un autre type (`type`, `raison`) |
| `rate` | envoie le sondage de satisfaction à l'auteur |
| `issue` | crée une issue GitHub (offre payante, voir plus bas) |
| `summarize`, `draft`, `translate` | assistance IA (offre payante, voir plus bas) |

`/kb article:<titre>` poste un article de la base de connaissances dans le
salon (autocomplétion réservée au staff). Il incrémente `postedCount`.

Les réponses de la commande restent éphémères et sans mention.

## Base de connaissances

Articles `TicketKbArticle` : titre (100), contenu Markdown Discord (3 500, sans
variables), catégorie, jusqu'à 30 mots-clés, types concernés (vide = tous),
activation, position. Gérés dans l'onglet Macros du dashboard (bibliothèque,
modale d'édition) ou par l'API REST. Gratuite.

- **Suggestion avant ouverture** (`ticketKbSuggestEnabled`) : la mise en
  correspondance est simple et sans IA, un mot-clé du texte du membre vaut 3
  points, un mot du titre de 4 lettres ou plus vaut 1, seuil de 3, 3 articles
  au plus. Le membre peut juger l'article utile (le ticket est évité,
  `resolvedCount`) ou ouvrir quand même.
- Compteurs par article : `suggestedCount`, `resolvedCount`, `postedCount`.

## Assistance IA

Offre payante (refus si le plan est `FREE`), désactivée par défaut, activée par
serveur (`ticketAiEnabled`). Rien n'est jamais envoyé au membre : la réponse
revient en éphémère au staff qui l'a demandée.

- `/ticket summarize` : résumé de huit lignes au plus ; `/ticket draft` :
  brouillon de réponse ; `/ticket translate` : traduction du texte fourni ou du
  dernier message de l'auteur vers une langue proposée.
- Ce qui part chez le fournisseur : le sujet et les 100 derniers messages
  (40 000 caractères au plus), participants remplacés par « Demandeur » et
  « Staff n », mentions effacées. La note interne n'est pas transmise.
- **Clé du serveur** : clé API Anthropic saisie dans le dashboard, chiffrée
  (`ticketAiApiKeyEnc`), jamais renvoyée. Avec elle, le coût est chez le serveur
  (plafond de 300 appels par heure). Sans elle, les appels passent par la clé de
  Kotbo avec un plafond de 30 appels par heure et par serveur (compteur par
  processus, remis à zéro au redémarrage). Une clé devenue illisible n'est jamais
  remplacée en silence par celle de Kotbo.
- **Réponse automatique** (`ticketAiAutoReplyEnabled`) : exige la clé du serveur.
  Le bot ne répond qu'à partir des articles activés (20 au plus) ; sans article
  pertinent, ou pour une plainte, un litige, une sanction ou un paiement, il ne
  dit rien. Tout lien absent des articles utilisés est retiré, aucune mention
  n'est notifiée, le message se déclare généré par IA et propose « Parler à un
  humain ». Une seule réponse par ticket (`aiAutoReplyAt`).

## Transcriptions

Générées à la fermeture ou à la suppression (`transcriptService`), stockées en
base (format JSON, anciennes versions HTML encore lues) et servies par lien
signé (HMAC et expiration, `publicFiles.ts`). Réglages :

- `ticketTranscriptEnd` : `DELETION` (tout le salon jusqu'à la suppression) ou
  `CLOSE` (jusqu'à la dernière fermeture) ;
- `ticketTranscriptSkipClosed` : écarte les messages postés pendant une période
  close puis rouverte (`Ticket.closedSpans`) ;
- `ticketTranscriptDmOpener`, `ticketTranscriptDmStaff` : destinataires du MP.

Les quatre surfaces (bouton, commande, dashboard, archivage) passent par
`ticketTranscriptOptions.ts` pour ne pas diverger.

Dashboard, onglet Transcriptions : recherche dans les messages (au
moins 3 caractères, 300 transcriptions JSON les plus récentes parcourues, 2
messages par résultat), lecteur intégré, bouton « Ouvrir » et « Copier le lien ».

**Stockage S3** (offre payante, section Stockage de la configuration) : copie de
chaque transcription dans un bucket compatible S3 (AWS, R2, B2, MinIO), signature
SigV4 sans dépendance. L'adresse est soumise aux gardes des webhooks sortants
(https, port 443, jamais un réseau interne). La clé secrète est chiffrée. Une
transcription de plus de 25 Mo n'est pas copiée. Une seule tentative, sans file
de reprise ; l'échec se lit dans le dashboard (`lastError`).

## Horaires de support

`ticketSupportHours` : un créneau `{ day, from, to }` par jour (0 = dimanche)
dans le fuseau du serveur ; `to` inférieur ou égal à `from` finit le lendemain.
Hors horaires, `ticketOutOfHoursMode` vaut `NOTICE` (le membre est prévenu, le
ticket s'ouvre) ou `BLOCK` (ouverture refusée). Message propre au serveur dans
`ticketOutOfHoursMessage` (variables `{next}`, `{relative}`), sinon texte par
défaut. Les heures s'affichent en horodatages Discord, dans le fuseau de chaque
membre. Réglable par panneau avec des modèles prêts (support, signalement,
recrutement, boutique).

## Suivi du délai : SLA, inactivité, relance du staff

- **SLA** : `ticketSlaFirstResponseMinutes` et `ticketSlaResolutionHours`. Avec
  `ticketSlaAlertsEnabled`, une alerte part avant l'échéance (au responsable) puis
  à son franchissement (aux superviseurs et rôles mentionnés), une fois par palier
  et par ticket ; `ticketSlaEscalatePriority` monte la priorité d'un cran au
  dépassement.
- **Inactivité du membre** : `ticketInactivityEnabled` envoie
  `ticketInactivityMessage` après `ticketInactivityHours` sans réponse.
  `ticketInactivityCloseEnabled` ferme le ticket `ticketInactivityCloseHours`
  heures après cette relance si l'auteur n'a pas répondu. Un message de l'auteur
  remet les compteurs à zéro.
- **Relance du staff** : `ticketStaffReminderEnabled`, après
  `ticketStaffReminderMinutes` d'attente du membre. Cible `ticketStaffReminderTarget` :
  `TICKET` (dans le ticket), `DASHBOARD` (notification, MP si activé, résumé du
  jour) ou `CHANNEL` (salon choisi, serveur du staff compris). Mentionne le
  responsable, sinon le rôle staff. Compteur `staffReminderCount` pour les
  statistiques.

Une pause (`/ticket pause`) suspend les trois automatismes sur le ticket.

## Import depuis un autre bot

Fenêtre « Importer » du dashboard. La détection (`ticketImportDetect`, pure) lit
nom du salon, catégorie, sujet, permissions et messages (embeds et composants
compris) pour reconnaître un ticket d'un autre bot. Rien n'est créé ni déplacé
sur Discord : le salon existant est rattaché à un ticket Kotbo. La détection est
rejouée côté serveur à l'import, le navigateur ne choisit que les salons
(par lots de 25 à l'analyse, 5 à l'import).

## Intégration GitHub

Offre payante. Section « GitHub » de la configuration : dépôt `proprietaire/depot`,
jeton (`ghp_`, `gho_` ou `github_pat_`, chiffré, jamais renvoyé), étiquettes
(10 au plus), test d'accès. `/ticket issue` (`titre`, `resume`) crée une issue,
une seule par ticket. Le contenu du ticket n'est jamais copié : ni messages, ni
nom ou identifiant du membre ; seuls figurent le résumé écrit par le staff, le
type et le numéro interne.

## Webhooks sortants

Événements `ticket.*` : `created`, `closed`, `claimed`, `unclaimed`, `updated`,
`reopened`, `deleted`, `archived`, `message_created` (identifiants seulement, sur
abonnement explicite), `participant_added`, `participant_removed`, `rated`.
Catalogue, signature et renvois : [outgoing-webhooks.md](outgoing-webhooks.md).
Les webhooks de tickets se gèrent aussi par l'API REST. L'auteur d'un ticket
anonyme est masqué dans les charges.

## Satisfaction

Sondage de notation envoyé à la fermeture, ou à la demande avec `/ticket rate`.
Commentaire facultatif (`ticketSatisfactionCommentEnabled`, question
personnalisable, bouton valable `ticketSatisfactionCommentTimeout` secondes).
Relais de chaque avis dans `ticketSatisfactionLogChannelId`, éventuellement
anonyme. Onglet Satisfaction du dashboard : tendance, tableau par membre du
staff, fil d'avis avec recherche ; suppression d'un avis et demande de
suppression. Les avis sont lisibles par qui voit le salon des avis, sans accès à
la section Tickets.

## Formulaire web et e-mail

Hors Discord (`source` `WEB` ou `EMAIL`) : `ticketWebFormEnabled` ouvre la page
publique `/support/:guildId` (ou `/support/<lien personnalisé>` avec
`ticketWebSlug`, unique), `ticketInboundEmailEnabled` accepte l'e-mail entrant
(adresse et secret dans la configuration). Le demandeur suit son ticket par un
jeton (`/support/track/:token`) et répond depuis la page ; le suivi se retrouve
aussi depuis `/me`. Routes publiques limitées par IP :
`apps/bot/src/api/hono/routes/public/publicTickets.ts`. Liste noire, quotas, rôles
et validation préalable s'appliquent comme sur Discord. Un ticket ouvert depuis
le site communautaire suit le même chemin (`siteTicketService`).

## Dashboard

Page `/tickets`, sept onglets : Tickets (boîte), Performance (Analytics v3),
Satisfaction, Transcriptions, Macros (bibliothèque et base de connaissances),
Liste noire, Configuration.

- **Boîte** : trois colonnes sur ordinateur (file, conversation, fiche du membre
  et propriétés du ticket), vues en pastilles avec compteurs (ouverts, non
  attribués, mes tickets, en attente du staff, hors délai, à valider, fermés,
  tous), recherche, tri, temps réel. Réponse au nom du staff avec signature
  et webhook (`TicketStaffSignature`). Ctrl F cherche dans l'onglet courant.
- **Configuration** : navigation latérale en trois espaces (Fonctionnement,
  Messages, Au-delà) plus l'entrée Types de tickets (édition en modale).
  Fonctionnement : salons et rôles, filtrage, quotas, SLA, inactivité, horaires,
  IA, base de connaissances. Messages : panneau, accueil, avertissement
  d'enregistrement, satisfaction. Au-delà : archivage, stockage S3, GitHub,
  formulaire web et e-mail.
- **Mobile** : quatre sections (Tickets, Stats, Outils, Configuration) au lieu de
  sept onglets, avec second niveau en soulignement (`ticketSections.ts`) ;
  conversation et infos en feuilles plein écran fermables au doigt, balayage pour
  changer d'onglet ou de panneau, vues et recherche en feuille du bas,
  pastilles de statut, de retard et de priorité sur les lignes, réglages en liste
  à plat.

## Restes à faire

Selon `TODO.md` :

- organisations multi-serveurs (équipe et rôles d'organisation, jetons d'API
  d'organisation, statistiques agrégées) : pas commencé, décisions de produit
  ouvertes (propriétaire, application de l'offre, rôle d'organisation) ;
- intégrations Linear et Jira, sur le schéma de GitHub ;
- recherches de comptes Roblox et Steam, qui supposent d'abord de pouvoir lier un
  compte Discord à ces comptes.
