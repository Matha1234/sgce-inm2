# Rapport de contrôle pré-déploiement — GCFCR-INM

**Date :** 3 décembre 2026
**Objet :** bilan avant redéploiement de l’application sur la base réelle `MATHA`
**Branche :** `audit-correction-validation-production`
**Commit HEAD :** `ec7d3274b15bb00c1ff972ddae8bf9b4161e74cf`

---

## 1. État de la sauvegarde

| Élément | Statut |
|---|---|
| Export Data Pump du schéma `MATHA` | **RÉUSSI** |
| Vérification de l’export | **RÉUSSI** |
| Restauration isolée réelle | **RÉUSSI** |
| Test Django sur la copie | **RÉUSSI** |
| Sauvegarde des médias et de la configuration | **RÉUSSI** |

Sauvegarde disponible dans :

```text
backups/MATHA/2026-12-03_06-10-23/
```

Le test de restauration a été effectué dans un schéma temporaire `MATHA_RESTORE_20261203`, avec 12 contrôles sur 12 réussis, puis le schéma temporaire a été supprimé. Aucune donnée de `MATHA` n’a été modifiée par ce test.

Rapport détaillé : `RAPPORT_SAUVEGARDE_MATHA.md`.

---

## 2. État Git

```text
Branche : audit-correction-validation-production
HEAD    : ec7d3274b15bb00c1ff972ddae8bf9b4161e74cf
Conflits: 0
```

État constaté : 27 fichiers modifiés et 11 fichiers non suivis (hors rapports ajoutés après ce contrôle). Toutes les modifications locales ont été conservées. Aucun `git reset`, `git clean`, `git restore`, stash, commit, push, merge, rebase ou changement de branche n’a été effectué.

Les fichiers non suivis incluent notamment :

- `sgce_backend/apps/commandes/migrations/0019_correction_oracle_nif_stat.py` ;
- `sgce_backend/apps/ia/migrations/0004_alter_estimationia_methode.py` ;
- `sgce_backend/apps/ia/management/commands/rattraper_estimations_ia.py` ;
- les nouveaux tests de finalisation ;
- les rapports de travail.

Le dossier `backups/` est exclu de Git.

---

## 3. État de la base `MATHA`

| Élément | Valeur |
|---|---|
| Utilisateur Oracle | `MATHA` |
| Base | `FREE` |
| Service | `FREEPDB1` |
| Version | Oracle AI Database 26ai Free 23.26.0.0.0 |
| Tables applicatives | 39 |
| Index | 133 |
| Séquences | 38 |
| LOB | 9 |
| Contraintes | 296 |
| Commandes | 78 |
| Devis | 11 |
| Estimations IA | 11 |
| Devis sans estimation | 0 |

Répartition des estimations :

```text
CATALOGUE   6
HEURISTIQUE 3
XGBOOST     2
```

Les six devis historiques disposent déjà d’une estimation `CATALOGUE` avec un prix et une durée identiques à ceux du devis :

| Devis | Commande | Méthode | Prix prédit = prix de revient | Durée prédite = durée de production |
|---|---|---|---|---|
| 401 | CMD-2026-0012 | CATALOGUE | Oui | Oui |
| 422 | CMD-2026-0014 | CATALOGUE | Oui | Oui |
| 441 | CMD-2026-0015 | CATALOGUE | Oui | Oui |
| 461 | CMD-2026-0016 | CATALOGUE | Oui | Oui |
| 481 | CMD-2026-0017 | CATALOGUE | Oui | Oui |
| 501 | CMD-2026-0013 | CATALOGUE | Oui | Oui |

---

## 4. État des migrations

### 4.1 Migrations appliquées

```text
commandes
 [X] 0018_nif_stat_null_portability
 [X] 0019_correction_oracle_nif_stat

ia
 [X] 0003_alter_estimationia_date_estimation_and_more
 [X] 0004_alter_estimationia_methode
```

`schema_editor` indique :

```text
Planned operations:
  No planned migration operations.
```

Aucune migration n’est en attente sur `MATHA`.

### 4.2 Migration `commandes.0019_correction_oracle_nif_stat`

- remplace l’ancienne contrainte `(organisme, nif_stat)` par un index unique fonctionnel ;
- les deux expressions de l’index sont nulles lorsque `nif_stat` est nul ;
- plusieurs clients sans NIF peuvent donc coexister dans un même organisme ;
- l’unicité par organisme reste appliquée dès qu’un NIF est renseigné ;
- aucun client n’est supprimé ou modifié ;
- la réversibilité est protégée par `verifier_reversibilite`, qui refuse le retour arrière si des clients sans NIF rendraient l’ancienne contrainte invalide.

Contrôle Oracle effectué :

```text
CLIENTS
UNIQ_CLIENT_NIF_PAR_ORGANISME  UNIQUE  FUNCTION-BASED NORMAL  VALID
  CASE WHEN NIF_STAT IS NULL THEN NULL ELSE ORGANISME_ID END
  CASE WHEN NIF_STAT IS NULL THEN NULL ELSE NIF_STAT END
```

Le comportement a été testé dans le schéma isolé : deux clients sans NIF dans le même organisme sont acceptés, un doublon de NIF est refusé par `IntegrityError`, puis le test a été annulé par rollback.

### 4.3 Migration `ia.0004_alter_estimationia_methode`

- ajoute uniquement le choix `CATALOGUE` ;
- conserve `XGBOOST` et `HEURISTIQUE` ;
- ne supprime aucune estimation ;
- ne modifie aucune donnée historique ;
- dépend uniquement de `ia.0003`.

### 4.4 Écart entre la base et le conteneur

Le conteneur `sgce_backend` actuellement démarré utilise une image plus ancienne : son `showmigrations` s’arrête à `commandes.0017` et `ia.0003`. La base `MATHA`, elle, contient déjà `0018`, `0019` et `ia.0004`, ainsi que les six estimations `CATALOGUE`.

Cet écart justifie le redéploiement : le code de l’image doit être aligné sur l’état réel de la base. Le redémarrage exécutera `migrate --noinput` (aucune opération prévue) puis `rattraper_estimations_ia --appliquer` (aucun devis manquant attendu).

---

## 5. Impact du déploiement

`deploy_offline.ps1` réalisera :

1. `npm run build` du frontend ;
2. reconstruction de l’image backend à partir de l’image de base existante ;
3. reconstruction de l’image frontend avec le `dist` local ;
4. `docker compose up -d --force-recreate` ;
5. affichage de l’état des conteneurs et des dernières lignes de logs.

Points importants :

- aucun volume Docker n’est supprimé ;
- aucun `docker compose down -v` n’est utilisé ;
- les migrations seront exécutées automatiquement par `entrypoint.sh`, mais aucune migration n’est en attente ;
- le rattrapage IA est idempotent et ne doit créer aucune estimation supplémentaire ;
- un échec du rattrapage ne bloque pas Gunicorn ;
- la base Oracle reste hors Docker.

## 6. Risques identifiés

| Risque | Niveau | Mesure |
|---|---|---|
| Redémarrage des conteneurs | Modéré | Sauvegarde vérifiée ; redémarrage sans suppression de volumes |
| Image reconstruite avec un code non validé | Faible | 541 tests backend OK, 52 tests frontend OK, lint OK, build à exécuter |
| Ancien conteneur vs base déjà migrée | Modéré | Redéploiement pour aligner le code |
| Création de données de test dans `MATHA` | Modéré | Autorisation explicite demandée ; données identifiables et contrôlées |
| Échec de `npm run build` | Faible | `node_modules` présent ; build exécuté par le script |
| Perte de données | Faible | Sauvegarde Data Pump + restauration testée + volumes conservés |

---

## 7. Demande d’autorisation

Les opérations suivantes nécessitent une autorisation explicite :

1. exécuter `deploy_offline.ps1` et redémarrer les conteneurs ;
2. laisser `entrypoint.sh` exécuter `migrate --noinput` (no-op attendu) et `rattraper_estimations_ia --appliquer` (idempotent) ;
3. effectuer les tests fonctionnels post-déploiement, y compris la création de devis de test catalogue et hors catalogue dans `MATHA` ;
4. vérifier l’interface réelle et la page Estimations.

Tant que cette autorisation n’est pas donnée, le déploiement et les écritures de test dans `MATHA` restent **EN ATTENTE D’AUTORISATION**.
