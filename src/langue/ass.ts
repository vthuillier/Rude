// Export ASS : karaoké au mot, avec les mêmes écrans et à peu près le même style que l'incrustation.
import { createCanvas } from '@napi-rs/canvas';
import type { SousTitres, StyleSousTitres } from '../noyau/types.ts';
import { ecransDe, MODELES } from '../rendu/soustitres.ts';

const pipette = createCanvas(1, 1).getContext('2d');

/** Toute couleur CSS en &HAABBGGRR, où AA est la transparence. */
function couleurAss(css: string): string {
  pipette.clearRect(0, 0, 1, 1);
  pipette.fillStyle = '#000000';
  pipette.fillStyle = css;
  pipette.fillRect(0, 0, 1, 1);
  const [r, v, b, a] = pipette.getImageData(0, 0, 1, 1).data;
  return `&H${[255 - a!, b!, v!, r!].map((n) => n.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

const horloge = (cs: number) => {
  const n = (v: number) => String(v).padStart(2, '0');
  return `${Math.floor(cs / 360000)}:${n(Math.floor(cs / 6000) % 60)}:${n(Math.floor(cs / 100) % 60)}.${n(cs % 100)}`;
};

export function versAss(sousTitres: SousTitres, choix: StyleSousTitres, { largeur: W, hauteur: H }: { largeur: number; hauteur: number }): string {
  const modele = choix.modele ?? 'karaoke';
  const regle = MODELES[modele];
  const px = (choix.taille ?? regle.taille) * Math.min(W, H);
  const vertical = H / W > 1.5;
  const bandeau = modele === 'bandeau';
  const majuscules = choix.majuscules ?? regle.majuscules;
  const equilibre = choix.equilibre ?? !['karaoke', 'classique', 'mot'].includes(modele);
  const parEcran = modele === 'mot' ? 1 : (choix.motsParLigne ?? regle.parLigne) * (regle.lignes ?? 1);
  const active = choix.couleurActive ?? (modele === 'boite' ? '#ffffff' : modele === 'neon' ? '#ff3dcd' : '#ffe14d');
  const bord = couleurAss(bandeau ? choix.fond ?? 'rgba(8,10,16,0.74)' : modele === 'boite' ? choix.fond ?? '#7c3aed' : choix.contour ?? '#000000');
  const n = Math.round;
  // Fontsize compte la hauteur de ligne entière, plus grande que la taille des lettres.
  const style = ['Rude', choix.police ?? 'Poppins', n(px * 1.4), couleurAss(active), couleurAss(choix.couleur ?? '#ffffff'), bord, bord,
    -1, 0, 0, 0, 100, 100, 0, 0, bandeau ? 3 : 1, n(px * (bandeau ? 0.2 : 0.12)), bandeau ? 0 : n(px * 0.06), 5, n(W * 0.08), n(W * 0.08), 0, 1].join(',');

  const lignes = ecransDe(sousTitres, parEcran, equilibre).map((e) => {
    const debut = n(e.debut * 100);
    let fait = debut;
    const mots = e.mots.map((m, i) => {
      const jusque = Math.max(fait, n((e.mots[i + 1]?.debut ?? m.fin) * 100));
      const duree = jusque - fait;
      fait = jusque;
      const texte = (majuscules ? m.texte.toLocaleUpperCase('fr') : m.texte).replaceAll('\\', '/').replaceAll('{', '(').replaceAll('}', ')');
      return `{\\${modele === 'remplissage' ? 'kf' : 'k'}${duree}}${texte}`;
    });
    const y = choix.positions?.find((p) => e.debut >= p.de && e.debut < p.a)?.y ?? choix.y ?? (vertical ? 0.68 : H >= W ? 0.8 : 0.84);
    return `Dialogue: 0,${horloge(debut)},${horloge(n(e.fin * 100))},Rude,,0,0,0,,{\\pos(${n(W / 2)},${n(y * H)})}${mots.join(' ')}`;
  });

  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: ${style}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${lignes.join('\n')}
`;
}
