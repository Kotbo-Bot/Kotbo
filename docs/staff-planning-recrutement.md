# Staff, planning, recrutement et tutorat

L'équipe d'un serveur vit dans le module Staff : grades, pôles, annuaire,
absences, planning, recrutement, tutorat et listes de suivi. Les données sont
dans `packages/database/prisma` (`staff.prisma`, `staff-tools.prisma`,
`planning.prisma`, `recruitment.prisma`, `tutoring.prisma`,
`doing-lists.prisma`, `convocations.prisma`, `staff-server.prisma`), les
services dans `apps/bot/src/services/staff/` et les routes dans
`apps/bot/src/api/routes/dashboard/` (dont `leadership/`).

## Grades, pôles et habilitations

### Grades (`StaffRole`)

Un grade a un nom, un rôle Discord facultatif, une couleur et un `sortOrder`.
Les grades sont rangés du plus haut au plus bas : **`sortOrder` 0 est le plus
haut grade**. Les panneaux de liste du staff et la règle des destinataires
d'absence suivent cet ordre. Supprimer un grade ne renumérote pas les autres.
`isResponsable` marque le grade au sommet de sa hiérarchie.

Un membre (`StaffMember`) a un grade principal et peut tenir un grade dans
plusieurs pôles (`StaffMemberHierarchyGrade`, un seul par pôle). Un cumul garde
tous ses rôles Discord à la resynchronisation. Une fiche peut être suspendue :
elle reste dans l'annuaire avec son historique mais perd ses rôles staff
jusqu'à la réintégration.

### Pôles et sous-pôles (`StaffHierarchy`)

Un pôle porte un nom, une couleur, une icône (les emojis personnalisés
s'affichent en image), un `sortOrder` et un `parentHierarchyId` : un pôle sans
parent est une racine, un pôle avec parent est un sous-pôle, sur autant de
niveaux que voulu. Trois rôles Discord sont possibles :

- `discordRoleId` : le rôle du responsable ;
- `poleRoleId` : rôle commun à tout le pôle, attribué et retiré
  automatiquement aux membres actifs (retiré aussi à la suppression du pôle ou
  au changement de hiérarchie) ;
- `separatorRoleId` : rôle séparateur posé au-dessus des grades du pôle. Avec
  un style (`separatorStyle`), Kotbo le crée et le nomme ; sans style, c'est un
  rôle existant choisi par l'admin et jamais renommé.

Les calculs de rôles sont purs (`staffGradeRoles.ts`, `planStaffRoles`).

### Responsable de pôle

`responsableUserId` désigne le responsable d'un pôle. Un responsable ne gère
que son pôle et ses sous-pôles : les écritures `/staff/...` hors de ce
périmètre sont refusées (`poleScope.ts`, `managedPoleIds` dans
`@kotbo/shared`). Les administrateurs ne passent pas par cette garde, et une
personne qui ne dirige aucun pôle n'est pas cloisonnée.

### Pôles hors staff

`StaffHierarchy.isStaff = false` crée un pôle de bénévoles ou d'adhérents. Ses
membres figurent dans l'annuaire avec un badge « Hors staff » mais n'ont ni
rôle staff, ni rôle d'essai, ni accès dashboard, ni immunité. Un membre déjà
staff recruté dans un tel pôle garde son grade principal. Un pôle hors staff
demande un grade propre : sans grade, le recrutement est refusé.

**Garde `staffOnly`** : toute lecture de `staffMember` qui accorde un droit
doit étaler `await staffOnly(guildId)` dans son `where`
(`staffScope.ts`). Est staff celui dont le grade principal n'est pas dans un
pôle hors staff, ou qui a au moins un grade dans un pôle staff. Oublier cette
garde ouvre des droits aux bénévoles.

### Habilitations

Niveaux définis par serveur (`StaffClearanceLevel` : nom, couleur, `rank`, plus
grand = plus élevé). **Purement informatif** : aucun accès du bot ni du
dashboard n'en dépend. Un membre a une habilitation générale et une par pôle
(`poleClearances`) ; un grade peut aussi en accorder une à qui le porte dans sa
pôle. La fiche affiche la liste courte. Routes : `/staff/clearance-levels` et
`/staff/:id/clearances`.

### Organigramme en canvas libre

`StaffOrgCanvas` (un par serveur) stocke positions des cartes de pôles, cadres
et traits (`staffOrgCanvasService.ts`). Tout ce qui vient du dashboard est
reconstruit champ par champ (bornes : 300 cartes, 60 cadres, 400 traits,
coordonnées à ±20 000). Les traits ont trois styles : `solid`, `dashed`,
`ochre`. Seuls les traits pleins « liés » pilotent aussi
`parentHierarchyId` ; le reste est visuel. Routes : `GET`/`PUT /staff/org-canvas`.

### Panneaux staff

- **Liste du staff par grade** (`StaffListPanel`) : message Discord
  « ## grade » puis « - @membre », du grade le plus haut au plus bas,
  restreignable à une hiérarchie, sans les membres suspendus. Un balayage
  périodique re-rend les panneaux et n'édite le message que si son contenu a
  changé (`renderHash`).
- **`/staff-panel`** (permission Gérer le serveur) : `roles` (boutons pour
  prendre ou retirer jusqu'à 5 rôles en libre-service), `duty` (boutons
  En service / Hors service) et `commands` (rappel des commandes de
  modération). Un rôle libre-service ne doit pas être géré par une
  intégration, être au-dessus du bot ni porter de permission sensible.
- **`/duty`** (`/service`) : `start`, `end`, `list` et `role` (rôle « En
  service », `Guild.onDutyRoleId`).

## Serveur staff lié

`StaffServerLink` relie un serveur principal à un serveur staff dédié, avec un
mode de synchronisation `MAIN_TO_STAFF`, `STAFF_TO_MAIN` ou `BIDIRECTIONAL` et,
au choix, une seule hiérarchie. La correspondance des rôles est dans
`StaffServerRoleMapping` (auto-configurée à la création, puis synchro
complète). Seul un admin du serveur staff peut créer le lien ; un lien à
l'envers est refusé.

- **Les données d'équipe restent sur le principal.** Les pages et commandes
  d'équipe lancées depuis le serveur staff (absences, démission, évaluations,
  réunions, etc.) lisent et écrivent le serveur principal
  (`teamGuild.ts`, `resolveTeamGuildId`). Être admin du serveur staff ne donne
  aucun droit sur les données du principal.
- **Offre héritée.** Le serveur staff est sous l'abonnement du principal : il
  prend son offre (`plan`), qui est resynchronisée à chaque changement d'offre
  du principal. Sans lien actif, il retombe en `FREE`.
- **Salons de notification sur le serveur staff** : miroir des alertes de
  modération, rapports de sanction, rapports internes, nouvelles candidatures,
  alerte de départ, et rapport de la nuit.
- **Rapports internes copiés.** Un rapport interne sur la fiche staff
  (catégorie `NOTE`, `PRAISE`, `WARNING` ou `FOLLOWUP`) est recopié dans le
  salon dédié du serveur staff. Une simple note sans titre reste privée.
- **Rapport de la nuit** : un embed posté chaque matin dans le salon de logs du
  serveur staff, seulement s'il s'est passé quelque chose ou qu'une décision
  attend.
- **Recrutement** : les salons d'entretien peuvent être créés sur le serveur
  staff, et une invitation vers ce serveur peut partir au premier rôle staff.
- Le serveur staff est accessible depuis le domaine personnalisé du serveur
  principal (voir [`domaines-perso.md`](./domaines-perso.md)).

## Absences

Une absence (`StaffAbsence`) a un type, une période (ou indéterminée, à
confirmer explicitement) et un motif. Statuts : `PENDING`, `ACKNOWLEDGED`,
`APPROVED`, `REJECTED`, `CANCELED`, `ENDED`.

- **Validation facultative** : réglage `requireApproval` (route
  `PUT /absences/approval`). Sans validation, l'absence naît acceptée.
- **Destinataires** (`absenceSuperiors.ts`) : son tuteur en cours, le
  fondateur du serveur (même hors staff), puis les staffs de **grade égal ou
  supérieur** (`sortOrder` inférieur ou égal, 0 étant le plus haut). Un staff
  en période de test ne valide pas d'absence. Si le grade du demandeur est
  inconnu, tout le staff est proposé. Même règle côté liste et côté validation.
- **Qui décide** : le supérieur choisi (uniquement `APPROVED` ou `REJECTED`),
  ou quiconque a « Modérer » ou « Configurer » sur Absences. Un double clic ne
  crée pas deux absences.
- **Workflows** : transitions « validée » et « terminée » en déclencheurs
  (`absenceStatus.ts`, `absenceTransitions.ts`).
- **Lien iCal** : abonnement privé signé, révocable (`icalTokenVersion`) et sans
  motif d'absence (`planningIcal.ts`).

## Planning

Page `Planning.svelte` et composants `lib/components/planning/`. Le planning
rassemble réunions, appels, tâches, absences, plus des éléments en lecture
seule du serveur (événements Discord, fins de giveaways, tournois, tirages de
loteries, boosts d'XP, publications et tâches planifiées, fins de tutorat et
de sanction, rappels : `planningExtrasService.ts`).

- **Vues** : grille semaine (fantômes pour les absences à valider, voies, bande
  « journée entière »), frise d'équipe d'une journée, liste de la semaine,
  volet « à poser et à valider », glisser-déposer au pointeur entre grilles et
  volet. Une version mobile dédiée propose jour, équipe et liste, avec appui
  long et feuille de partage.
- **Bandeau de la prochaine réunion** (14 jours) : réponse présent/absent et
  rappel au choix (15 min, 1 h, 3 h, 1 jour, ou 15 min avant ; jamais après le
  début).
- **Actions différées annulables** (`deferred.svelte.ts`) : l'effet se voit
  tout de suite, l'écriture ne part qu'à la fin d'un décompte de 3 à 5 s avec
  un bouton Annuler. Une seule action en attente : la précédente part avant que
  la suivante s'applique.
- **Sondages de date** (`DatePoll`, `datePollService.ts`) : de 2 à 20
  créneaux futurs, durée de 15 à 480 min, invités notifiés. Chaque votant
  répond « dispo » ou « si besoin » ; un « dispo » vaut deux « si besoin » au
  score. La clôture (créateur ou gestionnaire) crée la réunion ou l'appel au
  créneau choisi, avec les votants disponibles pour invités ; si la création
  échoue, le sondage se rouvre.
- **Rappels** (`StaffReminder`, `reminderService.ts`) : personnels, posés depuis
  le calendrier ou liés à une tâche, un appel ou une réunion. Envoyés chaque
  minute, dans un salon choisi ou, à défaut ou en cas d'échec, par notification
  (MP + dashboard). Chaque envoi est dédupliqué (`deliverOnce`).
  Répétition au choix (`repeat` : chaque jour, semaine ou mois) : `targetTime`
  passe à l'échéance suivante à chaque envoi, à la même heure locale que la
  première (`repeatFrom`, `reminderRepeat.ts`). Trois boutons reportent le
  rappel reçu de 10 min, 1 h ou 1 jour.
- **MP d'appel** : quand un appel commence, son créateur et ses invités
  reçoivent une notification (`planning.call_started`), une seule fois
  (`startNotifiedAt`, remis à zéro si la date change) et pas plus de 10 minutes
  après l'heure.
- **Qui planifie les appels** : `CallPermissionConfig` (tout le monde, ou une
  liste de rôles et de membres).
- **Export image** : l'affiche mensuelle des évènements est générée en SVG
  autonome (aucun script, aucune ressource externe), personnalisable (bannière,
  titre, CSS), exportée en PNG. La fenêtre de partage propose aussi
  l'abonnement d'agenda (Google, Apple, Outlook), un récap à copier et l'export.
- Les pages ouvertes se rechargent quand le planning change.

## Recrutement

Une candidature (`RecruitmentCandidature`) arrive par un formulaire
personnalisé marqué recrutement, ou par webhook. Statuts : `PENDING`, `ORAL`,
`APPROVED`, `REJECTED`, `AUTO_REJECTED`.

### Auto-refus

Réglable depuis le dashboard (`Guild.recruitmentAutoReject`). Valeurs par
défaut : activé, âge minimum 16, micro obligatoire, longueur minimale des
réponses ouvertes 200 (0 désactive la règle). Les questions d'expérience de
modération sont dispensées de longueur minimale. Un refus automatique ne
notifie pas les managers.

### Parcours par formulaire

`CustomForm.recruitmentFlow` (type `RecruitmentFlow` de
`@kotbo/shared/recruitmentFlow`) :

- `steps` : jusqu'à 10 étapes `{ name, ticket }` entre la candidature et
  l'acceptation. `ticket: true` ouvre un ticket avec le candidat en arrivant à
  l'étape (un seul par candidature). Vide : accepter recrute directement. Sans
  parcours, l'unique étape est « Entretien oral » avec ticket ;
- `grade` : grade donné à l'acceptation, par défaut le plus bas du pôle du
  formulaire ;
- `testingDays` : période d'essai en jours (0 à 365). `null` vaut 14 jours dans
  un pôle staff et aucune hors staff.

Valider une étape fait avancer `stepIndex` et notifie le candidat ; un échec
refuse la candidature (nouvelle candidature possible un mois plus tard). La
dernière étape validée recrute : fiche dans l'annuaire, grade dans le pôle du
formulaire, période d'essai (`TestingPeriod`), rôles Discord (grade, rôle de
pôle, et pour un pôle staff les rôles de base et d'essai ; le rôle « ancien
staff » est retiré). Pôle hors staff : ni rôle staff ni essai par défaut. Un
formulaire relié au recrutement le réactive.

### Postes ouverts et panneaux

Un formulaire peut se fermer seul à X candidatures en attente ou à X recrues
(`maxPendingCandidatures`, `maxAcceptedCandidatures`, mode `RESET` ou `TOTAL`)
et se rouvrir quand la cause disparaît. Une fermeture manuelle n'est jamais
annulée par le bot. Un panneau Discord « statut des recrutements »
(`RecruitmentPanel`) liste les postes ouverts et fermés, avec un bouton
Postuler (20 au plus), re-rendu à chaque changement.

Lecture côté MCP : `get_recruitment_candidatures` et
`get_recruitment_candidature`. Le jeton MCP n'est pas accepté sur la route des
candidatures. Les workflows ont des déclencheurs de recrutement
(`recruitment:hired` et refus).

## Tutorat

Un tutorat est une période de test (`TestingPeriod`) : tutoré, tuteur
(`isTutor`), pôle et grade visés, durée prévue. Réglages (`TutoringConfig`) :
intervalle des points d'étape (14 j), rappel (2 j avant), durée minimale avant
validation (14 j), affichage de l'activité vocale et des absences.

- **Rôles** : `manager` (admin ou droit de gérer le tutorat), `mentor`,
  `apprentice` ; l'accueil et la fiche s'adaptent. Un tutorat qui ne concerne
  pas la personne lui est refusé. Seuls tuteur et responsables valident les
  objectifs, font les points d'étape et concluent ; le carnet de bord est tenu
  par le tutoré.
- **Objectifs** (`TutoringItem`) : communs, propres à un pôle ou à un grade.
  États `UNCHECKED`, `KNOWN`, `ACQUIRED`. Valider un objectif en `ACQUIRED`
  attribue ses rôles Discord (`grantRoleIds`) et le journalise.
- **Missions en liste de suivi** : « missions-board » crée une liste dédiée au
  tutorat (étapes À faire, En cours, Terminé), dont les cartes sont attribuées
  au tutoré et apparaissent dans son planning.
- **Décision** : `PASSED` ou `FAILED`. Valider avant la durée minimale exige
  `force` et un administrateur. À la validation, les modules choisis à la
  création (`unlockFeatureKeys`) sont débloqués pour le tutoré
  (`DashboardFeatureUserAccess`, source `TUTORING`) ; un manager peut les
  retirer (`DELETE /periods/:id/grants`).
- Rappels de points d'étape en retard ou à venir envoyés au tuteur.

## Listes de suivi

Tableaux façon Trello/Jira (`DoingList`, `routes/dashboard/doingLists.ts`) :

- **Liste** : nom, clé de 2 à 10 caractères (`BOUT`, `S3`), unique sur le
  serveur ; les cartes se référencent `BOUT-12` et un numéro n'est jamais
  réattribué. 50 listes par serveur au plus.
- **Étapes** : 20 au plus par liste, avec une limite de cartes facultative
  (`wipLimit`, une étape pleine refuse une carte de plus) et un drapeau
  « terminée » (`isDone`).
- **Cartes** : type `TASK`, `BUG`, `STORY` ou `EPIC`, estimation, priorité,
  échéance, étiquettes, checklist, carte parente, 500 cartes par liste. Liens
  entre cartes (`BLOCKS`, `RELATES`, `DUPLICATES`) d'une liste à l'autre. Fil
  d'une carte : commentaires et historique (créée, déplacée, attribuée...).
- **Modules reliés** : `suggestions` et `tickets`, dont on épingle les
  éléments un par un (le titre est copié à l'épinglage).
- **Attribution par `StaffTask`** : une carte attribuée à quelqu'un est portée
  par une tâche du planning (unique par carte), visible dans son planning.
  Titre, détails et avancement se répercutent dans les deux sens
  (`doingListTaskSync.ts`) : étape « terminée » = tâche faite, première étape =
  pas commencée, les autres = en cours.

## Convocations

`/convoquer` (permission Modérer les membres) convoque un membre : message à
accuser, fil d'échange avec propositions de créneau, salon vocal d'attente.
Options : raison, délai (1 à 336 h), action à l'échéance sans réponse
(`ALERT` prévient le modérateur, `WARN`, `TIMEOUT` de 24 h, `NONE`) et salon
d'attente. Statuts : `PENDING`, `ANSWERED`, `EXPIRED`, `CLOSED`
(`convocationService.ts`, `convocationRules.ts`).

## Exports CSV et JSON

Depuis le dashboard, avec `lib/exportData.ts` (`exportRows`) et le menu
`ExportDropdown` : candidatures de recrutement (page Recrutement), absences et
notes de manager (page Planning, route `/absences/export` ; les notes ne sont
incluses que pour qui a « Modérer » ou « Configurer » sur l'annuaire staff),
sanctions, et progression des membres (niveaux, monnaie, quêtes). Le CSV
protège les guillemets et sérialise les listes en texte.

## Limites connues

- Les habilitations n'ont aucun effet sur les droits : elles ne servent qu'à
  l'affichage.
- Sur serveur staff lié, `resolveTeamGuildId` suppose le serveur principal sur
  le même fragment du bot (voir le commentaire `shortcut` du fichier).
