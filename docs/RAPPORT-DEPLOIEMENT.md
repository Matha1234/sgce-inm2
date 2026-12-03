# Rapport de déploiement — GCFCR-INM

**Projet :** GCFCR-INM (Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient pour l’Imprimerie Nationale)
**Objet :** déploiement local de l'application (backend Django + frontend React) sur un poste Windows, avec Docker.
**Période :** octobre – novembre 2026.
**Mise à jour :** 3 décembre 2026 — rattrapage automatique des estimations IA au démarrage et vérification post-déploiement.
**Auteur :** stage M2 — Imprimerie Nationale.

---

## Résumé

L'application GCFCR-INM a été déployée sur un poste Windows servant de serveur local.
Deux conteneurs Docker assurent le fonctionnement :

- `sgce_backend` : API Django / Django REST Framework, servie par Gunicorn ;
- `sgce_frontend` : interface React compilée, servie par Nginx, qui joue aussi le rôle de reverse proxy vers l'API.

La base de données Oracle 23ai Free reste installée sur Windows, hors Docker ; le conteneur backend la joint via `host.docker.internal`.

Le déploiement est accessible sur le réseau interne à l'adresse **`http://10.40.196.222`** (et en HTTPS sur le port 443). Les données persistantes (photos de profil, fichiers statiques) sont conservées dans des volumes Docker nommés.

Le réseau du site étant instable, une procédure de **déploiement hors ligne** a été mise en place : elle reconstruit les images à partir des images existantes, sans télécharger les dépendances Python ou npm.

---

## Fiche technique

| Élément | Valeur |
|---|---|
| Système hôte | Windows 10/11, 8 Go de RAM |
| Conteneurisation | Docker Desktop (moteur Linux, WSL 2) |
| Backend | Python 3.11.9, Django 5.2.15, Django REST Framework, SimpleJWT, drf-spectacular |
| Serveur d'application | Gunicorn 26.2.0, 3 workers × 2 threads |
| Frontend | React, Vite 8.2.2, Material UI (MUI) |
| Serveur web / proxy | Nginx 1.27 (image Alpine) |
| Base de données | Oracle 23ai Free, service `FREEPDB1`, port 1521 |
| Images Docker | `sgce-inm/backend:1.0`, `sgce-inm/frontend:1.0` |
| Conteneurs | `sgce_backend`, `sgce_frontend` |
| Volumes | `sgce_media_data`, `sgce_static_data` |
| Adresse réseau | `10.40.196.222` (secondaire : `10.10.50.131`) |
| Ports exposés | 80 (HTTP), 443 (HTTPS) |
| API | `/api/` — documentation : `/api/docs/` |
| Administration Django | `/admin/` |

---

## 1. Contexte et objectifs

### 1.1 Contexte

L'application a été développée dans le cadre d'un stage de fin d'études (M2). Elle doit être utilisée par plusieurs agents de l'Imprimerie Nationale sur un réseau local, sans passer par Internet.

Le poste serveur est un ordinateur Windows disposant de 8 Go de RAM. Oracle 23ai Free y est déjà installé et utilisé par l'application.

### 1.2 Objectifs du déploiement

- Rendre l'application accessible aux postes clients du réseau interne.
- Garantir la persistance des données (base Oracle, photos, fichiers statiques).
- Automatiser le démarrage et la reprise après redémarrage du PC.
- Prévoir une procédure de mise à jour fiable malgré un réseau instable.
- Sécuriser l'accès (HTTPS) et documenter l'installation du certificat.

---

## 2. Architecture de la solution

### 2.1 Vue d'ensemble

```
        Postes clients (PC, téléphone)
                    │
                    │  HTTP :80  /  HTTPS :443
                    ▼
┌───────────────────────────────────────────┐
│  Conteneur  sgce_frontend                 │
│  Nginx 1.27                               │
│                                           │
│  /          → fichiers React (dist)       │
│  /api/      → proxy vers backend:8000     │
│  /admin/    → proxy vers backend:8000     │
│  /media/    → volume sgce_media_data      │
│  /static/   → volume sgce_static_data     │
│  /ca.crt    → certificat de l'autorité    │
└───────────────────┬───────────────────────┘
                    │  réseau interne Docker
                    ▼
┌───────────────────────────────────────────┐
│  Conteneur  sgce_backend                  │
│  Python 3.11 + Gunicorn                   │
│  Django 5.2 + DRF                         │
│                                           │
│  entrypoint.sh :                          │
│   1. attente d'Oracle                     │
│   2. migrations                           │
│   3. collectstatic                        │
│   4. démarrage de Gunicorn                │
└───────────────────┬───────────────────────┘
                    │  host.docker.internal:1521
                    ▼
┌───────────────────────────────────────────┐
│  Oracle 23ai Free (installé sur Windows)  │
│  service FREEPDB1                         │
└───────────────────────────────────────────┘
```

### 2.2 Rôle des composants

**Nginx (`sgce_frontend`)**
- Sert le bundle React compilé (`/usr/share/nginx/html`).
- Reçoit toutes les requêtes des clients : c'est le seul point d'entrée.
- Relaie `/api/` et `/admin/` vers le conteneur backend.
- Sert directement les médias et les fichiers statiques depuis les volumes.
- Gère la compression gzip des fichiers texte.
- Termine le HTTPS.

**Gunicorn + Django (`sgce_backend`)**
- Exécute l'API REST.
- N'est pas publié sur le réseau : il n'est joignable que par Nginx, via le réseau interne Docker.
- Applique les migrations et collecte les fichiers statiques à chaque démarrage.

**Oracle**
- Reste hors Docker, pour conserver l'installation existante et les données.
- Le conteneur y accède par le nom spécial `host.docker.internal`, résolu vers la machine hôte.

### 2.3 Flux d'une requête

1. Le navigateur demande `http://10.40.196.222/`.
2. Nginx renvoie `index.html` et les fichiers JS/CSS.
3. L'application React appelle `/api/...` sur la même origine.
4. Nginx transmet la requête à `backend:8000`.
5. Django interroge Oracle, construit la réponse JSON.
6. Nginx renvoie la réponse au navigateur.

Ce choix d'une **origine unique** (le frontend et l'API partagent le même domaine) simplifie la configuration CORS et évite les problèmes de cookies et de jetons JWT.

### 2.4 Volumes et persistance

| Volume Docker | Monté dans le backend | Monté dans Nginx | Contenu |
|---|---|---|---|
| `sgce_media_data` | `/app/media` | `/var/www/media` (lecture seule) | Photos de profil, fichiers uploadés |
| `sgce_static_data` | `/app/staticfiles` | `/var/www/static` (lecture seule) | CSS/JS de l'admin Django, fichiers collectés |

Les volumes survivent à la suppression et à la recréation des conteneurs. Ils sont supprimés uniquement avec `docker compose down -v`, commande à ne pas utiliser en production.

---

## 3. Environnement et contraintes

### 3.1 Poste serveur et WSL

Docker Desktop sous Windows utilise WSL 2. Sur un poste de 8 Go de RAM, la configuration par défaut demandait trop de mémoire et Docker Desktop ne démarrait plus (erreur `0x800705b4`).

Configuration retenue dans `C:\Users\<utilisateur>\.wslconfig` :

```ini
[wsl2]
memory=2GB
processors=2
```

Cette limite permet à Docker Desktop de démarrer tout en laissant de la mémoire à Windows et à Oracle. Elle est suffisante pour deux conteneurs légers (Nginx et Gunicorn).

### 3.2 Oracle

- Oracle 23ai Free est installé sur Windows.
- Il écoute sur le port **1521**.
- Le service utilisé est **`FREEPDB1`**.
- Le conteneur backend le joint via `host.docker.internal:1521`.

Après le démarrage du PC, Oracle met parfois plusieurs minutes à ouvrir la base. Pendant ce temps, les connexions échouent avec l'erreur **`ORA-01109: base de données non ouverte`**.

### 3.3 Réseau et ports

| Port | Service | Exposition |
|---|---|---|
| 80 | Nginx (HTTP) | Réseau local |
| 443 | Nginx (HTTPS) | Réseau local |
| 8000 | Gunicorn | Interne à Docker uniquement |
| 1521 | Oracle | Windows (hôte) |

Le PC possède deux interfaces :
- Wi-Fi : `10.40.196.222` (adresse utilisée par les clients) ;
- Ethernet : `10.10.50.131`.

L'adresse IP peut changer selon le réseau utilisé (câble, Wi-Fi, partage de connexion). Cette contrainte a guidé plusieurs choix : `ALLOWED_HOSTS=*`, certificat couvrant plusieurs adresses, script de régénération du certificat.

### 3.4 Contraintes rencontrées

| Contrainte | Conséquence |
|---|---|
| 8 Go de RAM | WSL limité à 2 Go |
| Réseau lent / instable | Échecs de `docker compose build` (téléchargement de `xgboost`, 131 Mo) |
| Adresse IP variable | Configuration permissive des hôtes, certificat à régénérer |
| Oracle déjà installé hors Docker | Utilisation de `host.docker.internal` |
| Port 5173 réservé par Windows | Serveur de développement Vite déplacé sur le port 3000 |

---

## 4. Préparation des images Docker

### 4.1 Image backend

Fichier : `sgce_backend/Dockerfile`

- Base : `python:3.11-slim` (alignée sur l'environnement de développement).
- Installation des paquets système nécessaires (`build-essential`, `libpq-dev`).
- Installation des dépendances Python depuis `requirements.txt`, puis de Gunicorn.
- Copie du code de l'application.
- Point d'entrée : `entrypoint.sh`.

`oracledb` est utilisé en mode **thin** : aucun client Oracle natif n'est nécessaire dans l'image, ce qui simplifie fortement le déploiement.

Le Dockerfile contient aussi :

```dockerfile
ENV PIP_DEFAULT_TIMEOUT=120 \
    PIP_RETRIES=10
```

Ce réglage allonge le délai de lecture de pip et augmente le nombre de tentatives, pour limiter les échecs sur un réseau instable.

### 4.2 Image frontend

Fichier : `sgce_frontend/Dockerfile`

Build **multi-étapes** :

1. `node:20-alpine` : installation des dépendances (`npm ci`) et compilation (`npm run build`).
2. `nginx:1.27-alpine` : copie du dossier `dist` et de la configuration Nginx.

L'argument de build `VITE_API_BASE_URL=/api` indique au frontend d'appeler l'API sur la même origine. C'est ce qui permet à Nginx de jouer le rôle de reverse proxy sans configuration CORS supplémentaire.

### 4.3 Build standard

Quand le réseau est stable :

```powershell
docker compose build
docker compose up -d
```

### 4.4 Build hors ligne

Le téléchargement de `xgboost` (131 Mo) échouait systématiquement (coupures, reprises, délais dépassés). Pour ne pas bloquer le déploiement, une stratégie de reconstruction **sans téléchargement** a été adoptée.

**Backend** — `sgce_backend/Dockerfile.offline` :

```dockerfile
FROM sgce-inm/backend:1.0

WORKDIR /app

# Remplace le code par la version courante du dépôt.
COPY . .

RUN chmod +x /app/entrypoint.sh

ENTRYPOINT ["/app/entrypoint.sh"]
```

L'image existante contient déjà toutes les dépendances Python. Seul le code est remplacé.

**Frontend** — reconstruction à partir de l'image Nginx existante, en y copiant le dossier `dist` produit localement par `npm run build` et la configuration `nginx.conf`.

**Script** — `deploy_offline.ps1` automatise les cinq étapes :

1. `npm run build` dans `sgce_frontend` ;
2. reconstruction de l'image backend hors ligne ;
3. reconstruction de l'image frontend avec le `dist` local ;
4. `docker compose up -d --force-recreate` ;
5. affichage de l'état des conteneurs et des dernières lignes du backend
   (migrations, rattrapage des estimations IA, démarrage de Gunicorn).

> **Limite :** cette méthode suppose que les images de base existent déjà. Si elles sont supprimées, il faut un réseau stable pour un build complet.

---

## 5. Configuration

### 5.1 Fichier `.env` (racine)

Utilisé par `docker-compose.yml` pour le conteneur backend.

| Variable | Valeur | Rôle |
|---|---|---|
| `DEBUG` | `False` | Mode production |
| `ALLOWED_HOSTS` | `*` | Accepte toute adresse (réseau interne, IP variable) |
| `ORACLE_HOST` | `host.docker.internal` | Oracle installé sur Windows |
| `ORACLE_PORT` | `1521` | Port Oracle |
| `ORACLE_SERVICE` | `FREEPDB1` | Service Oracle |
| `FRONTEND_URL` | `http://10.40.196.222` | Liens dans les emails |
| `CORS_ALLOWED_ORIGINS` | localhost + IP | Développement / admin |
| `CSRF_TRUSTED_ORIGINS` | localhost + IP | Formulaires Django |

`ALLOWED_HOSTS=*` évite l'erreur `DisallowedHost` à chaque changement d'adresse. Ce réglage est acceptable sur un réseau interne ; il devrait être restreint si le site était exposé sur Internet.

### 5.2 `docker-compose.yml`

Points importants :

- `backend` : `env_file: .env`, volumes `media_data` et `static_data`, `expose: 8000`, `extra_hosts: host.docker.internal:host-gateway`, `restart: unless-stopped`.
- `frontend` : ports `80:80` et `443:443`, volumes `static_data` et `media_data` en lecture seule, certificats montés depuis `./certs`, `depends_on: backend`, `restart: unless-stopped`.
- Volumes nommés explicitement : `sgce_media_data`, `sgce_static_data`.

Le backend n'est **pas** publié sur le réseau : seul Nginx est accessible depuis l'extérieur. C'est un choix de sécurité.

### 5.3 `nginx.conf`

Deux blocs `server` : un pour HTTP (port 80), un pour HTTPS (port 443).

Fonctions assurées :

- service des fichiers React avec repli sur `index.html` (`try_files $uri $uri/ /index.html`), nécessaire pour les routes React ;
- proxy `/api/` et `/admin/` vers `backend:8000`, avec les en-têtes `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto` ;
- service de `/media/` et `/static/` depuis les volumes ;
- compression gzip ;
- résolution DNS interne Docker (`resolver 127.0.0.11`) pour ne pas figer l'adresse du backend ;
- téléchargement du certificat de l'autorité locale via `/ca.crt`.

### 5.4 `entrypoint.sh`

Le script de démarrage du backend enchaîne :

1. **Attente d'Oracle** : jusqu'à 60 tentatives espacées de 10 secondes (10 minutes).
2. **Migrations** : `python manage.py migrate --noinput`.
3. **Rattrapage des estimations IA** : `python manage.py rattraper_estimations_ia --appliquer`.
   La commande est idempotente : elle crée uniquement les estimations manquantes
   des devis existants (calcul déterministe pour les devis catalogue, prédiction
   XGBoost/heuristique pour les devis hors catalogue). Un échec est signalé dans
   les logs mais ne bloque pas le démarrage.
4. **Fichiers statiques** : `python manage.py collectstatic --noinput`.
5. **Gunicorn** : 3 workers, 2 threads, timeout 150 s.

L'attente d'Oracle évite le redémarrage en boucle du conteneur quand la base n'est pas encore ouverte après le démarrage du PC.

---

## 6. Déploiement pas à pas

### 6.1 Prérequis

- Docker Desktop installé et démarré.
- Oracle démarré et base ouverte.
- Images `sgce-inm/backend:1.0` et `sgce-inm/frontend:1.0` présentes (ou réseau stable pour les construire).
- Fichier `.env` à la racine.

### 6.2 Procédure standard

```powershell
cd "K:\STAGE M2 IMPRIMERIE NATIONNALE\ProjetINM\sgce-inm2"
docker compose build
docker compose up -d
docker compose ps
```

### 6.3 Procédure hors ligne (réseau instable)

```powershell
cd "K:\STAGE M2 IMPRIMERIE NATIONNALE\ProjetINM\sgce-inm2"
.\deploy_offline.ps1
```

Le script compile le frontend, reconstruit les deux images sans téléchargement, puis recrée les conteneurs.

### 6.4 Vérification

```powershell
docker compose ps
docker logs sgce_backend --tail 30
docker inspect --format "{{.RestartCount}}" sgce_backend
```

Résultat attendu :

- les deux conteneurs sont `Up` ;
- les logs montrent les migrations, le rattrapage des estimations IA,
  `collectstatic`, puis le démarrage de Gunicorn ;
- la ligne de bilan du rattrapage indique `0 devis sans estimation` après la
  première exécution complète (ou seulement des devis ignorés pour chiffrage
  incomplet) ;
- `RestartCount` vaut `0`.

---

## 7. Problèmes rencontrés et solutions

Cette section présente les incidents réels rencontrés pendant le déploiement, leur analyse et la correction apportée. Elle constitue le cœur du retour d'expérience.

### 7.1 Docker Desktop ne démarre plus (mémoire WSL)

**Symptôme :** Docker Desktop reste bloqué au démarrage, erreur `0x800705b4`.

**Cause :** WSL 2 demandait 4 Go de mémoire sur un poste de 8 Go, dont une grande partie déjà utilisée par Windows et Oracle. La mémoire disponible était insuffisante.

**Solution :** limitation de WSL à 2 Go et 2 processeurs dans `.wslconfig`, puis redémarrage de WSL/Docker.

**Résultat :** Docker Desktop démarre, les deux conteneurs fonctionnent.

---

### 7.2 Échec du build à cause du réseau (`xgboost`)

**Symptôme :** `docker compose build` échoue pendant `pip install`, avec des coupures répétées lors du téléchargement de `xgboost` (131 Mo).

**Cause :** connexion Internet lente et instable ; pip interrompt le téléchargement après plusieurs tentatives.

**Solutions tentées :**
1. Augmentation du timeout et du nombre de tentatives (`PIP_DEFAULT_TIMEOUT=120`, `PIP_RETRIES=10`).
2. Téléchargement manuel du wheel avec reprise (`curl -C -`), abandonné à cause d'un débit trop faible.

**Solution retenue :** reconstruction **hors ligne** à partir des images existantes, qui contiennent déjà les dépendances. Seul le code de l'application est remplacé.

**Résultat :** backend reconstruit en environ 30 secondes, frontend en moins d'une minute, sans aucun téléchargement.

---

### 7.3 Erreurs des serveurs de développement

**Symptôme 1 :** `ModuleNotFoundError: No module named 'django'` au lancement de `python manage.py runserver`.

**Cause :** utilisation du Python système 3.14, qui ne possède pas les dépendances du projet.

**Solution :** utilisation de l'environnement virtuel du projet :

```powershell
cd sgce_backend
.\venv\Scripts\python.exe manage.py runserver
```

Python 3.11.9 et Django 5.2.15 ont été vérifiés dans ce venv.

**Symptôme 2 :** `EACCES: permission denied 127.0.0.1:5173` au lancement de `npm run dev`.

**Cause :** après redémarrage, Windows/Hyper-V réserve la plage de ports `5141–5240`, qui contient le port 5173 de Vite.

**Solution :** déplacement du serveur de développement sur le port **3000** dans `vite.config.js`, et ajout des proxys `/api` et `/media` vers `http://127.0.0.1:8000`.

**Résultat :** frontend de développement accessible sur `http://localhost:3000`, appels API et photos fonctionnels.

> Ces corrections concernent uniquement le mode développement. Le déploiement Docker n'utilise ni `runserver`, ni `npm run dev`.

---

### 7.4 Redémarrages en boucle du backend (Oracle non ouvert)

**Symptôme :** `RestartCount` du conteneur backend atteint 24 ; les logs montrent `ORA-01109: base de données non ouverte`.

**Cause :** au démarrage du PC, Oracle met plusieurs minutes à ouvrir la base. L'entrypoint tentait les migrations immédiatement et échouait, provoquant un redémarrage du conteneur.

**Solution :** boucle d'attente dans `entrypoint.sh` (60 tentatives × 10 s) avant les migrations, avec sortie propre si la base reste indisponible après 10 minutes.

**Résultat :** au démarrage suivant, le backend réussit du premier coup ; `RestartCount = 0`.

---

### 7.5 Volumes de médias et photos perdues

**Symptôme :** certaines photos de profil ne s'affichaient pas.

**Analyse :**
- La base référençait des fichiers absents du volume actif.
- Deux volumes coexistaient : `sgce-inm2_media_data` (ancien projet) et `sgce_media_data` (projet actuel).
- Certains fichiers n'existaient que dans l'ancien volume.

**Solution :**
1. Copie des fichiers de l'ancien volume vers le volume actif, sans écraser l'existant.
2. Restauration de la photo de Keylor : copie de `390_H-Tol.jpg` vers le nom attendu `390_H-Tol_09dHbJB.jpg`.
3. Pour le compte Matha, le fichier `Matha_sary_tampak.jpeg` était réellement absent : il doit être re-téléversé depuis la page Paramètres.

**État final :**
- Georges et Keylor : photo affichée ;
- Felicien et Fiacre : aucune photo en base, affichage des initiales (comportement normal) ;
- Matha : en attente de re-téléversement.

---

### 7.6 URL des photos dépendantes de l'hôte

**Symptôme :** photos visibles sur un poste, invisibles sur un autre, ou après passage en HTTPS.

**Cause :** Django REST Framework renvoyait une URL absolue construite à partir de l'hôte de la requête (`http://localhost/media/...`). Cette URL devenait incorrecte dès que l'adresse changeait (`10.40.196.222`) ou que la page passait en HTTPS (contenu mixte).

**Solution :**
1. Backend : nouveau champ `ChampPhotoRelative` dans `serializers.py`, qui renvoie toujours un chemin relatif (`/media/photos_profil/...`).
2. Frontend : nouveau helper `urlMedia()` (`src/utils/media.js`) qui résout le chemin sur l'origine de la page et réécrit les anciennes URL absolues si nécessaire.
3. Développement : proxy Vite `/media` vers le backend.

**Résultat :** les photos s'affichent correctement quel que soit l'hôte ou le protocole.

---

### 7.7 Avertissement HTTPS et certificat

**Symptôme :** `ERR_CERT_COMMON_NAME_INVALID` sur `https://10.40.196.222` ; bandeau « Non sécurisé ».

**Analyse :**
- Le certificat était auto-signé.
- Son nom (`DESKTOP-VF4M42J`) et ses adresses ne correspondaient pas à `10.40.196.222` (il contenait l'ancienne IP `10.10.50.131`).
- Un certificat auto-signé n'est jamais reconnu par défaut par les navigateurs.

**Solution mise en place :**
1. Création d'une autorité locale `SGCFC-INM Local CA`.
2. Émission d'un certificat serveur signé par cette autorité, avec les adresses :
   - `localhost`, `127.0.0.1` ;
   - `DESKTOP-VF4M42J` ;
   - `10.40.196.222`, `10.10.50.131`.
3. Installation de l'autorité dans les « Autorités de certification racines de confiance » du PC serveur.
4. Mise à disposition du certificat au téléchargement : `http://10.40.196.222/ca.crt`.
5. Script `generer_certificat.ps1` pour régénérer le certificat si l'IP change, en réutilisant la même autorité.
6. Documentation `docs/HTTPS-INSTALLATION.md` pour Windows, Android, iOS et Firefox.

**Résultat :** sur le PC serveur, `https://10.40.196.222` est validé sans avertissement. Les autres appareils doivent installer le certificat une fois (ou utiliser HTTP).

**Limite assumée :** un certificat d'autorité locale n'est pas universel. Pour un HTTPS reconnu partout sans installation, il faut un certificat public (Let's Encrypt) et un nom de domaine.

---

## 8. Vérifications et résultats

### 8.1 Tests fonctionnels

| Test | Résultat |
|---|---|
| `http://localhost/` | 200 |
| `https://localhost/` | 200 |
| `http://10.40.196.222/` | 200 |
| `https://10.40.196.222/` | 200 (certificat validé) |
| `/api/docs/` | 200 |
| `/admin/` | 302 → page de connexion 200 |
| Connexion avec identifiants invalides | 401 (Oracle répond correctement) |
| `/media/photos_profil/15.jpg` | 200 `image/jpeg` |
| `/media/photos_profil/390_H-Tol_09dHbJB.jpg` | 200 `image/jpeg` |
| Téléchargement `/ca.crt` | 200 `application/x-x509-ca-cert` |
| `python manage.py check` | aucun problème |
| `RestartCount` backend / frontend | 0 / 0 |

### 8.2 Tests de la base

- Migration `0004_utilisateur_derniere_activite` appliquée.
- Colonne `derniere_activite` présente.
- 5 utilisateurs en base ; 4 avec une activité récente.

### 8.3 Tests du frontend

- Build Vite : 1868 modules transformés.
- Bundle principal : environ 1,39 Mo, 400 Ko gzip.
- Compression gzip active dans Nginx.
- Bundle servi : `index-D3iNzFVC.js`.

### 8.4 Tests du développement

| Test | Résultat |
|---|---|
| Backend venv (Python 3.11.9 / Django 5.2.15) | démarre |
| Frontend Vite port 3000 | démarre |
| Proxy `/api` | 200 |
| Proxy `/media` | 200 |

---

## 9. Sécurité

### 9.1 Mesures en place

- Le backend n'est pas exposé directement : seul Nginx publie des ports.
- `DEBUG=False` en déploiement.
- Authentification JWT (SimpleJWT) avec rafraîchissement de jeton.
- Mots de passe hachés (hasher personnalisé).
- Journalisation des requêtes et suivi de la dernière activité.
- HTTPS disponible avec un certificat signé par une autorité locale.

### 9.2 Points de vigilance

- `ALLOWED_HOSTS=*` est permissif : acceptable sur un réseau interne, à restreindre en cas d'exposition Internet.
- Le HTTP reste disponible ; les identifiants circulent alors en clair sur le réseau local. Pour un usage sensible, privilégier HTTPS.
- La clé privée de l'autorité (`certs-ca/ca.key`) doit rester confidentielle et sauvegardée. Elle est exclue de Git.
- Installer une autorité locale sur un appareil donné revient à lui faire confiance pour identifier des sites : à réserver aux appareils maîtrisés.

---

## 10. Exploitation et maintenance

### 10.1 Démarrage

1. Démarrer le PC.
2. Démarrer **Docker Desktop**.
3. Les conteneurs redémarrent automatiquement (`restart: unless-stopped`).
4. Vérifier :

```powershell
docker compose ps
```

En cas de besoin :

```powershell
docker compose up -d
```

### 10.2 Arrêt

```powershell
docker compose stop
```

Pour arrêter et supprimer les conteneurs **sans perdre les données** :

```powershell
docker compose down
```

> Ne jamais utiliser `docker compose down -v` : l'option `-v` supprime les volumes, donc les photos et les fichiers statiques.

### 10.3 Consultation des logs

```powershell
docker compose logs -f backend
docker compose logs -f frontend
```

### 10.4 Mise à jour de l'application

Après modification du code :

```powershell
.\deploy_offline.ps1
```

Ou, si le réseau est stable :

```powershell
docker compose build
docker compose up -d
```

Au démarrage du backend, `entrypoint.sh` applique automatiquement les
migrations (dont `commandes.0019_correction_oracle_nif_stat` et
`ia.0004_alter_estimationia_methode`), puis exécute le rattrapage des
estimations IA. Vérification manuelle :

```powershell
docker compose exec -T backend python manage.py showmigrations ia
docker compose exec -T backend python manage.py rattraper_estimations_ia
```

La seconde commande est un diagnostic en lecture seule ; elle doit annoncer
`0 devis sans estimation IA` (hors commandes fictives) après le déploiement.

> ⚠️ **Sauvegarde obligatoire avant la première mise à jour.** Le démarrage du
> backend applique automatiquement les migrations en attente, dont
> `commandes.0019_correction_oracle_nif_stat`, qui remplace l'ancien index
> NIF/STAT. Faire un export Oracle (`expdp`) ou une sauvegarde RMAN vérifiée
> avant de redémarrer le conteneur backend sur la base réelle.

### 10.5 Sauvegarde

À sauvegarder :

- la base Oracle (export `expdp` ou sauvegarde RMAN) ;
- le volume `sgce_media_data` (photos) ;
- les fichiers `.env`, `docker-compose.yml`, `nginx.conf` ;
- le dossier `certs-ca` (clé de l'autorité) ;
- éventuellement les images Docker (`docker save`).

Exemple de sauvegarde du volume des médias :

```powershell
docker run --rm -v sgce_media_data:/data -v ${PWD}:/backup busybox `
  tar czf /backup/media_data.tar.gz -C /data .
```

Restauration :

```powershell
docker run --rm -v sgce_media_data:/data -v ${PWD}:/backup busybox `
  tar xzf /backup/media_data.tar.gz -C /data
```

### 10.6 Changement d'adresse IP

1. Mettre à jour `FRONTEND_URL`, `CORS_ALLOWED_ORIGINS` et `CSRF_TRUSTED_ORIGINS` dans `.env`.
2. Régénérer le certificat :

```powershell
.\generer_certificat.ps1
```

3. Recréer le backend pour prendre en compte le nouvel `.env` :

```powershell
docker compose up -d --force-recreate backend
```

### 10.7 Mode développement

Uniquement pour modifier le code :

```powershell
# Terminal 1
cd sgce_backend
.\venv\Scripts\python.exe manage.py runserver

# Terminal 2
cd sgce_frontend
npm run dev
```

Accès : `http://localhost:3000`.

Ce mode est indépendant du déploiement Docker et ne doit pas être utilisé pour l'exploitation courante.

---

## 11. Limites et perspectives

### 11.1 Limites actuelles

- Le certificat HTTPS est local : il doit être installé sur chaque appareil, ou l'accès se fait en HTTP.
- Le build standard reste dépendant du réseau ; la procédure hors ligne suppose que les images de base existent.
- Le poste serveur reste un ordinateur de bureau : pas de redondance, pas d'onduleur documenté, pas de supervision automatique.
- L'adresse IP est susceptible de changer.
- La traduction FR / EN / MG reste à finaliser.

### 11.2 Perspectives

- Mettre en place un certificat public (Let's Encrypt) avec un nom de domaine, pour un HTTPS reconnu sans installation.
- Automatiser les sauvegardes (base Oracle + volumes) via une tâche planifiée.
- Ajouter une supervision (état des conteneurs, espace disque, disponibilité de l'API).
- Fixer l'adresse IP du serveur ou mettre en place un nom DNS interne.
- Finaliser la traduction et les tests utilisateurs.
- Mettre en place un pipeline de déploiement reproductible (build avec cache, versionnement des images).

---

## 12. Annexes

### A. Commandes utiles

```powershell
# État des conteneurs
docker compose ps

# Logs
docker compose logs -f backend
docker compose logs -f frontend

# Redémarrer un service
docker compose restart frontend

# Recréer après modification de configuration
docker compose up -d --force-recreate

# Vérifier le nombre de redémarrages
docker inspect --format "{{.RestartCount}}" sgce_backend

# Lister les volumes
docker volume ls

# Contenu du volume des médias
docker run --rm -v sgce_media_data:/m busybox ls -la /m/photos_profil

# Vérifier Django
cd sgce_backend
.\venv\Scripts\python.exe manage.py check
```

### B. Fichiers créés ou modifiés pour le déploiement

| Fichier | Rôle |
|---|---|
| `docker-compose.yml` | Orchestration des deux conteneurs et des volumes |
| `.env` | Configuration backend (Oracle, hôtes, CORS, CSRF) |
| `sgce_backend/Dockerfile` | Image backend standard |
| `sgce_backend/Dockerfile.offline` | Image backend sans téléchargement |
| `sgce_backend/entrypoint.sh` | Attente Oracle, migrations, rattrapage des estimations IA, collectstatic, Gunicorn |
| `sgce_frontend/Dockerfile` | Build React + image Nginx |
| `sgce_frontend/nginx.conf` | Service du frontend, proxy API, médias, HTTPS, `/ca.crt` |
| `sgce_frontend/vite.config.js` | Port 3000, proxys `/api` et `/media` |
| `deploy_offline.ps1` | Déploiement hors ligne complet |
| `generer_certificat.ps1` | Régénération du certificat selon l'IP |
| `certs/server.crt`, `certs/server.key` | Certificat serveur |
| `certs/ca.crt` | Autorité locale (à installer sur les appareils) |
| `certs-ca/ca.key` | Clé privée de l'autorité (confidentielle) |
| `docs/HTTPS-INSTALLATION.md` | Procédure d'installation du certificat |
| `sgce_backend/apps/utilisateurs/serializers.py` | Champ photo en URL relative |
| `sgce_frontend/src/utils/media.js` | Résolution des URL de médias |
| `sgce_frontend/src/layout/AppLayout.jsx` | Avatar navbar / profil |
| `sgce_frontend/src/pages/ParametresPage.jsx` | Avatar et upload de photo |
| `sgce_frontend/src/pages/UtilisateursPage.jsx` | Colonne photo et avatars |

### C. Glossaire

| Terme | Définition |
|---|---|
| **Docker** | Plateforme de conteneurisation : empaquette une application et ses dépendances dans une image isolée. |
| **Image** | Modèle immuable utilisé pour créer des conteneurs. |
| **Conteneur** | Instance en exécution d'une image. |
| **Volume** | Stockage persistant géré par Docker, indépendant du cycle de vie des conteneurs. |
| **Nginx** | Serveur web et reverse proxy. |
| **Gunicorn** | Serveur d'application Python utilisé pour exécuter Django en production. |
| **Reverse proxy** | Serveur qui reçoit les requêtes des clients et les transmet à un service interne. |
| **WSL 2** | Sous-système Windows pour Linux, utilisé par Docker Desktop. |
| **JWT** | Jeton d'authentification signé, utilisé par l'API. |
| **CA** | Certificate Authority : autorité qui signe les certificats. |
| **SAN** | Subject Alternative Name : liste des noms/adresses couverts par un certificat. |

---

## Ce qu'il faut retenir pour la soutenance

1. L'application est déployée en **deux conteneurs** : Nginx (frontend + reverse proxy) et Gunicorn/Django (API), avec Oracle conservé sur Windows.
2. **Un seul point d'entrée** (Nginx, ports 80/443) simplifie la sécurité et évite les problèmes CORS.
3. Les **volumes Docker** garantissent la persistance des photos et des fichiers statiques.
4. Le **réseau instable** a imposé une procédure de **build hors ligne** reproductible.
5. L'**attente d'Oracle** dans l'entrypoint a supprimé les redémarrages en boucle.
6. Les **photos** sont servies en **URL relatives**, ce qui les rend indépendantes de l'adresse du serveur.
7. Le **HTTPS** repose sur une **autorité locale** : sans installation sur l'appareil, il faut utiliser HTTP ou un certificat public.
8. L'exploitation courante ne nécessite que **Docker Desktop** ; `runserver` et `npm run dev` sont réservés au développement.

---

*Document rédigé à partir de l'état réel du déploiement au 1er novembre 2026.*
