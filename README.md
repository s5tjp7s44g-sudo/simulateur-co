# Simulateur 3D — avulsion de 38 incluse

Logiciel de formation (web, Three.js) : avulsion chirurgicale d'une 38 incluse, gestes libres, détection d'erreurs sourcées. Cahier des charges : [`docs/SPEC-simulateur-38.md`](docs/SPEC-simulateur-38.md).

**État : jalon M0 validé par Binya le 5/12/2026 ; jalon M1 (fraisage) en cours de validation** — cas procédural affiché (mandibule, 37, 38 mésio-angulée, canal en transparence, nerf lingual en repère), caméra contrainte par un cône d'accès, souris et tactile.

## Lancer

```bash
npm install
npm run dev        # génère le cas procédural puis ouvre le serveur de dev
npm test           # tests unitaires (Vitest)
npm run test:e2e   # tests de fumée navigateur (Playwright, ordinateur + smartphone)
npm run build      # version de production dans dist/
```

## Où modifier quoi (sans toucher au code)

- `content/case-procedural.json` : anatomie du cas procédural (chaque valeur avec sa source).
- `content/tuning.json` : caméra, seuils et réglages de jeu.
- `content/ui.json` : textes de l'interface.
- `docs/questions-cliniques.md` : points à valider · `docs/decisions.md` : choix techniques.
- `docs/validation/` : captures pour la validation de chaque jalon.

## Déploiement

GitHub Pages via `.github/workflows/ci-pages.yml` sur la branche `main`. À activer une fois : _Settings → Pages → Source : GitHub Actions_.
