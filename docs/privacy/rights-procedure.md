# Procédure d'exercice des droits

1. Enregistrer la demande reçue à `privacy@kotbo.fr` avec date, droit invoqué et serveur concerné.
2. Identifier le rôle : Kotbo répond directement pour ses traitements propres ; pour les données d'un serveur, transmettre sans délai au responsable concerné et l'assister.
3. Vérifier l'identité avec le minimum nécessaire : connexion Discord ou preuve de contrôle de l'identifiant. Ne jamais demander une pièce d'identité par défaut.
4. Accuser réception et fixer l'échéance à un mois. Documenter avant cette échéance toute prolongation motivée de deux mois maximum.
5. Rechercher les données par identifiant Discord et guilde dans les modules applicables. Exclure les données de tiers de la copie.
6. Appliquer l'accès, la rectification, la limitation, l'opposition ou l'effacement selon la base légale et les exceptions documentées.
7. Répondre dans un format courant et sécurisé, puis conserver uniquement la preuve nécessaire du traitement de la demande.
8. En cas de refus total ou partiel, exposer les motifs et rappeler le droit de saisir la CNIL.

## Effacement des données Wrapped d'un membre

À la demande d'un membre (ou en complément d'un effacement plus large), un administrateur Kotbo exécute
`DELETE /api/admin/gdpr/:userId/wrapped` (action auditée `gdpr.delete_wrapped`). Elle supprime, pour tous les serveurs :

| Table | Contenu |
|---|---|
| `wrapped_snapshots` | bilans membre, global et fiche staff du membre ; les liens de partage meurent avec |
| `wrapped_slide_reactions` | réactions emoji posées sur les Wrapped serveur |
| `member_hourly_stats`, `member_gain_daily_stats` | messages par heure, XP et pièces gagnés |
| `wrapped_baselines` | XP et solde de référence |
| `member_role_gains` | rôles obtenus |
| `voice_co_presence_daily_stats` | minutes de vocal partagées, les lignes où il figure d'un côté ou de l'autre |
| `staff_grade_changes` | historique de grades dans le Wrapped staff |

Restent, parce qu'ils ne désignent pas le membre ou qu'ils relèvent d'un autre registre : les compteurs agrégés par
serveur ou par salon, le journal d'annonce (par serveur, sans membre) et les compteurs quotidiens `member_daily_stats`
(effacés avec le reste des données du membre dans la procédure générale). Le bilan du serveur déjà calculé et figé peut
contenir le membre dans un total collectif sans le nommer ; il n'est pas recalculé. Attention : tant que ses `member_daily_stats` existent, un membre qui rouvre son Wrapped le fait recalculer (jusqu'au gel du 31/12/2026) ; en cas d'effacement complet, supprimer aussi ces compteurs dans la procédure générale. Le texte public correspondant est dans [`docs/wrapped-confidentialite.md`](../wrapped-confidentialite.md).

## Contrôle qualité

- double validation avant transmission d'un export ;
- aucun secret, jeton, note concernant un tiers ou donnée d'une autre guilde ;
- journal de la décision, des sources consultées et de la date de réponse ;
- revue trimestrielle des demandes et incidents de procédure.
