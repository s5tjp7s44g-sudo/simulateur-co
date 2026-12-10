# Mandibule réaliste (approche A) — conception courte

Date : 10 décembre 2026. Demande de Binya : « je veux que la mandibule soit réaliste », appuyée
sur son cours d'ostéologie (Université Paris Cité, Anatomie crânio-faciale 2A, _La mandibule_) et
sur la littérature anatomique. Binya a choisi : « essaie A, puis B si on n'est pas satisfait ».

## Pourquoi

L'os actuel est une boîte arrondie (corps) prolongée par une autre boîte (branche montante). La
branche ne se décale pas vraiment en vestibulaire et rien ne rappelle une vraie mandibule. Le
simulateur doit donner la forme qu'un étudiant retrouvera au bloc.

## Approches

- **A — mandibule procédurale anatomique (choisie)** : coupes transversales mesurées (moyennes
  publiées), interpolées de la 36 à la branche, et branche montante dessinée d'après le cours.
  Gratuite, sourcée, réglable ; reste une forme lissée.
- B — maillage d'atlas anatomique libre voxelisé : forme réelle d'un individu ; licence, accès
  réseau et mise en place de la 38 et du canal incertains. Plan de repli si A ne convainc pas.
- C — segmentation de CBCT réels (jalon M7) : la plus réaliste, la plus lourde.

## Ce qui change

1. **Corps** : la surface vestibulaire et la surface linguale sont des profils lissés (Hermite
   monotone) définis par des points de contrôle (profondeur sous la crête, décalage vestibulo-
   lingual), donnés pour trois coupes (région de la 36, 37, 38 / rétromolaire) et interpolés
   selon x.
   - Vestibulaire : gouttière sous la crête puis **ligne oblique externe** saillante, basse en
     avant et qui remonte en arrière jusqu'au bord antérieur de la branche ; en dessous, la
     surface rentre vers le bord basilaire (torsion du corps).
   - Lingual : **ligne mylo-hyoïdienne** (proéminence) puis **fosse sous-mandibulaire**
     (concavité), puis bord basilaire arrondi.
2. **Branche montante** : lame déportée en dehors (face latérale dans le prolongement de la
   ligne oblique), plus mince en montant (épaisseur moyenne à la lingula), bord antérieur concave
   en avant, **face antérieure triangulaire** limitée par le bord antérieur (dehors) et la
   **crête temporale** (dedans, en arrière), avec la **fosse rétromolaire** entre les deux.
3. **Hauteur du corps** : bord basilaire abaissé pour que les distances canal → bord basilaire et
   crête → canal soient celles de la littérature ; le volume est prolongé de 4 mm vers le bas
   (origine y = −4 mm), sans déplacer les coordonnées existantes (dents, canal, démo).
4. **Épaisseur vestibulaire sur la 38** : la largeur de la tablette vestibulaire en arrière de la
   37 reste réglée automatiquement pour donner 5,6 mm d'os à la jonction de la 38 (Zambrano-De
   la Peña 2020, validé le 10/12/2026).

## Valeurs (toutes dans `content/case-procedural.json`, avec source)

Contrôlées par des tests (moyenne ± écart type de la source) :

- largeur de crête à la 37, 2 mm sous la crête : 14,0 ± 2,7 mm ; largeur 2 mm au-dessus du canal :
  13,0 ± 2,7 mm ; concavité linguale : 2,1 ± 0,8 mm — Alqutaibi 2024, doi:10.1002/cre2.858 ;
- crête → toit du canal à la 2e molaire : ≈ 15 mm ; canal → bord basilaire : 6,6 mm (2e molaire),
  9,5 mm (3e molaire) ; canal → corticale vestibulaire : ≈ 5,2 mm (2e molaire) — Basheer Taha
  2024, doi:10.1016/j.sdentj.2024.02.016 ; Levine 2007, doi:10.1016/j.joms.2006.05.056 ;
- épaisseur de la branche à la lingula : 6,5 ± 1,5 mm — Tay & Ngeow 2026,
  doi:10.1016/j.ijom.2026.04.040 ; lingula ≈ 6,2 mm au-dessus du plan d'occlusion — Andrade
  2024, doi:10.1007/s12663-023-02072-6 ;
- os vestibulaire en regard de la racine distale de la 37 (tablette vestibulaire) : 6,4–6,6 mm —
  Sreenivasagan 2021, doi:10.1016/j.ortho.2021.06.001 ; Nucera 2017, doi:10.2319/011117-34.1.

Valeurs sans source chiffrée trouvée, marquées « à valider » : hauteur de la ligne
mylo-hyoïdienne (le cours la place au-dessus de la ligne des apex), longueur du triangle
rétromolaire, profondeur de la fosse rétromolaire, courbure du bord antérieur.

## Contraintes conservées

Angulation, position B / classe II de Pell & Gregory, distance apex → canal (2 mm), corticale
linguale → canal (1,37 mm), os lingual à mi-racine (mince), os au contact de la couronne sous la
crête, nerf lingual hors de l'os : les tests existants restent verts.

## Choix de Claude

- Profils par points de contrôle plutôt que formule : chaque point peut être corrigé par Binya
  ou remplacé par une mesure de CBCT sans toucher au code.
- Les profils du corps sont tabulés sur la grille (x, y) pour garder une génération rapide (le
  cas est aussi généré dans le navigateur).
- Volume prolongé vers le bas seulement (pas vers le haut) pour limiter le coût sur téléphone ;
  le processus coronoïde reste hors du cube.
