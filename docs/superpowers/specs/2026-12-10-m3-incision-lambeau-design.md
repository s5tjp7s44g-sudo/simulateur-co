# M3, partie 1 : incision, décollement, écarteur, nerf lingual — conception (10/12/2026)

## Pourquoi

Aujourd'hui, la séquence commence directement au fraisage. Dès qu'on prend un instrument, la gencive est masquée : c'est le « lambeau simulé », provisoire depuis M1 (`docs/decisions.md`, 5/12/2026). La spécification (§1, §5, jalon M3) demande une séquence complète, de l'incision à la suture. Binya a choisi l'ordre M2 puis M3, en gardant le lambeau simulé jusqu'ici.

Cette partie rend réels les trois premiers gestes : l'incision, le décollement et l'écarteur. Elle active aussi les erreurs du nerf lingual qui en dépendent.

La suture fait l'objet d'une partie 2 séparée.

## Décisions de Binya

1. **Lambeau** (question 15, 10/12/2026) : « Une incision intra sulculaire vestibulaire […], ensuite une incision droite le long de la crête derrière 7, ensuite une décharge le long de la branche montante. » Puis : « On fera un lambeau qui concernera uniquement la 37. »
   - L'incision intrasulculaire vestibulaire va du mésial au distal de la 37.
2. **Décharge**, d'après la littérature, validée par Binya (10/12/2026) :
   - elle part dans le prolongement de l'incision de crête, sur le bord antérieur de la branche montante ;
   - elle est **côté vestibulaire, le long de la ligne oblique externe**, et mesure **15 à 19 mm** en tout derrière la 37 ;
   - source : Kumar 2014, doi:10.4103/0976-237X.132308 (lambeaux de Ward et de Koener).
3. **Gencive en voxels** (choix A, 10/12/2026), plutôt qu'une surface déformable.
   - Les voxels « gencive » (label 10, 2,5 mm d'épaisseur) existent déjà.
   - Le lambeau décollé reste visible, rabattu et tenu par l'écarteur. Il revient en place pour la suture.
   - **Écart assumé avec la spécification**, qui prévoyait un maillage PBD (§2, §7). Il est consigné dans `docs/decisions.md`.
4. **M3 en deux parties** : d'abord incision, décollement, écarteur et erreurs du nerf lingual ; puis la suture.

## Objectifs

- **Le bistouri (lame 15).** L'opérateur trace l'incision à la surface de la gencive, en glissant le doigt ou la souris sur le champ, comme pour la fraise.
  - La lame va jusqu'à l'os : l'incision est toujours de pleine épaisseur. Pas de profondeur à régler dans cette partie.
  - Les voxels de gencive le long du tracé sont ouverts, sur une largeur de lame de l'ordre de 0,5 mm (valeur à sourcer, voir « Valeurs »).
- **Le tracé est évalué** contre le lambeau de référence, en trois segments :
  - **intrasulculaire** : au collet vestibulaire de la 37, du mésial au distal ;
  - **crête** : derrière la 37, sur la crête ;
  - **décharge** : vestibulaire, le long de la ligne oblique externe, 15 à 19 mm en tout derrière la 37.
- **L'erreur `LINGUAL_INCISION` devient active.** Elle se déclenche quand la partie distale du tracé part vers le lingual de la crête, au-delà d'un seuil (voir « Valeurs »).
- **Le décolleur (type Molt).** L'opérateur l'appuie sur la gencive délimitée par l'incision ; elle se décolle de proche en proche, au contact de l'os, et dégage l'os.
  - Le **lambeau** est la gencive vestibulaire comprise entre :
    - le mésial de la 37 ;
    - l'incision intrasulculaire et l'incision de crête ;
    - la décharge ;
    - le fond du vestibule.
  - Il pivote vers le vestibule autour de sa base, une charnière le long du fond du vestibule, selon la part déjà décollée.
- **`FLAP_TEAR` devient active**, réduite à un seul cas : décoller au-delà d'un bord que l'incision n'a pas coupé, comme une décharge trop courte ou un segment oublié. Le lambeau se déchire alors.
- **L'écarteur (type Minnesota).** Posé sur le lambeau décollé, côté vestibulaire, il le tient rabattu.
  - **Sans écarteur, le lambeau gêne** (Binya, 10/12/2026 : « il gêne ») : il retombe en place sur l'os. Il cache l'os et la fraise ne peut pas le traverser : elle est bloquée, avec un rappel « Posez l'écarteur » (message, pas une erreur ; texte dans `content/ui.json`). Quand on reprend l'écarteur, le lambeau se rabat de nouveau.
  - **`LINGUAL_RETRACTOR` devient active** quand l'écarteur est glissé côté lingual, sous le périoste (Pichler 2001, spécification §5).
- **`LINGUAL_NERVE` devient active** pour tout instrument dont la partie active entre dans le tube du nerf lingual : bistouri, fraise, élévateur, écarteur. Ce tube existe déjà dans les repères du cas (`landmarks.lingualNerve`) ; le nerf reste invisible (spécification §5).
- **Fin du lambeau simulé.** Prendre une fraise ne masque plus la gencive.
  - **Fraiser avant d'avoir décollé est bloqué** (Binya, 10/12/2026 : « bloquer ») : sur la gencive non décollée, la fraise ne coupe pas, avec un rappel « Décollez d'abord le lambeau » (message, pas une erreur ; texte dans `content/ui.json`). Il en va de même pour l'élévateur et le syndesmotome.
- **Petit décollement distal** (Binya, 10/12/2026 : « décoller un peu en distal »). La gencive de la crête en distal de la 37, qui couvre la couronne de la 38 côté lingual de l'incision de crête, peut être décollée au décolleur sur une petite largeur, sans écarteur lingual et sans `FLAP_TEAR`. Cette largeur est **à valider** par Binya (proposition de Claude : 3 mm en lingual de l'incision de crête, réglage non clinique). Au-delà, `FLAP_TEAR`. La démo s'en sert pour dégager la couronne en distal.
  - Le menu « Gencive » reste disponible pour la masquer, la rendre transparente ou la montrer, comme aujourd'hui.
- **La démo commence par le lambeau**, avec trois étapes nouvelles avant le fraisage :
  1. les trois segments d'incision ;
  2. le décollement ;
  3. la pose de l'écarteur.
  - Chaque étape a sa légende sourcée dans `content/demo.json`, comme les autres.
- **Le plateau** gagne trois instruments : le bistouri lame 15, le décolleur de Molt et l'écarteur de Minnesota. Leurs dimensions sont sourcées dans `content/tools.json`.

## Non-objectifs

- La suture et la remise en place du lambeau : partie 2.
- La tension du lambeau en fonction de l'angle d'ouverture : pas de modèle mécanique.
- Les incisions de profondeur partielle.
- La joue, la langue et la lèvre, et donc `SOFT_TISSUE_INJURY` : il n'y a pas de modèle de joue (M4).
- Le score et les pondérations.
- Le saignement.

## Anti-objectifs

Ce qui ferait échouer cette partie, même si elle fonctionne techniquement :

- **Une incision vers le lingual non signalée**, ou un nerf lingual touché sans erreur. C'est le premier message pédagogique de la spécification (§5).
- **Un lambeau qui cache l'os ou gêne le fraisage** une fois tenu par l'écarteur. La suite de la séquence (M1, M2) doit marcher comme aujourd'hui.
- **Une démo qui ne va plus jusqu'au bout**, ou qui lève une erreur.
- **Une valeur clinique sans source** dans `content/`.

## Contraintes

- Interface 100 % en français ; code et commentaires en anglais.
- Budget nul.
- Toute valeur clinique est rangée dans `content/*.json` avec sa source ; les réglages non cliniques sont marqués comme tels.
- Même geste au doigt (téléphone, tablette) et à la souris, comme pour la fraise (conception « fraisage tactile simplifié » du 8/12/2026).
- Tests : unitaires (vitest) pour les modules purs, Playwright pour l'intégration ; la démo complète doit passer.
- Rien n'est fusionné dans main ni déployé sans l'accord de Binya.

## Approches envisagées

1. **Gencive en voxels (choisie par Binya)**
   - L'incision ouvre des voxels de gencive.
   - Le lambeau est un ensemble de voxels, détaché du volume et dessiné comme une pièce à part qui pivote autour de sa charnière, comme les fragments extraits.
   - Avantage : réutilise le volume, le lancer de rayon, les erreurs et la démo.
   - Limite : un lambeau d'aspect rigide, en « bloc ».
2. **Surface déformable (PBD), prévue par la spécification**
   - Avantage : un lambeau souple et réaliste, et une suture naturelle.
   - Limite : un second modèle de matière, à faire cohabiter avec les voxels, pour beaucoup plus de travail.
   - Écartée par Binya.

## Ce qui est laissé au constructeur

- L'organisation des modules :
  - un module pur pour le tracé et son évaluation ;
  - un pour la région du lambeau et sa charnière ;
  - un pour les tests du nerf lingual ;
  - et l'intégration dans `App`.
- La façon de dessiner le lambeau rabattu : une pièce maillée qui pivote, par exemple.
- Les tolérances de comparaison du tracé à la référence (réglages non cliniques, marqués comme tels).
- Le geste exact à l'écran pour le décolleur et l'écarteur, dans la logique des instruments existants.

## Valeurs à sourcer

Chacune va dans `content/` avec sa source, ou est marquée « non clinique » :

- les dimensions de la lame 15, du décolleur de Molt et de l'écarteur de Minnesota (catalogues de fabricants) ;
- la largeur de coupe de la lame ;
- le seuil d'angle ou de distance de `LINGUAL_INCISION` (spécification §6 : angle de l'incision rétromolaire par rapport à l'axe de l'arcade) ;
- la position du fond du vestibule. Aujourd'hui, la gencive descend 10 mm sous la crête (`softTissue.extentBelowCrestMm`, non clinique).

## Choix de Claude (à vérifier par Binya à la lecture)

Ces points sont tranchés après la relecture du constructeur ; Binya peut les corriger.

1. **Le lambeau suit les vraies coupes de l'opérateur.** C'est la gencive vestibulaire que le décolleur atteint de proche en proche, sans traverser une coupe, jusqu'à la charnière du fond du vestibule.
   - Au mésial de la 37, là où s'arrête l'incision intrasulculaire, le décollement s'arrête simplement : c'est la limite normale du lambeau, sans erreur.
   - Il y a `FLAP_TEAR` quand le décollement passe au-delà du lambeau de référence, faute de coupe : décharge trop courte, segment de crête oublié, ou crête franchie vers le lingual.
2. **Évaluation du tracé.**
   - Elle porte sur l'ensemble des coupes, faites dans n'importe quel ordre et en autant de traits qu'on veut.
   - Quand l'opérateur prend le décolleur, un segment manquant, trop court ou mal placé donne un rappel. C'est un message, pas une erreur, comme le rappel du point d'appui (question 59). Le rappel est rangé dans `content/ui.json`.
   - Seule l'incision vers le lingual est une erreur (`LINGUAL_INCISION`).
3. **15 à 19 mm**, c'est la longueur totale derrière la 37 : crête et décharge ensemble (Koener : 0,75 pouce pour toute l'incision distale).
   - La ligne oblique externe n'existe pas dans le cas procédural. Elle est déduite de la géométrie de l'écart vestibulaire (10/12/2026), comme valeur non clinique à confirmer par Binya.
4. **`LINGUAL_NERVE` vaut pour tous les instruments**, fraise comprise, en jeu libre comme en démo. Elle peut se déclencher en même temps que `LINGUAL_PLATE_PERFORATION` : ce sont deux événements distincts. La démo ne doit lever ni l'une ni l'autre.
5. **`LINGUAL_RETRACTOR`** : simple test de zone. La lame de l'écarteur se trouve côté lingual de la crête, sous la surface de la gencive linguale.

## Questions pour Binya

1. **Fraiser avant d'avoir décollé le lambeau** : faut-il bloquer, signaler une erreur, ou ne rien faire ?
2. **La gencive qui n'est pas dans le lambeau vestibulaire** : la partie linguale de la crête recouvre une partie de la couronne de la 38, et la démo fraise aussi en distal. Faut-il la décoller un peu côté lingual (sans écarteur lingual) ? La laisser en place, la fraise passant au travers sans l'abîmer ? Ou autre chose ?
3. **Le lambeau sans écarteur** : ne fait-il que retomber à l'image, ou gêne-t-il vraiment (il cache l'os, la fraise ne peut plus passer) ?

### Réponses de Binya (10/12/2026), intégrées dans « Objectifs »

1. Fraiser avant d'avoir décollé : « bloquer ».
2. Gencive hors du lambeau vestibulaire : « décoller un peu en distal ».
3. Lambeau sans écarteur : « il gêne ».
