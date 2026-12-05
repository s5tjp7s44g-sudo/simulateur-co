# Questions cliniques pour Binya

Chaque point est utilisé avec la valeur proposée en attendant ta réponse. Les valeurs vivent dans `content/*.json` (champ `source`). Captures : `docs/validation/m0/` et `docs/validation/m1/`.

## Réponses reçues le 5/12/2026 et suites données

| #     | Sujet                                    | Réponse                                                         | Suite                                                                                                                                                                                                                                                                                                                                |
| ----- | ---------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1     | Angulation 45°                           | OK. Créer plus tard des variantes d'autres angulations.         | Validé. Variantes notées pour la suite (le paramètre `angulationDeg` les permet déjà).                                                                                                                                                                                                                                               |
| 2     | Racines                                  | OK                                                              | Validé.                                                                                                                                                                                                                                                                                                                              |
| 3     | Apex – canal 2 mm                        | OK                                                              | Validé.                                                                                                                                                                                                                                                                                                                              |
| 4     | Contact 38–37 sous le plus grand contour | OK                                                              | Validé, mais voir la question 4 bis.                                                                                                                                                                                                                                                                                                 |
| 5     | Pell & Gregory II-B                      | La dent paraît haute ; l'os ne recouvre pas la partie distale.  | **Corrigé.** Point le plus haut abaissé de 33,2 à 30,6 mm (mi-chemin entre ligne cervicale et plan d'occlusion de la 37). Bord antérieur du ramus avancé : l'espace entre la 37 et le ramus est de 6,7 mm pour une couronne de 10,5 mm (classe II).                                                                                  |
| 6     | Gencive                                  | Pas de gencive visible.                                         | **Ajoutée** : couche de 2,5 mm (spec : 2–3 mm) sur l'os et le sac folliculaire, jusqu'au collet de la 37. Statique pour l'instant ; elle deviendra incisable en M3.                                                                                                                                                                  |
| 7     | Corticales                               | OK si conforme à la littérature.                                | Os entre racine et surface à mi-racine : lingual **1,79 mm**, vestibulaire **4,49 mm**. Parhiz 2019 (doi:10.18502/fid.v16i4.2087), mi-hauteur : lingual 1,78 ± 0,85 mm, vestibulaire 4,01 ± 1,45 mm → conforme. L'épaisseur de la seule couche corticale (2 / 1 / 2,5 mm) n'est pas sourcée.                                         |
| 8     | Canal                                    | OK si conforme.                                                 | Distance corticale linguale → canal ramenée à **1,37 mm** (Meyyappan 2025, doi:10.4103/njms.njms_7_24 : 1,37 ± 0,40 mm). Diamètre 2,5 mm : pas de moyenne trouvée dans les résumés, reste à valider.                                                                                                                                 |
| 9     | Largeur du corps                         | OK si conforme.                                                 | Voir question 9 bis.                                                                                                                                                                                                                                                                                                                 |
| 10    | Rayon du nerf lingual                    | OK si conforme.                                                 | Corrigé à **1,1 mm** (diamètre 2,20 ± 0,37 mm, Kikuta 2019, doi:10.5115/acb.2019.52.2.140).                                                                                                                                                                                                                                          |
| 11    | Trajet du nerf lingual                   | Faire conforme à la littérature ; images anatomiques possibles. | Position au niveau de la 38 = Behnia 2000. Mis à jour d'après le cours de neuro-anatomie fourni par Binya : en avant de la 38, il descend **et s'écarte vers la langue** ; en arrière, il remonte en dedans du ramus. Limites validées pour l'instant, révisables en fin de projet. Pentes (0,5 / 0,3 / 0,4 mm par mm) non sourcées. |
| 12    | Cône d'accès                             | Validé provisoirement ; à revoir en fin de projet.              | Valeurs dans `content/tuning.json`.                                                                                                                                                                                                                                                                                                  |
| 4 bis | Conflit entre les points 4 et 5          | (b) compromis.                                                  | Point le plus haut de la 38 à 31,3 mm ; contact à 1,0 mm sous la jonction amélo-cémentaire de la 37. À 45°, la couronne de la 38 touche la 37 en deux zones presque à égalité (sous le bombé et au collet) : le contact mesuré bascule de l'une à l'autre pour une petite variation de hauteur.                                      |
| 9 bis | Largeur du corps mandibulaire            | Garder la valeur actuelle.                                      | Un seul article (Meyyappan 2025, n = 45) : 4,99 ± 1,58 mm entre corticale vestibulaire et canal à la 3e molaire ; le modèle a 8,3 mm. Valeur conservée.                                                                                                                                                                              |
| M1    | Diamètres des fraises boules             | Garder 1,4 et 2,3 mm.                                           | Validé le 5/12/2026 (`content/tools.json`).                                                                                                                                                                                                                                                                                          |
| M1    | Fraise selon le tissu                    | Fissure pour la dent, boule pour l'os.                          | Nouvelle erreur « Fraise inadaptée au tissu » (`WRONG_BUR`) : boule qui retire de la 38, ou fissure qui retire de l'os, au-delà de 0,3 mm³ (seuil à valider, pour tolérer l'effleurement à la limite os / dent). Gravité proposée : mineure (question 27).                                                                           |

## Questions ouvertes

13. Valeurs encore non sourcées : épaisseur de la couche corticale seule, diamètre du canal (2,5 mm), épaisseur de la gencive (2,5 mm), étendue de la muqueuse (10 mm sous la crête).

### Jalon M1 (fraisage)

22. **Fraise fissure (Lindemann)** : diamètre 1,6 mm, partie active 6 mm. Valeurs proposées, non sourcées. Correct ?
23. **Vitesses relatives de fraisage** (`content/tuning.json`, `drilling.relativeSpeed`) : os spongieux 1,0 ; corticale 0,3 ; dentine 0,45 ; émail 0,12 ; 37 : 0,25 ; follicule 3,0. Ce sont des valeurs de « ressenti », pas des mesures. Dis-moi si l'émail, la corticale ou le spongieux te paraissent trop rapides ou trop lents.
24. **Marge de sécurité du canal** : l'erreur « Contact avec le nerf alvéolaire inférieur » se déclenche quand la fraise arrive à **0,5 mm** du canal. Quelle marge veux-tu ?
25. **Fraisage sans irrigation** : erreur après **1 seconde** de fraisage continu sans irrigation. Seuil correct ?
26. **Textes des erreurs** (`content/errors.json`) : nom, conséquence et explication des 4 erreurs actives (nerf alvéolaire inférieur, lésion de la 37, turbine à air, absence d'irrigation) et leur gravité (critique / majeure). À relire et corriger.
27. **Fraise inadaptée au tissu** : gravité proposée « mineure », seuil 0,3 mm³ de mauvais tissu avant l'erreur. Correct ? Et la fraise boule peut-elle servir à amorcer le trait d'odontosection, ou est-ce toujours une faute ?
28. **Pièces à main** : contre-angle et pièce à main droite sont « correctes », la turbine à air est une erreur (emphysème). Faut-il distinguer contre-angle et pièce droite (par exemple, une seule autorisée dans le protocole du service) ?

## Reste de la liste §14 (pas encore utilisé)

14. Convention angulaire de Winter (§4.2).
15. Déroulé opératoire du service (§5) : type de lambeau, direction de la décharge, fin de l'odontosection par fracture contrôlée.
16. Plateau d'instruments complet (§8.2) — les fraises du jalon M1 sont traitées aux questions 22 à 28.
17. Seuils de force, de chaleur, de volume osseux (§8, §9).
18. Pondérations du score et seuils du guidage (§10).
19. Textes pédagogiques des indices.
20. Vérification sur texte intégral : Eriksson & Albrektsson 1983 ; signes de Rood & Shehab 1990.
21. Choix du cas réel ToothFairy2 (M7).

## Pour plus tard

- Revoir le cône d'accès (question 12) en fin de projet.
- Variantes d'angulation (demande de Binya) : vertical, horizontal, disto-angulé, autres degrés de mésio-angulation.
