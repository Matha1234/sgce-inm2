# RAPPORT MODULE 16 — AUDIT FINAL DU DÉPÔT GIT ET PRÉPARATION DE LA LIVRAISON GCFCR-INM

**Projet :** GCFCR-INM — Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient pour l’Imprimerie Nationale  
**Date de l’audit :** 3 décembre 2026  
**Branche auditée :** `audit-correction-validation-production`  
**HEAD audité :** `ec7d3274b15bb00c1ff972ddae8bf9b4161e74cf`  
**Dépôt :** `sgce-inm2`  
**Objet :** audit final du dépôt, sécurisation des livrables, vérification de la cohérence local/déployé et préparation — sans exécution — du commit de livraison.

> **Aucun commit, push, merge, rebase, reset, restore, clean, stash, checkout ou switch n’a été exécuté.**  
> **Aucune migration n’a été appliquée.**  
> **Aucune donnée de `MATHA` n’a été créée, modifiée ou supprimée.**  
> **Aucun fichier suivi n’a été supprimé ou écrasé.**  
> **Aucun secret n’est reproduit dans ce rapport.**

---

## 1. Résumé exécutif

### 1.1 État général

| Domaine | État | Statut |
|---|---|---|
| Branche et HEAD | `audit-correction-validation-production` / `ec7d327` | **VALIDÉ** |
| Écart avec le dépôt distant | Branche locale et `origin/audit-correction-validation-production` au même commit | **VALIDÉ** |
| Fichiers suivis modifiés | 27 | **VALIDÉ** |
| Fichiers non suivis réels | 17 avant ce rapport (18 après création de ce rapport) | **VALIDÉ** |
| Conflits Git | 0 | **VALIDÉ** |
| Stash | Aucun | **VALIDÉ** |
| Branche `main` | Inchangée, `293349c` | **VALIDÉ** |
| Sauvegardes Oracle dans Git | Exclues par `.gitignore` | **VALIDÉ** |
| Secrets réels dans les changements | Aucun détecté | **VALIDÉ** |
| Fichiers personnels déjà suivis | 2 photos + documents personnels/techniques | **À EXCLURE** (proposition) |
| `.gitignore` | Protège l’essentiel, mais incomplet en défense en profondeur | **À CORRIGER** (proposition) |
| Rapports contenant des détails d’infrastructure | 4 rapports déjà suivis + 7 rapports non suivis | **À CONFIRMER** |

### 1.2 État du déploiement

Le déploiement est effectif et cohérent avec le dépôt local :

- conteneurs `sgce_backend` et `sgce_frontend` à l’état `running` ;
- 12 fichiers backend clés **byte-identiques** entre le dépôt et le conteneur (SHA-256) ;
- `index.html` et les 67 assets actuellement référencés du frontend **byte-identiques** ;
- `nginx.conf` **byte-identique** ;
- base interrogée en lecture seule : **78 commandes, 11 devis, 11 estimations, 0 devis sans estimation** ;
- migrations `commandes.0019` et `ia.0004` appliquées ; `migrate --plan` : aucune opération prévue ;
- six devis `CATALOGUE` (`401`, `422`, `441`, `461`, `481`, `501`) alignés prix/durée ;
- répartition : `CATALOGUE` 6, `HEURISTIQUE` 3, `XGBOOST` 2.

### 1.3 État de la qualité

Résultats **réellement reproduits pendant cet audit** :

| Contrôle | Résultat reproduit | Statut |
|---|---|---|
| `manage.py check` (SQLite en mémoire) | `System check identified no issues (0 silenced).` | **VALIDÉ** |
| `makemigrations --check --dry-run` | `No changes detected` | **VALIDÉ** |
| Suite backend complète (`core.settings_test`, SQLite mémoire) | **541/541 OK** en 138,123 s | **VALIDÉ** |
| Tests frontend (`npm test`) | **52/52 OK** | **VALIDÉ** |
| Lint frontend (`npm run lint`) | OK, aucune anomalie | **VALIDÉ** |
| Build frontend (`npm run build`) | OK, 71 fichiers générés, 49,36 s | **VALIDÉ** |
| Sommes SHA-256 de la sauvegarde | **24/24 OK**, 0 échec, 0 absent | **VALIDÉ** |
| État live de la base (lecture seule) | 78 / 11 / 11, migrations appliquées | **VALIDÉ** |

Résultats **historiques**, non relancés pendant cet audit :

| Contrôle | Résultat historique | Statut |
|---|---|---|
| Suite backend Oracle (`TEST_MATHA`) | 535/535 OK (rapport de correction) | **NON VÉRIFIÉ** (non relancé) |
| Restauration isolée Oracle | 12/12 OK (rapport de sauvegarde) | **NON VÉRIFIÉ** (non relancée) |
| Tests fonctionnels post-déploiement | 16/16 OK (rapport de validation IA) | **NON VÉRIFIÉ** (non relancés) |
| Rendu visuel navigateur | Non capturé | **NON VÉRIFIÉ** |

### 1.4 Conclusion sur la préparation à la livraison

**Le dépôt est prêt pour une validation humaine avant commit.** Aucune anomalie bloquante n’a été détectée. Quatre décisions humaines restent nécessaires :

1. compléter ou non le `.gitignore` avant le commit ;
2. retirer ou non du suivi Git les fichiers personnels/dérivés déjà suivis (opération séparée, non destructive pour les fichiers locaux) ;
3. inclure ou non les rapports contenant des détails d’infrastructure ;
4. décider du nettoyage des anciens assets présents dans l’image frontend déployée.

Le commit n’a **pas** été exécuté. Les commandes proposées sont fournies en section 6.

---

## 2. Inventaire Git

### 2.1 Références

```text
Branche locale   : audit-correction-validation-production
Suivi distant    : origin/audit-correction-validation-production (même commit)
HEAD             : ec7d3274b15bb00c1ff972ddae8bf9b4161e74cf
main             : 293349c (inchangée)
Conflits         : 0
Stash            : aucun
```

### 2.2 Volumétrie

| Élément | Nombre |
|---|---:|
| Fichiers suivis modifiés | **27** |
| Fichiers non suivis réels | **17** (18 avec ce rapport) |
| Insertions suivies | **1 139** |
| Suppressions suivies | **327** |
| Conflits | **0** |
| Fichiers supprimés accidentellement | **0** |

> Le décompte antérieur de « 12 fichiers non suivis » correspondait à des entrées de haut niveau. Le dossier `sgce_backend/apps/ia/management/` contient 3 fichiers réels (`__init__.py`, `commands/__init__.py`, `commands/rattraper_estimations_ia.py`), d’où **17 fichiers réels**.

### 2.3 Les 27 fichiers suivis modifiés

| # | Chemin | Catégorie | Nature de la modification | Impact | Destination |
|---:|---|---|---|---|---|
| 1 | `.gitignore` | Configuration | Ajout de `backups/` | Protège la sauvegarde Oracle | Livraison |
| 2 | `deploy_offline.ps1` | Script | Passage de 4 à 5 étapes, vérification backend | Déploiement hors ligne | Livraison |
| 3 | `docs/RAPPORT-DEPLOIEMENT.md` | Documentation | Rattrapage IA, migrations 0019/ia.0004, sauvegarde obligatoire | Procédure d’exploitation | Livraison |
| 4 | `sgce_backend/apps/catalogue/calculs.py` | Code Django | Ajout `duree_production_jours()` | Durée calculée | Livraison |
| 5 | `sgce_backend/apps/catalogue/models.py` | Code Django | Sélection de composants, temps d’opération | Chiffrage partiel | Livraison |
| 6 | `sgce_backend/apps/catalogue/serializers.py` | Code Django | `OperationDisponibleSerializer`, composants, durée | API catalogue | Livraison |
| 7 | `sgce_backend/apps/catalogue/urls.py` | Code Django | Route `catalogue/operations/` | API catalogue | Livraison |
| 8 | `sgce_backend/apps/catalogue/views.py` | Code Django | `OperationsDisponiblesView` | Sélection d’opérations existantes | Livraison |
| 9 | `sgce_backend/apps/commandes/models.py` | Code Django | Index fonctionnel NIF/STAT, durée de production | Correction Oracle | Livraison |
| 10 | `sgce_backend/apps/commandes/serializers.py` | Code Django | Validation composants/durée, NIF/STAT | Devis et clients | Livraison |
| 11 | `sgce_backend/apps/commandes/tests.py` | Test | Retrait de `duree_production` des payloads | Tests alignés sur le calcul serveur | Livraison |
| 12 | `sgce_backend/apps/commandes/tests_module12.py` | Test | 9 nouveaux tests NIF/STAT | Couverture Oracle | Livraison |
| 13 | `sgce_backend/apps/commandes/tests_module14.py` | Test | Retrait d’une durée forfaitaire | Tests alignés | Livraison |
| 14 | `sgce_backend/apps/commandes/tests_module4.py` | Test | Retrait d’une durée forfaitaire | Tests alignés | Livraison |
| 15 | `sgce_backend/apps/commandes/views.py` | Code Django | Estimation IA pour tous les devis, régénération | Devis et estimations | Livraison |
| 16 | `sgce_backend/apps/ia/ml/estimation_service.py` | Code Django | `enregistrer_estimation_devis()` | Méthode `CATALOGUE` | Livraison |
| 17 | `sgce_backend/apps/ia/models.py` | Code Django | Choix `CATALOGUE` | Modèle d’estimation | Livraison |
| 18 | `sgce_backend/apps/ia/tests.py` | Test | Tests de la commande de rattrapage | Couverture IA | Livraison |
| 19 | `sgce_backend/core/settings.py` | Configuration | `DUREE_JOUR_TRAVAIL_MINUTES`, retrait du masquage W036 | Paramétrage | Livraison |
| 20 | `sgce_backend/entrypoint.sh` | Script | Rattrapage IA après `migrate` | Démarrage | Livraison |
| 21 | `sgce_frontend/src/api/catalogueApi.js` | Code React | `listerOperationsDisponibles`, composants | API frontend | Livraison |
| 22 | `sgce_frontend/src/components/commandes/CommandeDetailContent.jsx` | Code React | Sélection de composants, durée, estimation IA | Parcours devis | Livraison |
| 23 | `sgce_frontend/src/i18n/dictionnaire.js` | Code React | 189 valeurs nettoyées (RG/UC/Module) | Traductions visibles | Livraison |
| 24 | `sgce_frontend/src/i18n/dictionnaire.test.js` | Test | Test statique d’absence de références | Traductions | Livraison |
| 25 | `sgce_frontend/src/pages/CataloguePage.jsx` | Code React | Liste déroulante d’opérations existantes | Formulaire catalogue | Livraison |
| 26 | `sgce_frontend/src/pages/EstimationDetailPage.jsx` | Code React | Libellé `CATALOGUE` | Affichage | Livraison |
| 27 | `sgce_frontend/src/pages/EstimationsListPage.jsx` | Code React | Filtre `?commande=` et méthode | Liste des estimations | Livraison |

**Observation de forme :** `sgce_backend/apps/catalogue/serializers.py` se termine sans newline final. Aucun impact fonctionnel ; correction cosmétique facultative.

### 2.4 Les 17 fichiers non suivis (hors ce rapport)

| # | Chemin | Catégorie | Rôle | Destination |
|---:|---|---|---|---|
| 1 | `sgce_backend/apps/commandes/migrations/0019_correction_oracle_nif_stat.py` | Migration | Index fonctionnel NIF/STAT | **Livraison** |
| 2 | `sgce_backend/apps/ia/migrations/0004_alter_estimationia_methode.py` | Migration | Choix `CATALOGUE` | **Livraison** |
| 3 | `sgce_backend/apps/ia/management/__init__.py` | Code Django | Package management | **Livraison** |
| 4 | `sgce_backend/apps/ia/management/commands/__init__.py` | Code Django | Package commands | **Livraison** |
| 5 | `sgce_backend/apps/ia/management/commands/rattraper_estimations_ia.py` | Commande Django | Rattrapage idempotent | **Livraison** |
| 6 | `sgce_backend/apps/commandes/tests_finalisation.py` | Test | 14 tests de finalisation | **Livraison** |
| 7 | `sgce_frontend/src/utils/catalogue.js` | Code React | Helper de préremplissage | **Livraison** |
| 8 | `sgce_frontend/src/utils/catalogue.test.js` | Test | 5 tests du helper | **Livraison** |
| 9 | `RAPPORT_CORRECTION_ORACLE_NIF_STAT.md` | Documentation | Justifie la migration 0019 | **Livraison** (recommandé) |
| 10 | `RAPPORT_TESTS_GCFCR_INM.md` | Documentation | Preuves de tests | **Livraison** (recommandé) |
| 11 | `RAPPORT_SAUVEGARDE_MATHA.md` | Documentation | Sauvegarde et restauration | **Livraison** |
| 12 | `RAPPORT_PRE_DEPLOIEMENT_GCFCR_INM.md` | Documentation | Contrôle avant déploiement | **Livraison** |
| 13 | `RAPPORT_DEPLOIEMENT_GCFCR_INM.md` | Documentation | Déploiement réel | **Livraison** |
| 14 | `RAPPORT_VALIDATION_ESTIMATIONS_IA.md` | Documentation | Validation IA | **Livraison** |
| 15 | `RAPPORT_VALIDATION_FINALE_GCFCR_INM.md` | Documentation | Validation finale | **Livraison** |
| 16 | `RAPPORT_FINALISATION_GCFCR_INM.md` | Documentation | Rapport intermédiaire | **À CONFIRMER** (archive interne possible) |
| 17 | `RAPPORT_NETTOYAGE_DONNEES_GCFCR_INM.md` | Documentation | Rapport intermédiaire, contient des ID de données | **À CONFIRMER** (archive interne possible) |

### 2.5 Fichiers ignorés (extrait vérifié)

```text
!! .env
!! backups/
!! certs/
!! certs-ca/
!! sgce_backend/.env
!! sgce_backend/**/__pycache__/
!! sgce_backend/staticfiles/
!! sgce_frontend/node_modules/
!! sgce_frontend/dist/
```

`git check-ignore -v` confirme :

```text
.gitignore:13:backups/   backups/MATHA/2026-12-03_06-10-23/export/MATHA_20261203_061023_01.DMP
.gitignore:2:certs/      certs/server.key
.gitignore:3:certs-ca/   certs-ca/ca.key
.gitignore:1:.env        .env
sgce_backend/.gitignore:5:.env   sgce_backend/.env
```

### 2.6 Conflits, suppressions et historique

- **Conflits :** aucun (`git diff --name-only --diff-filter=U` vide).
- **Suppressions accidentelles :** aucune.
- **Stash :** aucun.
- **`git diff --check` :** aucune erreur d’espacement ; seuls des avertissements de conversion LF→CRLF sont émis par Git sous Windows.
- **`main` :** `293349c traduction,déploiement`, inchangée.
- **Historique :** 15 derniers commits examinés, aucun commit ne référence `.env`, `certs/`, `certs-ca/`, `*.pem` ou `*.key`.

---

## 3. Sécurité

### 3.1 État du `.gitignore`

Le dépôt contient trois `.gitignore` : racine, `sgce_backend/`, `sgce_frontend/`.

**Règles réellement efficaces :**

| Élément | Règle | Vérification |
|---|---|---|
| `.env` racine et backend | `.env` | **VALIDÉ** |
| `backups/` | `backups/` | **VALIDÉ** |
| Certificats et clés privées | `certs/`, `certs-ca/` | **VALIDÉ** |
| Environnements virtuels | `venv/` | **VALIDÉ** |
| Caches Python | `__pycache__/`, `*.pyc`, `*.pyo` (backend) | **VALIDÉ** |
| Dépendances frontend | `node_modules/` | **VALIDÉ** |
| Build frontend | `dist/` | **VALIDÉ** |
| Médias | `media/` | **VALIDÉ** (mais 2 fichiers déjà suivis, cf. 3.4) |
| Logs | `*.log` | **VALIDÉ** |
| SQLite local | `db.sqlite3` | **VALIDÉ** |

**Règles manquantes (défense en profondeur) :**

| Motif | Présence actuelle | Risque |
|---|---|---|
| `*.dmp` | Aucun fichier hors `backups/` | Faible (backups déjà ignoré) |
| `*.dump` | Aucun | Faible |
| `*.exp` | Aucun | Faible |
| `*.pem` | Aucun hors `certs/` | Faible (certs déjà ignoré) |
| `*.key` | 3 clés, toutes sous `certs/` ou `certs-ca/` | Faible (déjà ignorées) |
| `*.p12`, `*.pfx` | Aucun | Faible |
| `.env.*` | Aucun fichier réel ; `.env.example` suivis | Faible |
| `.pytest_cache/` | Aucun | Faible |
| `.coverage` | Aucun | Faible |
| `build/` | Aucun | Faible |
| `.venv/` | Aucun | Faible |

**Correction proposée — non appliquée :**

```gitignore
# Secrets et exports
.env.*
!.env.example
*.dmp
*.dump
*.exp
*.pem
*.key
*.p12
*.pfx

# Tests et artefacts Python
.pytest_cache/
.coverage
build/
.venv/
*.pyo
```

> `.env.example` doit rester suivi : il contient uniquement des valeurs de démonstration (`change-me`, `localhost`, `FREEPDB1`) et aucune valeur réelle.

**Statut : À CORRIGER** (proposition, aucune modification appliquée).

### 3.2 Sauvegardes Oracle

| Contrôle | Résultat | Statut |
|---|---|---|
| `backups/` exclu de Git | Oui | **VALIDÉ** |
| Fichiers Data Pump suivis | Aucun | **VALIDÉ** |
| Sauvegarde présente | `backups/MATHA/2026-12-03_06-10-23/` | **VALIDÉ** |
| Fichiers de sauvegarde | 25 fichiers, 4 558 318 octets | **VALIDÉ** |
| Dump Data Pump | 3 989 504 octets | **VALIDÉ** |
| Sommes SHA-256 | **24/24 OK**, 0 échec, 0 absent | **VALIDÉ** |
| Secrets dans la sauvegarde | `.env` et clés privées sous `configuration/` | **VALIDÉ** (protégés par `backups/`) |

La sauvegarde contient des secrets et des clés privées. Elle doit rester **locale**, ne jamais être ajoutée à Git, ni transmise sans protection. Aucun hash de fichier sensible n’est reproduit dans ce rapport.

### 3.3 Secrets et identifiants

Scan des 27 fichiers modifiés et des 17 fichiers non suivis :

| Motif recherché | Résultat |
|---|---|
| Clés privées (`BEGIN … PRIVATE KEY`) | Aucune |
| Clés API / tokens (`ghp_`, `sk-`, `AKIA`) | Aucun |
| URL de connexion avec identifiants | Aucune |
| `SECRET_KEY` réelle | Aucune (seulement `change-me` dans `.env.example`) |
| Identifiants Oracle réels | Aucun dans les fichiers modifiés/non suivis |
| Mots de passe en clair | Uniquement des mots de passe de test sans valeur (`password="x"`) dans les fichiers de tests |
| Certificats privés suivis | Aucun |
| `.env` suivi | Aucun |

**Statut : VALIDÉ.** Les mots de passe de test ne présentent pas de risque de production. Aucune rotation n’est nécessaire pour les fichiers examinés.

### 3.4 Fichiers personnels et documents déjà suivis

Ces fichiers ne font pas partie des 27 modifications, mais sont **déjà suivis** par Git :

| Chemin | Nature | Risque | Recommandation |
|---|---|---|---|
| `sgce_backend/media/photos_profil/390_H-Tol.jpg` | Photo personnelle | Diffusion de données personnelles | **À EXCLURE** du suivi |
| `sgce_backend/media/photos_profil/754555075_2264139647724292_8450155484632000132_n.jpg` | Photo personnelle | Diffusion de données personnelles | **À EXCLURE** du suivi |
| `Doc/Soutenance_Georges_v4.pptx` | Support de soutenance personnel | Données personnelles | **À EXCLURE** du suivi |
| `Doc/~$apitre5_Analyse_Conceptuelle_0.2.docx` | Fichier de verrouillage Word | Fichier temporaire inutile | **À EXCLURE** du suivi |
| `sgce_frontend/.recette_module131_evidence/*` (6 fichiers) | Preuves de recette internes | Artefacts de test | **À CONFIRMER** |
| `Doc/*.docx`, `docs/Rapport-Deploiement-SGCFC-INM.docx` | Documents binaires | Volume, obsolescence | **À CONFIRMER** |
| `Doc/_gen_doc_sgce.py` | Script de génération | Faible | **À CONFIRMER** |

Le `.gitignore` backend signale déjà les photos comme suivies « par erreur ».

**Procédure proposée — non appliquée :**

```powershell
# Retire du suivi Git sans supprimer les fichiers locaux
git rm --cached sgce_backend/media/photos_profil/390_H-Tol.jpg
git rm --cached sgce_backend/media/photos_profil/754555075_2264139647724292_8450155484632000132_n.jpg
git rm --cached "Doc/Soutenance_Georges_v4.pptx"
git rm --cached "Doc/~`$apitre5_Analyse_Conceptuelle_0.2.docx"
```

> Retirer un fichier dans un nouveau commit **n’efface pas** son exposition passée dans l’historique. Une réécriture d’historique ne doit être envisagée qu’avec une autorisation explicite et une coordination avec les autres utilisateurs du dépôt.

**Statut : À EXCLURE / À CONFIRMER.**

### 3.5 Rapports et détails d’infrastructure

Les rapports ne contiennent **aucun mot de passe en clair**. Ils contiennent en revanche des détails d’infrastructure :

| Rapport | Suivi ? | Détails présents |
|---|---|---|
| `RAPPORT_AUDIT_DONNEES_DEMONSTRATION.md` | Oui (déjà dans l’historique) | Hôte, service, schéma, noms de variables d’environnement, `localhost:1521` |
| `RAPPORT_RENOMMAGE_GCFCR_INM.md` | Oui (déjà dans l’historique) | Noms de variables d’environnement, mention de mot de passe (sans valeur) |
| `RAPPORT_MODULE_13_1.md` | Oui | Mentions de mot de passe (sans valeur) |
| `RAPPORT_MODULE_14.md` | Oui | Aucun motif sensible détecté |
| `RAPPORT_SAUVEGARDE_MATHA.md` | Non | Hôte, service, schéma, commandes `expdp`/`impdp` avec `as sysdba` (sans mot de passe), empreintes SHA-256 de fichiers de configuration |
| `RAPPORT_DEPLOIEMENT_GCFCR_INM.md` | Non | Hôte, service, schéma |
| `RAPPORT_CORRECTION_ORACLE_NIF_STAT.md` | Non | Service, schéma |
| `RAPPORT_NETTOYAGE_DONNEES_GCFCR_INM.md` | Non | Service, schéma, noms de variables d’environnement, identifiants de données |
| `RAPPORT_PRE_DEPLOIEMENT_GCFCR_INM.md` | Non | Service, schéma |
| `RAPPORT_TESTS_GCFCR_INM.md` | Non | Service, schéma |
| `RAPPORT_VALIDATION_ESTIMATIONS_IA.md` | Non | Service |
| `RAPPORT_VALIDATION_FINALE_GCFCR_INM.md` | Non | Service |
| `RAPPORT_FINALISATION_GCFCR_INM.md` | Non | Aucun motif sensible détecté |

**Risque :** faible à modéré selon le niveau de diffusion du dépôt. Ces informations ne permettent pas d’accéder à la base (aucun mot de passe, aucune clé), mais elles décrivent l’infrastructure interne.

**Recommandation :** si le dépôt reste privé et accessible uniquement à l’équipe projet, l’inclusion est acceptable. Si le dépôt doit être partagé plus largement, remplacer le nom d’hôte et le schéma par des valeurs génériques avant publication. Ne pas réécrire l’historique pour les 4 rapports déjà suivis sans autorisation.

**Statut : À CONFIRMER.**

---

## 4. Qualité du code

### 4.1 Backend — résultats reproduits

| Contrôle | Commande | Résultat | Statut |
|---|---|---|---|
| Checks Django | `manage.py check --settings=core.settings_test` | `System check identified no issues (0 silenced).` | **VALIDÉ** |
| Migrations manquantes | `manage.py makemigrations --check --dry-run --settings=core.settings_test` | `No changes detected` | **VALIDÉ** |
| Suite complète | `manage.py test --settings=core.settings_test -v 1` | **541 tests, OK**, 138,123 s | **VALIDÉ** |

La suite a été exécutée sur **SQLite en mémoire**, jamais sur `MATHA`. Aucune écriture Oracle n’a été effectuée.

### 4.2 Backend — résultats historiques

| Contrôle | Résultat | Source | Statut |
|---|---|---|---|
| Suite complète Oracle (`TEST_MATHA`) | 535/535 OK | `RAPPORT_CORRECTION_ORACLE_NIF_STAT.md` | **NON VÉRIFIÉ** (non relancé) |
| Tests Module 12 Oracle | 42/42 OK | `RAPPORT_CORRECTION_ORACLE_NIF_STAT.md` | **NON VÉRIFIÉ** |
| Tests fonctionnels post-déploiement | 16/16 OK | `RAPPORT_VALIDATION_ESTIMATIONS_IA.md` | **NON VÉRIFIÉ** |
| Restauration isolée | 12/12 OK | `RAPPORT_SAUVEGARDE_MATHA.md` | **NON VÉRIFIÉ** |

L’écart 535 → 541 s’explique par l’ajout des tests de finalisation et de rattrapage après la campagne Oracle. Il n’y a pas de contradiction entre les rapports.

### 4.3 Frontend — résultats reproduits

| Contrôle | Commande | Résultat | Statut |
|---|---|---|---|
| Tests | `npm test` | **52/52 OK** | **VALIDÉ** |
| Lint | `npm run lint` | OK, aucune sortie d’anomalie | **VALIDÉ** |
| Build | `npm run build` (sortie temporaire) | OK, 71 fichiers, 49,36 s | **VALIDÉ** |

Le build a été dirigé vers un répertoire temporaire hors dépôt pour ne pas modifier `sgce_frontend/dist/`.

### 4.4 Migrations

| Migration | Contenu | Cohérence | Statut |
|---|---|---|---|
| `commandes.0019_correction_oracle_nif_stat` | Remplace la contrainte conditionnelle par un index unique fonctionnel `CASE WHEN nif_stat IS NULL THEN NULL …` ; garde-fou de réversibilité | Modèle `Client` et serializer alignés | **VALIDÉ** |
| `ia.0004_alter_estimationia_methode` | Ajoute le choix `CATALOGUE` | Modèle `EstimationIA` aligné | **VALIDÉ** |

- `makemigrations --check --dry-run` : aucun changement.
- Aucune migration appliquée pendant l’audit.
- `showmigrations` sur le conteneur : `0019` et `ia.0004` appliquées.
- `migrate --plan` : aucune opération prévue.

### 4.5 Scripts de déploiement

| Script | Comportement vérifié | Statut |
|---|---|---|
| `deploy_offline.ps1` | 5 étapes : build frontend, image backend, image frontend, `docker compose up -d --force-recreate`, vérification | **VALIDÉ** |
| `sgce_backend/entrypoint.sh` | Attente Oracle, `migrate`, `rattraper_estimations_ia --appliquer`, `collectstatic`, Gunicorn | **VALIDÉ** |
| `sgce_backend/Dockerfile.offline` | Repart de l’image backend existante et copie le code | **VALIDÉ** avec réserve (cf. 7.4) |
| `sgce_frontend/Dockerfile` | Build multi-étapes propre (`node:20-alpine` → `nginx:1.27-alpine`) | **VALIDÉ** |
| `docker-compose.yml` | Volumes `sgce_media_data` et `sgce_static_data`, pas de `down -v` | **VALIDÉ** |
| `sgce_frontend/nginx.conf` | HTTP/HTTPS, proxy API, médias, `/ca.crt` | **VALIDÉ** |

### 4.6 Qualité des tests ajoutés

- `commandes/tests_finalisation.py` : 14 tests (sélection de composants, durée calculée, estimation IA, filtre `?commande=`).
- `ia/tests.py` : 3 tests de la commande de rattrapage (diagnostic sans écriture, `--appliquer`, idempotence).
- `commandes/tests_module12.py` : 9 tests NIF/STAT (API et ORM, y compris le garde-fou de retour arrière).
- `frontend/src/utils/catalogue.test.js` : 5 tests du helper de préremplissage.
- `frontend/src/i18n/dictionnaire.test.js` : 1 test statique d’absence de références `RGx`/`UC-x`/`Module x`.

**Statut : VALIDÉ.**

---

## 5. Cohérence de livraison

### 5.1 Code local vs code déployé — backend

Comparaison SHA-256 entre le dépôt local et le conteneur `sgce_backend` :

| Fichier | SHA-256 identique |
|---|---|
| `entrypoint.sh` | **Oui** |
| `apps/commandes/migrations/0019_correction_oracle_nif_stat.py` | **Oui** |
| `apps/ia/migrations/0004_alter_estimationia_methode.py` | **Oui** |
| `apps/ia/management/commands/rattraper_estimations_ia.py` | **Oui** |
| `apps/ia/ml/estimation_service.py` | **Oui** |
| `apps/commandes/views.py` | **Oui** |
| `apps/commandes/models.py` | **Oui** |
| `apps/commandes/serializers.py` | **Oui** |
| `core/settings.py` | **Oui** |
| `apps/catalogue/calculs.py` | **Oui** |
| `apps/catalogue/views.py` | **Oui** |
| `apps/catalogue/serializers.py` | **Oui** |

**12/12 fichiers identiques.** Le code backend déployé correspond exactement au dépôt local.

### 5.2 Code local vs code déployé — frontend

| Élément | Résultat | Statut |
|---|---|---|
| `nginx.conf` | SHA-256 identique | **VALIDÉ** |
| `index.html` | SHA-256 identique | **VALIDÉ** |
| Assets référencés par `index.html` | 8/8 identiques | **VALIDÉ** |
| Ensemble des 67 assets du build courant | 67/67 identiques | **VALIDÉ** |
| Assets supplémentaires dans l’image | 58 fichiers du build du 30 novembre, non référencés | **À CONFIRMER** (cf. 7.4) |

Le frontend déployé sert bien la version courante. Les 58 fichiers supplémentaires sont des restes d’un build antérieur, conservés parce que `deploy_offline.ps1` reconstruit l’image frontend **à partir de l’image existante** (`FROM sgce-inm/frontend:1.0`) puis copie `dist` par-dessus, sans vider `/usr/share/nginx/html`. Ils ne sont référencés par aucun `index.html` et n’ont pas d’impact fonctionnel.

### 5.3 État live de la base (lecture seule)

Interrogation du conteneur backend, sans écriture :

```text
COMMANDES        78
DEVIS            11
ESTIMATIONS      11
SANS_ESTIMATION  0
METHODES         CATALOGUE 6, HEURISTIQUE 3, XGBOOST 2
MIGRATIONS_0019  True
MIGRATIONS_IA0004 True
```

Six devis `CATALOGUE` vérifiés :

```text
401 CATALOGUE prix_ok=True duree_ok=True
422 CATALOGUE prix_ok=True duree_ok=True
441 CATALOGUE prix_ok=True duree_ok=True
461 CATALOGUE prix_ok=True duree_ok=True
481 CATALOGUE prix_ok=True duree_ok=True
501 CATALOGUE prix_ok=True duree_ok=True
```

**Statut : VALIDÉ.**

### 5.4 Cohérence des rapports

| Rapport | Date | Résultat principal | Cohérence |
|---|---|---|---|
| `RAPPORT_SAUVEGARDE_MATHA.md` | 3 déc. 06:10–06:37 | Export + restauration 12/12 | Cohérent |
| `RAPPORT_PRE_DEPLOIEMENT_GCFCR_INM.md` | 3 déc. 06:50 | Sauvegarde prête, déploiement à autoriser | Cohérent |
| `RAPPORT_DEPLOIEMENT_GCFCR_INM.md` | 3 déc. 07:46 | Déploiement `EXITCODE=0`, 0 migration en attente | Cohérent |
| `RAPPORT_VALIDATION_ESTIMATIONS_IA.md` | 3 déc. 07:46 | 16/16 contrôles IA | Cohérent |
| `RAPPORT_VALIDATION_FINALE_GCFCR_INM.md` | 3 déc. 07:47 | Validation finale réussie | Cohérent |
| `RAPPORT_CORRECTION_ORACLE_NIF_STAT.md` | 3 déc. 04:56 | 535/535 Oracle, migration 0019 prête | Cohérent (antérieur) |
| `RAPPORT_FINALISATION_GCFCR_INM.md` | 3 déc. 04:11 | 526 tests, 4 échecs préexistants | Cohérent (antérieur) |
| `RAPPORT_TESTS_GCFCR_INM.md` | 3 déc. 04:10 | 522/526, 4 échecs Module 12 | Cohérent (antérieur) |
| `RAPPORT_NETTOYAGE_DONNEES_GCFCR_INM.md` | 3 déc. 04:12 | Aucune suppression, sauvegarde bloquante | Cohérent (antérieur) |

Chronologie : finalisation (526, 4 échecs) → correction NIF/STAT (535, vert) → sauvegarde → déploiement → validation (541, vert). Aucune contradiction.

### 5.5 Documentation de déploiement

`docs/RAPPORT-DEPLOIEMENT.md` a été mis à jour pour :

- les 5 étapes de `deploy_offline.ps1` ;
- le rattrapage `rattraper_estimations_ia --appliquer` dans l’entrypoint ;
- les migrations `commandes.0019` et `ia.0004` ;
- l’avertissement de sauvegarde obligatoire avant redémarrage.

**Statut : VALIDÉ.**

---

## 6. Préparation du commit

> **Aucune commande Git d’écriture n’a été exécutée.** Cette section est une proposition à valider.

### 6.1 Périmètre recommandé

**Option recommandée : 43 fichiers**

| Groupe | Nombre | Fichiers |
|---|---:|---|
| Code backend modifié | 11 | catalogue (5), commandes (3), ia (2), `core/settings.py` |
| Code backend nouveau | 5 | migrations 0019 et ia.0004, package `ia/management/` (3) |
| Code frontend modifié | 6 | API, composant devis, i18n, 3 pages |
| Code frontend nouveau | 2 | `utils/catalogue.js`, `utils/catalogue.test.js` |
| Tests backend modifiés | 5 | `commandes/tests.py`, `tests_module12.py`, `tests_module14.py`, `tests_module4.py`, `ia/tests.py` |
| Tests backend nouveau | 1 | `commandes/tests_finalisation.py` |
| Tests frontend modifié | 1 | `i18n/dictionnaire.test.js` |
| Scripts / configuration | 3 | `.gitignore`, `deploy_offline.ps1`, `entrypoint.sh` |
| Documentation modifiée | 1 | `docs/RAPPORT-DEPLOIEMENT.md` |
| Rapports de livraison | 5 | Sauvegarde, pré-déploiement, déploiement, validation IA, validation finale |
| Rapports techniques | 2 | Correction Oracle NIF/STAT, tests |
| Rapport Module 16 | 1 | Ce rapport |

**Total : 43 fichiers.**

**Option élargie : 45 fichiers** — ajouter `RAPPORT_FINALISATION_GCFCR_INM.md` et `RAPPORT_NETTOYAGE_DONNEES_GCFCR_INM.md`. Ces deux rapports sont des états intermédiaires ; leur conservation dans le dépôt est une décision humaine.

### 6.2 Fichiers à exclure du commit

| Élément | Raison |
|---|---|
| `backups/` | Contient `.env`, clés privées, dump Oracle ; déjà ignoré |
| `.env`, `sgce_backend/.env` | Secrets d’exécution ; déjà ignorés |
| `certs/`, `certs-ca/` | Certificats et clés privées ; déjà ignorés |
| `node_modules/`, `dist/`, `venv/`, `__pycache__/` | Fichiers générés ; déjà ignorés |
| `staticfiles/`, `media/` | Données d’exécution ; déjà ignorés |
| `*.log` | Journaux ; déjà ignorés |
| Photos et documents personnels déjà suivis | Ne pas les ajouter à ce commit ; traiter dans un commit de nettoyage séparé |
| `sgce_frontend/dist/` régénéré pendant l’audit | Sortie temporaire, hors dépôt |

### 6.3 Justification des dépendances

Le commit recommandé contient tout ce qui est nécessaire pour que le code reste cohérent :

- les **migrations** correspondent aux modèles modifiés ;
- la **commande de rattrapage** est appelée par `entrypoint.sh` et testée par `ia/tests.py` ;
- le **service IA** est appelé par `commandes/views.py` ;
- les **tests** couvrent les nouvelles fonctionnalités ;
- `docs/RAPPORT-DEPLOIEMENT.md` décrit le comportement réel des scripts ;
- `.gitignore` protège `backups/` (règle déjà présente).

Aucune dépendance manquante n’a été identifiée. `makemigrations --check --dry-run` et `manage.py check` le confirment.

### 6.4 Message de commit proposé

**Français (recommandé, cohérent avec l’historique) :**

```text
Finalisation du déploiement GCFCR-INM et des estimations IA catalogue

- estimations déterministes CATALOGUE et rattrapage idempotent au démarrage
- sélection des composants et durée de production calculée côté serveur
- correction Oracle de l'unicité NIF/STAT (index fonctionnel)
- migrations commandes.0019 et ia.0004
- tests backend 541/541 et frontend 52/52
- documentation de déploiement et rapports de validation
```

**Anglais (alternative) :**

```text
Finalize GCFCR-INM deployment and catalogue AI estimations

- deterministic CATALOGUE estimations and idempotent backfill
- component selection and server-side production duration
- Oracle NIF/STAT uniqueness fix (functional index)
- migrations commandes.0019 and ia.0004
- backend 541/541 and frontend 52/52 tests
- deployment documentation and validation reports
```

### 6.5 Commandes proposées — à exécuter par l’utilisateur, après validation

> Ne pas exécuter ces commandes sans avoir relu `git status` et `git diff --cached`.

```powershell
# 1. Vérifier l'état
git status --short --branch

# 2. Ajouter explicitement le code, les tests, les migrations et les scripts
git add .gitignore deploy_offline.ps1 docs/RAPPORT-DEPLOIEMENT.md
git add sgce_backend/entrypoint.sh sgce_backend/core/settings.py
git add sgce_backend/apps/catalogue/calculs.py
git add sgce_backend/apps/catalogue/models.py
git add sgce_backend/apps/catalogue/serializers.py
git add sgce_backend/apps/catalogue/urls.py
git add sgce_backend/apps/catalogue/views.py
git add sgce_backend/apps/commandes/models.py
git add sgce_backend/apps/commandes/serializers.py
git add sgce_backend/apps/commandes/views.py
git add sgce_backend/apps/commandes/tests.py
git add sgce_backend/apps/commandes/tests_module12.py
git add sgce_backend/apps/commandes/tests_module14.py
git add sgce_backend/apps/commandes/tests_module4.py
git add sgce_backend/apps/commandes/tests_finalisation.py
git add sgce_backend/apps/commandes/migrations/0019_correction_oracle_nif_stat.py
git add sgce_backend/apps/ia/models.py
git add sgce_backend/apps/ia/tests.py
git add sgce_backend/apps/ia/ml/estimation_service.py
git add sgce_backend/apps/ia/migrations/0004_alter_estimationia_methode.py
git add sgce_backend/apps/ia/management/
git add sgce_frontend/src/api/catalogueApi.js
git add sgce_frontend/src/components/commandes/CommandeDetailContent.jsx
git add sgce_frontend/src/i18n/dictionnaire.js
git add sgce_frontend/src/i18n/dictionnaire.test.js
git add sgce_frontend/src/pages/CataloguePage.jsx
git add sgce_frontend/src/pages/EstimationDetailPage.jsx
git add sgce_frontend/src/pages/EstimationsListPage.jsx
git add sgce_frontend/src/utils/catalogue.js
git add sgce_frontend/src/utils/catalogue.test.js

# 3. Ajouter les rapports retenus (adapter la liste à la décision humaine)
git add RAPPORT_SAUVEGARDE_MATHA.md
git add RAPPORT_PRE_DEPLOIEMENT_GCFCR_INM.md
git add RAPPORT_DEPLOIEMENT_GCFCR_INM.md
git add RAPPORT_VALIDATION_ESTIMATIONS_IA.md
git add RAPPORT_VALIDATION_FINALE_GCFCR_INM.md
git add RAPPORT_CORRECTION_ORACLE_NIF_STAT.md
git add RAPPORT_TESTS_GCFCR_INM.md
git add RAPPORT_MODULE16_PREPARATION_LIVRAISON_GCFCR_INM.md

# 4. Relire avant commit
git status --short
git diff --cached --stat
git diff --cached --check

# 5. Commit (à exécuter uniquement après validation)
git commit -m "Finalisation du déploiement GCFCR-INM et des estimations IA catalogue"

# 6. Push (à exécuter uniquement après validation)
# git push origin audit-correction-validation-production
```

**Aucune de ces commandes n’a été exécutée pendant l’audit.**

---

## 7. Anomalies

| # | Anomalie | Risque | Statut | Correction recommandée | Décision humaine |
|---:|---|---|---|---|---|
| 7.1 | `.gitignore` incomplet (`*.dmp`, `*.dump`, `*.exp`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `.env.*`, `.pytest_cache/`, `.coverage`, `build/`, `.venv/`, `*.pyo`) | Faible à modéré (défense en profondeur) | **À CORRIGER** | Ajouter les règles proposées en 3.1, avec `!.env.example` | Oui |
| 7.2 | Photos personnelles et documents suivis par erreur | Modéré (données personnelles) | **À EXCLURE** | `git rm --cached` dans un commit séparé, sans supprimer les fichiers locaux | Oui |
| 7.3 | Rapports contenant des détails d’infrastructure | Faible à modéré selon diffusion | **À CONFIRMER** | Sanitizer si diffusion large ; sinon conserver | Oui |
| 7.4 | Image frontend contenant 58 anciens assets non référencés | Faible (volume, confusion) | **À CONFIRMER** | Ajouter `RUN rm -rf /usr/share/nginx/html/*` avant `COPY dist` dans le Dockerfile hors ligne, ou rebuild propre périodique | Oui |
| 7.5 | `catalogue/serializers.py` sans newline final | Très faible (style) | **À CORRIGER** | Ajouter un newline final | Non (facultatif) |
| 7.6 | 4 rapports déjà suivis contiennent des détails d’infrastructure | Faible (déjà dans l’historique) | **À CONFIRMER** | Ne pas réécrire l’historique sans autorisation ; sanitizer les futurs rapports | Oui |
| 7.7 | Sauvegarde contenant `.env` et clés privées | Élevé si exposée | **VALIDÉ** (protégée) | Maintenir `backups/` hors Git et hors partage | Non |
| 7.8 | Suite Oracle non relancée pendant l’audit | Moyen (résultat historique) | **NON VÉRIFIÉ** | Relancer sur `TEST_MATHA` si une validation Oracle fraîche est exigée | Oui |
| 7.9 | Restauration Oracle non relancée pendant l’audit | Moyen (résultat historique) | **NON VÉRIFIÉ** | Relancer la restauration isolée si exigé | Oui |
| 7.10 | Rendu visuel navigateur non capturé | Faible | **NON VÉRIFIÉ** | Recette visuelle manuelle | Oui |
| 7.11 | `deploy_offline.ps1` backend : `COPY . .` sur l’image existante | Faible (fichiers obsolètes possibles) | **À CONFIRMER** | Rebuild complet périodique ou nettoyage explicite | Oui |

### 7.1 Détail sur le `.gitignore`

Les fichiers sensibles **réellement présents** sont déjà protégés :

- `.env` et `sgce_backend/.env` ;
- `certs/` et `certs-ca/` (y compris `server.key` et `ca.key`) ;
- `backups/` (y compris le dump Data Pump).

Les règles manquantes constituent une protection supplémentaire pour l’avenir, pas une fuite actuelle.

### 7.2 Détail sur les fichiers personnels

Les deux photos de profil sont suivies dans `sgce_backend/media/photos_profil/`. Le `.gitignore` backend les décrit déjà comme suivies « par erreur ». Elles sont présentes dans l’historique Git. Leur retrait du suivi est recommandé, mais **ne les efface pas de l’historique**.

### 7.3 Détail sur les rapports

Aucun mot de passe, token ou clé privée n’a été trouvé dans les rapports. Les informations présentes sont des noms d’hôte, de service, de schéma et de variables d’environnement. Le risque dépend de la diffusion du dépôt.

### 7.4 Détail sur l’image frontend

`deploy_offline.ps1` construit l’image frontend ainsi :

```dockerfile
FROM sgce-inm/frontend:1.0
COPY dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
```

`COPY` ajoute les nouveaux fichiers mais ne supprime pas les anciens présents dans l’image de base. L’image contient donc :

- 67 assets du build du 3 décembre (courants, identiques au dépôt) ;
- 58 assets du build du 30 novembre (non référencés).

Aucun impact fonctionnel : `index.html` a été remplacé et ne référence que les assets courants. Une correction propre consisterait à vider le répertoire avant copie :

```dockerfile
RUN rm -rf /usr/share/nginx/html/*
COPY dist /usr/share/nginx/html
```

Cette modification n’a **pas** été appliquée.

---

## 8. Conclusion

### 8.1 Checklist des conditions de fin du Module 16

- [x] Les 27 fichiers modifiés ont été examinés.
- [x] Les 17 fichiers non suivis ont été examinés (18 avec ce rapport).
- [x] Le `.gitignore` a été contrôlé.
- [x] Les sauvegardes sont protégées et leurs sommes SHA-256 vérifiées (24/24).
- [x] Les secrets et fichiers personnels ont été contrôlés.
- [x] Les rapports sont cohérents.
- [x] Le code local et le code déployé ont été comparés (12/12 backend, frontend et nginx identiques).
- [x] Les tests ont été vérifiés et reproduits (541/541 backend, 52/52 frontend, lint, build).
- [x] Les fichiers destinés à la livraison ont été identifiés.
- [x] Les fichiers à exclure ont été identifiés.
- [x] Le message de commit a été proposé.
- [x] Le rapport Module 16 a été produit.
- [x] Aucun commit ou push n’a été effectué.

### 8.2 Décisions humaines requises avant commit

1. **`.gitignore`** : appliquer ou non les règles complémentaires de la section 3.1.
2. **Fichiers personnels** : retirer ou non du suivi Git les photos et documents personnels (commit séparé).
3. **Rapports** : inclure les 5 rapports de livraison seulement, les 7 rapports recommandés, ou les 9 rapports.
4. **Image frontend** : corriger ou non l’accumulation des anciens assets dans le Dockerfile hors ligne.
5. **Validation Oracle** : relancer ou non la suite complète et la restauration sur `TEST_MATHA` avant livraison.

### 8.3 État final

**Le dépôt est propre, sécurisé et documenté. Il est prêt pour une validation humaine avant commit.**

Aucune opération destructive n’a été réalisée. Toutes les modifications locales sont conservées. Le contrôle final du commit et du push reste entre les mains de l’utilisateur.

---

*Fin du rapport Module 16.*
