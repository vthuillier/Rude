// Le monteur : partir de ce que Valentin fournit (vidéo, son, photos).
export { importer, type Genre, type Importation } from './importer.ts';
export { analyser } from './analyser.ts';
export { derusher, type Rythme } from './derusher.ts';
export { assembler, type OptionsAssemblage } from './assembler.ts';
export { nettoyerSon, type Force } from './nettoyer.ts';
export { synchroniser } from './synchroniser.ts';
export { reperer } from './reperer.ts';
export { monterMusique } from './monter-musique.ts';
export { stabiliser } from './stabiliser.ts';
export { ameliorer, accelerer } from './ameliorer.ts';
