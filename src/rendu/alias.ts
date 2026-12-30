// `rude/anime` se résout depuis n'importe quel module de calque `code`, même dans un dossier de projets
// hors du dépôt (RUDE_PROJETS), d'où Node ne trouverait ni ce paquet ni ses dépendances.
import { registerHooks } from 'node:module';

const ALIAS = new Map([['rude/anime', new URL('./anime.ts', import.meta.url).href]]);

registerHooks({
  resolve(demande, contexte, suivant) {
    const url = ALIAS.get(demande);
    return url ? { url, shortCircuit: true } : suivant(demande, contexte);
  },
});
