# Fraisage tactile simplifié — conception courte (8/12/2026)

**Pourquoi (Binya)** : le fraisage aux joysticks n'est pas assez fluide ; le curseur de profondeur et le joystick « Position » gênent ; on ne voit pas si la fraise coupe.

**Décisions de Binya**

1. Fraisage fluide : décaler la fraise ne doit pas bloquer parce que le fond n'est pas au même niveau partout.
   - Fraise Zekrya (ex « fissure ») : en la décalant pendant le fraisage, elle garde sa profondeur (elle coupe de côté sur sa longueur).
   - Fraise boule : en la décalant, elle remonte à la surface (elle suit l'os ou le fond déjà creusé).
2. Indicateur : contre-angle plus opaque ; la fraise devient orange et « Fraisage » s'affiche pendant qu'elle coupe vraiment.
3. Plus de curseur de profondeur : tant que « Fraiser » est tenu, la fraise s'enfonce d'elle-même, à la vitesse où elle coupe, jusqu'à la butée de la tête du contre-angle. Le délai d'une seconde avant de couper reste.
4. Plus de joystick « Position » : un doigt glissé sur le champ déplace la fraise (déplacement relatif : le doigt n'a pas à cacher la fraise) ; deux doigts déplacent, zooment et tournent la vue, trois doigts l'orbitent.
5. Sur tablette et ordinateur, le bouton « Options » masque ou affiche le volet de droite.
6. Irrigation : plus de commande ni d'erreur ; l'irrigation est considérée comme toujours en marche.
7. La fraise fissure est renommée « fraise Zekrya » (dimensions inchangées : question 64).

**Approche** : réutiliser le modèle de la souris, où la fraise suit la matière à mesure qu'elle coupe (`computePose`), en l'appliquant aux joysticks ; la règle boule / Zekrya s'applique aux deux modes. Le chemin « curseur » reste seulement pour la démo (en attente), qui le pilote.

**Hors champ** : valeurs cliniques des fraises, de la tête et des butées ; autres règles ; démo.
