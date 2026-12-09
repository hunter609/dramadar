# Dramadar 📡🎬

> **Un extrait suffit. On trouve le drama entier.**

### 🌐 Essayer maintenant : **[dramadar.netlify.app](https://dramadar.netlify.app/)**

Dramadar retrouve le **titre exact** d'un drama (mini-drama, C-drama, K-drama, film…) à partir de :

- un **lien** TikTok, Facebook (reel / fb.watch), Instagram, YouTube (Shorts), X, Dailymotion…
- une **capture d'écran** (glisser-déposer, Ctrl+V, ou bouton);
- une **vidéo** (extraits sur le téléphone);
- ou simplement un **titre** approximatif.

… puis propose les **liens pour le regarder en entier** (surtout Dailymotion), triés par pertinence et par **langue** (English, Français, हिंदी, Español, Português, العربية, Indonesia…).

> 💌 **Dédicace** : Dramadar est dédié à ma grand-mère, qui me demande toujours de lui trouver des dramas, juste pour le plaisir. Pour toi, Mamie. Bon visionnage !

100 % gratuit · aucun compte · aucune clé d'API · open source (MIT) · hébergeable sur le plan gratuit de Netlify.

---

## Fonctionnalités

| | |
|---|---|
| 🔗 **Liens sociaux** | Lit la légende/hashtags via oEmbed (TikTok, YouTube, Dailymotion) ou Open Graph (Facebook, Instagram, X, pages web). |
| ✅ **Titre officiel des applis** | Beaucoup de reels Facebook/TikTok sont des pubs d'applis de mini-dramas (FlickReels, ReelShort, DramaBox, ShortMax…) dont la légende ne contient qu'un lien promo. Dramadar suit ce lien et récupère le **titre exact** auprès de l'appli, affiché « Titre confirmé par FlickReels ». |
| 🖼️ **OCR dans le navigateur** | Tesseract.js lit le texte incrusté des captures et de 4 images extraites des vidéos. **Rien n'est envoyé** au serveur. |
| 🧠 **Détection du titre** | Motifs explicites (`Drama: …`, `Titre : …`), guillemets et crochets asiatiques `《…》`, hashtags CamelCase, lignes OCR en majuscules (y compris un titre coupé sur 2 lignes). Les hashtags génériques (#fyp, #drama, #reelshort…) sont ignorés. |
| 🏆 **Classement** | Similarité tolérante (pluriels, fautes d'OCR, hashtags collés) + bonus « Full Movie / Complete », longue durée, popularité. Les ré-uploads identiques sont fusionnés. |
| 🗣️ **Autres langues automatiquement** | Tu envoies un titre anglais mais tu préfères le français ? Dramadar traduit le titre (MyMemory, gratuit, sans clé, depuis le navigateur) en français, espagnol, portugais et hindi, puis cherche les versions doublées ou sous-titrées. Celles qui ont **la même durée** que l'original sont marquées « Même durée ✓ » (presque sûrement le même drama). Un bouton « Regarder en français » apparaît selon la langue de l'interface. |
| 🌍 **Langues** | Détection par écriture (devanagari, arabe, hangul…) et mots-clés (Hindi, VF, doblado, dublado, sub indo…). Onglets par langue. |
| ▶️ **Aperçu intégré** | Lecteur Dailymotion dans une fenêtre, sans quitter le site. |
| 📲 **PWA + Share Target** | Installable sur Android : *Partager → Dramadar* directement depuis TikTok/Facebook. |
| 🔁 **Liens partageables** | `/?q=titre` ou `/?url=lien` relance la recherche. |
| 🕘 **Historique local** | Dernières trouvailles en `localStorage`, aucun compte. |
| 🔎 | Capture sans texte (seulement les acteurs) ? Recherche par image en un clic via Google Lens ou Bing. |
| 🌐 | Interface en **français, anglais, espagnol et hindi**, avec un sélecteur à drapeaux (langue du navigateur détectée automatiquement ; facile d'en ajouter une dans `public/i18n.js` et `public/flags.js`). |

## Architecture pensée pour des milliers d'utilisateurs simultanés

```
Navigateur (fait ~95 % du travail)                       Netlify (gratuit)
├─ OCR Tesseract.js (local)                              ├─ CDN : site statique
├─ oEmbed TikTok / YouTube, API Dailymotion (CORS) ──►   │   (aucun build)
├─ extraction du titre + recherche Dailymotion   ──►     ├─ /api/resolve  ← Facebook, Instagram, X, web
│  directement depuis l'IP de l'utilisateur              │     · réponse en cache CDN durable 1 h
├─ cache localStorage 6 h                                │     · rate-limit à l'edge (40/min/IP)
└─ secours : /api/find si Dailymotion est bloqué  ──►    └─ /api/find     ← secours + API JSON publique
                                                               · cache CDN 15 min, rate-limit 30/min/IP
```

Pourquoi ça tient la charge sans payer :

1. **Pas de serveur dans le chemin principal** : la recherche part du navigateur de chaque visiteur vers l'API publique Dailymotion. Il n'y a ni quota partagé ni IP serveur à bannir, et ça ne coûte aucune invocation de fonction.
2. **Le CDN absorbe les liens viraux** : `/api/resolve` répond avec `Netlify-CDN-Cache-Control: durable`. Les liens sont **canonicalisés** (paramètres de tracking `?mibextid`, `?si`, `?is_from_webapp`… supprimés), donc 10 000 personnes qui collent le même reel = **1 seule** exécution par heure.
3. **Rate-limit à l'edge** (`config.rateLimit`) : les requêtes abusives sont bloquées avant d'atteindre la fonction et ne sont pas facturées.
4. **OCR 100 % client** : le coût CPU est réparti sur les appareils des utilisateurs.
5. **Statique + Service Worker** : l'interface est servie par le CDN, et reste disponible hors ligne une fois chargée.

## Déployer sur Netlify (gratuit)

La version officielle tourne sur **https://dramadar.netlify.app/**, redéployée automatiquement à chaque push sur `main`. Pour héberger ta propre copie :

1. Pousse ce dossier sur GitHub (ou GitLab).
2. Sur [app.netlify.com](https://app.netlify.com) : **Add new site → Import an existing project** → choisis le dépôt.
3. Laisse les réglages détectés depuis `netlify.toml` (*publish* : `public`, *functions* : `netlify/functions`, pas de commande de build) → **Deploy**.

Ou en ligne de commande :

```bash
npm i -g netlify-cli
netlify deploy --prod
```

Si tu héberges ta propre copie, remplace l'adresse du site dans `public/index.html` (balises `canonical` et `og:*`) et le lien du dépôt (`#repoLink`).

## Développement local

Node ≥ 20, **aucune dépendance** à installer.

```bash
npm run dev     # http://localhost:8888 (sert /public + /api/* avec les mêmes en-têtes que Netlify)
npm test        # tests unitaires (node:test)
```

## Structure

```
public/                 site statique (servi par le CDN)
  index.html, styles.css, app.js, i18n.js, ocr.js, sw.js, manifest.webmanifest, logo.svg, _headers
  core/                 logique partagée navigateur + serveur (ES modules, sans dépendances)
    text.mjs            normalisation, similarité tolérante
    extract.mjs         texte (légende/OCR) → titres candidats
    lang.mjs            détection de la langue d'une vidéo
    search.mjs          recherche Dailymotion + classement + « titre exact »
    platform.mjs        validation/canonicalisation des liens, oEmbed CORS
    pipeline.mjs        orchestration côté navigateur (cache, secours serveur)
src/core/resolve.mjs    serveur uniquement : lecture des pages (anti-SSRF, DNS épinglé)
src/core/official.mjs   serveur uniquement : titre exact via les liens promo des applis officielles
src/server/             handlers HTTP testables (find, resolve, helpers)
netlify/functions/      enveloppes Netlify (+ rate-limit edge)
scripts/dev-server.mjs  serveur local sans dépendance
test/                   tests unitaires
```

## Sécurité & vie privée

- **SSRF** : seules les URL http(s) sur ports 80/443 sont acceptées, sans identifiants. Les IP privées, loopback, link-local et metadata cloud sont refusées **au moment de la connexion** (DNS épinglé, ce qui bloque aussi le DNS rebinding). Chaque redirection est revalidée (5 max) et la page lue est limitée à 1,5 Mo.
- **XSS** : aucune donnée externe n'est insérée en HTML (`textContent` uniquement). Une CSP stricte est définie dans `public/_headers`.
- **Vie privée** : captures et vidéos restent sur l'appareil. Pas de cookies, pas de tracking, pas de compte.

## Limites connues

- Quand la légende n'est qu'une phrase d'accroche sans lien officiel, Dramadar propose des **pistes marquées « incertaine »** (recherche par mots-clés) et invite à envoyer une capture où le titre est visible. Il n'affiche pas de faux « meilleur résultat ».
- Le résolveur FlickReels utilise un point d'accès public non documenté. S'il change, Dramadar retombe simplement sur l'analyse de la légende.
- Facebook/Instagram peuvent masquer la légende de certains reels (privés, login wall). Dans ce cas, utilise une capture d'écran ou tape le titre.
- L'OCR est réglé sur l'anglais et le français (`eng+fra`). Pour lire le hindi incrusté, ajoute `hin` dans `public/ocr.js` (téléchargement plus lourd).
- La qualité dépend de ce qui est publié sur Dailymotion. Les liens « Chercher aussi sur » couvrent YouTube, Google, Bing, MyDramaList et les applis officielles.
- Dramadar n'héberge aucune vidéo : il pointe vers des pages publiques de tiers. Pour soutenir les créateurs, privilégie les applis officielles (ReelShort, DramaBox, ShortMax…).

## Licence

MIT. Voir [LICENSE](LICENSE). OCR : [Tesseract.js](https://github.com/naptha/tesseract.js) (Apache-2.0). Polices : Instrument Serif et Onest (SIL OFL) via Fontsource/jsDelivr.
