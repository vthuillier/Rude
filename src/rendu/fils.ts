// Rendu réparti : chaque fil d'exécution dessine et encode un tronçon d'images qui se suivent, avec ses propres
// vidéos et son propre ffmpeg ; les tronçons sont ensuite mis bout à bout sans réencodage. Ce fichier sert aux
// deux côtés : il lance les fils, et c'est lui que chacun exécute.
import { once } from 'node:events';
import { availableParallelism, totalmem } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { charger } from './montage.ts';

export interface Troncon {
  nom: string;
  options: { format?: string | undefined; brouillon?: boolean | undefined; sousTitres?: string | undefined; qualite?: string | undefined; codec?: string | undefined; transparent?: boolean | undefined };
  /** `projet.json` tel que le fil principal l'a lu : tous les tronçons doivent venir du même montage. */
  projet: string;
  premiere: number;
  derniere: number;
  fichier: string;
}

/**
 * Deux fils : chacun rouvre ses vidéos et son encodeur (1,5 Go de plus), et un troisième ne gagne presque plus
 * rien. Sous dix secondes de vidéo environ, ouvrir les fils coûte à peu près ce qu'ils rapportent.
 */
export const nombreDeFils = (images: number) => (images < 300 || availableParallelism() < 8 || totalmem() < 12e9 ? 1 : 2);

/** `[premiere, derniere[` en `fils` parts égales. */
export const decouper = (premiere: number, derniere: number, fils: number): [number, number][] => {
  const n = Math.max(1, Math.min(fils, derniere - premiere));
  const borne = (i: number) => premiere + Math.round(((derniere - premiere) * i) / n);
  return Array.from({ length: n }, (_, i) => [borne(i), borne(i + 1)]);
};

/**
 * Lance un fil par tronçon. Au premier échec, ou sur `arreter()`, tous s'arrêtent en fermant leurs ffmpeg ;
 * `fini` n'aboutit qu'une fois tous les fils sortis.
 */
export function lancerTroncons(troncons: Troncon[]) {
  // Mémoire partagée plutôt que messages : l'ordre d'arrêt est vu même par un fil qui n'attend jamais.
  // [0] : arrêt demandé ; puis le nombre d'images faites par chaque fil.
  const partage = new Int32Array(new SharedArrayBuffer(4 * (1 + troncons.length)));
  let panne: Error | null = null;
  const fils: Worker[] = [];
  const echouer = (e: Error) => { panne ??= e; arreter(); };
  function arreter() {
    if (Atomics.exchange(partage, 0, 1)) return;
    // Un fil bloqué est coupé.
    setTimeout(() => { for (const f of fils) void f.terminate(); }, 5000).unref();
  }
  const sorties = troncons.map(async (troncon, i) => {
    // Un script passé à node par `-e` transmet `--input-type`, qui empêcherait le fil de lire un fichier.
    const options = { workerData: { rudeTroncon: troncon, partage, rang: i + 1 }, ...(process.execArgv.some((a) => a.startsWith('--input-type')) && { execArgv: [] }) };
    const fil = new Worker(new URL(import.meta.url), options);
    fils.push(fil);
    let acheve = false;
    fil.on('message', (r: { fini?: true; erreur?: string; aide?: string }) => {
      if (r.fini) acheve = true;
      else echouer(new ErreurRude(r.erreur!, r.aide));
    });
    fil.on('error', (e) => echouer(e instanceof Error ? e : new Error(String(e))));
    await once(fil, 'exit').catch(() => {});
    if (!acheve) echouer(new ErreurRude('Un fil de rendu s’est arrêté avant la fin', 'Relancez ; si cela recommence, la mémoire manque peut-être'));
  });
  const fini = Promise.all(sorties).then(() => { if (panne) throw panne; });
  fini.catch(() => {});
  return {
    fini,
    faites: () => troncons.reduce((n, _, i) => n + Atomics.load(partage, i + 1), 0),
    arreter,
  };
}

async function travailler(t: Troncon, partage: Int32Array, rang: number): Promise<void> {
  try {
    const { encoderTroncon } = await import('./index.ts');
    const m = await charger(t.nom, t.options);
    if (JSON.stringify(m.projet) !== t.projet) throw new ErreurRude('projet.json a changé au lancement du rendu', 'Relancez le rendu');
    await encoderTroncon(m, t, () => {
      Atomics.add(partage, rang, 1);
      return Atomics.load(partage, 0) === 0;
    });
    parentPort!.postMessage({ fini: true });
  } catch (e) {
    parentPort!.postMessage({ erreur: messageDe(e), aide: e instanceof ErreurRude ? e.aide : undefined });
  }
}

const donnees = isMainThread ? null : (workerData as { rudeTroncon?: Troncon; partage: Int32Array; rang: number } | null);
if (donnees?.rudeTroncon) void travailler(donnees.rudeTroncon, donnees.partage, donnees.rang);
