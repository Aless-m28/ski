# ALPINE — Dent de Valmont

Jeu 3D open world dans le navigateur, gratuit et sans installation (PC et mobile).
Ce dépôt contient le **Lot 3** d'Alpine v2 : ski, snowboard et luge du Lot 2, enrichis de 6 nouvelles disciplines, de zones dédiées, de 21 défis chronométrés, de contenu long, d'un vrai mixage audio et d'écrans de fin soignés.

**Jouer :** https://aless-m28.github.io/ski/

![ALPINE — menu du jeu, massif de la Dent de Valmont](docs/hero.jpg)

| En jeu — wingsuit sur la Falaise de l’Aigle | Mobile (390×844) — fin de défi |
| --- | --- |
| ![Course de wingsuit au-dessus de la vallée](docs/gameplay.jpg) | <img src="docs/mobile.jpg" alt="Écran de fin de défi sur mobile" width="260" /> |

Les captures `docs/` datent de la version Lot 3 (menu, wingsuit, fin de défi mobile). Les captures de travail sont dans `shots/` (hors dépôt).

## Le Lot 3 en bref

### 9 disciplines, 9 équipements visibles

| Discipline | Équipement visible | Physique | Où la pratiquer |
| --- | --- | --- | --- |
| Ski alpin | skis, bâtons | modèle de ski du Lot 1, inchangé | partout sur la neige |
| Snowboard | planche large | virages plus amples, meilleur flottement, sauts et 360° | partout sur la neige |
| Luge | luge | très rapide en ligne droite, frein puissant, virages glissés | partout sur la neige |
| Wingsuit | combinaison à membranes, casque | plongée (avant) pour accélérer, frein pour freiner, atterrissage à arrondir dans la cible | Falaise de l’Aigle |
| Parapente | voile, suspentes, sellette | voile lente, frein = taux de chute, thermiques ascendants, spirale au-dessus de la cible | Décollage du Belvédère |
| Motoneige | châssis, chenille, 2 skis, guidon | accélération franche, frein puissant, braquage large | Circuit des Bergers |
| VTT | cadre, 2 roues, guidon | pédalage, freins mordants, trajectoires précises | Sentier des Arolles |
| Patinage sur glace | patins à lames | longues glissades, poussées, arrêt hockey, bord du lac | Lac Gelé de Valmont |
| Alpinisme / escalade | sac, piolet, corde, casque | grimpe sur 16 prises, alternance gauche/droite, endurance à gérer | Voie des Cristaux |

- Changement instantané avec `T` (ou bouton tactile SPORT, ou boutons de la pause). Hors de sa zone, la discipline spéciale n’est pas activée : un message discret indique la zone dédiée et la carte (`M`).
- Ski, snowboard et luge restent inchangés et disponibles partout.
- Chaque spécialité a sa tenue / son matériel visible (rig 3D) et sa physique propre dans `src/game/sports.ts`.

### 7 zones dédiées, sur la carte et par téléportation

Toutes les zones ont un calque **Zones 7** sur la carte (`M`), avec leur emprise, leurs tracés (anneaux, thermiques, circuit, sentier, lac, paroi, snowpark), une recherche par nom et un bouton **Se téléporter** :

1. **Falaise de l’Aigle** (`wingsuit-falaise`) : passerelle de décollage à l’ouest, 5 anneaux au-dessus de la vallée, cible d’atterrissage en bas.
2. **Décollage du Belvédère** (`parapente-belvedere`) : rampe à l’est, 5 anneaux, 2 courants ascendants visibles, cible de pose près des Cristaux.
3. **Circuit des Bergers** (`circuit-snowmobile`) : boucle de 8 portiques au-dessus de Valmont + slalom de 6 balises.
4. **Sentier des Arolles** (`vtt-sentier`) : 6 checkpoints et 4 modules de rails en forêt.
5. **Lac Gelé de Valmont** (`lac-glace`) : plaque de glace au fond de la vallée, anneau de 8 plots et slalom de 6 plots.
6. **Voie des Cristaux** (`voie-cristaux`) : paroi rocheuse de 46 m équipée de 16 prises colorées, corde et relais.
7. **Snowpark des Arolles** (`snowpark-arolles`) : halfpipe et modules pour le freestyle en snowboard.

### 21 activités chronométrées, médailles et records

Chaque activité a un objectif, un chrono, une récompense (XP + crédits), un record local et 3 seuils de médaille (bronze, argent, or). Elles se lancent depuis **Profil & défis → Activités & défis → Lancer** (le jeu téléporte dans la zone, met la bonne discipline et démarre le défi).

- **Ski alpin** : Descente du Chamois, Slalom du Chamois (6 portes sur la Combe), Vitesse sur la Combe (72 km/h minimum).
- **Snowboard** : Descente en snowboard, Freestyle au snowpark (2 figures), Halfpipe des Arolles (3 figures).
- **Luge** : Luge lancée, Slalom en luge (6 portes), Luge à toute allure (82 km/h minimum).
- **Wingsuit** : Course de wingsuit (5 anneaux + atterrissage), Atterrissage de précision (cible au centre).
- **Parapente** : Vol des anneaux (5 anneaux + pose), Pose au mille-feuille (cible au centre).
- **Motoneige** : Deux tours au circuit, Slalom motoneige (6 balises).
- **VTT** : Descente VTT des Arolles (6 checkpoints), Rails et modules VTT (4 rails).
- **Patinage** : Anneau de vitesse (2 tours), Slalom sur glace (6 plots).
- **Alpinisme** : Voie des Cristaux (16 prises), Ascension express (16 prises en moins de 70 s).

Les défis de vitesse se terminent à l’arrivée de la Combe ou au bout du temps imparti ; la médaille dépend de la vitesse maximale atteinte. Un écran de fin de défi affiche réussite ou échec, chrono ou score, médaille, record, rang local, séries et récompenses. Les activités échouées ne sont pas enregistrées et se rejouent en un clic.

### Contenu long — et sa durée réelle

- **Séries d’objectifs** : 3 objectifs par discipline (réussir une activité, décrocher l’argent, décrocher l’or), soit **27 objectifs** récompensés en XP et crédits.
- **Classements locaux** : pour chaque activité, un classement hors ligne avec 5 rivaux fictifs (club de Valmont) et votre meilleur résultat, consultable dans le profil. Aucun serveur, aucun autre joueur réel.
- **Chronos par piste** : records des 260 pistes, temps, vitesse max, chutes.
- **Exploration par massif** : suivi des pistes et sommets découverts dans les 3 secteurs (Valmont, Les Arolles, Les Cristaux).
- **Récompenses de collection** : 10 jalons (25 / 75 / 150 / 260 pistes, 13 remontées, 4 sommets, 3 stations, 7 zones, 10 et 21 médailles).
- **Défis quotidiens & déblocages** conservés du Lot 2 (12 défis, 4 cosmétiques).

**Durée de jeu réelle, sans exagérer :**

| Objectif | Temps indicatif pour un joueur moyen |
| --- | --- |
| Tester les 21 activités une fois (sans viser l’or) | **45 min à 1 h 30** |
| Décrocher les 21 médailles d’or | **2 à 4 h** |
| Collection complète (260 pistes, 13 remontées, 4 sommets, 3 stations, 7 zones, 21 médailles) | **6 à 12 h** |

Une activité dure 1 à 3 min, une descente 1 à 2 min. Il n’y a pas de contenu artificiel ni de récompense à l’infini : la durée vient des 260 pistes, des 21 activités et des records à battre.

### Son et mixage

- Musique et ambiances **procédurales Web Audio** (aucun fichier audio externe) : 4 thèmes de zone — station, piste, hors-piste, sommet — avec crossfade doux.
- Effets de glisse adaptés à la surface et à la discipline : neige (carres, poudreuse), glace (raclage métallique), sentier (crunch), roche/escalade (frottements), air (vent de vol).
- Bruitages : saut, atterrissage, chute, figure, anneau, porte, prise d’escalade, fin de défi réussie ou échouée.
- **Mixage dans les réglages** : 4 curseurs — volume général, musique, ambiances, effets — sauvegardés avec le profil.

### Carte, lisibilité et finitions

- La carte remplit tout son cadre en largeur, avec fond topographique (relief ombré + courbes de niveau), zoom molette / pincement / boutons `+`, `−`, recentrer, et glisser-déposer.
- **Niveau de détail** : au dézoom, seules les pistes majeures (42 max : signature, Combe du Chamois, noires, jaunes puis rouges) sont tracées ; les 260 pistes apparaissent en zoom rapproché.
- **Libellés** : placement en espace écran avec détection de collision ; les noms qui se chevauchent sont décalés ou masqués.
- Écrans de fin de piste et de défi refaits (médailles, tags, récompenses, animations), transitions douces, textes et polices harmonisés ; vérifié sans débordement horizontal en 320 px, 390×844 et 844×390.

## Commandes

| Action | Clavier | Manette | Tactile |
| --- | --- | --- | --- |
| S’élancer / accélérer (ou plonger en vol) | Z / W / ↑ | Stick haut | Joystick vers le haut |
| Freiner (ou tirer la voile / se reposer en escalade) | S / ↓ | Stick bas | Joystick vers le bas |
| Diriger | Q / A / ← et D / → | Stick gauche, croix | Joystick gauche / droite |
| Sauter | Espace | A | Bouton SAUT |
| Se relever après une chute | Espace | A | Bouton RELEVER |
| Repli / retour au départ de la zone | R | X | Bouton REPLI |
| Changer de caméra | C | Y | Bouton caméra |
| Embarquer dans une remontée | E | — | Bouton MONTER |
| Changer de discipline | T | — | Bouton SPORT |
| Carte interactive (calque Zones) | M | — | Bouton carte |
| Pause | Échap / P | Start | Bouton pause |

Au menu, `Entrée` lance la descente. Dans l’écran de fin de piste ou de défi, `Entrée` relance. En escalade : incline à gauche ou à droite selon la prise demandée, pousse vers l’avant pour grimper, freine pour récupérer de l’endurance (si l’endurance tombe à zéro, deux prises sont perdues).

## Qualité graphique

Le jeu détecte les appareils mobiles / tactiles et choisit un preset adapté. Par URL :

- `?quality=high` : qualité maximale (PC).
- `?quality=medium` : qualité intermédiaire.
- `?quality=low` : qualité allégée pour les téléphones modestes (résolution réduite, relief et végétation simplifiés, sans MSAA ni post-traitement lourd).

Le paramètre d’URL est prioritaire sur le réglage enregistré et reste actif pendant la session. Changer de preset dans les réglages applique tout de suite la résolution, les ombres et le post-traitement ; le relief et la végétation complets sont rechargés au prochain démarrage.

## Stack

- [Three.js](https://threejs.org/) 0.171 + TypeScript strict + Vite 6.
- Physique, domaine, météo, disciplines, activités, progression et audio en modules purs / Web Audio, testés avec Vitest.
- Aucun asset 3D, texture ou son externe : tout est procédural et déterministe (graine fixe).
- Polices auto-hébergées : Barlow Condensed et Manrope (licence SIL OFL), dans `public/fonts`.

## Architecture

```text
src/
  main.ts                 Point d'entrée, branchement UI ↔ jeu
  style.css               Interface du Lot 1
  lot2.css                Styles du Lot 2 (carte, panneaux, HUD enrichi, mobile paysage)
  map.css                 Styles de la carte réécrite (cadre plein, zoom, calque Zones)
  lot3.css                Styles du Lot 3 (défis, fin de défi, profil enrichi, réglages son, responsive)
  game/
    terrain.ts            Relief et piste signature Combe du Chamois (fonctions pures)
    domain.ts             Domaine complet : 260 pistes, 13 remontées, 3 stations, 4 sommets
    weather.ts            Météo, heure de jeu, cycle jour/nuit, effets sur la glisse
    disciplines.ts        9 disciplines : réglages, équipement, zone dédiée
    sports.ts             Physique des 6 disciplines spéciales (vol, véhicules, glace, escalade)
    activities.ts         7 zones, 21 activités, médailles, séries, classements locaux, jalons, durée estimée
    courses.ts            Portes du slalom de la Combe
    progression.ts        XP, niveaux, crédits, défis, collection, records, activités, sauvegarde
    physics.ts            Modèle de ski (SkiPhysics, états, événements, conditions)
    input.ts              Clavier, joystick tactile, manette
    colliders.ts          Grille de collisions arbres / rochers / structures
    layout.ts             Implantation du Lot 1
    minimap.ts            Projection monde → mini-carte
    format.ts             Formatage HUD
    Game.ts               Boucle de jeu, domaine, remontées, zones, activités, audio, progression
  render/
    textures.ts           Textures procédurales (neige, environnement PBR)
    sky.ts                Ciel atmosphérique, soleil, lune, cycle jour/nuit
    weatherFx.ts          Particules de neige, vent, brouillard, éclairs de tempête
    terrainMesh.ts        Maillage du massif jouable + chaînes lointaines
    vegetation.ts         Sapins et rochers instanciés (densité selon le preset)
    domainScene.ts        Pistes, balisage, filets, panneaux, gares, villages, refuges, damageuses
    sportZones.ts         Rendu des 7 zones : passerelles, anneaux, thermiques, cibles, portiques, lac, paroi, snowpark
    resort.ts             Éléments du Lot 1
    skierRig.ts           Skieur, snowboard, luge + wingsuit, voile, motoneige, VTT, patins, alpinisme
    powder.ts             Gerbes de poudreuse (particules)
    camera.ts             Caméras de jeu et caméra cinématique du menu
    postfx.ts             Bloom, étalonnage, vignette, grain
  audio/audio.ts          Moteur audio procédural : musiques/ambiances par zone, glisse par surface, mixage
  ui/
    ui.ts                 Liaison DOM, HUD, bandeau d'activité, profils, fin de défi, réglages
    map.ts                Carte interactive : cadre plein, LOD, libellés anti-collision, calque Zones
tests/                    Tests Vitest (physique, sports, terrain, entrées, HUD, domaine, météo, progression, disciplines, activités)
```

## Physique

Simulation à pas fixe (1/120 s), indépendante du rendu.

- **Ski, snowboard, luge** : gravité projetée sur le plan tangent, carving, traînée, freinage, poudreuse hors-piste, saut, 360°, chutes, relevé, repli. Le ski alpin du Lot 1 est conservé à l’identique ; météo et disciplines appliquent des multiplicateurs.
- **Wingsuit** : vitesse et pente de vol (plongée / finesse / frein), virage à taux limité, alignement progressif de la vitesse, fenêtre d’atterrissage avec contrôle de la vitesse verticale (arrondi) et de la vitesse horizontale.
- **Parapente** : voile lente, frein qui ralentit et augmente le taux de chute, virage appuyé + frein = spirale (désactivée près du sol), courants ascendants cylindriques, arrondi à l’atterrissage.
- **Motoneige, VTT, patinage** : accélération, freinage, adhérence latérale par discipline, pente du terrain, rayon de braquage dépendant de la vitesse ; le lac gelé est un disque avec glissade le long du bord ; le patinage ajoute des poussées périodiques et un arrêt hockey.
- **Alpinisme** : progression sur 16 prises avec alternance de côté, endurance qui baisse en grimpant et remonte au repos ; épuisement = deux prises perdues ; arrivée au sommet de la voie.

Les réglages sont regroupés dans `src/game/physics.ts`, `src/game/disciplines.ts`, `src/game/sports.ts`, `src/game/activities.ts` et `src/game/weather.ts`.

## Développement

Prérequis : Node.js 20+ (Node 22 utilisé en CI).

```bash
npm ci
npm run dev        # serveur local Vite
npm run typecheck  # vérification TypeScript stricte
npm test           # 76 tests Vitest
npm run build      # typecheck + build de production dans dist/
npm run preview    # prévisualiser le build
```

Le build utilise `base: './'` : le site fonctionne aussi bien à la racine qu’en sous-chemin GitHub Pages (`/ski/`).

## Tests automatisés

`npm test` exécute **76 tests** couvrant :

- **Lot 1** : terrain, physique (départ, accélération, carving, freinage, poudreuse, saut, 360°, chutes, relevé, arrivée, repli, descente complète sur la Combe du Chamois), entrées, HUD, mini-carte, implantation et collisions ;
- **domaine** : 260 pistes et répartition des difficultés, 13 remontées, 3 stations et 4 sommets, départs et arrivées valides, hubs et connexions ;
- **météo** : 5 météos, effets de glisse, cycle jour/nuit, heure de jeu, tempête ;
- **progression** : XP et niveaux, crédits, déblocages, défis, collection, records par piste, activités, médailles, séries, zones, jalons de collection, mixage audio, sauvegarde/chargement (dont migration douce d’anciennes sauvegardes) et réinitialisation ;
- **disciplines** : 9 disciplines, équipements, conservation du ski alpin et stabilité ski / snowboard / luge ;
- **sports** : pilotes automatiques qui mènent à la réussite le wingsuit (anneaux + atterrissage), le parapente (anneaux + thermique + pose), la motoneige (2 tours et slalom), le VTT (checkpoints et rails), le patinage (anneau et slalom) et l’alpinisme (16 prises + sommet) ; cohérence des 21 activités, seuils de médailles, séries et classements locaux.

La CI (`.github/workflows/deploy.yml`) lance `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, puis déploie `dist/` sur GitHub Pages à chaque push sur `main`.

## Limites du Lot 3 et suites

Ce qui reste perfectible ou volontairement simplifié :

- **Lancement des défis** : les activités se lancent depuis le profil (onglet « Activités & défis ») ou en se téléportant dans une zone sur la carte ; il n’y a pas de bouton « défi » directement dans le HUD.
- **Classements locaux** : 5 rivaux fictifs par activité, hors ligne. Pas de classement mondial ni de sauvegarde en ligne.
- **Snowpark** : le halfpipe et les kickers sont visuels (pas de collision dédiée) ; les figures se font avec le saut et la rotation du snowboard sur la pente du park.
- **Vol** : wingsuit et parapente sont simplifiés (pas de collisions avec les arbres ou les falaises en vol, pas de cordes ni de pilotage de voile détaillé) ; les thermiques sont des cylindres ascendants.
- **Escalade** : progression scénarisée sur les 16 prises (pas de grimpe libre ni de corde physique).
- **Préréglage graphique à chaud** : le relief et la végétation complets suivent le preset au rechargement ; les déblocages restent cosmétiques ; les remontées sont des trajets animés scénarisés.
- **Carte** : au dézoom, 42 pistes majeures sont tracées ; les 260 apparaissent en zoom rapproché. Les libellés en collision sont masqués plutôt qu’empilés.
- **Durée de vie** : les estimations 45 min–1 h 30 / 2–4 h / 6–12 h sont indicatives et dépendent du niveau du joueur ; rien n’est infini.
