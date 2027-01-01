// Icônes vectorielles dessinées à la main : une grille de 48, trait de 3,2 à bouts ronds, marge de 5.
// Aucune marque ni logo. `f` : formes fermées (remplies en « plein ») ; `t` : traits (dans une forme, ils y sont
// évidés en « plein ») ; `m` : mots de recherche.
// Commandes : M x y · L x y… · C x1 y1 x2 y2 x y · Q x1 y1 x y · Z · A cx cy r a0 a1 (degrés, dans le sens horaire
// si a1 > a0, relié au tracé en cours) · N (nouveau tracé) · O cx cy r (cercle) · E cx cy rx ry (ellipse) · R x y l h r (rectangle arrondi) · P x y r (point plein).
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createCanvas, Path2D, type SKRSContext2D } from '@napi-rs/canvas';
import { DOSSIER_CACHE } from '../noyau/config.ts';
import { ErreurRude } from '../noyau/erreurs.ts';
import { borner, courber } from './animation.ts';
import { chargerPolices } from './polices.ts';
import { ecrire, largeurTexte, ombre, partie, rectangle } from './traces.ts';

export interface Icone { f?: string; t?: string; m: string }

export const ICONES: Record<string, Icone> = {
  // ── Argent ──
  billet: { f: 'R 4 12 40 24 3', t: 'O 24 24 6 M 11 24 L 11.1 24 M 37 24 L 37.1 24', m: 'argent cash monnaie paiement salaire prix' },
  piece: { f: 'O 24 24 19', t: 'A 26 24 9 50 310 M 13 21 L 26 21 M 13 27 L 25 27', m: 'euro argent monnaie prix coût' },
  tirelire: { f: 'M 10 24 C 10 17 16 13 24 13 C 27 13 29 13.5 31 14.5 L 37 11 L 37 18 C 39 20 40 22 40 23 L 44 24 L 44 30 L 39 31 C 38 33 36 35 34 36 L 34 41 L 28 41 L 27 37.5 L 21 37.5 L 20 41 L 14 41 L 14 35 C 11.5 32.5 10 29 10 26 Z', t: 'M 20 19 Q 24 17.5 28 19 M 10 25 Q 4 24 6 19 P 34 23 1.8', m: 'argent épargne économie cochon banque' },
  portefeuille: { f: 'R 6 13 36 28 4', t: 'M 9 13 L 33 7 L 34 13 M 42 22 L 32 22 A 32 27 5 270 90 L 42 32 P 33 27 2', m: 'argent budget porte-monnaie' },
  'carte-bancaire': { f: 'R 5 11 38 27 4', t: 'M 5 20 L 43 20 M 11 30 L 19 30 M 33 30 L 37 30', m: 'paiement banque achat cb argent' },
  euro: { t: 'A 28 24 16 45 315 M 7 20 L 28 20 M 7 28 L 26 28', m: 'argent monnaie prix devise' },
  panier: { f: 'M 7 19 L 41 19 L 36 40 L 12 40 Z', t: 'M 15 19 L 21 7 M 33 19 L 27 7 M 19 26 L 20 33 M 29 26 L 28 33', m: 'achat courses boutique commande' },
  cadeau: { f: 'R 6 15 36 9 2 M 9 24 L 39 24 L 39 42 L 9 42 Z', t: 'M 24 15 L 24 42 M 24 15 C 16 15 12 12 14 8.5 C 17 4.5 23 9 24 15 C 25 9 31 4.5 34 8.5 C 36 12 32 15 24 15', m: 'offre surprise bonus gratuit récompense' },
  etiquette: { f: 'M 7 7 L 24 7 L 42 25 L 25 42 L 7 24 Z', t: 'O 15.5 15.5 3', m: 'prix promo solde tag label' },
  pourcentage: { t: 'M 37 11 L 11 37 O 14 14 6 O 34 34 6', m: 'taux remise promo ratio intérêt' },
  // ── Temps ──
  horloge: { f: 'O 24 24 19', t: 'M 24 13 L 24 24 L 32 29', m: 'temps heure durée délai pendule' },
  sablier: { f: 'M 12 6 L 36 6 C 36 16 28 20 27 24 C 28 28 36 32 36 42 L 12 42 C 12 32 20 28 21 24 C 20 20 12 16 12 6 Z', t: 'M 19 14 L 29 14 M 18 36 L 30 36', m: 'temps attente patience délai' },
  calendrier: { f: 'R 6 10 36 32 4', t: 'M 6 20 L 42 20 M 15 6 L 15 14 M 33 6 L 33 14 P 15 28 2 P 24 28 2 P 33 28 2 P 15 35 2 P 24 35 2', m: 'date jour mois agenda planning rendez-vous' },
  chronometre: { f: 'O 24 27 16', t: 'M 24 27 L 30 21 M 19 5 L 29 5 M 24 5 L 24 11 M 36 13 L 39 10', m: 'temps vitesse rapide course mesure' },
  reveil: { f: 'O 24 26 15', t: 'M 24 18 L 24 26 L 30 26 M 6 13 L 14 6 M 42 13 L 34 6 M 14 37 L 10 42 M 34 37 L 38 42', m: 'matin alarme heure temps se lever' },
  // ── Idées et signaux ──
  ampoule: { f: 'M 18 32 C 18 28 12 25 12 18 A 24 18 12 180 360 C 36 25 30 28 30 32 Z', t: 'M 19 37.5 L 29 37.5 M 21 43 L 27 43 M 20 20 L 24 24 L 28 20 M 24 24 L 24 32', m: 'idée lumière astuce conseil inspiration solution' },
  alerte: { f: 'M 24 7 L 43 40 L 5 40 Z', t: 'M 24 18 L 24 29 P 24 34.5 2.2', m: 'attention danger avertissement erreur risque triangle' },
  info: { f: 'O 24 24 19', t: 'M 24 22 L 24 34 P 24 15 2.4', m: 'information aide détail savoir' },
  question: { f: 'O 24 24 19', t: 'M 18 18.5 C 18 11 30 11 30 18.5 C 30 23 24 23 24 28.5 P 24 35.5 2.4', m: 'aide pourquoi doute interrogation faq' },
  interdit: { f: 'O 24 24 19', t: 'M 10.6 10.6 L 37.4 37.4', m: 'non stop bloqué défendu refus' },
  validation: { f: 'O 24 24 19', t: 'M 15 24.5 L 21.5 31 L 33.5 18', m: 'ok oui réussi validé coche succès correct' },
  coche: { t: 'M 8 26 L 19 37 L 40 12', m: 'ok oui validé juste correct fait' },
  croix: { t: 'M 11 11 L 37 37 M 37 11 L 11 37', m: 'non faux erreur fermer refus supprimer' },
  refus: { f: 'O 24 24 19', t: 'M 17 17 L 31 31 M 31 17 L 17 31', m: 'non faux erreur échec croix annuler' },
  plus: { t: 'M 24 8 L 24 40 M 8 24 L 40 24', m: 'ajouter avantage positif nouveau' },
  moins: { t: 'M 8 24 L 40 24', m: 'retirer inconvénient négatif' },
  fleche: { t: 'M 7 24 L 41 24 M 28 11 L 41 24 L 28 37', m: 'suite suivant droite direction aller' },
  recherche: { f: 'O 21 21 14', t: 'M 31.5 31.5 L 42 42 M 14 19 C 15 15.5 17.5 14 20 13.5', m: 'loupe chercher trouver analyse enquête' },
  reglages: { f: 'M 20.5 5 L 27.5 5 L 28.5 11 L 32 12.5 L 37 9 L 41.5 14.5 L 37.5 19 L 38.5 22 L 44 23.5 L 43 30 L 37 30 L 35 33.5 L 37.5 39 L 31.5 42.5 L 28 37.5 L 24 38 L 21 43.5 L 14.5 41 L 16 35 L 13 32.5 L 7 33.5 L 4.5 27 L 10 24.5 L 10 20.5 L 5 17 L 9 11 L 14.5 13.5 L 18 11 Z', t: 'O 24 24 6.5', m: 'engrenage options paramètres configuration outil mécanique' },
  poubelle: { f: 'M 11 14 L 37 14 L 34.5 42 L 13.5 42 Z', t: 'M 7 14 L 41 14 M 18 14 L 19 7 L 29 7 L 30 14 M 20 21 L 20.5 34 M 28 21 L 27.5 34', m: 'supprimer effacer jeter corbeille déchet' },
  telecharger: { t: 'M 24 6 L 24 31 M 14 22 L 24 32 L 34 22 M 8 34 L 8 41 L 40 41 L 40 34', m: 'download importer récupérer fichier' },
  envoyer: { f: 'M 43 5 L 29 43 L 22 26 L 5 19 Z', t: 'M 22 26 L 43 5', m: 'avion papier message publier partager' },
  partage: { f: 'O 36 10 6 O 12 24 6 O 36 38 6', t: 'M 17.2 21 L 30.8 13 M 17.2 27 L 30.8 35', m: 'partager réseau diffuser connexion' },
  lien: { t: 'M 20 28 L 28 20 M 22 14 L 27 9 C 31 5 36 5 39.5 8.5 C 43 12 43 17 39 21 L 34 26 M 26 34 L 21 39 C 17 43 12 43 8.5 39.5 C 5 36 5 31 9 27 L 14 22', m: 'url chaîne adresse connexion' },
  oeil: { f: 'M 4 24 C 10 14 17 10 24 10 C 31 10 38 14 44 24 C 38 34 31 38 24 38 C 17 38 10 34 4 24 Z', t: 'O 24 24 6.5', m: 'voir vue regarder visibilité surveillance' },
  cloche: { f: 'M 9 35 C 13 31 12 26 12 21 A 24 21 12 180 360 C 36 26 35 31 39 35 Z', t: 'M 19.5 41 Q 24 44.5 28.5 41 M 24 9 L 24 5', m: 'notification alarme rappel abonnement sonnerie' },
  etoile: { f: 'M 24 5 L 29.6 17 L 43 18.8 L 33.2 28 L 35.8 41.3 L 24 34.8 L 12.2 41.3 L 14.8 28 L 5 18.8 L 18.4 17 Z', m: 'favori note avis qualité préféré' },
  coeur: { f: 'M 24 41 C 14 34 5 27 5 17.5 C 5 11.5 10 7.5 15 7.5 C 19 7.5 22.5 10 24 13.5 C 25.5 10 29 7.5 33 7.5 C 38 7.5 43 11.5 43 17.5 C 43 27 34 34 24 41 Z', m: 'amour aimer favori santé like passion' },
  pouce: { f: 'M 15 22 L 20 21 L 25 7 C 29 6 31 9 30 13 L 28.5 19 L 40 19 C 43 19 44 22 43 25 L 38.5 39 C 38 41 36 42 34 42 L 15 40 Z M 5 22 L 15 22 L 15 42 L 5 42 Z', t: 'M 15 22 L 15 42', m: 'like aimer bien approuver oui' },
  drapeau: { f: 'M 11 8 Q 18 5 25 8 Q 32 11 40 8 L 40 27 Q 32 30 25 27 Q 18 24 11 27 Z', t: 'M 11 6 L 11 43', m: 'objectif étape arrivée signaler pays' },
  trophee: { f: 'M 14 7 L 34 7 L 34 18 C 34 25 30 29 24 29 C 18 29 14 25 14 18 Z M 15 36 L 33 36 L 33 42 L 15 42 Z', t: 'M 14 11 L 7 11 C 7 19 10 22 15 22 M 34 11 L 41 11 C 41 19 38 22 33 22 M 24 29 L 24 36', m: 'victoire gagner coupe prix succès champion' },
  medaille: { f: 'O 24 31 12', t: 'M 17 21 L 9 5 L 19 5 L 24 15 L 29 5 L 39 5 L 31 21 M 24 26 L 24 36 M 21 28.5 L 24 26', m: 'récompense premier prix victoire' },
  couronne: { f: 'M 6 13 L 16 23 L 24 9 L 32 23 L 42 13 L 38 34 L 10 34 Z', t: 'M 10 41 L 38 41', m: 'roi reine premium meilleur leader' },
  eclair: { f: 'M 28 4 L 9 27 L 22 27 L 19 44 L 39 20 L 26 20 Z', m: 'énergie rapide électricité puissance vite flash' },
  feu: { f: 'M 24 4 C 26 12 39 17 39 29 C 39 37 32 43 24 43 C 16 43 9 37 9 29 C 9 24 12 20 15 18 C 15 23 17 25 20 25 C 19 16 20 10 24 4 Z', t: 'M 24 43 C 19 43 17 39.5 17 36 C 17 32 22 30 24 25 C 26 30 31 32 31 36 C 31 39.5 29 43 24 43', m: 'flamme chaud tendance urgent brûler' },
  bouclier: { f: 'M 24 5 L 40 11 L 40 23 C 40 33 33 40 24 44 C 15 40 8 33 8 23 L 8 11 Z', t: 'M 16.5 23.5 L 22 29 L 32 18.5', m: 'sécurité protection fiable garantie défense' },
  cible: { f: 'O 22 26 17', t: 'O 22 26 9 P 22 26 3 M 22 26 L 39 9 M 39 9 L 39 3 M 39 9 L 45 9', m: 'objectif but précision viser marketing' },
  // ── Gens et échanges ──
  personne: { f: 'O 24 14 9 M 7 43 C 7 33 14 28 24 28 C 34 28 41 33 41 43 Z', m: 'utilisateur client profil homme femme gens compte' },
  groupe: { f: 'O 18 15 7.5 M 4 41 C 4 32 10 27 18 27 C 26 27 32 32 32 41 Z', t: 'A 32 15 7.5 -80 80 M 36 28.5 C 41 30 44 35 44 41', m: 'équipe communauté personnes gens public clients' },
  sourire: { f: 'O 24 24 19', t: 'P 17 19 2.6 P 31 19 2.6 M 15 29 Q 24 39 33 29', m: 'visage content heureux satisfait humeur' },
  'visage-triste': { f: 'O 24 24 19', t: 'P 17 19 2.6 P 31 19 2.6 M 15 34 Q 24 25 33 34', m: 'mécontent déçu problème humeur' },
  message: { f: 'M 10 8 L 38 8 Q 43 8 43 13 L 43 30 Q 43 35 38 35 L 22 35 L 12 43 L 12 35 L 10 35 Q 5 35 5 30 L 5 13 Q 5 8 10 8 Z', t: 'P 15 21.5 2.4 P 24 21.5 2.4 P 33 21.5 2.4', m: 'bulle discussion chat commentaire sms parler' },
  discussion: { f: 'M 8 6 L 30 6 Q 34 6 34 10 L 34 22 Q 34 26 30 26 L 15 26 L 8 32 L 8 26 Q 4 26 4 22 L 4 10 Q 4 6 8 6 Z', t: 'M 39 17 Q 44 17 44 22 L 44 32 Q 44 36 40 36 L 40 42 L 33 36 L 21 36 Q 18 36 18 32', m: 'conversation dialogue échange débat forum' },
  mail: { f: 'R 5 10 38 28 4', t: 'M 6 13 L 24 27 L 42 13', m: 'email courrier enveloppe lettre newsletter contact' },
  telephone: { f: 'M 14 5 L 20 16 L 16 20 C 19 26 22 29 28 32 L 32 28 L 43 34 C 43 39 39 43 35 43 C 19 42 6 29 5 13 C 5 9 9 5 14 5 Z', m: 'appel appeler contact combiné support' },
  smartphone: { f: 'R 12 4 24 40 5', t: 'M 21 10 L 27 10 M 21 38 L 27 38', m: 'téléphone mobile application portable écran' },
  ordinateur: { f: 'R 9 8 30 22 3 M 8 35 L 40 35 L 44 41 L 4 41 Z', m: 'portable laptop pc informatique travail' },
  ecran: { f: 'R 4 7 40 27 3', t: 'M 24 34 L 24 42 M 15 42 L 33 42', m: 'moniteur ordinateur bureau affichage télé' },
  clavier: { f: 'R 3 12 42 24 4', t: 'P 10 19 1.7 P 17 19 1.7 P 24 19 1.7 P 31 19 1.7 P 38 19 1.7 P 13.5 25 1.7 P 20.5 25 1.7 P 27.5 25 1.7 P 34.5 25 1.7 M 15 31 L 33 31', m: 'taper écrire saisie touches' },
  // ── Technique ──
  code: { t: 'M 16 12 L 4 24 L 16 36 M 32 12 L 44 24 L 32 36 M 28 8 L 20 40', m: 'programmation développeur script logiciel html' },
  terminal: { f: 'R 4 8 40 32 4', t: 'M 11 17 L 18 23.5 L 11 30 M 23 31 L 35 31', m: 'console commande shell ligne' },
  'base-de-donnees': { f: 'M 9 11 C 9 3 39 3 39 11 L 39 37 C 39 45 9 45 9 37 Z', t: 'M 9 11 C 9 19 39 19 39 11 M 9 24 C 9 32 39 32 39 24', m: 'données stockage sql base bdd' },
  serveur: { f: 'R 7 7 34 15 3 R 7 26 34 15 3', t: 'P 14 14.5 2.3 P 14 33.5 2.3 M 24 14.5 L 34 14.5 M 24 33.5 L 34 33.5', m: 'hébergement machine infrastructure backend' },
  nuage: { f: 'M 13 38 C 7 38 4 34 4 29 C 4 24 8 21 12 21 C 12 14 17 10 24 10 C 30 10 35 14 36 20 C 41 20 44 24 44 29 C 44 34 41 38 35 38 Z', m: 'cloud ciel en ligne sauvegarde météo' },
  wifi: { t: 'A 24 38 27 225 315 N A 24 38 18 225 315 N A 24 38 9 225 315 P 24 38 3', m: 'réseau internet connexion sans fil signal' },
  cadenas: { f: 'R 9 21 30 22 4', t: 'M 15 21 L 15 15 A 24 15 9 180 360 L 33 21 P 24 30 3 M 24 31 L 24 35', m: 'sécurité privé secret verrou mot de passe fermé' },
  'cadenas-ouvert': { f: 'R 9 21 30 22 4', t: 'M 15 21 L 15 13 A 24 13 9 180 340 P 24 30 3 M 24 31 L 24 35', m: 'déverrouillé accès libre ouvert' },
  cle: { f: 'O 14 24 10', t: 'O 14 24 3.5 M 24 24 L 44 24 M 36 24 L 36 32 M 43 24 L 43 30', m: 'accès mot de passe solution serrure' },
  robot: { f: 'R 8 15 32 26 7', t: 'P 17 26 3 P 31 26 3 M 18 34 L 30 34 M 24 15 L 24 8 P 24 6.5 3 M 3 24 L 3 33 M 45 24 L 45 33', m: 'ia intelligence artificielle agent bot automatique claude' },
  puce: { f: 'R 11 11 26 26 4', t: 'R 18 18 12 12 2 M 17 11 L 17 4 M 24 11 L 24 4 M 31 11 L 31 4 M 17 37 L 17 44 M 24 37 L 24 44 M 31 37 L 31 44 M 11 17 L 4 17 M 11 24 L 4 24 M 11 31 L 4 31 M 37 17 L 44 17 M 37 24 L 44 24 M 37 31 L 44 31', m: 'processeur cpu circuit électronique ia composant' },
  batterie: { f: 'R 4 14 36 20 4', t: 'M 44 21 L 44 27 M 11 20 L 11 28 M 18 20 L 18 28 M 25 20 L 25 28', m: 'énergie charge autonomie pile' },
  dossier: { f: 'M 5 12 Q 5 9 8 9 L 18 9 L 23 14 L 40 14 Q 43 14 43 17 L 43 37 Q 43 40 40 40 L 8 40 Q 5 40 5 37 Z', t: 'M 5 20 L 43 20', m: 'répertoire classeur fichiers projet' },
  fichier: { f: 'M 10 5 L 28 5 L 39 16 L 39 43 L 10 43 Z', t: 'M 28 5 L 28 16 L 39 16 M 17 25 L 32 25 M 17 33 L 32 33', m: 'document page texte contrat papier' },
  image: { f: 'R 5 8 38 32 4', t: 'O 16 18 3.5 M 8 37 L 20 26 L 27 32 L 34 24 L 43 34', m: 'photo illustration galerie paysage' },
  globe: { f: 'O 24 24 19', t: 'E 24 24 9 19 M 5 24 L 43 24 M 9 13 Q 24 18 39 13 M 9 35 Q 24 30 39 35', m: 'monde internet web international terre site' },
  // ── Graphiques ──
  graphique: { t: 'M 6 6 L 6 42 L 43 42 M 15 33 L 15 25 M 25 33 L 25 12 M 35 33 L 35 19', m: 'statistiques barres chiffres données résultats' },
  hausse: { t: 'M 5 36 L 18 23 L 26 31 L 42 14 M 31 12 L 43 12 L 43 24', m: 'courbe croissance monte progression augmentation tendance' },
  baisse: { t: 'M 5 12 L 18 25 L 26 17 L 42 34 M 31 36 L 43 36 L 43 24', m: 'courbe chute descend perte diminution' },
  camembert: { f: 'M 21 9 A 21 27 18 270 -0 L 21 27 Z M 26 4 A 26 22 18 270 360 L 26 22 Z', m: 'graphique parts proportion répartition pourcentage' },
  balance: { t: 'M 24 8 L 24 42 M 14 42 L 34 42 M 8 13 L 40 13 M 8 13 L 3 27 M 8 13 L 13 27 M 40 13 L 35 27 M 40 13 L 45 27', f: 'M 3 27 L 13 27 C 12 34 4 34 3 27 Z M 35 27 L 45 27 C 44 34 36 34 35 27 Z', m: 'justice droit comparaison équilibre loi choix' },
  // ── Lieux, objets et transports ──
  fusee: { f: 'M 24 4 C 32 10 34 19 31 33 L 17 33 C 14 19 16 10 24 4 Z M 17 24 L 9 33 L 9 39 L 17 33 Z M 31 24 L 39 33 L 39 39 L 31 33 Z', t: 'O 24 18 4 M 20 38 L 20 42 M 24 38 L 24 45 M 28 38 L 28 42', m: 'lancement démarrage startup vitesse espace décollage' },
  livre: { f: 'M 24 11 C 19 7 12 7 5 9 L 5 39 C 12 37 19 37 24 41 C 29 37 36 37 43 39 L 43 9 C 36 7 29 7 24 11 Z', t: 'M 24 11 L 24 41 M 11 17 L 18 18 M 11 25 L 18 26 M 30 18 L 37 17 M 30 26 L 37 25', m: 'lecture apprendre cours documentation histoire savoir' },
  ecole: { f: 'M 3 18 L 24 8 L 45 18 L 24 28 Z M 12 23 L 24 29 L 36 23 L 36 35 C 30 41 18 41 12 35 Z', t: 'M 45 18 L 45 31', m: 'études diplôme formation université apprendre toque cours' },
  maison: { f: 'M 24 6 L 42 22 L 39 22 L 39 42 L 9 42 L 9 22 L 6 22 Z', t: 'M 20 42 L 20 30 L 28 30 L 28 42', m: 'accueil domicile logement immobilier foyer' },
  immeuble: { f: 'M 11 5 L 37 5 L 37 43 L 11 43 Z', t: 'M 5 43 L 43 43 M 18 13 L 20 13 M 28 13 L 30 13 M 18 21 L 20 21 M 28 21 L 30 21 M 18 29 L 20 29 M 28 29 L 30 29 M 21 43 L 21 36 L 27 36 L 27 43', m: 'entreprise bureau ville société travail' },
  usine: { f: 'M 6 42 L 6 8 L 13 8 L 14 25 L 25 17 L 25 25 L 36 17 L 36 25 L 43 20 L 43 42 Z', t: 'M 13 34 L 16 34 M 23 34 L 26 34 M 33 34 L 36 34', m: 'industrie production fabrication' },
  boutique: { f: 'M 9 6 L 39 6 L 44 17 L 4 17 Z M 8 22 L 40 22 L 40 42 L 8 42 Z', t: 'M 4 17 C 4 23.5 14 23.5 14 17 C 14 23.5 24 23.5 24 17 C 24 23.5 34 23.5 34 17 C 34 23.5 44 23.5 44 17 M 19 42 L 19 31 L 29 31 L 29 42', m: 'magasin commerce vente shop' },
  lieu: { f: 'M 24 44 C 17 35 9 28 9 19 A 24 19 15 180 360 C 39 28 31 35 24 44 Z', t: 'O 24 19 5.5', m: 'adresse position carte repère localisation gps' },
  voiture: { f: 'M 4 34 L 4 25 L 10 23 L 15 13 L 32 13 L 38 23 L 44 25 L 44 34 Z', t: 'M 10 23 L 38 23 M 23 13 L 23 23 O 13 34 4.5 O 35 34 4.5', m: 'auto véhicule transport route conduire' },
  velo: { t: 'O 11 32 8 O 37 32 8 M 11 32 L 18 18 L 30 18 L 23 32 L 11 32 M 16 13 L 21 13 M 18 17 L 23 32 M 37 32 L 29 12 L 34 12', m: 'bicyclette cyclisme sport mobilité' },
  avion: { f: 'M 24 3 C 26 3 27.5 6 27.5 9 L 27.5 18 L 44 28 L 44 32 L 27.5 27 L 27 37 L 32 41 L 32 44 L 24 42 L 16 44 L 16 41 L 21 37 L 20.5 27 L 4 32 L 4 28 L 20.5 18 L 20.5 9 C 20.5 6 22 3 24 3 Z', m: 'voyage vol transport aéroport vacances' },
  bateau: { f: 'M 5 30 L 43 30 L 37 40 L 11 40 Z M 26 7 L 40 25 L 26 25 Z', t: 'M 22 30 L 22 6 L 9 25 L 22 25 M 4 44 Q 9 41 14 44 Q 19 47 24 44 Q 29 41 34 44 Q 39 47 44 44', m: 'voile mer navire croisière' },
  camion: { f: 'M 3 11 L 29 11 L 29 34 L 3 34 Z M 29 19 L 38 19 L 45 27 L 45 34 L 29 34 Z', t: 'O 12 36 4.5 O 36 36 4.5', m: 'livraison transport colis logistique' },
  colis: { f: 'M 24 5 L 42 14 L 42 35 L 24 44 L 6 35 L 6 14 Z', t: 'M 6 14 L 24 23 L 42 14 M 24 23 L 24 44 M 15 9.5 L 33 18.5 L 33 26', m: 'paquet carton livraison produit boîte' },
  boussole: { f: 'O 24 24 19', t: 'M 32 16 L 27 27 L 16 32 L 21 21 Z', m: 'direction orientation stratégie explorer guide' },
  // ── Nature et météo ──
  soleil: { f: 'O 24 24 9', t: 'M 24 4 L 24 9 M 24 39 L 24 44 M 4 24 L 9 24 M 39 24 L 44 24 M 10 10 L 13.5 13.5 M 34.5 34.5 L 38 38 M 38 10 L 34.5 13.5 M 13.5 34.5 L 10 38', m: 'jour été météo chaleur beau temps énergie' },
  lune: { f: 'M 29 5 C 18 7 10 15 10 25 C 10 36 18 43 28 43 C 34 43 39 40 42 35 C 30 37 22 30 22 20 C 22 13 25 8 29 5 Z', m: 'nuit soir sombre sommeil mode' },
  pluie: { f: 'M 13 30 C 7 30 4 27 4 22 C 4 18 8 15 12 15 C 13 8 18 5 24 5 C 30 5 35 9 36 14 C 41 14 44 18 44 22 C 44 27 41 30 35 30 Z', t: 'M 15 36 L 12 43 M 26 36 L 23 43 M 37 36 L 34 43', m: 'météo orage eau averse nuage' },
  neige: { t: 'M 24 4 L 24 44 M 6.7 14 L 41.3 34 M 41.3 14 L 6.7 34 M 19 7 L 24 12 L 29 7 M 19 41 L 24 36 L 29 41 M 6 21 L 13 18 L 12 11 M 36 37 L 35 30 L 42 27 M 42 21 L 35 18 L 36 11 M 12 37 L 13 30 L 6 27', m: 'flocon froid hiver gel' },
  feuille: { f: 'M 9 39 C 4 20 18 7 42 6 C 41 30 28 44 9 39 Z', t: 'M 5 44 C 14 31 22 25 31 18', m: 'nature écologie vert plante bio environnement' },
  arbre: { f: 'M 24 4 C 31 4 36 9 35 15 C 41 17 42 24 39 28 C 36 33 30 33 24 32 C 18 33 12 33 9 28 C 6 24 7 17 13 15 C 12 9 17 4 24 4 Z', t: 'M 24 20 L 24 44 M 24 28 L 18 23 M 16 44 L 32 44', m: 'forêt nature écologie bois environnement' },
  goutte: { f: 'M 24 4 C 24 4 10 21 10 30 C 10 38 16 44 24 44 C 32 44 38 38 38 30 C 38 21 24 4 24 4 Z', t: 'A 24 30 8 100 170', m: 'eau liquide pluie pétrole' },
  montagne: { f: 'M 3 41 L 18 13 L 27 29 L 32 21 L 45 41 Z', t: 'M 12.5 23 L 16 26 L 19 23 L 23.5 23', m: 'sommet défi nature randonnée objectif' },
  planete: { f: 'O 24 24 12', t: 'M 12.5 20 C 2 26 2 32 9 32 C 17 32 36 23 42 17 C 46 13 42 10 35 14', m: 'espace astronomie univers saturne' },
  // ── Nourriture ──
  pomme: { f: 'M 24 15 C 28 11 41 10 41 24 C 41 34 34 43 29 43 C 27 43 26 41.5 24 41.5 C 22 41.5 21 43 19 43 C 14 43 7 34 7 24 C 7 10 20 11 24 15 Z', t: 'M 24 15 C 24 11 25 8 28 5', m: 'fruit nourriture santé manger alimentation' },
  tasse: { f: 'M 8 18 L 34 18 L 34 32 C 34 38 30 42 24 42 L 18 42 C 12 42 8 38 8 32 Z', t: 'M 34 22 L 37 22 C 45 22 45 33 34 33 M 15 5 Q 12 8.5 15 12 M 23 5 Q 20 8.5 23 12', m: 'café thé boisson pause matin mug' },
  couverts: { t: 'M 10 5 L 10 16 C 10 22 20 22 20 16 L 20 5 M 15 5 L 15 43 M 34 43 L 34 5 C 27 9 27 25 34 28', m: 'repas restaurant manger cuisine nourriture' },
  pizza: { f: 'M 5 12 Q 24 2 43 12 L 24 44 Z', t: 'M 8 17 Q 24 9 40 17 P 19 22 2.8 P 29 21 2.8 P 24 31 2.8', m: 'repas nourriture fast-food restaurant' },
  pain: { f: 'M 10 22 C 3 20 4 8 15 8 L 33 8 C 44 8 45 20 38 22 L 38 40 L 10 40 Z', t: 'M 17 19 L 21 24 M 27 19 L 31 24', m: 'boulangerie tartine mie cuisine nourriture petit-déjeuner' },
  ble: { f: 'M 24 17 C 19 14 19 8 24 4 C 29 8 29 14 24 17 Z M 22 28 C 15 28 11 24 11 17 C 18 17 22 21 22 28 Z M 26 28 C 33 28 37 24 37 17 C 30 17 26 21 26 28 Z M 22 40 C 15 40 11 36 11 29 C 18 29 22 33 22 40 Z M 26 40 C 33 40 37 36 37 29 C 30 29 26 33 26 40 Z', t: 'M 24 17 L 24 44', m: 'blé céréale farine gluten champ agriculture moisson pain' },
  four: { f: 'R 6 7 36 35 4', t: 'M 6 18 L 42 18 P 13 12.5 2 P 20 12.5 2 M 29 12.5 L 36 12.5 R 13 24 22 12 2', m: 'cuisson cuire cuisine recette électroménager boulangerie' },
  sel: { f: 'M 15 20 L 33 20 L 36 43 L 12 43 Z M 16 20 L 16 13 C 16 2 32 2 32 13 L 32 20 Z', t: 'M 16 20 L 32 20 P 20 13 1.5 P 28 13 1.5 P 24 9 1.5 M 27 28 C 24 25.5 20 27 21 29.5 C 22 32 27 31.5 27.5 34 C 28 37 23 38.5 20.5 35.5', m: 'salière cuisine assaisonnement recette poivre goût' },
  // ── Vie quotidienne ──
  chien: { f: 'M 14 11 C 19 7 29 7 34 11 L 36 29 C 36 37 31 42 24 42 C 17 42 12 37 12 29 Z M 14 11 C 7 9 3 18 5 28 C 9 30 12 28 12.5 23 Z M 34 11 C 41 9 45 18 43 28 C 39 30 36 28 35.5 23 Z', t: 'P 19 23 2.4 P 29 23 2.4 P 24 31 3 M 24 31 L 24 36', m: 'animal compagnie toutou vétérinaire' },
  chat: { f: 'M 8 6 L 18 14 C 22 12.5 26 12.5 30 14 L 40 6 L 40 27 C 40 36 33 42 24 42 C 15 42 8 36 8 27 Z', t: 'P 17 24 2.4 P 31 24 2.4 P 24 30 2.4 M 3 29 L 14 31 M 4 37 L 14 34.5 M 45 29 L 34 31 M 44 37 L 34 34.5', m: 'animal compagnie matou félin vétérinaire' },
  main: { f: 'M 14 26 L 14 11 C 14 7 20 7 20 11 L 20 8 C 20 3 26 3 26 8 L 26 10 C 26 6 32 6 32 10 L 32 16 C 32 12 38 12 38 16 L 38 30 C 38 39 33 44 25 44 C 18 44 15 41 11 35 L 6 28 C 4 24 9 21 12 25 Z', t: 'M 20 11 L 20 23 M 26 9 L 26 23 M 32 15 L 32 25', m: 'stop salut bonjour geste doigts fait à la main aide' },
  'calendrier-valide': { f: 'R 6 10 36 32 4', t: 'M 6 20 L 42 20 M 15 6 L 15 14 M 33 6 L 33 14 M 16 31 L 22 36.5 L 32 26', m: 'date rendez-vous réservé confirmé agenda coché planning calendrier' },
  lit: { f: 'M 5 24 L 43 24 L 43 34 L 5 34 Z O 13 18 4 M 20 17 L 37 17 C 41 17 43 20 43 24 L 20 24 Z', t: 'M 5 9 L 5 42 M 43 34 L 43 42', m: 'sommeil dormir repos chambre nuit hôtel' },
  haltere: { f: 'R 8 12 7 24 3 R 33 12 7 24 3', t: 'M 15 24 L 33 24 M 3 19 L 3 29 M 45 19 L 45 29', m: 'sport musculation gym fitness entraînement force poids haltères' },
  // ── Médias et outils ──
  musique: { f: 'O 12 36 6 O 34 32 6', t: 'M 18 36 L 18 11 L 40 6 L 40 32 M 18 19 L 40 14', m: 'note son chanson audio mélodie' },
  micro: { f: 'R 17 4 14 25 7', t: 'M 10 22 C 10 30 16 36 24 36 C 32 36 38 30 38 22 M 24 36 L 24 43 M 16 43 L 32 43', m: 'voix parler enregistrer podcast audio' },
  camera: { f: 'R 4 13 28 23 4 M 32 21 L 44 14 L 44 35 L 32 28 Z', t: 'P 12 20 2.2', m: 'vidéo filmer tournage enregistrer youtube' },
  'appareil-photo': { f: 'M 5 14 L 14 14 L 18 8 L 30 8 L 34 14 L 43 14 L 43 40 L 5 40 Z', t: 'O 24 26 8.5 P 37 20 2', m: 'photographie image cliché' },
  lecture: { f: 'O 24 24 19', t: 'M 19 15 L 34 24 L 19 33 Z', m: 'play jouer vidéo démarrer lancer' },
  pause: { f: 'R 11 8 9 32 3 R 28 8 9 32 3', m: 'arrêt stop attendre interrompre' },
  casque: { f: 'R 6 27 9 15 4 R 33 27 9 15 4', t: 'M 8 29 L 8 24 A 24 24 16 180 360 L 40 29', m: 'écouter audio musique support' },
  'haut-parleur': { f: 'M 5 17 L 13 17 L 25 7 L 25 41 L 13 31 L 5 31 Z', t: 'A 25 24 9 -50 50 N A 25 24 17 -50 50', m: 'son volume audio bruit annonce' },
  film: { f: 'R 6 18 36 24 3 M 6 12 L 40 5 L 42 12 L 7 19 Z', t: 'M 14 11 L 18 16 M 25 8.5 L 29 14 M 6 27 L 42 27', m: 'clap cinéma vidéo montage tournage' },
  crayon: { f: 'M 8 30 L 32 6 L 42 16 L 18 40 L 5 43 Z', t: 'M 27 11 L 37 21 M 8 30 L 18 40', m: 'écrire modifier éditer dessin note' },
  outil: { f: 'M 31 5 C 23 4 17 12 20 20 L 6 34 C 3 37 3 41 5.5 43 C 8 45 11 44 14 42 L 28 28 C 36 31 44 25 43 17 L 36 23 L 27 21 L 25 12 Z', t: 'P 9.5 38.5 2', m: 'clé molette réparer maintenance bricolage réglage' },
  puzzle: { f: 'M 7 15 L 18 15 C 14 4 30 4 26 15 L 36 15 L 36 24 C 47 20 47 36 36 32 L 36 42 L 7 42 Z', m: 'pièce intégration solution module extension' },
  atome: { t: 'E 24 24 20 8 M 14 6.7 C 22 2 44 40 34 41.3 C 26 46 4 8 14 6.7 M 34 6.7 C 44 8 22 46 14 41.3 C 4 40 26 2 34 6.7 P 24 24 3.5', m: 'science physique recherche énergie laboratoire' },
  fiole: { f: 'M 18 6 L 30 6 L 30 18 L 41 38 Q 43 43 38 43 L 10 43 Q 5 43 7 38 L 18 18 Z', t: 'M 15 6 L 33 6 M 13 31 L 35 31 P 21 37 2 P 29 36 1.5', m: 'science test expérience chimie laboratoire essai' },
  stethoscope: { f: 'O 37 28 5.5', t: 'M 9 6 L 9 18 C 9 30 27 30 27 18 L 27 6 M 18 27 L 18 34 C 18 46 37 46 37 33.5 P 9 6 2.6 P 27 6 2.6', m: 'santé médecin médical docteur hôpital soin' },
};

export type StyleIcone = 'trait' | 'plein' | 'tuile';
export const STYLES_ICONE: StyleIcone[] = ['trait', 'plein', 'tuile'];

// ── Tracés ──────────────────────────────────────────────────────────────────

interface Trait { points: [number, number][]; ferme: boolean; longueur: number; chemin: Path2D; /** Posé sur une forme : évidé en « plein ». */ dedans: boolean }
interface Point { x: number; y: number; r: number; /** Longueur tracée avant lui. */ avant: number }
interface Dessins { formes: Trait[]; traits: Trait[]; points: Point[]; longueur: number }

export function lireTraces(code: string): { points: [number, number][]; ferme: boolean; disque?: number }[] {
  const jetons = code.match(/[A-Z]|-?\d*\.?\d+/g) ?? [];
  const sortie: { points: [number, number][]; ferme: boolean; disque?: number }[] = [];
  let i = 0, cour: [number, number][] | null = null;
  const reste = () => i < jetons.length && !/[A-Z]/.test(jetons[i]!);
  const n = () => {
    if (!reste()) throw new Error(`nombre attendu dans « ${code} »`);
    return Number(jetons[i++]);
  };
  const clore = (ferme = false) => {
    if (cour && cour.length > 1) sortie.push({ points: cour, ferme });
    cour = null;
  };
  const arc = (cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): [number, number][] => {
    const pas = Math.max(2, Math.ceil(Math.abs(a1 - a0) / 5));
    return Array.from({ length: pas + 1 }, (_, k) => {
      const a = ((a0 + ((a1 - a0) * k) / pas) * Math.PI) / 180;
      return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
    });
  };
  const suivre = (points: [number, number][]) => (cour = cour ? [...cour, ...points] : points);
  while (i < jetons.length) {
    const c = jetons[i++]!;
    if (c === 'M') { clore(); cour = [[n(), n()]]; }
    else if (c === 'L') do suivre([[n(), n()]]); while (reste());
    else if (c === 'C' || c === 'Q') {
      const [x0, y0]: [number, number] = cour!.at(-1)!;
      const p: [number, number][] = c === 'C' ? [[n(), n()], [n(), n()], [n(), n()]] : [[n(), n()], [n(), n()]];
      suivre(Array.from({ length: 24 }, (_, k): [number, number] => {
        const u = (k + 1) / 24, v = 1 - u;
        const poids = c === 'C' ? [v ** 3, 3 * v * v * u, 3 * v * u * u, u ** 3] : [v * v, 2 * v * u, u * u];
        return [poids.reduce((s, w, j) => s + w * (j ? p[j - 1]![0] : x0), 0), poids.reduce((s, w, j) => s + w * (j ? p[j - 1]![1] : y0), 0)];
      }));
    } else if (c === 'A') {
      const cx = n(), cy = n(), r = n();
      suivre(arc(cx, cy, r, r, n(), n()));
    } else if (c === 'Z') clore(true);
    else if (c === 'N') clore();
    else if (c === 'O' || c === 'E') {
      clore();
      const cx = n(), cy = n(), rx = n(), ry = c === 'E' ? n() : rx;
      cour = arc(cx, cy, rx, ry, -90, 270);
      clore(true);
    } else if (c === 'R') {
      clore();
      const x = n(), y = n(), l = n(), h = n(), r = n();
      cour = [...arc(x + l - r, y + r, r, r, -90, 0), ...arc(x + l - r, y + h - r, r, r, 0, 90), ...arc(x + r, y + h - r, r, r, 90, 180), ...arc(x + r, y + r, r, r, 180, 270)];
      clore(true);
    } else if (c === 'P') {
      clore();
      const x = n(), y = n();
      sortie.push({ points: [[x, y]], ferme: true, disque: n() });
    } else throw new Error(`commande inconnue « ${c} »`);
  }
  clore();
  return sortie;
}

const temoin = createCanvas(1, 1).getContext('2d');
const prets = new Map<string, Dessins>();

function dessins(nom: string): Dessins {
  let d = prets.get(nom);
  if (d) return d;
  const icone = iconeDe(nom);
  d = { formes: [], traits: [], points: [], longueur: 0 };
  for (const [code, liste] of [[icone.f, d.formes], [icone.t, d.traits]] as const) {
    for (const s of lireTraces(code ?? '')) {
      if (s.disque !== undefined) {
        d.points.push({ x: s.points[0]![0], y: s.points[0]![1], r: s.disque, avant: d.longueur });
        continue;
      }
      const points = s.ferme ? [...s.points, s.points[0]!] : s.points;
      const longueur = partie(points, 1).longueur;
      const chemin = new Path2D();
      points.forEach(([x, y], k) => (k ? chemin.lineTo(x, y) : chemin.moveTo(x, y)));
      if (s.ferme) chemin.closePath();
      // Un trait qui ne fait qu'effleurer une forme (anse, tige, rayon) garde sa couleur.
      const dedans = liste === d.traits && Array.from({ length: 21 }, (_, k) => partie(points, k / 20).points.at(-1)!)
        .filter(([x, y]) => d.formes.some((forme) => temoin.isPointInPath(forme.chemin, x, y))).length > 9;
      liste.push({ points, ferme: s.ferme, longueur, chemin, dedans });
      d.longueur += longueur;
    }
  }
  prets.set(nom, d);
  return d;
}

export function iconeDe(nom: string): Icone {
  if (Object.hasOwn(ICONES, nom)) return ICONES[nom]!;
  const proches = chercherIcones([nom]).slice(0, 6);
  throw new ErreurRude(`icône inconnue : « ${nom} »`, proches.length ? `Proches : ${proches.join(', ')}. Liste : rude icones` : 'Liste et planche : rude icones [mots]');
}

const nu = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('œ', 'oe');

const LIAISONS = new Set(['a', 'au', 'aux', 'd', 'de', 'des', 'du', 'en', 'et', 'l', 'la', 'le', 'les', 'ou', 'un', 'une']);
const singulier = (m: string) => (m.length > 3 ? m.replace(/[sx]$/, '') : m);
const motsDe = (mots: string[]) => mots.flatMap((m) => nu(m).split(/[^a-z0-9]+/)).filter((m) => m && !LIAISONS.has(m));
const connaît = (nom: string, i: Icone, mot: string) => nu(`${nom} ${i.m}`).split(/[^a-z0-9]+/).some((m) => m.startsWith(singulier(mot)));

/** Les icônes dont le nom ou les mots commencent par l'un des mots cherchés : celles qui en ont le plus d'abord, puis par leur nom. */
export function chercherIcones(mots: string[]): string[] {
  const cherches = motsDe(mots);
  return Object.entries(ICONES)
    .map(([nom, i]) => ({
      nom,
      trouves: cherches.filter((c) => connaît(nom, i, c)).length,
      rang: cherches.includes(nom) ? 0 : cherches.some((c) => nom.startsWith(singulier(c))) ? 1 : 2,
    }))
    .filter((x) => x.trouves)
    .sort((a, b) => b.trouves - a.trouves || a.rang - b.rang)
    .map((x) => x.nom);
}

/** Les mots cherchés qui ne mènent à aucune icône. */
export const motsSansIcone = (mots: string[]): string[] => motsDe(mots).filter((c) => !Object.entries(ICONES).some(([nom, i]) => connaît(nom, i, c)));

// ── Dessin ──────────────────────────────────────────────────────────────────

export interface OptionsIcone {
  style?: StyleIcone;
  /** Côté du carré, dans l'unité du contexte. */
  taille: number;
  /** Du trait ou du plein ; en tuile, de l'icône. */
  couleur?: string;
  /** Fond de la tuile. */
  accent?: string | [string, string];
  /** 0 à 1 : le dessin se trace ; en plein et en tuile, le remplissage arrive à la fin. */
  trace?: number;
}

function rvb(couleur: string): number[] {
  temoin.fillStyle = '#000000';
  temoin.fillStyle = couleur;
  const lu = temoin.fillStyle as string;
  return lu.startsWith('#') ? [1, 3, 5].map((k) => parseInt(lu.slice(k, k + 2), 16)) : (lu.match(/[\d.]+/g) ?? []).map(Number);
}
/** La couleur des évidements d'un plein : sombre sur une couleur claire, blanche sinon. */
function contraste(couleur: string): string {
  const [r, v, b] = rvb(couleur);
  return 0.299 * r! + 0.587 * v! + 0.114 * b! > 170 ? '#182033' : '#ffffff';
}

/** La figure seule, dans le repère de la grille. `evidement` : la couleur des traits posés sur un plein. */
function figure(ctx: SKRSContext2D, d: Dessins, couleur: string, plein: boolean, evidement: string, trace: number): void {
  const fait = plein ? trace / 0.75 : trace;
  const rempli = plein ? courber('douce', (trace - 0.6) / 0.4) : 0;
  const alpha = ctx.globalAlpha;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = 3.2;
  const traits = (liste: Trait[], avant: number, evides = false) => {
    let reste = d.longueur * borner(fait) - avant;
    for (const s of liste) {
      if (reste <= 0) break;
      if (evides && !s.dedans) { reste -= s.longueur; continue; }
      if (reste >= s.longueur) ctx.stroke(s.chemin);
      else {
        ctx.beginPath();
        partie(s.points, reste / s.longueur).points.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
      reste -= s.longueur;
    }
  };
  const points = () => {
    for (const p of d.points) {
      const k = d.longueur ? borner((d.longueur * borner(fait) - p.avant) / 4 + (fait >= 1 ? 1 : 0)) : borner(fait);
      if (k <= 0) continue;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * k, 0, 2 * Math.PI);
      ctx.fill();
    }
  };
  const long = d.formes.reduce((a, s) => a + s.longueur, 0);
  ctx.fillStyle = couleur;
  ctx.strokeStyle = couleur;
  if (rempli > 0) {
    ctx.globalAlpha = alpha * rempli;
    for (const s of d.formes) ctx.fill(s.chemin);
    ctx.globalAlpha = alpha;
  }
  traits(d.formes, 0);
  traits(d.traits, long);
  points();
  if (rempli <= 0) return;
  for (const forme of d.formes) {
    ctx.save();
    ctx.clip(forme.chemin);
    ctx.globalAlpha = alpha * rempli;
    ctx.fillStyle = ctx.strokeStyle = evidement;
    traits(d.traits, long, true);
    points();
    ctx.restore();
  }
}

/** L'icône `nom`, centrée sur l'origine. */
export function dessinerIcone(ctx: SKRSContext2D, nom: string, { style = 'trait', taille, couleur = '#ffffff', accent = ['#ffa94d', '#f0580e'], trace = 1 }: OptionsIcone): void {
  const d = dessins(nom);
  // Une seule couleur : le haut de la tuile est la même, éclaircie.
  const [a, b] = typeof accent === 'string' ? [`rgb(${rvb(accent).slice(0, 3).map((v) => Math.round(v + (255 - v) * 0.3)).join(',')})`, accent] : accent;
  ctx.save();
  if (style === 'tuile') {
    const r = taille * 0.24;
    ombre(ctx, taille, taille, r, '#000000', 0.5, taille * 0.07);
    rectangle(ctx, taille, taille, r);
    const g = ctx.createLinearGradient(-taille / 2, -taille / 2, taille / 2, taille / 2);
    g.addColorStop(0, a);
    g.addColorStop(1, b);
    ctx.fillStyle = g;
    ctx.fill();
    // Le relief : lumière en haut, ombre en bas, et un liseré clair.
    const v = ctx.createLinearGradient(0, -taille / 2, 0, taille / 2);
    v.addColorStop(0, 'rgba(255,255,255,0.24)');
    v.addColorStop(0.45, 'rgba(255,255,255,0)');
    v.addColorStop(1, 'rgba(0,0,0,0.2)');
    ctx.fillStyle = v;
    ctx.fill();
    ctx.save();
    ctx.clip();
    rectangle(ctx, taille, taille, r);
    ctx.translate(0, taille * 0.012);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = taille * 0.016;
    ctx.stroke();
    ctx.restore();
    const k = (taille * 0.64) / 48;
    ctx.scale(k, k);
    ctx.translate(-24, -24);
    // Le relief de la figure : la même, assombrie, juste dessous. Une ombre floue par trait marquerait l'intérieur du plein.
    const creux = `rgb(${rvb(b).slice(0, 3).map((v) => Math.round(v * 0.72)).join(',')})`;
    ctx.translate(0, 1.4);
    figure(ctx, d, creux, true, creux, trace);
    ctx.translate(0, -1.4);
    figure(ctx, d, couleur, true, b, trace);
  } else {
    ctx.scale(taille / 48, taille / 48);
    ctx.translate(-24, -24);
    figure(ctx, d, couleur, style === 'plein', contraste(couleur), trace);
  }
  ctx.restore();
}

/** Planche des icônes avec leur nom, à regarder pour choisir. */
export function plancheIcones(noms: string[], fichier: string, style: StyleIcone = 'trait', colonnes = Math.min(10, Math.max(4, Math.ceil(Math.sqrt(noms.length * 1.3))))): void {
  chargerPolices();
  const l = 180, h = 170;
  const toile = createCanvas(colonnes * l, Math.max(1, Math.ceil(noms.length / colonnes)) * h);
  const ctx = toile.getContext('2d');
  ctx.fillStyle = '#10182b';
  ctx.fillRect(0, 0, toile.width, toile.height);
  noms.forEach((nom, i) => {
    const x = (i % colonnes) * l, y = Math.floor(i / colonnes) * h;
    ctx.save();
    ctx.translate(x + l / 2, y + 70);
    dessinerIcone(ctx, nom, { style, taille: style === 'tuile' ? 112 : 104 });
    ctx.restore();
    const px = Math.min(18, (18 * (l - 10)) / largeurTexte(nom, 500, 18, 'Poppins'));
    ecrire(ctx, nom, x + (l - largeurTexte(nom, 500, px, 'Poppins')) / 2, y + 156, px, 500, 'Poppins', '#97a7c6');
  });
  mkdirSync(dirname(fichier), { recursive: true });
  writeFileSync(fichier, toile.toBuffer('image/png'));
}

/** `rude icones [mots]` : les noms trouvés et leur planche, rangée dans .cache/. */
export function catalogueIcones(mots: string[], style = 'trait') {
  if (!STYLES_ICONE.includes(style as StyleIcone)) throw new ErreurRude(`style inconnu « ${style} »`, STYLES_ICONE.join(', '));
  const noms = mots.length ? chercherIcones(mots) : Object.keys(ICONES);
  if (!noms.length) throw new ErreurRude(`aucune icône pour « ${mots.join(' ')} »`, 'Un mot plus général (argent, temps, idée…), ou rude icones pour toutes');
  const planche = join(DOSSIER_CACHE, `icones-${nu(mots.join('-')).replace(/[^a-z0-9-]+/g, '-').slice(0, 40) || 'toutes'}-${style}.png`);
  plancheIcones(noms, planche, style as StyleIcone);
  const sans = motsSansIcone(mots);
  return {
    nombre: noms.length,
    icones: noms,
    ...(sans.length ? { motsSansResultat: sans } : {}),
    planche,
    usage: {
      calque: '{ "id": "i", "type": "code", "module": "rude:habillage/icone", "debut": 0, "duree": 3, "parametres": { "nom": "ampoule", "style": "tuile", "legende": "Une idée" } }',
      infographie: "{ type: 'icone', nom: 'ampoule', rendu: 'trait' | 'plein' | 'tuile', taille: 200 }",
    },
  };
}
