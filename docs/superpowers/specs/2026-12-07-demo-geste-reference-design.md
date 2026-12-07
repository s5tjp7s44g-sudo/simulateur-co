# Démo du geste de référence : ostéotomie et odontosection de la 38

Conception validée par étapes avec Binya le 7/12/2026 (option A).

## Intention

- **Pour Binya, d'abord** : voir le mouvement « idéal » que le logiciel attend de l'utilisateur, pour vérifier qu'il correspond à ce qu'elle enseigne.
- **Pour les étudiants, ensuite** : regarder le geste de référence avant de s'exercer.
- Aujourd'hui, le logiciel n'a aucun geste idéal : il est en mode libre et ne fait que signaler les erreurs. La démo **crée** la référence, que Binya valide. Plus tard, elle servira de « solution de référence » pour le débriefing (spec §10.3 : comparaison de l'os retiré en trop ou en moins).

## Le geste de référence (contenu clinique)

| #   | Étape                      | Contenu                                                                                                                                                                                                                                                                                                              | Source                                                                                                                                                                                                                                                                                                       |
| --- | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Gouttière vestibulaire     | Fraise boule Ø 2,3 mm, irrigation en marche. Gouttière le long de la face vestibulaire de la couronne de la 38, jusqu'à la ligne cervicale de la 38. Pas d'os retiré en vestibulaire de la 37.                                                                                                                       | Binya 7/12/2026 (gouttière à la fraise boule) ; profondeur jusqu'à la ligne cervicale : proposition de Claude d'après Ahmed 2026 (gouttière au niveau de la jonction émail-cément), acceptée par Binya ; fraise boule pour l'os : Binya 5/12/2026 ; 37 : consensus Sun 2026 (doi:10.1038/s41368-025-00413-4) |
| 2   | Prolongement distal        | La gouttière continue en distal de la couronne et **s'arrête au milieu de la face distale** (le point le plus distal), bien avant l'angle disto-lingual.                                                                                                                                                             | Binya 7/12/2026 (question 1 de la conception) ; nerf lingual : Yadav 2014 (doi:10.1016/j.ijom.2014.01.013), spec §5 étape 3                                                                                                                                                                                  |
| 3   | Section couronne / racines | Fraise fissure. Trait dans le plan de section validé (ligne cervicale, perpendiculaire au grand axe : question 31, disque violet). Du vestibulaire vers le lingual, **en laissant environ 1 mm de dent côté lingual**.                                                                                               | Binya 7/12/2026 (1 mm) ; spec §5 étape 4                                                                                                                                                                                                                                                                     |
| 4   | Fracture contrôlée         | Élévateur dans le trait, rotation : la couronne se sépare.                                                                                                                                                                                                                                                           | Spec §5 étape 4                                                                                                                                                                                                                                                                                              |
| 5   | Retrait de la couronne     | Davier (le minimum pour accéder aux racines ; pas le sujet de la démo). **Si la couronne est bloquée, la gouttière est élargie en distal**, puis nouvelle tentative.                                                                                                                                                 | Séquence 50 b ; couronne bloquée : Binya 7/12/2026 (question 2 de la conception)                                                                                                                                                                                                                             |
| 6   | Séparation des racines     | Fraise fissure dans le plan proposé (disque orange, question 50 b), **coupée sur toute l'épaisseur, sans pont lingual** : le trait est dans la longueur de la racine, le nerf lingual n'est pas concerné. Le trait descend le long des racines en restant à distance du canal (règle « nerf alvéolaire inférieur »). | Binya 7/12/2026                                                                                                                                                                                                                                                                                              |
| 7   | Racines séparées           | Pas de fracture : les deux racines sont déjà deux fragments. Fin de la démo.                                                                                                                                                                                                                                         | Binya 7/12/2026                                                                                                                                                                                                                                                                                              |

Les valeurs cliniques (1 mm, fraises, profondeur au collet) vont dans `content/demo.json`, chacune avec sa `source`. Les phrases affichées sont en français dans le même fichier.

## Objectifs

- Un bouton « Démo » lance la séquence sur un cas neuf.
- La démo passe **par les mêmes commandes que l'utilisateur au joystick** : position du manche (pointeur), angulation (`tools.setTilt`), profondeur (curseur), appui sur l'action. Ensuite, le chemin est le même que pour l'utilisateur : `computePose` → `moveBur` / `settleBur` → `applyDrill`, butée de la tête, délai d'une seconde, irrigation, règles d'erreur. **Aucune téléportation** : `debug.drillAt` n'est pas utilisé.
- On **voit les commandes bouger** : boutons des joysticks, curseur de profondeur, bouton « Fraiser » allumé, inclinaison affichée. L'intention de Binya est de comprendre le mouvement attendu de l'utilisateur. Sur ordinateur, les joysticks s'affichent pendant la démo, même si l'option est décochée.
- Une légende par étape (titre + une ou deux phrases + source). Commandes : pause / lecture, étape suivante, étape précédente, quitter. Vitesse ×1 par défaut (temps réel, avec le délai d'une seconde), ×4 en option.
- Le trajet est **calculé à partir du cas** (repères `axis38`, `rootSectionPlane`, volume), pas écrit en coordonnées. Il reste juste si le cas change.
- La démo se termine sans aucune erreur détectée.

## Non-objectifs

- Pas d'incision, de lambeau, de révision ni de suture (jalon M3).
- Pas de démonstration de l'extraction des racines (on s'arrête une fois les racines séparées ; le retrait de la couronne est montré seulement pour accéder aux racines).
- Pas de notation ni de comparaison avec l'étudiant (plus tard, à partir de la même référence).
- Pas de démo à la souris : la démo montre les joysticks, mode de test de Binya.

## Anti-objectifs (échec même si « ça marche »)

- Une démo qui coupe par un chemin que l'utilisateur ne peut pas reproduire avec les commandes (fraise téléportée, butée ignorée, tête du contre-angle traversant la 37).
- Une démo qui déclenche une erreur (37, canal, irrigation, corticale linguale, nerf).
- Une démo qui dépend de coordonnées propres au cas actuel.

## Contraintes

- Valeurs cliniques sourcées dans `content/` ; questions ouvertes dans `docs/questions-cliniques.md`.
- Interface en français, code en anglais. Budget 0 €.
- Téléphone : mémoire limitée. Garder une copie du volume au début de chaque étape (environ 2 × nx·ny·nz octets) seulement si la taille reste raisonnable ; sinon, revenir en arrière en rejouant depuis le début, vite et sans dessin.
- **Risque connu (question 60)** : avec 10 mm de fraise hors de la tête et une tête de 5 mm de rayon, la tête bute sur la 37 vers 1 à 3 mm de profondeur près d'elle. Si une étape est irréalisable avec les commandes, la démo ne triche pas : elle s'arrête sur cette étape avec un message, et le constat part dans la question 60.

## Approches considérées

- **A. Démo intégrée qui pilote les commandes (choisie par Binya le 7/12/2026)** : montre exactement le mouvement attendu, reste juste si le cas change, servira aux étudiants et à la notation. La plus longue à construire.
- B. Rejeu d'un enregistrement : le même outil que le futur débriefing, mais l'enregistrement casse dès que le cas ou un réglage change, et un geste propre à la main est difficile à obtenir.
- C. Vidéo ou captures hors de l'application : la plus rapide, mais rien pour les étudiants et ne montre pas les commandes en direct.

## Conception

1. **Contenu** `content/demo.json` : liste d'étapes. Chaque étape a un identifiant, une légende, un instrument, une vue caméra (axe d'accès, ou vue de l'axe de la 38), un type de trajet (`trough`, `section`, `fracture`, `extract`) et ses paramètres cliniques sourcés (`lingualMarginMm`, fraise).
2. **Trajets (module pur, testé sans WebGL)** `src/demo/paths.ts` : à partir des repères et du volume, une suite de poses visées de la fraise (pointe, axe, profondeur) :
   - `trough` : passes le long de la face vestibulaire puis distale de la couronne, du haut vers la ligne cervicale. L'axe de la fraise est le plus proche possible de l'axe d'accès (ouverture de bouche) ; le trajet s'arrête avant le secteur disto-lingual et ne passe pas en vestibulaire de la 37.
   - `section` : balayage dans le plan de section, du vestibulaire vers le lingual. Avec `lingualMarginMm` (couronne : 1 mm), la profondeur s'arrête à cette distance de la face linguale de la dent, mesurée le long de l'axe de la fraise dans le volume ; sans marge (racines), le trait traverse. L'axe de la fraise est dans le plan, au plus près de l'axe d'accès.
3. **Pilote** `src/demo/DemoPlayer.ts` : transforme chaque pose visée en commandes : inclinaison (résolution numérique sur la vraie pose, comme le script de validation de M2c), position du pointeur (`pointerForTip`), curseur de profondeur, appui. Il avance quand la fraise dessinée a atteint la pose visée (la fraise ne va jamais plus vite qu'elle ne coupe). Si elle n'avance plus pendant N secondes, l'étape échoue avec un message.
4. **Interface** : bouton « Démo » ; bandeau de légende avec les commandes ; joysticks animés selon les commandes envoyées ; entrées de l'utilisateur ignorées pendant la lecture, sauf la caméra en pause.
5. **Tests** :
   - unitaires sur les trajets (le trajet de section de la couronne s'arrête à 1 mm du lingual, celui des racines traverse ; la gouttière ne passe ni en vestibulaire de la 37 ni en disto-lingual) ;
   - e2e : la démo complète en ×4 sur téléphone se termine, sans erreur, avec la couronne détachée, les racines séparées, 1 mm ± 0,5 de dent laissé avant la fracture de la couronne, et les deux racines en deux fragments distincts.
6. **Validation** : captures de chaque étape envoyées à Binya. La référence obtenue (volume d'os retiré par étape) est consignée dans `docs/decisions.md`.

## Choix faits par Claude (à vérifier par Binya)

- La fraise boule longe la couronne au contact : la gouttière découvre la face vestibulaire de la couronne sans entailler l'émail.
- La gouttière commence au bord mésial de la couronne de la 38. Elle reste à la distance de sécurité de la 37 déjà utilisée par la règle « lésion de la 37 ».
- La gouttière descend de la crête osseuse jusqu'au plan de la ligne cervicale de la 38 (le plan violet).
- Pour chaque trait, l'axe de la fraise est le plus proche possible de l'axe d'accès (ouverture de bouche), tout en restant dans le plan à couper.
- Le pont de 1 mm laissé côté lingual est sous l'épaisseur maximale que l'élévateur peut fracturer (2 mm, question 32) : la fracture contrôlée de la démo est possible.

## Réponses de Binya (7/12/2026)

1. Fin de la gouttière en distal : au milieu de la face distale de la couronne (proposition acceptée).
2. Couronne bloquée : élargir la gouttière en distal.
3. Séparation des racines : coupée sur toute l'épaisseur, sans pont de 1 mm (dans la longueur de la racine, le nerf lingual n'est pas concerné).

## Laissé au constructeur

- Le nombre de passes et leur espacement dans la gouttière (largeur d'une fraise Ø 2,3 mm, recouvrement à choisir pour une gouttière propre).
- Le temps d'attente avant d'abandonner une étape bloquée.
- La forme exacte du bandeau de légende (dans le style actuel du simulateur).
