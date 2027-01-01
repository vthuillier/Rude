// Le format de `projet.json`. Les temps sont des secondes, les longueurs des fractions, jamais des pixels :
// x, y, largeur, hauteur, largeurMax : fractions de la largeur ou de la hauteur du cadre ;
// taille, epaisseur, flou, dx, dy, marge, arrondi : fractions du petit côté du cadre (contour fin : 0.004).
// Effets « glisser-* » : sens du mouvement (glisser-haut entre par le bas et sort par le haut).
// Passages : courbe « douce » par défaut.

export type Couleur = string; // toute couleur CSS : #ff8800, rgba(…)
export type Courbe = 'lineaire' | 'douce' | 'entree' | 'sortie' | 'rebond' | 'elastique';

/** Une valeur qui change dans le temps. `t` est compté depuis le début du calque ; `courbe` est celle du trajet qui arrive à cette clé, linéaire par défaut. */
export interface Cle { t: number; v: number; courbe?: Courbe }

export type Effet =
  | 'fondu' | 'zoom' | 'rebond' | 'flou'
  | 'glisser-haut' | 'glisser-bas' | 'glisser-gauche' | 'glisser-droite'
  | 'balayage-droite' | 'balayage-gauche' | 'balayage-haut' | 'balayage-bas'
  /** Voir docs/EFFETS-MONTAGE.md. « file-* » : panoramique filé, sens du mouvement. */
  | 'iris' | 'volets' | 'zoom-flou' | 'rotation' | 'glitch' | 'file-gauche' | 'file-droite';

export interface Passage { effet: Effet; duree: number; courbe?: Courbe }

export type Animable = 'x' | 'y' | 'echelle' | 'rotation' | 'opacite' | 'flou';

export interface CalqueBase {
  id: string;
  debut: number;
  duree: number;
  /** Centre du calque, 0.5 par défaut. */
  x?: number;
  y?: number;
  echelle?: number;
  /** Degrés. */
  rotation?: number;
  opacite?: number;
  /** Rayon de flou, en fraction du petit côté du cadre. */
  flou?: number;
  cles?: Partial<Record<Animable, Cle[]>>;
  entree?: Passage;
  sortie?: Passage;
  /** Mode de fusion CSS : multiply, screen, overlay… */
  fusion?: string;
  /** Tremblement. `force` : amplitude en fraction du petit côté ; `frequence` en Hz (8) ; `amorti` : extinction par seconde (0). */
  secousse?: { force: number; frequence?: number; amorti?: number };
}

/** Point visé dans la source à un instant du calque : zooms dans une vidéo, suivi d'un visage. */
export interface CleCadre { t: number; zoom: number; x: number; y: number; courbe?: Courbe }

/** Réglage des couleurs. 0 ou absent = inchangé ; toutes les valeurs vont de -1 à 1. */
export interface Etalonnage {
  exposition?: number;
  contraste?: number;
  saturation?: number;
  /** Négatif = plus froid, positif = plus chaud. */
  temperature?: number;
  /** De 0 à 1 : assombrit les bords. */
  vignette?: number;
  /** Table de couleurs .cube, relative au projet. */
  lut?: string;
}

/** Boîte dans laquelle le média est placé. Par défaut : tout le cadre. */
export interface Boite {
  largeur?: number;
  hauteur?: number;
  cadrage?: 'couvrir' | 'contenir';
  /** Coins arrondis, en fraction du petit côté du cadre. */
  arrondi?: number;
  etalonnage?: Etalonnage;
  /** Retourne l'image de gauche à droite. */
  miroir?: boolean;
  /** Parts de la source retirées à chaque bord ; `camera` et `cadre` visent ce qui reste. */
  rogner?: { haut?: number; bas?: number; gauche?: number; droite?: number };
  /** Découpe en ovale, ou par une image (son alpha, sinon sa luminance) étirée à la taille du média. */
  masque?: 'ellipse' | { source: string };
  /** Cadre autour du média, à l'extérieur. */
  contour?: { couleur: Couleur; epaisseur: number };
  ombre?: { couleur: Couleur; flou: number; dx?: number; dy?: number };
  /** Le média est « contenu » et le reste de la boîte est rempli par lui-même, flouté et assombri. */
  fondFlou?: boolean;
}

export interface CalqueImage extends CalqueBase, Boite {
  type: 'image';
  source: string;
  /** Mouvement de caméra dans l'image. zoom >= 1, x et y = point visé (0 à 1). */
  camera?: { de: { zoom: number; x: number; y: number }; a: { zoom: number; x: number; y: number }; courbe?: Courbe };
}

export interface CalqueVideo extends CalqueBase, Boite {
  type: 'video';
  source: string;
  /** Point de départ dans la source, en secondes. */
  depart?: number;
  vitesse?: number;
  /** Que faire quand la source est finie. Par défaut : figer la dernière image. */
  fin?: 'figer' | 'boucler' | 'masquer';
  /** Gain du son de la source en dB. Absent : son coupé. */
  gain?: number;
  /** Quelqu'un parle dans la vidéo : la musique baisse sous sa voix. */
  parle?: boolean;
  /** Effet sonore et clés de volume du son de la source : mêmes champs que `filtre` et `cles` d'une piste. Demandent `gain`. */
  sonFiltre?: FiltreSon;
  sonCles?: Cle[];
  /** Cadre mobile dans la source : zoom >= 1, x et y = point visé (0 à 1). `t` depuis le début du calque. */
  cadre?: CleCadre[];
}

export interface CalqueTexte extends CalqueBase {
  type: 'texte';
  texte: string;
  police?: string;
  graisse?: number;
  /** Hauteur des lettres, en fraction du petit côté du cadre. */
  taille?: number;
  couleur?: Couleur;
  contour?: { couleur: Couleur; epaisseur: number };
  ombre?: { couleur: Couleur; flou: number; dx?: number; dy?: number };
  /** Cartouche derrière le texte. */
  fond?: { couleur: Couleur; marge?: number; arrondi?: number };
  alignement?: 'gauche' | 'centre' | 'droite';
  /** Largeur maximale avant retour à la ligne, en fraction du cadre. */
  largeurMax?: number;
  interligne?: number;
  animation?: 'aucune' | 'mots' | 'lettres' | 'machine' | 'rebond' | 'flou' | 'vague' | 'surligne';
  /** Durée entre deux mots ou deux lettres ; pour `surligne`, durée du trait sur une ligne. */
  cadence?: number;
  /** Les mots ou les lettres repartent en cascade avant la fin du calque. */
  sortieAnimee?: boolean;
  /** Couleur des lettres en dégradé sur tout le bloc ; angle en degrés, 0 = de gauche à droite. */
  degrade?: { angle?: number; couleurs: Couleur[] };
  lueur?: { couleur: Couleur; rayon: number };
  /** Mots mis en couleur ; casse et ponctuation ignorées. */
  accents?: { mots: string[]; couleur: Couleur };
  /** Ajouté entre les lettres, en fraction du petit côté du cadre. */
  espacement?: number;
  /** Couleur du marqueur de l'animation `surligne` ; sous lui le texte prend `accents.couleur`, sinon noir ou blanc. */
  surligneur?: Couleur;
}

export interface CalqueForme extends CalqueBase {
  type: 'forme';
  /** `ligne` et `fleche` vont du milieu gauche au milieu droit de la boîte (orienter avec `rotation`). */
  forme: 'rectangle' | 'ellipse' | 'ligne' | 'fleche' | 'triangle' | 'etoile' | 'polygone';
  /** Branches de l'étoile (5) ou côtés du polygone (6). */
  cotes?: number;
  /** Part du contour dessinée, de 0 à 1 ; les clés la font se tracer. */
  trace?: number | Cle[];
  largeur: number;
  hauteur: number;
  arrondi?: number;
  couleur?: Couleur;
  /** Dégradé linéaire ; angle en degrés, 0 = de gauche à droite. */
  degrade?: { angle?: number; couleurs: Couleur[] };
  contour?: { couleur: Couleur; epaisseur: number };
}

/** Dessin libre : un module qui exporte `dessiner(ctx, infos)`. */
export interface CalqueCode extends CalqueBase {
  type: 'code';
  module: string;
  parametres?: Record<string, unknown>;
  /** `id` d'une piste de `sons` que le dessin écoute (`infos.son`). Demande `rude rythme` sur sa source. */
  son?: string;
}

/** Ce que joue la piste écoutée à l'instant dessiné. Le gain, les fondus et la baisse sous la voix n'y comptent pas. */
export interface InfosSon {
  /** Énergie de 0 à 1 : toute la bande, sous 250 Hz, de 250 Hz à 4 kHz, au-dessus. 0 hors de la piste. */
  volume: number;
  graves: number;
  mediums: number;
  aigus: number;
  /** Secondes depuis le dernier temps et la dernière attaque entendus ; Infinity avant le premier et hors de la piste. */
  depuisTemps: number;
  depuisAttaque: number;
  /** Temps par minute ; 0 hors de la piste ou sans rythme trouvé. */
  tempo: number;
}

/** Résultat de `rude rythme` : analyses/<média>.rythme.json. Tous les temps sont ceux de la source. */
export interface Rythme {
  version: number;
  /** Source analysée, taille et date de son fichier : si elles changent, l'analyse est refaite. */
  source: string;
  taille: number;
  modifie: number;
  /** Empreinte du contenu ; absente des analyses anciennes, jugées alors sur `modifie`. */
  empreinte?: string;
  duree: number;
  tempo: number;
  /** Présent si le morceau change de tempo : ses extrêmes ; `tempo` n'est alors que le plus fréquent. */
  variable?: { min: number; max: number };
  temps: number[];
  attaques: { t: number; force: number }[];
  /** Valeurs d'enveloppe par seconde ; la valeur i est à i / cadence. */
  cadence: number;
  enveloppes: { volume: number[]; graves: number[]; mediums: number[]; aigus: number[] };
}

export interface InfosDessin {
  /** Secondes depuis le début du calque, et avancement de 0 à 1. */
  t: number;
  p: number;
  duree: number;
  largeur: number;
  hauteur: number;
  parametres: Record<string, unknown>;
  /** Présent si le calque désigne une piste par `son`. */
  son?: InfosSon;
}

export type Calque = CalqueImage | CalqueVideo | CalqueTexte | CalqueForme | CalqueCode;

export type Role = 'voix' | 'musique' | 'ambiance' | 'effet';

export type FiltreSon = 'telephone' | 'radio' | 'etouffe' | 'grotte' | 'echo';

export interface PisteSon {
  id: string;
  role: Role;
  source: string;
  debut: number;
  /** Absent : jusqu'à la fin de la source. */
  duree?: number;
  depart?: number;
  /** dB, 0 par défaut. */
  gain?: number;
  fonduEntree?: number;
  fonduSortie?: number;
  boucle?: boolean;
  /** Volume qui change : dB ajoutés à `gain`, `t` depuis le début de la piste. */
  cles?: Cle[];
  /** 0.25 à 4, sans changer la hauteur. `duree` reste le temps passé dans le montage. */
  vitesse?: number;
  /** Demi-tons, -24 à 24, sans changer la durée. */
  hauteur?: number;
  /** -1 (à gauche) à 1 (à droite). */
  panoramique?: number;
  filtre?: FiltreSon;
  /** Musique et ambiance : part de la baisse sous la voix, 0 à 1. 1 par défaut ; 0 = ne baisse pas. */
  attenuation?: number;
}

export interface StyleSousTitres {
  /** Voir docs/SOUS-TITRES.md. `karaoke` par défaut. */
  modele?: 'karaoke' | 'classique' | 'mot' | 'boite' | 'bandeau' | 'apparition' | 'remplissage' | 'neon';
  police?: string;
  graisse?: number;
  taille?: number;
  couleur?: Couleur;
  couleurActive?: Couleur;
  contour?: Couleur;
  /** Position verticale du centre, 0 à 1. */
  y?: number;
  majuscules?: boolean;
  motsParLigne?: number;
  /** Couleur de la pastille (`boite`) ou du cartouche (`bandeau`). */
  fond?: Couleur;
  /** Mots ou expressions mis en couleur ; accents et casse ignorés. */
  accents?: { mots: string[]; couleur: Couleur };
  /** Dialogue : couleur des mots de chaque locuteur, ex. `{ "claire": "#7dd3fc" }`. */
  locuteurs?: Record<string, Couleur>;
  /** Arrivée de chaque écran. `bandeau` : fondu par défaut ; les autres : aucune. */
  entree?: 'aucune' | 'fondu' | 'rebond' | 'montee';
  /** Un écran trop haut est découpé en plusieurs. `bandeau` : 2 par défaut. */
  lignesMax?: number;
  /** Ne laisse pas « de », « le », « et »… en fin d'écran. Oui par défaut sauf pour karaoke, classique et mot. */
  equilibre?: boolean;
  /** Passages (secondes du montage) où les sous-titres changent de hauteur. */
  positions?: { de: number; a: number; y: number }[];
}

/** Effets sur le cadre entier, après les calques et avant les sous-titres. `t` des clés : depuis le début de la vidéo. */
export interface Effets {
  /** Halo autour des zones claires. */
  bloom?: {
    /** 0 à 2, 0.6 par défaut. */
    force?: number | Cle[];
    /** Clarté (0 à 1) à partir de laquelle une zone rayonne, 0.75 par défaut. */
    seuil?: number;
    /** Étendue du halo, en fraction du petit côté du cadre : 0.005 à 0.2, 0.04 par défaut. */
    rayon?: number;
  };
  /** 0 à 1 : assombrit les bords. */
  vignette?: number | Cle[];
  /** Tremblement de tout le cadre, légèrement agrandi pour ne pas montrer de bord. */
  secousse?: { force: number | Cle[]; frequence?: number };
  /** Étalonnage de tout le cadre (sans `vignette`, qui est au-dessus). */
  etalonnage?: Etalonnage;
  /** 0 à 1 : grain de pellicule. */
  grain?: number | Cle[];
  /** 0 à 1 : décalage rouge/bleu qui grandit vers les bords. */
  aberration?: number | Cle[];
  /** 0 à 1 : variation de lumière d'une image à l'autre. */
  scintillement?: number | Cle[];
  /** Voile de couleur (blanc) : `force` de 0 à 1, à donner par clés. */
  flash?: { force: number | Cle[]; couleur?: Couleur };
  /** Bandes cinéma : `ratio` largeur/hauteur de l'image visible ; `force` de 0 (absentes) à 1. */
  bandes?: { ratio: number; force?: number | Cle[]; couleur?: Couleur };
}

export interface Projet {
  version: 1;
  nom: string;
  titre: string;
  langue: string;
  format: { largeur: number; hauteur: number; ips: number };
  /** Absent : fin du dernier calque. */
  duree?: number;
  fond?: Couleur;
  /** Du fond vers l'avant. */
  calques: Calque[];
  sons: PisteSon[];
  sousTitres?: { fichier: string; style?: StyleSousTitres };
  effets?: Effets;
}

/** `locuteur` : qui parle, dans un dialogue. */
export interface Mot { texte: string; debut: number; fin: number; locuteur?: string }
export interface Segment { texte: string; debut: number; fin: number; mots: Mot[] }
export interface SousTitres { langue: string; segments: Segment[]; /** Mots voulus par `corriger`, que `relire` ne dit pas inconnus. */ corriges?: string[] }

/** Fiche enregistrée à côté de chaque média généré : `<fichier>.json`. */
export interface Fiche {
  fichier: string;
  outil: string;
  cree: string;
  duree?: number;
  largeur?: number;
  hauteur?: number;
  graine?: number;
  demande: Record<string, unknown>;
  /** Défauts connus du média, à regarder avant de s'en servir (modèle 3D en partie deviné). */
  avertissements?: string[];
  /** Musique : instant où elle se tait, parfois avant la durée demandée. */
  finUtile?: number;
  /** Voix : calage des mots, temps relatifs au début du fichier. */
  mots?: Mot[];
  /** Voix : texte dit et langue. */
  texte?: string;
  langue?: string;
  /** Voix : les morceaux dits l'un après l'autre (secondes dans le fichier, `n` mots), pour `--reprendre`. */
  morceaux?: { cle: string; texte: string; de: number; a: number; n: number; graine: number }[];
}

/** Résultat de `rude analyser` : analyses/<média>.json. Tous les temps sont ceux de la source. */
export interface Analyse {
  source: string;
  duree: number;
  langue?: string;
  /** Ce qui est dit, mot à mot. Vide s'il n'y a pas de voix. */
  segments: Segment[];
  silences: { debut: number; fin: number }[];
  /** Euh, faux départs, phrases redites : candidats à la coupe, jamais coupés sans décision. */
  hesitations: { debut: number; fin: number; texte: string; /** `reprise` : redite ; `a-verifier` : répétition peut-être voulue, jamais coupée d'office. */ genre: 'tic' | 'faux-depart' | 'reprise' | 'a-verifier' }[];
  /** Changements de plan dans l'image. */
  plans: number[];
  /** Visage principal, environ 5 mesures par seconde : centre et taille en fractions du cadre. `autre` : le second, quand il est là. */
  visages: { t: number; x: number; y: number; largeur: number; hauteur: number; autre?: { x: number; y: number; largeur: number; hauteur: number } }[];
  son?: { volume: number; crete: number; bruit: number };
  image?: { luminosite: number; contraste: number; saturation: number; etalonnageConseille: Etalonnage };
  conseils: string[];
}

/** Plan de montage d'un rush : montages/<média>.json. Claude relit et corrige `garder`, l'ordre et les bornes. */
export interface PlanDeCoupe {
  source: string;
  passages: { debut: number; fin: number; texte: string; garder: boolean; raison?: string }[];
}
