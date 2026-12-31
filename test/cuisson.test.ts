// Un modèle 3D en grande partie deviné est signalé ; les réussis passent sans bruit.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { avertissementsCuisson } = await import('../src/generation/trois_d.ts');

test('surface jamais vue : les modèles réussis de lemon-tree passent, la voiture est signalée', () => {
  for (const reussi of [0.14, 0.191, 0.199, 0.195, 0.315, 0.318, 0.4]) assert.deepEqual(avertissementsCuisson(reussi), [], `${reussi}`);
  const [message, ...autres] = avertissementsCuisson(0.587);
  assert.equal(autres.length, 0);
  assert.match(message!, /^59 % de la surface/);
  assert.match(message!, /tourniquet/);
});
