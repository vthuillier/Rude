// node mesurer.ts <nom> [--verrou] -- commande…
// Attend que la machine soit libre (verrou de Rude), lance la commande, relève le temps total, l'arrivée de chaque
// ligne de stderr et le pic de mémoire (empreinte vue par macOS, mémoire du GPU comprise) de tout l'arbre de processus.
// --verrou : la commande (three, hors Rude) est lancée sous le verrou des tâches lourdes.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { avecVerrou } from '../../src/noyau/verrou.ts';

const executer = promisify(execFile);
const separation = process.argv.indexOf('--');
const [nom, ...options] = process.argv.slice(2, separation);
const [commande, ...args] = process.argv.slice(separation + 1);
const racine = fileURLToPath(new URL('../../', import.meta.url));

function tenuPar(): string | null {
  const f = `${racine}.cache/verrou.json`;
  if (!existsSync(f)) return null;
  try { const { pid, tache } = JSON.parse(readFileSync(f, 'utf8')); process.kill(pid, 0); return tache; } catch { return null; }
}

/** Autres gros consommateurs au moment de la mesure. */
async function voisins() {
  const { stdout } = await executer('ps', ['-Ao', '%cpu=,comm=', '-r']);
  return stdout.split('\n').slice(0, 8).map((l) => l.trim()).filter((l) => parseFloat(l) >= 8).map((l) => l.replace(/\/.*\//, ''));
}

async function memoire(racinePid: number): Promise<number> {
  const [{ stdout: arbre }, { stdout: top }] = await Promise.all([executer('ps', ['-Ao', 'pid=,ppid=']), executer('top', ['-l', '1', '-stats', 'pid,mem'])]);
  const parents = arbre.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number));
  const pids = new Set([racinePid]);
  for (let n = 0; n !== pids.size;) { n = pids.size; for (const [pid, pere] of parents) if (pids.has(pere)) pids.add(pid); }
  let octets = 0;
  for (const [, pid, v, u] of top.matchAll(/^(\d+)\*?\s+(\d+)([BKMG])/gm)) if (pids.has(Number(pid))) octets += Number(v) * 1024 ** 'BKMG'.indexOf(u);
  return octets;
}

async function lancerEtMesurer() {
  const avant = await voisins();
  const debut = performance.now();
  const p = spawn(commande, args, { cwd: racine, stdio: ['ignore', 'pipe', 'pipe'] });
  let sortie = '', reste = '', pic = 0, fini = false;
  const lignes: [number, string][] = [];
  p.stdout.on('data', (d) => { sortie += d; });
  p.stderr.on('data', (d) => {
    const t = (performance.now() - debut) / 1000;
    const parts = (reste + d).split('\n');
    reste = parts.pop()!;
    for (const l of parts) lignes.push([+t.toFixed(3), l]);
  });
  const releve = (async () => { while (!fini) pic = Math.max(pic, await memoire(p.pid!).catch(() => 0)); })();
  const [code] = await once(p, 'close');
  const totalS = +((performance.now() - debut) / 1000).toFixed(2);
  fini = true;
  await releve;
  const resultat: Record<string, unknown> = { nom, code, totalS, memoireMaxMo: Math.round(pic / 2 ** 20), voisinsAvant: avant, sortie: sortie.trim() };
  const image = lignes.filter(([, l]) => /image \d+\/\d+/.test(l));
  if (image.length > 1) {
    resultat.premiereImageS = image[0][0];
    resultat.msParImage = +((image.at(-1)![0] - image[0][0]) / (image.length - 1) * 1000).toFixed(1);
    resultat.apresDerniereImageS = +(totalS - image.at(-1)![0]).toFixed(2);
  }
  writeFileSync(`${racine}prototypes/three/sorties/temps-${nom}.json`, JSON.stringify({ ...resultat, lignes }, null, 1));
  console.log(JSON.stringify(resultat));
}

while (tenuPar()) await new Promise((r) => setTimeout(r, 2000));
if (options.includes('--verrou')) await avecVerrou(`prototype three ${nom}`, lancerEtMesurer, { garderOllama: true });
else await lancerEtMesurer();
