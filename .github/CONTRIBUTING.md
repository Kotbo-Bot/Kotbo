# Guide de Contribution à Kotbo 🤖

Merci de l'intérêt que tu portes à Kotbo ! Pour que le projet reste propre et gérable, voici les règles à suivre pour contribuer.

## 📜 Rappel de la Licence
Kotbo utilise une licence **Source-Available**. Tu es autorisé à forker le projet et à le faire tourner en local **uniquement pour développer et tester tes modifications**. Toute utilisation personnelle régulière ou commerciale du code est interdite.

## 🛠️ Comment contribuer ?

1. **Trouve ou crée une Issue :** Vérifie que le bug ou la fonctionnalité n'est pas déjà en cours de traitement.
2. **Fork & Clone :** Crée un fork du dépôt et clone-le sur ta machine.
3. **Configuration locale :** 
   - Installe les dépendances (ex: `npm install` ou selon ta stack).
   - Configure tes variables d'environnement (`.env`).
4. **Code :** Crée une branche selon la convention ci-dessous, puis fais des commits au fur et à mesure.
5. **Ouvre une Pull Request :** Remplis le template de PR en veillant à bien cocher la case de validation de la licence.

## 🌿 Convention de branches
Format : `type/sujet-en-kebab-case`, en minuscules et sans espace.

- `feat/` : nouvelle fonctionnalité (ex: `feat/analytics-refonte`)
- `fix/` : correction de bug (ex: `fix/bot-anglais`)
- `chore/` : maintenance, outillage, nettoyage

`main` est la branche stable. `recette` est la branche d'intégration où le travail est testé avant de partir sur `main`. Pars de `recette` et ouvre ta PR vers elle, sauf indication contraire d'un mainteneur.

## ✍️ Convention de commits
Format [Conventional Commits](https://www.conventionalcommits.org/), message **en français** :

```
type(portée): description à l'indicatif, sans point final
```

- **Types :** `feat`, `fix`, `perf`, `test`, `style`, `chore`, `revert`
- **Portée :** le module ou la zone touchée (`tickets`, `dashboard`, `bot`, `ci`…)
- **Exemples :**
  - `feat(tickets): alertes SLA avant et après l'échéance, avec montée de priorité`
  - `fix(ci): typage, lint et traduction « Avis introuvable »`
  - `perf(bot): caches des bans et des stages désactivés`
- Un changement cohérent par commit, pas un seul gros commit final.
- N'indexe que tes fichiers (`git add <fichiers>`), jamais `git add -A`.
- Pas de trailer `Co-Authored-By` ni de mention d'outil généré.

## 💬 Des questions ?
Si tu as un doute sur une feature avant de commencer à coder, n'hésite pas à ouvrir une issue de discussion ou à venir en parler directement sur notre serveur Discord !
