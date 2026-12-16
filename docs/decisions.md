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

## M2a — odontosection — 5 décembre 2026

- **Découpage de M2** en trois sous-jalons validés séparément : M2a odontosection et fracture contrôlée, M2b luxation (élévateur, point d'appui, erreurs de luxation), M2c extraction des fragments (davier) et fin de l'avulsion.
- **Compression du NAI retirée** (demande de Binya) : l'erreur `IAN_COMPRESSION` de la Spec §9 est désactivée dans `content/errors.json`.
- **Fragments** = composantes 6-connexes des voxels pleins de la 38 (émail, dentine, pulpe ; densité > 50 %). Les morceaux de moins de 1 mm³ sont des débris et ne comptent pas. Le compte est refait après chaque remaillage où la 38 a perdu de la matière, et après chaque fracture.
- **Fracture contrôlée au levier** (règle de Binya : la fraise ne va pas jusqu'en lingual, on laisse un pont de dent et on le fracture au levier). Modèle : on érode la dent de la moitié de l'épaisseur maximale fracturable (transformée en distance euclidienne exacte, `src/sim/edt.ts`). Les ponts plus fins disparaissent ; les parties de part et d'autre deviennent des « noyaux » séparés. Chaque voxel de dent est rattaché à son noyau le plus proche (croissance géodésique). Près de la pointe de l'élévateur, on cherche la séparation en deux côtés qui coupe vraiment la dent en ne passant que par de la matière fine, la plus proche de l'élévateur. La fissure ouverte fait deux voxels (0,5 mm). Si le pont est trop épais, rien ne casse et un message dit d'approfondir le trait. Épaisseur maximale : 2 mm, **à valider**.
- **Élévateur** : un appui sur le trait fixe la pointe ; le glisser horizontal le fait tourner. À 20° de rotation, une tentative de fracture par appui (réglage). Pas encore de force ni de point d'appui : ils viennent avec la luxation (M2b), avec l'erreur « appui sur la 37 ».
- **Inclinaison de l'instrument** (Spec §7) : touche A maintenue + glisser, ou bouton « Incliner » (verrouillé) puis glisser sur écran tactile ; bouton « Redresser ». Le glisser déplace le manche, la pointe reste en place. Limite par instrument : contre-angle 90°, pièce droite 30°, élévateur 30°, **à valider**. Elle est réappliquée à chaque changement d'instrument ou de pièce à main.
- **Entrée de l'instrument incliné** : il arrive dans l'axe de son manche, depuis l'extérieur. On recule le long de l'axe depuis le point visé jusqu'à sortir de la matière (au moins 3 mm), puis on avance jusqu'à la première surface. Raison : la première version prenait le point visé même quand le recul tombait dans l'os, et la fraise creusait alors un tunnel sous la surface, ce qu'aucun instrument réel ne peut faire (vu au test dans le navigateur).
- **Instrument incliné, bouton maintenu** : la profondeur le long de la ligne de vue est fixée au moment de l'appui ; le pointeur déplace l'instrument à cette profondeur, et la fraise n'avance que dans son propre axe. Raison : sinon, le point visé s'enfonce le long de la ligne de vue à mesure que la matière part, et toute la longueur de la fraise (6 mm) balaie l'os de côté (1 500 mm³ retirés en quatre passages lors du premier essai dans le navigateur). Sans inclinaison, le comportement de M1 est inchangé.
- **Chaque instrument garde sa propre inclinaison** : prendre l'élévateur (30° au plus) ne remet pas à plat la fraise inclinée à 70°.
- **Surveillance linguale** : deux masques calculés une fois sur le cas intact (`src/sim/lingualMasks.ts`). (1) Surface externe de la corticale linguale : toute matière retirée = « Perforation ou fracture de la corticale linguale ». (2) Face linguale de la 38 : toute matière retirée = nouvelle erreur « Trait de section mené jusqu'à la face linguale » (gravité majeure, à valider). Seules les surfaces tournées vers le lingual comptent (normale à moins de 60° de la direction linguale), sinon le sommet de la crête ou le dessus de la couronne déclencheraient l'erreur à tort.
- **Plan de section proposé** : disque violet dans « Repères », passant par la ligne cervicale de la 38, perpendiculaire à son grand axe. Ce n'est qu'une proposition pour validation, pas un guide affiché à l'étudiant.
- **Revue de code de M2a** (skill `code-review`) — corrections : (1) bouton maintenu, la fraise inclinée continue d'avancer dans son axe au-delà du point fixé à l'appui (elle s'arrêtait à 1,35 mm) ; (2) le test « la fissure sépare vraiment la dent » compare tous les voxels restants de chaque côté, et plus un seul voxel par région, qui pouvait tomber dans la fissure ; (3) la corticale surveillée doit être côté lingual du centre de la 38 : au-dessus d'une crête linguale plus basse que la vestibulaire, la face interne de la corticale vestibulaire n'est pas prise pour la corticale linguale ; (4) pas de message « fracture » si le nombre de fragments n'augmente pas ; (5) l'angle d'inclinaison est exact aussi au bord de l'écran (perspective) ; (6) relâcher A en plein glisser ne déplace pas la pointe ; (7) le nombre de fragments est recompté au plus une fois par seconde pendant le fraisage, puis peu après le relâchement.

## Aperçu privé — 6 décembre 2026

- **Build autonome** (`npm run build:standalone`) : le cas procédural est généré dans le navigateur (environ 3 s) au lieu de charger `volume.bin`, et les chemins sont relatifs. Raison : Binya voulait voir et essayer le simulateur avant la fin de sa limite d'utilisation, et la page d'aperçu de Claude (privée, visible par Binya seul) ne sert pas les fichiers binaires. Ce n'est pas un déploiement public ; le build normal ne change pas.

## M2b — luxation simplifiée — 6 décembre 2026

- **Luxation = un bouton « Luxer »** (remplacé le même jour par une vraie action à l'élévateur, voir « Retours de Binya » plus bas), sans erreur ni piège (décision de Binya : trop compliquée à reproduire en virtuel). Les erreurs de luxation de la Spec §9 (appui sur la 37, fracture radiculaire, déplacement d'un fragment, fracture de la corticale linguale par la force, compression du NAI) ne sont pas détectées ; elles sont marquées comme telles dans `content/errors.json`.
- **Rappel des erreurs possibles** (demande de Binya) : à la luxation, un rappel bleu (pas une erreur, rien dans la liste des erreurs) les énumère pendant 15 s. Texte dans `content/ui.json` (`luxation.reminderItems`), à relire.
- **État** : toutes les parties de la 38 présentes au moment du clic sont luxées (prêtes pour le davier en M2c). Si une nouvelle fracture (ou un trait de fraise) crée ensuite une partie de plus, le bouton redevient disponible ; une partie supprimée à la fraise ne le rend pas disponible. Les parties ne sont pas suivies une à une : si, entre deux comptages (0,2 à 1 s), une partie est supprimée et une autre créée, le changement n'est pas vu. Le bouton est grisé tant que le cas n'est pas prêt. Disponible à tout moment, même sans odontosection (question 38).
- **Inclinaisons (question 33)** : planche de captures dans `docs/validation/m2a-inclinaisons/`. Le dessin montre la fraise, pas la tête de la pièce à main : contre-angle et pièce droite ne diffèrent que par la limite.

## Retours de Binya (7 points) — 6 décembre 2026

- **1. Os au contact de la dent** : l'espace folliculaire est supprimé (`follicleSpaceMm` = 0, Binya) et une couche d'os de 1 mm recouvre la couronne sous la crête (`crownBoneCoverMm`, **à valider**), y compris en lingual. Le desmodonte de la 38 est dessiné avec l'os. Les mesures validées du cas ne changent pas. Un test vérifie qu'aucun voxel de la 38 sous la crête ne touche l'air ou la gencive.
- **2. Profondeur de la fraise limitée** : la fraise dépasse de la tête de la pièce à main de 10 mm (« taille fraise + taille mandrin », `exposedLengthMm`, **à valider**). Elle s'arrête quand la tête (disque de 5 mm de rayon pour le contre-angle, 4 mm pour la pièce droite, **à valider**) touche la surface. La tête peut descendre dans une cavité plus large qu'elle.
- **3. Le pointeur tient le manche** (choix de Binya) : la fraise ou la lame travaille au bout de l'instrument dessiné, loin du pointeur. Le contre-angle a un manche perpendiculaire à la fraise, dirigé vers le bas de l'écran et tourné de 35° vers la droite (opérateur droitier) pour ne pas cacher le champ ; la pièce droite et les instruments droits ont le manche dans l'axe, inclinés de 20° par défaut (**à valider**). La pièce à main est dessinée en transparence. Bouton maintenu, la profondeur atteinte est gardée quand on déplace la fraise de côté : la fissure coupe sur toute sa longueur.
- **4. Navigation** : les deux sens de rotation sont inversés (choix de Binya : « les deux »). Après essai, le sens gauche-droite est remis comme avant (Binya, le même jour) ; seul le sens haut-bas reste inversé.
- **5. Séparation au syndesmotome droit** (touche 4) : sa lame (2,5 × 0,4 mm, **à valider**) s'oriente d'elle-même dans le trait de section. Parmi les orientations possibles, elle prend celle qui la fait entrer le plus profond, et se décale au plus de 1 mm de côté pour trouver le trait, comme la main qui cherche le trait. Raison : la première méthode (direction principale des voxels fraisés) échouait, car un voxel entièrement fraisé perd son étiquette ; et sur l'écran, la profondeur d'un point est difficile à juger. Tourner la lame de 20° fracture le pont restant (règle de M2a inchangée). La partie de la lame cachée dans le trait est dessinée en transparence à travers les tissus, pour qu'on la voie entrer ; la tige et le manche sont transparents.
- **6. Luxation à l'élévateur droit** (touche 5, choix de Binya) : le bouton « Luxer » est supprimé. L'élévateur doit être inséré, avec de la matière dure des deux côtés de la lame (au plus 1,25 mm de jeu, réglage) dont au moins un côté est la 38 : entre l'os et un fragment, entre deux fragments, ou entre la 37 et le fragment mésial. Une rotation de 20° luxe alors les parties de la 38 à moins de 2 mm de la pointe : elles bougent de 1 mm (choix de Binya), à l'écart de la lame et vers l'extérieur de la plaie, en 0,6 s. Elles sont retirées du volume et dessinées à part (le davier les prendra en M2c). Aucune erreur n'est détectée ; le rappel des erreurs possibles s'affiche à la première luxation.
- **7. Fraisage plus rapide** : vitesse de base × 1,5 (1 500 → 2 250, Binya).
- **Validation** : scénario scripté dans `docs/validation/m2b-retours/` (fenêtre osseuse à la fraise boule, trait à la fissure, syndesmotome inséré puis fracture en 2 fragments, élévateur inséré entre les 2 fragments puis luxation des 2 parties, aucune erreur). Le trait est creusé par script dans l'axe que les instruments droits peuvent atteindre depuis la vue choisie (cône d'accès et inclinaison de 30° au plus) ; le compteur « Volume retiré » n'inclut pas ce fraisage scripté.
- **Coût** : l'orientation de la lame coûte 1 à 2 ms par image ; elle est recalculée seulement quand l'instrument ou le volume change.

## M2c — extraction au davier — 6 décembre 2026

- **Navigation** : après essai, le sens gauche-droite est remis comme au départ (Binya) ; seul le sens haut-bas reste inversé.
- **Deux daviers** (touches 6 et 7) : davier pour dent de sagesse mandibulaire (dent entière) et davier à racines mandibulaires (fragments d'une dent sectionnée), réponse de Binya à la question 15. Le mauvais davier reste permis et donne un rappel « Sûr de ton davier ? », comme pour les fraises. Les dimensions des mors sont une illustration, non cliniques.
- **Geste** : le pointeur tient le manche (comme l'élévateur). Bouton appuyé, les mors se ferment sur le premier fragment luxé qu'ils rencontrent en avançant le long de l'axe de l'instrument (à 1,5 mm près). Glisser de 40 pixels tire. La traction part dans l'axe du manche, orientée vers le sens du glisser à l'écran (à mi-chemin, 45°). Raison : le manche vient de l'ouverture buccale, en mésial ; une traction dans son seul axe pousserait la couronne d'une 38 mésio-angulée contre la 37. Le glisser permet de choisir la voie de sortie (simplification des mouvements du davier).
- **Rétention** (Spec §8.3) : on fait glisser la surface du fragment, à partir de sa place d'origine, sur 12 mm dans la direction de traction. Il est bloqué si plus de 1 % de sa surface (au moins 8 voxels) rencontre **une même** structure : l'os, la 37, ou un autre fragment de la 38 (encore en place, ou luxé là où il est dessiné). Le ligament, la gencive et le canal ne retiennent pas. Seuil compté par structure : de petits frôlements de plusieurs structures ne font pas une contre-dépouille.
- **Bloqué** : un message dit ce qui bloque (os, 37 ou autre fragment) et un point rouge montre le contact pendant 3 s. **Aucune erreur** n'est détectée à cette étape, dans la ligne des décisions de M2b (question 46).
- **Extrait** : le fragment sort de 15 mm dans la direction de traction en 0,8 s puis disparaît. Le compteur indique les fragments restants, luxés et extraits. Quand plus aucun fragment de la 38 (au-dessus du seuil des débris, 1 mm³) ne reste, « Avulsion terminée ».
- **Fragment non luxé sous le davier** : message « luxe-le d'abord à l'élévateur ».

## Fraise : plus de traversée de la matière intacte — 6 décembre 2026

- **Demande de Binya** : « le seul os que je puisse traverser, c'est l'os que j'ai fraisé ». Avant, la fraise dessinée suivait la main sans collision : bouton maintenu, la profondeur atteinte était gardée et un déplacement de côté faisait passer la fraise à travers l'os intact, où elle fraisait d'un coup.
- **Modèle « fraise dessinée » (proxy)**, classique des simulateurs de fraisage à retour de force : la main donne une pose cible ; la fraise dessinée la suit par petits pas (0,125 mm) seulement dans l'espace libre ou déjà fraisé. Contre la matière intacte, elle s'arrête au contact, enfoncée au plus de 0,35 mm (`drilling.penetrationMm`, la valeur validée de l'enfoncement), et n'avance qu'au rythme où sa partie travaillante enlève la matière : le fraisage a lieu à la pose dessinée. Un pas bloqué est retenté dans l'axe seul, puis de côté seul : la fraise glisse le long d'une paroi.
- **Ce qui ne coupe pas** : le col et la tige de la fraise, et la tête de la pièce à main, ne s'enfoncent jamais plus que ce contact. Le col n'est jamais plus large que la partie travaillante (une petite fraise boule a un col plus fin que sa boule) ; il est dessiné ainsi. Incliner la fraise au fond d'un trou étroit est donc impossible : la tige bute sur la paroi.
- **Matière qui arrête la fraise** : os, émail, dentine, 37. La gencive, le follicule, le ligament, la pulpe et le contenu du canal ne l'arrêtent pas (les règles d'erreur restent celles de M1).
- **Au survol**, la fraise est posée sur la matière (reculée dans son axe jusqu'à ne plus la chevaucher) : sur une pente, son flanc ne s'enfonce plus.
- **Vérification** : 9 tests unitaires (dont : bloquée au mur d'un puits, avance en fraisant, la tige empêche d'incliner dans un puits étroit, la tête arrête la descente), qui échouent si la collision est retirée. Dans le navigateur : poussée dans l'os intact, la fraise dessinée reste au contact (aucun chevauchement) avec jusqu'à 1,2 mm de retard sur la main, puis rattrape en fraisant. Coût : 1 à 2 ms au pire par pas de simulation.
- **Pas encore fait** : l'élévateur, le syndesmotome et le davier n'ont pas cette collision (question 52).

## Racines : séparation, courbure, collet — 7 décembre 2026

- **Séquence (Binya, question 50 b)** : couronne, puis séparation des racines entre elles, puis chaque racine. Un deuxième plan proposé, entre les racines (le long de leur courbe distale commune, en orange), s'affiche avec les repères.
- **L'élévateur entre la couronne et les racines luxe la couronne seule** : les racines, encore dans leur alvéole, servent d'appui et restent dans le volume pour être séparées à la fraise. Règle : parmi les parties touchées, si certaines ont leur centre au-dessus du plan cervical et d'autres au-dessous, seules les premières sont luxées. Entre deux racines, les deux sont luxées (règle de M2b inchangée). Raison : sinon le bloc des racines sortait du volume avec la couronne et ne pouvait plus être séparé.
- **Racines courbes (Binya, question 51 a)** : un fragment qui contient de la racine suit la courbe de ses racines en sortant. Sa ligne centrale (centres de tranches de 0,5 mm le long de l'axe de la dent, sous le plan cervical) est ajustée par une parabole. Si le fragment a au moins 4 mm de racine et une courbure, il tourne autour du centre de courbure (rayon de 50 à 70 mm pour les racines du cas) à mesure qu'on tire. Une traction qui s'écarte de la sortie le long de la courbe ajoute cet écart comme une translation. La couronne glisse en ligne droite comme avant. L'animation de sortie suit le même mouvement.
- **Collet de la 38** : la couronne ellipsoïde devenait, sous son équateur, plus étroite que le tronc des racines (3,5 mm contre 4,8 mm de demi-largeur vestibulo-linguale au collet). L'os comblait cet étranglement et retenait les racines dans toutes les directions, ce qui bloquait l'extraction dans le scénario de M2c. Le tronc radiculaire est maintenant prolongé jusqu'à l'équateur de la couronne. C'est un choix géométrique, sans nouvelle valeur clinique (question 53).
- **Vérification** sur le cas réel (tests) :
  - Sans le collet, les racines restaient bloquées après 2,4 mm de sortie dans l'axe ; avec, elles sortent de 4 mm sans rencontrer d'os.
  - La racine distale, tirée tout droit, est retenue par sa courbe ; en suivant sa courbe, rien ne la retient hors de l'os.
  - Sonde sur le cas, après extraction de la couronne et séparation des racines, avec une ostéotomie automatique au point de contact :
    - racine distale : sortie dans l'axe de la dent, avec 8 mm³ d'os retiré ;
    - racine mésiale : sortie avec une traction inclinée de 30° vers le distal et environ 120 mm³ d'os retiré. Dans l'axe, elle bute sur la 37 (question 54).
  - Mesure refaite plus tard le même jour, avec la fraise centrée sur le point de contact (la première sonde la plaçait en avant du contact) : racine distale dans l'axe, environ 6 mm³ ; racine mésiale bloquée par la 37 jusqu'à 10° vers le distal, libre à 20° avec environ 45 mm³ (145 mm³ à 30°). Ce sont les chiffres de la question 54.
  - Navigateur : séquence complète validée (captures dans `docs/validation/m2c/`), avulsion terminée sans erreur.

## Options de test : volet des instruments et délai de la fraise — 7 décembre 2026

- **Volet des instruments (demande de Binya)** : un bouton dans la barre du haut (« Masquer les instruments » / « Afficher les instruments ») et la touche M masquent ou réaffichent le volet de gauche, pour voir tout le champ. Les raccourcis (0–7, A, I, R) restent actifs quand il est masqué ; les messages et alertes continuent de s'afficher. Le volet d'options de droite n'est pas concerné.
- **Délai de la fraise (demande de Binya)** : la fraise commence à couper 1 seconde après la pose du contre-angle, c'est-à-dire après l'appui (`tuning.drilling.startDelayS`, 1 s). Le délai repart à chaque nouvel appui et au changement d'instrument. Pendant ce délai, la fraise suit la main et reste posée sur la matière sans rien retirer. Le temps sans irrigation n'est compté que lorsqu'elle coupe.

## Joysticks tactiles — 7 décembre 2026

- **Choix de Binya (questions 56, 57 c)** : test sur téléphone, pilotage par joysticks à l'écran, comme dans un jeu mobile.
- **Commandes** :
  - joystick gauche : déplace l'instrument à l'écran (gauche / droite, haut / bas, c'est-à-dire vers l'avant / l'arrière du champ), vitesse proportionnelle à la poussée du pouce ;
  - joystick droit : angulation, dans le même sens que le glisser du manche à la souris (touche A) ;
  - curseur « Profondeur » (fraises seulement) : profondeur visée sous la surface où la fraise a été posée. La fraise y descend à mesure qu'elle coupe ; la tête de la pièce à main l'arrête toujours ;
  - bouton : « Fraiser » (fraises, après le délai d'une seconde), « Engager » (syndesmotome, élévateur), « Saisir » (davier). Pendant l'appui, le joystick gauche fait le glisser (rotation de la lame, sens de traction du davier).
- **Comportement** :
  - activés par défaut sur écran tactile, option « Joysticks tactiles » dans les options sur ordinateur ;
  - au choix d'un instrument, la fraise apparaît sur la couronne de la 38 ; sur téléphone, le volet des instruments se ferme (bouton « Afficher les instruments » pour le rouvrir) ;
  - le bord de la mâchoire arrête l'instrument : un déplacement ou une angulation qui ferait sortir la pointe de la matière n'est pas fait (sinon l'instrument disparaît de la vue) ;
  - le doigt sur l'écran garde ses gestes (vue, instrument).
- **Point d'appui (question 59)** : simple rappel, une fois, au premier fraisage.
- Les vitesses et la course du curseur sont des réglages d'ergonomie (`tuning.input.joystick*`), sans valeur clinique.

## Joysticks : angulation autour de la pointe — 7 décembre 2026

- **Retour de Binya** : pas de contrôle sur la direction du contre-angle ; la barre « profondeur d'infiltration » n'était pas claire.
- **Angulation** : le joystick droit fait pivoter l'instrument autour de sa pointe. La pointe reste là où elle est posée (point fixé au début de chaque poussée, tolérance 0,75 mm, `tuning.input.joystickPivotToleranceMm`) ; seul le manche bouge. Avant, la pointe glissait sur la matière quand on inclinait.
- **Butée** : si l'inclinaison ferait toucher l'os ou une dent par le contre-angle (la pointe dessinée bougerait), elle n'est pas faite et le message « butée : le contre-angle toucherait l'os ou une dent » s'affiche.
- **Lecture de l'angle** : « Inclinaison : X° » au-dessus du curseur (angle par rapport à la position de départ).
- **Curseur** : renommé « Profondeur de fraisage », avec l'aide « 0 = fraise posée sur la surface ; pousse vers la droite pour fraiser plus profond ».

## Fraise fissure aux joysticks : coupe latérale et butée de la tête — 7 décembre 2026

- **Question de Binya** : « la fraise fissure peut travailler sur toute sa longueur ». Le modèle le fait déjà : la fraise fissure est un cylindre de 6 mm (Ø 1,6 mm) qui coupe par son bout quand on l'enfonce et par son flanc quand on la déplace de côté (trait de section).
- **Ce qui l'empêchait au téléphone** :
  - à l'angulation de départ, la tête du contre-angle touche la 37 dès environ 1 mm de profondeur : seul le bout de la fraise travaillait, sans que rien ne le dise ;
  - pendant le fraisage, le joystick « Position » déplaçait la main bien plus vite que la fraise ne coupait (jusqu'à 13 mm d'avance) ; au relâchement, la fraise sautait là-bas.
- **Corrections** :
  - message sous le curseur de profondeur quand la tête bute avant la profondeur demandée : « Butée à X mm : la tête du contre-angle touche une dent ou l'os. Change l'angulation pour descendre plus. » ;
  - pendant le fraisage, la main n'avance pas de plus de 0,5 mm de côté sur la fraise (`tuning.input.joystickLeadMm`, ergonomie) : la fraise avance à la vitesse où elle coupe.
- **Mesure (téléphone)** : contre-angle redressé de 17°, butée de la tête à environ 3,5 mm de profondeur ; un trait de 3 mm de long coupé de côté retire environ 26 mm³ en 3 s.
- La fraise ne coupe pas la 37 : poussée contre elle, elle s'arrête.

## Joysticks : profondeur atteinte, aide du curseur, tablette — 7 décembre 2026

- **Question de Binya** (sur tablette) : comment faire avancer le contre-angle ? La fraise ne descend que pendant l'appui sur « Fraiser », jusqu'à la profondeur du curseur comptée depuis l'endroit de l'appui ; l'écran ne le disait pas clairement.
- **Corrections** :
  - pendant l'appui, « Atteinte : X mm » sous le curseur ;
  - aide du curseur réécrite : « Tiens « Fraiser » : la fraise descend le long de son axe jusqu'à cette profondeur (0 = posée sur la surface). Plus loin : relâche, puis appuie de nouveau. » ;
  - sur écran large (tablette, ordinateur), la colonne droite des joysticks ne recouvre plus le volet d'options.
- La butée de la tête du contre-angle près de la 37 (environ 3 mm) découle des valeurs des questions 39–40 : question 60 posée.

## Démo du geste de référence : contenu clinique — 7 décembre 2026

- **But (Binya)** : voir le mouvement « idéal » attendu par le logiciel ; plus tard, montrer le geste de référence aux étudiants avant l'exercice. Option A choisie : démo intégrée qui pilote les mêmes commandes que l'utilisateur (conception : `docs/superpowers/specs/2026-12-07-demo-geste-reference-design.md`).
- **Os (Binya)** : gouttière vestibulaire à la fraise boule, prolongée en distal jusqu'au milieu de la face distale de la couronne, sans atteindre le disto-lingual. Profondeur jusqu'à la ligne cervicale de la 38 (proposition d'après Ahmed 2026, acceptée). Si la couronne sectionnée reste bloquée : élargir la gouttière en distal.
- **Dent (Binya)** : section de la couronne au collet en laissant environ 1 mm de dent côté lingual, puis fracture contrôlée à l'élévateur ; séparation des racines coupée sur toute l'épaisseur (trait dans la longueur, nerf lingual non concerné).
- **Littérature consultée** : consensus d'experts Sun 2026 (doi:10.1038/s41368-025-00413-4) ; Ahmed 2026 (gouttière en trois points) ; Yadav 2014 (doi:10.1016/j.ijom.2014.01.013 : gouttière vestibulaire et section, facteurs prédictifs de lésion du nerf lingual). Aucune ne donne de mesure de profondeur ou d'étendue de la gouttière.

## Démo du geste de référence : déroulé validé — 7 décembre 2026

- **Bouton « Démo du geste »** dans le volet d'options. La démo pilote les mêmes joysticks que l'utilisateur ; une légende indique l'étape, le geste, la source et le motif d'un arrêt. Commandes : étape précédente / suivante, lecture / pause, vitesse ×4, quitter (sur téléphone : libellés courts, nom complet lu par les lecteurs d'écran).
- **Volume retiré, mesuré sur téléphone (os et dent, cumul)** — c'est la référence de la démo :
  - étape 1, gouttière vestibulaire (fraise boule) : 46,1 mm³ ;
  - étape 2, prolongement distal : 70,3 mm³ de plus (cumul 116,4 mm³) ;
  - étape 3, section de la couronne (fraise fissure), jusqu'à l'arrêt : 116,3 mm³ de plus (cumul 232,7 mm³).
- **Arrêt à l'étape 3** : la tête du contre-angle bute sur l'os avant la fin du trait le plus long ; **il manque 3,8 mm de fraise** (10 mm hors de la tête, questions 39–40). La démo s'arrête avec ce message, sans erreur de règle ; les étapes 4 à 7 (fracture, luxation, extraction, racines) ne sont pas jouées. Aucune valeur clinique n'a été changée. Questions 60 (longueur de fraise), 61 (règle linguale limitée à la couronne), 62 (entrée de la fraise fissure à travers la corticale vestibulaire) et 63 (direction du trait des racines, écartée de la 37).
- Essai technique non retenu : avec 14 mm de fraise, la tête bute encore pendant la section ; allonger la fraise ne suffit pas à lui seul.
- Captures : `docs/validation/demo/`.

## Démo du geste mise en attente — 7 décembre 2026

- **Décision (Binya)** : « on annule la démo pour l'instant ».
- Le bouton « Démo du geste » est retiré du volet d'options : l'utilisateur ne voit plus la démo. Le code, les textes et les tests restent dans le dépôt ; la démo ne s'ouvre plus qu'en ajoutant `?demo=1` à l'adresse, pour les tests.
- Les corrections faites en chemin et utiles à tous restent actives : inclinaison autour de la pointe acceptée quand la fraise revient vers le point d'appui, volet d'options au-dessus des instruments sur téléphone.
- Pour reprendre la démo : questions 60 à 63.

## Fraisage tactile simplifié — 8 décembre 2026

Conception : `docs/superpowers/specs/2026-12-08-fraisage-tactile-simplifie-design.md`.

- **Irrigation (décision clinique de Binya)** : plus de commande d'irrigation ; l'irrigation est considérée comme toujours en marche. L'erreur « fraisage sans irrigation » (NO_IRRIGATION) est désactivée dans `content/errors.json`.
- **Fraise fissure renommée « Fraise Zekrya Ø 1,6 mm »** (Binya). Ses dimensions restent celles de la fraise fissure : question 64.
- **Profondeur (Binya)** : plus de curseur de profondeur. Tant que « Fraiser » est tenu, la fraise s'enfonce seule à mesure qu'elle coupe.
  - Fraise Zekrya : décalée en fraisant, elle garde sa profondeur sous la surface et coupe avec son flanc.
  - Fraise boule : décalée, elle remonte et se pose sur la matière à côté (toute la fraise, col compris, repose sur la surface).
- **Fluidité (Binya : « il faut que tout soit fluide »)** : la matière sur le chemin de la main est coupée jusqu'à 0,25 mm devant la fraise (`tuning.drilling.pushAheadMm`), si bien que la fraise suit le doigt au rythme de la coupe. La 37 et le canal ne sont jamais coupés par cette poussée : seule la fraise là où elle est dessinée peut les toucher, comme avant.
- **Déplacement (Binya : « Doigt sur le champ »)** : le joystick Position est retiré. Un doigt glissé sur le champ déplace l'instrument ; deux doigts déplacent et zooment la vue ; trois doigts la font tourner quand un instrument est tenu.
- **Indicateur de fraisage** : une pastille orange « Fraisage » s'affiche et la fraise devient orange tant qu'elle retire de la matière. Le contre-angle est plus opaque (65 % tenu, 45 % au repos).
- **Volet Options (Binya : tablette)** : le bouton « Options » masque ou affiche le volet sur tablette et ordinateur, comme sur téléphone ; les joysticks reviennent au bord droit quand il est masqué.

## Retours sur le fraisage tactile — 8 décembre 2026 (après-midi)

- **Fraise Zekrya (Binya)** : fiche technique de la fraise chirurgicale Zekrya CHIR-151L-Z-PRIMA-10 (diamètre de la tête 1,6 mm, longueur de la tête 11 mm, longueur totale 28 mm). Appliqué : Ø 1,6 mm, partie travaillante 11 mm (au lieu de 6 mm). La longueur hors de la tête du contre-angle passe provisoirement de 10 à 11 mm, en attendant la mesure (question 65).
- **Fraise boule (Binya)** : « le bout de la fraise qui touche la dent peut s'enfoncer avant que le reste de la surface n'ait touché ». Tenue sur place, la fraise boule s'enfonce par sa pointe : seuls son col et la tête du contre-angle la retiennent. Décalée sur le côté de plus de 0,125 mm (`tuning.drilling.ballRideUpLeadMm`), toute la fraise remonte se poser sur la matière (décision du matin).
- **Message d'erreur à l'ouverture de l'artefact** : la version publiée le matin manquait d'un fichier (celui qui construit la 3D), oublié dans la liste envoyée. Republication avec tous les fichiers. Si la vue 3D (WebGL) ne peut pas démarrer sur un appareil, un message en français l'explique désormais.

## Angulation corrigée automatiquement — 8 décembre 2026 (soir)

- **Demande (Binya)** : « Quand la tête de la fraise ou le mandrin butent sur de l'os ou de la dent, change automatiquement la position du contre-angle vers une acceptable. »
- **Appliqué** : pendant le fraisage, si la tête du contre-angle ou la tige de la fraise touche l'os ou une dent, l'angulation tourne d'elle-même vers l'angulation libre la plus proche. La pointe de la fraise reste où elle est. Une pastille « Angulation corrigée » s'affiche pendant 2 s.
- **Réglages de jeu (non cliniques, `content/tuning.json`)** :
  - recherche jusqu'à 30° autour de l'angulation tenue, par pas de 2° ;
  - rotation à 90°/s au plus ;
  - marge de 0,5 mm : l'angulation retenue laisse la fraise descendre encore de 0,5 mm, et la tige peut ressortir par où elle est entrée.
- **Limite** : l'inclinaison maximale de l'instrument reste respectée. Si aucune angulation proche ne dégage la tête, rien ne tourne et le message « La tête du contre-angle touche une dent ou l'os… » s'affiche comme avant.
- **Correction technique liée** : la tige de la fraise est vérifiée à des endroits fixes le long de son axe, et non plus à des distances fixes de la pointe. Sans cela, après un enfoncement pendant lequel l'angulation avait tourné, la fraise boule restait coincée dans son trou au lieu de remonter vers le doigt.
- **Démo (`?demo=1`, toujours masquée)** : pendant l'enfoncement, la démo ramène aussi la fraise au-dessus du point si elle a glissé sur le côté. Elle s'arrête toujours à la section de couronne, faute de longueur de fraise (question 60).

## « Fraiser » en interrupteur, joysticks à droite — 8 décembre 2026 (soir)

- **Bouton « Fraiser » (Binya)** : un appui lance le fraisage, qui continue une fois le doigt levé ; le bouton affiche alors « Arrêter ». Un nouvel appui arrête le fraisage. Changer d'instrument arrête aussi le fraisage. Les boutons des autres instruments (syndesmotome, élévateur, davier) restent à tenir pendant le geste.
- **Position (Binya)** : sur tablette et ordinateur, le joystick d'angulation et le bouton « Fraiser » restent au bord droit, même quand le volet Options est ouvert. Le volet s'arrête au-dessus d'eux et son contenu défile. Sur téléphone, rien ne change.

## Axe d'extraction perpendiculaire au manche du davier — 8 décembre 2026 (soir)

- **Décision (Binya, réponse à la question 47)** : « il faut que l'axe d'extraction soit à la perpendiculaire de l'axe du manche du davier ».
- **Appliqué** : la traction au davier part à angle droit du manche, dans le sens du glisser à l'écran (vestibulaire, lingual, mésial, distal ou vers l'occlusal, selon le glisser). Elle ne part plus dans l'axe du manche. Un glisser exactement dans l'axe du manche fait tirer vers l'observateur, toujours à angle droit du manche.
- Le réglage `extraction.dragSteer` (traction à mi-chemin entre le manche et le glisser) est supprimé.
- **Pas changé** (le 8/12) : le davier reste dessiné comme un instrument droit. **Changé le 9/12 (question 70)** : davier mandibulaire, mors à angle droit du manche.

## Démo : racines séparées, couronne sortie en vestibulaire — 8 et 9 décembre 2026

- **Demande (Binya, 8/12/2026)** : intégrer à la démo la conduite validée, pour montrer à l'opérateur comment faire. Le bloc des deux racines est impossible sans corticale linguale (question 66) : la démo montre les racines séparées.
- **Abaissement de la corticale vestibulaire (Binya, question 62)** : nouvelle étape 3, avant la section de couronne. La fraise boule est tenue dans l'axe du futur trait de Zekrya, depuis le vestibulaire. Elle enlève l'os qui arrêterait la tête du contre-angle avant le bout du trait. La démo retire environ 265 mm³ de plus que sans cette étape (509 mm³ au total à la fin de la section, os et dent). La Zekrya va au bout du trait : il reste environ 1,4 mm de dent côté lingual.
- **Luxation de la couronne** : l'élévateur est placé dans le trait de section, entre la couronne et les racines. L'abaissement a enlevé la paroi vestibulaire de la gouttière, où il était placé avant. Seule la couronne est mobilisée.
- **Retrait de la couronne (Binya, 9/12/2026, question 67)** :
  - la couronne sectionnée est coincée sous le bombé distal de la 37. Elle sort vers le vestibulaire, après fraisage de l'os sur son chemin à la fraise boule ;
  - la démo cherche la sortie jusqu'à 90° de l'axe de la 38 (`exitConeDeg` dans `content/demo.json`). La sortie retenue a environ 200 mm³ d'os sur son chemin, dont 0,6 mm³ de corticale linguale ;
  - davier à racines (mors fins), comme pour une couronne séparée (question 49).
- **Choix de l'axe de sortie** (couronne et racines) : parmi les directions où la 37 et les autres pièces laissent passer, la démo prend celle qui a le moins d'os sur son chemin. La corticale linguale compte mille fois plus que le reste (nerf lingual). Le davier est tenu le manche en travers de cette sortie (traction à angle droit du manche, question 47). L'os sur le chemin est fraisé avant la traction, la boule arrivant à rebours de la sortie.
- **Racines (Binya, question 66 ; septum à la fraise, 8/12/2026)** :
  - la racine distale d'abord : élévateur sur sa face distale, puis davier à racines dans son axe ;
  - puis la racine mésiale : élévateur sur sa face vestibulaire, réduction du septum à la fraise boule, puis davier, la racine étant basculée vers le distal dans l'alvéole libérée.
- **Réglages de la démo (non cliniques)** :
  - le davier prend la pièce même à 1,5 mm de son centre, et avec un manche jusqu'à 15° de l'angle droit quand les parois l'arrêtent ;
  - pendant le fraisage d'une sortie, la boule peut rester jusqu'à 15° de l'axe de sortie : seul son centre coupe ;
  - un point de ce fraisage que l'instrument n'atteint pas est laissé, et c'est la traction qui dit si l'os restant bloque encore.

## Démo : couronne seule, racines déjà séparées, ligament virtuel — 9 décembre 2026

- **Chemin de sortie de la couronne fraisé à nouveau** : si la couronne reste retenue par l'os après un premier fraisage de sa sortie, la démo fraise à nouveau ce chemin, la boule tenue comme la main arrive (au plus deux fois de plus). Si elle reste bloquée, la démo s'arrête avec « la couronne reste bloquée : l'os de son chemin de sortie n'a pas pu être entièrement fraisé ».
- **Os qui cède (Binya, question 68)** : jusqu'à 12 mm³ d'os sur le trajet d'un fragment ne le retiennent plus (`extraction.yieldBoneMm3`), pour la démo comme pour l'opérateur.
- **Deux rotations de l'élévateur dans le trait** : une rotation ne casse le pont de dent que près de la lame. Tant qu'une pièce traverse encore le plan de section, la démo replace l'élévateur au pont restant et tourne à nouveau (quatre rotations au plus). La racine mésiale ne part plus avec la couronne.
- **Racines déjà séparées** : sur ce cas, la section de la couronne passe au niveau de la furcation. L'étape « séparer les racines » le dit dans la légende, au lieu de fraiser dans le vide, et la démo passe à la luxation de la racine distale.
- **Élévateur sur une racine** : la lame est posée le long de la face de la racine, tenue comme la main arrive depuis la bouche.
- **Ligament virtuel (Binya, question 69)** :
  - autour des 6 mm cervicaux des racines de la 38 (hors de l'espace entre les racines), le ligament a l'épaisseur de la lame de l'élévateur plus deux voxels (1 mm) ;
  - il est dessiné avec l'os : on ne le voit pas ;
  - la lame des élévateurs y glisse, et la démo le fraise comme de l'os quand il est sur le passage de la fraise.
- **Davier mandibulaire (Binya, question 70)** : les daviers ont les mors à angle droit du manche. La traction reste à angle droit du manche (question 47) : elle peut suivre les mors. Dans la démo, une sortie à moins de 45° de l'opérateur (la racine distale, presque dans l'axe de la vue) est tirée le long des mors, entrés à rebours de la sortie. Une sortie plus de côté (la couronne, vers le vestibulaire) est tirée de côté, les mors entrés au plus près de l'axe d'accès. Remplace la règle du manche penché de 12° au plus.
- **Mors du davier dans le ligament virtuel** : comme les élévateurs, les mors glissent dans l'espace du ligament autour d'une racine, pour la saisir sous le collet.
- **Élévateur sur la racine mésiale** : à la verticale de la racine mésiale se trouve le bombé distal de la 37 (la 38 est mésio-angulée). La lame est inclinée le long de la face vestibulaire, manche vers le distal, juste assez pour que la ligne d'arrivée passe à côté de la 37 (45° au plus). Là où, au-dessus de la racine, l'instrument ne peut pas s'incliner sans s'engager, la démo le pose au plus près, puis l'oriente une fois engagé, avant de le tourner.
- **Racine mésiale (Binya, question 71)** : sur une racine luxée, 30 mm³ d'os cèdent sur son chemin (`extraction.yieldBoneRootMm3`, 12 mm³ pour la couronne). La démo réduit d'abord à la fraise boule ce qu'elle atteint du septum, puis tire au davier ; si la racine reste retenue, elle fraise à nouveau son chemin (comme pour la couronne).
- **Démo de nouveau visible (Binya : « intègre-la dans le modèle pour montrer à l'opérateur comment faire »)** : le bouton « Démo du geste » revient dans le volet d'options, maintenant que la démo va jusqu'au bout (couronne, racine distale, racine mésiale). Annule la mise en attente du 7 décembre.
- **Messages d'arrêt de la démo** : « l'instrument n'avance plus » remplace « la fraise n'avance plus », qui s'affichait aussi pour le davier et l'élévateur ; une racine retenue est nommée « la racine ».

## Démo jouée comme une animation, os fraisé avant la section — 9 décembre 2026 (soir)

- **Démo jouée comme une animation (Binya, 9/12/2026)** : Binya restait bloqué à l'étape du davier, sans message. La démo pilotait des joysticks virtuels en pixels d'écran : sur un écran étroit, la rotation de l'élévateur butait sur le bord de l'écran et la démo s'arrêtait. Désormais la démo tient elle-même l'instrument dans le repère du volume : pointe, axe, appui, rotation du levier en degrés, direction de traction du davier. Le simulateur fait son fraisage, sa luxation et son extraction habituels sur cette position, quel que soit l'écran. Entre deux points, la main remonte de 6 mm le long de l'instrument, passe au-dessus du point suivant, puis redescend. Les joysticks sont masqués pendant la démo.
- **Tout le fraisage osseux avant la section de la couronne (Binya, 9/12/2026)** : « il y a du fraisage osseux qui ne sert à rien et qui est terminé après le fraisage de la dent, alors qu'il devrait être fini directement avant ». Une nouvelle étape 4, « Dégagement de la sortie de la couronne », suit l'abaissement de la corticale vestibulaire :
  - la sortie de la couronne est calculée alors que la dent est encore entière, sur la couronne telle qu'elle sortira : la 38 au-dessus du plan cervical, au-delà du rayon de la fraise Zekrya ;
  - la sortie est choisie comme pour le retrait (question 67, jusqu'à 90° de l'axe de la 38), et l'os sur son chemin est fraisé à la fraise boule ;
  - si cet os cède à la luxation (12 mm³ au plus, question 68), l'étape le dit et ne fraise rien ;
  - sur le cas actuel, l'étape 4 enlève environ 68 mm³ d'os. Au retrait de la couronne (étape 8), il ne reste que 2,8 mm³ sur son chemin : le davier saisit et tire sans nouveau fraisage.
  - La boule touche un peu la couronne en dégageant l'os qui la longe (environ 10 mm³ de dent) ; cette dent part avec la couronne.
- La démo compte maintenant 13 étapes.
- **Réglages non cliniques** (`animation` dans `content/demo.json`) : main à 15 mm/s, inclinaison à 60°/s, rotation du levier à 30°/s.

## Démo validée par Binya — 9 décembre 2026 (soir)

- **Validation (Binya, 9/12/2026)** : « Bravo, on y est. […] à part ça, on est sur une très bonne démo. »
- **À corriger plus tard : ostéotomie trop large (Binya, 9/12/2026)** : « l'ostéotomie est quand même vraiment trop élevée comparé à ce qu'il y a besoin et à ce qui est nécessaire pour pouvoir enlever la dent ». Pour mémoire, sur le cas actuel la démo enlève environ 437 mm³ d'os au total, dont 68 mm³ pour dégager la sortie de la couronne (étape 4). Pas encore traité : à reprendre avec Binya (quelle quantité d'os, à quels endroits).

## Couronne dégagée jusqu'à la jonction émail-cément ; erreurs non simulées — 9 décembre 2026 (nuit)

- **Erreurs de M2 non simulées (Binya, 9/12/2026)** : « on oublie ces erreurs, on fera juste un petit encarté qui les rappellera ». Un encart « Non simulées — à garder en tête », sous la liste des erreurs détectées, rappelle :
  - la fracture radiculaire ;
  - l'ostéotomie distale excessive ;
  - le fragment oublié ;
  - le déplacement d'un fragment dans l'espace sous-mandibulaire ;
  - l'ostéotomie excessive / risque de fracture mandibulaire.
  Les noms viennent de `content/errors.json` ; la liste est dans `content/ui.json` (`errorsPanel.notSimulated`).
- **Niveau osseux trop élevé (Binya, 9/12/2026)** : « on corrigera le niveau osseux trop élevé plus tard ». Toujours en attente.
- **La fraise boule atteint la jonction émail-cément (Binya, 9/12/2026)** : « je veux que dans la démo la fraise atteigne directement la jonction émail-cément, sans laisser d'os en contact avec la couronne ». À l'étape 4, après le chemin de sortie de la couronne, la boule fait le tour de la couronne, de haut en bas, jusqu'à la jonction :
  - chaque boule est posée contre la couronne, sur l'os (ou le ligament virtuel) qui la touche ; elle n'entame l'émail que d'une pellicule (0,15 mm) ;
  - la main amène la boule le long de son axe : la planification vérifie que la boule passe le galbe de la couronne sans le couper, que le col de la fraise ne touche aucune dent, et que la tête du contre-angle a la place. Sinon la fraise est inclinée, la tête écartée de la couronne (15° ou 30°, et 15° le long de la couronne ; réglages non cliniques) ;
  - la boule reste 0,7 s à chaque point (`animation.dwellS` dans `content/demo.json`, non clinique) : au bord de la boule, l'os collé à la couronne ne la retient pas et serait sinon à peine coupé ;
  - **jamais côté lingual** : un premier essai qui faisait le tour complet a perforé la corticale linguale au coin disto-lingual (erreurs pendant la démo). La boule ne travaille que sur la moitié vestibulaire de la couronne, distal compris.
- **Résultat sur le cas actuel** (os ou ligament au contact de la couronne au-dessus de la jonction, au début de la section) :
  - vestibulaire : 365 → 33 voxels ;
  - distal : 495 → 300 voxels, surtout le coin disto-lingual, laissé exprès ;
  - lingual (363) et mésial (623) : inchangés. Côté mésial, la boule toucherait la 37. Question 72 posée à Binya.
  - La démo va jusqu'au bout sans erreur (3 extractions, aucun fragment). Os retiré au total : 452 mm³ (437 avant).

## Zekrya sans angulation automatique — 10 décembre 2026

- **Demande de Binya (10/12/2026)** : « contrairement à la fraise boule, la zekrya ne doit pas bénéficier de changement d'angulation automatique ». L'angulation corrigée automatiquement (8 décembre 2026) ne s'applique plus qu'aux fraises boules. Avec la Zekrya, l'angulation reste celle que donne l'opérateur : quand la tête du contre-angle bute, la fraise s'arrête de descendre, sans que l'angulation change.

## Mandibule qui s'écarte en vestibulaire derrière la 37 ; tracé de la décharge — 10 décembre 2026

- **Défaut signalé par Binya (10/12/2026)** : « la mandibule dévie un petit peu en vestibulaire. L'os, la branche montante dévie en vestibulaire, une fois que la 8 est dépassée. » Le modèle avait une face vestibulaire parfaitement droite de la 36 jusque derrière la 38, et seulement 3 mm d'os vestibulaire au-dessus de la couronne de la 38.
- **Consigne de Binya** : « base-toi sur les articles scientifiques et sur les données moyennes ». Valeur retenue, validée par Binya (« oui ») :
  - os vestibulaire au-dessus d'une 38 mésio-angulée, position B, région supérieure : 4,85 ± 3,06 mm (inclinaison vestibulaire, n = 44) et 6,21 ± 3,27 mm (inclinaison linguale, n = 57), soit une moyenne pondérée de **5,6 mm** (Zambrano-De la Peña 2020, doi:10.1007/s00276-020-02447-1) ;
  - la 38 incluse est le plus souvent plaquée côté lingual : 87 % de 110 dents (Ge 2016, doi:10.1038/srep16375) ;
  - l'os vestibulaire s'épaissit vers l'arrière et est le plus large en distal de la 7 (Flores-Villamarín 2025, J Clin Exp Dent).
  - Les angles branche montante / plan sagittal médian (Kheir & Kau 2014, doi:10.4103/2231-0746.133073) ne sont pas utilisés : ils sont pris sur le bord basilaire (condylion, gonion, menton), pas sur la rangée des molaires.
- **Ce que fait le modèle** :
  - à partir du centre de la 37, la face vestibulaire du corps et de la branche montante s'écarte progressivement ; la rampe est finie juste après le distal de la 37 ;
  - l'écart est calculé à la génération du cas, pour que l'os au-dessus de la 38, à la hauteur de sa jonction émail-cément, mesure 5,6 mm. Il vaut 2,76 mm sur le cas actuel ;
  - la face linguale ne bouge pas.
  - Paramètres : `mandible.buccalPlateOver38CejMm`, `buccalFlareStartXMm`, `buccalFlareEndXMm` dans `content/case-procedural.json`. Mesures du cas : `buccalPlateCejMm`, `buccalFlareMm`.
- **Décharge du lambeau (M3), validée par Binya (« oui »)** :
  - l'incision droite derrière la 37 se prolonge sur le bord antérieur de la branche montante, **côté vestibulaire, le long de la ligne oblique externe** ;
  - elle mesure **15 à 19 mm** en tout derrière la 37 ;
  - une incision qui part en lingual est une erreur (nerf lingual).
  - Sources : lambeau de Ward, dont l'incision distale va « posteriorly and buccally along the line of external oblique ridge » ; lambeau de Koener, dont l'incision distale commence près de la ligne oblique externe, sur la face latérale, et mesure 0,75 pouce, soit environ 19 mm (Kumar 2014, doi:10.4103/0976-237X.132308).
- **Conséquence sur la démo (question 73)** : elle retire 1038 mm³ d'os au lieu de 452, surtout pour faire de la place à la tête du contre-angle pendant la section de la couronne. La démo va jusqu'au bout sans erreur (3 extractions, aucun fragment). Binya (10/12/2026) : « Accepter le gros fraisage, on gérera cela par la suite ». À reprendre avec la correction du niveau osseux.

## Mandibule anatomique (approche A) — 10 décembre 2026

- **Demande de Binya (10/12/2026)** : « je ne suis pas convaincu de la forme de l'os […] il ne se décale pas vraiment en vestibulaire […] je veux que la mandibule soit réaliste ». Sources demandées : le cours d'ostéologie (OSTEOLOGIE_CRANE_FACE_2A_2022, partie 2) et la littérature anatomique.
- **Approche choisie par Binya** : « essaie A, puis B si on n'est pas satisfait ». A = mandibule procédurale construite à partir de coupes anatomiques sourcées ; B = maillage d'atlas ; C = CBCT réel. Document de conception : `docs/superpowers/specs/2026-12-10-mandibule-realiste-design.md`.
- **Ce que fait le modèle** (`src/anatomy/procedural/mandible.ts`) :
  - **corps** : trois coupes vestibulo-linguales (en distal de la 36, au centre de la 37, en distal de la 37), avec la forme en poire du cours : crête étroite, renflement vestibulaire au niveau de la ligne oblique externe, concavité linguale sous la ligne mylo-hyoïdienne (fosse sous-mandibulaire), bord basilaire arrondi. Les coupes sont interpolées entre elles ;
  - **ligne oblique externe** : un relief vestibulaire qui monte d'avant en arrière et rejoint le bord antérieur de la branche montante ;
  - **plate-forme vestibulaire** (« buccal shelf ») derrière la 37, calculée pour garder 5,6 mm d'os vestibulaire au-dessus de la jonction émail-cément de la 38 (décision du 10/12/2026). Elle vaut 2,7 mm sur le cas actuel ;
  - **branche montante** : une lame décalée en vestibulaire par rapport à la rangée des dents, de 6,5 mm d'épaisseur à la hauteur de la lingula. Le bord antérieur monte en s'inclinant vers l'arrière. Derrière, une petite fosse rétromolaire et la crête temporale. Sa face interne (linguale) part verticalement de la crête linguale, dans le prolongement de la table linguale de la 38, et ne s'amincit que plus haut, vers la lingula. Un premier essai où elle s'écartait vers le vestibulaire dès la crête mettait la face linguale à 1 mm du milieu de la face distale de la 38 : la démo la perforait (« perforation de la corticale linguale ») à l'étape 2 ;
  - le volume du cas descend jusqu'au bord basilaire (4 mm de plus vers le bas).
- **Valeurs moyennes contrôlées par les tests** (moyenne ± écart-type ; le cas doit rester dans cet intervalle) :

  | Mesure                                   | Littérature   | Cas actuel | Source                                                          |
  | ---------------------------------------- | ------------- | ---------- | --------------------------------------------------------------- |
  | Largeur de crête, 37                     | 14,0 ± 2,7 mm | 13,7 mm    | Alqutaibi 2024, doi:10.1002/cre2.858                            |
  | Largeur à la base alvéolaire, 37         | 13,0 ± 2,7 mm | 10,7 mm    | Alqutaibi 2024                                                  |
  | Concavité linguale, 37                   | 2,1 ± 0,8 mm  | 2,1 mm     | Alqutaibi 2024                                                  |
  | Crête → canal, 37                        | 15,0 ± 3,0 mm | 17,0 mm    | Basheer Taha 2024, doi:10.1016/j.sdentj.2024.02.016             |
  | Canal → bord basilaire, 37               | 6,6 ± 2,0 mm  | 5,5 mm     | Basheer Taha 2024                                               |
  | Canal → bord basilaire, 38               | 9,5 ± 3,0 mm  | 8,7 mm     | Basheer Taha 2024                                               |
  | Corticale vestibulaire → canal, 37       | 5,2 ± 1,3 mm  | 5,5 mm     | Basheer Taha 2024 ; Levine 2007, doi:10.1016/j.joms.2006.05.056 |
  | Os vestibulaire, racine distale de la 37 | 6,5 ± 1,5 mm  | 6,6 mm     | Sreenivasagan 2021, doi:10.1016/j.ortho.2021.06.001             |
  | Épaisseur de la branche montante         | 6,5 ± 1,6 mm  | 6,5 mm     | Tay & Ngeow 2026, doi:10.1016/j.ijom.2026.04.040                |

  Hauteur de la lingula : 6,2 mm au-dessus du plan d'occlusion (Andrade 2024, doi:10.1007/s12663-023-02072-6). Profondeur de l'os à 4 et 6 mm en vestibulaire de la 37 : Nucera 2017, doi:10.2319/011117-34.1.

- **Valeurs encore « à valider »** (question 74) : courbure du bord antérieur de la branche montante, longueur du triangle rétromolaire (8 mm), profondeur de la fosse rétromolaire (1,5 mm), hauteur de la ligne mylo-hyoïdienne et forme des coupes en distal de la 36.
- **Rendu** : les voxels de gencive qui chevauchent la surface de l'os portent maintenant la densité partielle de l'os. Avant, sous la gencive, la surface de l'os tombait toujours entre deux voxels et la plate-forme vestibulaire, en pente douce, montrait des rayures horizontales.
- **Conséquence sur la démo (question 75)** : elle va sans erreur jusqu'à l'étape 7, puis la couronne reste bloquée par la base du bord antérieur de la branche montante (16 mm³ d'os que la fraise ne peut pas atteindre). Binya (10/12/2026) : « on peut prendre en compte la dilatation de l'os lors de la mobilisation » : l'os qui cède à la luxation de la couronne passe de 12 à 18 mm³. La démo va alors jusqu'au bout sans erreur (3 extractions, aucun fragment) ; elle retire 939 mm³ d'os (1038 avec l'ancienne mandibule).

## Mandibule d'une vraie mandibule scannée (approche B, essai) — 10 décembre 2026

- **Demande de Binya (10/12/2026)** : « je préfère essayer l'autre option », puis « zenodo » pour la source. L'approche A reste disponible : `mandible.model` vaut `"atlas"` (B) ou `"procedural"` (A) dans `content/case-procedural.json`.
- **Source** : Kızılay, Kopuz, Çorumlu, Akçer, Eldiven (2026). _3D Mandible Model Generated from Real Bone Scanning Data for Anatomy Education._ Zenodo, doi:10.5281/zenodo.21361756, licence CC BY 4.0 (réutilisation permise en citant les auteurs). Fichier `mab1.stl` : une mandibule sèche d'adulte scannée, sans dents (alvéoles vides), sans 38. Seule la région postérieure gauche est utilisée.
- **Traitement** (hors ligne, `scripts/atlas/build_mandible_sdf.py`, réglages dans `scripts/atlas/params.json`) :
  1. on garde la mandibule et on retire le socle d'impression ;
  2. on place l'alvéole de la 37 du spécimen sur la 37 du cas, la crête alvéolaire à la hauteur de la crête du cas. L'axe mésio-distal du cas suit le corps du spécimen en distal de la 37, qui s'écarte vers la branche montante (direction tournée de 23° vers le vestibulaire par rapport à la rangée des dents ; sinon les racines de la 38 sortaient de l'os côté lingual) ;
  3. on comble les alvéoles vides jusqu'à la crête voisine, et le tunnel du canal ;
  4. on enregistre la distance à la surface de l'os sur une grille de 0,5 mm (`content/atlas-mandible.json`, 0,8 Mo).
- **Ce que le simulateur ajoute à l'os scanné** (`src/anatomy/procedural/generateCase.ts`, `atlasMandible.ts`) :
  - **os alvéolaire autour des racines de la 37 et de la 38** : 1,5 mm (`atlasAlveolarBoneMm`, **à valider**), parce que le spécimen a perdu ses dents et n'a jamais eu de 38 ;
  - **élargissement vestibulaire** en distal de la 37 : le spécimen, sans 38, est plus étroit qu'une mandibule qui porte une 38 incluse. Les surfaces vestibulaires sont poussées vers le vestibulaire jusqu'à ce qu'il y ait 5,6 mm d'os au-dessus de la jonction émail-cément de la 38 (valeur validée, Zambrano-De la Peña 2020). Il faut 5,8 mm. L'élargissement s'arrête au-dessus de la couronne de la 38 : plus haut, la branche montante garde l'épaisseur du spécimen ;
  - **canal** : celui du spécimen est comblé, il est donc placé par le simulateur. Il suit les corticales de l'os scanné : 1,37 mm de la corticale linguale à l'apex le plus profond de la 38 (Meyyappan 2025), 5,2 mm de la corticale vestibulaire à la 37 (Basheer Taha 2024), entre les deux en ligne droite ; derrière la 38 il remonte avec le bord basilaire du spécimen. Sa hauteur garde 2,0 mm entre l'apex et le toit du canal (valeur validée).
- **Comparaison avec les moyennes publiées** (mêmes mesures que pour l'approche A ; le spécimen est une seule mandibule, il n'est pas tenu aux moyennes) :

  | Mesure                                     | Littérature         | A       | B       |
  | ------------------------------------------ | ------------------- | ------- | ------- |
  | Largeur de crête, 37                       | 14,0 ± 2,7 mm       | 13,7 mm | 13,1 mm |
  | Largeur à la base alvéolaire, 37           | 13,0 ± 2,7 mm       | 10,7 mm | 11,8 mm |
  | Concavité linguale, 37                     | 2,1 ± 0,8 mm        | 2,1 mm  | 2,8 mm  |
  | Crête → canal, 37                          | 15,0 ± 3,0 mm       | 17,0 mm | 16,5 mm |
  | Canal → bord basilaire, 37                 | 6,6 ± 2,0 mm        | 5,5 mm  | 3,8 mm  |
  | Canal → bord basilaire, 38                 | 9,5 ± 3,0 mm        | 8,7 mm  | 7,4 mm  |
  | Corticale vestibulaire → canal, 37         | 5,2 ± 1,3 mm        | 5,6 mm  | 5,2 mm  |
  | Os vestibulaire, racine distale de la 37   | 6,5 ± 1,5 mm        | 6,6 mm  | 9,2 mm  |
  | Épaisseur de la branche montante (lingula) | 6,5 ± 1,6 mm        | 6,6 mm  | 3,7 mm  |
  | Os lingual à mi-racine de la 38            | mince (Gumber 2023) | 1,8 mm  | 3,3 mm  |
  | Os vestibulaire à mi-racine de la 38       | 4,0 ± 1,5 mm        | 5,6 mm  | 5,9 mm  |

  En B, le canal → bord basilaire sous la 37 et l'épaisseur de la branche montante sont sous l'intervalle, l'os vestibulaire de la racine distale de la 37 au-dessus (l'élargissement commence au centre de la 37). L'épaisseur de la branche montante est mesurée au bord haut du volume (hauteur de la lingula) : à vérifier sur l'image.

- **Tests** : l'approche A reste le cas par défaut et garde tous ses tests. Le cas B (`public/cases/atlas`, `?cas=atlas`) est vérifié sur les valeurs qui le construisent (apex → canal, corticales → canal, os vestibulaire au-dessus de la 38, canal dans l'os, source et licence citées).
- **Démo sur le cas B** : elle va jusqu'au bout sans erreur (3 extractions, aucun fragment), mais retire 1 417 mm³ d'os contre 939 avec A : l'os vestibulaire est plus épais (spécimen plus élargissement) et le bord antérieur de la branche montante du spécimen couvre toute la couronne de la 38 (en A, le haut de la couronne affleure).
- **Décision de Binya (10/12/2026)** : « On part sur A ». La mandibule construite (approche A) reste le cas du simulateur. Le code de l'approche B et le cas `atlas` (`?cas=atlas`) restent dans le dépôt, sans être utilisés ; la page privée de l'essai B n'est plus mise à jour.
- **Questions ouvertes** : question 76 (essai B seulement).

## M3, partie 1 : incision, décollement, écarteur — 10 au 14 décembre 2026

- **Plus de « lambeau simulé »** : la gencive n'est plus masquée quand on prend une fraise. Il faut inciser (bistouri lame 15, touche B), décoller (décolleur de Molt, D) puis poser l'écarteur (écarteur de Minnesota, E) avant de fraiser. Même geste au doigt et à la souris : appuyer et glisser sur le champ, comme pour la fraise.
- **Lambeau de référence** (calculé sur le cas, `src/anatomy/procedural/flapLandmarks.ts`) :
  - **intrasulculaire vestibulaire** du mésial au distal de la 37 (Binya, question 15) ;
  - **crête** : depuis le distal de la 37, au milieu vestibulo-lingual de la couronne de la 38, jusqu'au contour distal de la 38 ou jusqu'à l'endroit où l'os sous la gencive remonte (bord antérieur de la branche montante), selon ce qui vient en premier. Elle ne s'arrête plus à 15–19 mm : découvrir toute la couronne de la 38 passe d'abord (Binya : « décoller un peu en distal »). Cas A : 21,6 mm ;
  - **trait distal, cas A** : décision de Binya (14/12/2026), « lambeau plus distal ». Après la crête, le trait part côté vestibulaire et continue en distal jusqu'au bout de l'os fraisé par la démo : 8 mm au-delà du contour distal de la 38 (`flap.ridgeTraitPast38Mm`, 7,5 mm mesurés + 0,5 mm, **à valider**). Il fait 14,7 mm ; crête et trait distal font **36,3 mm**, environ deux fois les 15–19 mm de Kumar 2014 (question 77) ; avec l'intrasulculaire (11,1 mm), le trait complet fait 47,4 mm. 8,8 mm du trait distal passent sur le sommet de la branche montante, que le volume coupe à nu. Sur 7,8 mm (16 points sur 31), il n'y a pas de gencive à moins de 1 mm : ces points ne sont pas notés ;
  - **trait distal, cas B** : la décharge de 4 mm au moins sur le bord antérieur de la branche montante est conservée ;
  - une première tentative (allonger la décharge vers le haut de la branche montante) a été abandonnée : au-delà de 8 mm, la décharge redescendait et ne découvrait toujours pas l'os fraisé.
- **Incision** : un trait est réussi quand 80 % de ses points (tous les 0,5 mm) ont une coupe à moins de 1 mm (réglages non cliniques). Les points sans gencive autour ne sont pas notés (choix du simulateur). Un trait qui part en lingual est une erreur majeure : on mesure la **distance** en lingual de la ligne de crête et de la décharge, au-delà de 2 mm (`flap.lingualIncisionMarginMm`, **à valider**, question 78), plutôt qu'un angle comme dans la spécification : un trait courbe a plusieurs angles, une distance se mesure partout.
- **Décollement** :
  - le décolleur soulève, de proche en proche, la gencive reliée à un bord déjà incisé ou déjà décollé, sans traverser une coupe ;
  - **enveloppe** du lambeau : côté vestibulaire de la 37 en mésial, jusqu'à 0,5 mm au-delà du bout du trait distal. L'enveloppe n'est plus fixée à 19 mm derrière la 37 comme dans le plan : elle suit le lambeau de référence ;
  - **déchirure** (erreur mineure) : seulement quand la pointe appuie au-delà d'un bord non incisé, ou sur de la gencive attachée à la 37 là où l'intrasulculaire n'a pas été faite. Conséquence : un trait oublié ne déchire pas si la pointe reste dans le lambeau ; c'est le rappel « incision incomplète » qui le signale (question 81) ;
  - **bande linguale** : Binya (11/12/2026), « on peut décoller un peu en lingual aussi ». Une bande de 6 mm en lingual de la crête est décollée et repliée, jusqu'au contour lingual de la couronne de la 38 (`flap.distalLingualStripMm`, mesuré sur le cas A, **à valider**, question 79). Elle reste soulevée ; aucun écarteur n'est glissé côté lingual (Pichler 2001).
- **Écarteur** : posé côté vestibulaire, sur l'os au pied du lambeau ; il tient le lambeau écarté pendant tout le fraisage. Retiré, le lambeau retombe. Un écarteur posé côté lingual est une erreur majeure.
- **Fraise et gencive** : seule la **pointe** de la fraise compte. Si de la gencive non décollée est à la pointe, la fraise ne coupe pas et le rappel « Décollez d'abord le lambeau. » s'affiche ; si le lambeau n'est pas tenu, « Posez l'écarteur. ». Ce sont des rappels, pas des erreurs.
- **Démo** : elle commence par trois étapes (incision, décollement, écarteur) ; 16 étapes au total.
- **Pas d'os lingual au fraisage** : Binya (14/12/2026), « on n'est même pas censé toucher l'os lingual lors du fraisage ». Pour la démo, l'os lingual est tout l'os situé en lingual du milieu vestibulo-lingual de la 38. La gouttière distale et le trait de section de la couronne s'arrêtent avant cet os ; la gouttière distale finit maintenant juste en vestibulaire du milieu de la face distale. La démo complète n'enlève aucun voxel d'os lingual (vérifié par les tests). En pratique libre, seule la perforation de la corticale linguale reste une erreur (question 80).
