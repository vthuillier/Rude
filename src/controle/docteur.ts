// État de la machine : ce qui marche, ce qui manque, et la commande qui répare.
import { effetInstalle } from '../generation/effet.ts';
import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { connect } from 'node:net';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import { AIDE_ECRAN, etatObs, permissionEcran } from '../capture/obs.ts';
import { DOSSIER_HF, RACINE, lireConfig } from '../noyau/config.ts';
import { messageDe } from '../noyau/erreurs.ts';
import { lancer } from '../noyau/processus.ts';

export interface Point { nom: string; ok: boolean; detail: string; aide?: string }
type Resultat = Omit<Point, 'nom'>;

const GO = 1024 ** 3;
const DELAI = 15_000;
const bon = (detail: string): Resultat => ({ ok: true, detail });
const mauvais = (detail: string, aide: string): Resultat => ({ ok: false, detail, aide });
const sortieDe = async (programme: string, args: string[]) => {
  const r = await lancer(programme, args, { delaiMs: DELAI });
  return r.sortie.toString() + r.erreurs;
};

async function ffmpegComplet(): Promise<Resultat> {
  const [encodeurs, filtres] = await Promise.all([sortieDe('ffmpeg', ['-hide_banner', '-encoders']), sortieDe('ffmpeg', ['-hide_banner', '-filters'])]);
  const manques = [
    ...['libx264', 'h264_videotoolbox'].filter((n) => !encodeurs.includes(` ${n} `)),
    ...(filtres.includes(' loudnorm ') ? [] : ['loudnorm']),
  ];
  await lancer('ffprobe', ['-version'], { delaiMs: DELAI });
  return manques.length ? mauvais(`il manque : ${manques.join(', ')}`, 'brew reinstall ffmpeg') : bon('libx264, videotoolbox, loudnorm');
}

async function environnement(dossier: string, modules: string[]): Promise<Resultat> {
  const aide = `cd ${join(RACINE, dossier)} && uv sync`;
  const python = join(RACINE, dossier, '.venv/bin/python');
  if (!existsSync(python)) return mauvais('environnement absent', aide);
  // find_spec vérifie la présence sans charger les bibliothèques, lentes à importer.
  const code = `import importlib.util as u,sys; print(*[m for m in sys.argv[1:] if u.find_spec(m) is None])`;
  const absents = (await lancer(python, ['-c', code, ...modules], { delaiMs: DELAI })).sortie.toString().trim();
  return absents ? mauvais(`modules absents : ${absents}`, aide) : bon('prêt');
}

/** Liste récursive des fichiers, liens suivis. */
function fichiersDe(dossier: string): string[] {
  return readdirSync(dossier).flatMap((n) => {
    const chemin = join(dossier, n);
    return existsSync(chemin) && statSync(chemin).isDirectory() ? fichiersDe(chemin) : [chemin];
  });
}

/** Un modèle du cache Hugging Face est complet : poids présents, aucun lien cassé, aucun morceau en cours. */
export function etatModele(depot: string, racine = DOSSIER_HF): Resultat {
  const dossier = join(racine, 'hub', `models--${depot.replaceAll('/', '--')}`);
  const aide = `HF_HOME=${racine} ${join(RACINE, 'python/audio/.venv/bin/hf')} download ${depot}`;
  const versions = join(dossier, 'snapshots');
  if (!existsSync(versions) || !readdirSync(versions).length) return mauvais('absent', aide);
  if (fichiersDe(dossier).some((f) => f.endsWith('.incomplete'))) return mauvais('téléchargement incomplet', aide);
  for (const version of readdirSync(versions)) {
    const fichiers = fichiersDe(join(versions, version));
    if (fichiers.some((f) => !existsSync(f))) return mauvais('fichiers manquants (lien cassé)', aide);
    for (const index of fichiers.filter((f) => f.endsWith('.safetensors.index.json'))) {
      const { weight_map = {} } = JSON.parse(readFileSync(index, 'utf8')) as { weight_map?: Record<string, string> };
      const absents = [...new Set(Object.values(weight_map))].filter((p) => !existsSync(join(index, '..', p)));
      if (absents.length) return mauvais(`poids manquants : ${absents.join(', ')}`, aide);
    }
    if (!fichiers.some((f) => /\.(safetensors|ckpt|bin|npz|pt)$/.test(f))) return mauvais('aucun fichier de poids', aide);
  }
  return bon('complet');
}

/** Chaque fichier annoncé par polices.json est là et lisible ; Poppins, police par défaut, doit en faire partie. */
export function etatPolices(dossier = join(RACINE, 'polices')): Resultat {
  const aide = `Remettez les fichiers dans ${dossier} : git checkout -- polices`;
  const liste = join(dossier, 'polices.json');
  if (!existsSync(liste)) return mauvais('polices.json absent', aide);
  const familles = JSON.parse(readFileSync(liste, 'utf8')) as { famille: string; fichiers: string[] }[];
  // Un fichier de police commence par sa signature ; tronqué à vide ou remplacé par une page d'erreur, non.
  const lisible = (f: string) => existsSync(f) && statSync(f).size > 1000 && ['00010000', '4f54544f', '74727565', '74746366'].includes(readFileSync(f).subarray(0, 4).toString('hex'));
  const manques = familles.flatMap((f) => f.fichiers).filter((f) => !lisible(join(dossier, f)));
  if (manques.length) return mauvais(`fichiers absents ou abîmés : ${manques.join(', ')}`, aide);
  if (!familles.some((f) => f.famille === 'Poppins')) return mauvais('Poppins absente, c’est la police par défaut', aide);
  return bon(`${familles.length} familles : ${familles.map((f) => f.famille).join(', ')}`);
}

function portOuvert(adresse: string): Promise<boolean> {
  const [hote, port] = adresse.split(':');
  return new Promise((ok) => {
    const s = connect({ host: hote!, port: Number(port) });
    const finir = (r: boolean) => { s.destroy(); ok(r); };
    s.setTimeout(2000, () => finir(false));
    s.once('connect', () => finir(true)).once('error', () => finir(false));
  });
}

export async function docteur(): Promise<{ ok: boolean; points: Point[] }> {
  const config = lireConfig();
  const obs = etatObs();
  const verifications: [string, () => Promise<Resultat> | Resultat][] = [
    ['Node', () => (Number(process.versions.node.split('.')[0]) >= 26 ? bon(process.version) : mauvais(process.version, 'brew upgrade node'))],
    ['ffmpeg', ffmpegComplet],
    ['Blender', async () => {
      if (!existsSync(config.blender)) return mauvais(`absent : ${config.blender}`, 'brew install --cask blender');
      return bon((await sortieDe(config.blender, ['--version'])).split('\n')[0]!);
    }],
    ['whisper-cli', async () => {
      await lancer('whisper-cli', ['--help'], { delaiMs: DELAI });
      return bon('installé');
    }],
    ['Modèle whisper', () => {
      const f = config.modeles.whisper;
      return existsSync(f) && statSync(f).size > 100e6
        ? bon(`${(statSync(f).size / GO).toFixed(2)} Go`)
        : mauvais(`absent ou tronqué : ${f}`, `curl -L -o ${f} https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${f.split('/').pop()}`);
    }],
    ['Environnement audio', () => environnement('python/audio', ['mlx_audio', 'soundfile'])],
    ['Environnement rythme', () => environnement('python/rythme', ['librosa', 'soundfile'])],
    ['three.js', () => (effetInstalle() ? bon('installé') : mauvais('three ou webgpu absent', 'npm install'))],
    ['Environnement 3D', () => environnement('python/trois_d', ['torch', 'transformers', 'trimesh'])],
    ...(['voix', 'voixFr', 'calage', 'musique', 'bruitage', 'trois_d'] as const).map(
      (c): [string, () => Resultat] => [`Modèle ${c}`, () => etatModele(config.modeles[c])]),
    ['Draw Things', async () => ((await portOuvert(config.drawThings))
      ? bon(`gRPC ouvert sur ${config.drawThings}`)
      : mauvais(`rien n’écoute sur ${config.drawThings}`, 'open -a "Draw Things", puis activez le serveur API (protocole gRPC)'))],
    ['Ollama', async () => {
      const { url, modeleTraduction } = config.ollama;
      try {
        const r = await fetch(new URL('/api/tags', url), { signal: AbortSignal.timeout(3000) });
        const { models = [] } = (await r.json()) as { models?: { name: string }[] };
        return models.some((m) => m.name === modeleTraduction) ? bon(modeleTraduction) : mauvais(`modèle ${modeleTraduction} absent`, `ollama pull ${modeleTraduction}`);
      } catch { return mauvais(`injoignable sur ${url}`, 'open -a Ollama'); }
    }],
    ['OBS installé', async () => ((await obs).installe
      ? bon(config.obs.application)
      : mauvais(`absent : ${config.obs.application}`, 'brew install --cask obs'))],
    ['OBS configuré', async () => {
      const e = await obs;
      return e.configure ? bon('profil, collection et serveur WebSocket prêts')
        : mauvais(e.detail, 'Quittez OBS, lancez « rude obs configurer », puis activez au besoin Outils > Paramètres du serveur WebSocket');
    }],
    ['OBS joignable', async () => {
      const e = await obs;
      if (e.joignable) return bon(e.enregistrement ? 'enregistrement en cours' : 'connecté');
      if (!e.enCours) return bon('OBS non lancé : ce n’est pas une panne, Rude le lance au besoin');
      return mauvais(e.detail || 'WebSocket muet', 'Dans OBS : Outils > Paramètres du serveur WebSocket > Activer');
    }],
    ['OBS : enregistrement de l’écran', () => {
      const p = permissionEcran();
      if (p === false) return mauvais('refusé au dernier lancement d’OBS', AIDE_ECRAN);
      return bon(p ? 'autorisé au dernier lancement d’OBS' : 'inconnu : OBS le demandera à la première capture');
    }],
    ['Détourage', () => {
      const f = join(RACINE, 'outils/detourer');
      try { accessSync(f, constants.X_OK); return bon('outils/detourer'); }
      catch { return mauvais('binaire absent', `swiftc -O ${join(RACINE, 'natif/detourer.swift')} -o ${f}`); }
    }],
    // Compilés au premier usage s'ils manquent : signalés à part pour le savoir avant.
    ...([['Visages', 'visages'], ['Détourage vidéo', 'personne']] as const).map(([nom, outil]): [string, () => Resultat] => [nom, () => {
      const f = join(RACINE, 'outils', outil);
      try { accessSync(f, constants.X_OK); return bon(`outils/${outil}`); }
      catch { return mauvais('binaire absent', `swiftc -O ${join(RACINE, 'natif', `${outil}.swift`)} -o ${f}`); }
    }]),
    ['Polices', () => etatPolices()],
    ['Espace libre', () => {
      const s = statfsSync(RACINE);
      const libre = (s.bavail * s.bsize) / GO;
      return libre >= 20 ? bon(`${libre.toFixed(0)} Go`) : mauvais(`${libre.toFixed(1)} Go, sous les 20 Go`, `du -sh ${RACINE}/{.cache,modeles,projets} pour trouver quoi libérer`);
    }],
    ['Mémoire', async () => {
      const total = `${(totalmem() / GO).toFixed(0)} Go`;
      const libre = Number((await sortieDe('memory_pressure', ['-Q'])).match(/free percentage:\s*(\d+)%/)?.[1]);
      if (!Number.isFinite(libre)) return bon(total);
      return libre >= 15 ? bon(`${total}, ${libre} % disponibles`) : mauvais(`${total}, ${libre} % disponibles seulement`, 'Fermez les applications gourmandes avant de générer');
    }],
  ];

  const points = await Promise.all(verifications.map(async ([nom, verifier]): Promise<Point> => {
    try { return { nom, ...(await verifier()) }; }
    catch (e) { return { nom, ok: false, detail: messageDe(e).slice(0, 300), aide: `Vérifiez l’installation de : ${nom}` }; }
  }));
  return { ok: points.every((p) => p.ok), points };
}
