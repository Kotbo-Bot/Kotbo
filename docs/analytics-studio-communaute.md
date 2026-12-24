# Analytics, Studio et communauté : nouveautés depuis le 15 novembre

Panorama des fonctionnalités ajoutées ou refaites depuis le 15 novembre 2026, avec les
fichiers où elles vivent. Les noms de commandes sont ceux des fichiers de messages
du bot (`apps/bot/messages/fr.json`, `en.json`). Le Wrapped a sa propre
documentation : voir [`wrapped.md`](./wrapped.md). Les stickers du Studio sont décrits
dans [`studio-stickers.md`](./studio-stickers.md).

## Analytics v3

La page Analytics s'appuie sur `@kotbo/ui/analytics` (voir [`kotbo-ui.md`](./kotbo-ui.md)) ;
les composants propres au dashboard sont dans `apps/dashboard/src/lib/components/analytics/`.

### Navigation

- Une seule barre de catégories, chaque catégorie sur sa page, avec des sous-menus
  (panneau coulissant sur téléphone). « Plus » rejoint le groupe des catégories.
- Les mesures et classements des membres sont passés d'Activité à Membres.
- Menu Filtres : type de salon, tag de serveur et ancienneté (filtres appliqués côté API).
- Onglets Boosts (courbe, boosters, journal, calculateur) et Performance (tickets).
- Une carte « le tag amène-t-il des membres ? » (porteurs relevés chaque soir) dans
  Analytics et Invitations.
- Les noms de salons supprimés et le propriétaire des vocaux temporaires sont résolus.
- Un emoji ou un sticker peut être interdit ou autorisé directement depuis les analyses.

### Mobile

Balayage entre catégories, mesures et onglets d'export, barre sur deux rangées, menus
ouverts sous leur bouton, carte de courbe alignée sur la maquette, bloc « En direct »
replié. Les pages d'accueil, de fiche salon et de profil membre reprennent les courbes
d'Analytics (grand chiffre, balayage).

### Ctrl J : « Pose ta question »

`StatsSearch.svelte` (raccourci Ctrl J, comme la palette Ctrl K) et `statReport.ts`.

- Toute question ouvre un **mini rapport** : grand chiffre, courbe, repères, classements
  et commentaire des chiffres avec une suite proposée. Il est composé depuis l'API,
  sans modèle de langage, avec une recette par vue. Une phrase non reconnue donne
  l'aperçu du serveur et le dit.
- La question tolère les fautes d'orthographe, comprend l'anglais, « top N »,
  « pourquoi », « vs » et « par jour », et peut cibler un salon, un membre ou une période
  précise. Les dernières questions et les épinglées sont gardées, la frappe est complétée.
- Fermer le rapport mène à la statistique, entourée un instant. Le texte et la courbe
  se copient séparément ; le rapport peut aussi être envoyé par le bot avec mentions.
- Le formulaire d'alerte s'ouvre prérempli depuis une question.
- **Quota** : 3 questions par mois et par serveur en gratuit
  (`FREE_ANALYTICS_ASKS_PER_MONTH`, route `POST .../analytics/ask`, table
  `AnalyticsAskUsage`) ; illimité avec Plus. Le dépassement répond 402 `plan_required`.

### Exporter, alertes, rapports

Une fenêtre unique (`ExportModal.svelte`) réunit l'export, les alertes et les rapports.
L'export se fait par lots, avec masquage des membres, en CSV, Excel ou **PDF**
(impression du navigateur, `toPrintHtml`). Des modèles prêts d'alertes et de rapports
sont proposés. L'export Excel tronque les cellules de plus de 32 767 caractères.

## Images de stats et `/serverstats`

- `/serverstats` accepte l'option `periode` (7, 30 ou 90 jours) et affiche les
  classements du serveur.
- L'image du serveur est une grille bento : courbe, podium des trois premiers
  et barres par salon (`imageService.ts`, `statCard.ts`). Les images de classement
  ont le même podium.

## Rôles d'activité

Un rôle suit l'activité : donné au-dessus d'un seuil de messages ou de minutes de vocal
sur N jours, retiré en dessous si `removeInactive` est actif. Table `ActivityRole`
(unique par serveur et rôle), 25 règles au plus par serveur, recalcul toutes les 3 heures
(`activityRoleService.ts`), 300 changements par rôle et par passage.

Garde-fous : seuls les rôles sûrs sont gérés (ni `@everyone`, ni rôle de bot, ni
permissions dangereuses, rôle modifiable par le bot) ; rien n'est retiré si les stats
ne couvrent pas toute la période ; rien ne se passe si la collecte Analytics est
désactivée. Le réglage se fait dans le panneau de la page Rôles par réaction
(`ActivityRolesPanel.svelte`, route `activityRoles.ts`).

## Studio

Groupe de pages `/studio` réservé aux admins (`studioItems` dans `lib/config/pages.ts`).

| Page | Contenu |
|---|---|
| Studio (`Studio.svelte`) | Badge, texte, icône de rôle, GIF, emojis, bibliothèque |
| Stickers | Voir [`studio-stickers.md`](./studio-stickers.md) |
| Affiches (`Posters.svelte`) | Affiches d'événement |
| Couleurs de rôle (`RoleColors.svelte`) | Choix de couleurs avec contrôle de contraste |
| Noms de salons (`ChannelNames.svelte`) | Renommage en masse, un par un ; au-delà de la limite Discord (2 par salon en 10 min) le salon est signalé comme non renommé |
| Bannières (`Banners.svelte`) | Téléchargeables ou jointes à un message depuis le créateur d'embeds, qui rejoint le groupe |

Studio emojis : badges et textes en emojis assemblés, catalogue d'emojis Discord avec
recherche et copie en un clic, compteur d'emplacements, texte défilant en emoji animé,
**ombres réglables** (couleur, opacité, flou, décalage ; `ShadowEditor.svelte`).
Icône de rôle à calques en trois étapes, sept formes supplémentaires, forme étirable
(largeur, hauteur, rotation). Le **style tag de serveur** se pose en un clic sur le
badge. Le bot peut poser une icône de rôle et supprimer un emoji ; le MCP expose un
outil Studio emoji (aperçu puis création). Le Studio fonctionne sous la CSP de
production.

## Anniversaires

Module `birthdayService.ts`, page dashboard Anniversaires, réglages partagés dans
`packages/shared/src/birthdays/config.ts`.

- **Commande** `/anniversaire` : `definir` (jour, mois, `visible` facultatif),
  `retirer`, `voir`. En anglais `/birthday set|remove|show`. Chaque sous-commande
  n'agit que sur la date de l'appelant. `visible` règle l'accord d'apparition au
  calendrier public ; sans lui l'accord déjà donné est conservé et une première date
  reste privée. Un membre peut aussi régler son anniversaire depuis `/me`.
- **Annonce** : salon, heure locale (0 à 23), message principal et jusqu'à 10 variantes
  tirées au sort, message de groupe, embed (couleur, image), bouton de vœux, message
  privé, rappel du staff la veille. Une annonce manquée est reprise dans la journée.
- **Calendrier** du mois en image avec les photos de profil, limité aux membres
  consentants.
- **Rôle d'anniversaire** : bouton « Le créer pour moi ».
- **Cadeaux** (plafond 100 000) : pièces, XP, boost d'XP personnel de 24 h (non cumulable
  avec un boost du serveur, visible sous `/rank`), rôle gardé, objet de boutique.
  Versés une seule fois par an (table `BirthdayReward`) : effacer puis ressaisir sa date
  ne les redonne pas.
- **Dons entre membres** : bouton « Offrir un cadeau » sous l'annonce, activé par
  `memberGifts`. Passe par le transfert de l'économie (plafond et délai habituels),
  sans message public.
- Les dates ne sont jamais exposées par le MCP sans accord du membre.

## Réputation

Commande `/rep` (`give`, `check`, `top`). Jusqu'à 10 emojis de remerciement par réaction,
chaque emoji comptant comme un vote. L'attente avant de remercier le même membre accepte
0 jour (plusieurs remerciements le même jour, dans la limite des votes du jour ; défaut
1). La limite est vérifiée sous verrou par donneur. Une réaction retirée puis remise sur
un même message ne compte qu'une fois. Les paliers de rôle vérifient les permissions du
rôle avant l'attribution.

## Économie et RPG

- **`/daily` et `/work`** réglables par serveur : gain, délai (daily 1 à 168 h, work
  1 à 1 440 min), fourchette de salaire, bonus par niveau RPG et XP du travail.
  Carte « Gains quotidiens et travail » sur la page Économie, préréglages Calme,
  Standard et Généreux. Valeurs d'origine de `/work` : 50 à 99 plus 10 par niveau,
  15 XP, toutes les heures. Bornes et calcul dans `packages/shared/src/economy/rewards.ts`,
  appliqués par l'API et le MCP.
- **RPG** (`packages/shared/src/economy/rpgRules.ts`, stocké dans `economy_configs`) :
  arène ouverte ou fermée (fermée, elle sort du menu), niveau d'entrée (5), énergie par
  duel (20), attente entre deux duels (5 min), prix du changement de classe (2 500), de la
  remise à zéro de l'arbre (1 500) et du désenchantement (750), niveau du choix de
  classe (5), points de statistiques par niveau (3, sans effet rétroactif). Un serveur
  qui n'y touche pas ne voit aucune différence ; une valeur hors bornes en base est
  ramenée dans les bornes.
- Boost d'XP planifié : tâche « Lancer un boost d'XP » (multiplicateur et durée), avec
  outils MCP `get_xp_boosts`, `create_xp_boost`, `stop_xp_boost`.

## Prestige

L'attribution en masse des rôles de palier attribue réellement les rôles, annonce le
nombre de membres avant confirmation, détaille les conséquences d'une suppression de
rôles de palier et signale les refus de Discord.

## Quêtes unifiées

Les quêtes communautaires et RPG sont fusionnées dans un moteur unique (`RpgQuest`,
migration `unified_quests`). Les anciennes tables restent en place.

- Objectifs (`RpgQuestObjective`) : messages, réponses, minutes de vocal, réactions,
  fils, réputation donnée, jeux gagnés, pièces gagnées, concours joués et gagnés,
  niveau atteint, XP gagnée, série active, jours actifs, invitations, tickets,
  suggestions, et un objectif méta (`QUESTS_COMPLETED`) pour les paliers bonus.
- `conditions` (JSON) : filtres appliqués à chaque action (salons, catégories, rôles,
  contenu du message, jours, heures).
- `rewards` (JSON) : récompenses libres en plus des colonnes `reward*` (XP de niveau,
  rôle, objet, entrée de concours, message).
- Prérequis (`prerequisiteQuestId`) et dates de disponibilité (`activeFrom`, `activeUntil`).
- La progression passe par le bus d'événements. L'API, la commande `/quests list`, le site
  communautaire, les succès et le MCP lisent le même moteur. Constructeur de quêtes dans
  la page Quêtes du dashboard, avec galerie de modèles.

## Onboarding v2 et message de bienvenue

### Parcours

Parcours de configuration du dashboard (`apps/dashboard/src/lib/onboarding/`, liste des
écrans `ONBOARDING_STEPS` dans `packages/contracts/src/types/acquisition.ts`) :

- Un seul écran de démarrage (type de serveur, langue, express ou choix), un seul écran de
  rattachement des salons, bilan réuni avec la mise en service. Serveur neuf : 11 écrans
  vers 7, ou 3 en express ; serveur déjà organisé : 20 vers 9.
- La reprise d'un serveur existant passe après le premier écran. Sortie possible à tout
  moment, essentiel coché d'office, bouton principal toujours visible, enregistrement en
  arrière-plan.
- Écrans de correspondance « quel salon est quoi » (`map-*`) : relier, créer ou ignorer,
  un « i » d'aide sur chaque salon et rôle. Pas de seconde catégorie quand celle de
  Discord existe.
- Simulation de modération et boutique rendues par arcscord, sons CC0.
- Essai de 15 jours en fin de parcours. Redirection directe vers
  `/onboarding?guild_id=` après l'invitation.
- Les écrans fusionnés restent dans `ONBOARDING_STEPS` : l'entonnoir d'acquisition
  reverse leurs passages sur l'écran repreneur. Le parcours existe aussi en mode démo.

### Message de bienvenue

`welcomeAppearance.ts` (fonctions pures) et `welcomeGoodbyeService.ts`, fenêtre
Apparence dans le dashboard.

- Présentation : texte, embed ou Components V2 (`WELCOME_LAYOUTS`).
- Jusqu'à 10 textes aléatoires et 5 boutons lien (libellé, URL https, emoji).
- Fond de la carte : Kotbo, clair, sombre ou couleur personnalisée `#rrggbb`.
- Variables : `{user.created}`, `{server.human_count}`. La bienvenue est supprimée si le
  membre part rapidement ; captcha avec renvoi et jours de relance réglables.

## `/bump-ping`

`/bump-ping desactiver` (`disable` en anglais) empêche le rappel de bump de mentionner le
dernier bumpeur ; `activer` (`enable`) le rétablit. Le rappel part toujours. Le choix est
stocké par serveur (`MemberProfile.bumpReminderPingOptOut`) et lu à l'envoi ; en cas de
lecture en échec, aucun ping n'est envoyé. Les bots de bump reconnus incluent
DiscordL.org et French.gg.

## Pulse v3

Score de santé quotidien d'un serveur (`pulseScoring.ts`, `pulseService.ts`, commande
`/pulse`). `PULSE_MODEL_VERSION` vaut 2 dans le code.

- Le snapshot porte sur la dernière journée terminée (cron à 03h00 Europe/Paris). Le
  premier score n'apparaît qu'après une journée complète.
- Cinq dimensions pondérées : activité 25 %, engagement 25 %, croissance 20 %,
  modération 15 %, santé 15 %.
- Activité comparée à la médiane des 28 derniers jours, à jour de semaine égal ; repères
  ajustés à la taille du serveur ; ratios rapportés aux humains (bots exclus).
- Facteurs explicables : taux de réponse (10 prises de parole minimum), toxicité via
  AegisAI (20 messages minimum), audience mensuelle (DAU/MAU, 10 minimum). Un facteur sans
  donnée est retiré et les poids sont renormalisés. Chaque facteur porte son impact en
  points, d'où le « ce qui fait monter ou baisser le score ».
- Alertes : engagement faible, file de tickets, toxicité, réponses, salons à problème,
  excellent. Onglet Prédictions réservé à Plus. Le climat est masqué sans moyenne Pulse.

## Limites connues

- Les valeurs chiffrées ci-dessus viennent du code à la date de rédaction ; le détail
  fin de certains calculs (recettes de Ctrl J, facteurs du Pulse) n'est pas reproduit ici.
- Le Wrapped (sortie 25 décembre) est décrit dans `wrapped.md`.
