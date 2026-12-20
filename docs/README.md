# Documentation Kotbo

Documentation technique et fonctionnelle du bot Kotbo.

## Modules

- [`giveaways-conditions.md`](./giveaways-conditions.md) - Conditions de
  participation par giveaway : types, logique ET/OU, vérification, événement
  Discord planifié.
- [`automatisations-embeds-classements.md`](./automatisations-embeds-classements.md) -
  Classements dans les textes, embeds enrichis, messages privés en embed,
  conditions sur la photo de profil et le score de risque.
- [`detection-double-comptes.md`](./detection-double-comptes.md) - Détection de
  doubles comptes, analyse comportementale intelligente, vérification OAuth,
  commandes, dashboard et modèle de données.
- [`site-communautaire-spec.md`](./site-communautaire-spec.md) - Site public de
  chaque serveur : vitrine, démarches, modules du bot, wiki et blog.
- [`outgoing-webhooks.md`](./outgoing-webhooks.md) - Webhooks sortants : format
  de la requête, signature et événements.
- [`pages-publiques.md`](./pages-publiques.md) - Classements, clans et giveaways
  publics : coque commune et personnalisation de l'apparence par serveur.

## Modules fonctionnels

- [`tickets.md`](./tickets.md) - Tickets : types, attribution, validation,
  transfert, base de connaissances, IA, transcriptions, intégrations.
  L'API REST est dans [`api-tickets.md`](./api-tickets.md).
- [`tournois-loteries-evenements.md`](./tournois-loteries-evenements.md) -
  Tournois, loteries et événements (avent, chasse aux œufs, événements Discord).
- [`moderation-securite.md`](./moderation-securite.md) - Sanctions, AutoMod,
  antispam, vérification, Kotbo Vision, Jail, invitations, journaux.
- [`staff-planning-recrutement.md`](./staff-planning-recrutement.md) - Grades,
  pôles, absences, planning, recrutement, tutorat, listes de suivi.
- [`bien-etre.md`](./bien-etre.md) - Suivi confidentiel (`/confidentiel`) :
  accès, signalements, dossiers, chiffrement, RGPD.
- [`analytics-studio-communaute.md`](./analytics-studio-communaute.md) -
  Analytics v3, images de stats, Studio, anniversaires, économie, quêtes,
  onboarding. Stickers : [`studio-stickers.md`](./studio-stickers.md).
- [`plateforme-reseaux-licence-api.md`](./plateforme-reseaux-licence-api.md) -
  API Hono, réseaux de serveurs, facturation, licence auto-hébergée.

## Dashboard, accès et intégrations

- [`kotbo-ui.md`](./kotbo-ui.md) - Bibliothèque partagée **Kotbo-UI (`@kotbo/ui`)**
  par module (`@kotbo/ui`, `/analytics`, `/icons`, `/styles`), pont i18n Paraglide,
  sous-exports JS purs et intégration AegisAI.
- [`centre-de-gestion-droits.md`](./centre-de-gestion-droits.md) - Droits du
  dashboard par rôle, copie des droits, rôles automatiques, fiche membre par rôle.
- [`mcp-droits-et-outils.md`](./mcp-droits-et-outils.md) - Droits des clés MCP par
  module, page Intégrations, outils anti-raid et styles de rôles.
- [`domaines-perso.md`](./domaines-perso.md) - Dashboard sur le domaine d'un
  serveur en offre Plus.

## Facturation et acquisition

- [`stripe.md`](./stripe.md) - Mise en place de Stripe de zéro : comptes, clés,
  produits et prix, webhook, passage en production, exploitation et dépannage.
- [`acquisition-analytics-spec.md`](./acquisition-analytics-spec.md) - Tunnel
  d'acquisition et statistiques commerciales de `/admin/analytics`.

## Gouvernance des données

- [`privacy/`](./privacy/) - Registre des traitements, intérêts légitimes,
  dépistage AIPD et procédure de droits (RGPD).

## Notes de version

- [Releases GitHub](https://github.com/Kotbo-Bot/Kotbo/releases) - Notes de chaque
  version, avec les migrations et variables à prévoir pour les instances
  auto-hébergées.
