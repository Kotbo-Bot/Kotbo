# Studio : éditeur de stickers

Page `apps/dashboard/src/pages/Stickers.svelte`, éditeur `lib/components/studio/StickerEditor.svelte`, rendu `lib/studio/sticker.ts`.

## Principe

Le sticker est un carré de 320 × 320 px, transparent, composé de **calques**. Le premier de la liste est le plus bas, le dernier est au-dessus. Le rendu est un SVG converti en PNG au moment de l'envoi (max 512 Ko, 20 calques).

## Types de calques

| Type | Contenu |
| --- | --- |
| Texte | Texte de 20 caractères max, centré sur le calque |
| Image | PNG, JPEG, GIF (première image) ou WebP, ramenée à 1 024 px puis à 75 % du carré |

## Modifications de style possibles

Rendues en attributs SVG, donc identiques à l'aperçu et au PNG exporté.

| Réglage | Calques | Plage | Propriété SVG |
| --- | --- | --- | --- |
| Couleur du texte | texte | hex `#rrggbb` | `fill` |
| Couleur du contour | texte | hex `#rrggbb` | `stroke` (épaisseur = 18 % de la taille, `paint-order: stroke`, `stroke-linejoin: round`) |
| Taille | texte | 12 à 300 px | `font-size` (police `BANNER_FONT`, graisse 800) |
| Largeur / hauteur | image | min 16 px, proportions gardées à la poignée | `width` / `height` |
| Rotation | tous | 0 à 359°, aimantée à 0 / 90 / 180 / 270° | `transform="rotate(a x y)"` autour du centre |
| Opacité | tous | 0,1 à 1 | `opacity` |
| Position | tous | 0 à 320 px (centre du calque) | `x`, `y` |
| Dégradé | texte | 2ᵉ couleur hex (vertical, haut → bas) | `<linearGradient>` en `fill` |
| Flou | tous | 0 à 12 px | `<feGaussianBlur>` |
| Ombre portée | tous | couleur hex, décalage 4/4, flou 4, opacité 0,8 | `<feDropShadow>` |
| Visibilité | tous | masqué ou non | calque non rendu |

Dégradé, flou et ombre sont définis dans `layerDefs` (un `<filter>` / `<linearGradient>` par calque, id dérivé de celui du calque). Pour un nouvel effet, ajouter le champ à `StickerLayer`, sa valeur par défaut dans `newStickerLayer`, son rendu ici et son contrôle dans l'éditeur.

## Interactions

- Clic sur un calque : sélection. Glisser : déplacement.
- Poignée carrée (coin bas droit) : redimensionnement, le coin opposé reste en place. Poignée ronde (au-dessus) : rotation.
- Annuler / rétablir : boutons de la barre d'outils, Ctrl+Z, Ctrl+Y ou Ctrl+Maj+Z (50 pas ; un pas par geste, par saisie de texte ou par curseur).
- Clavier : flèches = 1 px, Maj + flèches = 10 px, Suppr = supprimer le calque.
- Panneau Calques : masquer, monter, descendre, dupliquer, supprimer.

## Limites connues

- Un GIF importé est figé sur sa première image : Discord accepte les stickers animés (APNG) mais pas cet éditeur.
