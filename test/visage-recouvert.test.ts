import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { Calque } from '../src/noyau/types.ts';

const dossier = mkdtempSync(join(tmpdir(), 'rude-visage-'));
process.env['RUDE_PROJETS'] = dossier;
const { creerProjet, dossierDe, ecrireProjet } = await import('../src/noyau/projet.ts');
const { ffmpeg } = await import('../src/noyau/processus.ts');
const { verifier } = await import('../src/controle/verifier.ts');
after(() => rmSync(dossier, { recursive: true, force: true }));

test('verifier : un texte ou un habillage sur un visage déjà relevé, et rien sans relevé', async () => {
  const projet = creerProjet('tete', 'tete', 'short');
  mkdirSync(join(dossierDe('tete'), 'analyses'), { recursive: true });
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=gray:s=640x360:d=4:r=30', join(dossierDe('tete'), 'medias', 'rush.mp4')]);
  // 16:9 recadré en vertical : le visage, au centre de la source, tombe au tiers haut du cadre.
  const visages = Array.from({ length: 20 }, (_, i) => ({ t: i / 5, x: 0.5, y: 0.35, largeur: 0.12, hauteur: 0.25 }));
  const video: Calque = { id: 'v', type: 'video', source: 'medias/rush.mp4', debut: 0, duree: 4 };
  const texte = (id: string, y: number): Calque => ({ id, type: 'texte', texte: 'BONJOUR', taille: 0.12, y, debut: 0, duree: 4 });
  const conseils = async (calques: Calque[]) => {
    ecrireProjet({ ...projet, calques });
    return (await verifier('tete')).conseils.filter((c) => c.includes('visage'));
  };
  assert.deepEqual(await conseils([video, texte('dessus', 0.35)]), [], 'aucun relevé : on se tait');
  writeFileSync(join(dossierDe('tete'), 'analyses', 'rush.json'), JSON.stringify({ visages }));
  const r = await conseils([video, texte('dessus', 0.35), texte('dessous', 0.75)]);
  assert.equal(r.length, 1, r.join('\n'));
  assert.match(r[0]!, /calque « dessus ».*recouvre le visage de 0\.20–3\.60 s/);
  const habillage: Calque = { id: 'h', type: 'code', module: 'rude:habillage/compteur', parametres: { y: 0.35 }, debut: 0, duree: 4 };
  assert.match((await conseils([video, habillage]))[0]!, /parametres\.y/);
  // Caché par un plan plein, sous la vidéo, ou sur un décor flou : pas de visage à protéger.
  assert.deepEqual(await conseils([video, { id: 'plan', type: 'forme', forme: 'rectangle', largeur: 1, hauteur: 1, debut: 0, duree: 4 }, texte('t', 0.35)]), []);
  assert.deepEqual(await conseils([{ ...video, flou: 0.05 }, texte('t', 0.35)]), []);
});
