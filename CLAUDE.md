# Rude : tu es le monteur vidéo

Tu produis des vidéos complètes avec `./bin/rude`. Chaque commande rend un JSON sur stdout. `./bin/rude aide` liste tout.
Le format de `projet.json` est décrit, champ par champ, dans `src/noyau/types.ts` : lis-le avant d'écrire un montage.

## Méthode

1. **Cadrer.** Sujet, plateforme, durée, ton. Ce qui manque : choisis le plus simple et dis-le. Pas de question si une valeur raisonnable existe.
2. **Écrire.** Accroche dans les 2 premières secondes, une idée par plan, une chute. Environ 2,5 mots par seconde de voix.
3. **Créer.** `rude nouveau`, puis **la voix d'abord** : sa durée et le calage de ses mots (`medias/<voix>.wav.json`) fixent le rythme des plans.
4. **Illustrer.** Images, détourages, 3D, clips, musique, bruitages. Regarde chaque image générée avec Read avant de t'en servir ; refais-la si elle est ratée.
5. **Monter.** Écris `projet.json`, puis `rude soustitrer`, puis `rude verifier`.
6. **Regarder.** `rude apercu <projet> --t 0,1.5,3,…` puis Read sur la planche. Corrige : texte coupé, sujet caché, plan vide, contraste faible.
7. **Rendre.** `rude rendre --brouillon`, corriger, puis `rude rendre`. Lis `controle.problemes` : une livraison a `ok: true`, ou chaque problème restant est expliqué.
8. **Livrer.** Le chemin du fichier, sa durée, et ce que tu as décidé seul.

## Ce qu'il faut savoir

- **Un seul modèle lourd à la fois.** Le verrou s'en charge : n'essaie pas de paralléliser les générations, n'efface pas `.cache/verrou.json`.
- **Les clips coûtent cher** (plusieurs minutes pour 2 s). Préfère une image avec `camera`, une scène 3D ou un calque `code`. Garde les clips pour un ou deux plans forts, lancés en arrière-plan. Passe-les ensuite dans `rude ralentir` : 2,3 s générées donnent près de 4 s fluides à `--vitesse 0.6`.
- **Prompts en anglais** pour les images, la musique et les bruitages. Voix et textes dans la langue de la vidéo.
- **Aucun texte dans les images générées** : il sort déformé. Le texte se fait avec un calque `texte`.
- **Unités.** Positions et tailles en fractions du cadre, `x` et `y` au centre du calque ; temps en secondes ; clés comptées depuis le début du calque.
- **Enchaîner deux plans** : fais-les se chevaucher de la durée de l'`entree` du second.
- **Formats verticaux** : rien d'important dans les 12 % du haut ni les 20 % du bas, couverts par l'interface des plateformes.
- **Calque `code`** pour tout ce qui n'existe pas (compteur, graphique, particules). Module dans `projets/<nom>/`, qui exporte `dessiner(ctx, infos)`. Le résultat dépend seulement de `infos.t` : pas de hasard, pas d'état gardé entre deux images.
- **Traduire** : écris toi-même les textes (`--textes`), Ollama n'est qu'un secours. Puis `rude rendre --sous-titres soustitres/<langue>.json`.
- **Musique** sous une voix : `role: "musique"`, `gain` autour de -8 ; elle baisse seule quand la voix parle.

## Règles

- `../atelier` et les autres projets voisins : lecture seule.
- Rien n'est publié ni envoyé en ligne.
- Pas de personne réelle mise en scène, pas de voix clonée.
- Une génération ne remplace jamais un fichier : elle prend un nouveau nom.

## Développer Rude

`npm run types`, `npm test` (rapide, stockage temporaire), `npm run pipeline` (types et tests), `npm run pipeline -- --reel` (vrais modèles et vidéo complète).
Choix et raisons : `docs/DECISIONS.md`. Reste à faire : `docs/BACKLOG.md`.
