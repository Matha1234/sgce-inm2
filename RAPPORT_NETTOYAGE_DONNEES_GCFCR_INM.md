# Rapport de nettoyage des données GCFCR-INM

**Date :** 1-3 décembre 2026  
**Base auditée :** Oracle AI Database 26ai Free, `MATHA@FREEPDB1`  
**Branche :** `audit-correction-validation-production`  
**Référence :** `RAPPORT_AUDIT_DONNEES_DEMONSTRATION.md`

---

## 1. Résultat en une phrase

**Aucune donnée n'a été supprimée.** Le nettoyage reste volontairement bloqué : aucune sauvegarde Oracle récente, exportée et testée en restauration n'est disponible. Les catégories A/B/C de l'audit sont conservées en l'état, et les données nouvelles apparues depuis l'audit sont conservées par défaut.

---

## 2. Méthode

L'audit a été réalisé en **lecture seule** sur les 39 tables du schéma `MATHA` :

- comptage de toutes les tables ;
- recherche des marqueurs de démonstration (`est_fictif`, préfixe `FIC-`, noms `Test`, `TEST_`, `Demo`, `Exemple`, `Sample`, `fictif`, `essai`, `tmp`, `dummy`, `fake`, `lorem`, `ipsum`) ;
- examen des dépendances et des contraintes `PROTECT` / `CASCADE` ;
- classification en trois catégories :
  - **A** : supprimable après validation et sauvegarde ;
  - **B** : à examiner avant toute suppression, conservé par défaut ;
  - **C** : à conserver impérativement.

Aucune commande `DELETE`, `TRUNCATE`, `DROP`, réinitialisation ou suppression en cascade n'a été exécutée.

---

## 3. Classification issue de l'audit

| Catégorie | Enregistrements | Part | Décision |
|---|---:|---:|---|
| **A — démonstration supprimable sous conditions** | **65** | 13,5 % | Attendre sauvegarde vérifiée + autorisation |
| **B — à examiner** | **105** | 21,7 % | Conserver par défaut |
| **C — à conserver impérativement** | **313** | 64,8 % | Ne pas toucher |
| **Total** | **483** | 100 % | 39 tables |

### 3.1 Catégorie A (65)

| Élément | Table | ID / volume | Motif |
|---|---|---|---|
| Commandes fictives | `COMMANDES` | **88 à 147** (60) | `est_fictif=True`, numéros `FIC-*`, aucune dépendance métier |
| Organisme placeholder | `ORGANISMES_CLIENTS` | **41** | Nom `a`, aucun client, aucune commande |
| Messages de test | `MESSAGES_INTERNES` | **42, 81** | Contenus `z dsds`, `a` |
| Notifications de test | `NOTIFICATIONS` | **322, 324** | Test de seuil `TEST_SEUIL_PAPIER` |

Les 60 commandes fictives sont toutes rattachées à l'organisme 21 (`Ministère du traveaux`), qui est conservé. Elles n'ont ni devis, ni dossier, ni facture, ni mouvement de stock, ni contrôle, ni estimation IA.

### 3.2 Catégorie B (105)

Les **17 commandes non fictives** suivantes sont conservées par défaut :

`1, 148, 149, 150, 151, 261, 282, 303, 321, 341, 361, 381, 401, 421, 441, 461, 481`

Sont également classés B et conservés avec leurs chaînes :

- devis 304, 321, 341 (prix de revient nul), 361 et 381 (sans lignes), 401, 422, 441, 461 ;
- options, lignes de devis, détails matière et opération ;
- dossiers, étapes, mouvements de stock, factures, estimations IA et contrôles liés ;
- produits `b` et `Registre de renseignement`, composants `c` et `s`, postes `b`, `C`, `E`, `Offset SPA` (doublon 61/62) ;
- articles `Papier test A4`, `Encre noir`, `TEST_SEUIL_PAPIER` et mouvement 121 ;
- client `Matha`.

Aucun de ces éléments n'a été supprimé.

### 3.3 Catégorie C (313)

Sont conservés :

- utilisateurs 1, 21, 22, 23, 161 et leurs rôles/permissions ;
- 144 permissions, 35 content types, 61 migrations (à l'audit) et 5 sessions ;
- séquences métier `DOS-2026`, `DEF-2026`, `PRO-2026`, `CMD-2026` ;
- ateliers SPA/SPB ;
- organismes 1, 21, 61 ;
- client 1 (`Rabe`) ;
- articles 1 et 81 ;
- familles, produits, composants, postes et lignes de catalogue de référence ;
- historique des valeurs du catalogue ;
- notifications métier et autres données de référence.

---

## 4. Contrôle de l'état courant (3 décembre 2026)

Un recomptage en lecture seule a été effectué après l'audit. Il montre que la base a évolué depuis le snapshot du 1er décembre, **sans aucune écriture de cette passe** :

| Table | Audit | Actuel | Écart |
|---|---:|---:|---:|
| `COMMANDES` | 77 | **78** | +1 (commande 501 `CMD-2026-0017`) |
| `ORGANISMES_CLIENTS` | 4 | **3** | −1 (organisme 41 absent) |
| `DEVIS` | 9 | **10** | +1 |
| `DOSSIERS_FABRICATION` | 10 | **11** | +1 |
| `FACTURES` | 4 | **6** | +2 |
| `FACTURES_ENCAISSEMENTS` | 0 | **2** | +2 |
| `ETAPES_PRODUCTION` | 5 | **7** | +2 |
| `MOUVEMENTS_STOCK` | 15 | **17** | +2 |
| `NOTIFICATIONS` | 30 | **48** | +18 |
| `LIGNES_DEVIS` | 9 | **11** | +2 |
| `LIGNES_MATIERE_DEVIS` | 6 | **8** | +2 |
| `LIGNES_OPERATION_DEVIS` | 5 | **7** | +2 |
| `OPTIONS_DEVIS` | 3 | **4** | +1 |
| `DJANGO_MIGRATIONS` | 61 | **62** | +1 |
| **Total** | **483** | **519** | **+36** |

Observations :

- la commande **501** (`CMD-2026-0017`) a été créée le **2 décembre 2026 à 07:12** ; son devis 481 a été validé à 07:23 ; elle possède un dossier et des mouvements/factures associés. C'est une **donnée métier récente à conserver** ;
- l'**organisme 41** n'est plus présent. Cette passe ne l'a pas supprimé ; son absence est constatée lors du contrôle du 3 décembre et doit être confirmée auprès du responsable de la base ;
- la migration `commandes.0018_nif_stat_null_portability` est enregistrée comme appliquée le **2 décembre 2026 à 06:20**, avant les tests de cette passe. Aucune migration n'a été créée ni appliquée pendant cette passe ;
- les 60 commandes fictives, les messages 42/81 et les notifications 322/324 sont toujours présents.

En conséquence, le décompte A/B/C de l'audit reste la **référence historique**, mais un **nouvel audit est nécessaire** avant toute suppression : les 36 enregistrements nouveaux doivent être classés (par défaut en C/B, donc conservés) et l'absence de l'organisme 41 doit être expliquée.

---

## 5. Sauvegarde Oracle : point bloquant

| Élément | État |
|---|---|
| Export Data Pump `.dmp` récent | **Aucun trouvé** |
| Répertoire `D:\Sauvegardes\Oracle` | **Absent** (lecteur `D:` inexistant) |
| Objet Oracle `DIRECTORY DP_SGCE` | **Absent** ; seul `DATA_PUMP_DIR` existe |
| Variable `SGCE_ORACLE_PASSWORD` | **Non définie** |
| Sauvegarde à froid `C:\Sauvegarde_Oracle_froid` | Présente (4,84 Go, 11-12 octobre 2026) |
| Fraîcheur | **Antérieure** aux données du 30 novembre et du 2 décembre 2026 |
| Restauration testée | **Non** |

**Conclusion : la condition préalable à toute suppression n'est pas remplie.** Une sauvegarde à froid ancienne et non testée ne permet pas de restaurer les données perdues depuis octobre. Le nettoyage ne doit pas commencer.

---

## 6. Opérations réellement effectuées

| Type d'opération | Nombre |
|---|---:|
| `DELETE` sur données métier | **0** |
| `TRUNCATE` | **0** |
| `DROP` / suppression de schéma | **0** |
| Suppression en cascade | **0** |
| Réinitialisation / flush | **0** |
| Migration créée ou appliquée pendant cette passe | **0** |
| Requêtes de contrôle | lectures seules (`SELECT`, comptages) |

Les fichiers de code et de tests ont été modifiés, mais **aucune ligne de données métier n'a été supprimée**.

---

## 7. Procédure recommandée avant toute suppression future

1. Créer ou désigner un répertoire de sauvegarde accessible à Oracle.
2. Créer l'objet `DIRECTORY` nécessaire (ou utiliser `DATA_PUMP_DIR`).
3. Définir `SGCE_ORACLE_PASSWORD` dans la session.
4. Exécuter un export Data Pump complet du schéma `MATHA`.
5. Vérifier l'existence, la taille et l'absence d'erreur du `.dmp` et du `.log`.
6. **Tester la restauration** sur une base ou un schéma de recette.
7. Exporter en CSV les ID de la catégorie A, et ceux de la catégorie B qui seraient validés.
8. Refaire l'audit de l'état courant (519 lignes, commande 501, organisme 41).
9. Obtenir une validation métier nominative et une autorisation écrite.
10. Supprimer **enfant par enfant**, par IDs explicites, dans une transaction, sans `TRUNCATE` ni cascade non maîtrisée.

Pour la catégorie A, l'ordre indicatif reste :

1. notifications 322/324 ;
2. messages 42/81 ;
3. commandes fictives 88 à 147 ;
4. organisme 41 s'il est confirmé comme placeholder (déjà absent au dernier contrôle).

Les mouvements de stock ne doivent jamais être supprimés : le journal est append-only, un mouvement inverse doit être utilisé.

---

## 8. Décision attendue

- [ ] Confirmer l'origine de la suppression de l'organisme 41.
- [ ] Classer la commande 501 et les 36 enregistrements nouveaux (conservation par défaut recommandée).
- [ ] Fournir une sauvegarde Data Pump récente et une restauration testée.
- [ ] Autoriser explicitement, ou non, la suppression des 60 commandes fictives et des éléments A restants.
- [ ] Valider individuellement les éléments de catégorie B que vous souhaitez retirer.

Tant que ces points ne sont pas tranchés, **aucune suppression ne sera exécutée**.
