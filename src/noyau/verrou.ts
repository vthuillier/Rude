// Un seul modèle lourd à la fois : 16 Go ne suffisent pas pour deux.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as attendre } from 'node:timers/promises';
import { DOSSIER_CACHE, lireConfig } from './config.ts';
import { ErreurRude } from './erreurs.ts';
import { dire } from './processus.ts';

const vivant = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
};

const effacer = (fichier: string) => { try { unlinkSync(fichier); } catch { /* déjà effacé */ } };

/** Au-delà, un verrou illisible ou une reprise en cours sont ceux d'un processus mort. */
const ABANDON_MS = 10_000;
/** Un demandeur en attente rafraîchit son ticket à chaque tour : sans signe de vie, son pid a sans doute été repris. */
const TICKET_PERIME_MS = 30_000;

/** Heure de démarrage d'un processus, à la même forme quel que soit l'environnement ; vide si on ne sait pas. */
function demarrage(pid: number): string {
  try { return execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; }
}

/** Dit si le propriétaire du verrou est mort. Échoue s'il n'y a plus de verrou. */
function abandonne(fichier: string): boolean {
  const texte = readFileSync(fichier, 'utf8');
  let v: { pid?: number; depart?: string } = {};
  try { v = JSON.parse(texte) ?? {}; } catch { /* vide ou tronqué */ }
  const { pid, depart } = v;
  if (!Number.isInteger(pid) || pid! <= 0) return Date.now() - statSync(fichier).mtimeMs > ABANDON_MS;
  if (!vivant(pid!)) return true;
  // Un pid vivant ne suffit pas : après un redémarrage, il peut être celui d'un autre programme. Un verrou sans `depart`
  // (ancien format) ou un `ps` muet laissent le bénéfice du doute.
  const actuel = depart ? demarrage(pid!) : '';
  return !!actuel && actuel !== depart;
}

/** Tente le verrou, et retire au passage celui d'un propriétaire mort : il sera pris au tour suivant. */
function prendre(fichier: string, tache: string): boolean {
  try {
    writeFileSync(fichier, JSON.stringify({ pid: process.pid, tache, depart: demarrage(process.pid), depuis: Date.now() }), { flag: 'wx' });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  try {
    if (!abandonne(fichier)) return false;
    // Le propriétaire est mort sans rendre le verrou. Un seul processus à la fois le retire : sans cela, un second
    // pourrait effacer le verrou tout neuf du premier, et il y aurait deux propriétaires.
    const reprise = `${fichier}.reprise`;
    try {
      mkdirSync(reprise);
    } catch {
      // Laissé par un processus mort pendant la reprise, qui ne dure que quelques millisecondes.
      if (Date.now() - statSync(reprise).mtimeMs > ABANDON_MS) rmdirSync(reprise);
      return false;
    }
    try { if (abandonne(fichier)) effacer(fichier); } finally { rmdirSync(reprise); }
  } catch { /* verrou ou reprise disparus entre-temps : on réessaie */ }
  return false;
}

const duree = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};

/** Ce qu'on attend : la tâche en cours, son âge, et les demandes arrivées avant. */
function situation(fichier: string, devant: number): string {
  let enCours = 'aucune génération en cours';
  try {
    const { tache = 'une autre génération', depuis } = JSON.parse(readFileSync(fichier, 'utf8')) as { tache?: string; depuis?: number };
    enCours = `${tache}, en cours depuis ${duree(Date.now() - (depuis ?? statSync(fichier).mtimeMs))}`;
  } catch { /* libre ou illisible */ }
  return `${enCours} ; ${devant ? `${devant} demande${devant > 1 ? 's' : ''} devant` : 'aucune demande devant'}`;
}

let rang = 0;

/**
 * Ticket d'attente : un fichier vide dont le nom dit l'heure d'arrivée et le demandeur. Le premier ticket vivant
 * est le seul à tenter le verrou ; ceux des morts et ceux sans signe de vie sont retirés au passage. Un demandeur
 * réveillé (Mac en veille) dont le ticket a été retiré le repose sous le même nom, donc à son rang.
 * L'exclusion reste tenue par le verrou : un ticket perdu ne fait jamais deux propriétaires.
 */
function prendreUnTicket(dossier: string) {
  const file = join(dossier, 'file');
  mkdirSync(file, { recursive: true });
  const nom = `${String(Date.now()).padStart(15, '0')}-${process.pid}-${String(rang++).padStart(6, '0')}`;
  writeFileSync(join(file, nom), '');
  return {
    /** Nombre de demandes vivantes arrivées avant ; 0 : c'est à nous de tenter le verrou. */
    devant(): number {
      const moi = join(file, nom), maintenant = new Date();
      try { utimesSync(moi, maintenant, maintenant); } catch { writeFileSync(moi, ''); }
      let n = 0;
      for (const autre of readdirSync(file).sort()) {
        if (autre === nom) break;
        const chemin = join(file, autre);
        let age: number;
        try { age = Date.now() - statSync(chemin).mtimeMs; } catch { continue; } // rendu à l'instant
        if (vivant(Number(autre.split('-')[1])) && age < TICKET_PERIME_MS) n++;
        else effacer(chemin);
      }
      return n;
    },
    rendre: () => effacer(join(file, nom)),
  };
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

export async function avecVerrou<T>(tache: string, action: () => Promise<T>, options: { garderOllama?: boolean; attenteMaxMs?: number; annonceMs?: number; dossier?: string } = {}): Promise<T> {
  const dossier = options.dossier ?? DOSSIER_CACHE;
  mkdirSync(dossier, { recursive: true });
  const fichier = join(dossier, 'verrou.json');
  const limite = Date.now() + (options.attenteMaxMs ?? 60 * 60_000);
  let annoncer = 0, tenu = false;
  const ticket = prendreUnTicket(dossier);
  const liberer = () => { ticket.rendre(); if (tenu) effacer(fichier); tenu = false; };
  // Posé avant l'attente : interrompu dans la file, le ticket est retiré.
  const interrompre = () => { liberer(); process.exit(130); };
  process.once('SIGINT', interrompre).once('SIGTERM', interrompre);
  try {
    for (;;) {
      const devant = ticket.devant();
      if (!devant && prendre(fichier, tache)) break;
      if (Date.now() > limite) throw new ErreurRude(`Une autre génération occupe la machine : ${situation(fichier, devant)}`);
      // Un verrou libre ou abandonné est pris au tour suivant : rien à annoncer.
      if ((devant || existsSync(fichier)) && Date.now() >= annoncer) {
        dire(`en attente : ${situation(fichier, devant)}`);
        annoncer = Date.now() + (options.annonceMs ?? 30_000);
      }
      await attendre(300);
    }
    tenu = true;
    ticket.rendre();
    if (!options.garderOllama) await dechargerOllama();
    return await action();
  } finally {
    process.off('SIGINT', interrompre).off('SIGTERM', interrompre);
    liberer();
  }
}
