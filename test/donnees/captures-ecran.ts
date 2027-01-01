// Fausses captures d'écran dont on connaît la vérité : ce qui change, où et quand. Dessinées en 1920×1080.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createCanvas, type SKRSContext2D } from '@napi-rs/canvas';
import { chargerPolices } from '../../src/rendu/polices.ts';

export const L = 1920, H = 1080, IPS = 15;

/** Ce qui doit être repéré, en fractions de l'écran. */
export interface Verite { t: [number, number]; boite: [number, number, number, number] }
export interface Scene {
  duree: number;
  dessiner: (x: SKRSContext2D, t: number) => void;
  actions: Verite[];
  clics: { t: number; x: number; y: number }[];
  curseur?: (t: number) => [number, number];
  /** Passage où l'on « parle » (son). */
  son?: [number, number];
}

const boite = (x0: number, y0: number, x1: number, y1: number): [number, number, number, number] => [x0 / L, y0 / H, (x1 - x0) / L, (y1 - y0) / H];
const fond = (x: SKRSContext2D, c: string) => { x.fillStyle = c; x.fillRect(0, 0, L, H); };
const rect = (x: SKRSContext2D, c: string, a: number, b: number, l: number, h: number, r = 0) => { x.fillStyle = c; x.beginPath(); x.roundRect(a, b, l, h, r); x.fill(); };
const ecrire = (x: SKRSContext2D, s: string, a: number, b: number, c = '#d6deeb', px = 24, police = 'Menlo') => { x.fillStyle = c; x.font = `${px}px ${police}`; x.fillText(s, a, b); };
/** Texte tapé à partir de `debut`, 9 signes par seconde, avec son curseur (clignotant au repos). */
function frappe(x: SKRSContext2D, t: number, debut: number, s: string, a: number, b: number, c = '#d6deeb', toujours = false) {
  const n = Math.max(0, Math.min(s.length, Math.floor((t - debut) * 9)));
  ecrire(x, s.slice(0, n), a, b, c);
  const tape = t >= debut && n < s.length;
  if ((toujours || t >= debut) && (tape || Math.floor(t * 2) % 2 === 0)) rect(x, c, a + x.measureText(s.slice(0, n)).width + 2, b - 21, 3, 27);
}
function fleche(x: SKRSContext2D, a: number, b: number) {
  x.beginPath();
  x.moveTo(a, b);
  for (const [i, j] of [[0, 30], [7, 24], [12, 36], [18, 33], [13, 22], [22, 22]] as const) x.lineTo(a + i, b + j);
  x.closePath();
  x.fillStyle = '#000';
  x.strokeStyle = '#fff';
  x.lineWidth = 3;
  x.stroke();
  x.fill();
}
/** Trajet du curseur : des arrêts reliés par des mouvements doux. */
function trajet(etapes: [number, number, number][]): (t: number) => [number, number] {
  return (t) => {
    let [t0, a, b] = etapes[0]!;
    for (const [t1, c, d] of etapes.slice(1)) {
      if (t < t1) {
        const p = Math.max(0, (t - t0) / (t1 - t0)), s = p * p * (3 - 2 * p);
        return [Math.round(a + (c - a) * s), Math.round(b + (d - b) * s)];
      }
      [t0, a, b] = [t1, c, d];
    }
    return [a, b];
  };
}
function barre(x: SKRSContext2D, t: number) {
  rect(x, '#20242c', 0, 0, L, 40);
  ecrire(x, '  Fichier   Édition   Présentation   Aide', 20, 27, '#e8e8e8', 20, 'Helvetica');
  ecrire(x, `mar. 14:32:${String(10 + Math.floor(t)).padStart(2, '0')}`, L - 230, 27, '#e8e8e8', 20);
}
function editeur(x: SKRSContext2D, t: number) {
  fond(x, '#0f1720');
  barre(x, t);
  rect(x, '#141d29', 0, 40, 300, H - 40);
  ['src', '  montage', '    ecran.ts', '    assembler.ts', '  rendu', 'test', 'docs'].forEach((s, i) => ecrire(x, s, 30, 100 + i * 38, '#7f93ad', 21));
  ["import { lire } from './projet.ts';", '', 'export function monter(nom: string) {', '  const projet = lire(nom);'].forEach((s, i) => ecrire(x, s, 360, 120 + i * 44, '#8fb7ff'));
  ecrire(x, '  return projet;', 360, 500, '#8fb7ff');
  ecrire(x, '}', 360, 544, '#8fb7ff');
  rect(x, '#0a1016', 300, 760, L - 300, H - 760);
  ecrire(x, 'TERMINAL', 360, 800, '#5d718c', 18);
}

export const SCENES: Record<string, Scene> = {
  // Frappe, long silence (seuls le curseur et l'horloge vivent), puis frappe ailleurs.
  editeur: {
    duree: 20, clics: [],
    actions: [
      { t: [2, 5.5], boite: boite(390, 275, 880, 305) },
      { t: [12, 15], boite: boite(1160, 850, 1580, 885) },
    ],
    dessiner(x, t) {
      editeur(x, t);
      frappe(x, t, 2, 'const ecran = zoomer(projet, 2);', 390, 300, '#d6deeb', t < 12);
      if (t >= 11.5) { ecrire(x, '$', 1130, 876, '#7ee787'); frappe(x, t, 12, 'npm run test -- ecran', 1160, 876, '#7ee787'); }
    },
  },
  formulaire: {
    duree: 17,
    clics: [{ t: 2.2, x: 700, y: 420 }, { t: 6.2, x: 700, y: 560 }, { t: 10.2, x: 780, y: 690 }],
    curseur: trajet([[0, 1600, 900], [1, 1600, 900], [2, 700, 420], [5, 700, 420], [6, 700, 560], [9, 700, 560], [10, 780, 690]]),
    actions: [
      { t: [2.2, 4.8], boite: boite(620, 390, 1060, 452) },
      { t: [6.2, 8.5], boite: boite(620, 530, 1060, 592) },
      { t: [10.4, 10.6], boite: boite(640, 360, 1280, 720) },
    ],
    dessiner(x, t) {
      fond(x, '#eef1f6');
      barre(x, t);
      rect(x, '#fff', 560, 240, 800, 560, 18);
      ecrire(x, 'Créer un compte', 620, 320, '#111827', 40, 'Helvetica');
      for (const [i, [nom, clic, texte]] of ([['Nom', 2.2, 'Camille Martin'], ['Adresse', 6.2, 'camille@exemple.fr']] as const).entries()) {
        const y = 390 + i * 140;
        ecrire(x, nom, 620, y - 12, '#4b5563', 20, 'Helvetica');
        x.strokeStyle = t >= clic && t < clic + 4 ? '#2563eb' : '#cbd5e1';
        x.lineWidth = 3;
        x.strokeRect(620, y, 440, 60);
        if (t >= clic) frappe(x, t, clic + 0.5, texte, 640, y + 38, '#111827');
      }
      rect(x, t >= 10.2 && t < 10.6 ? '#1e3a8a' : '#2563eb', 680, 665, 200, 56, 10);
      ecrire(x, 'Valider', 735, 701, '#fff', 24, 'Helvetica');
      if (t >= 10.5) {
        rect(x, '#111827', 640, 360, 640, 360, 20);
        ecrire(x, 'Compte créé', 790, 480, '#fff', 48, 'Helvetica');
        ecrire(x, 'Un message vient de partir.', 760, 560, '#cbd5e1', 28, 'Helvetica');
      }
      fleche(x, ...this.curseur!(t));
    },
  },
  defilement: {
    duree: 12, clics: [],
    actions: [{ t: [2, 6], boite: boite(0, 40, L, H) }],
    dessiner(x, t) {
      fond(x, '#fdfcf8');
      const p = Math.max(0, Math.min(1, (t - 2) / 4)), dy = Math.round(p * p * (3 - 2 * p) * 1400);
      for (let i = 0; i < 70; i++) {
        const y = 140 + i * 46 - dy;
        if (i % 9 === 0) ecrire(x, `Chapitre ${i / 9 + 1}`, 460, y, '#111827', 38, 'Georgia');
        else ecrire(x, 'Le montage commence par la lecture attentive du propos, '.slice(0, 30 + ((i * 17) % 27)), 460, y, '#374151', 26, 'Georgia');
      }
      barre(x, t);
    },
  },
  // Une vidéo joue sans arrêt à droite pendant qu'on tape à gauche.
  video: {
    duree: 14, clics: [],
    actions: [{ t: [4, 8.5], boite: boite(390, 275, 920, 305) }],
    dessiner(x, t) {
      editeur(x, t);
      rect(x, '#000', 1150, 120, 700, 400);
      x.save();
      x.beginPath();
      x.rect(1150, 120, 700, 400);
      x.clip();
      for (let i = 0; i < 14; i++) rect(x, `hsl(${(i * 47 + t * 40) % 360} 70% 55%)`, 1150 + ((i * 131 + t * 190) % 760) - 60, 120 + ((i * 83 + t * 110) % 440) - 40, 140, 100, 30);
      x.restore();
      frappe(x, t, 4, 'const video = ignorer(mouvement);', 390, 300);
    },
  },
  menus: {
    duree: 12,
    clics: [{ t: 2.2, x: 130, y: 20 }, { t: 6.2, x: 200, y: 196 }],
    curseur: trajet([[0, 960, 700], [1, 960, 700], [2, 130, 20], [3.5, 130, 20], [4.5, 180, 100], [5, 180, 100], [6, 200, 196], [8, 200, 196], [9.5, 900, 600]]),
    actions: [{ t: [2.3, 6.4], boite: boite(95, 42, 475, 322) }],
    dessiner(x, t) {
      fond(x, '#dfe6ee');
      barre(x, t);
      rect(x, '#fff', 520, 200, 1100, 700, 14);
      for (let i = 0; i < 8; i++) rect(x, '#e5e7eb', 580, 280 + i * 70, 500 + ((i * 97) % 400), 22, 6);
      const [a, b] = this.curseur!(t);
      if (t >= 2.3 && t < 6.4) {
        rect(x, '#fff', 95, 42, 380, 280, 10);
        ['Nouveau', 'Ouvrir…', 'Enregistrer', 'Exporter…', 'Imprimer', 'Fermer'].forEach((s, i) => {
          const survol = a < 475 && b >= 52 + i * 44 && b < 96 + i * 44;
          if (survol) rect(x, '#2563eb', 103, 52 + i * 44, 364, 42, 6);
          ecrire(x, s, 125, 81 + i * 44, survol ? '#fff' : '#111827', 24, 'Helvetica');
        });
      }
      fleche(x, a, b);
    },
  },
};

export async function filmer(scene: Scene, sortie: string): Promise<void> {
  chargerPolices();
  const toile = createCanvas(L, H), x = toile.getContext('2d');
  const son = scene.son ? ['-f', 'lavfi', '-i', `aevalsrc='0.4*sin(2*PI*220*t)*between(t,${scene.son[0]},${scene.son[1]})+0.0005*sin(2*PI*50*t)':s=48000:d=${scene.duree}`, '-c:a', 'aac'] : [];
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${L}x${H}`, '-r', String(IPS), '-i', 'pipe:0', ...son,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '18', '-pix_fmt', 'yuv420p', sortie], { stdio: ['pipe', 'ignore', 'inherit'] });
  const fin = once(p, 'close');
  for (let i = 0; i < scene.duree * IPS; i++) {
    scene.dessiner(x, i / IPS);
    if (!p.stdin.write(Buffer.from(x.getImageData(0, 0, L, H).data.buffer))) await once(p.stdin, 'drain');
  }
  p.stdin.end();
  const [code] = (await fin) as [number];
  if (code !== 0) throw new Error(`ffmpeg a échoué (${code})`);
}
