# Rapport de renommage — GCFCR-INM

**Nom officiel :** GCFCR-INM — Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient pour l’Imprimerie Nationale.

**Date :** 30 novembre 2026
**Branche :** `audit-correction-validation-production`
**Commit de départ :** `ec58899 Finalize Module 14`
**Périmètre :** identité visuelle et textuelle de l’application existante, sans migration technique globale.

---

## 1. État initial du dépôt Git

| Contrôle | Résultat |
|---|---|
| Branche active | `audit-correction-validation-production` |
| Dernier commit | `ec58899 Finalize Module 14` |
| `git status --short` initial | aucun fichier modifié, arbre de travail propre |
| Modifications locales existantes | aucune |
| Commits / pushes effectués | aucun |
| Migrations créées | aucune |
| Données Oracle réelles modifiées | aucune |
| Opérations Git interdites (`reset`, `restore`, `clean`, `stash drop`, rebase, merge, changement de branche) | aucune |

Le travail a été réalisé exclusivement sur la branche active, sans commit ni push, conformément aux consignes de protection du dépôt.

---

## 2. Occurrences trouvées

### 2.1 Constat important en Phase 1

La recherche demandée sur `SGCE-INM` / `SGCE` a bien été exécutée, mais l’inspection complète a révélé que **l’identité réellement affichée dans l’interface était `SGCFC-INM`**, et non `SGCE-INM`. Les occurrences `SGCE-INM` subsistaient principalement dans des rapports historiques, des scripts de déploiement et un docstring de génération de certificat.

Les deux familles ont donc été traitées :

- `SGCE` / `SGCE-INM` → `GCFCR` / `GCFCR-INM` ;
- `SGCFC` / `SGCFC-INM` → `GCFCR` / `GCFCR-INM`.

Cette découverte est essentielle : un remplacement limité aux seules chaînes `SGCE` aurait laissé la majeure partie de l’interface sous l’ancienne identité.

### 2.2 Comptage initial

| Variante | Occurrences initiales | Lignes initiales | Modifiées | Conservées |
|---|---:|---:|---:|---:|
| `SGCE-INM` | 8 | 8 | 8 | 0 |
| `SGCE` seul (hors `SGCE-INM`) | 10 | 10 | 3 | 7 |
| `SGCFC-INM` | 84 | 83 | 73 | 11 |
| `SGCFC` seul (hors `SGCFC-INM`) | 4 | 4 | 2 | 2 |
| **Total identité visible en majuscules** | **106** | **105** | **86** | **20** |
| Occurrences techniques en minuscules (`sgce`, `sgcfc`) | 195 | 182 | 0 | 195 |
| **Total général (insensible à la casse)** | **301** | **287** | **86** | **215** |

Détail des recherches initiales :

- `git grep -n -i "sgce"` : **179 lignes**, **192 occurrences** ;
- `git grep -n -i "sgcfc"` : **108 lignes**, **109 occurrences** ;
- total : **287 lignes**, **301 occurrences**.

Les 86 occurrences modifiées se répartissent ainsi :

| Zone | Occurrences modifiées |
|---|---:|
| Frontend React | 51 |
| Backend Django / DRF | 20 |
| Documentation, scripts et générateur de document | 15 |
| **Total** | **86** |

---

## 3. Occurrences modifiées

Aucun remplacement automatique global n’a été appliqué. Chaque occurrence a été classée en Phase 1 :

- **à modifier** : identité visible (interface, emails, API, exports, titres, métadonnées, messages) ;
- **à conserver** : identifiants techniques nécessaires au fonctionnement ;
- **à examiner** : occurrences ambiguës (PKI, preuves historiques, commentaires de schéma).

Les modifications effectivement réalisées portent sur :

- les titres et métadonnées HTML ;
- les trois dictionnaires de traduction FR / EN / MG ;
- la navbar, la page de connexion et la page de réinitialisation ;
- les exports PDF, Excel et Word ;
- les emails transactionnels du backend ;
- les titres et descriptions de l’API ;
- les messages et commentaires d’identité du backend ;
- les titres des rapports de déploiement et de modules ;
- les bannières visibles des scripts de déploiement et de sauvegarde ;
- le générateur de documentation Word.

Le nom complet officiel a été introduit lorsque le contexte le nécessitait :

> GCFCR-INM — Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient pour l’Imprimerie Nationale.

Il est utilisé notamment dans :

- la description HTML (`index.html`) ;
- la description OpenAPI / Swagger (`SPECTACULAR_SETTINGS`) ;
- l’en-tête des exports PDF ;
- le sous-titre du document Word généré ;
- le rapport de déploiement.

---

## 4. Fichiers frontend modifiés

| Fichier | Modification |
|---|---|
| `sgce_frontend/index.html` | Titre de l’onglet et meta description remplacés par l’identité GCFCR-INM. |
| `sgce_frontend/src/i18n/dictionnaire.js` | 37 occurrences remplacées dans les dictionnaires FR, EN et MG ; `app.nom` = `GCFCR-INM` dans les trois langues ; tagline française alignée sur le nom officiel. |
| `sgce_frontend/src/utils/exportateur.js` | Identité des exports PDF (en-tête et pied de page), Excel (creator et titre par défaut) et Word (creator et pied de page). |
| `sgce_frontend/src/layout/AppLayout.jsx` | Nom affiché dans la navbar centralisé via `t("app.nom")`. |
| `sgce_frontend/src/pages/LoginPage.jsx` | Nom affiché sur la page de connexion centralisé via `t("app.nom")`. |
| `sgce_frontend/src/pages/ReinitialiserMotDePassePage.jsx` | Nom affiché sur la page de réinitialisation centralisé via `t("app.nom")`. |
| `sgce_frontend/src/components/common/PageHeader.jsx` | Commentaire d’identité mis à jour. |
| `sgce_frontend/src/theme.js` | Commentaire du design system mis à jour. |

Points vérifiés :

- le logo `logo-inm.png` / `logo-inm.svg` ne contient que l’identité **INM** ; il a été conservé sans déformation ;
- aucun manifeste PWA n’est présent dans le projet ;
- aucun `document.title` dynamique ne remplace le titre défini dans `index.html` ;
- les pages de chargement, d’erreur 404 et les modales utilisent les dictionnaires i18n mis à jour ;
- aucun export CSV n’est présent dans le code ; les exports disponibles sont PDF, Excel et Word.

---

## 5. Fichiers backend modifiés

| Fichier | Modification |
|---|---|
| `sgce_backend/apps/utilisateurs/services.py` | 10 occurrences dans les emails : gabarit HTML, objet et corps des messages d’identifiants, de modification et de suppression de compte. |
| `sgce_backend/apps/utilisateurs/views.py` | 3 occurrences dans l’email de réinitialisation de mot de passe (texte, HTML, objet). |
| `sgce_backend/core/settings.py` | Titre et description OpenAPI (`SPECTACULAR_SETTINGS`) ; commentaire de throttling. |
| `sgce_backend/core/urls.py` | Réponse JSON de la racine : `"service": "GCFCR-INM API"`. |
| `sgce_backend/core/errors.py` | Docstring d’identité mis à jour. |
| `sgce_backend/apps/utilisateurs/throttling.py` | Commentaire d’identité mis à jour. |
| `sgce_backend/apps/utilisateurs/models.py` | Docstring de la plateforme mis à jour. |
| `sgce_backend/apps/messagerie/models.py` | Docstring de la messagerie mis à jour. |

Aucune règle métier, permission, route API, relation de modèle, migration ou contrat de données n’a été modifié.

---

## 6. Fichiers de traduction modifiés

Un seul fichier centralise les traductions :

- `sgce_frontend/src/i18n/dictionnaire.js`.

Vérifications :

- les clés existantes ont été conservées ;
- `app.nom` vaut `GCFCR-INM` en français, anglais et malgache ;
- la tagline française reprend le nom officiel ;
- les traductions anglaises et malgaches restent descriptives et cohérentes ;
- le test de parité des clés FR / EN / MG passe ;
- le test « aucune valeur de traduction vide » passe.

---

## 7. Documents et templates modifiés

| Fichier | Modification |
|---|---|
| `sgce_frontend/src/utils/exportateur.js` | En-têtes, pieds de page et métadonnées des exports PDF, Excel et Word. |
| `sgce_frontend/index.html` | Métadonnées et titre du document. |
| `Doc/_gen_doc_sgce.py` | Titre, sous-titre officiel et nom du fichier de sortie `Demonstration_Fonctionnalites_GCFCR-INM.docx`. Le nom technique du script `_gen_doc_sgce.py` est conservé. |
| `docs/RAPPORT-DEPLOIEMENT.md` | Titre, ligne « Projet », texte de présentation. Le nom PKI `SGCFC-INM Local CA` est conservé comme référence technique. |
| `RAPPORT_MODULE_13_1.md` | Titre du rapport historique mis à jour. |
| `RAPPORT_MODULE_14.md` | Titre du rapport historique mis à jour. |
| `deploy.ps1` | Bannières visibles du script de déploiement. |
| `deploy_offline.ps1` | Commentaire de déploiement hors ligne. |
| `sauvegarde_oracle.ps1` | Commentaire de sauvegarde quotidienne. |
| `generer_certificat.py` | Docstring du générateur de certificat. |

Documents binaires historiques non modifiés (voir recommandations) :

- `Doc/Demonstration_Fonctionnalites_SGCFC-INM.docx` ;
- `Doc/Recap_Installation_SGCE_INM.docx` ;
- `docs/Rapport-Deploiement-SGCFC-INM.docx`.

Ces fichiers ne sont pas générés par l’application au runtime ; ils sont conservés en l’état pour ne pas altérer des livrables binaires existants. Le générateur `Doc/_gen_doc_sgce.py` produit désormais un nouveau document sous l’identité GCFCR-INM.

---

## 8. Références techniques volontairement conservées

Les références suivantes contiennent `sgce`, `sgce-inm` ou `sgcfc`, mais constituent des identifiants techniques nécessaires au fonctionnement. Elles n’ont pas été renommées.

### 8.1 Arborescence et code

- dossiers `sgce_backend/`, `sgce_frontend/`, racine `sgce-inm2/` ;
- noms des applications Django, packages Python, imports, modèles, tables et colonnes ;
- noms et contenus des migrations ;
- routes API existantes ;
- relations entre modèles.

### 8.2 Docker et déploiement

- images `sgce-inm/backend:1.0`, `sgce-inm/frontend:1.0` ;
- conteneurs `sgce_backend`, `sgce_frontend` ;
- volumes `sgce_media_data`, `sgce_static_data` ;
- réseaux et noms de services Docker Compose ;
- chemins de déploiement et fichiers `Dockerfile`, `Dockerfile.offline`, `nginx.conf` ;
- hôte interne `sgce-inm.local`.

### 8.3 Oracle et sauvegarde

- objet DIRECTORY Oracle `DP_SGCE` ;
- variable d’environnement `SGCE_ORACLE_PASSWORD` ;
- fichiers de dump `sgce_<horodatage>.dmp` et `sgce_<horodatage>.log` ;
- volume `sgce_media_data` ;
- aucune migration ni écriture sur la base Oracle réelle.

### 8.4 Journalisation et tests

- logger `sgce.audit` (`settings.py`, `middleware.py`, tests de sécurité) ;
- variable `SGCE_TEST_DB` et base `sgce-tests-module12` ;
- preuves historiques `.recette_module131_evidence/`.

### 8.5 État frontend et PKI

- clés `localStorage` : `sgcfc_access`, `sgcfc_refresh`, `sgcfc_utilisateur`, `sgcfc_langue`, `sgcfc_theme_mode`, `sgcfc_sidebar_ouverte`, `sgcfc_evenement_auth` ;
- noms de paquets `sgcfc_frontend` et `sgcfc-inm` ;
- autorité locale `SGCFC-INM Local CA`, fichier `SGCFC-INM-Local-CA.crt`, sujet du certificat ;
- commentaires du schéma SQL `SGCFC INM` / `plateforme SGCFC`.

La conservation de ces éléments évite de casser les imports, les migrations, les connexions Oracle, les volumes Docker, les sessions utilisateurs existantes et la confiance HTTPS déjà installée sur les postes clients.

---

## 9. Problèmes rencontrés

1. **Identité réelle différente de l’identité annoncée.** L’interface affichait `SGCFC-INM` et non `SGCE-INM`. Les deux familles ont été traitées pour éviter une harmonisation incomplète.
2. **Inversion temporaire lors d’une édition.** Une première opération sur `services.py` a été effectuée dans le mauvais sens, puis immédiatement corrigée. L’état final a été vérifié par diff, par recherche et par la suite de tests backend (512 tests OK).
3. **Encodage de la console PowerShell.** Certains accents s’affichent mal dans la console Windows, mais les fichiers restent en UTF-8 et les tests, le lint et le build passent.
4. **PKI conservée volontairement.** Le libellé `SGCFC-INM Local CA` reste inchangé pour ne pas invalider les certificats déjà installés. Un renommage PKI nécessiterait une fenêtre de maintenance et une réinstallation sur les clients.
5. **Avertissement de build préexistant.** Vite signale des chunks supérieurs à 500 kB. Cet avertissement n’est pas bloquant et n’est pas lié au renommage.
6. **Absence de validation runtime réelle.** Aucun serveur de développement, navigateur, conteneur Docker ni connexion Oracle réelle n’a été lancé dans cet environnement.

---

## 10. Tests exécutés et résultats réels

### 10.1 Frontend

| Commande | Résultat réel |
|---|---|
| `npm test` (`sgce_frontend`) | **46 tests, 46 réussis, 0 échec**, durée 2,34 s, code de sortie 0. |
| `npm run lint` (`oxlint`) | **Aucune erreur, aucun avertissement**, code de sortie 0. |
| `npm run build` (`vite build`) | **Build réussi** : 1 891 modules transformés, durée 7,43 s, code de sortie 0. Avertissement non bloquant sur des chunks > 500 kB. |

Vérification du build généré :

- `sgce_frontend/dist/index.html` contient le titre `GCFCR-INM — Imprimerie Nationale de Madagascar` ;
- recherche dans `dist` : **0 occurrence** de `SGCFC` ou `SGCE`, **5 occurrences** de `GCFCR`.

### 10.2 Backend

| Commande | Résultat réel |
|---|---|
| `python manage.py check --settings=core.settings_test` | `System check identified no issues (0 silenced).` Code de sortie 0. |
| `python manage.py makemigrations --check --dry-run --settings=core.settings_test` | `No changes detected`. Code de sortie 0. |
| `python manage.py test --settings=core.settings_test` | **512 tests exécutés, OK**, durée 85,92 s, code de sortie 0. |

Vérification de l’API :

- requête de test sur `/` : statut **200** ;
- réponse JSON : `{"service": "GCFCR-INM API", "admin": "/admin/", "documentation": "/api/docs/", "login": "/api/auth/login/"}` ;
- `SPECTACULAR_SETTINGS["TITLE"]` : `GCFCR-INM API` ;
- `SPECTACULAR_SETTINGS["DESCRIPTION"]` : nom officiel GCFCR-INM.

### 10.3 Recherche finale

| Contrôle | Résultat |
|---|---|
| `SGCE-INM` dans le code applicatif (`sgce_frontend/src`, `index.html`, `sgce_backend/apps`, `sgce_backend/core`) | **0 occurrence** |
| `SGCFC-INM` dans le code applicatif (`sgce_frontend/src`, `index.html`, `sgce_backend/apps`, `sgce_backend/core`) | **0 occurrence** |
| `SGCE` dans `sgce_frontend/src` et `index.html` | **0 occurrence** |
| `git diff --check` | Aucune erreur d’espacement ; seuls des avertissements de conversion CRLF sont émis par Git. |
| Nombre de fichiers suivis modifiés | **24** |

Les occurrences restantes de `SGCE` / `SGCFC` sont exclusivement techniques ou documentaires (PKI, chemins, volumes, variables d’environnement, clés de stockage, preuves historiques, schéma SQL).

---

## 11. Tests non exécutés et raisons

| Test / vérification | Raison de non-exécution |
|---|---|
| Connexion à la base Oracle réelle | Interdiction de modifier les données réelles ; les tests backend utilisent SQLite en mémoire via `core.settings_test`. |
| `docker compose build` / `up`, démarrage Nginx et HTTPS | Aucun lancement de services demandé dans cet environnement ; les fichiers Docker/Nginx ont été inspectés et les identifiants techniques conservés. |
| Recette navigateur complète et responsive (ordinateur, tablette, téléphone) | Aucun serveur de développement ni navigateur automatisé lancé ; le build de production et les tests frontend passent. |
| Vérification des rôles ADMIN, AGENT_SDO, CHEF_ATELIER, MAGASINIER en interface | Nécessite une session applicative réelle et une base de données ; non exécutée. |
| Génération réelle et ouverture des exports PDF, Excel et Word | Nécessite une session navigateur ; le code d’export et le bundle compilé ont été vérifiés. |
| Régénération des livrables Word binaires | Non exécutée pour ne pas créer ou remplacer des livrables binaires sans validation ; le générateur a été mis à jour. |
| Régénération de l’autorité de certification locale | Non exécutée pour ne pas invalider la confiance HTTPS déjà installée sur les postes clients. |
| Analyse du contenu interne des fichiers `.docx` binaires | Non réalisable par `git grep` ; ces fichiers historiques sont signalés dans les recommandations. |

---

## 12. Recommandations restantes

1. **Reconstruire et redéployer** le frontend (`npm run build`) et les images Docker à partir des sources actuelles, puis vérifier le contenu de `dist` avant mise en production.
2. **Effectuer une recette manuelle** de connexion / déconnexion, navbar, tableau de bord, modales, notifications, messages d’erreur et exports avec les quatre rôles, sur ordinateur, tablette et téléphone.
3. **Régénérer les livrables Word binaires** avec `Doc/_gen_doc_sgce.py`, puis archiver ou renommer les anciens fichiers dans une opération validée.
4. **Planifier le renommage PKI** (`SGCFC-INM Local CA` → `GCFCR-INM Local CA`) dans une fenêtre de maintenance : régénérer l’autorité, redistribuer le certificat et réinstaller la confiance sur les clients.
5. **Conserver les identifiants techniques `sgce` / `sgcfc`** tant qu’une migration technique complète (dossiers, images Docker, volumes, base Oracle, clés de stockage) n’a pas été analysée et validée séparément.
6. **Mettre à jour les liens et documents externes** qui référenceraient encore les anciennes appellations.
7. **Relire le diff et committer** uniquement après validation fonctionnelle ; aucun commit ni push n’a été effectué dans le cadre de ce renommage.

---

## Annexe — Synthèse des fichiers modifiés

```
Doc/_gen_doc_sgce.py
RAPPORT_MODULE_13_1.md
RAPPORT_MODULE_14.md
deploy.ps1
deploy_offline.ps1
docs/RAPPORT-DEPLOIEMENT.md
generer_certificat.py
sauvegarde_oracle.ps1
sgce_backend/apps/messagerie/models.py
sgce_backend/apps/utilisateurs/models.py
sgce_backend/apps/utilisateurs/services.py
sgce_backend/apps/utilisateurs/throttling.py
sgce_backend/apps/utilisateurs/views.py
sgce_backend/core/errors.py
sgce_backend/core/settings.py
sgce_backend/core/urls.py
sgce_frontend/index.html
sgce_frontend/src/components/common/PageHeader.jsx
sgce_frontend/src/i18n/dictionnaire.js
sgce_frontend/src/layout/AppLayout.jsx
sgce_frontend/src/pages/LoginPage.jsx
sgce_frontend/src/pages/ReinitialiserMotDePassePage.jsx
sgce_frontend/src/theme.js
sgce_frontend/src/utils/exportateur.js
```

**Bilan :** 24 fichiers modifiés, 86 occurrences d’identité visible harmonisées, 215 références techniques préservées, aucun commit, aucun push, aucune migration, aucune modification des données Oracle réelles.
