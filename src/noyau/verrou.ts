// Un seul modèle lourd à la fois : 16 Go ne suffisent pas pour deux.
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { DOSSIER_CACHE, lireConfig } from './config.ts';
import { ErreurRude } from './erreurs.ts';
import { dire } from './processus.ts';

const vivant = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
};

function prendre(fichier: string, tache: string): string | null {
  try {
    writeFileSync(fichier, JSON.stringify({ pid: process.pid, tache }), { flag: 'wx' });
    return null;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  try {
    const { pid, tache: autre } = JSON.parse(readFileSync(fichier, 'utf8')) as { pid: number; tache: string };
    if (vivant(pid)) return autre;
    unlinkSync(fichier); // le propriétaire est mort sans rendre le verrou
  } catch { /* fichier en cours d'écriture ou déjà libéré : on réessaie */ }
  return 'reprise du verrou';
}

/** Libère la mémoire tenue par les modèles Ollama. Sans effet si Ollama est arrêté. */
export async function dechargerOllama(): Promise<void> {
  const { url } = lireConfig().ollama;
  try {
    const r = await fetch(new URL('/api/ps', url), { signal: AbortSignal.timeout(2000) });
    const { models = [] } = (await r.json()) as { models?: { name: string }[] };
    for (const m of models) {
      await fetch(new URL('/api/generate', url), {
        method: 'POST', body: JSON.stringify({ model: m.name, keep_alive: 0 }), signal: AbortSignal.timeout(10_000),
      });
    }
  } catch { /* Ollama absent : rien à libérer */ }
}

export async function avecVerrou<T>(tache: string, action: () => Promise<T>, options: { garderOllama?: boolean; attenteMaxMs?: number; dossier?: string } = {}): Promise<T> {
  const dossier = options.dossier ?? DOSSIER_CACHE;
  mkdirSync(dossier, { recursive: true });
  const fichier = join(dossier, 'verrou.json');
  const limite = Date.now() + (options.attenteMaxMs ?? 60 * 60_000);
  let annonce = '';
  for (let autre = prendre(fichier, tache); autre !== null; autre = prendre(fichier, tache)) {
    if (Date.now() > limite) throw new ErreurRude(`Une autre génération occupe la machine : ${autre}`);
    if (autre !== annonce) dire(`en attente de : ${(annonce = autre)}`);
    await attendre(300);
  }
  const liberer = () => { try { unlinkSync(fichier); } catch { /* déjà libéré */ } };
  const interrompre = () => { liberer(); process.exit(130); };
  process.once('SIGINT', interrompre).once('SIGTERM', interrompre);
  try {
    if (!options.garderOllama) await dechargerOllama();
    return await action();
  } finally {
    process.off('SIGINT', interrompre).off('SIGTERM', interrompre);
    liberer();
  }
}
