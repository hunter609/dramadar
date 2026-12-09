# Changelog

Toutes les évolutions notables de Dramadar. Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versions [SemVer](https://semver.org/lang/fr/).

## [Non publié]

## [1.3.0] - 2026-12-09

### Ajouté
- Recherche par image quand une capture ne contient pas de texte (par exemple une scène avec seulement les acteurs) : boutons Google Lens et Bing, image copiée automatiquement pour la coller, et explications pour le téléphone.

## [1.2.0] - 2026-12-09

### Ajouté
- Liens d'épisodes TikTok « Short Drama » (`tiktok.com/shortdrama/episode/…`) : reconnus immédiatement, avec un message clair qui demande une capture d'écran (TikTok ne publie pas le titre de ces épisodes).

### Corrigé
- Plus d'erreur CORS dans la console pour ces liens (l'appel oEmbed qui échouait n'est plus fait).

## [1.1.2] - 2026-12-09

### Corrigé
- Sur téléphone, le bouton « Coller » ne déclenche plus de demande d'autorisation (bloquée par Android quand une bulle de discussion est ouverte) : il place le curseur dans le champ et explique comment coller.

## [1.1.1] - 2026-12-09

### Corrigé
- En-tête responsive : boutons de même hauteur et de même forme, drapeau aligné avec son code, affichage sur une ligne jusqu'à 320 px.
- Avertissements de la console : `enctype` du partage (manifest) et permissions du lecteur vidéo.

## [1.1.0] - 2026-12-09

### Ajouté
- Sélecteur de langue moderne : drapeaux ronds, noms natifs, navigation au clavier, détection automatique de la langue du navigateur.
- Interface traduite en **espagnol** et en **hindi** (en plus du français et de l'anglais).

### Corrigé
- Sur mobile, l'en-tête reste sur une ligne et le menu passe bien au-dessus du contenu.

## [1.0.1] - 2026-12-09

### Ajouté
- Lien du site en ligne : https://dramadar.netlify.app/ (README, balises `canonical` et Open Graph pour de beaux aperçus quand on partage le lien).

### Modifié
- Documentation : le déploiement continu est assuré par Netlify (à chaque push), et les vérifications se lancent en local avec `npm run check`.

## [1.0.0] - 2026-12-09

### Ajouté
- Identification d'un drama depuis un lien (TikTok, Facebook, Instagram, YouTube, X, Dailymotion), une capture d'écran, une vidéo ou un titre.
- OCR dans le navigateur (Tesseract.js), avec fusion des titres écrits sur deux lignes.
- Titre exact via les liens promo des applis officielles (FlickReels, ReelShort, DramaBox…).
- Recherche des versions complètes sur Dailymotion, classées par correspondance, durée et langue.
- Versions dans d'autres langues grâce à la traduction gratuite du titre, vérifiées par une durée identique.
- PWA installable avec cible de partage Android, historique local et interface FR/EN.
- Choix de la langue de visionnage préférée, indépendant de la langue de l'interface.
- Architecture qui tient la charge : recherche côté navigateur, cache CDN durable, rate-limit à l'edge.
- `npm run check` (tests unitaires + vérification de syntaxe), guide de contribution et templates d'issues et de PR.
- `CODEOWNERS` : toute modification passe par la relecture du propriétaire.

### Sécurité
- Résolveur protégé contre la SSRF, avec résolution DNS épinglée à la connexion (anti DNS rebinding).
- CSP stricte, et aucune donnée externe insérée en HTML.
