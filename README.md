# OpenReel Studio

**Montage vidéo collaboratif open-source, 100 % dans le navigateur** — inspiré de DaVinci Resolve.
React + TypeScript + Vite · rendu WebGL · mixage Web Audio · export ffmpeg.wasm · synchronisation Yjs (CRDT) via un petit serveur Node sur Render.

- Frontend statique → **GitHub Pages** (gratuit)
- Backend de synchronisation → **Render** (offre gratuite, Node)
- **Aucun média n'est envoyé sur un serveur** : les rushs restent sur les disques des monteurs (File System Access API) ; seuls la timeline (JSON/CRDT) et les curseurs transitent.

## Sommaire

1. [Fonctionnalités](#fonctionnalités)
2. [Arborescence](#arborescence)
3. [Démarrage local](#démarrage-local)
4. [Déploiement](#déploiement)
5. [Session collaborative](#session-collaborative)
6. [Échange avec DaVinci Resolve](#échange-avec-davinci-resolve)
7. [Raccourcis clavier](#raccourcis-clavier)
8. [Limites connues et honnêteté technique](#limites-connues-et-honnêteté-technique)
9. [Licence](#licence)

## Fonctionnalités

### Pages (onglets en bas, comme dans Resolve)

| Page | Contenu |
|---|---|
| **Média** | Ouverture d'un dossier local (`showDirectoryPicker`) ou de fichiers, glisser-déposer, pool du projet, prévisualisation, relié par nom de fichier, import FCPXML / EDL / DRP / JSON. |
| **Montage** | Timeline multipiste vidéo/audio, outil Lame (coupe), Sélection, Aimant (images + bords des clips), déplacement intra/inter-pistes, rognage des bords, glisser-déposer depuis le pool, fondus et transitions (fondu au noir, dip to black, fondu enchaîné), images clés (opacité, échelle, X, Y, rotation, volume), inspecteur complet. |
| **Étalonnage** | Roues chromatiques **Lift / Gamma / Gain** rendues par shaders WebGL, contraste, saturation, température, courbes RVB (maître, R, G, B) avec points de contrôle, LUT 256×1 appliquée dans le shader, oscilloscopes temps réel **Waveform** et **Parade RVB**, 6 looks prédéfinis, comparateur avant/après. |
| **Fairlight** | Mixeur multipiste : fader de volume (0–2), panoramique, EQ 3 bandes par piste (low shelf 120 Hz, peaking 1 kHz, high shelf 8 kHz), mute, vumètres RMS temps réel, tranche master. Tout agit en direct sur le graphe Web Audio. |
| **Livraison** | Rendu temps réel du canvas + mixage audio : **WebM (VP9/Opus)** ou **MP4 H.264/AAC** via ffmpeg.wasm ; export **FCPXML 1.10**, **EDL CMX3600**, **paquet `.openreel.drp`** (ZIP) et **JSON** complet. |

### Collaboration temps réel

- Bouton **« Créer une session collaborative »** → `POST /api/rooms` sur Render → salle + lien d'invitation `?room=<id>`.
- Écran de chargement dédié au **cold start Render** (réveil jusqu'à 60 s) avec messages d'étape et annulation.
- Les monteurs rejoignent par le lien ; leur **propre copie locale des rushs** est reliée par nom de fichier.
- **Yjs** (CRDT) synchronise pistes, clips, coupes, effets, images clés et noms de médias en direct ; l'**awareness** diffuse noms, couleurs, tête de lecture et curseurs (lignes colorées sur la timeline).
- Tolérance aux pannes : fusion CRDT sans perte, reconnexion automatique, salle en mémoire côté Render (TTL 24 h, suppression après 2 h vide).

## Arborescence

```
openreel-studio/
├── .github/workflows/deploy.yml     # CI/CD GitHub Pages (build + deploy-pages)
├── package.json                     # workspaces npm (client, server)
├── package-lock.json
├── render.yaml                      # Blueprint Render (Web Service gratuit)
├── LICENSE                          # MIT
├── README.md
├── server/                          # Backend de synchronisation (Render)
│   ├── package.json
│   └── index.js                     # Express (API salles) + y-protocols WebSocket
└── client/                          # SPA React + TypeScript + Vite
    ├── index.html
    ├── package.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── public/favicon.svg
    └── src/
        ├── main.tsx
        ├── App.tsx                  # coquille, onglets de pages, raccourcis, overlay cold start
        ├── vite-env.d.ts
        ├── types/project.ts         # modèle de données (Clip, Track, Grade, Keyframe…)
        ├── utils/
        │   ├── defaults.ts          # valeurs neutres, créateurs, couleurs
        │   ├── format.ts            # timecode, durées, interpolation de clés
        │   └── resolveParser.ts     # FCPXML / EDL / DRP : lecture, écriture, recompression
        ├── collab/
        │   ├── doc.ts               # structure Y.Doc + toutes les mutations CRDT
        │   └── session.ts           # création de salle, cold start, WebsocketProvider, présence
        ├── store/useEditor.ts       # store Zustand (snapshot Yjs + UI locale + actions)
        ├── engine/
        │   ├── colorShader.ts       # shaders GLSL d'étalonnage + LUT de courbes + presets
        │   ├── WebGLRenderer.ts     # composition de la timeline (transforms, opacité, grade)
        │   ├── AudioEngine.ts       # graphe Web Audio, transport, fondus, EQ, vumètres
        │   ├── mediaLibrary.ts      # rushs locaux, sondage des métadonnées, éléments HTML
        │   ├── scopes.ts            # waveform + parade RVB
        │   └── exporter.ts          # MediaRecorder + ffmpeg.wasm (MP4 H.264, remux WebM)
        ├── components/
        │   ├── controls.tsx         # SliderField, Btn, Pill
        │   ├── TopBar.tsx           # projet, timecode, undo/redo, session, modale d'invitation
        │   ├── Viewer.tsx           # moniteur WebGL + transport
        │   ├── Timeline.tsx         # timeline multipiste (lame, aimant, rognage, DnD, pairs)
        │   ├── Inspector.tsx        # propriétés, transitions, clés, presets
        │   ├── EditPage.tsx         # pool compact + moniteur + inspecteur + timeline
        │   ├── MediaPage.tsx        # rushs locaux + pool + import Resolve
        │   ├── ColorPage.tsx        # étalonnage
        │   ├── ColorWheel.tsx       # roue chromatique WebGL
        │   ├── CurveEditor.tsx      # éditeur de courbes RVB
        │   ├── ScopesView.tsx       # oscilloscopes
        │   ├── FairlightPage.tsx    # mixeur + vumètres
        │   └── DeliverPage.tsx      # rendu vidéo + exports timeline
        └── styles/app.css           # thème sombre
```

## Démarrage local

Prérequis : Node.js ≥ 20.

```bash
npm install                 # installe client + server (workspaces)
npm run dev:server          # serveur de synchro sur http://localhost:8787
npm run dev:client          # client sur http://localhost:5173 (ouvrir Chrome/Edge)
```

Le client utilise par défaut `http://localhost:8787`. Pour une autre URL, créez `client/.env.local` :

```
VITE_SYNC_SERVER_URL=http://localhost:8787
```

Build de production : `npm run build` (dans `client/dist`) · vérification de types : `npm run typecheck`.

> Navigateur recommandé : **Chrome ou Edge** (File System Access API, MediaRecorder VP9/Opus, WebGL). Firefox/Safari fonctionnent pour l'essentiel mais sans `showDirectoryPicker` (utiliser « Choisir des fichiers »).

## Déploiement

### 1. Frontend sur GitHub Pages

1. Créez un dépôt GitHub public et poussez ce dossier sur `main`.
2. **Settings → Pages → Build and deployment → Source : GitHub Actions**.
3. **Settings → Secrets and variables → Actions → Variables** : ajoutez `SYNC_SERVER_URL` = `https://<nom-du-service>.onrender.com`.
4. Le workflow `.github/workflows/deploy.yml` se déclenche à chaque push : `npm ci`, typecheck, `vite build` avec `base: './'` (fonctionne en sous-dossier `/<dépôt>/`) et déploie l'artefact.
5. L'adresse est `https://<compte>.github.io/<dépôt>/`.

### 2. Backend sur Render (offre gratuite)

1. Render Dashboard → **New → Blueprint** → sélectionnez le dépôt : `render.yaml` crée le service `openreel-sync` (plan `free`, région Francfort, `rootDir: server`, `npm install`, `npm start`, health check `/health`).
2. Optionnel — variables d'environnement :
   - `ALLOWED_ORIGINS` : `https://<compte>.github.io,http://localhost:5173` (vide = toutes origines).
   - `ROOM_TTL_MS` (défaut 24 h), `EMPTY_GRACE_MS` (défaut 2 h), `MAX_ROOMS` (défaut 200).
3. Copiez l'URL du service dans la variable `SYNC_SERVER_URL` du dépôt GitHub et relancez le workflow.

Render endort un service gratuit après ~15 min d'inactivité : le premier appel HTTP le réveille en 30 à 60 s, ce que gère l'écran de chargement. Le serveur ne stocke rien sur disque : les salles vivent en RAM et disparaissent au redéploiement (les documents Yjs des clients se resynchronisent alors automatiquement).

## Session collaborative

1. Un monteur ouvre le projet (ou charge ses rushs) puis clique **Créer une session collaborative**.
2. Le frontend appelle `GET /health` puis `POST /api/rooms` ; Render renvoie `{ roomId, wsUrl, hostToken }`.
3. Le lien d'invitation (`…/?room=<roomId>`) est copié et partagé.
4. Chaque invité ouvre le lien, charge **ses fichiers locaux de même nom** via la page Média (« Ouvrir un dossier » ou « Relier les médias manquants »).
5. Toute coupe, déplacement, effet, étalonnage, réglage de mixage est écrit dans le `Y.Doc` et diffusé en quelques ms. Les curseurs et têtes de lecture des autres apparaissent sur la timeline.

API du serveur :

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/health` | Réveil + état (`uptime`, nombre de salles) |
| POST | `/api/rooms` | Crée une salle → `roomId`, `wsUrl`, `hostToken`, `expiresAt` |
| GET | `/api/rooms/:id` | Existe ? participants, expiration |
| DELETE | `/api/rooms/:id` | Ferme la salle (en-tête `X-Host-Token`) |
| WS | `/<roomId>` | Protocole binaire y-websocket (sync + awareness) |

## Échange avec DaVinci Resolve

Module : `client/src/utils/resolveParser.ts`.

| Format | Lecture | Écriture | Remarques |
|---|---|---|---|
| **FCPXML 1.10** | `parseFCPXML` | `generateFCPXML` | Piste vidéo principale dans la storyline (avec `<gap>`), autres pistes en clips connectés (`lane` négatif), fondus/opacité en `<adjust-blend>`. Resolve : Fichier → Importer → Timeline. |
| **EDL CMX3600** | `parseEDL` | `generateEDL` | Coupes, pistes V / V2 / A / A2, timecodes non-drop. Aucun effet. |
| **DRP** | limité | paquet OpenReel | Voir ci-dessous. |
| **JSON OpenReel** | oui | oui | Snapshot complet (grade, courbes, clés). |

### La vérité sur le format .drp

Un export natif **DaVinci Resolve `.drp` n'est pas un ZIP de XML** : c'est un conteneur binaire propriétaire, non documenté, sans spécification publique. Un outil open-source ne peut donc pas le reconstruire à l'identique — tout logiciel qui prétend le faire fait de l'ingénierie inverse fragile.

Ce que fait `resolveParser.ts`, sans mentir :

- `readDRP(data)` : détecte la signature ZIP (`PK`). Si c'est un ZIP (archive communautaire, paquet OpenReel, archive contenant des timelines XML/FCPXML/EDL/JSON), il liste les entrées, décode les XML/JSON texte, en extrait les timelines et conserve les fichiers XML pour inspection. Si c'est un binaire natif, il lève une erreur explicite invitant à exporter la timeline en FCPXML/EDL depuis Resolve.
- `recompressDRP(original, replacements)` : relit une archive ZIP, remplace/ajoute des entrées et réécrit un ZIP valide (recompression).
- `buildDRP(project)` : produit un **paquet OpenReel** `.openreel.drp` (ZIP) contenant `OpenReel/project.json`, `OpenReel/Timeline.fcpxml`, `OpenReel/Timeline.edl`, `OpenReel/manifest.json`, `OpenReel/LISEZ-MOI.txt`. Il se réimporte dans OpenReel (`readDRP`) et son FCPXML s'importe dans Resolve. **Ce n'est pas un projet natif Resolve**, et l'extension + le LISEZ-MOI le rappellent.

### Aller-retour recommandé

1. Dans Resolve : ouvrir le projet → **Fichier → Exporter → Timeline…** → format **FCPXML** (ou EDL).
2. OpenReel → page Média → **Importer FCPXML / EDL / DRP** → choisir remplacer ou ajouter à la suite.
3. Relier les rushs locaux par nom de fichier (page Média → « Relier les médias manquants »).
4. Monter, étalonner, mixer en solo ou à plusieurs.
5. Page Livraison → **Exporter FCPXML** (ou EDL) → dans Resolve : **Fichier → Importer → Timeline…** → choisir le `.fcpxml`.

Ce qui passe : coupes, positions, durées, pistes multiples, noms de médias, fondus/opacité (FCPXML). Ce qui ne passe pas par FCPXML/EDL : l'étalonnage complet, les courbes, les images clés et l'EQ — ils restent dans le JSON / paquet OpenReel (relus par OpenReel uniquement).

## Raccourcis clavier

| Touche | Action |
|---|---|
| Espace | Lecture / pause |
| V ou A | Outil Sélection |
| B | Outil Lame (clic sur un clip = coupe) |
| Suppr / Retour arrière | Supprimer le clip sélectionné |
| ← / → | Image précédente / suivante (Maj : ±1 s) |
| Début / Fin | Début / fin de timeline |
| Ctrl+Z / Ctrl+Maj+Z / Ctrl+Y | Annuler / Rétablir |
| Double-clic sur un clip | Ouvrir la page Étalonnage sur ce plan |

## Limites connues et honnêteté technique

- **Rendu = temps réel** : l'export vidéo passe par `MediaRecorder` (canvas + audio) puis ffmpeg.wasm pour le MP4. Une vidéo de 2 min prend ~2 min + le temps d'encodage. Ce n'est pas un rendu hors temps réel.
- **ffmpeg.wasm** est chargé depuis le CDN unpkg (cœur single-thread 0.12.10, pas de SharedArrayBuffer requis). Sans réseau, l'export MP4 échoue proprement et le WebM brut est conservé.
- **Transitions** : fondus (noir / dip to black / dissolve) simulés par rampes d'opacité, pas par un moteur de transitions à recouvrement.
- **Un même média réutilisé** dans plusieurs clips simultanés partage le même élément `<video>` : le clip actif le plus récent pilote la lecture (cas rare).
- **Sessions** : les salles vivent en RAM sur l'instance Render gratuite (pas de persistance disque) ; un redéploiement ou un endormissement prolongé les efface. Les documents Yjs des clients se resynchronisent à la reconnexion.
- **DRP natif** : non lisible (voir ci-dessus).
- **File System Access API** : Chrome/Edge uniquement pour l'ouverture de dossier ; ailleurs, utiliser le sélecteur de fichiers.
- **Audio des vidéos** : passe par `createMediaElementSource` (Web Audio) ; le navigateur exige un geste utilisateur (clic sur Lecture) avant de démarrer l'AudioContext.

## Licence

MIT — voir `LICENSE`.
