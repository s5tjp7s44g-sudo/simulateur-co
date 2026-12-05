# Cahier des charges — Simulateur 3D web d'avulsion de 3e molaire mandibulaire incluse

> **Pour Claude Code — à lire en entier avant toute action.**
> Ce document est la référence du projet. Auteur clinique et seul décideur : **Binya** (interne en chirurgie orale).
> Version 1.0 — 5 décembre 2026.

---

## 0. Règles de travail pour Claude Code

1. **Travailler jalon par jalon** (section 12). Pour chaque jalon : écrire un court plan, l'implémenter, écrire les tests, vérifier dans le navigateur, puis faire un commit. Ne pas commencer le jalon suivant avant que Binya ait validé le précédent.
2. **Ne jamais inventer une valeur clinique.** Chaque valeur clinique (distance, épaisseur, seuil, fréquence) vit dans un fichier de configuration JSON avec un champ `source` (DOI ou « à valider »). Les valeurs marquées **[À VALIDER]** dans ce document doivent être confirmées par Binya. En attendant, utiliser la valeur proposée et lister la question dans `docs/questions-cliniques.md`.
3. **Séparer contenu clinique et code.** Étapes, messages, erreurs, aides et seuils sont dans `content/*.json` (en français), modifiables par Binya sans toucher au code.
4. **Interface 100 % en français.** Le code, les noms de variables et les commentaires sont en anglais.
5. **Budget : 0 €.** Uniquement des outils et bibliothèques gratuits et open source à licence permissive (MIT, BSD, Apache). Aucun service payant.
6. **Performances cibles :** 60 images/s sur un ordinateur portable récent, au moins 30 images/s sur une tablette ou un smartphone milieu de gamme (2023 et après).
7. En cas de doute sur un choix **clinique**, demander à Binya. Pour un choix **technique**, décider, le noter dans `docs/decisions.md` et continuer.

---

## 1. Intention

Un logiciel de **formation** qui permet à un étudiant ou un interne de réaliser, en 3D et dans un navigateur web, l'avulsion chirurgicale d'une **38 incluse**. L'étudiant est **libre de ses gestes** : il choisit ses instruments, l'ordre et la façon de procéder. Le logiciel détecte les **erreurs décrites dans la littérature** (en priorité les plus fréquentes et les plus graves), en montre les conséquences cliniques et donne un débriefing chiffré et sourcé.

**Pourquoi :** acquérir les réflexes (protection des structures nobles, contrôle de la force, irrigation, aspiration, visibilité) avant le patient, sans risque.

**Utilisateurs :** Binya d'abord, puis éventuellement des étudiants. Une vente est possible plus tard (voir §13 sur les licences).

### Objectifs
- Simulation libre de la séquence complète : incision → lambeau → ostéotomie → odontosection → luxation et extraction → révision → suture.
- Fraisage osseux et dentaire volumique réaliste (on enlève de la matière là où passe la fraise).
- Tissus mous simplifiés mais fonctionnels : incision, décollement, rétraction, suture.
- Saignement, irrigation et aspiration **partiels** : juste assez pour exiger les bons réflexes.
- Détection d'erreurs, score, débriefing avec références.
- **Mode guidé** qui se déclenche si l'étudiant bloque trop longtemps sur une étape.
- Fonctionne à la souris (ordinateur) et au doigt ou au stylet (tablette, smartphone).

### Non-objectifs (v1)
- Autres actes (implants, apicectomie, 48 maxillaire, etc.) : l'architecture doit les permettre, mais ils ne sont pas développés.
- Retour haptique, VR.
- Planification sur des données de patients réels (cela ferait du logiciel un dispositif médical).
- Anesthésie locorégionale simulée en 3D (au plus un choix dans un menu en v1).
- Photoréalisme. Un rendu propre et lisible suffit.

### Anti-objectifs (ce qui serait un échec même si « ça marche »)
- Récompenser un geste dangereux ou ne pas détecter une erreur grave connue.
- Afficher une valeur clinique non sourcée comme si c'était un fait.
- Une interface tellement lourde que le geste devient une lutte avec les contrôles plutôt qu'un apprentissage.
- Être inutilisable sur tablette.

---

## 2. Choix techniques (décidés)

| Domaine | Choix | Raison |
|---|---|---|
| Langage | **TypeScript** (strict) | Typage, maintenance |
| Build | **Vite** | Simple, rapide, gratuit |
| 3D | **Three.js** | Web pur, pas d'installation, large écosystème |
| Raycast | **three-mesh-bvh** | Lancer de rayons rapide sur les maillages |
| Os et dents | **Volume de voxels + marching cubes**, découpé en blocs (chunks), remaillage dans des **Web Workers** | Fraisage volumique et séparation en fragments |
| Tissus mous | **Position-Based Dynamics (PBD)** maison sur un maillage de surface | Léger, stable, suffisant pour un lambeau |
| Physique des fragments | Modèle cinématique maison (pas de moteur physique complet) | Contrôle total sur la luxation et les erreurs |
| UI | HTML/CSS par-dessus le canvas (pas de framework lourd, ou Preact si utile) | Léger |
| Tests | **Vitest** (logique), **Playwright** (tests de fumée dans le navigateur) | Gratuits |
| Qualité | ESLint + Prettier | — |
| Hébergement | **GitHub Pages** via GitHub Actions | Gratuit |
| Pipeline de données | **Python** : SimpleITK, numpy, scikit-image, scipy | Lecture CBCT `.mha`, extraction des maillages |

Les alternatives écartées sont Unity WebGL (lourd, ne peut pas être piloté par Claude, mauvais sur mobile) et Babylon.js (pas d'avantage pour le fraisage volumique et les tissus mous).

---

## 3. Le cas clinique de référence (v1)

**Anatomie la plus fréquente** d'après la littérature :
- **Winter : mésio-angulée.** C'est l'angulation la plus fréquente à la mandibule dans plusieurs séries (Patel 2024, n = 1000 OPT ; Kumar 2017). Dans un grand échantillon (Alhajj 2024, 2828 dents incluses), les positions horizontale et mésio-angulée sont plus fréquentes à la mandibule qu'au maxillaire.
- **Pell & Gregory : classe II, position B.** C'est le niveau et l'espace les plus fréquents dans Patel 2024.
- La fréquence varie selon les populations. C'est le cas « typique », pas une vérité universelle.

**Paramètres du cas par défaut [À VALIDER]**

| Paramètre | Valeur proposée | Statut |
|---|---|---|
| Angulation 38 / axe de la 37 | 45° mésio-angulée | [À VALIDER] |
| Pell & Gregory | II-B | Source : Patel 2024 |
| Racines 38 | 2 racines, partiellement fusionnées, légère courbure distale | [À VALIDER] |
| Distance apex 38 – toit du canal mandibulaire | 2 mm | [À VALIDER] |
| Contact 38 – face distale de la 37 | Point de contact sous la ligne de plus grand contour de la 37 | [À VALIDER] |
| Sac folliculaire | Présent, espace péricoronaire d'environ 1 mm | [À VALIDER] |
| Épaisseur de la gencive kératinisée et de la muqueuse | 2–3 mm | [À VALIDER] |
| Épaisseur de la corticale vestibulaire | Issue du CBCT (voir §4), sinon 2 mm | [À VALIDER] |
| Corticale linguale en regard des racines | Fine (amincissement fréquent à mi-racine pour les mésio-angulées : 68,5 % dans Gumber 2023) | Sourcé |
| Diamètre du canal mandibulaire | Issu du CBCT, sinon 2,5 mm | [À VALIDER] |

**Variantes prévues** (après la v1, à activer par configuration) : nerf lingual au-dessus de la crête, racines au contact du canal, horizontale, disto-angulée (facteur de risque de lésion du nerf lingual dans Jerjes 2010), corticale linguale très fine.

---

## 4. Données anatomiques

### 4.1 Source principale : ToothFairy2 (CBCT ouvert)
- Jeu de données de CBCT avec **annotations 3D au voxel de 42 classes** : mandibule, maxillaire, **canaux alvéolaires inférieurs**, dents numérotées FDI, etc. La partie d'entraînement (480 volumes) est publique.
- **Licence CC BY-SA.** Il faut un compte pour le télécharger, et toute publication doit citer le challenge et ses articles. Résolution : voxels isotropes de 0,3 mm. Format `.mha`, valeurs en Hounsfield.
- **Conséquence de la licence :** le volume anatomique **dérivé** (notre fichier `case.bin`) doit être redistribué sous **CC BY-SA**, avec attribution. Le **code** du logiciel est une œuvre séparée et peut garder sa propre licence. Ce point devra être vérifié par un juriste avant toute vente ; ce document n'est pas un avis juridique.
- **Action pour Binya :** créer le compte et télécharger le jeu de données. Claude Code ne peut pas le faire seul, le téléchargement demande une connexion.

### 4.2 Pipeline (`tools/pipeline/`, Python)
1. Charger chaque volume et ses labels (SimpleITK).
2. Garder les cas où la **38 et la 37 sont présentes** (labels FDI).
3. Calculer automatiquement :
   - l'axe long de la 37 et celui de la 38 (ACP sur les voxels de chaque dent) ;
   - l'**angle de Winter**. Proposition de convention, inspirée des classifications angulaires usuelles [À VALIDER] : vertical −10° à +10°, mésio-angulé +11° à +79°, horizontal 80° à 100°, disto-angulé négatif ;
   - le niveau de **Pell & Gregory**, à partir du plan d'occlusion de la 37 et de la ligne cervicale ;
   - la distance minimale entre les apex de la 38 et le canal.
4. Générer `tools/pipeline/candidats.csv` et des captures (coupes sagittale, coronale, axiale). **Binya choisit le cas final.**
5. Recadrer un cube d'environ 40 × 40 × 40 mm centré sur la 38, et ré-échantillonner à **0,25 mm** (0,3 mm sur mobile si besoin).
6. Subdiviser les labels :
   - mandibule → **corticale** (couche extérieure, par distance à la surface et intensité) et **spongieux** ;
   - dents → **émail / dentine / pulpe** par seuils d'intensité dans le label de la dent (à ajuster visuellement) ;
   - **ligament parodontal** de la 38 : couche d'un voxel autour de la racine ;
   - **sac folliculaire** : espace péricoronaire.
7. **Nerf lingual :** il n'est **pas visible au CBCT**. Il est modélisé comme une courbe (spline) de rayon d'environ 1–1,5 mm [À VALIDER], placée à partir de la crête linguale détectée et des données cadavériques (§6.2). Position par défaut : sous la crête, à 2,06 mm horizontalement de la corticale linguale et 3,01 mm verticalement sous la crête (moyennes de Behnia 2000).
8. Exporter :
   - `public/cases/<id>/volume.bin` : deux tableaux `Uint8` (label, densité 0–255) ;
   - `public/cases/<id>/case.json` : dimensions, espacement, origine, repères (plan d'occlusion, axes de la 37 et de la 38, ligne centrale du canal, spline du nerf lingual, crête linguale), paramètres du cas, attribution de la licence.

### 4.3 Repli procédural (jalons M0–M6)
En attendant les données réelles, générer un **cas procédural** par des fonctions de distance signée (SDF), avec les mêmes labels et le même format `volume.bin` + `case.json` : segment de corps mandibulaire et de ramus, 37, 38 mésio-angulée, canal, nerf lingual. Tous les paramètres sont lus dans `content/case-procedural.json`. **Le reste du code ne doit pas savoir si le cas est procédural ou réel.**

### 4.4 Labels voxel

| ID | Structure | Dureté relative (vitesse de fraisage) |
|---|---|---|
| 0 | Vide / air | — |
| 1 | Os cortical | lente |
| 2 | Os spongieux | rapide |
| 3 | Émail 38 | très lente |
| 4 | Dentine 38 | moyenne |
| 5 | Pulpe 38 | très rapide |
| 6 | Ligament parodontal 38 | rapide (sert à la luxation) |
| 7 | Sac folliculaire | très rapide |
| 8 | 37 (émail + dentine + racine) | **protégée** : tout contact est une erreur |
| 9 | Canal mandibulaire (NAI + pédicule) | **protégé** : tout contact est une erreur grave |
| 10+ | Réservés | — |

Les vitesses relatives sont des paramètres de jeu à régler au ressenti avec Binya [À VALIDER], pas des valeurs physiques.

---

## 5. Déroulé opératoire de référence (mode guidé et notation)

> Ce déroulé sert à **guider** et à **évaluer**. Le mode libre **ne l'impose pas** : l'étudiant peut faire autrement si son geste est sûr. Le déroulé ci-dessous suit l'enseignement classique et doit être **validé ou corrigé par Binya [À VALIDER]**, idéalement d'après le protocole de son service. Les recommandations HAS 2019 sont citées quand elles existent.

| # | Étape | Points clés évalués | Source / statut |
|---|---|---|---|
| 0 | **Bilan préopératoire** (v2) | Lire la panoramique simulée et des coupes CBCT. Repérer les signes de proximité racine–canal. Choisir extraction ou coronectomie. | HAS 2019 : panoramique en 1re intention (AE) ; CBCT si rapport étroit avec le NAI (grade C). Rood & Shehab 1990. |
| 1 | **Incision** | Incision de crête rétromolaire **dirigée vers le vestibule** (jamais vers le lingual), intrasulculaire autour de la 37, ± décharge vestibulaire mésiale (lambeau triangulaire) ou lambeau en enveloppe. | HAS 2019 : aucune technique de lambeau à privilégier (grade B). Direction vestibulaire de la décharge distale : enseignement classique [À VALIDER]. |
| 2 | **Décollement mucopériosté** | Pleine épaisseur, au contact de l'os, côté vestibulaire. Lambeau assez grand pour voir sans tension. **Pas d'écarteur sous-périosté lingual.** | HAS 2019, grade B : l'écarteur lingual sous-périosté augmente le risque d'atteinte de la sensibilité linguale. Pichler 2001. |
| 3 | **Ostéotomie** | Pièce à main ou contre-angle **électrique**, fraise sous **irrigation au sérum physiologique**. Dégagement vestibulaire et distal de la couronne. Distal raisonnable. Pas de fraisage côté lingual. | Turbine à air : risque d'emphysème (Romeo 2011). Irrigation : seuil thermique (Eriksson & Albrektsson 1983). Valmaseda-Castellón 2001 : l'ostéotomie distale est un facteur de risque de lésion du NAI. |
| 4 | **Odontosection** | Séparer la couronne des racines (et/ou les racines entre elles). **Ne pas traverser jusqu'au lingual** : laisser une fine épaisseur et terminer par une fracture contrôlée à l'élévateur. | HAS 2019 (AE) : la découpe en plusieurs fragments évite le plus souvent une atteinte du NAI. Fin de la section par fracture contrôlée : enseignement classique [À VALIDER]. |
| 5 | **Luxation et extraction** | Élévateur appuyé sur l'os, **jamais sur la 37**. Force contrôlée. Axe de sortie dégagé. Extraire couronne puis racines. Pas de poussée vers le lingual ni vers le canal. | Déplacement mandibulaire le plus fréquent vers l'espace sous-mandibulaire (Crespo Reinoso 2024). |
| 6 | **Révision** | Curetage du sac folliculaire, des débris et de la poudre d'os. Irrigation. Régularisation des bords osseux tranchants. Vérifier qu'aucun fragment n'est perdu. | HAS 2019 : curetage décrit ; irrigation préconisée. |
| 7 | **Suture** | Repositionner le lambeau. Points sans tension, en commençant par l'angle du lambeau ou la décharge. | HAS 2019 : suture du lambeau recommandée (AE) ; aucune technique de suture à privilégier (grade B). |

**Coronectomie (v2) :** selon HAS 2019 (grade B), elle est réservée à des cas très exceptionnels de risque nerveux élevé (par exemple un nerf passant entre des racines fusionnées, avec preuve CBCT, AE). Un suivi des racines laissées en place est alors indispensable. Elle sera un scénario séparé.

---

## 6. Données de la littérature à intégrer

Toutes ces données vont dans `content/literature.json` avec leur DOI. Elles servent : (a) à paramétrer le modèle ; (b) à afficher des faits sourcés dans le débriefing.

### 6.1 Fréquence des complications

| Complication | Donnée | Source |
|---|---|---|
| Lésion du NAI | 1,3 % d'atteintes temporaires, dont 25 % permanentes (1117 extractions). Facteurs de risque : âge, rapport radiologique apex–canal, déviation radiculaire au contact du canal, ostéotomie distale, distance apex–canal, ostéotomie, section coronaire, douleur à la luxation, fermeture primaire, temps opératoire prolongé, saignement, exposition du nerf. | Valmaseda-Castellón 2001 — doi:10.1067/moe.2001.118284 |
| NAI et nerf lingual | À 1 mois : NAI 1,5 %, nerf lingual 1,8 %. À 18–24 mois (permanent) : NAI 0,6 %, nerf lingual 1,1 %. Facteurs : dent horizontale (NAI), disto-angulée (nerf lingual), proximité radiographique, **opérateur en formation**. | Jerjes 2010 — doi:10.1016/j.tripleo.2009.10.010 |
| NAI | 5,2 % d'altérations transitoires, 0,2 % d'anesthésie prolongée (479 dents). | Smith 1997 — doi:10.1111/j.1834-7819.1997.tb00111.x |
| Nerf lingual et écarteur | Atteinte du nerf lingual : 9,6 % (technique « lingual split »), 6,4 % (vestibulaire + écarteur lingual), 0,6 % (vestibulaire sans écarteur lingual). L'écarteur augmente les atteintes temporaires. | Pichler 2001 — doi:10.1067/moe.2001.114154 |
| Alvéolite | Prévalence poolée de 6,7 % (IC 95 % : 4,6–9,1) sur 41 859 extractions de 38/48 incluses. | Kostares 2024 — doi:10.1016/j.jormas.2024.101810 |
| Complications peropératoires | Fracture radiculaire 1,1 %, saignement 0,7 %, lésion des tissus mous 0,5 %, lésion de la dent adjacente 0,2 % (série sous AG, 38/48 et 18/28 confondues). L'ostéotomie est associée aux complications postopératoires. | Sayed 2019 — doi:10.18295/squmj.2019.19.03.009 |
| Fracture mandibulaire | Facteurs : dents profondément incluses (classes II–III, positions B–C), **mésio-angulées**, hommes de 40–60 ans, mastication précoce. | Guillaumet-Claure 2022 — doi:10.4317/jced.58390 |
| Déplacement de la dent | À la mandibule, le site le plus fréquent est l'**espace sous-mandibulaire**. | Crespo Reinoso 2024 — doi:10.1007/s12663-023-02038-8 |
| Emphysème sous-cutané | Air de la pièce à main rapide (turbine) poussé dans les tissus par le lambeau. Rare mais potentiellement grave. | Romeo 2011 (cas clinique) — doi:10.1590/s0103-64402011000100015 |
| Taux global | 4,6 % de complications. Âge, antécédents médicaux et rapport M3–NAI associés au risque. | Bui 2003 — doi:10.1016/j.joms.2003.04.001 |
| Fracture de la corticale linguale | L'épaisseur de la corticale linguale à la jonction amélo-cémentaire influence le risque de fracture. | Cardoso 2025 — doi:10.1007/s10006-025-01386-8 |
| Corticale linguale | Les dents disto-angulées et verticales ont une corticale linguale environ 1,2 fois plus épaisse que les mésio-angulées et horizontales. Amincissement à mi-racine dans 68,5 % des mésio-angulées. Morphologies : en contre-dépouille 37 %, oblique 36 %, parallèle 19 %, ronde 7 %. | Gumber 2023 — doi:10.1007/s12663-022-01835-x |

> Point de rigueur à afficher tel quel : Valmaseda-Castellón 2001 trouve la **section coronaire associée** au risque de lésion du NAI, alors que la HAS (AE) recommande la découpe pour **réduire** ce risque. Une association n'est pas une causalité : on sectionne surtout les cas difficiles. Le simulateur **encourage** l'odontosection bien faite.

### 6.2 Position du nerf lingual (pour placer la spline et générer des variantes)

| Étude | n | Au niveau de la crête linguale ou au-dessus | Contact avec la corticale linguale | Distances |
|---|---|---|---|---|
| Kiesselbach 1984 — doi:10.1016/0278-2391(84)90085-5 | 34 dissections + 256 cas cliniques | 17,6 % (cadavres) ; 4,6 % vu au-dessus en clinique | 62 % | — |
| Behnia 2000 — doi:10.1016/s0278-2391(00)90159-9 | 669 nerfs | 14,05 % au-dessus de la crête ; 0,15 % dans le trigone rétromolaire | 22,27 % | Sinon : 2,06 ± 1,10 mm horizontalement de la corticale, 3,01 ± 0,42 mm sous la crête |
| Hölzle 2001 — doi:10.1054/ijom.2001.0064 | 68 dissections | 8,8 % | 57,4 % | Distance réduite si crête atrophiée |
| Pogrel 1995 — doi:10.1016/0278-2391(95)90630-4 | 40 côtés | 2 au-dessus de la crête, 1 au niveau | — | Position variable, pas de symétrie droite/gauche |

**Conséquence pour le simulateur :** le nerf lingual est **invisible** pour l'étudiant (comme en clinique). Toute action dans la **zone à risque linguale** est donc évaluée : incision distale orientée vers le lingual, fraisage ou perforation de la corticale linguale, écarteur lingual, élévateur poussé vers le lingual.

### 6.3 Seuils physiques
- **Seuil thermique osseux :** 47 °C pendant 1 minute, seuil classique de lésion osseuse thermique (Eriksson & Albrektsson 1983, doi:10.1016/0022-3913(83)90174-9). Le résumé n'est pas disponible sur PubMed : la valeur est à confirmer sur le texte intégral [À VALIDER]. Dans le simulateur, c'est un modèle **qualitatif** (voir §8.6).
- **Signes radiologiques de Rood & Shehab 1990** (doi:10.1016/0266-4356(90)90005-6) : sur 7 signes décrits, 3 sont significativement liés aux lésions du NAI et 2 probablement importants. La liste classique (assombrissement de la racine, interruption des lignes blanches du canal, déviation du canal, etc.) est à vérifier sur le texte intégral [À VALIDER]. Utilisé en v2 (bilan préopératoire).

### 6.4 Recommandations françaises
HAS / SFSCMFCO, *Avulsion des 3es molaires : indications, techniques et modalités*, mai 2019. Publiées aussi en anglais dans le JORMAS (doi:10.1016/j.jormas.2020.06.004). Points utilisés : voir le tableau du §5.

---

## 7. Interaction (souris, doigt, stylet)

Une seule couche d'entrée basée sur les **Pointer Events** (souris, toucher et stylet ; la pression est lue avec `pointer.pressure` quand elle existe).

| Action | Souris | Tactile / stylet |
|---|---|---|
| Utiliser l'instrument | Clic gauche maintenu + glisser | 1 doigt ou le stylet |
| Force / avance | Durée de l'appui + molette pour régler la force (jauge visible) | Pression du stylet si disponible, sinon un curseur de force à l'écran |
| Tourner la vue | Clic droit + glisser | 2 doigts (rotation) |
| Zoom | Molette | Pincer |
| Déplacer la vue | Clic milieu ou Maj + clic droit | 2 doigts (glisser) |
| Orientation de l'instrument | L'axe suit le rayon de la caméra par défaut. Touche A + glisser pour l'incliner (dans un cône de ± 30°). | Bouton « incliner » + glisser |
| Changer d'instrument | Plateau d'instruments (barre latérale) + raccourcis clavier 1–9 | Plateau d'instruments |
| Irrigation / aspiration | Bascule (touches I / P) ou bouton | Boutons |

Contraintes de réalisme :
- **Ouverture buccale limitée** : la caméra et l'axe des instruments sont contraints par un volume d'accès (commissure, joue, langue, ouverture inter-incisive d'environ 40–45 mm [À VALIDER]). Un instrument qui traverse la joue ou la langue sans écarteur provoque une lésion des tissus mous.
- **Vue en coupe (aide)** : petite fenêtre de coupe façon CBCT centrée sur la pointe de l'instrument, montrant la distance au canal. Elle est **seulement disponible en mode guidé et dans le débriefing** (en clinique, on n'a pas d'imagerie en temps réel).

Accessibilité : cibles tactiles d'au moins 44 px, contraste suffisant, aucun geste qui dépend seulement de la couleur.

---

## 8. Modèles de simulation

### 8.1 Volume et remaillage
- Volume en blocs de 16³ voxels. Chaque voxel contient `label` (Uint8) et `density` (Uint8, 0 = vide, 255 = plein) pour des surfaces lisses.
- **Marching cubes** par bloc dans un pool de Web Workers. Seuls les blocs modifiés sont remaillés, pendant la même image ou la suivante.
- Couleur et matériau du maillage par label dominant (os cortical, spongieux, émail, dentine, pulpe).
- Les labels 8 (37) et 9 (canal) sont rendus avec leurs propres maillages. Le canal n'est visible que s'il est exposé, ou en mode guidé (transparence).

### 8.2 Fraisage
- La fraise est une forme SDF : **boule** (tungstène, diamètre 1,4 / 2,3 mm) ou **fissure / Lindemann** (cylindre). Diamètres [À VALIDER].
- À chaque pas : la densité baisse dans la zone de la fraise selon la vitesse et la dureté du label (table §4.4). L'avance se fait le long de l'axe de l'instrument quand l'utilisateur appuie.
- Prise en compte de l'**instrument choisi** : contre-angle ou pièce à main électrique (correct) ou turbine à air (→ erreur d'emphysème, §9).
- **Fragmentation :** après chaque coupe dans la 38, un algorithme de composantes connexes (union-find par bloc) détecte les **fragments** de dent devenus indépendants. Chaque fragment devient un objet séparé.

### 8.3 Fragments et luxation (modèle simplifié)
Pour chaque fragment de la 38 :
- **Rétention** : un test de balayage le long de la direction de sortie demandée vérifie si le fragment est bloqué par de l'os, par la 37 ou par un autre fragment. Une contre-dépouille signifie qu'il est bloqué.
- **Ligament** : les voxels de ligament restant autour du fragment augmentent la résistance. Ils sont détruits progressivement par la luxation.
- **Élévateur** : l'utilisateur place la pointe (point d'appui) et applique une force (jauge) dans une direction. Selon le point d'appui et la direction :
  - fragment libre et axe dégagé → il se déplace, puis il est extrait (à la pince ou au davier) ;
  - bloqué par la 37 → la force est transmise à la 37 → **erreur : luxation ou lésion de la 37** ;
  - bloqué vers le lingual alors que la corticale est fine → **fracture de la corticale linguale**, puis **déplacement dans l'espace sous-mandibulaire** au-delà d'un seuil ;
  - racine courbée ou fine avec une force excessive → **fracture radiculaire** (le fragment se divise ; l'apex reste en place) ;
  - poussée vers le canal avec un apex proche (< seuil) → **compression du NAI** ;
  - appui sur la 37 comme point d'appui → erreur.
- Les seuils de force sont des paramètres de jeu à régler avec Binya [À VALIDER].

### 8.4 Tissus mous
- Maillage de surface de la gencive et de la muqueuse (épaisseur §3) recouvrant la crête, la face distale de la 37 et le trigone.
- **Bistouri (lame 15)** : la trajectoire du geste découpe le maillage (coupe de triangles le long de la trajectoire projetée). L'incision doit atteindre l'os : une profondeur insuffisante empêche un décollement propre.
- **Décolleur / rugine (type Molt)** : décolle la zone délimitée par les incisions. Le lambeau devient un tissu PBD ancré à sa base. **Décollement non sous-périosté** (angle de la rugine trop éloigné de l'os) → lambeau déchiré ou dilacéré.
- **Écarteur** (type Minnesota) : il tient le lambeau et la joue. Sans écarteur, le lambeau retombe sur le champ et les tissus de la joue entrent dans la zone de travail.
- **Tension** : un étirement excessif du lambeau entraîne une déchirure.
- **Suture** : l'utilisateur relie des paires de points de part et d'autre de l'incision (porte-aiguille + fil). Chaque point devient une contrainte PBD. On vérifie l'affrontement et la tension.

### 8.5 Saignement, irrigation, aspiration (partiels)
- **Saignement** : des sources sont créées sur les tissus coupés (débit plus élevé pour l'os spongieux et les tissus mous ; débit élevé si le canal est touché). Rendu : une « flaque » qui remplit les zones basses du champ opératoire (champ de hauteur 2D projeté) et des taches sur les surfaces.
- **Visibilité** : la flaque **masque** les structures. Travailler (fraiser ou luxer) dans une zone masquée au-delà d'un seuil donne l'erreur « travail à l'aveugle ».
- **Aspiration** : réduit la flaque là où se trouve la canule. La canule a sa propre position (deuxième pointeur, ou mode « assistant automatique » activable en mode guidé).
- **Irrigation** : liée au moteur de la fraise (on/off). Elle augmente la flaque (à aspirer) mais refroidit (§8.6).

### 8.6 Chaleur (qualitatif)
- Un accumulateur de chaleur est calculé autour de la pointe de la fraise : il augmente avec le temps de fraisage continu, la vitesse et l'absence d'irrigation, et il diminue avec l'irrigation et les pauses.
- Au-delà d'un seuil calibré pour représenter environ « 47 °C pendant 1 min » → erreur de **nécrose thermique osseuse**. La calibration se fait au ressenti avec Binya [À VALIDER]. Le message affiché reste qualitatif : il ne prétend pas mesurer une température réelle.

---

## 9. Catalogue des erreurs (moteur de règles)

Chaque erreur est définie dans `content/errors.json` : `id`, `nom`, `étape(s)`, `gravité` (critique / majeure / mineure), `détection` (règle), `conséquence affichée`, `explication pédagogique`, `sources` (DOI). Le moteur de règles évalue les événements de la simulation (contacts, forces, temps, états) **à chaque pas**.

| id | Erreur | Détection (v1) | Gravité | Source |
|---|---|---|---|---|
| `IAN_CONTACT` | Atteinte du NAI par la fraise | Densité retirée dans des voxels du label 9, ou la fraise à moins de 0,5 mm du canal [À VALIDER] | Critique | Valmaseda-Castellón 2001 ; Jerjes 2010 |
| `IAN_COMPRESSION` | Compression du NAI à la luxation | Force sur un fragment dirigée vers le canal avec un apex à moins de X mm [À VALIDER] | Critique | Valmaseda-Castellón 2001 (douleur à la luxation) |
| `LINGUAL_NERVE` | Atteinte du nerf lingual | La fraise, le bistouri ou un instrument entre dans le volume du nerf lingual (spline + marge) | Critique | Behnia 2000 ; Kiesselbach 1984 ; Jerjes 2010 |
| `LINGUAL_INCISION` | Décharge distale orientée vers le lingual | Angle de l'incision rétromolaire par rapport à l'axe de l'arcade du côté lingual | Majeure | Enseignement classique [À VALIDER] |
| `LINGUAL_RETRACTOR` | Écarteur sous-périosté lingual | Écarteur placé dans la zone linguale | Majeure | HAS 2019 (grade B) ; Pichler 2001 |
| `LINGUAL_PLATE_PERFORATION` | Perforation ou fracture de la corticale linguale | Fraisage traversant la corticale linguale, ou force linguale sur une corticale fine | Majeure | Cardoso 2025 ; Gumber 2023 |
| `DISPLACEMENT_SUBMANDIBULAR` | Déplacement d'un fragment dans l'espace sous-mandibulaire | Fragment poussé à travers une corticale linguale fracturée | Critique | Crespo Reinoso 2024 |
| `ADJACENT_TOOTH` | Lésion de la 37 | Fraise au contact du label 8, ou la 37 utilisée comme point d'appui, ou force transmise à la 37 | Majeure | Sayed 2019 ; Bouloux 2007 |
| `ROOT_FRACTURE` | Fracture radiculaire | Force excessive sur une racine retenue (§8.3) | Mineure → majeure si l'apex reste près du canal | Sayed 2019 |
| `MANDIBLE_FRACTURE_RISK` | Ostéotomie excessive / risque de fracture mandibulaire | Volume osseux retiré au-delà de N mm³ ou hauteur d'os résiduelle à l'angle sous un seuil, ± force élevée | Critique | Guillaumet-Claure 2022 |
| `EXCESSIVE_DISTAL_OSTECTOMY` | Ostéotomie distale excessive | Os retiré en distal de la 38 au-delà du nécessaire | Mineure | Valmaseda-Castellón 2001 |
| `AIR_TURBINE` | Turbine à air utilisée pour l'ostéotomie ou la section | Choix de l'instrument | Majeure | Romeo 2011 |
| `NO_IRRIGATION` / `THERMAL_NECROSIS` | Fraisage sans irrigation / surchauffe | Irrigation coupée pendant le fraisage ; accumulateur de chaleur au-dessus du seuil | Majeure | Eriksson & Albrektsson 1983 |
| `BLIND_WORK` | Travail sans visibilité | Action dans une zone masquée par le sang | Majeure | Principe chirurgical [À VALIDER] |
| `SOFT_TISSUE_INJURY` | Lésion de la joue, de la langue ou de la lèvre | Instrument actif traversant les tissus mous sans écarteur | Mineure | Sayed 2019 |
| `FLAP_TEAR` | Déchirure du lambeau | Tension PBD au-dessus du seuil, ou décollement non sous-périosté | Mineure | [À VALIDER] |
| `INCOMPLETE_DEBRIDEMENT` | Révision incomplète | Sac folliculaire, débris ou fragments restants à la fin | Mineure (lien avec l'alvéolite : 6,7 % en moyenne) | HAS 2019 ; Kostares 2024 |
| `RETAINED_FRAGMENT` | Fragment oublié | Fragment de la 38 non extrait (hors coronectomie) | Majeure | — |
| `SHARP_BONE_EDGE` | Bords osseux non régularisés | Courbure locale élevée sur les bords de l'ostéotomie | Mineure | [À VALIDER] |
| `NO_SUTURE` / `SUTURE_TENSION` | Absence de suture / suture sous tension | État de fin | Mineure | HAS 2019 (AE) |
| `LONG_OPERATION` | Temps opératoire prolongé | Durée au-delà d'un seuil | Information | Valmaseda-Castellón 2001 |

Règles transversales :
- Une erreur **critique** affiche immédiatement une conséquence visible (par exemple un saignement abondant du canal, ou un message « paresthésie labio-mentonnière probable »). La simulation **continue** pour apprendre à gérer la situation ; on peut aussi recommencer.
- Chaque erreur est horodatée et enregistrée avec la position 3D, pour le **rejeu** dans le débriefing.

---

## 10. Score, mode guidé, débriefing

### 10.1 Score (sur 100)
- Sécurité (50 %) : pénalités pondérées par la gravité des erreurs (critique −25, majeure −10, mineure −3 [À VALIDER]).
- Efficacité (25 %) : volume d'os retiré rapporté à un volume de référence (calculé sur une solution type), nombre de changements d'instrument inutiles, temps.
- Qualité finale (25 %) : alvéole propre, aucun fragment restant, bords régularisés, suture correcte.
- Chaque utilisation de l'aide du mode guidé applique une petite pénalité (−2).

### 10.2 Mode libre puis guidé
- Par défaut : **mode libre**, sans indication.
- **Déclenchement du guidage** si l'une de ces conditions est remplie (seuils [À VALIDER]) :
  - pas de progression d'étape depuis plus de 120 s ;
  - 3 tentatives ratées de suite sur un même geste ;
  - une erreur critique.
- Le guidage propose, dans l'ordre et à chaque clic de l'étudiant :
  1. un indice texte ;
  2. une **trajectoire fantôme** (ligne d'incision, zone d'ostéotomie, plan de section) superposée en 3D ;
  3. la vue en coupe avec la distance au canal.
- L'étudiant peut désactiver le guidage déclenché automatiquement.

### 10.3 Débriefing
- Score détaillé, chronologie, erreurs avec explication et **référence cliquable (DOI)**.
- **Rejeu 3D** de la session (enregistrement des actions, pas d'une vidéo) avec des marqueurs d'erreur.
- Comparaison avec la solution de référence (zones d'os retirées en trop ou en moins, en couleur).
- Export du rapport en PDF via l'impression du navigateur.
- Historique des sessions en `localStorage` (protégé par try/catch). Pas de serveur en v1.

---

## 11. Architecture du code

```
/
├─ index.html
├─ src/
│  ├─ main.ts                 # amorçage
│  ├─ app/                    # boucle, machine d'états des sessions, UI
│  ├─ input/                  # Pointer Events unifiés, gestes, jauge de force
│  ├─ camera/                 # caméra contrainte (volume d'accès buccal)
│  ├─ anatomy/
│  │  ├─ VoxelVolume.ts       # labels + densité, blocs, chargement de volume.bin
│  │  ├─ procedural/          # générateur SDF du cas procédural
│  │  └─ landmarks.ts
│  ├─ meshing/                # marching cubes + pool de workers
│  ├─ tools/                  # interface Tool + bistouri, rugine, écarteur, fraises, élévateurs, pince, curette, porte-aiguille, aspiration
│  ├─ sim/
│  │  ├─ drilling.ts
│  │  ├─ fragments.ts         # composantes connexes, luxation
│  │  ├─ softTissue/          # PBD, coupe, suture
│  │  ├─ fluids.ts            # saignement, irrigation, aspiration, visibilité
│  │  └─ heat.ts
│  ├─ rules/                  # moteur de règles d'erreurs (piloté par content/errors.json)
│  ├─ scoring/
│  ├─ guidance/
│  ├─ debrief/                # rapport, rejeu
│  └─ render/                 # matériaux, éclairage, post-traitements légers
├─ content/                   # JSON en français, édités par Binya
│  ├─ steps.json
│  ├─ errors.json
│  ├─ hints.json
│  ├─ literature.json
│  ├─ tools.json
│  ├─ tuning.json             # seuils et paramètres de jeu
│  └─ case-procedural.json
├─ public/cases/<id>/         # volume.bin, case.json, ATTRIBUTION.md
├─ tools/pipeline/            # Python : sélection et conversion ToothFairy2
├─ tests/                     # Vitest + Playwright
└─ docs/
   ├─ decisions.md
   ├─ questions-cliniques.md
   └─ SPEC-simulateur-38.md   # ce fichier
```

Principes :
- La simulation est **déterministe** (pas de temps de simulation constant, « fixed timestep », et graine aléatoire enregistrée), ce qui permet le rejeu et les tests.
- La simulation est **séparée du rendu** : la logique (volume, règles, score) est testable sans WebGL.
- Les événements passent par un bus typé (`ToolContact`, `TissueCut`, `ForceApplied`, `FragmentReleased`, etc.) écouté par le moteur de règles, le score et l'enregistreur.

---

## 12. Jalons

Chaque jalon se termine par une **démo publiée** sur GitHub Pages et une validation de Binya.

| Jalon | Contenu | Critère de fin |
|---|---|---|
| **M0** | Mise en place du projet (Vite, TypeScript, Three.js, ESLint, Vitest, Playwright, déploiement automatique). Cas procédural affiché (mandibule, 37, 38, canal en transparence). Caméra contrainte, souris et tactile. | La page s'ouvre sur ordinateur et smartphone. Navigation fluide. |
| **M1** | Volume de voxels + fraisage (boule, fissure) + remaillage par blocs en workers. Irrigation on/off. Détection `IAN_CONTACT`, `ADJACENT_TOOTH`, `AIR_TURBINE`, `NO_IRRIGATION`. | Fraisage à au moins 30 images/s sur tablette. Erreurs détectées dans les tests. |
| **M2** | Odontosection → fragments (composantes connexes). Élévateurs, pince ou davier, modèle de luxation (§8.3). Erreurs liées (fracture radiculaire, 37, corticale linguale, déplacement, compression du NAI). | Extraction complète possible. Les erreurs se déclenchent sur les cas de test. |
| **M3** | Tissus mous : incision, décollement, écarteur, lambeau PBD, suture. Erreurs liées. Nerf lingual (spline). | Séquence complète réalisable du début à la fin. |
| **M4** | Saignement, aspiration, visibilité, chaleur. Lésion des tissus mous de la joue et de la langue. | `BLIND_WORK` et `THERMAL_NECROSIS` fonctionnent. |
| **M5** | Moteur de règles complet piloté par JSON, score, débriefing avec références, rejeu. | Rapport complet après une session. |
| **M6** | Mode guidé (déclencheurs, indices, trajectoires fantômes, vue en coupe). | Le guidage se déclenche et aide réellement. Test avec Binya. |
| **M7** | Pipeline ToothFairy2 → cas réel choisi par Binya. Attribution CC BY-SA. | Le cas réel remplace le cas procédural sans changement de code. |
| **M8** | Finition : performances mobiles, accessibilité, accueil et tutoriel des commandes, page « Sources et licences ». | Utilisable par un étudiant sans explication orale. |
| v2 | Bilan préopératoire (panoramique et coupes simulées, signes de Rood & Shehab), coronectomie, variantes anatomiques, autres actes. | — |

---

## 13. Licences, données, réglementation

- **Code** : la licence est à choisir par Binya (propriétaire, ou open source si la vente n'est pas visée). Toutes les dépendances doivent avoir une licence permissive (MIT, BSD, Apache) ; à vérifier à chaque ajout (`docs/decisions.md`).
- **Données ToothFairy2** : CC BY-SA. Mettre une attribution visible dans l'application (« Sources et licences ») et dans `public/cases/<id>/ATTRIBUTION.md`, et citer les articles demandés par les auteurs. Les volumes dérivés sont redistribués sous CC BY-SA.
- **Aucune image d'atlas ou de livre** ne doit être intégrée dans l'application (droits d'auteur). Ces ouvrages servent seulement de **référence** à Binya pour valider l'anatomie et le protocole.
- **Pas de données de patients** dans le dépôt. Si un jour on utilise des CBCT du service : anonymisation, consentement et RGPD sont nécessaires (à voir avec la faculté ou l'hôpital).
- **Réglementation** : un outil de formation, sans finalité diagnostique ou thérapeutique pour un patient donné, n'est a priori pas un dispositif médical. Ne jamais présenter le logiciel comme un outil de planification d'un patient réel. À confirmer avant toute commercialisation.

---

## 14. Liste des points [À VALIDER] par Binya

Claude Code tient cette liste à jour dans `docs/questions-cliniques.md` :

1. Paramètres du cas par défaut (§3) : angulation, racines, distances, épaisseurs.
2. Convention angulaire de Winter (§4.2, étape 3).
3. Rayon du nerf lingual (§4.2, étape 7).
4. Déroulé opératoire (§5) : type de lambeau enseigné dans le service, direction de la décharge, fin de l'odontosection par fracture contrôlée, ordre des étapes, instruments.
5. Diamètres des fraises, liste exacte des instruments du plateau (§8.2, `content/tools.json`).
6. Ouverture buccale utilisée pour contraindre l'accès (§7).
7. Seuils de force, de chaleur, de distance au canal, de volume osseux (§8, §9).
8. Pondérations du score et seuils de déclenchement du guidage (§10).
9. Textes pédagogiques des erreurs et des indices (`content/errors.json`, `content/hints.json`).
10. Vérification sur texte intégral : Eriksson & Albrektsson 1983 (47 °C / 1 min) ; liste des signes de Rood & Shehab 1990.
11. Choix du cas réel ToothFairy2 parmi les candidats (M7).

---

## 15. Références (avec DOI)

- HAS / SFSCMFCO. Avulsion des 3es molaires : indications, techniques et modalités. Recommandations, mai 2019. https://www.has-sante.fr/jcms/p_3076150/ — version anglaise JORMAS : doi:10.1016/j.jormas.2020.06.004
- Patel et al. Prevalence and Pattern of Impacted Mandibular Third Molar. J Maxillofac Oral Surg 2024. doi:10.1007/s12663-024-02118-3
- Kumar et al. Prevalence and Pattern of Mandibular Third Molar Impaction in Eritrean Population. J Contemp Dent Pract 2017. doi:10.5005/jp-journals-10024-1998
- Alhajj et al. Prevalence and pattern of third molars impaction in a large Yemeni sample. Sci Rep 2024. doi:10.1038/s41598-024-73556-9
- Valmaseda-Castellón et al. Inferior alveolar nerve damage after lower third molar surgical extraction: a prospective study of 1117 surgical extractions. OOOOE 2001. doi:10.1067/moe.2001.118284
- Jerjes et al. Risk factors associated with injury to the inferior alveolar and lingual nerves following third molar surgery — revisited. OOOOE 2010. doi:10.1016/j.tripleo.2009.10.010
- Smith. Inferior alveolar nerve damage following removal of mandibular third molar teeth. Aust Dent J 1997. doi:10.1111/j.1834-7819.1997.tb00111.x
- Pichler & Beirne. Lingual flap retraction and prevention of lingual nerve damage associated with third molar surgery: a systematic review. OOOOE 2001. doi:10.1067/moe.2001.114154
- Kiesselbach & Chamberlain. Clinical and anatomic observations on the relationship of the lingual nerve to the mandibular third molar region. JOMS 1984. doi:10.1016/0278-2391(84)90085-5
- Behnia et al. An anatomic study of the lingual nerve in the third molar region. JOMS 2000. doi:10.1016/s0278-2391(00)90159-9
- Hölzle & Wolff. Anatomic position of the lingual nerve in the mandibular third molar region. IJOMS 2001. doi:10.1054/ijom.2001.0064
- Pogrel et al. The relationship of the lingual nerve to the mandibular third molar region: an anatomic study. JOMS 1995. doi:10.1016/0278-2391(95)90630-4
- Kostares et al. Prevalence of fibrinolytic alveolitis following extraction of impacted mandibular third molars: systematic review and meta-analysis. JSOMS 2024. doi:10.1016/j.jormas.2024.101810
- Sayed et al. Complications of Third Molar Extraction: a retrospective study from a tertiary healthcare centre in Oman. SQUMJ 2019. doi:10.18295/squmj.2019.19.03.009
- Guillaumet-Claure et al. Prevalence of intraoperative and postoperative iatrogenic mandibular fractures after lower third molar extraction: a systematic review. J Clin Exp Dent 2022. doi:10.4317/jced.58390
- Crespo Reinoso et al. Accidental Displacement of Third Molar: A Systematic Review. J Maxillofac Oral Surg 2024. doi:10.1007/s12663-023-02038-8
- Romeo et al. Subcutaneous emphysema during third molar surgery: a case report. Braz Dent J 2011. doi:10.1590/s0103-64402011000100015
- Bui, Seldin & Dodson. Types, frequencies, and risk factors for complications after third molar extraction. JOMS 2003. doi:10.1016/j.joms.2003.04.001
- Bouloux, Steed & Perciaccante. Complications of third molar surgery. Oral Maxillofac Surg Clin North Am 2007. doi:10.1016/j.coms.2006.11.013
- Gumber et al. Lingual cortical plate thickness and angulation of impacted mandibular third molars (CBCT). J Maxillofac Oral Surg 2023. doi:10.1007/s12663-022-01835-x
- Cardoso et al. Lingual plate thickness influences cortical bone injury during lower third molar extraction: a CBCT study. Oral Maxillofac Surg 2025. doi:10.1007/s10006-025-01386-8
- Eriksson & Albrektsson. Temperature threshold levels for heat-induced bone tissue injury. J Prosthet Dent 1983. doi:10.1016/0022-3913(83)90174-9
- Rood & Shehab. The radiological prediction of inferior alveolar nerve injury during third molar surgery. Br J Oral Maxillofac Surg 1990. doi:10.1016/0266-4356(90)90005-6
- Bailey et al. Surgical techniques for the removal of mandibular wisdom teeth. Cochrane Database Syst Rev 2020. doi:10.1002/14651858.CD004345.pub3
- ToothFairy2 : Bolelli et al. Multi-structure segmentation in CBCT volumes: the ToothFairy2 challenge. Med Image Anal 2026. doi:10.1016/j.media.2026.104095 — jeu de données : https://ditto.ing.unimore.it/toothfairy2 (CC BY-SA) ; Bolelli et al. Segmenting the Inferior Alveolar Canal in CBCTs Volumes: the ToothFairy Challenge. IEEE TMI 2024. doi:10.1109/TMI.2024.3523096

Données bibliographiques récupérées via PubMed le 5 décembre 2026.
