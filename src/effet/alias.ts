// Dans un module d'effet, `three…` et `rude/anime` se résolvent depuis Rude, où que soit le projet (RUDE_PROJETS).
import { registerHooks } from 'node:module';
import '../rendu/alias.ts';

registerHooks({
  resolve: (demande, contexte, suivant) =>
    suivant(demande, /^three($|\/)/.test(demande) ? { ...contexte, parentURL: import.meta.url } : contexte),
});
