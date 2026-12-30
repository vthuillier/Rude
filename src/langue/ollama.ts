// Traduction de secours par Ollama, sortie JSON imposée et vérifiée.
import { lireConfig } from '../noyau/config.ts';
import { ErreurRude, messageDe } from '../noyau/erreurs.ts';
import { dire } from '../noyau/processus.ts';
import { avecVerrou } from '../noyau/verrou.ts';

const LOT = 25;

async function demander(textes: string[], de: string, vers: string): Promise<string[] | null> {
  const { url, modeleTraduction } = lireConfig().ollama;
  let reponse: Response;
  try {
    reponse = await fetch(new URL('/api/chat', url), {
      method: 'POST',
      signal: AbortSignal.timeout(10 * 60_000),
      body: JSON.stringify({
        model: modeleTraduction,
        stream: false,
        // Sans borne, Ollama peut réserver tout le contexte du modèle (42 Go observés pour ministral-3:8b).
        options: { temperature: 0, num_ctx: 4096 },
        keep_alive: '30s',
        format: {
          type: 'object', required: ['traductions'],
          properties: { traductions: { type: 'array', items: { type: 'string' }, minItems: textes.length, maxItems: textes.length } },
        },
        messages: [
          { role: 'system', content: `Tu traduis des sous-titres. Langue source (code ISO) : ${de}. Langue cible : ${vers}. Rends exactement ${textes.length} traductions, une par ligne reçue, dans le même ordre, sans fusionner ni découper, aussi brèves que l'original.` },
          { role: 'user', content: JSON.stringify({ lignes: textes }) },
        ],
      }),
    });
  } catch (e) {
    throw new ErreurRude(`Ollama injoignable : ${messageDe(e)}`, 'Lancer Ollama, ou fournir les traductions avec --textes.');
  }
  if (!reponse.ok) throw new ErreurRude(`Ollama a refusé (${reponse.status}) : ${(await reponse.text()).slice(0, 300)}`);
  try {
    const corps = (await reponse.json()) as { message: { content: string } };
    const { traductions } = JSON.parse(corps.message.content) as { traductions: unknown };
    const valides = Array.isArray(traductions) && traductions.length === textes.length
      && traductions.every((t) => typeof t === 'string' && t.trim());
    return valides ? (traductions as string[]) : null;
  } catch { return null; }
}

export const traduireParOllama = (textes: string[], de: string, vers: string): Promise<string[]> =>
  avecVerrou('traduction', async () => {
    const rendus: string[] = [];
    for (let i = 0; i < textes.length; i += LOT) {
      dire(`traduction ${Math.min(i + LOT, textes.length)}/${textes.length}`);
      const lot = textes.slice(i, i + LOT);
      // Un lot mal compté se reprend ligne par ligne : le nombre est alors garanti.
      let r = await demander(lot, de, vers);
      if (!r) {
        r = [];
        for (const t of lot) {
          const seul = await demander([t], de, vers);
          if (!seul) throw new ErreurRude(`Traduction impossible par Ollama : « ${t} »`, 'Fournir les traductions avec --textes.');
          r.push(seul[0]!);
        }
      }
      rendus.push(...r);
    }
    return rendus;
  }, { garderOllama: true });
