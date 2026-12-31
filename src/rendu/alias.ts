// `rude/anime` et `rude/infographie` se résolvent depuis n'importe quel module de calque `code`, même dans un dossier de projets
// hors du dépôt (RUDE_PROJETS), d'où Node ne trouverait ni ce paquet ni ses dépendances.
import { registerHooks } from 'node:module';

const ALIAS = new Map(['anime', 'infographie'].map((nom) => [`rude/${nom}`, new URL(`./${nom}.ts`, import.meta.url).href]));

registerHooks({
  resolve(demande, contexte, suivant) {
    const url = ALIAS.get(demande);
    return url ? { url, shortCircuit: true } : suivant(demande, contexte);
  },
});
