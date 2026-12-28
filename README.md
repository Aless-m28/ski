# ALPINE — Dent de Valmont

Jeu de ski 3D open world dans le navigateur, gratuit et sans installation (PC et mobile).
Ce dépôt contient le **Lot 1** : la fondation technique et la direction artistique, avec une première montagne jouable.

**Jouer :** https://aless-m28.github.io/ski/

![ALPINE — menu du jeu, massif de la Dent de Valmont](docs/hero.jpg)

| En jeu (1792×850) | Mobile (390×844) |
| --- | --- |
| ![Descente sur la Combe du Chamois](docs/gameplay.jpg) | <img src="docs/mobile.jpg" alt="Contrôles tactiles sur mobile" width="260" /> |

## Le Lot 1 en bref

- **Direction artistique « golden hour »** : ciel atmosphérique procédural (soleil HDR, cirrus, halo), lumière directionnelle chaude, ombres douces, brouillard de distance, étalonnage cinéma (bloom, vignette, grain, ombres froides / hautes lumières chaudes).
- **Massif de la Dent de Valmont** : relief sculpté de 390 m de dénivelé, combe damée lisible, versants, falaises, rochers et trois chaînes de montagnes lointaines.
- **Forêts et domaine** : jusqu'à 900 sapins enneigés et 150 rochers instanciés, portique de départ, panneaux, balises de piste, refuge avec fenêtres chaudes et fumée, fanions, deux gares et une télécabine animée.
- **Première piste jouable** : *Combe du Chamois* (bleue, ~1,2 km, 390 m de dénivelé, pente moyenne 18°), départ, balisage, ligne d'arrivée et chrono.
- **Physique de ski** : gravité projetée sur la pente, prise de carre et carving, recherche de vitesse, chasse-neige, poudreuse hors-piste, sauts, figures (360°), chutes (dérapage, réception ratée, obstacle) et relevé.
- **Skieur articulé** : personnage 3D animé (jambes et bras en IK, buste incliné, flexion, carres, bâtons, saut, chute, relevé), skis, chaussures, casque, masque et sac.
- **Caméras** : vue 3e personne surélevée par défaut, vue poursuite et panorama, caméra cinématique dans le menu.
- **HUD** : vitesse, chrono, altitude, nom et couleur de la piste, progression, mini-carte radar, invite de départ et messages.
- **Contrôles** : clavier PC (ZQSD, WASD, flèches), manette standard, joystick et boutons tactiles sur mobile.
- **Audio procédural** : vent, carres, freinage, saut, atterrissage, chute, relevé et figure (Web Audio, coupable).
- **Écrans complets** : chargement, menu, commandes, pause, arrivée (record sauvegardé), balade libre, erreur WebGL.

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
| Pause | Échap / P | Start | Bouton pause |

Au menu, `Entrée` lance la descente. Dans l'écran d'arrivée, `Entrée` relance la piste.

## Qualité graphique

Le jeu détecte les appareils mobiles / tactiles et réduit automatiquement la résolution du relief, le nombre d'arbres, la carte d'ombres et le suréchantillonnage. La qualité peut être forcée par l'URL :

- `?quality=high` : qualité maximale (PC).
- `?quality=low` : qualité allégée (appareils limites, shader de neige simplifié, sans MSAA).

## Stack

- [Three.js](https://threejs.org/) 0.171 + TypeScript strict + Vite 6.
- Physique et logique métier pures (sans Three.js), testées avec Vitest.
- Aucun asset 3D ou texture externe : tout est procédural et déterministe (graine fixe).
- Polices auto-hébergées : Barlow Condensed et Manrope (licence SIL OFL), dans `public/fonts`.

## Architecture

```text
src/
  main.ts                 Point d'entrée, branchement UI ↔ jeu
  style.css               Interface responsive (mobile 390×844, desktop 1792×850)
  game/
    terrain.ts            Relief, piste (fonctions pures), bruit déterministe
    physics.ts            Modèle de ski (SkiPhysics, états, événements)
    input.ts              Clavier, joystick tactile, manette (mappings purs + InputManager)
    colliders.ts          Grille de collisions arbres / rochers / structures
    layout.ts             Implantation du domaine (refuge, gares, portiques, panneaux)
    minimap.ts            Projection monde → mini-carte
    format.ts             Formatage HUD
    Game.ts               Boucle de jeu, états, HUD, événements, préférences
  render/
    textures.ts           Textures procédurales (neige, environnement PBR)
    sky.ts                Ciel atmosphérique et soleil
    terrainMesh.ts        Maillage du massif jouable + chaînes lointaines
    vegetation.ts         Sapins et rochers instanciés
    resort.ts             Portiques, balises, panneaux, refuge, télécabine
    skierRig.ts           Skieur articulé et animations
    powder.ts             Gerbes de poudreuse (particules)
    camera.ts             Caméras de jeu et caméra cinématique du menu
    postfx.ts             Bloom, étalonnage, vignette, grain
  audio/audio.ts          Moteur audio procédural Web Audio
  ui/ui.ts                Liaison DOM, HUD, mini-carte, overlays
tests/                    Tests Vitest (physique, terrain, entrées, HUD/mini-carte)
```

## Physique de ski

Simulation à pas fixe (1/120 s), indépendante du rendu :

- gravité projetée sur le plan tangent du terrain ;
- carving : la vitesse latérale est absorbée par les carres (d’autant plus fort que le virage est appuyé) ;
- traînée aérodynamique variable : position redressée, recherche de vitesse, chasse-neige ;
- freinage chasse-neige, perte d'énergie en virage, poudreuse hors-piste plus lente ;
- saut avec temps de vol, rotation en l'air (360° validé à l'atterrissage), impact relatif à la pente ;
- chute sur dérapage critique (frein + virage à vitesse élevée), réception ratée ou obstacle ;
- relevé automatique après 1,65 s ou immédiat (après 0,28 s) avec Saut ; repli `R` sur la piste ;
- détection de l'arrivée et chrono.

Les réglages sont regroupés en constantes en tête de `src/game/physics.ts`.

## Développement

Prérequis : Node.js 20+ (Node 22 utilisé en CI).

```bash
npm ci
npm run dev        # serveur local Vite
npm run typecheck  # vérification TypeScript stricte
npm test           # 34 tests Vitest
npm run build      # typecheck + build de production dans dist/
npm run preview    # prévisualiser le build
```

Le build utilise `base: './'` : le site fonctionne aussi bien à la racine qu'en sous-chemin GitHub Pages (`/ski/`).

## Tests automatisés

`npm test` exécute 34 tests couvrant :

- **terrain** : altitudes, descente régulière, piste plate au centre, versants hors-piste, déterminisme, longueur de piste, identité ;
- **physique** : départ retenu, accélération, recherche de vitesse, carving, freinage, poudreuse, saut, 360°, chute par dérapage et relevé, relevé anticipé, réception ratée, arrivée, repli, stabilité numérique, descente complète pilotée automatiquement sur la vraie piste ;
- **entrées** : ZQSD/WASD/flèches, zone morte, joystick tactile, fusion des sources, manette ;
- **HUD & domaine** : formatage, projection mini-carte, implantation du domaine, collisions.

La CI (`.github/workflows/deploy.yml`) lance `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, puis déploie `dist/` sur GitHub Pages à chaque push sur `main`.

## Limites du Lot 1 et suite (Lot 2)

Le Lot 1 pose la fondation et la direction artistique. Ne sont pas encore présents (prévus aux lots suivants) :

- autres disciplines (snowboard, wingsuit, parapente, luge, snowmobile, VTT, patinage, alpinisme) et leurs physiques ;
- les 250+ pistes nommées et les remontées mécaniques empruntables ;
- météo dynamique (nuages, chute de neige, tempête), cycle jour/nuit ;
- progression (niveaux, crédits), boutique d'équipement et de tenues, défis, collection, sauvegarde complète ;
- carte interactive, téléportation, GPS, réglages graphiques et de commandes dans le jeu ;
- musique et bande-son étendue.

Pistes pour le Lot 2 : généraliser le modèle de domaine (plusieurs pistes et massifs), extraire les disciplines derrière une interface commune de physique, ajouter la carte et les remontées, puis la progression et la boutique sur une sauvegarde versionnée.
