# Alpine — simulateur de ski 3D en monde ouvert
Alpine est un simulateur de ski 3D pour navigateur PC (Three.js + TypeScript, rendu WebGL).
Le monde est une chaîne de montagnes alpine **fictive** de 48 × 48 km, générée de façon
procédurale et déterministe : aucun serveur, aucun compte, aucune donnée envoyée.
- **Site en ligne** : https://aless-m28.github.io/ski/
- **Dépôt** : https://github.com/Aless-m28/ski
- **Version actuelle (lot 9, phase finale)** : dix disciplines (ski, snowboard, wingsuit,
  parapente, luge, snowmobile, VTT, speed riding, patinage, alpinisme / escalade), roche
  sculptée et relief de neige dans le shader du terrain, halos lumineux nocturnes, parcours
  d'activités refaits pour être franchissables, commandes tactiles sur téléphone ; par-dessus
  les lots 8 (quatre nouvelles disciplines, monde dédié, mobile), 7 (météo, nuit, sons,
  performance), 6 (GPS, carte avancée, sauvegarde complète, manette), 5 (caméra, apparence,
  progression), 4 (268 pistes, 3 stations, PNJ, carte) et 3 (graphismes, ski animé, remontées).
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
Voir les sections lots 2 à 9 ci-dessous pour les ajouts.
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
- **18 objets** (skis, snowboards, combinaisons, parapentes, luges, snowmobiles), 3 raretés, 3
  statistiques par famille appliquées à la physique ; l'objet équipé change la couleur du personnage.
- Onglet **Équipement** : équiper, acheter, débloquer (les légendaires en battant un record).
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
src/activities/    Activities.ts : définitions des activités + ActivityRunner
src/world/         WorldFeatures.ts (sites, zones, courants, parcours), RampField.ts (modules),
                   FeatureTerrain.ts (relief + modules pour la physique)
src/render/        models.ts, PlayerView.ts (modèles et transitions), WorldFeatureViews.ts (balises,
                   anneaux, modules, colonnes d'air)
```
Ajouter une discipline = un contrôleur dans `src/disciplines/`, ses paramètres/équipements dans
`Equipment.ts`, ses activités dans `Activities.ts` et son modèle dans `models.ts` ; le moteur de
déplacement (`DisciplineManager`, `Game`) n'est pas à réécrire.
---
## 1 ter. Lot 3 — refonte graphique, ski animé, caméra V, remontées, téléportation
### Graphismes
- Arbres 3D de 5 essences (sapin, épicéa, pin, mélèze, arbre nu) : branches étagées, neige sur
  les branches, 3 tailles et variations de teinte, `InstancedMesh` + 2 LOD ; 4 formes de rochers
  sculptées avec strates et neige sur les arêtes (`src/render/Vegetation.ts`).
- Textures PBR procédurales (`src/render/Textures.ts`) : neige (grain, bosses), neige damée
  (cordure), poudreuse, roche, glace, bois. Le terrain (`src/world/TerrainShader.ts`) applique
  un shader de splatting selon la pente, l'altitude et l'exposition, avec relief procédural et
  reflets scintillants (sparkle).
- Ciel atmosphérique (dôme dégradé + soleil chaud), nuages procéduraux qui défilent, lumière
  hémisphérique ciel/neige, lumière d'appoint froide, ombres portées douces PCF (une seule
  cascade centrée sur le joueur, ±95 m — le CSM multi-cascades n'est pas utilisé : il entre en
  conflit avec le shader custom du terrain).
- Post-traitement (`src/render/PostFX.ts`) : ACES, bloom doux, vignette légère, SMAA, exposition.
- Presets **Faible / Moyen / Haut / Ultra** (`src/core/Settings.ts`) : Faible coupe le
  post-traitement, les ombres, les nuages et le sparkle (rendu direct, pixel ratio bas) ; Ultra
  ajoute SMAA, ombres 4096, brouillard et distances de rendu maximales.
### Personnage animé (`src/render/SkierRig.ts`)
- Squelette articulé par code (IK 2 os jambes et bras), ski alpin et snowboard animés (carres,
  tuck, chasse-neige, figures, chute, relevé, gerbes de poudreuse) ; luge, snowmobile, wingsuit
  et parapente gardent leurs modèles du lot 2.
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
npm test           # tests unitaires Vitest (physique, monde, disciplines, intégration, lots 3 à 9)
npm run build      # typecheck + build de production dans dist/
npm run preview    # sert dist/ localement
```
Le site est servi sous le chemin `/ski/` (base Vite configurée dans `vite.config.ts`).
## 4. Déploiement (GitHub Pages)
`.github/workflows/deploy.yml` se déclenche à chaque push sur `main` (ou manuellement) :
1. `npm ci`, `npm run typecheck`, `npm test`, `npx vite build` ;
2. `actions/configure-pages` (active Pages si besoin, source « GitHub Actions ») ;
3. `actions/upload-pages-artifact` avec `dist/` ;
4. `actions/deploy-pages` publie sur https://aless-m28.github.io/ski/.
Aucune variable d'environnement ni clé n'est nécessaire.
## Lot 5 — caméra anti-collision, apparence, progression longue durée
- **Caméra 3e personne** : raycast multi-points contre bâtiments, pylônes, gares, arbres,
  rochers, panneaux et terrain ; rapprochement progressif (marge 0,35 m, plancher 1,5 m) ;
  1re personne inchangée ; place du village des Crêtes décalée pour dégager l'embarquement.
- **Onglet Tenues** : aperçu 3D animé, 10 catégories, 53 objets (prix en crédits ou palier de
  niveau), matériaux du personnage séparés de l'équipement (`LookMats`), visibles en jeu.
- **Progression** : 60 niveaux (XP séparée des crédits), crédits selon la performance + bonus de
  record, déblocages réels par palier (activités, zones, équipements, tenues), collections,
  3 objectifs journaliers + 3 défis hebdomadaires déterministes, records, onglet Progression.
- **Sauvegarde** `alpine.save.v3` versionnée + migration depuis `alpine.progress.v1`.
- **164 tests / 10 fichiers verts**, dont `tests/lot5.test.ts` (24 tests) ; vérifié en ligne
  (captures `shots/lot5-online-*.png`).
## Lot 6 — caméra, chute, GPS et carte avancée, sauvegarde complète, commandes et manette
- **Caméra** : volumes bloquants élargis (+1 m), plancher de recul 1,6 m, repli au-dessus de
  l'obstacle, gare aval non bloquante (joueur placé côté quai).
- **Chute** : `R` relève en 0,25 s (auto 2,5 s) sur les six disciplines, poussée hors obstacle au
  relevé, 0,7 s de grâce, vibration de manette.
- **GPS** : guidage vers une destination (carte et menu), aiguille, distance, direction, temps
  estimé, flèche de bord, balise 3D, chevrons au sol ; **carte** zoom 1–6, glisser, calque HD,
  libellés, infobulles, trace magenta ; **mini-carte** en jeu (touche N).
- **Sauvegarde** : IndexedDB (`alpine-db`) en miroir de `localStorage`, migration sans perte en
  profil « Principal », export / import JSON avec confirmation, profils multiples nommés,
  réglages persistés (`alpine.settings.v2`).
- **Commandes** : remappage complet (2 touches par action, conflits, codes physiques), profil
  AZERTY / QWERTY, manette (sticks, zone morte, inversion Y, boutons, vibration, message).
- **206 tests / 13 fichiers verts**, dont `tests/lot6.test.ts`, `tests/recovery.test.ts`,
  `tests/saveStore.test.ts` ; vérifié en ligne (`shots/lot6-online-*.png`).
## Lot 7 — départ / carte, météo et nuit, sons, performance
- **Départ dégagé** (drapeaux à 26 m, arbres exclus sur 24 m), **carte** 2048 px (grille 1024) et
  molette ×1,1 par cran.
- **Jour / nuit** (1 min de jeu par seconde réelle), soleil mobile, lune et étoiles, phare la
  nuit ; **météos** (beau, nuageux, brouillard, neige, tempête) qui changent la glisse
  (poudreuse) et déportent wingsuit / parapente par le vent ; réglages météo / heure / phare.
- **Sons WebAudio procéduraux** : ambiances par zone et sons d'action, curseurs Ambiance /
  Effets / Interface, démarrage après le premier clic ou touche.
- **Performance** : presets Faible / Moyen / Haut / Ultra, preset auto (mobile Basse, PC Haute),
  HUD i/s corrigé (`PerfMeter`), test de 10 secondes (i/s moyen, minimum, preset).
- **218 tests / 14 fichiers verts**, dont `tests/lot7.test.ts` (12 tests) ; vérifié en ligne
  (`shots/lot7-online-*.png`).
- Limites du lot 7 : rochers / falaises / corniches / glace détaillés et bosses de neige non
  traités, pas de fondu de distance, éclairage nocturne sans point lights (corrigé au lot 8).
## Lot 8 — VTT, speed riding, patinage, alpinisme / escalade, monde dédié et mobile
### Quatre nouvelles disciplines (`src/disciplines/`)
Même architecture que les six existantes (`Controller<S>`, `DisciplineManager`) : touche propre
(code physique, remappable), modèle 3D, physique, animations et activités. Changement instantané
(transition existante de 0,95 s conservée) ; message discret si l'endroit ne le permet pas.
- **VTT (`7`)** — `VttPhysics` : descente sur sentiers, suspensions, sauts, freinage, dérapage,
  chutes. Autorisé hors neige et sur pistes damées ; refusé sur pentes trop raides et en vol.
- **Speed riding (`8`)** — `SpeedRidingPhysics` : ski + petite voile, alternance sol / vol par
  courte prise d'air, atterrissage obligatoire sur pente suffisante, crash si posé sur du plat.
- **Patinage (`9`)** — `SkatingPhysics` : lac gelé et piste de glace dédiés, glisse, virages sur
  carres, pirouettes (score de tricks), freinage en dérapage ; interdit sur la neige poudreuse.
- **Alpinisme / escalade (`0`)** — `AlpinismPhysics`, deux modes : marche avec piolets, puis
  paroi (roche ou glace) en s'accrochant aux prises. Endurance, risque de chute, cordée simple,
  sommet à valider (compte dans les sommets visités de la progression).
- Apparence : VTT, voile de speed riding, patins, piolets (`models.ts`, `PlayerView.ts`).

### Monde dédié (`WorldFeatures.ts`, `Destinations.ts`, `MapView.ts`)
- 3 zones VTT balisées (départ en station, boucle en forêt, descente engagée), 2 pentes de speed
  riding (versant nord et sud), 1 lac gelé avec piste de patinage (`glace-lac`), 3 voies
  d'escalade, 1 itinéraire d'alpinisme jusqu'à un sommet.
- **Carte M** : nouveau calque « VTT & montagne » (activé par défaut, désactivable), couleurs
  propres (VTT vert, speed riding rose, patinage cyan, escalade / alpinisme ocre) ; zones
  téléportables (groupe « VTT, glace & montagne ») et guidables au GPS.

### Activités (`Activities.ts`, `Progression.ts`)
- **10 activités nouvelles** : descente VTT chronométrée, saut VTT, boucle VTT en forêt ; run de
  speed riding, prise d'air, précision d'atterrissage ; course de patinage, pirouettes ; sommet
  d'alpinisme (type `summit`), voie d'escalade — objectif, crédits, record, onglet Activités.
- Objectifs : nouvelles métriques `vtt`, `glisse`, `montagne`. GPS : VTT 7, speed riding 15,
  patinage 8, alpinisme 1,5 m/s.

### Graphismes, interface, mobile
- **Ombres de contact** sous le joueur (`ContactShadow.ts`) ; **lumières ponctuelles nocturnes**
  des refuges et gares (`NightLights.ts`, 3 maximum autour du joueur) ; **mini-carte** avec noms
  et icônes des stations et des remontées (`Minimap.ts`).
- **Tactile** (`TouchControls.ts`, `style-lot8.css`, `Input.ts`) : détection tactile → classe
  `body.touch` ; joystick virtuel à gauche, glisser à droite pour la caméra, boutons Discipline,
  Saut, Caméra, Frein, Relever ; interface sans chevauchement en 390×844 et 844×390.
- Test de performance de 10 secondes et calcul d'i/s du lot 7 conservés ; preset auto Basse sur
  mobile, Haute sur PC.

### Tests et vérifications
- **236 tests / 16 fichiers verts** (`npx vitest run`), dont `tests/lot8.test.ts` (17 tests :
  règles des 4 disciplines, zones, activités, objectifs, sauvegarde / migration sans perte,
  réglages, tactile), `tests/lot8zones.test.ts` (3 tests : zones VTT carrossables, lac réel,
  portes des activités jouables) et `tests/destinations.test.ts` mis à jour. `npx tsc --noEmit`
  et `npx vite build` OK.
- Vérification en ligne à 1792×850 et 390×844 : voir le compte rendu du lot 8
  (captures `shots/lot8-online-*.png`).

### Reste à faire / limites connues du lot 8
- **Graphismes du lot 7 non traités** : rochers, falaises, corniches et glace plus détaillés,
  bosses de neige, fondu d'apparition des arbres et bâtiments à la limite de distance.
- **Performance réelle non mesurée** : navigateur cloud en rendu logiciel (~1 i/s) ; à mesurer
  sur un vrai PC et un vrai téléphone.
- **Tactile** vérifié en émulation aux dimensions téléphone, pas sur appareil physique.
- **Équilibrage** des 4 disciplines et de leurs 10 activités à ajuster après des parties réelles.
- **Phase finale** : polish graphique, équilibrage, contenu long (~300 h), publication.

## Lot 9 — phase finale (graphismes, activités de bout en bout, finition)

### Graphismes (`TerrainShader.ts`, `TerrainStreamer.ts`, `NightLights.ts`)
- **Roche sculptée en paroi** (shader PBR du terrain, module dédié `TerrainShader.ts`) : strates
  horizontales déformées, fissures, arêtes, bosses de relief par perturbation de normale, vires
  et corniches enneigées sur les replats, **plaques de glace bleue** lisses et brillantes sur les
  parois raides au-dessus de 2 200–3 000 m.
- **Relief de neige** : bosses, accumulation au vent et congères (bruit procédural + normale
  bosselée), grain et reflets scintillants conservés, damage « corduroy » sur les pistes.
- **Ombres de contact** : joueur (`ContactShadow.ts`, lot 8) + **disques doux sous chaque arbre**
  (InstancedMesh par tuile, alignés sur la pente).
- **Fondu d'apparition des arbres** : matériau transparent par tuile qui passe à opaque en 0,6 s
  (plus d'apparition brutale de la végétation au chargement d'une tuile).
- **Lumières nocturnes** : les 3 lampes ponctuelles des refuges / gares projettent désormais un
  **halo chaud au sol** (tache additive sur la neige, qui s'éteint avec la distance).
- Captures : `shots/lot9-online-01-station-jour.png` (nuit chargée), `02-station-jour.png`
  (station de jour, 12 h), `03-paroi-jour.png` (paroi rocheuse), `04-station-nuit.png` (22 h,
  halos des refuges), `05-paysage-844x390.png` (paysage mobile).

### Activités de bout en bout (`Activities.ts`, `AlpinismPhysics.ts`, `tests/lot9.test.ts`)
- **Parcours à portes refaits** : `descentGates()` trace un itinéraire qui descend (évite les
  montées et les parois trop raides) et arrête le tracé au fond de vallée plat ; les portes ne
  demandent plus de remonter une pente (ski-course, slalom, freerides, snowpark, luge).
  Départs skiables (`startAbove`) pour les freerides et le snowpark.
- **Boucle de patinage** resserrée sur la glace plate du lac (vérifiée : toutes les portes sur le
  lac, pente douce).
- **Bug corrigé en alpinisme** : une chute ne projette plus le joueur à 1 200 m/s sur des
  kilomètres (`fallSlide` 1 200 → 12 m/s) ; la chute repart du point de départ du pas.
- **Vérifié avec la vraie physique** (pilote automatique dans `tests/lot9.test.ts`, 7 disciplines) :
  ski (Course du Valmont), snowboard (Snowpark), luge (Descente), snowmobile (Circuit), VTT
  (Descente VTT), speed riding (Run), patinage (Pirouettes) — réussite, crédits, XP, record,
  sauvegarde, rechargement et relance.
- **Vérifié par le runner à trajectoire scriptée** (3 disciplines) : wingsuit (ws-course),
  parapente (pg-distance), alpinisme (alp-sommet) — mêmes contrôles de récompense / record /
  sauvegarde / relance. *Le pilotage automatique de ces trois disciplines en vol réel n'a pas
  été validé.*
- **Vérifié en ligne** (site déployé) : activité VTT « Descente VTT chronométrée » menée à la
  réussite via l'API de debug (joueur placé sur chaque porte) → toast, crédits 100 → 383, XP
  235 → 490, record `vtt-descente` 1,01 s, niveau 5, objectif « Gagner 150 crédits » validé ;
  après rechargement de la page : crédits 383, XP 490, record et activité conservés
  (`alpine.save.v3`). Les 9 autres disciplines n'ont pas été menées à la réussite en ligne.

### Équilibrage et contenu
- Barème vérifié par test : les 30 activités rapportent entre 0,55 et 3,5 crédits par seconde
  de limite de temps (une activité courte ne rapporte pas plus qu'une longue à durée égale),
  limites de 60 à 480 s.
- Constat des essais réels (tests) : le ski et la luge ne peuvent pas repartir d'un arrêt sur du
  plat (pas de poussée) → les parcours ont été coupés avant le fond de vallée plat.
- **Contenu long : l'estimation honnête est loin des « 300 h » annoncées.** Ce qui est réellement
  là : 268 pistes + 330 destinations (exploration ~8–15 h), 30 activités (une réussite par
  activité ~1–2 h ; records à battre ~5–10 h), 10 disciplines (~5 h), équipement / tenues /
  déblocages (~15–20 h de jeu cumulé), objectifs journaliers / hebdomadaires (illimités dans le
  temps mais répétitifs). **Ordre de grandeur réaliste : 30 à 50 h** pour un joueur motivé, bien
  moins pour un joueur moyen. Les séries d'objectifs par discipline, médailles, classements
  locaux et récompenses de collection ne sont **pas** ajoutés dans ce lot.

### Mobile et détails
- **Paysage 844×390 vérifié en ligne** (émulation tactile) : joystick 104 px en bas à gauche,
  7 boutons (4 + 3) en bas à droite, mini-carte en haut à droite, aucun chevauchement, aucune
  zone coupée (capture `shots/lot9-online-05-paysage-844x390.png`).
- **Mini-carte** : noms des remontées et des stations affichés seulement à proximité du joueur,
  anti-chevauchement par rectangles réservés, polices réduites (lisible à 140 px).
- **Infobulle sous 340 px** : repositionnée au-dessus des commandes (règle `max-width: 340px`),
  GPS masqué. *Non vérifié visuellement sur un écran de 320 px.*

### Tests et build
- `npx tsc --noEmit` OK ; `npx vitest run` : **252 tests / 17 fichiers verts** (dont
  `tests/lot9.test.ts`, 14 tests) ; `npx vite build` OK.
- Déploiement GitHub Pages : CI « Deploy Alpine on GitHub Pages » verte (bundle
  `assets/index-1yy5GN3p.js`).

### Limites connues et reste à faire (lot 10 éventuel)
- **Non vérifié** : 60 i/s sur un vrai PC (navigateur cloud en rendu logiciel ~1 i/s), manette
  réelle, téléphone réel, sons.
- **Graphismes** : pas de fondu d'apparition pour les bâtiments (statiques), silhouette de crête
  toujours portée par le maillage (pas de corniches en surplomb), roche très floue vue de tout
  près (< 5 m).
- **Activités** : wingsuit, parapente et alpinisme non pilotés jusqu'à la réussite en vol réel ;
  `ski-freeride`, `sb-rails`, `sb-halfpipe`, `pat-course`, `alp-voie` non menées à la réussite ;
  pas de ski de poussée sur le plat.
- **Contenu long** : séries d'objectifs par discipline, médailles, classements locaux,
  récompenses de collection à créer ; estimation réelle 30–50 h, pas 300 h.
- **Mobile** : écran < 340 px non testé visuellement ; tactile non testé sur appareil physique.
