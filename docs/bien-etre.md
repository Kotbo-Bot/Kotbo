# Bien-être : la cellule de suivi confidentielle

Le module Bien-être est un espace cloisonné où une petite cellule de confiance
suit des situations de soutien, de médiation ou de signalement. Dans le
dashboard et dans le registre des modules, il s'appelle **Suivi confidentiel**
(clé `wellbeing`, page `/wellbeing`, groupe Staff, étiqueté beta). Le code et la
base disent « wellbeing » ; la commande Discord est `/confidentiel` (nom de base
anglais : `confidential`).

Le principe directeur : **personne n'y entre par défaut, pas même un
administrateur**. Tout ce qui est lisible est chiffré, tracé et finit par être
effacé.

Code : `apps/bot/src/services/staff/wellbeing*.ts` (règles pures et services),
`apps/bot/src/api/routes/dashboard/leadership/wellbeing*.ts` (routes),
`apps/bot/src/commands/utility/wellbeing.ts` (commande), `apps/bot/src/events/wellbeing*.ts`
(écoutes). Schéma : `packages/database/prisma/wellbeing.prisma`.

## Accès et droits

| Rôle | Qui | Ce qu'il peut faire |
|---|---|---|
| Propriétaire | Le propriétaire Discord du serveur | Composer la cellule, régler le module, désactiver, confirmer la revue des accès |
| Cellule | Membres ou rôles désignés | Lire et écrire dossiers et fiches, publier le message permanent, valider un accès d'urgence ou un effacement |
| Direction | Membres ou rôles désignés (et le propriétaire) | Demander un accès d'urgence en lecture seule |

Règles qui ne se contournent pas :

- **Être administrateur du dashboard n'y donne aucun droit.** Les accès admin
  global ne s'appliquent pas non plus : la cellule est résolue uniquement à partir
  de sa propre composition (`resolveWellbeingAccess`).
- **Seul le propriétaire fait entrer quelqu'un** dans la cellule ou la direction.
  Un rôle de cellule donné par un autre membre, par Kotbo lui-même (niveaux,
  boutique, menus de rôles, workflows) ou par un auteur inconnu est annulé par
  `wellbeingRoleWatch`, et la cellule est prévenue (`MEMBERSHIP_CHANGE`). Les
  outils MCP et l'attribution en masse refusent aussi de toucher à ces rôles.
- **Conflit d'intérêts** : une personne ne voit jamais un dossier ou une fiche qui
  la concerne, ne peut pas en être référente et ne peut pas tenir sa propre fiche.
  Elle est aussi écartée de ses propres chiffres du résumé hebdomadaire.
- **Connexion récente exigée** : lire le contenu d'un dossier demande une session
  de moins de 12 heures. Passé ce délai, l'API répond `WELLBEING_REAUTH` et le
  dashboard propose de se reconnecter.
- **Le salon d'alerte est fermé au MCP** (`wellbeingGuard.ts`) : une clé MCP ne
  peut ni le lire, ni le vider, ni changer ses permissions. Les entrées d'audit du
  module sont aussi exclues des lectures MCP du journal.
- L'onglet de la fiche membre et la page ne se montent que pour la cellule ;
  l'API répond 403 aux autres.

### Accès d'urgence

Un membre de la direction qui n'est pas dans la cellule peut ouvrir les dossiers
par un accès d'urgence (« break glass ») :

- durée de **2 heures**, motif de 8 caractères minimum (réglable : motif
  facultatif) ;
- il ne donne que la **lecture** : créer, modifier ou noter reste à la cellule ;
- il peut être **ciblé** sur un dossier ou sur une personne ;
- avec la **seconde validation** activée, la demande reste en attente 24 heures
  et ne s'ouvre qu'après l'accord d'une autre personne de la direction ou de la
  cellule (jamais l'auteur) ; les 2 heures partent de la validation ;
- l'auteur arrête le sien, la cellule et le propriétaire révoquent ceux des autres ;
- chaque étape part en alerte (`BREAK_GLASS`, `EMERGENCY_READ`) et dans le journal
  `WellbeingBreakGlassLog`.

## Signalements, signaux et fil du signaleur

### Signalement depuis Discord

Activé dans les réglages (`reportEnabled`), puis :

- `/confidentiel signaler` (option `anonyme`), ou les boutons du message
  permanent, ouvrent un formulaire de 2 000 caractères au plus.
- `/confidentiel ressources` renvoie les ressources d'aide de la cellule, filtrées
  par langue du client Discord (à défaut, toutes).
- `/confidentiel suivi <code>` donne l'état (reçu, en cours, clos) et les 5
  derniers échanges ; `/confidentiel repondre <code> <message>` écrit à la
  cellule (500 caractères, 20 messages au plus par dossier).
- Un signalement par membre toutes les 10 minutes ; une vérification de code toute
  les 10 secondes, pour que deviner un code reste hors de portée.

Un signalement crée un dossier de catégorie `SIGNALEMENT` (source `DISCORD`) et
remet à l'auteur un **code de suivi** à usage unique (`XXXXX-XXXXX`, alphabet sans
I, O, 0, 1). Seule l'empreinte du code, liée au serveur, est gardée : la base ne
relie pas un code à une personne.

Un **signalement anonyme** ne garde aucune trace de l'auteur : ni dans le dossier,
ni dans l'historique, ni dans l'alerte, et les compteurs de commandes et de
modules l'ignorent. Seule la limite d'envoi le connaît, en mémoire, le temps du
délai.

### Fil du signaleur

Depuis le dossier, la cellule répond au signaleur (`POST .../reporter-reply`) ;
la personne lit la réponse avec son code. Le fil est chiffré comme le dossier et
ne montre jamais qui traite. Il se ferme avec le dossier ou à la corbeille.

### Message permanent et modèles

La cellule publie dans un salon un message portant trois boutons (écrire,
écrire anonymement, voir les ressources). Le texte vient d'un modèle, ou d'un
texte libre de 1 500 caractères (les boutons restent) :

| Modèle | Ton |
|---|---|
| `listening` (défaut) | Écoute |
| `short` | Court |
| `staff` | Adressé au staff |
| `anonymous` | Met l'anonymat en avant |

Les modèles sont traduits (fr, en) selon la langue du serveur.

### Signaux de détresse et ponts

- **Mots de détresse** (`distressWatch`, désactivé par défaut) : un message qui
  contient une formulation étroite (« envie de mourir », « kill myself »...) devient
  un **signal** : un lien, jamais le texte. La cellule ouvre un dossier ou l'écarte.
  Un signal par membre et par jour ; l'auteur reçoit en privé les ressources d'aide.
  Les signaux sont effacés après 30 jours.
- **Signal aux modérateurs** (`sanctionSignal`, désactivé par défaut) : quand une
  personne qui a un dossier ouvert est sanctionnée, le modérateur est invité en
  privé à passer par la cellule et le référent est prévenu, sans motif ni contenu.
- **Pont tickets** : un ticket peut être transféré à la cellule (un ticket ne
  devient qu'un seul dossier), avec fermeture facultative du ticket.

## Dossiers

Un dossier porte une catégorie (`SOUTIEN`, `MEDIATION`, `SIGNALEMENT`, `SUIVI`, ou
celles de la cellule), une gravité (`LOW` à `CRITICAL`), un statut (`OPEN`,
`MONITORING`, `CLOSED`), un référent (et un suppléant si le référent est absent),
une échéance de suivi, des étiquettes et une étape de la vue en colonnes.

- **Vue liste ou colonnes** : les colonnes sont les trois statuts plus jusqu'à 6
  étapes de la cellule ; une étape ne change pas le statut, donc ni les relances,
  ni l'effacement, ni le bilan.
- **Historique chaîné** : chaque entrée (statut, gravité, référent, note, lecture,
  export...) porte une empreinte SHA-256 liée à la précédente ; une entrée modifiée
  ou retirée en base casse la chaîne. Aucun contenu n'y figure.
- **Notes** : corrigibles par leur auteur dans les 48 heures ; la première version
  reste lisible. Jusqu'à 5 collègues peuvent être **mentionnés** : ils reçoivent un
  message privé sans contenu, qui renvoie au dashboard.
- **Motif de clôture** : résolu, orienté, sans suite, doublon (compté au bilan).
- **Export imprimable** : tracé (`EXPORTED`), alerté, filigrané au nom de qui
  exporte.
- **Lecture tracée** : la liste ne porte que l'en-tête ; ouvrir un dossier laisse
  une trace `VIEWED` et une alerte (au plus une par 15 minutes et par personne).

### Plan d'action, protocole de crise, prise de nouvelles

- **Plan d'action** : tâches cochables (30 par dossier), avec responsable et
  échéance. Un **plan type** de la cellule s'applique d'un clic ; une catégorie
  peut porter le plan appliqué à la création.
- **Protocole de crise** (`crisisProtocol`, actif par défaut) : quand un dossier
  devient critique, cinq étapes sont ajoutées (contacter la personne, ressources
  d'urgence, prévenir la direction, consigner, faire le point), de 2 à 48 heures,
  réglables entre 1 heure et une semaine. Une échéance de suivi à 48 h est posée
  si absente.
- **Prise de nouvelles** (`followUpDays`, 30 par défaut, 0 pour jamais) : un
  dossier **résolu** rappelle à son référent de reprendre contact.

### Documents Google Drive

On joint à un dossier jusqu'à 20 liens `https` vers `drive.google.com` ou
`docs.google.com`. **Seul le lien est gardé**, chiffré avec son nom ; le fichier
reste chez Google et ses droits de partage décident qui l'ouvre. Pensez à les
restreindre à la cellule.

## Fiches confidentielles

Une fiche réunit des notes datées sur une personne, sans rien à traiter (sinon, on
ouvre un dossier). Une fiche par personne et par serveur, disparue avec sa
dernière note. L'onglet **Suivi confidentiel** de la fiche membre (`/members`) en
est la porte d'entrée : note rapide, notes lues à la demande (chaque lecture est
tracée), dossiers de la personne.

- Durée de vie d'une note : réglable de 1 à 36 mois (12 par défaut), **3 mois
  après le départ du serveur** et **3 mois pour une note sensible** (santé, vie
  privée : RGPD, article 9, masquée jusqu'à un clic).
- Abaisser la durée réglée raccourcit les notes existantes (préavis de 7 jours
  tenu) ; la relever ne rallonge rien.
- Prolonger une note exige un **motif**, chiffré, et laisse une trace.
- Seul l'auteur efface sa note.

## Bilan, échéances et alertes

- **Bilan** (sans contenu) : dossiers ouverts et fermés sur 30 jours, charge active
  par catégorie, motifs de clôture, délai médian de prise en charge des signalements
  Discord, six derniers mois, répartition par étape et étiquette, et statistiques
  des fiches (personnes, notes, notes sensibles, effacements proches).
- **Mes échéances** : suivis et tâches des 7 prochains jours, retards compris ;
  une tâche sans responsable revient au référent.
- **Relances** (toutes les heures) : échéance atteinte, dossier critique inactif
  depuis `staleCriticalDays` (7 par défaut), prise de nouvelles. Un référent absent
  (module staff) bascule vers le suppléant. Aucune relance ne dit rien du contenu.
- **Résumé du lundi** : à partir de 8 h UTC, chaque membre reçoit en privé ses
  chiffres (dossiers suivis, échéances, signalements à trier, critiques sans
  référent, notes bientôt effacées), avec un rappel si trop de dossiers.
- **Alertes** : jusqu'à 10 destinataires en privé et/ou un salon, sur les
  événements cochés. Le texte nomme l'auteur et le geste, jamais le contenu ni la
  personne concernée. Treize événements, dix cochés par défaut ; `TEAM_READ`,
  `CASE_CHANGE` et `SANCTION_SIGNAL` sont facultatifs. Un aperçu est affiché dans
  les réglages.
- **Consultation inhabituelle** : 10 dossiers ou fiches ouverts en 10 minutes par la
  même personne déclenche `UNUSUAL_ACCESS` (une par heure et par personne).

## Effacement, corbeille et dissolution

| Donnée | Durée | Garde-fou |
|---|---|---|
| Dossier fermé | 365 jours après sa dernière modification | Annonce 7 jours avant (`PURGE_SOON`) ; effacé seulement si l'annonce a été faite. Prolongeable d'un an |
| Dossier supprimé | 30 jours en corbeille, restaurable | Puis purgé |
| Effacement anticipé de la corbeille | Immédiat après validation | **Deux clés** : une personne demande, une autre de la cellule valide dans les 72 h ; sinon la demande expire |
| Note de fiche | Selon sa durée (voir plus haut) | Annonce 7 jours avant ; prolongeable avec motif |
| Signal de détresse | 30 jours | Aucun contenu gardé |

Les purges tournent sur la tâche `wellbeing-cases-prune`, les relances sur
`wellbeing-reminders`.

### Dissolution différée

Désactiver la cellule, la vider de ses membres ou éteindre le module est une
**dissolution**. Réservée au propriétaire, elle est annoncée aux membres nommés de
la cellule et ne prend effet que **24 heures plus tard** ; le propriétaire peut
l'annuler d'ici là (bandeau dans le dashboard). Cela évite une fermeture impulsive
ou discrète qui couperait la cellule de ses dossiers.

### Revue des accès

Tous les 30 jours sans confirmation, le propriétaire reçoit en privé la liste de
qui lit les dossiers. Il confirme dans l'onglet Réglages, ou retire qui n'en a
plus besoin.

### Journal exportable

Un CSV du journal (accès, décisions, réglages, jamais le contenu) est téléchargeable
pour un audit ; les cellules commençant par `=`, `+`, `-` ou `@` sont neutralisées
contre l'injection de formules. Les gestes de la cellule sont inscrits au journal
d'audit sous le module « Suivi confidentiel ».

## Chiffrement

Titre, personne concernée, résumé, notes, tâches, documents joints, fil du
signaleur et notes de fiche sont **chiffrés en base** (`wellbeingCrypto.ts`,
`createSecretBox`). Chaque chiffré est lié à son contexte (serveur pour un dossier
ou un fil, dossier ou fiche pour une note) : une copie de la base, un export brut ou
une ligne recopiée ailleurs ne donne rien de lisible.

- La clé vient de `WELLBEING_ENCRYPTION_KEY`, à défaut de `JWT_SECRET`.
  **La changer rend les dossiers existants illisibles** (`[contenu illisible]`).
  Définissez la clé dédiée avant de passer en production.
- Les textes écrits avant le chiffrement restent lisibles en clair ; seuls les
  nouveaux sont chiffrés.

## Réseau et référent du réseau

Pour les serveurs d'un même réseau (`GuildNetwork`), une cellule peut **partager ses
référents** (`networkPool`). Elle confie alors un dossier à un membre de la cellule
d'un autre serveur du réseau qui partage aussi : regard extérieur quand la personne
connaît trop bien l'équipe locale, ou renfort pour une petite cellule.

- Le référent du réseau lit et annote **ce seul dossier**, depuis la cellule de son
  propre serveur (« Dossiers du réseau »). La cellule d'origine garde la main sur le
  reste (statut, plan d'action, signaleur).
- **L'accès n'est jamais copié** : il se revérifie à chaque requête (même réseau,
  partage actif des deux côtés, référent encore dans sa cellule, pas la personne
  concernée). Couper le partage, quitter le réseau ou sortir de sa cellule le ferme
  aussitôt.
- Le référent reçoit un message privé sans contenu ; ses lectures sont tracées (`NETWORK`).
- Une cellule peut reprendre les réglages (catégories, plans, étiquettes, trames...)
  d'une autre cellule du réseau qui partage : des libellés seulement, aucun dossier.

## Personnalisation

La cellule règle des libellés et des délais, jamais ce qui porte une règle
(gravité critique, statut clos, motif « résolu ») : catégories (12, avec trame de
résumé et plan lié), étapes du protocole de crise (10), plans types (10 plans, 15
tâches), étiquettes (12), trames de notes de fiche (10) et ressources d'aide (10,
avec langue). Chaque modification est auditée.

## Activation et offre

- Module **restreint** (réservé aux membres habilités, pas aux droits de gestion
  du dashboard) et **inclus dans l'offre Plus** uniquement (pas dans l'offre
  gratuite). Il est étiqueté **beta**.
- Le propriétaire active la cellule et compose l'équipe dans l'onglet Réglages.
  Rien n'est lisible tant que ce n'est pas fait.

## RGPD

Ces dossiers contiennent potentiellement des **données de santé** et des conflits
interpersonnels (article 9). Le module est conçu pour la minimisation :

- **Cloisonnement** : accès nominatif, conflit d'intérêts exclu, admins et admins
  globaux sans accès implicite.
- **Limitation de conservation** : tout est effacé à échéance, avec préavis et
  validation à deux clés pour l'anticipé.
- **Droit d'accès (art. 15)** : l'export RGPD (`gdprExportService.ts`) restitue les
  notes de fiche qui concernent la personne, avec leurs dates d'écriture et
  d'effacement, sans l'auteur ni le motif de prolongation (art. 15 §4). Les notes
  écrites par un membre de la cellule ne sortent que comme traces, sans texte. Les
  signaux de détresse sortent sans qui les a traités ni le dossier ouvert.
- **Traçabilité** : historique chaîné, trace de lecture, journal exportable, alertes.
- **Anonymat** : un signalement anonyme ne conserve aucun identifiant.

Voir aussi `docs/privacy/` (`processing-register.md`, `dpia-screening.md`,
`legitimate-interests.md`, `rights-procedure.md`). Le registre actuel ne mentionne
pas encore ce module : il doit y être ajouté, et une AIPD est à envisager
(données sensibles, personnes vulnérables). Cela reste à la charge de l'opérateur
du serveur, responsable du traitement.

## Variables d'environnement

`WELLBEING_ENCRYPTION_KEY` (facultative : à défaut `JWT_SECRET`). Voir la section
Chiffrement.

## Limites connues

- Les durées de conservation (365 jours, 30 jours de corbeille, 72 h) sont des
  constantes du code, non réglables par serveur, sauf la durée des notes de fiche.
- Le repérage des mots de détresse est une liste d'expressions en français et en
  anglais : il propose, la cellule juge. Il ne remplace pas une veille humaine.
- Le fichier d'un document Drive n'est pas protégé par Kotbo : ses droits de
  partage restent à régler chez Google.
- Les privacy docs ne couvrent pas encore ce module (voir RGPD).
