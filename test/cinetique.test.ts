import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createCanvas } from '@napi-rs/canvas';

const dossier = mkdtempSync(join(tmpdir(), 'rude-cinetique-test-'));
process.env.RUDE_PROJETS = dossier;
process.env.RUDE_SILENCE = '1';
after(() => rmSync(dossier, { recursive: true, force: true }));

const { composer, dessinerCinetique, etaler, motsDuCalque, paginer, passages, souder, STYLES_CINETIQUE } = await import('../src/rendu/cinetique.ts');
const { preparerHabillage } = await import('../src/rendu/habillage.ts');
const { chargerPolices } = await import('../src/rendu/polices.ts');
const { creerProjet, dossierDe } = await import('../src/noyau/projet.ts');
chargerPolices();

const TEXTE = 'Anticonstitutionnellement, l’extraordinaire ! À 3 000 € ? Oui : 100 %. Et l’aujourd’hui qu’on n’a pas vu… Y a-t-il un « si » ? '
  + 'Rude a appris de nouvelles choses. Des transitions : iris, volets, glitch. Des sous-titres, avec les accents, même à côté du décor. '
  + 'Des graphiques animés. Et la miniature est prête. À toi de monter.';
const MOTS = etaler(TEXTE, 0.3, 30);
const OPTIONS = { couleur: '', accent: '', fond: '', police: '', accents: [] as string[], echelle: 1 };
/** Les trois formats, en unités de 1/1080 du petit côté. */
const CADRES = [[1080, 1920], [1920, 1080], [1080, 1080]] as const;

type Pose = ReturnType<typeof composer>[number]['mots'][number];
const boite = (p: Pose) => {
  const [l, h] = p.droit ? [p.h, p.l] : [p.l, p.h];
  return { x0: p.cx - l / 2, x1: p.cx + l / 2, y0: p.cy - h / 2, y1: p.cy + h / 2 };
};

test('pagination : tout y est, 6 mots au plus, ni phrase enjambée ni groupe serré coupé', () => {
  const soudes = souder(MOTS);
  const textes = soudes.map((m) => m.texte.replaceAll(' ', ' '));
  for (const t of ['3 000 € ?', 'Oui :', '100 %.', '« si » ?', 'l’extraordinaire !']) assert.ok(textes.includes(t), `${t} : ${textes.join(' | ')}`);
  const pages = paginer(soudes);
  assert.deepEqual(pages.flat(), soudes);
  for (const p of pages) {
    const t = p.map((m) => m.texte).join(' ');
    assert.ok(p.length <= 6, t);
    assert.ok(p.slice(0, -1).every((m) => !/[.!?…]$/.test(m.texte)), `phrase enjambée : ${t}`);
    assert.ok(!/(^| )(le|la|les|un|une|des|de|du|à|et|l’|y)$/i.test(t), `coupé après un mot-outil : ${t}`);
  }
  assert.ok(pages.some((p) => p.length === 1 && p[0]!.texte === 'volets,'), 'un mot isolé a sa page');
});

test('mise en page : dans la zone sûre, sans chevauchement, identique d’un appel à l’autre', () => {
  for (const style of STYLES_CINETIQUE) {
    for (const [L, H] of CADRES) {
      const pages = composer(MOTS, { ...OPTIONS, style }, L, H);
      assert.deepEqual(composer(MOTS, { ...OPTIONS, style }, L, H), pages);
      const [haut, bas] = H > L ? [0.12, 0.8] : [0.05, 0.95];
      for (const page of pages) {
        const ou = `${style} ${L}×${H} « ${page.mots.map((m) => m.texte).join(' ')} »`;
        const c = Math.cos(page.angle), s = Math.sin(page.angle);
        for (const [i, m] of page.mots.entries()) {
          const b = boite(m);
          for (const [x, y] of [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]]) {
            // Incliné, et au bout de la lente avancée de la page.
            const dx = (x! - page.cx) * 1.018, dy = (y! - page.cy) * 1.018;
            const X = page.cx + dx * c - dy * s, Y = page.cy + dx * s + dy * c;
            assert.ok(X >= 0.04 * L && X <= 0.96 * L && Y >= haut * H && Y <= bas * H, `${ou} : « ${m.texte} » hors zone (${X.toFixed(0)}, ${Y.toFixed(0)})`);
          }
          for (const autre of page.mots.slice(i + 1)) {
            const a = boite(autre);
            assert.ok(b.x1 <= a.x0 + 1 || a.x1 <= b.x0 + 1 || b.y1 <= a.y0 + 1 || a.y1 <= b.y0 + 1, `${ou} : « ${m.texte} » chevauche « ${autre.texte} »`);
          }
        }
      }
    }
  }
});

test('chaque mot est à l’écran à l’instant où il est dit, et pas avant', () => {
  for (const style of STYLES_CINETIQUE) {
    for (const [L, H] of CADRES) {
      const pages = composer(MOTS, { ...OPTIONS, style }, L, H), trajet = passages(pages, style);
      const k = 0.25, toile = createCanvas(L * k, H * k), ctx = toile.getContext('2d');
      const image = (t: number) => {
        ctx.reset();
        ctx.scale(k, k);
        dessinerCinetique(ctx, pages, trajet, style, t, L, H);
        return Buffer.from(toile.data());
      };
      /** Pixels que ce mot, à lui seul, change à l'image. */
      const part = (m: Pose, t: number) => {
        const avec = image(t);
        m.visible = false;
        const sans = image(t);
        m.visible = true;
        let n = 0;
        for (let i = 0; i < avec.length; i += 4) if (Math.abs(avec[i]! - sans[i]!) + Math.abs(avec[i + 1]! - sans[i + 1]!) + Math.abs(avec[i + 2]! - sans[i + 2]!) > 40) n++;
        return n;
      };
      for (const page of pages) {
        for (const [i, m] of page.mots.entries()) {
          const ou = `${style} ${L}×${H} « ${m.texte} » à ${m.mot.debut.toFixed(2)} s`;
          const n = part(m, m.mot.debut);
          // L'encre d'un mot couvre bien plus que 6 % de sa boîte, même en petites capitales espacées.
          assert.ok(n > 0.06 * m.l * m.h * k * k, `${ou} : ${n} pixels seulement`);
          // Le premier mot d'une page arrive avec elle.
          if (i && m.mot.debut - page.mots[i - 1]!.mot.debut > 0.2) assert.equal(part(m, m.mot.debut - 0.12), 0, `${ou} : visible avant d'être dit`);
        }
      }
    }
  }
});

test('mots accentués en couleur, style et fond changent l’image, transparent laisse voir dessous', async () => {
  const pages = composer(MOTS, { ...OPTIONS, style: 'bloc', accents: ['nouvelles choses'], accent: '#00ff00' }, 1080, 1920);
  const mots = pages.flatMap((p) => p.mots.map((m) => [m, p] as const)).filter(([m]) => /^(nouvelles|choses)/i.test(m.mot.texte));
  assert.equal(mots.length, 2);
  for (const [m, p] of mots) assert.equal(m.couleur, p.palette.accent);

  creerProjet('essai', 'essai', 'short');
  const rendu = async (parametres: Record<string, unknown>, t: number) => {
    const dessin = await preparerHabillage('essai', 'rude:habillage/cinetique', parametres);
    const toile = createCanvas(270, 480);
    await dessin(toile.getContext('2d'), { t, p: t / 6, duree: 6, largeur: 270, hauteur: 480, parametres: {} });
    return Buffer.from(toile.data());
  };
  const [a, b, c] = [await rendu({ texte: 'Prêt ? Partez !' }, 1), await rendu({ texte: 'Prêt ? Partez !', style: 'brut' }, 1), await rendu({ texte: 'Prêt ? Partez !', fond: 'transparent' }, 1)];
  assert.ok(!a.equals(b));
  assert.equal(a[3], 255);
  assert.equal(c[3], 0);
  assert.ok(c.some((v, i) => i % 4 === 3 && v === 255), 'le texte reste');
  await assert.rejects(preparerHabillage('essai', 'rude:habillage/cinetique', { style: 'neon' }), /style inconnu/);
});

test('les temps viennent de la voix : piste, départ, vitesse, calque, sous-titres', async () => {
  creerProjet('voix', 'voix', 'short');
  const medias = join(dossierDe('voix'), 'medias');
  writeFileSync(join(medias, 'v.wav.json'), JSON.stringify({ mots: [{ texte: 'un', debut: 0, fin: 0.4 }, { texte: 'deux', debut: 2, fin: 2.4 }, { texte: 'trois', debut: 4, fin: 4.4 }] }));
  const sons = [{ id: 'voix', role: 'voix' as const, source: 'medias/v.wav', debut: 10, depart: 1, vitesse: 2 }];
  const ctx = { debut: 9, duree: 20, sons };
  const attendu = [{ texte: 'deux', debut: 1.5, fin: 1.7 }, { texte: 'trois', debut: 2.5, fin: 2.7 }];
  const arrondi = (l: { texte: string; debut: number; fin: number }[] | null) => l!.map((m) => ({ texte: m.texte, debut: +m.debut.toFixed(3), fin: +m.fin.toFixed(3) }));
  for (const voix of ['', 'voix', 'medias/v.wav', 'medias/v.wav.json']) assert.deepEqual(arrondi(motsDuCalque('voix', voix, ctx)), attendu, voix);

  writeFileSync(join(dossierDe('voix'), 'fr.json'), JSON.stringify({ langue: 'fr', segments: [{ texte: 'salut toi', debut: 5, fin: 6, mots: [] }] }));
  assert.equal(motsDuCalque('voix', '', { debut: 4, duree: 5, sons: [], sousTitres: 'fr.json' })![0]!.debut, 1);
  assert.equal(motsDuCalque('voix', '', { debut: 0, duree: 5, sons: [] }), null);
  assert.throws(() => motsDuCalque('voix', 'absente.wav', ctx), /aucun mot calé/);
  assert.throws(() => motsDuCalque('voix', 'voix', { ...ctx, debut: 100 }), /aucun mot dit/);
});

/** La voix de démonstration : mots et temps tels que générés, posés à 0,3 s. */
const VOIX: [string, number, number][] = [['Rude', 0, 0.48], ['a', 0.64, 0.8], ['appris', 0.8, 1.12], ['de', 1.12, 1.28], ['nouvelles', 1.28, 1.52], ['choses.', 1.52, 2.08], ['Des', 2.4, 2.56], ['transitions :', 2.56, 3.2], ['iris,', 3.52, 4.08], ['volets,', 4.24, 4.8], ['glitch.', 4.96, 5.44], ['Des', 5.52, 5.68], ['sous-titres,', 5.68, 6.4], ['avec', 6.56, 6.72], ['les', 6.72, 6.88], ['accents,', 6.88, 7.36], ['même', 7.6, 7.84], ['à', 7.84, 7.88], ['côté', 7.88, 8.16], ['du', 8.16, 8.24], ['décor.', 8.24, 8.96], ['Des', 9.36, 9.52], ['bandeaux,', 9.52, 10], ['des', 10.16, 10.24], ['compteurs,', 10.24, 11.04], ['des', 11.28, 11.36], ['graphiques', 11.36, 11.84], ['animés.', 11.84, 12.32], ['Des', 12.48, 12.64], ['fonds', 12.64, 12.96], ['en', 13.04, 13.2], ['trois', 13.2, 13.44], ['dimensions.', 13.44, 14], ['Des', 14.4, 14.48], ['bruitages', 14.48, 15.04], ['posés', 15.04, 15.28], ['tout', 15.28, 15.44], ['seuls.', 15.44, 15.84], ['Du', 16.22, 16.38], ['grain,', 16.38, 16.78], ['de', 17.58, 17.66], ['la', 17.66, 17.82], ['couleur,', 17.82, 18.38], ['des', 18.46, 18.62], ['formes', 18.62, 19.02], ['qui', 19.02, 19.18], ['se', 19.18, 19.34], ['tracent.', 19.34, 19.9], ['Des', 20.54, 20.7], ['coupes', 20.7, 20.94], ['calées', 21.1, 21.42], ['sur', 21.42, 21.66], ['la', 21.66, 21.74], ['musique.', 21.74, 22.3], ['Et', 22.78, 22.86], ['la', 22.86, 22.94], ['miniature', 22.94, 23.5], ['est', 23.5, 23.54], ['prête.', 23.54, 23.98], ['À', 24.14, 24.3], ['toi', 24.3, 24.54], ['de', 24.54, 24.62], ['monter.', 24.62, 25.02]];

test('sur toute la voix : jamais plus de 0,15 s sans un mot, et chaque mot reste 0,35 s', () => {
  const mots = VOIX.map(([texte, debut, fin]) => ({ texte, debut: debut + 0.3, fin: fin + 0.3 }));
  for (const style of STYLES_CINETIQUE) {
    for (const [L, H] of CADRES) {
      const pages = composer(mots, { ...OPTIONS, style }, L, H), trajet = passages(pages, style);
      const k = 0.2, toile = createCanvas(L * k, H * k), ctx = toile.getContext('2d');
      const image = (t: number) => {
        ctx.reset();
        ctx.scale(k, k);
        dessinerCinetique(ctx, pages, trajet, style, t, L, H);
        return Buffer.from(toile.data());
      };
      const differe = (a: Buffer, b: Buffer) => {
        let n = 0;
        for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 40) n++;
        return n;
      };
      const tous = pages.flatMap((p) => p.mots);
      const montrer = (visible: boolean, lesquels = tous) => { for (const m of lesquels) m.visible = visible; };
      let nu = 0;
      for (let t = mots[0]!.debut; t < 25.5; t += 1 / 30) {
        const avec = image(t);
        montrer(false);
        nu = differe(avec, image(t)) > 60 ? 0 : nu + 1;
        montrer(true);
        assert.ok(nu / 30 <= 0.15, `${style} ${L}×${H} : écran sans un mot à ${t.toFixed(2)} s`);
      }
      for (const [i, page] of pages.entries()) {
        const suivante = pages[i + 1]?.debut ?? Infinity;
        for (const m of page.mots) {
          const t = Math.min(m.mot.debut + 0.35, suivante - 0.02) - 0.001;
          const ou = `${style} ${L}×${H} « ${m.texte} » à ${t.toFixed(2)} s`;
          // Encore à sa place : aucun passage n'a commencé.
          assert.ok(!trajet[i + 1] || t <= trajet[i + 1]!.debut + 1e-6, `${ou} : déjà emporté`);
          const avec = image(t);
          montrer(false, [m]);
          const n = differe(avec, image(t));
          montrer(true, [m]);
          assert.ok(n > 0.06 * m.l * m.h * k * k, `${ou} : ${n} pixels`);
        }
      }
    }
  }
});
