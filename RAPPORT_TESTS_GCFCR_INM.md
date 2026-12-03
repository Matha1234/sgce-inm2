# Rapport de tests GCFCR-INM

**Date :** 2-3 décembre 2026  
**Branche :** `audit-correction-validation-production`  
**HEAD :** `ec7d327 Description du module`  
**Base de test :** Oracle AI Database 26ai Free (`TEST_MATHA`, base de test dédiée)  
**Base réelle :** `MATHA@FREEPDB1` — non modifiée par les tests

---

## 1. Synthèse

| Contrôle | Résultat |
|---|---|
| Tests backend ciblés finalisation | **14/14 OK** |
| Tests frontend | **52/52 OK** |
| Suite backend complète | **526 tests : 522 OK, 4 échecs préexistants** |
| `manage.py check` | **Aucun problème** |
| `makemigrations --check --dry-run` | **`No changes detected`** |
| `npm run lint` | **Succès**, aucune sortie |
| `npm run build` | **Build Vite réussi** |
| Scan des traductions visibles | **0 référence restante**, 189 valeurs nettoyées |

Les 4 échecs de la suite complète sont limités au Module 12 (NIF/STAT des clients), se reproduisent sur une base de test fraîche et ne sont pas causés par les modifications de cette finalisation.

---

## 2. Tests backend ciblés

### 2.1 Commande

```powershell
.\venv\Scripts\python.exe manage.py test apps.commandes.tests_finalisation --keepdb -v 1
```

### 2.2 Résultat

```text
Ran 14 tests in 167.484s
OK
Found 14 test(s).
```

### 2.3 Couverture

**Sélection des composants (5 tests)**

1. sélection d'un seul composant : chiffrage et durée limités à ce composant ;
2. sélection de plusieurs composants : somme des lignes et des temps ;
3. composant étranger au produit : refus 400 ;
4. sélection mixte avec un composant étranger : refus 400 ;
5. changement de sélection : régénération des lignes sans doublon.

**Durée de production (5 tests)**

6. durée calculée par le serveur pour un devis catalogue ;
7. durée manuelle incohérente refusée ;
8. durée manuelle exactement égale au calcul acceptée ;
9. durée hors catalogue toujours manuelle ;
10. durée hors catalogue inférieure à 1 jour refusée.

**Estimation IA (4 tests)**

11. devis catalogue sans estimation : état `estimation_ia = null` explicite ;
12. devis catalogue avec estimation : résumé complet exposé ;
13. liste des estimations filtrée par `?commande=<id>` ;
14. liste vide pour une commande sans estimation.

Fichier : `sgce_backend/apps/commandes/tests_finalisation.py`.

---

## 3. Tests frontend

### 3.1 Commande

```powershell
npm.cmd test
```

### 3.2 Résultat

```text
tests 52
suites 0
pass 52
fail 0
cancelled 0
skipped 0
todo 0
duration_ms 4241.7976
```

### 3.3 Répartition

- 46 tests existants (permissions, paiements, erreurs API, dates) ;
- 5 tests du helper de préremplissage des opérations du catalogue
  (`src/utils/catalogue.test.js`) ;
- 1 test statique d'absence de références `RGx` / `UC-x` / `Module x`
  dans les traductions visibles FR/EN/MG (`src/i18n/dictionnaire.test.js`).

---

## 4. Suite backend complète

### 4.1 Commande

```powershell
.\venv\Scripts\python.exe manage.py test --keepdb -v 1
```

### 4.2 Résultat global

```text
Ran 526 tests in 679.183s
FAILED (failures=1, errors=3)
```

Soit **522 tests réussis** et **4 échecs**.

### 4.3 Les quatre échecs

Tous appartiennent à `apps.commandes.tests_module12` :

| Test | Type | Symptôme |
|---|---|---|
| `ClientApiTests.test_liste_filtree_par_organisme` | ERROR | Création de clients sans NIF : `ORA-00001` |
| `ClientApiTests.test_plusieurs_clients_sans_nif_meme_organisme` | FAIL | Deuxième création renvoie 400 au lieu de 201 |
| `ContraintesNifClientTests.test_valeurs_vides_directes_deviennent_null` | ERROR | Création directe de deux clients `NULL` : `ORA-00001` |
| `OrganismeNombreClientsTests.test_organisme_expose_nombre_clients` | ERROR | Création de clients sans NIF : `ORA-00001` |

### 4.4 Reproduction sur base fraîche

Pour écarter un effet du cache `--keepdb`, les tests du Module 12 ont été relancés sans `--keepdb` :

```powershell
.\venv\Scripts\python.exe manage.py test apps.commandes.tests_module12 --noinput -v 1
```

```text
Ran 33 tests in 34.286s
FAILED (failures=1, errors=3)
Destroying test database for alias 'default'...
```

Les mêmes 4 échecs se reproduisent. Ils ne sont donc pas liés au cache de base de test.

### 4.5 Cause racine

La contrainte Oracle `UNIQ_CLIENT_NIF_PAR_ORGANISME` est matérialisée par un index unique sur :

```text
(ORGANISME_ID, NIF_STAT)
```

Vérifications effectuées :

- `ALL_CONSTRAINTS` : contrainte `UNIQUE` présente ;
- `ALL_IND_COLUMNS` : colonnes `ORGANISME_ID` puis `NIF_STAT` ;
- DDL de l'index : `CREATE UNIQUE INDEX ... ON "CLIENTS" ("ORGANISME_ID", "NIF_STAT")` ;
- backend Django Oracle : `supports_partial_indexes = False`.

La migration `0017` déclare une contrainte conditionnelle (`nif_stat != ''`), mais **Oracle ne gère pas les index partiels** : la condition est ignorée et l'index devient inconditionnel. Oracle considère ici la clé `(organisme, NULL)` comme une valeur à part entière ; deux clients sans NIF dans le même organisme entrent donc en collision (`ORA-00001`).

Le commentaire du modèle `Client` qui indique que les `NULL` restent libres sur Oracle est inexact pour un index composite.

### 4.6 Classification

Ces échecs sont :

- **préexistants** : le modèle `Client`, sa contrainte et les tests du Module 12 ne font pas partie des fichiers modifiés pour cette finalisation ;
- **indépendants** des fonctionnalités catalogue, devis, composants, durée et IA ;
- **environnementaux** au sens où ils dépendent du comportement Oracle des index uniques composites.

Ils ne bloquent pas la recette des fonctionnalités finalisées, mais la suite complète n'est pas verte.

### 4.7 Correction recommandée (non appliquée)

Ouvrir un ticket dédié Module 12 et corriger avec une migration testée sur copie :

- option robuste : index unique fonctionnel Oracle qui renvoie `NULL` sur les deux expressions lorsque `NIF_STAT` est `NULL`, par exemple :

  ```sql
  CREATE UNIQUE INDEX uniq_client_nif_par_organisme
  ON clients (
    CASE WHEN nif_stat IS NULL THEN NULL ELSE organisme_id END,
    CASE WHEN nif_stat IS NULL THEN NULL ELSE nif_stat END
  );
  ```

  Une clé entièrement `NULL` est alors acceptée plusieurs fois, tandis que les NIF renseignés restent uniques par organisme ;

- alternative : stratégie de sentinelle applicative, avec contrôle de concurrence ;

- dans tous les cas : sauvegarde vérifiée, test sur base de recette, autorisation explicite avant application à la base réelle.

**Aucune migration corrective n'a été créée ni appliquée dans cette passe.**

---

## 5. Contrôles Django

### 5.1 `manage.py check`

```powershell
.\venv\Scripts\python.exe manage.py check
```

```text
System check identified no issues (0 silenced).
```

### 5.2 `makemigrations --check --dry-run`

```powershell
.\venv\Scripts\python.exe manage.py makemigrations --check --dry-run
```

```text
No changes detected
```

Aucune migration n'est nécessaire pour les modifications apportées.

---

## 6. Lint et build frontend

### 6.1 Lint

```powershell
npm.cmd run lint
```

```text
> sgcfc_frontend@0.0.0 lint
> oxlint
```

Code de sortie 0, aucune anomalie signalée.

### 6.2 Build

```powershell
npm.cmd run build
```

Build Vite réussi. Les chunks principaux et les pages ont été générés sans erreur, notamment :

- `CommandeDetailContent-*.js` ;
- `EstimationsListPage-*.js` ;
- `CataloguePage-*.js` ;
- `DevisDetailPage-*.js`.

---

## 7. Scan des traductions

Le script de nettoyage a été exécuté sur `sgce_frontend/src/i18n/dictionnaire.js` :

- **189 valeurs** modifiées ;
- **0 référence restante** (`RGx`, `UC-x`, `Module x`) ;
- **0 anomalie** de parenthèse, séparateur ou double espace ;
- CRLF et UTF-8 conservés (5 300 lignes).

Le test statique `dictionnaire.test.js` vérifie les trois langues et passe.

Un scan séparé des fichiers `.js` / `.jsx`, hors commentaires, ne trouve plus de référence visible. Les occurrences restantes sont des identifiants internes (`bandeRG36`, `decrireBandeRG36`) ou des données de test dans `utils/erreursApi.test.js`.

---

## 8. Limites de la campagne

- Les tests backend utilisent la base de test Oracle `TEST_MATHA`, créée et détruite par Django ; la base réelle `MATHA` n'est pas utilisée par la suite de tests.
- La suite complète a été exécutée avec `--keepdb` ; les 4 échecs du Module 12 ont été confirmés sur une base fraîche sans `--keepdb`.
- Aucune migration n'a été appliquée à la base réelle pendant cette passe.
- Aucun test de charge, de performance ou de restauration Oracle n'a été exécuté.
- Le nettoyage des données n'a pas été testé puisqu'il n'a pas été exécuté (sauvegarde non vérifiée).

---

## 9. Conclusion

Les 14 tests ciblés de finalisation et les 52 tests frontend passent. Les contrôles Django, le lint et le build passent. La suite backend complète compte 522 réussites sur 526 ; les 4 échecs sont des anomalies préexistantes du Module 12 liées au comportement Oracle des index uniques composites, documentées avec leur cause et une piste de correction. Aucun test n'a été déclaré réussi sans exécution réelle.
