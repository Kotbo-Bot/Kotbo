# Registre synthétique des traitements

| Traitement | Rôle de Kotbo | Personnes et données | Base / instruction | Destinataires |
|---|---|---|---|---|
| Compte dashboard | Responsable | Administrateurs : identifiant, nom, avatar, serveurs accessibles, session | Exécution du service et sécurité | Équipe Kotbo, Discord, hébergeurs |
| Gestion communautaire | Sous-traitant | Membres : profil Discord, activité, rôles, participation | Instruction du responsable via les modules activés | Staff autorisé du serveur |
| Modération et comptes liés | Sous-traitant | Membres et modérateurs : sanctions, motifs, preuves, associations | Instruction du serveur, généralement intérêt légitime du responsable | Modérateurs autorisés |
| Staff et candidatures | Sous-traitant | Candidats et staff : réponses, notes, absences, réunions, évaluations | Instruction du serveur | Responsables staff autorisés |
| Tickets et formulaires | Sous-traitant | Demandeurs : contenu, pièces jointes, transcript, réponses | Instruction du serveur | Staff chargé du dossier |
| Sécurité et erreurs | Responsable | Utilisateurs : IP de vérification, événements de sécurité, erreurs et contexte | Intérêt légitime à sécuriser et maintenir le service | Équipe Kotbo, Cloudflare, Sentry si activé |
| Statistiques techniques globales | Responsable | Compteurs agrégés de modules et performances | Intérêt légitime à piloter le service | Équipe Kotbo |
| Mesure d'audience et tunnel d'acquisition | Responsable | Visiteurs et admins : identifiant session éphémère (visitorId), HMAC d'acteur, canal de provenance | Intérêt légitime & exemption CNIL (sans traceur publicitaire, durée brève, opt-out direct) | Équipe Kotbo |
| Facturation et commandes | Responsable | Acheteurs : identifiant client Stripe, factures, consentement horodaté | Exécution du contrat (art. 6-1-b) & obligations comptables (L123-22 C. com.) | Équipe Kotbo, Stripe |

## Agrégats d'activité par membre

Collectés seulement si la collecte analytique du serveur est active, sans aucun contenu de message : compteurs quotidiens (messages, vocal, réactions), messages par heure (UTC), XP et pièces gagnées, objets fabriqués et réactions reçues par jour, rôles reçus, changements de grade staff, minutes de vocal partagées par paire de membres, réactions reçues par message (sans auteur) et journal des épisodes de raid (sans identifiant de membre). Les tables fines sont purgées après 800 jours ; toutes sont supprimées avec le serveur. Une photo unique de l'XP et du solde sert de point de départ à la rétrospective annuelle. Les compteurs sont inclus dans l'export RGPD.

## Kotbo Wrapped (bilan annuel)

Traitement dérivé des agrégats ci-dessus, sans contenu de message : un snapshot JSON par membre et par serveur, par serveur, par utilisateur (global) et pour le staff, recalculé chaque nuit jusqu'au 31/12/2026 puis figé. Le Wrapped d'un membre est privé (lisible par lui seul) ; il devient public uniquement par un lien à jeton que le membre crée et peut révoquer. Le Wrapped d'un serveur est lisible par ses membres, public seulement si un administrateur l'active ; la fiche staff d'un modérateur n'est lisible que par lui et par les administrateurs (consultation des administrateurs journalisée). Les membres partis n'y figurent pas nommément. Les membres peuvent aussi poser des réactions emoji (liste blanche de six) sur les slides du Wrapped serveur : une ligne par serveur, slide, emoji et membre, exposée uniquement en compteurs agrégés, jamais en liste nominative. Le bot peut annoncer le Wrapped du serveur dans un salon (réglage et journal par serveur, sans donnée de membre). Conservation : tant que le serveur existe, supprimé avec lui (cascade, réactions et annonce comprises) et sur suppression des données du membre ; inclus dans l'export RGPD. Texte public correspondant : [docs/wrapped-confidentialite.md](../wrapped-confidentialite.md). Aucun traitement si les statistiques du serveur sont désactivées. Détail : [docs/wrapped.md](../wrapped.md).

Pour chaque serveur, l'administrateur complète ce registre avec ses finalités exactes, bases légales, destinataires et durées. La politique publique et le DPA constituent les références externes.
