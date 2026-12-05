# Décisions techniques

Format : date — décision — raison. Les choix cliniques ne sont jamais tranchés ici (voir `questions-cliniques.md`).

## M0 — 5 décembre 2026

- **Dépendances** (toutes à licence permissive) : three (MIT), vite (MIT), typescript (Apache-2.0), vitest (MIT), @playwright/test (Apache-2.0), eslint / typescript-eslint (MIT), prettier (MIT), tsx (MIT), globals (MIT). three-mesh-bvh (MIT) sera ajouté en M1 quand le raycast sur instruments sera nécessaire.
- **Repère du cas** : +X distal, +Y occlusal, +Z vestibulaire (mandibule gauche), en mm. Commun au cas procédural et au futur cas ToothFairy2.
- **Cas procédural écrit sur disque** (`public/cases/procedural/volume.bin` + `case.json`) par `npm run gen:case` au moment du build, pas en mémoire au démarrage : l'application ne charge que des fichiers de cas, elle ne sait pas si le cas est procédural ou réel (Spec §4.3). Les fichiers générés ne sont pas versionnés.
- **Format `volume.bin`** : labels (Uint8, x le plus rapide) puis densités (Uint8), dimensions dans `case.json`.
- **Densité** : rampe linéaire sur un voxel autour de la surface (0 = vide, 255 = plein) pour des surfaces extérieures lisses.
- **Maillage** : marching cubes par bloc 16³ sur un champ par « groupe de rendu » (os, 38, 37, canal) lissé par un filtre binomial 5 points séparable. Le lissage évite l'effet d'escalier aux interfaces entre labels (ex. os / dent) où la densité vaut 255 des deux côtés. Normales = gradient du champ lissé. Les échantillons hors du volume sont vides : les surfaces se ferment aux bords du cube (coupe nette).
- **Tables marching cubes** : reprises de `three/examples/jsm/objects/MarchingCubes.js` (MIT), pour ne pas les recopier à la main.
- **Pool de workers** : min(4, cœurs − 1) workers, chacun avec sa copie du volume. SharedArrayBuffer impossible sur GitHub Pages (en-têtes COOP/COEP non configurables).
- **Caméra** : orbite autour d'une cible, contrainte à un **cône d'accès** (axe + demi-angle dans `content/tuning.json`) qui approxime l'ouverture buccale ; zoom et déplacement bornés. Une modélisation plus fine (commissure, joue, langue) viendra avec les tissus mous (M3–M4).
- **Gestes** : sans instrument sélectionné, le pointeur principal (clic gauche, 1 doigt) fait tourner la vue ; avec un instrument il sert à l'instrument. 2 doigts : glisser = déplacer, pincer = zoom, rotation = pivoter autour de l'axe d'accès. 3 doigts : tourner la vue même avec un instrument. Raison : la rotation à 2 doigts de la spec ne couvre qu'un axe.
- **Canal en transparence** : dessiné par-dessus l'os (sans test de profondeur) quand l'option est cochée ; en mode normal (à partir de M1) il ne sera visible que s'il est exposé ou en mode guidé.
- **Boucle** : simulation à pas fixe de 1/60 s, rendu à chaque image (déterminisme pour le rejeu).
- **Textes d'interface** dans `content/ui.json`.
- **Déploiement désactivé par défaut** : la CI (lint, tests, build, Playwright) tourne à chaque push ; le déploiement Pages ne se fait que sur déclenchement manuel. Raison : Binya ne veut pas encore déployer, et le dépôt privé demanderait GitHub Pro pour Pages (hébergement à choisir plus tard).

## M0, corrections après le retour de Binya — 5 décembre 2026

- **Gencive / muqueuse en voxels (label 10)** pour la validation visuelle du modèle. En M3, le modèle PBD des tissus mous sera construit à partir de cette couche, ou la remplacera (à décider en M3).
- **Placement de la 38** : la hauteur vient de `pellGregoryDepthFraction` (position B) ; la position mésio-distale est cherchée par dichotomie pour laisser `contactGapMm` entre la couronne et la 37. Le point de contact devient une mesure, plus un paramètre.
- **Canal** : recalé en hauteur (apex) et en vestibulo-lingual (distance à la corticale linguale) dans la même boucle.
- Mesures ajoutées à `case.json` pour comparer à la littérature : os vestibulaire et lingual à mi-racine (méthode de Parhiz 2019), distances des corticales au canal, espace ramus (classe de Pell & Gregory).
- Défaut connu : de légères lignes d'ombrage sur l'os là où commence la gencive (interface entre labels). Sans conséquence pour la validation ; à traiter avec le rendu de M1.
