# Rapport de correction Oracle — unicité NIF/STAT des clients

**Date :** 3 décembre 2026  
**Branche :** `audit-correction-validation-production`  
**Base réelle auditée :** Oracle AI Database 26ai Free (`MATHA@FREEPDB1`)  
**Base de test :** `TEST_MATHA`, créée par Django pour la suite de tests  
**Périmètre :** Module 12 — clients, contrainte d'unicité `(organisme, nif_stat)`.

---

## 1. Résultat

La correction est implémentée, testée sur Oracle et documentée.

| Élément | État |
|---|---|
| Cause identifiée | Contrainte unique Oracle inconditionnelle sur `(ORGANISME_ID, NIF_STAT)` |
| Solution | Index unique fonctionnel avec expressions `CASE` |
| Migration créée | `commandes.0019_correction_oracle_nif_stat` |
| Migrations historiques `0017` / `0018` | Non modifiées |
| Tests Module 12 sur Oracle | **42/42 OK** |
| Tests du module Clients sur Oracle | **86/86 OK** |
| Suite backend complète sur Oracle | **535/535 OK** |
| `manage.py check` | Aucun problème |
| `makemigrations --check --dry-run` | `No changes detected` |
| Migration appliquée à `MATHA` | **Non** — autorisation explicite toujours requise |
| Commit / push / merge | Aucun |

Les quatre échecs préexistants du Module 12 ont disparu sans affaiblir l'unicité des NIF renseignés.

---

## 2. Cause racine

La migration `0017` déclarait :

```python
models.UniqueConstraint(
    condition=models.Q(("nif_stat", ""), _negated=True),
    fields=("organisme", "nif_stat"),
    name="uniq_client_nif_par_organisme",
)
```

Oracle ne gère pas les index partiels (`supports_partial_indexes = False`). Django y ignore la condition et matérialise la contrainte comme un index unique inconditionnel :

```sql
CREATE UNIQUE INDEX "UNIQ_CLIENT_NIF_PAR_ORGANISME"
ON "CLIENTS" ("ORGANISME_ID", "NIF_STAT");
```

Contrairement à SQLite, Oracle n'ignore pas un `NULL` dans une clé composite : `(organisme, NULL)` est une clé indexée. Deux clients sans NIF dans le même organisme provoquaient donc `ORA-00001`.

La migration `0018` a rendu `nif_stat` nullable et converti les chaînes vides en `NULL`, mais a conservé la contrainte composite inconditionnelle. Le problème Oracle subsistait.

---

## 3. Solution retenue

### 3.1 Principe

La contrainte est remplacée par un **index unique fonctionnel** portant sur deux expressions :

- `CASE WHEN nif_stat IS NULL THEN NULL ELSE organisme_id END`
- `CASE WHEN nif_stat IS NULL THEN NULL ELSE nif_stat END`

Lorsque `nif_stat` est `NULL`, **les deux expressions valent `NULL`**. Oracle n'indexe pas une clé dont toutes les colonnes sont `NULL` : plusieurs clients sans NIF peuvent donc coexister dans un même organisme.

Lorsque `nif_stat` est renseigné, l'index porte réellement sur `(organisme_id, nif_stat)` : le couple reste unique par organisme, y compris si deux transactions concurrentes tentent la même création.

Aucune sentinelle artificielle, aucun NIF fictif, aucun affaiblissement de la règle d'unicité.

### 3.2 SQL généré par Django

Commande :

```powershell
.\venv\Scripts\python.exe manage.py sqlmigrate commandes 0019
```

Extrait réel :

```sql
ALTER TABLE "CLIENTS" DROP CONSTRAINT "UNIQ_CLIENT_NIF_PAR_ORGANISME";

CREATE UNIQUE INDEX "UNIQ_CLIENT_NIF_PAR_ORGANISME" ON "CLIENTS" (
  (CASE WHEN "NIF_STAT" IS NULL THEN NULL ELSE "ORGANISME_ID" END),
  (CASE WHEN "NIF_STAT" IS NULL THEN NULL ELSE "NIF_STAT" END)
);
```

L'index réellement créé sur `TEST_MATHA` a été vérifié dans le dictionnaire Oracle : type `FUNCTION-BASED NORMAL`, unicité `UNIQUE`, expressions `CASE` attendues.

### 3.3 Règles métier préservées

| Règle | Application |
|---|---|
| Plusieurs clients sans NIF dans un même organisme | Autorisé : clé d'index entièrement `NULL` |
| Deux NIF identiques dans un même organisme | Refusé par `validate()` et par l'index Oracle |
| Même NIF dans deux organismes différents | Autorisé : l'organisme fait partie de la clé |
| Valeurs vides / espaces | Normalisées en `NULL` par `normaliser_nif_stat()` et `Client.save()` |
| Modification sans changement de NIF | Autorisée : l'instance courante est exclue du contrôle de conflit |
| Modification avec changement de NIF | Contrôlée, y compris contre les autres clients de l'organisme |
| Erreurs lisibles | Messages ciblés sur `nif_stat` ; `IntegrityError` convertie en 400 |
| Contrôle backend | `ClientSerializer.validate()` + index en base, jamais le seul frontend |

Le contrôle applicatif existant reste la première ligne de défense. L'index en base couvre la course concurrente que le contrôle applicatif ne peut pas éliminer seul.

---

## 4. Fichiers modifiés

### 4.1 Code

- `sgce_backend/apps/commandes/models.py`
  - `Client.Meta.constraints` utilise désormais les deux expressions `CASE` ;
  - commentaire mis à jour pour expliquer le comportement Oracle.
- `sgce_backend/apps/commandes/serializers.py`
  - commentaires alignés sur l'index fonctionnel ;
  - validation et conversion `IntegrityError` conservées.
- `sgce_backend/core/settings.py`
  - `SILENCED_SYSTEM_CHECKS = ['models.W036']` supprimé : il n'y a plus de contrainte conditionnelle à masquer.

### 4.2 Tests

- `sgce_backend/apps/commandes/tests_module12.py`
  - nouveaux cas API et ORM décrits en section 6.

### 4.3 Migration

- `sgce_backend/apps/commandes/migrations/0019_correction_oracle_nif_stat.py`
  - contient les deux opérations de schéma ;
  - contient un garde-fou de réversibilité.

### 4.4 Non modifiés

- `0017_remove_client_uniq_client_nif_par_organisme_and_more.py`
- `0018_nif_stat_null_portability.py`

Ces migrations historiques restent intactes.

---

## 5. Migration `0019`

### 5.1 Opérations

1. suppression de l'ancienne contrainte `uniq_client_nif_par_organisme` ;
2. création de l'index unique fonctionnel du même nom ;
3. opération `RunPython` sans effet en avant, utilisée uniquement au retour arrière.

La migration est autonome et dépend uniquement de `0018_nif_stat_null_portability`.

### 5.2 Réversibilité

Le retour arrière recrée l'ancienne contrainte `(organisme, nif_stat)`. Cette contrainte ne peut pas représenter plusieurs clients sans NIF dans un même organisme.

Un garde-fou s'exécute **avant** toute modification de schéma lors du retour arrière :

- il compte les clients sans NIF (ou avec valeur vide) par organisme ;
- s'il en trouve plusieurs dans un même organisme, il lève une `RuntimeError` explicite ;
- aucun client n'est supprimé ni modifié automatiquement ;
- l'index fonctionnel n'est pas supprimé si le retour arrière ne peut pas aboutir.

Message réellement obtenu :

```text
RuntimeError: Retour arrière impossible : plusieurs clients sans NIF/STAT
existent dans un même organisme et l'ancienne contrainte (organisme, nif_stat)
les refuserait. Clients concernés : organisme 1 (2 clients). Aucune donnée n'a
été supprimée ; traitez ces clients avant de revenir à la migration 0018.
```

La réversibilité a ensuite été vérifiée sur une base SQLite temporaire, sans aucun impact sur Oracle :

1. retour arrière refusé avec deux clients sans NIF ;
2. suppression de ces deux clients **dans la base temporaire uniquement** ;
3. retour arrière vers `0018` : **OK** ;
4. réapplication de `0019` : **OK**.

Cette vérification SQLite ne sert qu'à valider le mécanisme de migration et le garde-fou. La compatibilité Oracle de la correction est validée séparément par les tests exécutés sur `TEST_MATHA`.

### 5.3 Impact et application

La migration n'a **pas** été appliquée à la base réelle `MATHA`.

État constaté en lecture seule le 3 décembre 2026 :

| Contrôle | Valeur |
|---|---|
| Première migration `commandes` appliquée | `0018_nif_stat_null_portability` |
| `0019` dans `DJANGO_MIGRATIONS` (MATHA) | Absente |
| Contrainte actuelle sur `MATHA` | `UNIQ_CLIENT_NIF_PAR_ORGANISME`, type `U`, colonnes `(ORGANISME_ID, NIF_STAT)` |
| Index actuel sur `MATHA` | `NORMAL`, `UNIQUE` |
| Index sur `TEST_MATHA` | `FUNCTION-BASED NORMAL`, expressions `CASE` |
| Clients dans `MATHA` | 2 |
| Clients sans NIF | 0 |
| Doublons de NIF renseigné par organisme | 0 |
| Chaînes vides stockées | 0 |

Les données actuelles ne bloqueraient donc pas la migration. Son application reste néanmoins subordonnée à une sauvegarde récente, vérifiée et à une autorisation explicite.

---

## 6. Tests ajoutés ou complétés

### 6.1 API (`ClientApiTests`)

| Test | Vérification |
|---|---|
| `test_nif_differents_meme_organisme_autorises` | Deux NIF différents dans le même organisme : 201 + 201 |
| `test_valeurs_vides_api_deviennent_null` | `""`, `"   "` et absence de champ : 201 et `nif_stat = null` |
| `test_modification_avec_changement_nif_normalise` | `" nouveau-7 "` devient `"NOUVEAU-7"` |
| `test_doublon_nif_refuse_en_modification` | PATCH vers un NIF existant : 400, valeur inchangée |
| `test_modification_sans_changement_nif_ignore_le_propre_conflit` | PATCH du même NIF normalisé : 200 |

Les tests existants restent actifs :

- `test_plusieurs_clients_sans_nif_meme_organisme` ;
- `test_doublon_nif_dans_meme_organisme_refuse` ;
- `test_meme_nif_dans_autre_organisme_autorise` ;
- `test_modification_client`.

### 6.2 ORM et base (`ContraintesNifClientTests`)

| Test | Vérification |
|---|---|
| `test_nif_differents_directs_acceptes_meme_organisme` | Deux créations directes avec NIF différents |
| `test_nif_renseigne_reste_unique_apres_normalisation` | `" abc 1 "` puis `"ABC 1"` : `IntegrityError` |
| `test_modification_directe_du_nif_ne_contourne_pas_l_index` | `save()` avec NIF en conflit : `IntegrityError` |
| `test_valeurs_vides_directes_deviennent_null` | Deux valeurs vides dans le même organisme : acceptées, stockées `NULL` |
| `test_retour_arriere_0019_refuse_si_plusieurs_clients_sans_nif` | Le garde-fou de reverse lève l'erreur attendue |

### 6.3 Concurrence

Aucun test multi-thread n'a été ajouté : les connexions Oracle de test et le nettoyage transactionnel rendraient ce test fragile. La protection concurrente est néanmoins assurée par l'index unique fonctionnel lui-même, et vérifiée par les tests qui provoquent réellement une `IntegrityError` en base sur un doublon de NIF renseigné.

---

## 7. Résultats réels des tests

### 7.1 Tests Module 12 sur Oracle

```powershell
.\venv\Scripts\python.exe manage.py test apps.commandes.tests_module12 --keepdb -v 1
```

```text
Ran 42 tests in 13.882s
OK
```

### 7.2 Tests du module Clients sur Oracle

Commande :

```powershell
.\venv\Scripts\python.exe manage.py test `
  apps.commandes.tests_module11 `
  apps.commandes.tests_module12 `
  apps.commandes.tests.OrganismesClientsApiTests `
  apps.commandes.tests.OrganismeNifStatApiTests `
  --keepdb -v 1
```

```text
Ran 86 tests in 35.216s
OK
```

### 7.3 Suite backend complète sur Oracle

```powershell
.\venv\Scripts\python.exe manage.py test --keepdb -v 1
```

```text
Ran 535 tests in 710.722s
OK
Preserving test database for alias 'default'...
Found 535 test(s).
System check identified no issues (0 silenced).
```

La suite est entièrement verte : les quatre échecs antérieurs du Module 12 sont corrigés, sans régression sur les autres modules.

### 7.4 Contrôles Django

```powershell
.\venv\Scripts\python.exe manage.py check
```

```text
System check identified no issues (0 silenced).
```

```powershell
.\venv\Scripts\python.exe manage.py makemigrations --check --dry-run
```

```text
No changes detected
```

### 7.5 Vérification complémentaire SQLite

```powershell
.\venv\Scripts\python.exe manage.py test apps.commandes.tests_module12 `
  --settings=core.settings_test -v 1
```

```text
Ran 42 tests in 1.203s
OK
```

Cette exécution vérifie la portabilité de la migration sur SQLite. Elle ne remplace pas la validation Oracle, réalisée ci-dessus sur `TEST_MATHA`.

---

## 8. État Git et données

- Branche : `audit-correction-validation-production`.
- Aucun commit, push, merge, rebase, reset, restore ni clean.
- Aucune migration appliquée à `MATHA`.
- Aucune donnée métier supprimée ou modifiée sur Oracle.
- Les seules suppressions de données ont eu lieu dans une base SQLite temporaire créée pour tester le retour arrière de la migration.
- Les rapports et changements de la finalisation précédente sont conservés.

Nouveaux fichiers de cette correction :

- `sgce_backend/apps/commandes/migrations/0019_correction_oracle_nif_stat.py`
- `RAPPORT_CORRECTION_ORACLE_NIF_STAT.md`

Fichiers de code modifiés pour cette correction :

- `sgce_backend/apps/commandes/models.py`
- `sgce_backend/apps/commandes/serializers.py`
- `sgce_backend/apps/commandes/tests_module12.py`
- `sgce_backend/core/settings.py`

---

## 9. Limites et points d'attention

1. **La migration n'est pas appliquée à `MATHA`.** Elle doit d'abord être validée par le responsable de la base, avec sauvegarde et restauration testées.
2. **Le retour arrière est volontairement bloqué** si plusieurs clients sans NIF existent dans un même organisme. C'est une limite intrinsèque de l'ancienne contrainte, pas un défaut de la nouvelle.
3. **Oracle observé :** `Oracle AI Database 26ai Free Release 23.26.0.0.0`. Le comportement des index fonctionnels et des clés entièrement `NULL` est celui attendu pour la famille 23ai/26ai.
4. **Aucun test de charge** ni simulation de concurrence multi-thread n'a été exécuté ; la garantie concurrente repose sur l'index unique en base.
5. **`SILENCED_SYSTEM_CHECKS`** ne masque plus `models.W036` : une future contrainte conditionnelle sera de nouveau signalée par Django.

---

## 10. Conclusion

La correction est durable et conforme aux règles métier :

- plusieurs clients sans NIF peuvent appartenir au même organisme ;
- un NIF renseigné reste unique dans son organisme ;
- un même NIF reste autorisé dans deux organismes différents ;
- les valeurs vides et les espaces sont normalisés en `NULL` ;
- la création et la modification sont contrôlées côté backend ;
- les erreurs restent lisibles ;
- la concurrence est couverte par un index unique fonctionnel réellement compatible Oracle.

Les tests Oracle sont entièrement verts. La migration `0019` est prête mais n'a pas été appliquée à la base réelle ; son application nécessite une sauvegarde vérifiée et une autorisation explicite.
