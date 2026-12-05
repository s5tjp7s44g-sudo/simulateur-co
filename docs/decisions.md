# Décisions techniques

Format : date — décision — raison. Les choix cliniques ne sont jamais tranchés ici (voir `questions-cliniques.md`).

## M0 — 5 décembre 2026

- **Dépendances** (toutes à licence permissive) : three (MIT), vite (MIT), typescript (Apache-2.0), vitest (MIT), @playwright/test (Apache-2.0), eslint / typescript-eslint (MIT), prettier (MIT), tsx (MIT), globals (MIT). three-mesh-bvh (MIT) était prévu pour M1 ; finalement inutile (voir M1).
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

## M1 — fraisage — 5 décembre 2026

- **Aucune nouvelle dépendance.** Le point visé sous le pointeur est trouvé par une marche de rayon dans le volume de voxels (densité trilinéaire, pas de 0,1 mm), et pas avec three-mesh-bvh sur les maillages. Raison : le volume est la source de vérité, il est déjà en mémoire et toujours à jour après fraisage, alors qu'un BVH serait à reconstruire à chaque remaillage.
- **Forme des fraises** : fonction de distance signée (boule, ou cylindre à bout plat pour la fissure). La « pointe » est le point le plus profond ; l'axe est la direction d'avance (la normale de la surface visée, vue depuis la caméra).
- **Enlèvement de matière** : densité retirée par pas = vitesse de base × vitesse relative du tissu × force × poids × dt ; poids = 1 au cœur de la fraise, décroissant sur un demi-voxel au bord (bords lisses, pas d'escalier). Un voxel vidé devient « air ». Les vitesses relatives sont dans `content/tuning.json` (question clinique 23).
- **Pénétration** : la pointe est placée à 0,35 mm sous la surface visée ; la fraise creuse en suivant le pointeur. L'inclinaison libre de l'instrument (touche A + glisser, Spec §6) n'est pas encore faite ; elle viendra avec l'odontosection (M2), où elle compte vraiment.
- **Gencive** : la fraise ne l'enlève pas et la marche de rayon la traverse. Choisir une fraise masque la gencive (« lambeau simulé ») jusqu'à l'incision réelle en M3.
- **Force** : curseur, ou molette pendant le fraisage (bouton appuyé ; sinon la molette zoome). Avec un stylet, la pression remplace le curseur.
- **Remaillage** : les boîtes de voxels modifiés sont réunies entre deux remaillages ; un seul travail à la fois. Le volume modifié est envoyé aux workers (`patch`), puis seuls les blocs touchés (marge de 4 voxels pour le flou) et seuls les groupes de rendu touchés (os, 38, 37…) sont remaillés.
- **Règles** : `RuleEngine` reçoit chaque pas de fraisage par un bus d'événements typé. Une erreur compte une fois par épisode ; elle peut se redéclencher après une pause (délai dans `tuning.json`). Erreurs actives en M1 : nerf alvéolaire inférieur, lésion de la 37, fraisage sans irrigation. La turbine à air n'est pas proposée (choix de Binya) : l'erreur `AIR_TURBINE` de la Spec §9 est donc désactivée. Le catalogue complet de la Spec §9 est dans `content/errors.json`, les autres erreurs sont inactives.
- **Canal en transparence** : décoché par défaut à partir de M1 (Spec : visible seulement s'il est exposé ou en mode guidé) ; la case reste pour l'apprentissage.
- **Défaut de M0 (lignes d'ombrage à la limite de la gencive)** : non traité, il disparaît en pratique dès qu'un instrument est choisi (gencive masquée). À revoir avec le modèle des tissus mous (M3).
- **Rappels pédagogiques** (`src/rules/Reminders.ts`), distincts des erreurs : ils s'affichent dans un bandeau bleu, ne vont pas dans la liste des erreurs et ne compteront pas dans le score comme des erreurs. Premier rappel : « Sûr de ta fraise ? » (règle de Binya : boule pour l'os, fissure pour la dent ; l'autre fraise reste permise). Il s'affiche après 10 s de fraisage où le mauvais tissu domine (valeur de Binya) ; une pause plus longue que le délai d'épisode remet le compte à zéro. Le tissu prévu de chaque fraise est dans `content/tools.json` et n'est pas affiché sur les boutons.
- **Pièces à main** : contre-angle et pièce droite sont autorisés au choix (réponse de Binya). Pour M2 : l'orientation de l'instrument dépendra de la pièce à main (fraise coudée sur le contre-angle, dans l'axe du manche sur la pièce droite), donc des angles d'attaque différents dans le cône d'accès.
- **Revue de code de M1** (skill `code-review`) — corrections : (1) les distances à la 37 et au canal sont mesurées jusqu'à la surface (un demi-voxel au-delà des centres) : toute matière retirée de la 37 déclenche « Lésion de la 37 », et la marge de 0,5 mm du canal est respectée ; (2) « Fraisage sans irrigation » demande 1 s de fraisage **continu** (interruptions de moins de 0,3 s tolérées), et non plus un cumul sur toute la séance ; (3) pas de fraisage avant la fin du premier maillage ; (4) un échec de remaillage est signalé et ne bloque plus les remaillages suivants.
- **Temps simulé** : les seuils (1 s sans irrigation, 10 s pour le rappel) et l'horodatage des erreurs sont en temps de simulation. Au-dessous d'environ 7,5 images/s, la boucle abandonne du retard (au plus 8 pas par image) et le temps simulé avance moins vite que l'horloge. Sans effet à la cible de 30 images/s minimum.
- **Ordre des jalons** : on garde l'ordre de la spec, M2 (odontosection, luxation, extraction) puis M3 (incision, lambeau, suture). Choix de Binya, le 5/12/2026. Dans l'application finale, l'incision reste la première étape. D'ici M3, le « lambeau simulé » (gencive masquée dès qu'on prend une fraise) est conservé.
