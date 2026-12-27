# Alpine — simulateur de ski 3D en monde ouvert

Alpine est un simulateur de ski 3D pour navigateur PC (Three.js + TypeScript, rendu WebGL).
Le monde est une chaîne de montagnes alpine **fictive** de 48 × 48 km, générée de façon
procédurale et déterministe : aucun serveur, aucun compte, aucune donnée envoyée.

- **Site en ligne** : https://aless-m28.github.io/ski/
- **Dépôt** : https://github.com/Aless-m28/ski
- **Version actuelle** : Lot 1 — phases 1 à 3 du cahier des charges (architecture, moteur 3D et
  terrain, première montagne jouable + physique du ski).

---

## 1. Fonctionnalités du lot 1

### Architecture
- Projet TypeScript strict, modulaire : `core` (boucle, réglages), `world` (relief, biomes, streaming,
  props), `physics` (ski, neige, collisions), `input` (clavier/souris), `render` (ciel, caméra,
  skieur, particules, textures), `ui` (HUD, menu, carte).
- Build Vite, tests unitaires Vitest (physique + monde), workflow GitHub Actions de déploiement
  GitHub Pages à chaque push sur `main`.

### Monde et terrain
- **8 massifs indépendants**, chacun avec son style de relief, sa palette et sa forêt :
  Dent de Valmont (aiguilles, départ), Le Géant Blanc (calotte glaciaire, 4 780 m), Aiguilles Rouges
  (roche rouge), Massif du Lys (dôme boisé), Cime des Ombres (pentes sombres), Grand Cornier (crête
  orientée), Tour d'Argent (aiguille), Puy des Brumes (contrefort boisé). Six sommets dépassent 4 000 m.
- **Relief analytique** (`Heightfield`) : fond de vallée fractal + contribution de chaque massif
  (profil radial × bruit « ridge ») + détail fractal lié à l'altitude, + lacs gelés, glaciers,
  falaises (pentes raides = roche), neige éternelle. La même fonction sert au rendu et à la physique :
  le skieur roule toujours sur le terrain visible.
- **Streaming par tuiles avec LOD en quadtree** (`TerrainStreamer`) : tuiles de 20 × 20 quads,
  9 niveaux de détail, subdivision selon la distance, jupes (skirts) pour masquer les fissures entre
  LOD, ancêtre affiché en attendant une tuile fine, budget de construction par image, libération
  des tuiles inutilisées.
- **Frustum culling** : chaque tuile et chaque `InstancedMesh` (sapins, rochers) a sa sphère
  englobante, testée par Three.js.
- **Instancing** : sapins (sapin à étages avec neige) et rochers par tuile via `InstancedMesh`.
- **Textures procédurales** : grain de neige (canvas 256², bouclable) multiplié par des couleurs
  par sommet (neige, forêt, glacier, glace de lac, roche propre à chaque massif).
- **Biomes et neige** (`Biome`) : trois qualités de neige (poudreuse, compacte, glacée) réparties
  selon l'orientation (pentes nord à l'ombre), l'altitude et le massif ; forêt de sapins sous la
  limite des arbres ; lacs et glaciers en glace.
- **Props et collisions** (`WorldProps`) : sapins, rochers et refuges générés par cellules de 64 m ;
  les mêmes données servent au rendu et aux collisions.
- **Refuges** : 4 chalets en bois placés sur des emplacements plats, avec volumes de collision.

### Première montagne jouable et physique du ski
- **Gravité et pente réelle** : la gravité est projetée sur le plan tangent du terrain ; l'accélération
  dépend de la pente réelle sous les skis.
- **Résistance de l'air** quadratique, réduite en position aérodynamique (Maj) ou augmentée en
  chasse-neige.
- **Frottements selon la neige** : poudreuse (0,072), compacte (0,040), glacée (0,014).
  Le skieur **ne glisse jamais sur du plat** : sous un angle seuil dépendant de la neige, il s'arrête.
- **Virages par transfert d'appui** : l'angle de carre suit la direction demandée et la vitesse.
- **Carving** : les carres accrochent latéralement (limité par la neige) ; la vitesse latérale
  résiduelle est grattée par les skis (perte d'énergie).
- **Dérapage contrôlé** (S) : l'accroche latérale chute, les skis glissent en travers.
- **Chasse-neige** (Ctrl ou X) : freinage supplémentaire, rotation réduite, vitesse de rotation
  du skieur et ouverture des skis.
- **Sauts** (Espace) : impulsion le long de la normale, phase aérienne, atterrissage avec absorption
  du choc. Une réception trop violente ou franchement de travers provoque une chute.
- **Chutes et relevé** : glissade sur le dos, puis R (après un court délai) ou relevé automatique
  au bout de 4 s ; le skieur repart face à la pente.
- **Collisions** avec arbres, rochers et refuges : chute avec raison affichée.
- **Skieur 3D** : corps simple (veste, sac, casque, masque, bâtons), deux skis indépendants qui
  suivent la pente (tangage avant/arrière), la normale du terrain et s'inclinent selon la carre.

### Commandes
| Touche | Action |
| --- | --- |
| ZQSD / WASD (ou flèches) | Diriger : transfert d'appui à gauche / à droite |
| W / Z (ou ↑) | Pousser avec les bâtons (départ à basse vitesse) |
| S (ou ↓) | Dérapage contrôlé |
| Maj | Position aérodynamique |
| Ctrl (ou X) | Freinage chasse-neige |
| Espace | Saut |
| R | Se relever après une chute |
| C | Changer de vue caméra |
| E | Interaction : définir le refuge proche comme point de reprise |
| M | Carte topographique du domaine |
| Tab | Menu / pause |
| Souris | Orbiter autour du skieur (ou tourner la tête en 1re personne) |
| Molette | Distance de caméra (sauf 1re personne et cinématique) |

Les touches sont lues par **code physique** : ZQSD (AZERTY) et WASD (QWERTY) fonctionnent tous les
deux. `X` est un frein de secours si le navigateur intercepte `Ctrl+W`.

Les cinq vues : **1re personne**, **3e personne**, **rapprochée**, **dynamique** (recul et champ de
vision qui augmentent avec la vitesse), **cinématique** (orbite lente). Le menu (Tab) permet de
choisir la vue, la qualité graphique (Basse / Moyenne / Haute : distance de vue, ombres, sapins,
résolution), la sensibilité souris, de reprendre, de retourner au dernier refuge, de revenir au
départ ou d'ouvrir la carte. Les réglages sont stockés dans `localStorage`.

---

## 2. Commandes de développement

```bash
npm install        # installe les dépendances
npm run dev        # serveur de developpement Vite sur http://localhost:5173/ski/
npm run typecheck  # verification TypeScript stricte
npm test           # tests unitaires Vitest (physique + monde)
npm run build      # typecheck + build de production dans dist/
npm run preview    # sert dist/ localement
```

Le site est servi sous le chemin `/ski/` (base Vite configurée dans `vite.config.ts`).

## 3. Architecture des dossiers

```
index.html                     Structure HTML : canvas, HUD, ecrans, menu, carte
src/
  main.ts                      Point d'entree : cree le Game et lance boot()
  style.css                    Styles (HUD, overlays, menu, carte)
  core/
    Game.ts                    Orchestrateur : boucle, phases, entrees -> physique -> rendu -> UI
    Settings.ts                Reglages locaux, presets de qualite, modes de camera
  world/
    WorldConfig.ts             Constantes du domaine et definition des 8 massifs
    Noise.ts                   Bruit simplex 2D seede, fbm, ridged
    Random.ts                  PRNG, hachages, clamp/lerp/smoothstep/damp
    Heightfield.ts             Relief analytique, normales, point de depart, sites de refuges
    Biome.ts                   Neige, foret, roche, glacier, couleurs de surface
    WorldProps.ts              Sapins, rochers, refuges : generation par cellule + collisions
    TerrainStreamer.ts         Quadtree LOD, construction des tuiles, instancing, culling
  physics/
    Terrain.ts                 Types partages (Vec3, TerrainLike)
    Snow.ts                    Proprietes physiques des trois neiges
    SkiPhysics.ts              Simulation du ski (pas fixe 1/120 s)
  input/
    Input.ts                   Clavier (codes physiques), souris, capture du pointeur
  render/
    Sky.ts                     Dome de ciel procedural, soleil directionnel, ombres, ambiance
    CameraRig.ts               Les 5 vues cameras, lissage, collisions camera/terrain
    SkierView.ts               Skieur 3D + skis qui suivent le terrain et la carre
    Particles.ts               Poussiere de neige (derapage, chasse-neige, atterrissage)
    Textures.ts                Texture procedurale de neige
    Buildings.ts               Refuges (chalets) et volumes de collision
  ui/
    Hud.ts                     Vitesse, altitude, pente, neige, etat, messages
    Menu.ts                    Menu pause (Tab)
    MapView.ts                 Carte topographique (M) : relief ombre, massifs, position
tests/
  physics.test.ts              Tests de la physique du ski (pente, neige, virages, sauts, chutes...)
  world.test.ts                Tests du relief, des biomes, des props et des collisions
```

Flux d'une image : `Input` → `SkiPhysics.step` (pas fixe, accumulateur) → `SkierView` /
`CameraRig` / `SnowSpray` → `TerrainStreamer.update` (streaming autour de la camera) → `Hud` →
rendu Three.js.

## 4. Déploiement (GitHub Pages)

`.github/workflows/deploy.yml` se déclenche à chaque push sur `main` (ou manuellement) :

1. `npm install --no-audit --no-fund`, `npm run typecheck`, `npm test`, `npx vite build` ;
2. `actions/configure-pages` (active Pages si besoin, source « GitHub Actions ») ;
3. `actions/upload-pages-artifact` avec `dist/` ;
4. `actions/deploy-pages` publie sur https://aless-m28.github.io/ski/.

Aucune variable d'environnement ni clé n'est nécessaire.

## 5. Fait / reste à faire

### Fait (lot 1 — phases 1 à 3)
- [x] Dépôt public `ski`, projet Vite + TypeScript strict, workflow de déploiement Pages.
- [x] Tests unitaires de la physique (pente, neige, air, virages, carving, dérapage, freinage,
      sauts, réceptions, chutes, relevé, collisions) et du monde (relief, massifs > 4 000 m,
      spawn, biomes, props, collisions).
- [x] Terrain alpin de 48 × 48 km : 8 massifs, streaming quadtree avec LOD, jupes, instancing
      des sapins et rochers, frustum culling, textures procédurales, lacs gelés, glaciers, falaises.
- [x] Physique du ski complète et skieur 3D avec skis suivant le terrain.
- [x] 5 vues caméra, HUD, menu pause fonctionnel, carte topographique, refuges interactifs (point
      de reprise), qualités graphiques.

### Reste à faire (phases suivantes)
- **Phase 4 — Pistes** : balisage, parcours, damage, niveaux de difficulté, itinéraires hors-piste.
- **Phase 5 — Stations et remontées** : villages, télésièges, télécabines, forfaits, économie locale.
- **Phase 6 — Personnage et équipement** : apparence, vêtements, skis/snowboards, matériel évolutif.
- **Phase 7 — Progression et 20 activités** : défis, missions, réputation, déblocages (300+ heures).
- **Phase 8 — Carte/GPS/sauvegarde, graphismes, météo, jour/nuit, son, optimisation** :
  sauvegarde IndexedDB, GPS et waypoints, neige qui tombe, cycle jour/nuit, ombres/audio,
  réglages de performance (workers pour la génération de tuiles, occlusion, compression).

### Limites connues du lot 1
- Les refuges ne sont pas encore des stations : E définit seulement un point de reprise.
- Pas de sauvegarde persistante de la partie (seuls les réglages sont conservés).
- Le relief est volontairement stylisé (low-poly, sapins et rochers instanciés).
- Sur un navigateur sans accélération graphique (rendu logiciel), la fluidité est réduite ;
  la qualité « Basse » est alors conseillée.
