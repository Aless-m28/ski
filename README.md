# ALPINE — Dent de Valmont

Jeu de ski 3D open world dans le navigateur, gratuit et sans installation (PC et mobile).
Ce dépôt contient le **Lot 2** : le domaine complet d'Alpine v2, construit sur la fondation et la direction artistique du Lot 1.

**Jouer :** https://aless-m28.github.io/ski/

![ALPINE — menu du jeu, massif de la Dent de Valmont](docs/hero.jpg)

| En jeu (1792×850) | Mobile (390×844) |
| --- | --- |
| ![Descente sur la Combe du Chamois](docs/gameplay.jpg) | <img src="docs/mobile.jpg" alt="Contrôles tactiles sur mobile" width="260" /> |

## Le Lot 2 en bref

- **Domaine skiable** : 260 pistes nommées et reliées — 58 vertes, 84 bleues, 68 rouges, 34 noires et 16 jaunes (itinéraires freeride non damés) — réparties en 3 secteurs (`Valmont`, `Les Arolles`, `Les Cristaux`). Chaque piste a un départ, un balisage, des filets aux passages exposés et une arrivée chronométrée.
- **Stations et villages** : 3 stations vivantes au pied du domaine (chalets, bâtiments, gares, refuges en bord de piste, fenêtres chaudes, fumées, fanions, damageuses) et 4 sommets.
- **Remontées mécaniques empruntables** : 13 remontées — 2 télécabines, 4 télésièges, 2 téléphériques et 5 téléskis — avec embarquement (`E` ou bouton MONTER), trajet animé, cabines/fauteuils visibles, débarquement au sommet et bascule automatique sur une piste desservie.
- **Carte interactive (`M`)** : tout le domaine, calques pistes / remontées / stations et sommets, recherche par nom, clic pour se téléporter, GPS vers la destination choisie (flèche et distance dans le HUD).
- **Météo et heure** : cycle jour/nuit avec heure de jeu (soleil, lune, ciel, brouillard, éclairage) et 5 météos — beau, nuageux, brouillard, neige, tempête — qui modifient la glisse (adhérence, traînée, vitesse max) et le rendu (neige qui tombe, vent, brouillard).
- **Progression et sauvegarde** : niveaux et XP, crédits, 12 défis, collection (260 pistes, 13 remontées, 4 sommets), records par piste, 4 déblocages cosmétiques, sauvegarde locale (`localStorage`) qui survit au rechargement.
- **Disciplines** : ski alpin, snowboard et luge, débloqués dès le départ, changement instantané avec `T` (ou bouton tactile), équipement visible et physique propre. Le ski alpin du Lot 1 est inchangé.
- **Réglages** : presets graphiques (`auto`, `low`, `medium`, `high`), sensibilité, côté du joystick, secousses caméra, invites, réinitialisation de la progression (en deux clics), et modes `?quality=low`, `?quality=medium`, `?quality=high` par URL.
- **Mobile** : joystick et boutons tactiles, choix du côté du joystick, carte, menus et pause utilisables au doigt en 390×844 et 844×390.
- **Héritage du Lot 1** : direction artistique « golden hour », Combe du Chamois signature, skieur articulé, physique de carving, sauts, figures, chutes, audio procédural et écrans complets.

## Commandes

| Action | Clavier | Manette | Tactile |
| --- | --- | --- | --- |
| S'élancer / recherche de vitesse | Z / W / ↑ | Stick haut | Joystick vers le haut |
| Freiner | S / ↓ | Stick bas | Joystick vers le bas |
| Diriger | Q / A / ← et D / → | Stick gauche, croix | Joystick gauche / droite |
| Sauter | Espace | A | Bouton SAUT |
| Se relever après une chute | Espace | A | Bouton RELEVER |
| Repli sur la piste | R | X | Bouton REPLI |
| Changer de caméra | C | Y | Bouton caméra |
| Embarquer / monter dans une remontée | E | — | Bouton MONTER |
| Changer de discipline (ski / snowboard / luge) | T | — | Bouton sport |
| Carte interactive | M | — | Bouton carte |
| Pause | Échap / P | Start | Bouton pause |

Au menu, `Entrée` lance la descente. Dans l'écran d'arrivée, `Entrée` relance la piste. La carte et la pause permettent de changer météo, heure, discipline et réglages.

## Qualité graphique

Le jeu détecte les appareils mobiles / tactiles et choisit un preset adapté. Par URL :

- `?quality=high` : qualité maximale (PC).
- `?quality=medium` : qualité intermédiaire.
- `?quality=low` : qualité allégée pour les téléphones modestes (résolution réduite, relief et végétation simplifiés, sans MSAA ni post-traitement lourd).

Le paramètre d'URL est prioritaire sur le réglage enregistré et reste actif pendant la session. Changer de preset dans les réglages applique tout de suite la résolution, les ombres et le post-traitement ; le relief et la végétation complets sont rechargés au prochain démarrage (une note l'indique dans les réglages).

## Stack

- [Three.js](https://threejs.org/) 0.171 + TypeScript strict + Vite 6.
- Physique, domaine, météo, disciplines et progression en logique pure (sans Three.js), testés avec Vitest.
- Aucun asset 3D ou texture externe : tout est procédural et déterministe (graine fixe).
- Polices auto-hébergées : Barlow Condensed et Manrope (licence SIL OFL), dans `public/fonts`.

## Architecture

```text
src/
  main.ts                 Point d'entrée, branchement UI ↔ jeu
  style.css               Interface du Lot 1 (responsive mobile 390×844, desktop)
  lot2.css                Styles du Lot 2 (carte, panneaux, HUD enrichi, mobile paysage)
  game/
    terrain.ts            Relief et piste signature Combe du Chamois (fonctions pures)
    domain.ts             Domaine complet : 260 pistes, 13 remontées, 3 stations, 4 sommets
    weather.ts            Météo, heure de jeu, cycle jour/nuit, effets sur la glisse
    disciplines.ts        Ski alpin, snowboard, luge : réglages de physique et équipement
    progression.ts        XP, niveaux, crédits, défis, collection, records, déblocages, sauvegarde
    physics.ts            Modèle de ski (SkiPhysics, états, événements, conditions, disciplines)
    input.ts              Clavier, joystick tactile, manette
    colliders.ts          Grille de collisions arbres / rochers / structures
    layout.ts             Implantation du Lot 1 (refuge, gares, portiques, panneaux)
    minimap.ts            Projection monde → mini-carte
    format.ts             Formatage HUD
    Game.ts               Boucle de jeu, domaine, remontées, météo, carte, progression, réglages
  render/
    textures.ts           Textures procédurales (neige, environnement PBR)
    sky.ts                Ciel atmosphérique, soleil, lune, cycle jour/nuit
    weatherFx.ts          Particules de neige, vent, brouillard, éclairs de tempête
    terrainMesh.ts        Maillage du massif jouable + chaînes lointaines
    vegetation.ts         Sapins et rochers instanciés (densité selon le preset)
    domainScene.ts        Pistes, balisage, filets, panneaux, gares, villages, refuges, damageuses
    resort.ts             Éléments du Lot 1
    skierRig.ts           Skieur, snowboard, luge et animations
    powder.ts             Gerbes de poudreuse (particules)
    camera.ts             Caméras de jeu et caméra cinématique du menu
    postfx.ts             Bloom, étalonnage, vignette, grain
  audio/audio.ts          Moteur audio procédural Web Audio
  ui/
    ui.ts                 Liaison DOM, HUD, mini-carte, overlays, panneaux profil / réglages
    map.ts                Carte interactive du domaine (calques, recherche, téléportation, GPS)
tests/                    Tests Vitest (physique, terrain, entrées, HUD, domaine, météo, progression, disciplines)
```

## Physique de ski

Simulation à pas fixe (1/120 s), indépendante du rendu. Le ski alpin du Lot 1 est conservé à l'identique ; les conditions et les disciplines appliquent des multiplicateurs :

- gravité projetée sur le plan tangent du terrain ;
- carving : la vitesse latérale est absorbée par les carres ;
- traînée aérodynamique variable, freinage chasse-neige, poudreuse hors-piste plus lente ;
- saut, rotation en l'air (360° validé à l'atterrissage), chute et relevé, repli `R` ;
- **conditions météo** : adhérence, traînée, vent et vitesse maximale ajustés (par exemple tempête : adhérence ×0,8, traînée ×1,25, vitesse max ×0,86) ;
- **disciplines** : snowboard (accélération et carving différents), luge (très rapide en ligne droite, virages plus larges, freinage plus faible) ;
- sondes de piste du domaine pour la poudreuse hors-piste et arrivées génériques pour les 259 pistes `t-*` (la Combe du Chamois garde sa ligne d'arrivée du Lot 1).

Les réglages sont regroupés en constantes en tête de `src/game/physics.ts`, `src/game/disciplines.ts` et `src/game/weather.ts`.

## Développement

Prérequis : Node.js 20+ (Node 22 utilisé en CI).

```bash
npm ci
npm run dev        # serveur local Vite
npm run typecheck  # vérification TypeScript stricte
npm test           # 66 tests Vitest
npm run build      # typecheck + build de production dans dist/
npm run preview    # prévisualiser le build
```

Le build utilise `base: './'` : le site fonctionne aussi bien à la racine qu'en sous-chemin GitHub Pages (`/ski/`).

## Tests automatisés

`npm test` exécute 66 tests couvrant :

- **Lot 1 (34 tests)** : terrain, physique (départ, accélération, carving, freinage, poudreuse, saut, 360°, chutes, relevé, arrivée, repli, descente complète sur la Combe du Chamois), entrées, HUD, mini-carte, implantation et collisions ;
- **domaine** : 260 pistes et répartition des difficultés, 13 remontées avec pistes desservies, 3 stations et 4 sommets, départs et arrivées valides, hubs et connexions ;
- **météo** : 5 météos, effets de glisse, cycle jour/nuit, heure de jeu, tempête ;
- **progression** : XP et niveaux, crédits, déblocages, défis, collection, records par piste, sauvegarde/chargement et réinitialisation ;
- **disciplines** : réglages ski / snowboard / luge, équipement et conservation du ski alpin.

La CI (`.github/workflows/deploy.yml`) lance `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, puis déploie `dist/` sur GitHub Pages à chaque push sur `main`.

## Limites du Lot 2 et suites

Ce qui reste perfectible ou prévu plus tard :

- le changement de preset graphique à chaud ne reconstruit pas la géométrie du relief ni la végétation complète : ces deux éléments suivent le preset au rechargement ;
- les 4 déblocages sont cosmétiques (tenue Or, planche Freeride, tenue Nuit, luge Carbone) et n'ouvrent pas de nouvelles pistes ;
- les remontées sont des trajets animés scénarisés (le joueur est porté le long de la ligne), pas une simulation physique de siège ;
- l'heure et la météo se choisissent dans la pause ; le cycle jour/nuit avance seul et la météo change aussi toute seule toutes les 95 à 110 s (une météo choisie à la main est gardée 140 s) ;
- les images `docs/` datent du Lot 1 ; les captures du Lot 2 sont dans `shots/` (hors dépôt) ;
- la carte affiche les 260 pistes ; sur un petit écran, les noms des secteurs proches se chevauchent ;
- pas encore de wingsuit, parapente, snowmobile, VTT, patinage ni alpinisme (hors périmètre du Lot 2).
