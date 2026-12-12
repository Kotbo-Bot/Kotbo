# Kotbo Wrapped 2026 : texte pour la politique de confidentialité

La politique publique (`https://kotbo.fr/privacy`) n'est pas dans ce dépôt : le site vitrine est hébergé ailleurs, et le
dashboard ne fait que pointer vers elle (`PRIVACY_POLICY_URL` dans `apps/bot/src/commands/utility/privacy.ts`). Rien n'a
donc été modifié côté site. Le texte ci-dessous est à ajouter tel quel, comme une section « Kotbo Wrapped », dans la
politique publique, avant l'ouverture du 25 décembre 2026. Il suit le registre `docs/privacy/processing-register.md`.

---

## Kotbo Wrapped (bilan annuel)

**Ce que c'est.** Le Kotbo Wrapped est un bilan de ton année sur un serveur Discord qui utilise Kotbo : tes messages,
ton temps de vocal, ta plus longue série de jours actifs, tes heures et salons préférés, tes réactions, tes niveaux, tes
rôles obtenus, ta participation aux évènements et giveaways, puis un « archétype » attribué par des règles fixes (ni
hasard ni intelligence artificielle). Le serveur a aussi un bilan collectif, et le staff un bilan d'équipe.

**Données utilisées.** Uniquement des compteurs d'activité déjà collectés par les statistiques du serveur : nombres de
messages, minutes de vocal, réactions, messages par heure, XP et pièces gagnés, rôles obtenus, minutes de vocal partagées
avec d'autres membres, changements de grade pour le staff. Kotbo n'utilise **jamais le contenu de tes messages** pour le
Wrapped. Les autres membres ne sont jamais nommés dans un Wrapped partagé ou public.

**Finalités et base légale.** Te restituer un bilan de ton activité, et faire vivre la communauté du serveur. Kotbo agit
pour le compte du serveur, qui a activé les statistiques : le traitement repose sur l'instruction du serveur et l'intérêt
légitime à proposer cette fonctionnalité, sans traceur publicitaire ni revente de données.

**Qui peut le voir.**
- Ton Wrapped membre est **privé** : toi seul peux l'ouvrir.
- Tu peux le **partager** en créant un lien que tu choisis de diffuser. Ce partage est explicite et **révocable à tout
  moment** : retirer le lien le fait cesser de fonctionner immédiatement. Un lien partagé affiche ton pseudo, ton avatar et
  tes chiffres, sans les autres membres.
- Le Wrapped du serveur est lisible par ses membres ; une version publique n'existe que si un administrateur du serveur
  l'active, et elle ne nomme aucun membre.
- La fiche staff d'un modérateur n'est lisible que par lui et par les administrateurs du serveur ; la consultation par
  les administrateurs est journalisée.
- Les aperçus de liens (images 1200 × 630 ou verticales) n'affichent que des chiffres et libellés. Un lien privé, révoqué
  ou inconnu affiche la même carte générique, sans nom ni chiffre. Tu peux demander l'aperçu en français ou en anglais.
- Les réactions emoji posées sur le Wrapped d'un serveur sont comptées par slide et par emoji ; seul chaque membre voit
  les siennes, personne n'est jamais listé.

**Durées de conservation.**
- Les bilans sont recalculés chaque nuit jusqu'au 31 décembre 2026 (23 h, heure de Paris), puis **figés** : ils ne sont
  plus recalculés et ne bougent plus.
- Les compteurs détaillés dont ils sont tirés (par jour, par heure, par paire de membres en vocal, par rôle) sont purgés
  après 800 jours. Le compteur quotidien global par membre est conservé tant que le serveur existe.
- Les snapshots, réactions et journaux d'annonce sont conservés tant que le serveur utilise Kotbo, supprimés avec lui, et
  effacés sur demande (ci-dessous).
- Les liens de partage vivent jusqu'à leur révocation ou la suppression de tes données.

**Tes droits.** Tu peux demander l'accès (le Wrapped, les réactions et les compteurs sont inclus dans l'export de tes
données), la rectification, l'opposition et l'**effacement** de ton Wrapped et des collectes qui l'alimentent. Écris à
`privacy@kotbo.fr` depuis ton compte ou en indiquant ton identifiant Discord (la commande `/privacy` le donne), et précise
les serveurs concernés. Nous traitons la demande sous un mois. L'effacement supprime tes snapshots (donc tes liens de
partage), tes réactions, tes compteurs par heure, gains, rôles obtenus, XP et solde de référence, ta présence en vocal
partagé et ton historique de grades dans le Wrapped. Tu peux aussi saisir la CNIL.

**Désactivation.** Un administrateur peut couper les statistiques du serveur (option « analytics ») : plus aucune donnée
n'est collectée pour ce serveur et il n'a aucun Wrapped, ni pour les membres ni pour le serveur. Tu peux aussi, à titre
individuel, utiliser `/opt-out` pour ce que la commande permet de couper.

**Annonce.** Le 25 décembre 2026, Kotbo peut poster dans le salon d'annonce du serveur un message avec l'affiche du
Wrapped du serveur (chiffres collectifs, aucun membre nommé). Un administrateur peut désactiver cette annonce ou choisir
le salon.
