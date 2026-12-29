# ALPINE — Dent de Valmont

Jeu 3D open world dans le navigateur, gratuit et sans installation (PC et mobile).
Ce dépôt contient le **Lot 8** d'Alpine v2 : ski, snowboard et luge du Lot 2, les 6 disciplines spéciales et les 7 zones du Lot 3, le Lot 4 (lancement direct depuis la carte, records locaux honnêtes, tactile complet, presets graphiques à chaud), les finitions du Lot 5 (parapente à thermiques porteurs et vent lisible, escalade à prises au choix et chutes réelles, coût graphique réduit et résolution adaptative), le Lot 6 (performance : fusion statique et instancing, zones sport paresseuses, LOD arbres/relief, un seul soleil, panneau de debug F3 / `?perf=1`) le Lot 7 (fin du parapente corrigée, caméra de vol crédible, vérification honnête des 6 activités en réussite et en échec) et le Lot 8 (vraie session tactile au doigt en 390×844 et 844×390, cibles ≥ 44 px, safe-area, carte et menu paysage corrigés, audio débloqué au premier toucher).

**Jouer :** https://aless-m28.github.io/ski/

## Le Lot 8 en bref

- **Session tactile réelle au doigt** (événements `pointerdown` / `touchstart` / `touchmove` / `touchend` uniquement, aucun appel interne ; état lu seulement pour observer) sur le **site déployé** en 390×844 et 844×390 : accueil, joystick (y compris glisser hors de sa zone et multi-touch avec SAUT au second doigt), SAUT, CAMÉRA, SPORT, REPLI, MONTER (Télésiège des Arolles, montée enclenchée), carte (recherche, sélection de zone, téléportation), lancement de l'activité **Anneau de vitesse** (patinage), 2 tours pilotés au doigt au joystick jusqu'à l'écran de fin (25,0 s médaille d'or en 390×844 ; 27,0 s médaille d'or en 844×390), **Retour à l'accueil** au doigt, puis relance. 0 erreur console pendant toute la session.
- **Son et réglages au doigt** : AudioContext `running` créé au premier toucher (y compris depuis Réglages) ; aucun AudioContext créé tant que le son est coupé ; muet persistant après rechargement (`alpine.valmont.sound`, classe `sound-off`, libellés « Activer le son ») puis réactivation au doigt ; volume musique glissé au doigt 55 → 25 → 55 % et 35 % retrouvé après rechargement ; sensibilité 1,00 → 1,30× ; bascule joystick à droite (joystick déplacé de x 15 à x 249 px) ; tous les réglages sont tactiles, aucun ne demande la souris.
- **Bugs trouvés et corrigés** :
  - **Audio non démarré au premier toucher** quand on ouvrait les Réglages (aucun AudioContext) → déblocage au premier `pointerdown` / `touchstart` / `touchend` / `keydown` en capture dans `Game.init()` (retiré dans `dispose()`), et `AudioEngine.start()` ne démarre rien si le son est coupé.
  - **Menu paysage recouvert** : avec la barre home (safe-b 21 px), le bouton « Commencer la descente », en position absolue, recouvrait « Profil & défis » et « Réglages » et le premier tap ne démarrait pas → bouton et « Commandes » remis dans le flux sous les liens. Le toast paysage recouvrait le bouton MONTER → toast remonté au-dessus de l'invite.
  - **Cibles trop petites** : HUD 38 px, liens de menu 38–39 px, croix et boutons de pause 30–42 px, curseurs 16 px, boutons de carte 26–40 px, boutons paysage 26–40 px, pastille MONTER 38 px → toutes portées à ≥ 44 px ; `#map-search` à 16 px pour empêcher le zoom iOS au focus.
  - **Carte portrait** : « Se téléporter » était coupé sous le panneau et demandait un scroll → panneau agrandi et actions collantes ; « Lancer l'activité » et « Se téléporter » sont visibles et tactiles sans scroll. En 320×568 : zoom de la carte en ligne, sélecteur d'activité à 44 px, aucun débordement (document 320×568, aucun contrôle < 44 px).
  - **Safe-area** : marges `--safe-t/-b/-l/-r` sur les overlays, le HUD, le joystick, les boutons tactiles, le menu et la carte ; la croix de fermeture des panneaux Réglages et Profil reste collante et visible pendant le défilement (elle sortait de l'écran).
- **Tests et build** : `npx tsc --noEmit` vert, **80 tests Vitest** et `npm run build` verts. Assets du Lot 8 : `index-CglpC2n4.js` 908,32 kB (258,00 kB gzip) et `index-og7AqhN8.css` 76,03 kB (15,41 kB gzip). Captures de la session (hors dépôt) : `shots/lot8-final-*.png`, `shots/lot8-v2-*.png`, `shots/lot8-avant-*.png`.

## Le Lot 7 en bref

- **Fin du parapente corrigée** : cause reproduite sur le site déployé : les 5 anneaux passés, l'autopilote arrivait en spirale à ~-5,9 m/s ; la fenêtre d'atterrissage s'ouvrait à 3 m au-dessus du pad alors que la tolérance d'impact était `5,2 m/s` (impact mesuré 5,44 m/s, pourtant à 12 m du centre d'une cible de rayon 28 m) → `crash` et « Chute à l'atterrissage ». Correctif dans `src/game/sports.ts` : effet de sol au frein sous 16 m (la ressource réduit le taux de chute cible de 1,2 m/s au maximum) et tolérance propre au parapente `impact > 6,6 m/s || speed > 16 m/s` ; hors cible, le contact reste un crash. `parapente-rings` et `parapente-landing` (même mécanique de pose) sont rejoués en réussite sur le déployé : 5/5 anneaux, pose à 54 % (12 m du centre), **01:52.5**, médaille d'argent, record local ; l'échec hors cible affiche toujours « Chute à l'atterrissage ».
- **Vol plus crédible** : la caméra reçoit l'état de vol (`FlightFeel` : braquage, thermique, variomètre, vent) ; roulis dans les virages (jusqu'à ~12° mesurés), pompage/buffet dans les thermiques et rafales, léger bob vertical, et champ de vision lié au variomètre (64–67° mesurés sur le parcours). Le chip HUD vent/thermique reste inchangé, et le panneau F3 continue d'afficher uniquement les i/s mesurées.
- **Vérification déployée (390×844 bas et 1792×850 élevé, 0 erreur console)** : les 6 activités atteignent leur écran de fin en réussite et en échec — VTT `vtt-descente` 37,7 s or / temps écoulé ; alpinisme `alpinisme-voie` 29,3 s or / chute de la paroi ; patinage `iceskate-speed` 24,8 s or, 2 tours / temps écoulé ; motoneige `snowmobile-circuit` 47,5 s or, 2 tours / temps écoulé ; parapente `parapente-rings` 01:52.5 argent, 54 % / chute à l'atterrissage hors cible ; wingsuit `wingsuit-race` 01:05.6 argent / chute à l'atterrissage. `parapente-landing` vérifié en bonus : réussite bronze 54 % et échec 0 %. Captures : `shots/lot7-fin-*-390.png`, `shots/lot7-fin-*-1792.png`, `shots/lot7-echec-*.png` (hors dépôt).
- **Tests et build** : `npx tsc --noEmit` vert, **80 tests Vitest** (dont le test parapente étendu : cas réel 5 anneaux + arrivée en spirale → `landed` avec précision > 0,45 ; contact hors cible → `crashed`) et `npm run build` vert. Assets du Lot 7 : `index-DZwS-78k.js` 907,67 kB (257,88 kB gzip) et `index-Cjxwrck-.css` 72,42 kB (14,76 kB gzip).

## Le Lot 6 en bref

- **Appels de dessin divisés par ~8** : fusion statique par matériau (`src/render/optimize.ts` : `BufferGeometryUtils.mergeGeometries` + couleurs de sommets), instancing (`InstancedMesh`) pour les sapins et rochers (2 niveaux de détail), le balisage, les filets, les portiques, les gares et pylônes, les cabines et véhicules de remontée, les dameuses, les drapeaux, les prises et les modules du snowpark. Le skieur est fusionné par groupes rigides ; ses 12 matériaux recolorés à l'exécution restent séparés pour que les cosmétiques fonctionnent. Les ombres portées sont limitées aux gros volumes ; sur téléphone (largeur < 600 px), seuls le skieur et les arbres projettent une ombre.

  | Mesure déployée (navigateur cloud, WebGL logiciel) | Avant (Lot 5) | Après (Lot 6) |
  | --- | --- | --- |
  | 1792×850, preset élevé, menu | 1 667 appels / 584 k triangles | **193 appels / 267 k triangles** |
  | 1792×850, preset élevé, 7 zones actives | — | **152 à 208 appels / 211 à 275 k triangles** |
  | 1792×850, preset bas, menu / 3 activités | 1 735 appels / 399 k triangles (1280×720, menu) | **151 / 162 k** · **151 à 169 / 140 à 141 k** |
  | 390×844, preset bas, menu / 7 zones | — | **141 / 160 k** · **104 à 159 / 137 à 165 k** |
  | 390×844, presets moyen et élevé, menu / 3 activités | — | **168 / 242 k** · **157 à 193 / 189 à 195 k** |

  Tous les presets et toutes les zones mesurées restent sous les cibles : moins de 300 appels en 1792×850, moins de 200 en 390×844. Les tailles mesurées sont celles du build Lot 6 : `index-D_iKiBtR.js` 907,05 kB (257,68 kB gzip) et `index-Cjxwrck-.css` 72,42 kB (14,76 kB gzip).
- **Chargement paresseux et LOD** : chaque zone sport a un constructeur enregistré et ne construit sa géométrie qu'à l'approche (190 m en élevé/moyen, 145 m en bas), à la téléportation par la carte ou au lancement d'une activité ; elle n'est dessinée qu'à 225 m (175 m en bas). `builtCount()` est affiché dans le panneau (1 zone au menu, 2 à 6 après les activités mesurées, soit uniquement les zones visitées). Les arbres ont 2 niveaux de détail par variante (près à haute résolution < 110 m / 75 m, loin simplifié < 430 m / 300 m, puis masqués) ; les rochers disparaissent au-delà de 360 m / 260 m ; le relief est découpé en 4 morceaux (grille 2×2) qui basculent entre maillage haute et basse résolution selon la distance (170 m / 130 m) ; les chaînes lointaines sont fusionnées en un seul maillage. Les sphères englobantes sont recalculées après fusion pour que le frustum culling de Three.js travaille.
- **Matériaux et lumières** : un seul soleil directionnel + une lumière hémisphérique, aucune lumière ponctuelle ; ombres PCF désactivées en bas, 1024 en moyen, 1536 en élevé (portée 74 / 86 m). Les panneaux `MeshBasic`, les véhicules, les drapeaux et les poteaux ne projettent plus d'ombre ; sur téléphone les bâtiments et remontées gardent leur modelé par le soleil et l'hémisphérique sans passe d'ombre. Vérifié en captures : aucun objet noir ou plat, les zones fusionnées gardent leurs couleurs et leurs volumes.
- **Panneau de debug** : touche `F3` (bascule) ou paramètre `?perf=1` (sans `?debug=1`). Il affiche en direct images/s, temps d'image (ms), appels de dessin, triangles, mémoire géométrie, mémoire textures, résolution interne, preset et nombre de zones sport construites.
- **Démarrage à froid** (contexte navigateur vierge, cache vide, navigateur cloud logiciel) :

  | Format / preset | Jusqu'au menu (mur) | Construction du monde (`boot.menu`) | 1re image |
  | --- | --- | --- | --- |
  | 390×844 bas | 2,64 s | 2,36 s | 1,38 s |
  | 390×844 moyen | 3,22 s | 3,02 s | 1,47 s |
  | 390×844 élevé | 3,26 s | 3,10 s | 1,48 s |
  | 1792×850 bas | 3,15 s | 2,99 s | 1,49 s |
  | 1792×850 moyen | 4,46 s | 4,25 s | 1,65 s |
  | 1792×850 élevé | 4,90 s | 4,73 s | 1,97 s |

  Détail de `boot.menu` en 390×844 bas : moteur 0,18 s, relief 0,38 s, végétation 0,41 s, domaine Valmont 0,54 s, domaine 0,63 s, skieur 0,73 s, 1re image 1,38 s, menu 2,36 s (repères cumulés). En 1792×850 élevé : relief 0,63 s, domaine complet 0,91 s, skieur 1,01 s, 1re image 1,97 s, menu 4,73 s. Le détail des étapes est dans `bootTimings` (exposé avec `?debug=1`).
- **Images par seconde réelles (navigateur cloud, WebGL logiciel sans GPU)** : 4 s de `requestAnimationFrame` en jeu, panneau F3 cohérent :

  | Format | Bas | Moyen | Élevé |
  | --- | --- | --- | --- |
  | 1792×850 | 2,48 i/s | 1,22 i/s | 1,03 i/s |
  | 390×844 | 9,37 i/s | 4,63 i/s | 4,10 i/s |

  Comme au Lot 5, ce navigateur cloud rend en WebGL logiciel (aucun GPU) : ces chiffres ne sont pas ceux d'un téléphone ou d'un PC réel, et aucune mesure à 60 i/s sur GPU réel n'a pu être faite dans ce chat. La résolution adaptative abaisse encore l'échelle interne si moins de 48 i/s (visible par exemple en 390×844 bas : 249×540 en jeu).
- **Non-régression vérifiée sur le site déployé** : 9 disciplines, 7 zones (calque « Zones 7 », recherche et téléportation : 7 zones trouvées ; la téléportation vers le Belvédère construit la 2e zone), 21 activités (9 groupes, 21 boutons), carte (calques 260 pistes / 13 remontées / 7 stations et sommets / 7 zones), tactile en 390×844 (joystick fait avancer le skieur à 6,7 km/h, SAUT déclenche un vol de 0,44 s, CAMÉRA et SPORT changent d'état, REPLI relance), et 5 activités rejouées jusqu'à l'écran de fin : VTT 37,7 s (or), alpinisme 29,3 s (or), patinage 24,9 s (2 tours), motoneige 47,7 s (2 tours), parapente (5/5 anneaux puis chute à l'atterrissage, échec affiché). 0 erreur console.

## Le Lot 5 en bref

- **Parapente moins simplifié** : le vent de zone (2,3 m/s d'ouest, renforcé par rafales et l'altitude) dérive réellement la trajectoire et s'affiche dans un chip HUD dédié (`VENT xx km/h`, flèche relative au cap, ou `THERMIQUE ▲/▼ +x,x m/s`) ; les deux thermiques portent au cœur (jusqu'à +5,5 m/s, zone porteuse élargie) et se lisent dans le monde par des traînées de vent animées ; la voile répond avec inertie (virage à plat, spirale frein + inclinaison, barre +2 m/s, frein −3,6 m/s, arrondi à l'atterrissage).
- **Escalade jouable, plus une scène animée** : chaque rangée propose deux prises visibles (sûre ou rapide, plus dorée), ciblées par des anneaux bleu/or ; le joueur choisit le côté au joystick et grimpe avec avant. La prise rapide monte ~25 % plus vite mais consomme ~60 % plus d'endurance. Une main à vide fait glisser et tomber de 4,2 m, amorti par la corde (deux prises perdues) ; endurance à zéro = chute jusqu'au sol et échec « Chute de la paroi ».
- **Graphismes et performance** : MSAA HalfFloat supprimé, bloom et ombres allégés (PCF, 1024/1536), maillage et forêts resserrés, échelle de rendu interne par preset (0,80 / 0,90 / 1,00) et résolution adaptative en jeu (baisse jusqu'à 0,55 si moins de 48 i/s, remonte si plus de 57 i/s). Presets bas, moyen et élevé distincts et nets.
- **HUD de zone et finitions** : chip vent/thermique, chrono et invites longs vérifiés à 320 px sans texte tronqué ; le toast ne recouvre plus la carte d'activité ni l'invite ; badge hors-piste masqué sur 320 px.
- **Vérification sur le site déployé** : 8 activités (ski, snowboard, luge, parapente, motoneige, VTT, patinage, alpinisme) menées jusqu'à l'écran de fin en réussite et en échec, boutons tactiles testés au pointeur en 390×844, presets low/medium/high capturés au même point de vue, 0 erreur console. Détails et chiffres dans le rapport du lot.

## Le Lot 4 en bref

- **5 disciplines spéciales peaufinées** : parapente, motoneige, VTT, patinage sur lac gelé et alpinisme ont été rejouées et corrigées (physique, caméras dédiées, tenues, animations, clamps de sortie de zone, retour au ski). La voile de parapente est un arc continu à 18 cellules avec suspentes et freins ; le patineur pousse alternativement les jambes et les bras ; la corde d'escalade suit les 16 prises jusqu'au relais.
- **7 zones sport terminées** : plateforme de décollage du Belvédère et thermiques crédibles (particules en spirale, volutes montantes, oiseaux planeurs, fanion au sol — aucun cylindre), circuit motoneige damé et portiques orientés, sentier VTT en terre avec portiques et rails, lac gelé (texture de glace, liseré, berge de neige, portiques et plots), paroi d'escalade texturée avec prises, boulons, dégaines et corde, halfpipe et kickers du snowpark.
- **Snowpark jouable** : halfpipe à fond plat (profil partagé physique/rendu), 4 kickers dont 3 gros, décollage automatique sur la lèvre, figures 360° validées à l'atterrissage, activité « Freestyle au snowpark » terminable en enchaînant deux kickers.
- **Lancement direct** : sur la carte (`M`), une zone sport sélectionnée affiche un sélecteur d'activité, son objectif et un bouton **Lancer l'activité** (téléportation + discipline + chrono en un clic). Chaque départ possède un marqueur visible dans le monde (portique « DÉPART » ou balise totem).
- **Records locaux honnêtes** : les 5 rivaux fictifs ont été supprimés. Le profil et l'écran de fin n'affichent que vos records personnels enregistrés sur l'appareil, avec la mention explicite « Aucun classement en ligne ».
- **Tactile complet** : joystick, SAUT, REPLI, SPORT et CAMÉRA, vérifiés en 390×844, 844×390 et 320 px sans chevauchement ni débordement.
- **Qualité graphique immédiate** : chaque preset modifie tout de suite le relief, les ombres, le post-traitement, la météo, la résolution et la densité de végétation.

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

Chaque activité a un objectif, un chrono, une récompense (XP + crédits), un record local et 3 seuils de médaille (bronze, argent, or). Elles se lancent depuis **Profil & défis → Activités & défis → Lancer**, ou directement depuis la **carte (`M`)** : sélectionnez une zone sport, choisissez l'activité puis cliquez **Lancer l'activité** (le jeu ferme la carte, téléporte dans la zone, met la bonne discipline et démarre le défi).

- **Ski alpin** : Descente du Chamois, Slalom du Chamois (6 portes sur la Combe), Vitesse sur la Combe (72 km/h minimum).
- **Snowboard** : Descente en snowboard, Freestyle au snowpark (2 figures), Halfpipe des Arolles (3 figures).
- **Luge** : Luge lancée, Slalom en luge (6 portes), Luge à toute allure (82 km/h minimum).
- **Wingsuit** : Course de wingsuit (5 anneaux + atterrissage), Atterrissage de précision (cible au centre).
- **Parapente** : Vol des anneaux (5 anneaux + pose), Pose au mille-feuille (cible au centre).
- **Motoneige** : Deux tours au circuit, Slalom motoneige (6 balises).
- **VTT** : Descente VTT des Arolles (6 checkpoints), Rails et modules VTT (4 rails).
- **Patinage** : Anneau de vitesse (2 tours), Slalom sur glace (6 plots).
- **Alpinisme** : Voie des Cristaux (16 prises), Ascension express (16 prises en moins de 70 s).

Les défis de vitesse se terminent à l’arrivée de la Combe ou au bout du temps imparti ; la médaille dépend de la vitesse maximale atteinte. Un écran de fin de défi affiche réussite ou échec, chrono ou score, médaille, record local, séries et récompenses, avec les boutons **Refaire le défi** et **Continuer en libre**. Les activités échouées ne sont pas enregistrées et se rejouent en un clic.

### Contenu long — et sa durée réelle

- **Séries d’objectifs** : 3 objectifs par discipline (réussir une activité, décrocher l’argent, décrocher l’or), soit **27 objectifs** récompensés en XP et crédits.
- **Records locaux** : pour chaque activité, seul votre meilleur résultat enregistré sur cet appareil est affiché (« Vous »), dans le profil et sur l'écran de fin. Aucun rival fictif, aucun classement en ligne, aucun serveur : c'est écrit clairement à l'écran.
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
- **Niveau de détail** : au dézoom, seules les 52 pistes majeures (signature, Combe du Chamois, noires et jaunes) sont tracées ; les 260 pistes apparaissent en zoom rapproché.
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

Au menu, `Entrée` lance la descente. Dans l’écran de fin de piste ou de défi, `Entrée` relance. En escalade : incline à gauche, au centre ou à droite pour choisir la prise de la rangée (l'invite indique le côté sûr et le côté rapide), pousse vers l’avant pour grimper, freine pour récupérer de l’endurance. Une prise à vide fait tomber le long de la corde (deux prises perdues) ; si l’endurance tombe à zéro, la chute va jusqu’au sol et le défi échoue.

## Qualité graphique

Le jeu détecte les appareils mobiles / tactiles et choisit un preset adapté. Par URL :

- `?quality=high` : qualité maximale (PC).
- `?quality=medium` : qualité intermédiaire.
- `?quality=low` : qualité allégée pour les téléphones modestes (résolution réduite, relief et végétation simplifiés, sans MSAA ni post-traitement lourd).

Le paramètre d’URL est prioritaire sur le réglage enregistré et reste actif pendant la session. Changer de preset dans les réglages s'applique immédiatement : résolution interne (échelle 0,80 / 0,90 / 1,00, plafonds dpr 1 / 1,25 / 1,5), ombres (PCF, 1024 ou 1536, distance 74/86), relief (maillage reconstruit), post-traitement (bloom 0 / 0,11 / 0,20, vignette, grain), météo et densité de végétation (520 / 820 arbres). Aucun MSAA HalfFloat : en jeu, la résolution adaptative baisse l'échelle interne quand les i/s mesurées passent sous 48, sans promesse chiffrée. Le panneau de performance s'ouvre avec `F3` ou `?perf=1` et n'affiche que les mesures réelles (images/s, temps d'image, appels, triangles, mémoires, résolution) ; sur un écran étroit (< 600 px), seuls le skieur et les arbres projettent une ombre. Pour tester le site déployé, `?debug=1` expose `window.__alpine.game` (sans effet pour un joueur).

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
  lot3.css                Styles des Lots 3, 4, 5 et 6 (défis, fin de défi, profil, carte, tactile, chip vent, panneau perf, responsive 320 px)
  game/
    terrain.ts            Relief et piste signature Combe du Chamois (fonctions pures)
    domain.ts             Domaine complet : 260 pistes, 13 remontées, 3 stations, 4 sommets
    weather.ts            Météo, heure de jeu, cycle jour/nuit, effets sur la glisse
    disciplines.ts        9 disciplines : réglages, équipement, zone dédiée
    sports.ts             Physique des 6 disciplines spéciales (vol, véhicules, glace, escalade)
    activities.ts         7 zones, 21 activités, médailles, séries, records locaux, profil du snowpark, lac et thermiques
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
    terrainMesh.ts        Relief en 4 morceaux haute/basse résolution (LOD) + chaînes lointaines fusionnées
    vegetation.ts         Sapins et rochers instanciés, 2 niveaux de détail, disparition au loin
    optimize.ts           Fusion statique par matériau (mergeGeometries + couleurs de sommets)
    domainScene.ts        Pistes, balisage, filets, panneaux, gares, villages, refuges, damageuses
    sportZones.ts         Rendu des 7 zones, construites à la demande : passerelles, anneaux, thermiques, cibles, portiques, lac, paroi, snowpark
    resort.ts             Éléments du Lot 1
    skierRig.ts           Skieur, snowboard, luge + wingsuit, voile, motoneige, VTT, patins, alpinisme
    powder.ts             Gerbes de poudreuse (particules)
    camera.ts             Caméras de jeu et caméra cinématique du menu
    postfx.ts             Bloom, étalonnage, vignette, grain
  audio/audio.ts          Moteur audio procédural : musiques/ambiances par zone, glisse par surface, mixage
  ui/
    perfPanel.ts          Panneau de diagnostic (F3 ou ?perf=1) : i/s, ms, appels, triangles, mémoires, zones
    ui.ts                 Liaison DOM, HUD, bandeau d'activité, profils, fin de défi, réglages
    map.ts                Carte interactive : cadre plein, LOD, libellés anti-collision, calque Zones
tests/                    Tests Vitest (physique, sports, terrain, entrées, HUD, domaine, météo, progression, disciplines, activités)
```

## Physique

Simulation à pas fixe (1/120 s), indépendante du rendu.

- **Ski, snowboard, luge** : gravité projetée sur le plan tangent, carving, traînée, freinage, poudreuse hors-piste, saut, 360°, chutes, relevé, repli. Le ski alpin du Lot 1 est conservé ; météo et disciplines appliquent des multiplicateurs. Dans le snowpark, le sol passe par un profil dédié (`snowparkHeightAt`) : halfpipe à fond plat, murs symétriques, kickers à rampe absolue et décollage automatique sur la lèvre, atterrissage sur figure avec tolérance de rotation.
- **Wingsuit** : vitesse et pente de vol (plongée / finesse / frein), virage à taux limité, alignement progressif de la vitesse, fenêtre d’atterrissage avec contrôle de la vitesse verticale (arrondi) et de la vitesse horizontale.
- **Parapente** : vitesse propre 12,4 m/s (barre +2, frein −3,6), virage à plat avec inertie, virage appuyé + frein = spirale (désactivée près du sol), taux de chute 1,55 m/s au repos, 3,05 m/s au frein ; thermiques qui portent au cœur (4,4 et 4,0 m/s, gain jusqu'à ×1,38, plafond vertical 5,6 m/s) ; vent de zone (2,3 ; 1,7 m/s) renforcé par l'altitude (+45 %) et des rafales (±12 %) ; anneaux captés dans un cylindre de 22 m × 7,5 m ; atterrissage dur si impact > 5,2 m/s ou vitesse sol > 13,4 m/s.
- **Motoneige, VTT, patinage** : accélération, freinage, adhérence latérale par discipline, pente du terrain, rayon de braquage dépendant de la vitesse ; le lac gelé est un disque avec glissade le long du bord ; le patinage ajoute des poussées périodiques et un arrêt hockey.
- **Alpinisme** : 16 rangées avec deux prises au choix (sûre : 1,55 s, endurance −0,066/s ; rapide : 1,22 s, −0,108/s), un court délai de 0,12 s après chaque prise pour changer de main, repos au frein (+0,30/s), mauvaise prise = chute de 4,2 m amortie par la corde (−2 prises, endurance −0,18, plancher 0,28), endurance à zéro = chute jusqu'au sol et échec « Chute de la paroi ».

Les réglages sont regroupés dans `src/game/physics.ts`, `src/game/disciplines.ts`, `src/game/sports.ts`, `src/game/activities.ts` et `src/game/weather.ts`.

## Développement

Prérequis : Node.js 20+ (Node 22 utilisé en CI).

```bash
npm ci
npm run dev        # serveur local Vite
npm run typecheck  # vérification TypeScript stricte
npm test           # 80 tests Vitest
npm run build      # typecheck + build de production dans dist/
npm run preview    # prévisualiser le build
```

Le build utilise `base: './'` : le site fonctionne aussi bien à la racine qu’en sous-chemin GitHub Pages (`/ski/`).

## Tests automatisés

`npm test` exécute **80 tests** couvrant :

- **Lot 1** : terrain, physique (départ, accélération, carving, freinage, poudreuse, saut, 360°, chutes, relevé, arrivée, repli, descente complète sur la Combe du Chamois), entrées, HUD, mini-carte, implantation et collisions ;
- **domaine** : 260 pistes et répartition des difficultés, 13 remontées, 3 stations et 4 sommets, départs et arrivées valides, hubs et connexions ;
- **météo** : 5 météos, effets de glisse, cycle jour/nuit, heure de jeu, tempête ;
- **progression** : XP et niveaux, crédits, déblocages, défis, collection, records par piste, activités, médailles, séries, zones, jalons de collection, mixage audio, sauvegarde/chargement (dont migration douce d’anciennes sauvegardes) et réinitialisation ;
- **disciplines** : 9 disciplines, équipements, conservation du ski alpin et stabilité ski / snowboard / luge ;
- **sports** : pilotes automatiques qui mènent à la réussite le wingsuit (anneaux + atterrissage), le parapente (anneaux + thermique + pose), la motoneige (2 tours et slalom), le VTT (checkpoints et rails), le patinage (anneau et slalom) et l’alpinisme (16 prises + sommet) ; tests Lot 5 : un thermique porte (vy > 1,5 m/s, altitude en hausse), le vent dérive le vol, la prise rapide finit plus vite mais coûte plus d'endurance, une mauvaise prise fait une chute de corde (événement `slip`, −2 prises) et l'endurance épuisée provoque la chute au sol (événement `crash`) ; cohérence des 21 activités, seuils de médailles, séries et records locaux sans rivaux ; tests dédiés au snowpark (sol plat, murs symétriques, décollage kicker, 360° snowboard sans chute) ; Lot 7 : le test parapente rejoue le cas réel (5 anneaux passés, arrivée en spirale freinée) et exige `landed` avec précision > 0,45, puis vérifie qu'un contact hors cible reste `crashed`.

La CI (`.github/workflows/deploy.yml`) lance `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, puis déploie `dist/` sur GitHub Pages à chaque push sur `main`.

## Limites du Lot 8 et suites

Ce qui reste perfectible ou volontairement simplifié :

- **Tactile** : pas de vrai téléphone (encoche et barre home physiques) dans le navigateur cloud ; la safe-area est vérifiée en simulant les variables CSS (47 / 34 / 21 px) et les viewports 390×844, 844×390 et 320×568. Le multi-touch (joystick + SAUT) et le glisser hors zone sont vérifiés avec de vrais événements tactiles CDP. Non vérifié : iOS Safari réel, haut-parleurs physiques (seul l'état `running` de l'AudioContext est constaté).
- **Fin de défi en paysage** : la carte de fin (538 px de contenu pour 376 px visibles) demande un scroll au doigt pour atteindre « Continuer en libre » et « Retour à l'accueil » ; le scroll tactile fonctionne et le retour au menu a été fait ainsi. En portrait, toute la carte tient dans l'écran (749 px sur 844).
- **Simulation dans le navigateur cloud** : WebGL logiciel sans GPU, donc le patinage avance à environ 0,45× temps réel (25 s de jeu en ~57 s réelles) ; les i/s ne sont pas représentatifs d'un GPU réel.

- **Classement** : uniquement des records locaux (un seul joueur, « Vous »). Pas de classement en ligne ni de sauvegarde serveur.
- **Vol** : wingsuit et parapente restent simplifiés (pas de collision avec les arbres, les falaises ou les câbles en vol, pas de gestion de voile détaillée cellule par cellule) ; les thermiques et le vent sont des champs locaux déterministes (pas de météo dynamique à grande échelle).
- **Escalade** : deux prises par rangée sur une paroi équipée (pas de grimpe libre sur toute la falaise, pas de corde physique ni de relais à assurer) ; la chute est amortie par la corde ou va au sol.
- **Snowpark** : les rails et modules VTT restent des checkpoints ; le snowpark se joue en snowboard (le ski alpin y bénéficie aussi du relief et du décollage). Les 360° se font sur les gros kickers ou avec un saut manuel lancé.
- **Décor** : les zones sport sont procédurales et stylisées (pas de modèles sculptés) ; les captures `docs/` datent encore du Lot 3.
- **Performance** : les presets moyen et élevé activent plus de détails et la résolution adaptative ajuste l'échelle interne selon les i/s mesurées ; aucune promesse de 60 i/s n'est affichée ni garantie. Les mesures faites dans le navigateur cloud (WebGL logiciel sans GPU) donnent 2,48 / 1,22 / 1,03 i/s en 1792×850 et 9,37 / 4,63 / 4,10 i/s en 390×844 (bas / moyen / élevé) : aucun chiffre à 60 i/s sur GPU réel n'a pu être vérifié dans ce chat. Les zones sport restent en mémoire après leur première visite (pas de déchargement), et le chargement paresseux se déclenche à 190 m (145 m en bas).
- **Carte** : au dézoom, 52 pistes majeures sont tracées ; les 260 apparaissent en zoom rapproché. Les libellés en collision sont masqués plutôt qu'empilés.
