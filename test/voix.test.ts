// Choix de la voix et de son moteur, sans aucun modèle.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { lireConfig } from '../src/noyau/config.ts';

const { VOIX, VOIX_PAR_DEFAUT, choisirVoix } = await import('../src/generation/son.ts');
const { modeles } = lireConfig();

test('en français, la voix par défaut est native et passe par le modèle à référence', () => {
  const c = choisirVoix({ langue: 'fr' });
  assert.equal(c.voix, VOIX_PAR_DEFAUT.fr);
  assert.equal(c.modele, modeles.voixFr);
  assert.ok(c.reference!.texte.length > 20);
});

test('chaque voix française a son extrait et une description', () => {
  const natives = Object.keys(VOIX).filter((v) => choisirVoixSure(v)?.reference);
  assert.ok(natives.length >= 2);
  for (const v of natives) {
    assert.ok(existsSync(choisirVoix({ voix: v, langue: 'fr' }).reference!.audio), `extrait absent : ${v}`);
    assert.match(VOIX[v]!, /natif|native/);
  }
});

test('hors français, les voix Qwen restent, sans référence', () => {
  for (const langue of ['en', 'de', 'ja']) {
    assert.deepEqual(choisirVoix({ langue }), { voix: VOIX_PAR_DEFAUT.autres, modele: modeles.voix });
  }
  // Une voix étrangère demandée en toutes lettres reste possible en français.
  assert.deepEqual(choisirVoix({ voix: 'Serena', langue: 'fr', style: 'calme' }), { voix: 'serena', modele: modeles.voix });
});

test('ce que la voix ne sait pas faire est refusé avec une raison', () => {
  assert.throws(() => choisirVoix({ voix: 'inconnue', langue: 'fr' }), /Voix inconnue/);
  assert.throws(() => choisirVoix({ voix: 'claire', langue: 'en' }), /que français/);
  assert.throws(() => choisirVoix({ voix: 'antoine', langue: 'fr', style: 'joyeux' }), /style/);
});

function choisirVoixSure(voix: string) {
  try { return choisirVoix({ voix, langue: 'fr' }); } catch { return undefined; }
}
