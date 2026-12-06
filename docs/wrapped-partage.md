# Kotbo Wrapped 2026 : partage, aperçu Discord et annonce

Vague 3 du chantier. Elle couvre les images de partage, la page d'aperçu des liens, l'annonce du lancement par le bot
et leurs réglages. Le calcul des snapshots, l'API de lecture et la console admin sont décrits ailleurs (vague 1) ; les
stories et pages publiques sont côté dashboard (vague 2).

## Principe de confidentialité

- Rien n'est lu sans passer par les lectures publiques du Wrapped (`readPublicShared`, `readPublicServer`) : jeton
  révoqué, verrou fermé, serveur non public ou erreur de lecture donnent TOUS la même carte générique, en HTTP 200
  (octets identiques), pour qu'on ne puisse pas deviner si un jeton a existé.
- Les images ne montrent que des chiffres et libellés du snapshot. Jamais de contenu de message. Le podium et les
  complices (membres nommés) ne sortent jamais, ni dans la page ni dans les images.
- Les avatars, icônes et bannières ne sont chargés que depuis le CDN Discord (`discordapp.com/net`, `discord.com`,
  https), avec un délai de 2,5 s ; sinon une initiale les remplace.

## Routes publiques (sans authentification)

| Méthode | Chemin | Rôle |
| --- | --- | --- |
| GET | `/api/og/wrapped/:jeton.png` | Affiche 1200 x 630 d'un Wrapped membre partagé |
| GET | `/api/og/wrapped/server/:guildId.png` | Affiche du Wrapped serveur public |
| GET | `/api/og/wrapped/:jeton/card/:n.png` | Carte carrée 1080 de la mosaïque, `n` de 0 à 3 (membre : retombe sur l'affiche) |
| GET | `/api/og/wrapped/server/:guildId/card/:n.png` | Idem pour le serveur |
| GET | `/api/og/wrapped/:jeton/slide/:n.png` ou `recap.png` | Image 1080 x 1920 d'une slide, ou carte récap |
| GET | `/api/og/wrapped/server/:guildId/slide/:n.png` ou `recap.png` | Idem pour le serveur |
| GET | `/w/:jeton`, `/w/s/:guildId` | Page Open Graph / Twitter / oEmbed / component embed, redirige les humains. `?layout=mosaic` choisit la mosaïque (serveur) |

Les index de slides sont ceux des slides du snapshot qui ont un chiffre à montrer, dans l'ordre du récit : `intro`, `end`, `accomplices`, `staff` et `podium` n'ont pas d'image. Hors bornes : carte générique.

Le proxy du dashboard envoie déjà les robots sociaux sur `/api/og/preview?path=<chemin demandé>`. Un routeur monté
AVANT le routeur OG (`ogWrapped.ts`) prend les chemins `/w/...` sur `/api/og/preview` et `/api/og/oembed`, sans toucher
à `nginx.conf`. Le dashboard doit donc servir sa page publique aux mêmes chemins : `/w/:jeton` et `/w/s/:guildId`.

### Caches et limites

- Rendu : cache LRU en mémoire (48 images), clé = version du dessin + version du snapshot (`computedAt`) + variante.
  Deux rendus en parallèle au plus, 8 s maximum par rendu (Discord abandonne vers 10 s).
- HTTP : `ETag` stable (304 sur `If-None-Match`), `Cache-Control: public, max-age=900` (images), 300 s pour le
  générique et la page. En cas d'échec de rendu, repli sur l'affiche générique en `max-age=60` (503 seulement si même le
  générique échoue).
- Débit : 60 requêtes par minute et par IP sur ces routes (429 au-delà).
- Changer le dessin : incrémenter `SHARE_RENDER_VERSION` (`shareRender.ts`).

## Ce que Discord affiche (doc officielle, `docs.discord.com/developers/link-previews`)

Utilisé, parce que documenté :

- `twitter:card = summary_large_image` : texte avec grande image dessous ; `theme-color` (`#RRGGBB`) colore la barre.
- `og:image` avec largeur, hauteur, type et alt ; plusieurs `og:image` donnent une galerie de 4 au plus.
- `author_name` seulement via oEmbed (le nom du serveur au-dessus du titre).
- Titre : 70 octets ou 3 lignes ; description : 350 octets ; cache Discord d'environ 30 min (version dans l'URL).
- Component embed : un Container unique, Text Display, Media Gallery (10 images au plus), Action Row de boutons-liens
  (style 5), charge utile de 3 000 octets au plus, tout (page et images) en moins de 10 s. Les OG restent en repli.
- Les images de la galerie doivent avoir une extension d'image dans l'URL : d'où les `.png`.

Non utilisé : la vidéo (concept C), hors vague.

### À confirmer avec l'Embed Debugger (beta)

1. Le component embed est bien pris (et non le repli OG) avec `<script id="discord:component-embed">` + une
   `media_gallery` d'une image `1200x630` : rognage, couleur `accent_color`.
2. L'URL d'image avec `?v=...` après `.png` est acceptée par la galerie (extension lue sur le chemin).
3. Mosaïque : rendu de 4 images 1080 en galerie de composants, et du repli (4 `og:image`).
4. Le nom du serveur en `author_name` (oEmbed) est affiché, et sans doublon avec le titre.
5. Lien privé/révoqué : la carte générique s'affiche bien, sans nom ni chiffre.
6. Délai : première récupération à froid (rendu + avatar) sous 10 s.
7. Cache : un second partage avec `?v=` différent met à jour l'aperçu.

## Annonce du lancement par le bot

Un message en Components V2 (texte d'accroche, affiche du Wrapped du serveur en pièce jointe, bouton lien « Voir le
Wrapped ») posté le jour J dans le salon d'annonce de chaque serveur éligible. Français ou anglais selon la langue du
serveur (`messages/fr.json`, `en.json`, clés `wrapped_announce_*`). L'affiche est jointe au message : elle ne dépend
pas du fait que le serveur ait rendu sa page publique.

- Éligible : statistiques activées, module Analytics actif, parcours complet (seuils atteints), verrou du Wrapped ouvert,
  annonce non désactivée par un admin du serveur. Sinon : rien d'envoyé, rien d'inscrit (l'état peut changer).
  Un serveur au parcours « petit serveur » est écarté pour de bon et journalisé.
- Salon : choix de l'admin, sinon salon système, sinon premier salon public, sinon premier salon utilisable. Le bot doit
  voir le salon, y écrire et y joindre un fichier ; sinon passage au suivant, et échec journalisé s'il n'y en a aucun.
- Idempotence : une ligne par serveur sert de journal et de verrou (voir stockage). Jamais deux fois. Échec retenté jusqu'à
  3 fois (une erreur Discord d'accès ou de salon disparu ne l'est pas). Envoi interrompu (`PENDING` de plus de 15 min)
  repris. Risque résiduel connu : un crash entre l'envoi et l'écriture du journal peut produire un doublon.
- File : toutes les 10 minutes, dans les 72 h après l'heure J seulement, 30 serveurs au plus par passage, 1,2 s entre deux
  envois. Le passage suivant reprend où le précédent s'est arrêté.
- Les membres du staff du serveur (50 au plus) reçoivent une notification dans la boîte du dashboard (`notify`, sans MP) une fois le
  message posté. `notifyBroadcastToDashboardUsers` n'a pas été réutilisé : il est global et lié à une MAJ.
- Le bouton ouvre `dashboardLink('/wrapped', guildId)`, c'est-à-dire `<dashboard>/wrapped?guild=<id>`.

### Stockage sans migration

Pas de table dédiée : les lignes vivent dans `wrapped_snapshots` avec `year = 202600` (`ANNOUNCE_YEAR`) et `kind`
`announce` (journal) ou `announce_cfg` (réglage du serveur). L'année réservée les garde hors du recalcul nocturne, du
gel, de la purge et de la console du Wrapped. Si l'on veut une vraie table plus tard, seul `prismaStore` change.

### Réglage par serveur (administrateurs du serveur, session dashboard)

| Méthode | Chemin | Corps |
| --- | --- | --- |
| GET | `/api/user/wrapped/guilds/:guildId/announce` | réponse `{ settings: { enabled, channelId }, announced }` |
| PUT | `/api/user/wrapped/guilds/:guildId/announce` | `{ enabled?: boolean, channelId?: string \| null }` |

Droit : `canManageSettings`. Le salon doit être un salon où le bot peut écrire. Écriture auditée (journal du serveur).

### Console admin bot (`/api/admin/wrapped-announce/*`, droits administrateur bot, actions auditées)

| Méthode | Chemin | Rôle |
| --- | --- | --- |
| GET | `/status` | date J, fenêtre ouverte ou non, bilan par statut, 100 derniers journaux |
| POST | `/test` `{ guildId, channelId }` | message de test vers un salon précis ; ni journal ni notification ; ignore l'éligibilité |
| POST | `/send` `{ guildId }` | annonce un serveur maintenant (idempotent, ignore la fenêtre) |
| POST | `/run` | passage du cron maintenant (respecte la fenêtre) |
| DELETE | `/guilds/:guildId` | efface le journal d'un serveur pour pouvoir le réannoncer (beta) |

L'interface viendra plus tard dans la console admin.

## Variables d'environnement

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `WRAPPED_ANNOUNCE_AT` | `2026-12-25T09:00:00Z` (10 h à Paris) | Heure J de l'annonce (ISO). Pour la beta : mettre une date proche |
| `WRAPPED_PUBLIC_FROM` | voir vague 1 | Ouverture publique : sans elle, l'annonce n'est pas éligible |

## Tests à faire sur la beta

1. Générer le snapshot serveur et un snapshot membre, partager le membre, ouvrir `/w/<jeton>` : HTML attendu.
2. Coller le lien dans un salon de test et dans l'Embed Debugger (points ci-dessus) ; même chose pour `/w/s/<guildId>`
   avec `?layout=mosaic`.
3. Révoquer le partage puis rouvrir : la carte générique s'affiche (après expiration du cache Discord, ou avec `?v=`).
4. `POST /api/admin/wrapped-announce/test` vers un salon de test : message, image, bouton, anglais en changeant la langue
   du serveur.
5. Mettre `WRAPPED_ANNOUNCE_AT` dans le passé proche, `POST /run` : un seul message par serveur ; relancer : aucun doublon.
6. Retirer au bot la permission d'écrire : échec journalisé sans erreur ; la réaccorder puis `POST /send` : envoi.
7. Désactiver l'annonce depuis le réglage du serveur : rien n'est envoyé.
8. Mesurer le temps de réponse à froid de l'affiche (avatar compris), sous les 10 s de Discord.

## Fichiers

- Rendu : `apps/bot/src/services/wrapped/share/shareRender.ts`, `shareSubject.ts`, `shareSource.ts`, `shareMeta.ts`.
- Routes publiques : `apps/bot/src/api/hono/routes/public/ogWrapped.ts`.
- Annonce : `apps/bot/src/services/wrapped/share/wrappedAnnounce.ts`, routes `api/routes/wrappedAnnounce.ts` et
  `api/routes/admin/wrappedAnnounce.ts`, cron `wrapped-announce` dans `events/crons.ts`.
- Tests : `apps/bot/src/tests/unit/wrappedShare.test.ts`, `wrappedAnnounce.test.ts`.

## Côté dashboard (vague 4)

- Images de partage : `lib/wrapped/shareImages.ts` appelle les routes `slide/:n.png` et `recap.png`. `n` est le rang parmi
  les slides du snapshot qui ont une image (`shareSlideIndex` refait le tri du bot : `intro` membre, `end`,
  `accomplices`, `staff`, `podium` et un climat sans moyenne Pulse n'en ont pas). Une image n'est demandée que si le lien
  est public (jeton partagé, ou Wrapped serveur public) : sinon le serveur répondrait la carte générique en HTTP 200.
  Dans tous les autres cas, ou sur erreur, le canvas de `shareImage.ts` prend le relais.
- Mise en page du lien (`?layout=mosaic`) : choix « Affiche / Mosaïque » dans la feuille de partage du Wrapped serveur.
- Annonce : carte « Annonce du Wrapped » dans Pages publiques (`/public-pages`), et panneau d'actions dans
  `/admin/wrapped` (test, envoi réel, passage du cron, effacement du journal, chacun avec confirmation).
- Statut léger : `stores/wrapped.svelte.ts` lit `GET /api/user/wrapped/guilds/:guildId/status` ; le Wrapped membre n'est
  lu (et calculé) qu'au lancement.
- Réactions : `stores/wrappedReactions.svelte.ts` et `ReactionBar.svelte`, Wrapped serveur d'un membre connecté seulement.
  Les types de ces routes sont provisoires dans `lib/api/wrapped.ts` jusqu'à leur arrivée dans `packages/contracts`.
