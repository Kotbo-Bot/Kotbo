# Modération & sécurité

Référence des évolutions du groupe Modération / Sécurité depuis mi-novembre 2026 :
sanctions, comptes liés, AutoMod et filtres, anti-spam, vérification (captcha),
Kotbo Vision, Jail, invitations, journaux, outils de modération, signalements et
santé des salons.

Ce document ne reprend pas le détail du système de doubles comptes (heuristiques,
scoring, apprentissage, vérification OAuth) : voir
[`detection-double-comptes.md`](./detection-double-comptes.md). Les sections
« Comptes liés » et « Vérification » ci-dessous n'ajoutent que ce qui a changé.

> **Vocabulaire** - « sanction » désigne une ligne du casier (`Sanction`) ; un
> « palier » est une étape d'un tableau de sanctions ; « Jail » est la
> quarantaine par rôle ; « nettoyage » désigne la suppression des traces d'un
> membre après sanction.

---

## 1. Sanctions

Code : [`services/moderation/sanctionService.ts`](../apps/bot/src/services/moderation/sanctionService.ts),
[`sanctionArchiveService.ts`](../apps/bot/src/services/moderation/sanctionArchiveService.ts),
[`sanctionTableService.ts`](../apps/bot/src/services/moderation/sanctionTableService.ts),
page dashboard `Sanctions.svelte`.

### 1.1 Archiver, verrouiller, supprimer, restaurer

Trois gestes distincts :

| Geste | Effet |
| --- | --- |
| **Archiver** | La sanction quitte le casier actif et ne pèse plus dans le score de warns ni dans l'escalade (sauf si `Guild.countArchivedInWarnScore` est activé). |
| **Verrouiller** | Elle reste au casier mais n'est plus contestable (appel de ban). |
| **Supprimer** | La ligne disparaît. Un instantané est conservé **90 jours** (`DELETION_RETENTION_DAYS`). |

**Corbeille** (`SanctionDeletion`) : l'instantané JSON de la sanction, les ids
des rapports et des preuves qu'elle portait. Un administrateur relit le contenu
puis **restaure** : la sanction revient au casier avec ses rapports et ses
preuves. **Rien n'est ré-appliqué sur Discord** (pas de rebannissement). Passé
90 jours, l'instantané est purgé. Le bouton de suppression reste inactif tant
que le mot de confirmation n'est pas saisi.

### 1.2 Tableaux de sanctions et paliers répétés

Un tableau (`SanctionTable`) est une suite de paliers (`SanctionTier` : niveau,
action, durée, motif). Évolutions :

- **Nombre de fois de suite** : un palier peut s'appliquer plusieurs fois avant
  de passer au suivant (ex. 8 rappels avant un timeout). L'éditeur affiche un
  résumé du tableau en phrases.
- **Gravité du warn par palier** (`SanctionTier.weight`, défaut 1) : le poids du
  warn posé par un palier `WARN`.
- **Rappel** : un warn de **poids 0**. Il s'inscrit au casier mais ne bouge ni
  le compteur ni le score de warns, donc ne déclenche aucun seuil. Les warns
  automatiques (AutoMod, filtres) acceptent le même réglage de poids.
- Une **durée par défaut** est posée quand un palier passe en timeout ou en ban
  temporaire sans durée.

### 1.3 Bans temporaires jusqu'à un an

Les durées sont lues par [`utils/sanctionDuration.ts`](../apps/bot/src/utils/sanctionDuration.ts) :
`30m`, `2h`, `3j`, `1 semaine`, `6 mois`, `1 an` (mois = 30 jours, année = 365
jours). Plafonds : **27 jours** pour un `TIMEOUT` (limite Discord), **1 an**
pour un `TEMP_BAN`. Le même parseur sert `/sanction`, les paliers, les filtres
automatiques et le MCP (`apply_sanction`). Un `TEMP_BAN` dont le débannissement
échoue passe en `FAILED` ; un membre rebanni entre-temps n'est pas débanni.

### 1.4 Nettoyage après sanction

Réglage de la protection raid (`RaidProtectionConfig`), cadenas dans le
dashboard :

| Champ | Rôle |
| --- | --- |
| `sanctionCleanupTypes` | Sanctions suivies d'un nettoyage : `BAN`, `TEMP_BAN`, `SOFTBAN`, `KICK`, `JAIL`, `TIMEOUT`. Vide = désactivé. |
| `sanctionCleanupMessages` | Supprime les messages des **dernières 24 h** du membre. |
| `sanctionCleanupInvites` | Supprime les invitations créées par le membre. |

Le nettoyage s'applique aussi aux bans et kicks faits **depuis Discord**
([`sanctionCleanupService.ts`](../apps/bot/src/services/moderation/sanctionCleanupService.ts)).
Limite assumée : chaque salon est balayé sur ses 100 derniers messages, 60
salons au plus. La commande `/sanction` expose aussi l'option `delete-invites`
(et une case dans le menu contextuel).

### 1.5 Transcriptions de preuves

Les transcriptions de salon jointes à un rapport de sanction (dashboard et MCP)
incluent désormais les **messages supprimés** du membre sanctionné, relus dans le
journal des messages, triés avec les autres et marqués « SUPPRIMÉ ». Sans
journalisation des messages activée à l'époque, il n'y en a pas. Les preuves sont
ouvertes en aperçu dans le dossier de sanction (partagé entre dashboard et
Discord) ; un modérateur peut gérer les preuves et décider des appels de ban.

### 1.6 Casier

- `/casier voir [membre|id]`, `/casier fiche <membre> [public]` (résumé :
  sanctions, note, messages supprimés), menu contextuel *« Voir le Casier »*.
- `/casier vider [membre]` : efface l'historique d'un membre ou de tout le
  serveur. Réservé au **propriétaire**, avec confirmation par bouton. La corbeille
  de 90 jours permet de restaurer.
- Le casier et la liste peuvent être rendus **publics** (bouton *Rendre public*).
- Exports CSV/JSON des sanctions depuis le dashboard.
- Une sanction sur soi-même, sur le bot ou sur un membre placé plus haut est
  refusée (fiche membre, purge).
- Les sanctions d'un serveur d'un réseau portent le **serveur d'origine**.

---

## 2. Comptes liés : propagation des sanctions

Code : [`linkedSanctionService.ts`](../apps/bot/src/services/moderation/linkedSanctionService.ts),
[`linkedSanctionSettings.ts`](../apps/bot/src/services/moderation/linkedSanctionSettings.ts).

Une sanction posée sur un compte est **recopiée sur ses comptes liés**. Les
copies portent `groupId` = id de la sanction d'origine : le groupe se lève,
s'archive et se supprime **d'un coup**, et `/casier` l'affiche **repliée sur une
ligne**. Garde-fous : une copie est marquée `isSync` (elle ne se repropage pas),
chaque compte ne reçoit qu'une copie par groupe, la levée ne touche que ce qui
est encore actif.

### 2.1 Réglages

Stockés dans la métadonnée du module « Comptes suspects » (`double_accounts`),
page *Doubles comptes* du dashboard :

| Réglage | Défaut | Effet |
| --- | --- | --- |
| `propagate.{BAN,KICK,TIMEOUT,JAIL,SOFTBAN,WARN}` | tous `true` | Types recopiés (un `TEMP_BAN` suit `BAN`). |
| `trapMode` (**Mode Piège**) | `false` | Un compte lié qui rejoint ou écrit pendant une sanction en cours la reçoit aussi. |
| `sanctionOnJoin` | `true` | Un compte lié absent à ce moment reçoit la sanction à son arrivée. |
| `oneAccountPerPerson` | `false` | Seul le compte principal reste libre : les secondaires sont mis en Jail. |
| `autoLinkStrongSignals` | `true` | La vérification lie sans revue si IP **et** appareil sont identiques ; sinon, file de revue. Une discordance d'identité est proposée au staff, jamais liée seule. |

### 2.2 Groupes et compte principal

La page liste les **groupes** de comptes liés (les plus gros d'abord). Le
**compte principal** est celui choisi par le staff (*Définir comme principal*),
à défaut le compte Discord le plus ancien (`pickPrimary`). L'export RGPD du
membre inclut le compte principal du groupe.

---

## 3. AutoMod et filtres

Code : [`autoModService.ts`](../apps/bot/src/services/moderation/autoModService.ts),
[`discordAutoModMarks.ts`](../apps/bot/src/services/moderation/discordAutoModMarks.ts),
`automod.prisma`, onglets Filtres du dashboard.

### 3.1 Règle Liens : curseur de sévérité

`AutomodConfig.linksLevel` :

| Niveau | Bloque |
| --- | --- |
| `0` Invitations | Seulement les invitations vers d'autres serveurs. |
| `1` Liens externes (défaut) | Liens externes, sauf liens de salons, d'évènements et de pièces jointes Discord, GIF (Tenor, Giphy, Klipy) et sites autorisés. |
| `2` Tous les liens | Tout, y compris Discord et GIF, sauf sites autorisés (`linksWhitelist`). |

### 3.2 Symboles haineux

`hateSymbolsEnabled` / `hateSymbolsAction` : liste prédéfinie de symboles Unicode
(`@kotbo/shared`). Les ids de `hateSymbolsAllowed` sont autorisés (sens religieux
ou culturel).

### 3.3 Emojis, stickers, autres serveurs, fichiers

- **Emojis et stickers interdits** : par emoji, sticker ou en bloc par serveur
  (onglet *Emojis*, serveurs publics seulement proposés).
- **Autres serveurs** (`otherInvitesMode`, `otherForwardsMode`, `otherTagsMode`) :
  chaque comportement est `OFF`, `BLACKLIST` ou `WHITELIST`.
- **Extensions de fichiers** : règle serveur + `FileFilterRule` par salon ou
  catégorie (le plus précis l'emporte). Un fichier déguisé peut être supprimé
  même sans liste blanche.
- **Exceptions de salons** : on peut exempter une **catégorie entière**.

### 3.4 Sanction de Kotbo vs AutoMod Discord

Quand l'AutoMod natif de Discord a déjà agi, les filtres Kotbo ne doublent plus :

1. Un message déjà bloqué par Discord n'est pas re-supprimé (plus d'erreur
   « Unknown Message » ni de second journal).
2. Un filtre Kotbo ne sanctionne que si sa sanction est **strictement plus
   lourde** que celle de Discord, selon l'ordre
   `DELETE < WARN < TIMEOUT < KICK < SOFTBAN < JAIL < BAN`.

La mémoire est courte (`MARK_TTL_MS` = 30 s).

Autres points :

- Chaque déclenchement de l'AutoMod Discord (règles Kotbo ou du serveur) est
  journalisé (`DiscordAutoModEvent`) et visible dans l'onglet *AutoMod Discord*
  de Sanctions, Détections et Journaux. Inclus dans l'export RGPD du membre.
- `discordRulesWarn` : un **warn automatique** par déclenchement d'une règle
  Discord non gérée par Kotbo. La raison cite le passage bloqué.
- `discordQuarantineSyncEnabled` : une quarantaine posée par Discord (pseudo,
  bio ou tag bloqué) est synchronisée avec le Jail et levée dès que le profil est
  corrigé.

### 3.5 AutoMod des tags

Code : [`tagAutomod/`](../apps/bot/src/services/moderation/tagAutomod/),
`tag-automod.prisma`, onglet *Tags* de Filtres. Agit à l'arrivée (`onJoin`) et
au changement de tag (`onTagChange`) sur le tag de serveur affiché au profil.

- **Règles** (`TagAutomodRule`) : effet `BLOCK` ou `ALLOW`, cible un serveur
  (par id, même non recensé) ou un texte (`EXACT`, `CONTAINS`, `REGEX` ; texte
  limité à 4 caractères en exact/contient). Action, durée, message (`{user}`,
  `{tag}`, `{server}`, `{delay}`), escalade si le tag reste affiché après un délai.
- **Listes prédéfinies** par catégorie (`presetCategories`), avec exclusion des
  faux positifs (`presetExcluded`), plus la **liste partagée** des serveurs
  signalés par plusieurs serveurs Kotbo (`sharedListEnabled`) et le mode **liste
  blanche** (`allowlistOnly`).
- **Détections** : vague d'arrivées portant le même tag (seuil adaptatif ou
  fixe, blocage temporaire du tag après la vague), compte récent portant un
  tag, adoption massive par des membres déjà présents, imitation du tag du
  serveur (homoglyphes).
- **Mode test** : chaque décision est journalisée (`TagAutomodEvent`, statut
  `DRY_RUN`), rien n'est appliqué. L'assistant de règle accepte plusieurs tags
  d'un coup. La quarantaine pose un Jail de source `TAG_AUTOMOD`.

---

## 4. Anti-spam

Code : [`services/moderation/spam/`](../apps/bot/src/services/moderation/spam/),
`spam-detection.prisma`, [`AntiSpamPanel.svelte`](../apps/dashboard/src/lib/components/AntiSpamPanel.svelte)
et les écrans de `components/security/antispam/`.

Le moteur combine des signaux en un **score 0-100** (même architecture que la
détection de doubles comptes : échantillons labellisés, poids appris) avec des
actions par palier de score.

| Palier | Défaut | Action |
| --- | --- | --- |
| `logThreshold` | 30 | Journalisation seule |
| `deleteThreshold` | 55 | Suppression |
| `timeoutThreshold` | 75 | Suppression + exclusion (`timeoutMinutes`, 60) |
| `banThreshold` | 95 | Suppression + bannissement (101 = jamais) |

Le **mode observation** (`shadowMode`, actif par défaut) calcule et journalise
sans rien appliquer : à garder quelques semaines pour calibrer.

### 4.1 Menu par type de spam

Le panneau est un menu d'écrans séparés, un par type de signal, chacun
activable : **Messages** (frappe `typingSignalEnabled`, copier-coller
`pasteSignalEnabled`, cadence `cadenceEnabled`), **Doublons** (`duplicateEnabled`,
similarité 0,85), **Multi-salons** (`crossChannelEnabled`, 3 salons),
**Automatisation**, **Contenu** (lien + mentions, `@everyone`, obfuscation
unicode ; `contentEnabled`), puis **Sanctions**, **Durée**, **Message public**,
**Ignorés** (rôles et salons) et **Revue** des échantillons. Le staff (permission
*Gérer les messages*) est exempté d'office.

### 4.2 Message public de sanction

`publicMessageEnabled` / `publicMessage` : un message publié dans le salon quand
le moteur sanctionne (hors observation). Variables `{user}`, `{sanction}`,
`{raison}`, `{duree}` (500 caractères maximum, une variable inconnue reste
visible). Sans texte, le bot utilise son message par défaut.

### 4.3 Décompte des liens

Au plus **2 liens** comptés par message, les sections d'une même page comptent
pour un seul, les GIF de Discord sont tolérés.

---

## 5. Vérification d'arrivée (captcha)

Code : [`captchaService.ts`](../apps/bot/src/services/moderation/captchaService.ts),
[`captchaKeypad.ts`](../apps/bot/src/services/moderation/captchaKeypad.ts),
[`captchaReminder.ts`](../apps/bot/src/services/moderation/captchaReminder.ts),
[`reverifyService.ts`](../apps/bot/src/services/moderation/reverifyService.ts).

Le captcha est configuré dans `RaidProtectionConfig`.

| Réglage | Valeurs |
| --- | --- |
| `captchaMode` | `IMAGE`, `KEYPAD`, `VOICE` |
| `captchaTrigger` | `ALWAYS`, `AUTO` (raid ou Shield 3+), `SMART` (AUTO + profils suspects) |
| `captchaTimeoutMinutes` | 1 à **1440** (24 h) avant expiration |
| `captchaMaxAttempts` / `captchaFailAction` | 3 / `KICK` ou `BAN` |

- **Pavé mélangé dans Discord** (`KEYPAD`) : le membre recopie le code en
  cliquant sur un pavé de 12 boutons re-mélangé à chaque essai ; les `custom_id`
  ne portent que la position, la correspondance reste en base.
- **Relance des non vérifiés** (`captchaReminderDays`, 0 = dimanche) : les jours
  choisis, à **18 h** heure du serveur, le rôle non vérifié est mentionné dans le
  salon du captcha puis le message est supprimé. Une relance par jour au plus.
- **`/reverify <membre>`** (aussi depuis le dashboard) : renvoie un membre au
  captcha. Il perd ses rôles (sauf `@everyone`, rôles gérés par Discord et rôle
  non vérifié) et les retrouve à la réussite. Permission `ModerateMembers`.
  Refusé sur un bot, soi-même, un membre placé au-dessus de soi ou un membre en
  Jail ; exige un captcha entièrement configuré.

### 5.1 Vérification par lien et Turnstile

Nouveau niveau `VerificationLevel.LINK` (avant `LOW`, `MEDIUM`, `HIGH`) : le
lien reçu par le membre l'identifie, un **captcha Cloudflare Turnstile** prouve
qu'il est humain, **sans connexion Discord**. Page dashboard `Verify.svelte`,
routes `/api/verify/:guildId/:token` (la clé publique n'est renvoyée que pour
le niveau `LINK`). Variables d'environnement : `TURNSTILE_SITE_KEY`,
`TURNSTILE_SECRET_KEY`, `TURNSTILE_HOSTNAMES` (facultatif, liste de domaines
acceptés). Les niveaux `LOW` à `HIGH` restent décrits dans
[`detection-double-comptes.md`](./detection-double-comptes.md) §6. Le nombre de
demandes de vérification est limité par modérateur.

---

## 6. Kotbo Vision

Code : [`visionService.ts`](../apps/bot/src/services/moderation/visionService.ts),
routes [`visionRoutes.ts`](../apps/bot/src/api/routes/dashboard/visionRoutes.ts).

Filtre d'images d'arnaque, actif par défaut (`visionEnabled`), indépendant du
filtre de liens. Chaque image (pièce jointe, embed, message transféré, sticker)
est comparée par empreinte à trois registres : le **catalogue global** (images
confirmées sur plusieurs serveurs), le **catalogue du serveur** (honeypot,
confirmations) et les **listes personnalisées** du staff.

- **Correspondance certaine** : message supprimé, auteur sanctionné
  (`visionSanction`, défaut `TIMEOUT`, `visionDurationMin` 1440), la variante
  rejoint le registre. MP à l'auteur (`visionNotifyMember`).
- **Correspondance incertaine** : signalée dans `visionReviewChannelId` où le
  staff tranche ; le message reste en place sauf `visionUncertainDelete`. Sans
  salon de vérification, rien ne se passe.
- **Historique des blocages** : table des images bloquées, visible dans le
  panneau Kotbo Vision du dashboard (`GET .../vision/blocks`), inclus dans
  l'export RGPD.

Pour le dataset scam, le honeypot et la promotion globale, voir les services
`scam*` et `honeypotProvisioning.ts`.

---

## 7. Jail

Code : [`jailService.ts`](../apps/bot/src/services/moderation/jailService.ts),
[`jailNickname.ts`](../apps/bot/src/services/moderation/jailNickname.ts).

Quarantaine par rôle : le rôle Jail (`jailRoleId`) est refusé sur tous les
salons, sauf `jailChannelId`. Les rôles du membre sont retirés
(`jailStripRoles`) et rendus à la levée ; la ligne `MemberJail` survit à un
départ pour reposer le rôle au retour. `source` : `MANUAL`, `SERVER_TAG`,
`ACCOUNT_AGE`, `DISCORD_QUARANTINE`, `HONEYPOT`, `VISION`, `TAG_AUTOMOD`.

**Cadenas** (`jailNicknameLock`) : un 🔒 est posé devant le pseudo du membre en
quarantaine (32 caractères max, sans couper un emoji) et retiré à la levée. Une
quarantaine ne se lève pas si Kotbo ne peut pas gérer le rôle ; la quarantaine
n'est pas perdue si l'alerte échoue.

---

## 8. Invitations

Code : [`inviteControlService.ts`](../apps/bot/src/services/moderation/inviteControlService.ts),
[`commands/utility/invites.ts`](../apps/bot/src/commands/utility/invites.ts).

| Commande | Rôle |
| --- | --- |
| `/invites stats [membre]` | Statistiques d'un membre |
| `/invites leaderboard [sans_suspectes]` | Classement, avec ou sans les arrivées suspectes |
| `/invites creer` | **Invitation avancée** |
| `/invites info <code>` | Créateur, serveur, usages, bannière du serveur |
| `/invites apercu [tri]` | Vue d'ensemble, graphique des invitations créées sur 15 jours |

**Création avancée** : expiration (max 7 jours), utilisations (0 à 100),
salon, invitation temporaire, jusqu'à **3 rôles** attribués à l'arrivée
(`role`, `role2`, `role3`), **liste d'accès** de membres autorisés (texte libre
ou fichier, 1000 identifiants au plus). Également disponible depuis le
dashboard (modale d'invitation, permissions recommandées).

**Plafond automatique** (`inviteAutoLimit` : `999`, `990` ou `950`, `null` =
désactivé) : Discord limite un serveur à 1000 invitations. Au-delà du plafond,
les invitations les **moins utilisées puis les plus anciennes** sont supprimées,
jamais celle qui vient d'être créée.

L'**Invite Guard** (`inviteGuardEnabled`, mode urgence, invitations unitaires
imposées, validation par le staff, seuil anti-spam de création, rôles exemptés)
est inchangé. La carte « le tag amène-t-il des membres ? » figure dans Analytics
et Invitations.

---

## 9. Journaux

Code : [`packages/shared/src/logEvents/index.ts`](../packages/shared/src/logEvents/index.ts),
[`events/advancedLogs.ts`](../apps/bot/src/events/advancedLogs.ts),
[`utils/logFormat.ts`](../apps/bot/src/utils/logFormat.ts), page `Logs.svelte`
(composant `LogEventRouting`).

### 9.1 Type par type et par famille

Chaque type de journal (`LOG_EVENTS`) se publie ou se coupe **individuellement**
et peut avoir son salon. Familles (`LOG_EVENT_CATEGORIES`) : `channels`, `roles`,
`server`, `members`, `messages`, `voice`, `emojis`, `moderation`, `automod`,
`security`, `accounts`. Un salon par famille s'enregistre dans
`Guild.logCategoryChannels` (absent = salon de logs `logChannelId`).

- Un type `interactive` porte des boutons d'action : le couper laisse les
  demandes en attente sans que personne ne les voie, le dashboard prévient.
- Un type avec `moduleChannel` garde la priorité du salon réglé dans son module.
- `automod_native_alert` est posé par Discord lui-même ; le changement s'applique
  à la resynchronisation des règles.
- `reaction_update` n'est pas publié tant qu'aucun réglage n'existe.
- Nouveaux types : pseudo, avatar, boost, réactions, `vision_blocked`,
  `member_tag_update` (les changements de tag vont dans les logs, plus dans les
  actions staff). Les messages éphémères ne sont plus journalisés.

### 9.2 Format, pièces jointes, mémoire

Réglages globaux (dashboard et API) :

| Champ | Valeurs |
| --- | --- |
| `logFormat` | `default` (embed en colonnes), `framed` (champs en blocs cités, lisible sur téléphone), `compact` (une ligne de texte) |
| `logAttachmentCopy` | Recopie des pièces jointes d'un message supprimé dans son log |
| `logMessageCacheHours` | Mémoire des messages pour les logs de suppression/édition : 1, 2 (défaut), 6, 12 ou 24 h |
| `logIgnoredChannelIds` | Salons sans log avancé |

Les longs textes supprimés ou modifiés sont joints en `.txt`. Le diff de
permissions tient compte d'`Administrator`. L'auteur d'une action est cliquable
dans le journal et la recherche ; les actions faites depuis le dashboard gardent
l'identifiant de leur auteur.

### 9.3 Boutons et fiches

Les logs de création/modification portent des boutons **Salon**, **Rôle** et
**Emoji** qui ouvrent les fiches `/channel info`, `/role info` et `/emojis info`
(§10.2).

---

## 10. Outils de modération

### 10.1 `/snipe`

Code : [`messageSnipeCache.ts`](../apps/bot/src/services/moderation/messageSnipeCache.ts),
[`commands/moderation/snipe.ts`](../apps/bot/src/commands/moderation/snipe.ts).

`/snipe [type] [salon]` (`deleted` ou `edited`, permission *Gérer les messages*)
montre les derniers messages supprimés ou modifiés d'un salon (10 au plus).
**Opt-in par serveur** (`Guild.messageCacheEnabled`), **en mémoire seulement**,
**30 minutes**, 25 entrées par salon ; rien n'est écrit en base et un
redémarrage efface tout. Les membres retirés via `/opt-out presence` ne sont
jamais mis en cache. Sans activation, la commande le dit et propose un bouton
d'activation aux administrateurs. Le même cache alimente `/casier fiche`.
Dans le dashboard : recherche de messages et réglage du cache.

### 10.2 Fiches `/role info`, `/channel info`, `/emojis info`

- `/role info <role>` : permissions **dangereuses**, salons concernés, réglages
  Kotbo liés ([`roleInfoCard.ts`](../apps/bot/src/services/moderation/roleInfoCard.ts)).
- `/channel info <salon>` : qui le voit, permissions, modules Kotbo
  ([`channelInfoCard.ts`](../apps/bot/src/services/moderation/channelInfoCard.ts)).
- `/emojis info <emoji>` : auteur, rôles, emplacements restants. `/emojis roles`
  restreint un emoji à des rôles.
- Écran **Hiérarchie des rôles** dans le dashboard.

### 10.3 Autres commandes

- `/nick <membre> [pseudo]` : change ou réinitialise un pseudo (permission
  *Gérer les pseudos* ; hiérarchie des rôles respectée, se renommer soi-même est
  permis ; 32 caractères max).
- `/modrecap` : récap de transparence à la demande (§11.3).

---

## 11. Signalements et transparence

Code : [`reportService.ts`](../apps/bot/src/services/moderation/reportService.ts),
[`reportIncidentPolicy.ts`](../apps/bot/src/services/moderation/reportIncidentPolicy.ts),
[`modTransparencyService.ts`](../apps/bot/src/services/moderation/modTransparencyService.ts).

### 11.1 Incidents

Les signalements (`/signal`, menu contextuel, bouton) sont regroupés en
**incidents** (réglages `reports*` de `RaidProtectionConfig`) :

| Réglage | Valeurs |
| --- | --- |
| `reportsGrouping` | `OFF` (un incident par signalement), `TARGET` (tout incident ouvert contre le membre, défaut), `WINDOW` (si le dernier date de moins de `reportsGroupingWindowH` h, 24 par défaut) |
| `reportsThreads` | Un **fil par incident** sous le message staff (carte du membre, contexte, messages supprimés du cache) |
| `reportsNotifyReporter` | MP au signalant : `OFF`, `HANDLED`, `VERDICT` (défaut), `DETAILED` (verdict + note) |
| `reportsTrustedRoleId` | **Rôle de confiance** : timeout préventif de 24 h et signalement urgent re-mentionnant `reportsModRoleId` |
| `reportsAbuseAction` | **Mauvais signalants** : `OFF`, `FLAG`, `BLOCK`, `WARN`, `TIMEOUT` après `reportsAbuseThreshold` (3) refus en `reportsAbuseWindowDays` (30) jours |

Catégories : message, profil, vocal, MP, arnaque, autre. Une sanction appliquée
au membre ferme les incidents ouverts contre lui. L'ancien bouton par
signalement règle l'incident qui le contient. Les rappels de rapport pointent la
sanction concernée, et le rapport s'ouvre par `?sanction=<id>`.

### 11.2 Transparence : récap et modlog public

- **Récap périodique** : chaque semaine (7 derniers jours) ou chaque mois (mois
  écoulé), publié à l'heure locale du serveur ; `/modrecap` le montre à la
  demande.
- **Modlog public** : chaque sanction (`WARN`, `TIMEOUT`, `KICK`, `BAN`,
  `TEMP_BAN`, `SOFTBAN`, `JAIL`) dans un salon public, filtrée par type et par
  source (`MANUAL`, `AUTOMOD`, `ANTISPAM`, `ANTISCAM`, `ANTIRAID`, `AI`,
  `OTHER`). **Jamais de preuve**. La raison n'est montrée que si le serveur l'a
  choisi et seulement pour une sanction **manuelle**, sans lien ni mention.
  *Shortcut* : la source est déduite par mots-clés de la raison, pas d'une
  colonne dédiée.

---

## 12. Console admin : recherche de personne

Réservé aux administrateurs du bot. Page dashboard `/admin/users`
(`admin/UserSearch.svelte`), route `GET /api/admin/users/search?q=`
([`adminUserSearchService.ts`](../apps/bot/src/services/analytics/adminUserSearchService.ts)) :
recherche par **identifiant Discord ou pseudo** et liste des serveurs où Kotbo a
vu la personne (source : `MemberProfile`, donc seulement les serveurs où Kotbo
est ou a été présent). **Chaque recherche est inscrite au journal d'audit.** Les
accès admin sont décrits dans [`centre-de-gestion-droits.md`](./centre-de-gestion-droits.md).

---

## 13. Santé des salons

Code : [`commands/admin/channelhealth.ts`](../apps/bot/src/commands/admin/channelhealth.ts),
`channel-health.prisma`.

Commande `/channelhealth` : `analyse` (lance une analyse), `activer`
(`salon-alertes`) / `desactiver` (le moniteur), `config` (seuils), `archiver
<salon>`. L'analyse tourne chaque nuit ; le **récap** ne part que s'il est activé
et le jour choisi, dans le fuseau du serveur.

- **Appliquer** : sur une suggestion d'archivage ou de découpage, le bouton fait
  l'action (au lieu de seulement marquer l'alerte). L'alerte est réservée avant
  l'action (pas de double découpage) et redevient à traiter si elle échoue.
- **Restaurer un salon archivé** : à l'archivage, Kotbo enregistre catégorie,
  rang et permissions (`channel_health_archives`). L'onglet *Alertes* liste les
  salons archivés par Kotbo avec un bouton *Restaurer* : retour dans sa
  catégorie (hors catégorie si elle a disparu), à son rang, avec ses permissions
  d'avant, sans les rôles supprimés entre-temps. Un salon restauré n'est pas
  reproposé à l'archivage pendant une période d'analyse.

---

## 14. Droits, RGPD et migrations

- Écritures sensibles réservées à la fonctionnalité propriétaire ; les
  modérateurs peuvent gérer les preuves et décider des appels de ban.
- Exports RGPD du membre : événements AutoMod Discord et AutoMod des tags,
  blocages Vision, retours et accès au dashboard, compte principal d'un groupe
  lié. Voir [`privacy/`](./privacy/).
- Les raisons publiées en modlog public sont nettoyées (liens, mentions).
- Plusieurs migrations de cette période ont été rendues **rejouables** pour que
  le rattrapage au démarrage aille au bout (captcha, appels, sondages, 0225 à
  0302).
