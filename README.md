# Alpine — simulateur de ski 3D en monde ouvert

Alpine est un simulateur de ski 3D pour navigateur PC (Three.js + TypeScript, rendu WebGL).
Le monde est une chaîne de montagnes alpine **fictive** de 48 × 48 km, générée de façon
procédurale et déterministe : aucun serveur, aucun compte, aucune donnée envoyée.

- **Site en ligne** : https://aless-m28.github.io/ski/
- **Dépôt** : https://github.com/Aless-m28/ski
- **Version actuelle** : Lot 4 — réseau de 268 pistes nommées et balisées, 3 stations / villages
  avec PNJ vivants, dameuses, refuges de bord de piste, carte à calques et HUD de piste ;
  par-dessus le lot 3 (refonte graphique, ski animé, caméra V, remontées, téléportation), le
  lot 2 (multi-sports et équipements : ski alpin, snowboard, wingsuit, parapente, luge,
  snowmobile) et le lot 1 (architecture, moteur 3D, terrain, physique du ski).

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
| 1 à 6 | Changer de discipline : ski, snowboard, wingsuit, parapente, luge, snowmobile (personnalisable) |
| Tab | Menu / pause (Réglages, Équipement, Activités) |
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

## 1 bis. Lot 2 — multi-sports et équipements interchangeables

### Disciplines
- **6 disciplines**, changement par touches **1 à 6** (personnalisables dans Réglages ; codes
  physiques : fonctionnent en AZERTY comme en QWERTY) :
  `1` ski alpin, `2` snowboard, `3` wingsuit, `4` parapente, `5` luge, `6` snowmobile.
- Chaque discipline a son **propre contrôleur physique** dans `src/disciplines/` (aucun ne réutilise
  celui du ski) : `SkiPhysics` (adapté), `SnowboardPhysics`, `WingsuitPhysics`, `ParagliderPhysics`,
  `SledPhysics`, `SnowmobilePhysics`.
- **Changement animé** (0,95 s, échange à mi-parcours) : le joueur retire ses skis avant de sortir le
  snowboard, enfile la wingsuit, la voile se déploie progressivement (déploiement 0 → 1), etc.
  Le modèle 3D et l'équipement affiché changent en même temps que la physique.
- **Règles de compatibilité** (raison affichée discrètement en bas de l'écran si refus) :
  - wingsuit : seulement sur une zone de décollage balisée (passerelle de la falaise) ;
  - parapente : décollage au sol depuis un décollage balisé, ou **ouverture en plein vol** si
    l'altitude au sol est d'au moins 35 m ;
  - disciplines terrestres : seulement au sol (ou après atterrissage) ; refus « Impossible en vol »
    en plein vol, refus si le joueur est tombé (« Relevez-vous d'abord »), refus au-dessus de
    45 km/h.
  - l'interface montre pour chaque discipline un ✓ / ✕ (disponible ou non maintenant) et la touche.

### Équipement et progression
- **18 objets** répartis en 6 disciplines (skis, snowboards, combinaisons de vol, parapentes,
  luges, snowmobiles), 3 raretés (commun, rare, légendaire) et 3 statistiques propres par famille
  (skis : vitesse / carving / stabilité ; snowboards : maniabilité / freestyle / stabilité ;
  wingsuits : portance / vitesse / maniabilité ; parapentes : finesse / stabilité / vitesse).
- Les statistiques sont **réellement appliquées** à la physique (multiplicateurs 0,85 à 1,15 :
  traînée, accroche, seuil de chute, etc.), et l'objet équipé change la couleur du personnage.
- Crédits gagnés dans les activités, records et déblocages stockés dans `localStorage`
  (`alpine.progress.v1`, `alpine.equip.v1`). Onglet **Équipement** du menu : équiper, acheter,
  débloquer (les légendaires se débloquent en battant le record d'une activité).

### Monde adapté
- **Falaises et tremplins** : passerelle de décollage wingsuit (« Falaise du Belvédère ») posée sur
  une falaise de la Dent de Valmont, avec un couloir de vol descendant ; snowpark (2 kicks, 2 rails,
  halfpipe) près du départ ; pistes de luge et circuit de snowmobile balisés par des portes ;
  zones de freeride (bois et couloir).
- **Zones de décollage / atterrissage balisées** : décollage parapente au départ, atterrissage
  « Pré de Valmont » sous la falaise, « Clairière du Valmont », et le **Pic de l'Aigle** (sommet
  escarpé des Aiguilles Rouges, 2 912 m, accessible uniquement en vol).
- **Courants aériens** : un thermal ascendant (+5,5 m/s) et une subsidence (−3 m/s) au Valmont,
  visibles en colonnes ; ils agissent sur le parapente.

### Activités (20)
Chaque activité a un objectif, une récompense en crédits, un record local et parfois un équipement
à débloquer : ski (course, slalom, vitesse, freeride), snowboard (snowpark, rails, tricks,
halfpipe, freeride), wingsuit (course aérienne à anneaux, anneaux, parcours entre falaises, défi
de proximité, vol de précision), parapente (vol longue distance, course aérienne, défi d'altitude,
atterrissage de précision), luge (descente) et snowmobile (circuit). Onglet **Activités** du menu
pour lancer ou arrêter une activité ; la bannière en haut affiche l'objectif, le temps, le record
et la récompense.

### Architecture (ajouts)
```
src/disciplines/   types communs, DisciplineManager (transition + règles), un contrôleur par discipline
src/equipment/     Equipment.ts : catalogue, raretés, statistiques, progression, boutique
src/activities/    Activities.ts : définitions des 20 activités + ActivityRunner
src/world/         WorldFeatures.ts (sites, zones, courants, parcours), RampField.ts (modules),
                   FeatureTerrain.ts (relief + modules pour la physique)
src/render/        models.ts, PlayerView.ts (modèles et transitions), WorldFeatureViews.ts (balises,
                   anneaux, modules, colonnes d'air)
```
Ajouter une discipline = un contrôleur dans `src/disciplines/`, ses paramètres/équipements dans
`Equipment.ts`, ses activités dans `Activities.ts` et son modèle dans `models.ts` ; le moteur de
déplacement (`DisciplineManager`, `Game`) n'est pas à réécrire.

### Limites connues du lot 2
- Luge et snowmobile n'ont pas de saut ni de figures dédiées.
- Les modèles 3D restent stylisés (low-poly) et les animations de transition sont des
  interpolations simples (pas de squelette articulé).
- Les activités « tricks » comptent les figures du snowboard (rotations/grabs), sans jugement
  esthétique.
- Le rendu logiciel du navigateur de test ralentit la simulation ; les temps des records en
  dépendent.
- VTT, speed riding, patinage, escalade, alpinisme et tyroliennes ne sont pas encore codés.

---

## 1 ter. Lot 3 — refonte graphique, ski animé, caméra V, remontées, téléportation

### Graphismes
- Arbres 3D de 5 essences (sapin, épicéa, pin, mélèze, arbre nu) : branches étagées, neige sur
  les branches, 3 tailles et variations de teinte, `InstancedMesh` + 2 LOD ; 4 formes de rochers
  sculptées avec strates et neige sur les arêtes (`src/render/Vegetation.ts`).
- Textures PBR procédurales (`src/render/Textures.ts`) : neige (grain, bosses), neige damée
  (cordure), poudreuse, roche, glace, bois. Le terrain (`src/world/TerrainStreamer.ts`) applique
  un shader de splatting selon la pente, l'altitude et l'exposition, avec relief micro et reflets
  scintillants (sparkle).
- Ciel atmosphérique (dôme dégradé + soleil chaud), nuages procéduraux qui défilent, lumière
  hémisphérique ciel/neige, lumière d'appoint froide, ombres portées douces PCF (une seule
  cascade centrée sur le joueur, ±95 m — le CSM multi-cascades n'est pas utilisé : il entre en
  conflit avec le shader custom du terrain).
- Post-traitement (`src/render/PostFX.ts`) : ACES, bloom doux, vignette légère, SMAA, exposition.
- Presets **Faible / Moyen / Haut / Ultra** (`src/core/Settings.ts`) : Faible coupe le
  post-traitement, les ombres, les nuages et le sparkle (rendu direct, pixel ratio bas) ; Ultra
  ajoute SMAA, ombres 4096, brouillard et distances de rendu maximales.

### Personnage animé (`src/render/SkierRig.ts`)
- Squelette articulé par code (bassin, buste, tête, cuisses, tibias, pieds, bras, avant-bras,
  bâtons, skis, écharpe dynamique) avec IK 2 os sur les jambes et les bras.
- Ski alpin : position fléchie de base, transfert de poids et angulation vers l'intérieur du
  virage, prise de carre, oscillation, poussée sur les bâtons, prise d'appui au déclenchement
  d'un virage, position groupée (Maj), chasse-neige (Ctrl), figure groupée en l'air, absorption
  à la réception, chute avec torsion, skis qui se détachent et glissent, relevé animé (R),
  écharpe qui flotte, gerbes de poudreuse dans les virages.
- Snowboard : stance latérale, prise de carre, grab en l'air, réception, freinage.
  Luge, snowmobile, wingsuit et parapente conservent leurs modèles du lot 2.

### Caméra (V)
- `V` (ou `C`, aligné dessus) fait défiler : 3e personne → 1re personne → rapprochée →
  dynamique → cinématique → drone (large) → retour. Transition amortie (pas de coupe), HUD
  « Caméra : … (V) », liste des vues dans le menu pause et la molette règle la distance.

### Remontées mécaniques (`src/world/Lifts.ts`, `src/render/LiftViews.ts`)
- 7 remontées / 6 types : téléphérique du Belvédère (80 s), télécabine du Pré de Valmont
  (100 s), télésiège des Crêtes (143 s), funiculaire du Valmont (90 s), téléski du Bois (67 s),
  tapis du Snowpark (67 s), télésiège du Belvédère (114 s).
- Gares aval et amont modélisées, pylônes, câbles, cabines / sièges / perches qui avancent en
  boucle et ralentissent aux gares, trajet posé sur le terrain.
- S'approcher d'une gare, `E` pour embarquer : transport jusqu'à l'autre gare (sièges : joueur
  assis), HUD avec nom, type et temps restant ; `E` pour redescendre en cours de trajet ; à
  l'arrivée le skieur repart automatiquement en descente.

### Carte M et téléportation (`src/ui/Destinations.ts`, `src/ui/MapView.ts`)
- 59 destinations cliquables : départ, 8 sommets, refuges, gares aval/amont des 7 remontées,
  zones de vol, snowpark/freeride, départs d'activités. Survol = mise en évidence, clic sur la
  carte ou bouton « Se téléporter » (ou double-clic / Entrée) = fondu au noir puis apparition
  sur place avec un élan adapté à la discipline.
- Un bandeau « Point d'arrivée » affiche la destination atteinte ; une liste avec recherche
  permet de choisir sans clic précis.

### Commandes ajoutées

| Touche | Effet |
| --- | --- |
| `V` (ou `C`) | Changer de caméra (6 vues) |
| `E` | Embarquer / descendre d'une remontée ; définir un refuge |
| `M` | Carte : destinations cliquables et téléportation |
| `Maj` | Position groupée (tuck) |
| `Ctrl` | Freinage chasse-neige |

### Limites connues du lot 3
- Ombres : une seule cascade PCF suivant le joueur (pas de CSM) ; SSAO non implémenté.
- Le relief et les textures restent procéduraux (aucun GLB Blender).
- Luge, snowmobile, wingsuit et parapente n'ont pas de squelette animé.
- Le temps de trajet des remontées est réaliste (67 à 143 s) ; sur un navigateur très lent
  (rendu logiciel), la simulation avance au rythme des images.

---

## 1 quater. Lot 4 — réseau de 250+ pistes, balisage, stations et villages

### Bugs corrigés (vus sur le site déployé)
- **Bandes noires pendant une remontée** : le câble épais (cylindres de rayon 9 cm) passait
  dans la caméra 3e personne, décalée du même côté que lui. Câbles affinés (rayon 3,5 cm, gris
  plus clair, 20 segments) et caméra 3e décalée de 3,2 m sur le côté pendant le trajet
  (`CameraRig.lateral`, remis à 0 dès la descente ou l'arrivée).
- **Arbres jaune moutarde** : mélèze en jaune paille pâle désaturé, neige plus fréquente,
  teinte d'instance neutre ; ~20 % de mélèzes au-dessus de 2 000 m, 10 % entre 1 500 et
  2 000 m, aucun en dessous : la majorité reste vert sapin / bleuté / sombre.

### Réseau de pistes (`src/world/Trails.ts`, 268 pistes)
- Départs des gares amont des remontées puis bifurcations en cascade ; arrivées vers les gares
  aval, le fond de vallée ou une autre piste (connexions). Chaque piste : nom unique (« 12 —
  Combe bleue du Belvédère »), numéro, couleur normalisée (vert, bleu, rouge, noir, jaune
  freeride), longueur, dénivelé, pentes moyenne et max, type (damée, bosses, poudreuse,
  itinéraire non damé), niveau conseillé, largeur.
- Vérifié par les tests : pas de lac, pas de falaise (> ~35,8°), dans le domaine, difficulté
  cohérente avec les pentes mesurées, 24 itinéraires jaunes, connexions et retours aux gares.
- Pistes damées / bosses : bande lissée + cordure dans le shader du terrain (grille spatiale
  pour 250+ traces) ; arbres et rochers dégagés des traces (`WorldProps.setTrails`).

### Balisage et vie des pistes (`src/render/TrailViews.ts`)
- **Panneaux de départ** (268 : nom, numéro, couleur, type, longueur, flèches) et **panneaux de
  bifurcation** vers la piste rejointe, textes dans un atlas unique (un seul appel de rendu).
- **Piquets** orange tous les 44 m, **jalons** jaunes tous les ~100 m sur les itinéraires,
  **filets** orange dans les passages raides (> ~27°), **drapeaux** aux départs d'activités.
- **Deux dameuses** (gyrophare + lumière orange) sur deux pistes damées, avec deux bandes de
  traces fraîches derrière elles ; **9 refuges de bord de piste** (point de reprise `E`).

### Stations et villages (`src/world/Resorts.ts`, `src/render/ResortViews.ts`)
- Trois sites : **Valmont 1650** (station, 2 hôtels, 4 chalets…), **Belvédère** (village,
  hôtel, auberge, 7 chalets, chapelle) et **Les Crêtes** (station du télésiège des Crêtes).
- Bâtiments en code (`src/render/Kit.ts`) : toits enneigés, pignons, balcons, volets, fenêtres
  allumées, cheminées et fumée, enseignes, terrasses (tables, parasols, guirlande) ; halle de
  gare, office de tourisme, hôtels, chalets, restaurant, location, école de ski, caisses,
  parking, sapin de Noël, chapelle. 2 maillages fusionnés + enseignes par bâtiment ; volumes
  ajoutés aux collisions, arrivée de station dégagée.

### PNJ vivants (`src/render/NpcViews.ts`)
- 16 skieurs qui descendent de vraies pistes (inclinaison, dérive latérale, autre piste en bas),
  5 clients par terrasse + groupes près du sapin, employés en gilet qui patrouillent aux gares.

### Interface
- **Carte M** : calques Pistes / Remontées / Stations, pistes par couleur (pointillés pour les
  itinéraires), remontées cyan, icônes maison ; survol = surlignage + infobulle, clic = sélection
  + « Se téléporter » ; filtres couleur / type ; liste par massif.
- **Menu (Tab) onglet Pistes** : 268 pistes par massif, filtres couleur et type, fiche
  (longueur, dénivelé, pentes, niveau, départ → arrivée), boutons « Carte » et « Aller ».
- **HUD** : pastille + nom de la piste, massif, difficulté, type, dénivelé restant ;
  « Hors-piste » hors des traces ; « Remontée » pendant un trajet.
### Limites connues du lot 4
- Neige damée = rendu de shader (cordure, teinte) : relief non sculpté, pas de traces creusées.
- PNJ = figurines low-poly animées par transformation (pas de squelette) ; aucun ne monte dans
  les remontées.
- Réseau concentré autour de la Dent de Valmont (autour des 7 remontées) ; pas de front de
  neige dédié ; les lignes des circuits luge / snowmobile du lot 2 peuvent traverser une place.

---

## 2. Commandes de développement

```bash
npm install        # installe les dépendances (lockfile fourni : npm ci)
npm run dev        # serveur de developpement Vite sur http://localhost:5173/ski/
npm run typecheck  # verification TypeScript stricte
npm test           # tests unitaires Vitest (physique, monde, disciplines, intégration, lot 3)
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
  disciplines/               Contrôleurs physiques : snowboard, wingsuit, parapente, luge, snowmobile
  equipment/                 Équipement, raretés, stats, progression, boutique
  activities/                Activités et suivi d'objectifs
tests/
  physics.test.ts              Tests de la physique du ski (pente, neige, virages, sauts, chutes...)
  world.test.ts                Tests du relief, des biomes, des props et des collisions
  disciplines.test.ts          Un test par contrôleur (snowboard, wingsuit, parapente, luge, snowmobile)
  integration.test.ts          Monde adapté, règles de compatibilité, activités, équipement
```

Flux d'une image : `Input` → `SkiPhysics.step` (pas fixe, accumulateur) → `SkierView` /
`CameraRig` / `SnowSpray` → `TerrainStreamer.update` (streaming autour de la camera) → `Hud` →
rendu Three.js.

## 4. Déploiement (GitHub Pages)

`.github/workflows/deploy.yml` se déclenche à chaque push sur `main` (ou manuellement) :

1. `npm ci`, `npm run typecheck`, `npm test`, `npx vite build` ;
2. `actions/configure-pages` (active Pages si besoin, source « GitHub Actions ») ;
3. `actions/upload-pages-artifact` avec `dist/` ;
4. `actions/deploy-pages` publie sur https://aless-m28.github.io/ski/.

Aucune variable d'environnement ni clé n'est nécessaire.

## 5. Fait / reste à faire

### Fait (lot 4 — pistes, balisage, stations, villages, carte)
- [x] Bandes noires des remontées corrigées (câbles fins, caméra 3e décalée), arbres aux teintes
      naturelles, en-tête README à jour.
- [x] 268 pistes nommées / numérotées (5 couleurs, 4 types), longueur, dénivelé, pentes, niveau ;
      pas de lac ni de falaise ; départs des remontées, bifurcations, retours aux gares.
- [x] Balisage : 268 panneaux de départ + panneaux de bifurcation, piquets, jalons ~100 m,
      filets dans les passages raides, drapeaux d'activités, 2 dameuses + traces fraîches,
      9 refuges de bord de piste.
- [x] 3 stations / villages (52 bâtiments avec collision) : gare, office de tourisme, hôtels,
      chalets, restaurant, location, école de ski, caisses, parking, sapin, terrasses.
- [x] 36 PNJ vivants (skieurs sur pistes, terrasses / place, employés aux gares).
- [x] Carte M : calques, surlignage et téléportation sur une piste, filtres ; menu onglet
      Pistes ; HUD de piste ; 330 destinations (268 pistes, 3 stations).
- [x] 140 tests unitaires verts (lot 4 : 7 pistes, 5 stations / refuges), typecheck, build OK.
- [x] Halle d’embarquement des Crêtes décalée hors du pied de la remontée : la téléportation
      carte vers « Télésiège des Crêtes — aval » ne fait plus tomber dans le bâtiment.

### Fait (lot 3 — graphismes, ski animé, caméra V, remontées, téléportation)
- [x] Arbres 3D multi-essences avec neige, rochers sculptés, `InstancedMesh` + LOD.
- [x] Textures PBR procédurales, splatting pente/altitude/exposition, sparkle, ciel dynamique
      et nuages, brume, soleil chaud et ombres douces, post-traitement ACES/bloom/vignette/SMAA.
- [x] 4 presets graphiques qui coupent réellement les effets coûteux.
- [x] Skieur articulé animé (virages, carre, bâtons, tuck, chasse-neige, saut, réception, chute
      avec skis détachés, relevé), snowboard animé (stance, grab, réception).
- [x] Touche V : 6 caméras avec transition fluide et HUD.
- [x] 7 remontées (6 types) fonctionnelles, embarquement E, HUD de trajet, arrivée en haut.
- [x] Carte M : 59 destinations cliquables + liste, fondu, élan, bandeau d'arrivée.
- [x] 128 tests unitaires verts (lot 3 : 16 tests animations/caméras/presets, 13 remontées,
      9 destinations), typecheck et build OK.

### Fait (lot 2 — multi-sports)
- [x] 6 disciplines avec contrôleurs physiques indépendants, changement animé par touches 1–6
      personnalisables, refus avec raison affichée.
- [x] 18 équipements (3 raretés), statistiques appliquées à la physique, apparence modifiée,
      crédits, records, déblocages persistants.
- [x] Monde adapté : falaise + passerelle wingsuit, snowpark, rails, halfpipe, pistes de luge et
      circuit de snowmobile, zones de freeride, décollages/atterrissages balisés, courants aériens,
      sommet accessible seulement en vol.
- [x] 20 activités jouables avec objectif, récompense et record ; interface discrète (discipline,
      équipement, disponibilité de chaque changement).
- [x] 86 tests unitaires verts (dont un par contrôleur de physique), typecheck et build OK.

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
- **Phase 4 — Pistes** : livrée au lot 4 (268 pistes, balisage, dameuses, itinéraires).
  Reste : damage dynamique de la neige, réseau propre à chaque massif, niveaux à débloquer.
- **Phase 5 — Stations** : première version au lot 4 (3 stations / villages, bâtiments, PNJ).
  Reste : forfaits, économie locale, intérieurs, animation de foule avancée.
- **Phase 6 — Personnage et équipement** : apparence, vêtements, skis/snowboards, matériel évolutif.
  (Première version livrée au lot 2 : 18 objets à statistiques réelles.)
- **Phase 7 — Progression et 20 activités** : défis, missions, réputation, déblocages (300+ heures).
  (20 activités livrées au lot 2.)
- **Disciplines suivantes** : VTT, speed riding, patinage, escalade, alpinisme, tyroliennes.
- **Phase 8 — Carte/GPS/sauvegarde, graphismes, météo, jour/nuit, son, optimisation** :
  sauvegarde IndexedDB, GPS et waypoints, neige qui tombe, cycle jour/nuit, ombres/audio,
  réglages de performance (workers pour la génération de tuiles, occlusion, compression).

- Sur un navigateur sans accélération graphique (rendu logiciel), la fluidité est réduite ;
  la qualité « Faible » est alors conseillée.
