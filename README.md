# Alpine — simulateur de ski 3D en monde ouvert

Alpine est un simulateur de ski 3D pour navigateur PC (Three.js + TypeScript, rendu WebGL).
Le monde est une chaîne de montagnes alpine **fictive** de 48 × 48 km, générée de façon
procédurale et déterministe : aucun serveur, aucun compte, aucune donnée envoyée.

- **Site en ligne** : https://aless-m28.github.io/ski/
- **Dépôt** : https://github.com/Aless-m28/ski
- **Version actuelle (lot 5)** : caméra 3e personne anti-collision, personnalisation du
  personnage (aperçu 3D, catégories, palette, tenues à débloquer ou acheter), progression
  longue durée (60 niveaux, XP séparée des crédits, déblocages par palier, collections,
  objectifs journaliers / hebdomadaires, records) et sauvegarde locale versionnée avec
  migration ; par-dessus le lot 4 (268 pistes, 3 stations, PNJ, carte, HUD de piste), le lot 3
  (refonte graphique, ski animé, caméras, remontées, téléportation) et les lots 1–2.

---

## 1. Fonctionnalités du lot 1 (socle)

- **Architecture** : TypeScript strict, modules `core`, `world`, `physics`, `input`, `render`,
  `ui` ; build Vite, tests Vitest, déploiement GitHub Pages à chaque push sur `main`.
- **Monde** : 8 massifs indépendants (48 × 48 km, 6 sommets > 4 000 m), streaming quadtree avec
  LOD et jupes, instancing des sapins et rochers, textures procédurales, lacs gelés, glaciers,
  falaises, biomes, refuges interactifs (point de reprise).
- **Physique du ski** : pente, neige (poudreuse, damée, glacée, printemps), air, virages,
  carving, dérapage, freinage, sauts, réceptions, chutes et relevé, collisions.
- **Interface** : HUD, menu pause, carte topographique, 5 vues caméra, qualités graphiques.

Voir les sections lots 2 à 5 ci-dessous pour les ajouts.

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

## 5. Fait / reste à faire (synthèse)

- **Fait** : lots 1 à 5 (voir le détail par lot ci-dessus et ci-dessous) — physique et monde,
  6 disciplines et 18 équipements, ski et snowboard animés, caméras, 7 remontées, carte et
  téléportation, 268 pistes balisées, 3 stations et villages, PNJ, 20 activités, caméra
  anti-collision, apparence du personnage, progression 60 niveaux, collections, objectifs,
  records, sauvegarde locale versionnée.
- **Reste** : GPS et carte avancée, sauvegarde IndexedDB complète et export / import,
  commandes configurables et manette, météo, cycle jour / nuit, son, optimisation, autres
  disciplines (VTT, speed riding, patinage, escalade, alpinisme, tyroliennes). Détail en fin
  de document.
- Sur un navigateur sans accélération graphique (rendu logiciel), la fluidité est réduite ;
  la qualité « Faible » est alors conseillée.

## Lot 5 — caméra anti-collision, apparence, progression longue durée

### Caméra 3e personne qui rentrait dans le décor
- `CameraRig` teste désormais un `blocker` : raycast court et multi-points (24 échantillons) du
  point visé vers la position de caméra ; au premier obstacle, la caméra se rapproche
  progressivement avec une marge de 0,35 m (rapidement si l'obstacle approche, lentement au
  retour), avec un **plancher de 1,5 m** mesuré depuis la tête du joueur pour ne jamais coller
  au dos. Le terrain reste un plancher absolu.
- Obstacles pris en compte dans `Game.camBlocked` : bâtiments (boîtes orientées + débord des
  toits et auvents, 1,3 m / 2,0 m de marge), pylônes, gares de remontées (toit, mur du fond et
  murs latéraux ; le quai d'embarquement reste ouvert), arbres et rochers proches
  (`props.probe`), terrain.
- `Resorts.ts` : quand la place d'un village tombait sur la gare aval (Les Crêtes), elle est
  décalée de 26 m en aval de la ligne et **aucun bâtiment n'est placé à moins de 22 m du point
  d'embarquement** : l'auvent et les râteliers de « Location de skis » ne sont plus au-dessus de
  l'embarquement du télésiège des Crêtes. Les 3 stations gardent tous leurs bâtiments.
- 1re personne inchangée (pas de collision). Vérifié en local puis en ligne : téléportation à la
  gare des Crêtes (caméra dégagée sur le skieur), embarquement à 3e personne (skieur + câble +
  pylônes visibles), passage en 1re personne (captures `shots/lot5-online-*.png`).

### Personnalisation du personnage
- Nouvel onglet **Tenues** (Tab → Tenues) : aperçu 3D animé qui tourne (scène et rendu dédiés,
  `src/ui/LookPreview.ts`, même modèle que dans le jeu avec l'équipement équipé), sélecteur de
  discipline pour voir skis / planche / voile…, 10 catégories (combinaison avec 4 motifs uni /
  bandes / diagonale / blocs, veste, pantalon, gants, casque, bonnet, masque, lunettes, sac,
  écharpe), 53 objets sobres, chacun avec un prix en crédits, un palier de niveau ou inclus.
- Les matériaux du personnage sont séparés de ceux de l'équipement (`LookMats` dans
  `models.ts`) : la veste, le pantalon, les gants, le casque ou le bonnet, le masque ou les
  lunettes, le sac, l'écharpe et le motif sont appliqués aux rigs animés ski et snowboard
  (`applyLook`, `refreshLook`), donc visibles en jeu, en remontée et en chute ; en 1re personne
  le corps reste masqué.
- 15 objets se débloquent par niveau (tenue Nuit 5, tenue Aile d'Or 15, veste Dorée 10,
  casque Carbone 4, masque Nuit 3, etc.), les autres s'achètent avec les crédits gagnés dans
  les activités ; l'achat et l'équipement sont immédiats et sauvegardés.

### Progression longue durée (`src/progression/Progression.ts`, `src/character/Look.ts`)
- **60 niveaux** : XP du niveau *n* = 80 + 25·(n−1) + 1,2·(n−1)² (croissante ; ~79 000 XP pour
  le niveau 50, ~111 000 pour le niveau 60). XP et crédits sont deux compteurs distincts.
- **XP** : activités (60 + 60 % des crédits + 20 si record), première descente d'une piste
  (+60), première remontée (+25), premier sommet en vol (+80), objectifs (+35 à +200).
- **Crédits selon la performance** : `credits × (0,7 + 0,6 × temps restant / limite)` +
  **bonus de record** (+50 % des crédits si le temps précédent est battu), affichés dans le
  message de fin ; un temps moins bon ne rapporte pas de bonus.
- **Déblocages réels par palier** : activités (`ACTIVITY_LEVEL` : slalom 2, vitesse 3,
  freeride 4, halfpipe 2, tricks 4, couloir 5, wingsuit 3–5, parapente 4–6, snowmobile 2 ;
  `startActivity` refuse sinon avec la raison), zones (`ZONE_LEVEL` : décollage wingsuit 3,
  décollage parapente 4, posé du Pic de l'Aigle 8 — `trySwitch` refuse, la pastille HUD indique
  « Niveau X requis » et la zone de posé ne fonctionne pas avant le niveau), équipements
  (`EQUIPMENT_LEVEL` : les 6 objets rares demandent le niveau 3 à 6 en plus des crédits,
  `EquipmentStore.buy` / `lockReason`), tenues (15 objets par niveau).
- **Collections** (% visible dans l'onglet Progression, complétion globale du domaine) :
  pistes parcourues sur 268, remontées sur 7, sommets, records battus, activités terminées sur
  20, tenues obtenues sur 53.
- **Objectifs** : 3 objectifs journaliers et 3 défis hebdomadaires tirés de façon déterministe
  par date (pistes, sauts, activités, remontées, distance, crédits, sommets), récompense
  annoncée, versée automatiquement à la réalisation, remise à zéro au changement de jour / de
  semaine.
- **Records** : temps et nombre de réussites par activité, vitesse max et nombre de descentes
  par piste (top 8 affiché), 20 activités suivies.
- **Onglet Progression** : niveau et barre d'XP, crédits, liste de tous les déblocages par
  palier avec état (Débloqué / Verrouillé — niveau N), collections avec barres et %, objectifs
  du jour et de la semaine, records.

### Sauvegarde
- `localStorage` clé `alpine.save.v3`, versionnée (`version: 3`) : XP, crédits, équipements,
  zones visitées, records, pistes, remontées, sommets, activités, records battus, statistiques,
  tenues possédées et équipées, objectifs en cours, totaux. Données invalides ou corrompues
  tolérées (retour à une sauvegarde vierge), mode sans stockage géré.
- **Migration** : si `alpine.save.v3` est absent mais `alpine.progress.v1` présent, les crédits,
  records, équipements débloqués et zones visitées sont repris (XP = 80 × activités déjà
  terminées, records battus = records existants), puis écrits au nouveau format ;
  l'équipement équipé reste dans `alpine.equip.v1`.

### Tests et vérifications
- **164 tests / 10 fichiers verts** (`npx vitest run`), dont `tests/lot5.test.ts` (24 tests) :
  caméra qui se rapproche, plancher, retour progressif, pas de collision en 1re personne,
  simulation de bâtiment ; courbe d'XP (≥ 50 niveaux, cohérence total/niveau) ; déblocages
  effectifs (équipement, tenue, activité, zone) ; crédits selon performance + bonus de record ;
  collections et pourcentages ; objectifs (tirage déterministe, récompense, remise à zéro) ;
  sauvegarde / rechargement, migration v1, stockage corrompu, mode sans stockage ; apparence
  (défauts, remplacements, achats) ; onglets HTML. `npx tsc --noEmit` et `npx vite build` OK.
- Vérifié en ligne sur https://aless-m28.github.io/ski/ (captures `shots/lot5-online-*.png`) :
  caméra dégagée à l'embarquement du télésiège des Crêtes et après téléportation à la gare,
  passage en 1re personne, tenue achetée visible sur le skieur en jeu, activité menée jusqu'au
  bout (crédits + XP + record), activité verrouillée refusée, niveau et déblocages qui
  progressent, progression et apparence conservées après rechargement de la page, onglet
  Pistes (268 pistes, filtre Rouge → 143, sélection sur la carte, bouton Aller).
- Non vérifié en ligne : aucune partie de snowboard / wingsuit / parapente / luge / snowmobile
  avec la nouvelle apparence (le code d'application est commun à tous les modèles, seuls ski et
  snowboard ont des matériaux d'apparence dédiés) ; le vol vers le Pic de l'Aigle avant et
  après le niveau 8 ; la migration d'une vraie sauvegarde v1 sur le site (testée en unitaire).

### Reste à faire (lots suivants)
- GPS et carte avancée (itinéraires, waypoints, relief ombré, recherche).
- Sauvegarde IndexedDB complète (plusieurs profils, données volumineuses, historique) et
  export / import de sauvegarde.
- Commandes configurables (toutes actions, souris, manette), météo (neige qui tombe, vent,
  brouillard), cycle jour / nuit, son et musique, optimisation (workers, occlusion, compression),
  autres disciplines (VTT, speed riding, patinage, escalade, alpinisme, tyroliennes).
- Apparence sur les modèles non animés (wingsuit, parapente, luge, snowmobile) : aujourd'hui
  seuls les rigs ski et snowboard portent les matériaux d'apparence ; ces disciplines gardent
  les couleurs de l'équipement.


## Lot 6 — Correctifs caméra / chute, GPS et carte avancée, sauvegarde complète, commandes et manette

### 1. Correctifs caméra (`src/render/CameraRig.ts`, `src/core/Game.ts`, `src/core/GameActions.ts`)
- **Volumes bloquants élargis d'environ 1 m** pour garder un recul minimum autour de chaque objet :
  bâtiments (marges 2,0 m en largeur, 2,6 m en profondeur, +1,6 m au-dessus du toit), pylônes de
  remontées (rayon 14,5 m², soit 2,7 m + 1,1 m), arbres et rochers (`props.probe(x, z, y, 1.0)`),
  panneaux de piste (départ et bifurcation, cylindres `r + 0,9 m` calculés par `buildPanelObstacles`
  à partir du réseau de pistes), gare amont (toit et murs élargis).
- **Plancher de recul** porté à 1,6 m (`minDist`) : la caméra ne colle jamais au dos du joueur.
- **Repli au-dessus de l'obstacle** : quand la caméra visée serait « collée » (moins de ~2 m de recul
  libre), `CameraRig` essaie des inclinaisons plus hautes (`RISE_STEPS` = +0,25 à +1,25 rad) et retient
  la première position totalement dégagée ; si aucune ne l'est (mur infini), elle reste au ras du
  joueur. Le repli redescend plus lentement qu'il ne monte. Un obstacle lointain (mur à 3 m ou plus)
  garde le rapprochement classique le long du segment.
- **Gares aval sans collision caméra** : la gare aval n'est plus un volume bloquant pour la caméra.
  À l'arrivée sur une destination « gare aval », le joueur est placé 9 m sur l'axe extérieur côté quai
  ouvert (côté amont de la gare), face à la pente (`teleportTo` dans `GameActions.ts`), ce qui dégage
  la caméra 3e personne de la toiture.

### 2. Bug chute — R relève toujours en moins d'une seconde (`src/disciplines/*.ts`, `src/physics/SkiPhysics.ts`)
- Délai de relevé R : **0,25 s** ; relevé automatique : **2,5 s**, sur les six disciplines.
- Au relevé, le véhicule est **poussé légèrement vers le bas de la pente** (recherche en éventail
  autour de la descente, jusqu'à 12 m, marge 0,7 m) tant que la sonde d'obstacle indique un contact :
  un joueur coincé contre un obstacle ne retombe plus en chute à la même place.
- **0,7 s de grâce** après le relevé : aucune nouvelle chute (obstacle, réception ratée, atterrissage)
  pendant cette fenêtre ; le compteur de chute n'est remis à zéro que par une vraie nouvelle chute.
- Vibration de manette au début d'une chute si le réglage et le matériel le permettent.

### 3. GPS et carte avancée (`src/core/Gps.ts`, `src/render/GpsViews.ts`, `src/ui/MapView.ts`, `src/ui/Minimap.ts`, `src/ui/Hud.ts`)
- **Guidage GPS** vers une destination (piste, gare, refuge, station, sommet, activité, zone de vol) :
  bouton **« Guider »** à côté de « Se téléporter » dans le panneau de sélection de la carte, bouton
  « Guider » sur chaque ligne de la liste des destinations (Pistes, Remontées, Activités…) et dans les
  listes **Pistes** et **Activités** du menu. Le guidage se choisit depuis la carte ou depuis le menu
  (le menu se ferme et la partie reprend). Recliquer sur la même destination, le bouton « Arrêter » du
  HUD ou atteindre la destination (moins de 14 m) arrête le guidage.
- **HUD GPS** : aiguille de direction qui tourne avec le cap du joueur, nom de la destination, distance
  restante, direction en texte (« droit devant », « à gauche (…) », « derrière vous »), temps estimé
  selon la discipline (`GPS_SPEED` : ski 11, snowboard 9, wingsuit 26, parapente 10, luge 11,
  snowmobile 12 m/s).
- **Flèche en bord d'écran** quand la cible sort du champ de vision (`edgeArrow`, angle par rapport à
  l'axe de la caméra, position sur le bord de l'écran, distance affichée).
- **Repères 3D** : balise de destination (anneau au sol, faisceau vertical, pointe) et chevrons au sol
  devant le joueur orientés vers la destination (`GpsViews.ts`).
- **Carte** : zoom de 1 à 6 à la molette (vers le curseur), boutons − / + / « Vue globale », déplacement
  par glisser (clic maintenu), calque des pistes redessiné en 3× la résolution quand le zoom atteint
  1,75, noms des pistes visibles à partir du zoom 3, libellés des destinations à partir du zoom 2,2,
  marqueur du joueur orienté selon son cap (taille constante à l'écran).
- **Survol** : infobulle sur une destination (nom, type, altitude, distance, coordonnées) ou sur un point
  du terrain (massif, altitude, distance à la position, coordonnées), avec un réticule sur la carte.
- **Trace GPS** : le dernier parcours est enregistré (un point tous les 25 m, 5000 points max) et tracé
  en magenta sur la carte ; bouton « Effacer la trace » dans la barre d'outils (efface aussi l'historique).
- **Mini-carte optionnelle** en jeu : extrait circulaire de 2,4 km autour du joueur (relief, pistes,
  remontées, position et cap, destination guidée), touche **N** (aucun conflit avec les autres
  commandes), réglage « Afficher la mini-carte en jeu » dans le menu.

### 4. Sauvegarde complète (`src/progression/SaveStore.ts`, menu Réglages → Sauvegarde et profils)
- **IndexedDB** (`alpine-db`, magasin `kv`) est le miroir durable de chaque sauvegarde ; `localStorage`
  reste la copie synchrone lue au démarrage (démarrage inchangé). En cas d'absence ou d'échec
  d'IndexedDB, tout continue de fonctionner via `localStorage`.
- **Migration sans perte** : les clés existantes `alpine.save.v3`, `alpine.progress.v1` et
  `alpine.equip.v1` deviennent le profil **p1 « Principal »** et sont copiées dans IndexedDB. Si
  `localStorage` est vide mais qu'IndexedDB contient la sauvegarde, elle est restaurée au démarrage.
- **Export JSON** : bouton « Exporter la sauvegarde (.json) » → fichier
  `alpine-sauvegarde-<profil>-<date>.json`, format `alpine-save` version 4 (XP, crédits, déblocages,
  collections, records, tenues achetées et portées, objectifs, statistiques, équipement équipé).
- **Import** : bouton « Importer un fichier… », validation du format et de la version, **confirmation**
  avant d'écraser le profil actif ; un fichier invalide est refusé sans toucher à la sauvegarde.
- **Profils multiples nommés** (au moins 3, sans limite pratique) : créer, charger (rechargement de la
  page), supprimer avec confirmation ; le profil actif et le dernier profil restant ne sont pas
  supprimables. Les profils autres que p1 utilisent des clés préfixées `alpine.p.<id>.*`.
- **Réglages persistés séparément** dans `alpine.settings.v2` (lecture de l'ancien `alpine.settings.v1`
  pour migrer qualité, caméra, sensibilité et raccourcis de discipline) : qualité, caméra par défaut
  (3e personne), sensibilité et inversion Y souris, mini-carte, touches, manette.

### 5. Commandes configurables et manette (`src/core/Actions.ts`, `src/core/Settings.ts`, `src/input/Input.ts`, `src/input/Gamepad.ts`)
- **Remappage complet** des actions : avancer, gauche, droite, recul/dérapage, frein, saut, position
  aérodynamique, relevé, interaction (remontée/refuge), caméra (V/C), carte (M), menu (Tab),
  mini-carte (N) et les **6 disciplines** (1 à 6). Deux touches par action, clic sur une touche puis
  appui sur la nouvelle ; **détection de conflit** (touche déjà utilisée par une autre action),
  retrait de la 2e touche, **remise à zéro** ; Échap n'est pas assignable. Les touches sont des codes
  physiques (`KeyboardEvent.code`).
- **Profil clavier AZERTY / QWERTY** : change les libellés affichés (sur AZERTY, la touche physique W
  s'affiche « Z », A s'affiche « Q », etc.) ; les codes physiques restent les mêmes.
- **Manette (Gamepad API)** : stick gauche pour diriger / avancer / reculer (analogique, **zone morte
  réglable** de 0,05 à 0,5), stick droit pour la caméra (sensibilité réglable, **inversion Y**),
  boutons, gâchettes et croix remappables séparément (`A` saut, `B`/`LT` frein, `X` interaction,
  `Y` caméra, `LB` relevé, `RB` aéro, `RT`/croix haut avancer, `Vue` carte, `Menu` menu, croix pour
  diriger et reculer par défaut), **vibration** (dual-rumble) au début d'une chute si disponible,
  **message discret à la connexion** et état affiché dans le menu, activation/désactivation.
- **Sensibilité souris** (0,2 à 3) et inversion de l'axe Y souris.

### Tests et vérifications
- **206 tests / 13 fichiers verts** (`npx vitest run`), dont `tests/lot6.test.ts` (18 tests : repli de
  caméra au-dessus d'un obstacle, retour à la normale, plancher ; GPS, temps estimés, flèche de bord ;
  actions, remappage, conflits, profils clavier AZERTY/QWERTY, manette avec une manette simulée),
  `tests/recovery.test.ts` (14 tests : relevé R en moins d'1 s, poussée hors obstacle, auto-relevé
  pour les 6 disciplines) et `tests/saveStore.test.ts` (10 tests : migration, restauration, profils,
  export/import, rejets). `npx tsc --noEmit` et `npx vite build` OK.
- Vérification en ligne à 1792×850 : voir le compte rendu du lot 6 (captures `shots/lot6-online-*.png`).

### Reste à faire (lots suivants)
- Météo (neige qui tombe, vent, brouillard), cycle jour / nuit, son et musique, optimisation (workers,
  occlusion, compression), autres disciplines, apparence sur les modèles non animés (wingsuit,
  parapente, luge, snowmobile), historique de sauvegardes / synchronisation entre appareils.
