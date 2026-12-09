# Contribuer à Dramadar

Merci de ton intérêt ! Ce guide décrit le flux de travail du projet.

## Modèle de branches (Git Flow)

| Branche | Rôle |
|---|---|
| `main` | Production. Chaque commit est déployé par Netlify et correspond à une version taguée (`v1.0.0`…). On n'y pousse jamais directement. |
| `develop` | Intégration : les nouvelles fonctionnalités s'y rejoignent avant une release. |
| `feat/<sujet>` | Nouvelle fonctionnalité, créée depuis `develop`. |
| `fix/<sujet>` | Correction de bug, créée depuis `develop`. |
| `docs/<sujet>`, `ci/<sujet>`, `chore/<sujet>` | Documentation, intégration continue, maintenance. |
| `release/<x.y.z>` | Préparation d'une version : `develop` → `main`, puis tag. |
| `hotfix/<sujet>` | Correction urgente créée depuis `main`, fusionnée dans `main` **et** `develop`. |

```
main     ●────────────────────────●  v1.0.0
          \                      /
develop    ●──●───────●───────●──●
               \     / \     /
feat/…          ●───●   ●───●
```

Les fusions se font en `--no-ff` (ou via Pull Request), pour garder la trace de chaque branche dans l'historique.

## Workflow

```bash
git switch develop && git pull
git switch -c feat/ma-fonctionnalite
# … code + tests …
npm run check            # tests unitaires + vérification de syntaxe, à lancer avant chaque push
git commit -m "feat: ajoute …"
git push -u origin feat/ma-fonctionnalite
# puis ouvre une Pull Request vers develop
```

## Déploiement

Netlify déploie automatiquement : chaque push sur `main` met le site en production, et chaque Pull Request reçoit une *Deploy Preview* (une URL de test) pour vérifier les changements avant de fusionner.

## Messages de commit ([Conventional Commits](https://www.conventionalcommits.org/fr/))

`<type>(<portée optionnelle>): <description à l'impératif>`

| Type | Usage |
|---|---|
| `feat` | nouvelle fonctionnalité |
| `fix` | correction de bug |
| `docs` | documentation |
| `ci` | intégration continue |
| `refactor` | restructuration sans changement de comportement |
| `test` | ajout ou correction de tests |
| `chore` | maintenance (outils, config) |

Exemples : `feat(search): ajoute la recherche par mots-clés`, `fix(ui): cache le panneau radar après la recherche`.

## Versionnage

[SemVer](https://semver.org/lang/fr/) : `MAJEUR.MINEUR.CORRECTIF`. Chaque release est décrite dans [CHANGELOG.md](CHANGELOG.md).

## Règles du code

- **Zéro dépendance** à l'exécution, et aucun service payant ni clé d'API.
- Toute logique pure va dans `public/core/` (partagée navigateur + serveur) et doit être testée dans `test/`.
- Aucune donnée externe n'est insérée en HTML : on utilise `textContent` (voir le helper `h()` dans `app.js`).
- Tout appel réseau côté serveur vers une URL fournie par l'utilisateur passe par `safeFetch` (protection SSRF).
- Interface : chaque texte visible a sa traduction FR et EN dans `public/i18n.js`.
