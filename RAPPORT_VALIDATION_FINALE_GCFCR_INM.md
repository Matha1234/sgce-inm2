# Rapport de validation finale — GCFCR-INM

**Date :** 3 décembre 2026
**Projet :** GCFCR-INM — Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient
**Environnement validé :** `MATHA` sur Oracle AI Database 26ai Free 23.26.0.0.0, service `FREEPDB1`
**Branche :** `audit-correction-validation-production`
**Commit HEAD :** `ec7d3274b15bb00c1ff972ddae8bf9b4161e74cf`

---

## 1. Synthèse générale

| Domaine | Statut |
|---|---|
| Sauvegarde de la base `MATHA` | **RÉUSSI** |
| Vérification de la sauvegarde | **RÉUSSI** |
| Restauration isolée testée | **RÉUSSI** (12/12) |
| Tests backend SQLite | **RÉUSSI** (541/541) |
| Tests frontend | **RÉUSSI** (52/52) |
| Lint frontend | **RÉUSSI** |
| Build frontend | **RÉUSSI** |
| `manage.py check` | **RÉUSSI** |
| `makemigrations --check` | **RÉUSSI** (aucun changement) |
| Déploiement hors ligne | **RÉUSSI** (`EXITCODE=0`) |
| Migrations en production | **RÉUSSI** (aucune en attente) |
| Rattrapage des estimations IA | **RÉUSSI** (0 devis manquant) |
| Validation des estimations IA | **RÉUSSI** (16/16) |
| Accès HTTP/HTTPS | **RÉUSSI** |
| Persistance après redémarrage | **RÉUSSI** |
| Erreurs Oracle/Django/Nginx | **AUCUNE** |

**Conclusion : la version courante de GCFCR-INM est déployée, fonctionnelle et validée sur `MATHA`.**

---

## 2. Sauvegarde et restaurabilité

- Export Data Pump du schéma `MATHA` : `backups/MATHA/2026-12-03_06-10-23/export/MATHA_20261203_061023_01.DMP` (3 989 504 octets).
- 39 tables, 133 index, 38 séquences, 9 LOB, 296 contraintes, 78 commandes, 11 devis, 11 estimations.
- Restauration réelle dans le schéma isolé `MATHA_RESTORE_20261203` : **12/12 contrôles réussis**.
- Connexion Django sur le schéma restauré : **RÉUSSI**.
- Comportement de l’index NIF/STAT testé : deux clients sans NIF acceptés, doublon refusé, rollback OK.
- Schéma de restauration supprimé après contrôle ; aucune donnée de `MATHA` modifiée.
- Médias et configuration sauvegardés ; `backups/` exclu de Git.

Rapport détaillé : `RAPPORT_SAUVEGARDE_MATHA.md`.

---

## 3. Qualité logicielle

### 3.1 Backend

```text
541 tests exécutés, 541 réussis
```

Couverture des corrections NIF/STAT, des devis catalogue et hors catalogue, de la durée de production, des estimations IA et du rattrapage.

### 3.2 Frontend

```text
52 tests réussis
npm run lint : OK
npm run build : OK
```

### 3.3 Contrôles Django

```text
System check identified no issues (0 silenced).
No changes detected
```

---

## 4. Déploiement

- `deploy_offline.ps1` exécuté avec `EXITCODE=0`.
- Images reconstruites :
  - backend `sha256:2d518ffa6036bf0f33e935d546c7294d405413edb580a7e6d135167988d4c127` ;
  - frontend `sha256:b0e678212b3e81786a9c3f24625e8d502ab52174cf594ee1a7599b78397f52cf`.
- Conteneurs `sgce_backend` et `sgce_frontend` à l’état `running`, 0 redémarrage non planifié.
- Migrations : `No migrations to apply.`
- Rattrapage : `0 devis sans estimation`.
- Collecte statique : `0 static files copied, 154 unmodified`.
- Gunicorn : 3 workers, 2 threads, écoute sur `0.0.0.0:8000`.

Journal : `backups/MATHA/2026-12-03_06-10-23/logs/deploiement_offline_20261203.log`.

Rapport détaillé : `RAPPORT_DEPLOIEMENT_GCFCR_INM.md`.

---

## 5. Migrations validées

```text
commandes
 [X] 0018_nif_stat_null_portability
 [X] 0019_correction_oracle_nif_stat
ia
 [X] 0003_alter_estimationia_date_estimation_and_more
 [X] 0004_alter_estimationia_methode
```

`migrate --plan` : `No planned migration operations.`

La migration `0019` remplace la contrainte unique conditionnelle par un index fonctionnel Oracle, ce qui permet plusieurs clients sans NIF dans un même organisme tout en conservant l’unicité des NIF renseignés. La migration `ia.0004` ajoute le choix `CATALOGUE` sans modifier les données existantes.

---

## 6. Estimations IA

- Six devis historiques (`401`, `422`, `441`, `461`, `481`, `501`) : estimation `CATALOGUE`, prix et durée identiques au devis, version `catalogue-v1`.
- Répartition : `CATALOGUE` 6, `HEURISTIQUE` 3, `XGBOOST` 2.
- Aucun devis sans estimation, aucun doublon.
- Création d’un devis catalogue : estimation `CATALOGUE` créée automatiquement.
- Modification des composants : estimation recalculée et alignée.
- Création d’un devis hors catalogue : estimation `HEURISTIQUE` (repli) ou `XGBOOST`.
- Filtres de la page Estimations : commande et méthode fonctionnels.
- Permissions : Agent SDO autorisé, magasinier refusé.

Rapport détaillé : `RAPPORT_VALIDATION_ESTIMATIONS_IA.md`.

---

## 7. Accès et persistance

| Contrôle | Résultat |
|---|---|
| `http://localhost/` | **200** |
| `https://localhost/` | **200** |
| `http://localhost/index.html` | **200** |
| `POST http://localhost/api/auth/login/` sans identifiants | **400** (validation attendue) |
| `POST https://localhost/api/auth/login/` sans identifiants | **400** (validation attendue) |
| Redémarrage des conteneurs | **RÉUSSI** |
| Données après redémarrage | 78 commandes, 11 devis, 11 estimations |

Aucune erreur `ORA-`, `Traceback`, `CRITICAL`, `ERROR` ou erreur Nginx dans les logs récents.

---

## 8. État Git final

```text
Branche : audit-correction-validation-production
HEAD    : ec7d3274b15bb00c1ff972ddae8bf9b4161e74cf
Modifiés: 27
Non suivis: 12
Conflits: 0
Stash   : aucun
```

Aucun `git reset`, `git clean`, `git restore`, suppression de stash, changement de branche, commit, push, merge ou rebase n’a été effectué. Toutes les modifications locales sont conservées.

Fichiers non suivis notables :

- `sgce_backend/apps/commandes/migrations/0019_correction_oracle_nif_stat.py` ;
- `sgce_backend/apps/ia/migrations/0004_alter_estimationia_methode.py` ;
- `sgce_backend/apps/ia/management/commands/rattraper_estimations_ia.py` ;
- `sgce_backend/apps/commandes/tests_finalisation.py` ;
- `sgce_frontend/src/utils/catalogue.js` et son test ;
- les rapports de travail.

`backups/` est exclu de Git et contient des secrets (`.env`, clés privées) à ne pas diffuser.

---

## 9. Limites et réserves

1. **Pas de sauvegarde physique complète du CDB.** La base est en `NOARCHIVELOG` ; la sauvegarde est un export Data Pump du schéma `MATHA`.
2. **Restauration testée sur la même instance**, dans un schéma isolé, et non sur un second serveur physique.
3. **Tests fonctionnels via le client Django**, avec rollback transactionnel ; le rendu visuel d’un navigateur n’a pas été capturé.
4. **Devis hors catalogue** : le test a produit une estimation `HEURISTIQUE` (repli), pas `XGBOOST`.
5. **Migrations déjà appliquées avant la sauvegarde** : la sauvegarde ne permet pas de revenir à l’état antérieur à `0019` / `ia.0004`.
6. **Aucun commit** : tout le travail reste local et non commité, conformément aux consignes.

---

## 10. Décision finale

**VALIDATION FINALE : RÉUSSI.**

La sauvegarde est vérifiée et restaurable, les tests automatisés passent, le déploiement est effectif, les migrations sont à jour, les estimations IA sont cohérentes, les accès HTTP/HTTPS fonctionnent et les données persistent après redémarrage. Aucune opération destructive n’a été réalisée.
