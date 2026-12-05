# Questions cliniques pour Binya

Chaque point est utilisé avec la valeur proposée en attendant ta réponse. Les valeurs vivent dans `content/*.json` (champ `source`). Captures : `docs/validation/m0/`.

## Réponses reçues le 5/12/2026 et suites données

| #   | Sujet                                    | Réponse                                                         | Suite                                                                                                                                                                                                                                                                                        |
| --- | ---------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Angulation 45°                           | OK. Créer plus tard des variantes d'autres angulations.         | Validé. Variantes notées pour la suite (le paramètre `angulationDeg` les permet déjà).                                                                                                                                                                                                       |
| 2   | Racines                                  | OK                                                              | Validé.                                                                                                                                                                                                                                                                                      |
| 3   | Apex – canal 2 mm                        | OK                                                              | Validé.                                                                                                                                                                                                                                                                                      |
| 4   | Contact 38–37 sous le plus grand contour | OK                                                              | Validé, mais voir la question 4 bis.                                                                                                                                                                                                                                                         |
| 5   | Pell & Gregory II-B                      | La dent paraît haute ; l'os ne recouvre pas la partie distale.  | **Corrigé.** Point le plus haut abaissé de 33,2 à 30,6 mm (mi-chemin entre ligne cervicale et plan d'occlusion de la 37). Bord antérieur du ramus avancé : l'espace entre la 37 et le ramus est de 6,7 mm pour une couronne de 10,5 mm (classe II).                                          |
| 6   | Gencive                                  | Pas de gencive visible.                                         | **Ajoutée** : couche de 2,5 mm (spec : 2–3 mm) sur l'os et le sac folliculaire, jusqu'au collet de la 37. Statique pour l'instant ; elle deviendra incisable en M3.                                                                                                                          |
| 7   | Corticales                               | OK si conforme à la littérature.                                | Os entre racine et surface à mi-racine : lingual **1,79 mm**, vestibulaire **4,49 mm**. Parhiz 2019 (doi:10.18502/fid.v16i4.2087), mi-hauteur : lingual 1,78 ± 0,85 mm, vestibulaire 4,01 ± 1,45 mm → conforme. L'épaisseur de la seule couche corticale (2 / 1 / 2,5 mm) n'est pas sourcée. |
| 8   | Canal                                    | OK si conforme.                                                 | Distance corticale linguale → canal ramenée à **1,37 mm** (Meyyappan 2025, doi:10.4103/njms.njms_7_24 : 1,37 ± 0,40 mm). Diamètre 2,5 mm : pas de moyenne trouvée dans les résumés, reste à valider.                                                                                         |
| 9   | Largeur du corps                         | OK si conforme.                                                 | Voir question 9 bis.                                                                                                                                                                                                                                                                         |
| 10  | Rayon du nerf lingual                    | OK si conforme.                                                 | Corrigé à **1,1 mm** (diamètre 2,20 ± 0,37 mm, Kikuta 2019, doi:10.5115/acb.2019.52.2.140).                                                                                                                                                                                                  |
| 11  | Trajet du nerf lingual                   | Faire conforme à la littérature ; images anatomiques possibles. | Position au niveau de la 38 = Behnia 2000. En avant de la 38, il descend vers le plancher buccal ; en arrière, il remonte vers le ramus (description anatomique classique, pente choisie par moi). Il est maintenant dans les tissus mous linguaux. Images bienvenues pour vérifier.         |
| 12  | Cône d'accès                             | Voir avant de valider.                                          | Planche `6-cone-acces-limites.png` : vue par défaut et les 4 angles extrêmes.                                                                                                                                                                                                                |

## Questions ouvertes

4 bis. **Conflit entre les points 4 et 5** — réponse de Binya : **(b) compromis**. Point le plus haut de la 38 à 31,3 mm ; contact à 1,0 mm sous la jonction amélo-cémentaire de la 37. Note : à 45°, la couronne de la 38 touche la 37 en deux zones presque à égalité (sous le bombé de la couronne et au collet) ; le contact mesuré bascule de l'une à l'autre pour une petite variation de hauteur.

9 bis. |
| 10 | Rayon du nerf lingual | OK si conforme. | Corrigé à **1,1 mm** (diamètre 2,20 ± 0,37 mm, Kikuta 2019, doi:10.5115/acb.2019.52.2.140). |
| 11 | Trajet du nerf lingual | Faire conforme à la littérature ; images anatomiques possibles. | Position au niveau de la 38 = Behnia 2000. En avant de la 38, il descend vers le plancher buccal ; en arrière, il remonte vers le ramus (description anatomique classique, pente choisie par moi). Il est dans les tissus mous linguaux. Mis à jour d'après le cours de neuro-anatomie fourni par Binya : en avant de la 38, il descend **et s'écarte vers la langue** ; en arrière, il remonte en dedans du ramus. Pentes (0,5 / 0,3 / 0,4 mm par mm) à valider. |
| 12 | Cône d'accès | Validé provisoirement ; à revoir en fin de projet. | Valeurs dans `content/tuning.json`. |

## Questions ouvertes

4 bis. **Conflit entre les points 4 et 5.** À 45°, abaisser la 38 au milieu de la position B déplace le contact : il est maintenant **2,3 mm sous la jonction amélo-cémentaire de la 37** (sur la racine de la 37), et non plus juste au-dessus. Que préfères-tu ?

- (a) garder la dent basse (milieu de B) avec un contact radiculaire sur la 37 (version actuelle) ;
- (b) un compromis : dent un peu plus haute (≈ 31,5 mm), contact à environ 1 mm sous la jonction ;
- (c) revenir au contact au niveau de la jonction (dent plus haute, proche de la position A).

9 bis. **Largeur du corps mandibulaire** — réponse de Binya : **garder la valeur actuelle**. Un seul article trouvé (Meyyappan 2025, n = 45) donne 4,99 ± 1,58 mm entre la corticale vestibulaire et le canal en regard de la 3e molaire. Le modèle en a 8,3 mm. Si on le réduit, l'os vestibulaire à mi-racine (4,49 mm, conforme à Parhiz 2019) diminue aussi. Valeur actuelle conservée (validé par Binya le 5/12/2026).

13. Valeurs encore non sourcées : épaisseur de la couche corticale seule, diamètre du canal (2,5 mm), épaisseur de la gencive (2,5 mm), étendue de la muqueuse (10 mm sous la crête).

## Reste de la liste §14 (pas encore utilisé)

14. Convention angulaire de Winter (§4.2).
15. Déroulé opératoire du service (§5) : type de lambeau, direction de la décharge, fin de l'odontosection par fracture contrôlée.
16. Diamètres des fraises et plateau d'instruments (§8.2).
17. Seuils de force, de chaleur, de distance au canal, de volume osseux (§8, §9).
18. Pondérations du score et seuils du guidage (§10).
19. Textes pédagogiques des erreurs et des indices.
20. Vérification sur texte intégral : Eriksson & Albrektsson 1983 ; signes de Rood & Shehab 1990.
21. Choix du cas réel ToothFairy2 (M7).

## Pour plus tard

- Revoir le cône d'accès (question 12) en fin de projet.

- Variantes d'angulation (demande de Binya) : vertical, horizontal, disto-angulé, autres degrés de mésio-angulation.
