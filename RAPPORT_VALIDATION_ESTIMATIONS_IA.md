# Rapport de validation des estimations IA — GCFCR-INM

**Date :** 3 décembre 2026
**Environnement :** déploiement réel sur `MATHA` (Oracle AI Database 26ai Free, `FREEPDB1`)
**Objet :** valider les méthodes d’estimation `CATALOGUE`, `HEURISTIQUE` et `XGBOOST`, le rattrapage et l’affichage de la page Estimations.

---

## 1. Synthèse

| Contrôle | Statut |
|---|---|
| Migrations `commandes.0019` et `ia.0004` appliquées | **RÉUSSI** |
| Six devis historiques avec estimation `CATALOGUE` | **RÉUSSI** |
| Prix prédit identique au prix de revient | **RÉUSSI** |
| Durée prédite identique à la durée de production | **RÉUSSI** |
| Aucun devis sans estimation | **RÉUSSI** |
| Aucun doublon d’estimation par devis | **RÉUSSI** |
| Rattrapage idempotent | **RÉUSSI** |
| Création d’un devis catalogue avec estimation `CATALOGUE` | **RÉUSSI** |
| Mise à jour de l’estimation après modification des composants | **RÉUSSI** |
| Création d’un devis hors catalogue avec estimation | **RÉUSSI** |
| Filtres de la page Estimations | **RÉUSSI** |
| Permissions de la page Estimations | **RÉUSSI** |
| Absence de données de test persistantes | **RÉUSSI** |

**Conclusion :** la chaîne d’estimation IA est cohérente en base et via l’API. Les devis catalogue enregistrent le calcul déterministe avec la méthode `CATALOGUE` ; les devis hors catalogue conservent une estimation `XGBOOST` ou `HEURISTIQUE`.

---

## 2. État de la base

| Élément | Valeur |
|---|---|
| Commandes | 78 |
| Devis | 11 |
| Estimations IA | 11 |
| Devis sans estimation | 0 |
| Doublons d’estimation par devis | 0 |

Répartition des méthodes :

```text
CATALOGUE   6
HEURISTIQUE 3
XGBOOST     2
```

---

## 3. Six devis historiques

| Devis | Commande | Prix de revient | Prix prédit | Durée production | Durée prédite | Méthode | Version |
|---|---|---|---|---|---|---|---|
| 401 | CMD-2026-0012 | 6 150 000,00 | 6 150 000,00 | 3 | 3 | CATALOGUE | catalogue-v1 |
| 422 | CMD-2026-0014 | 1 375,00 | 1 375,00 | 1 | 1 | CATALOGUE | catalogue-v1 |
| 441 | CMD-2026-0015 | 13 420 762,00 | 13 420 762,00 | 1 | 1 | CATALOGUE | catalogue-v1 |
| 461 | CMD-2026-0016 | 17 102 262,00 | 17 102 262,00 | 2 | 2 | CATALOGUE | catalogue-v1 |
| 481 | CMD-2026-0017 | 1 257 662,00 | 1 257 662,00 | 3 | 3 | CATALOGUE | catalogue-v1 |
| 501 | CMD-2026-0013 | 4 602 250,00 | 4 602 250,00 | 94 | 94 | CATALOGUE | catalogue-v1 |

Pour chacun des six devis, `prix_predit == prix_revient` et `duree_predite == duree_production`. Aucun doublon n’a été détecté.

---

## 4. Rattrapage

### 4.1 Diagnostic

```text
0 devis sans estimation IA (DIAGNOSTIC - aucune ecriture).

Bilan : 0 devis sans estimation, 0 creee(s), 0 ignore(s).
```

### 4.2 Exécution au démarrage

L’entrypoint exécute `rattraper_estimations_ia --appliquer` à chaque démarrage :

```text
0 devis sans estimation IA (RATTRAPAGE).

Bilan : 0 devis sans estimation, 0 creee(s), 0 ignore(s).
```

Le rattrapage est donc **idempotent** : il ne crée rien lorsque toutes les estimations existent.

---

## 5. Tests fonctionnels

Les tests ont été exécutés dans le conteneur backend avec le client de test Django, authentifié par utilisateur réel, puis **annulés par rollback**. Aucune donnée de test n’est restée dans `MATHA`.

Résultat :

```text
PASS | produit de test a deux composants chiffrables | [101, 102]
PASS | consultation commande existante | 200
PASS | creation devis catalogue | 201
PASS | estimation CATALOGUE creee et alignee | CATALOGUE 12960237.00 / 12960237.00
PASS | modification des composants du devis catalogue | 200
PASS | estimation recalculee apres modification | 12500012.00 < 12960237.00
PASS | creation devis hors catalogue | 201
PASS | estimation hors catalogue XGBOOST/HEURISTIQUE | HEURISTIQUE 200.00
PASS | filtre estimations par commande | 200 n=1
PASS | filtre estimations par methode CATALOGUE | 200 n=1
PASS | filtre methode HEURISTIQUE exclut le catalogue | 200 n=0
PASS | magasinier refuse sur creation de devis | 403
PASS | magasinier interdit sur la page estimations (comme prevu) | 403
PASS | agent SDO autorise sur la page estimations | 200
PASS | second devis sur meme commande refuse | 400
PASS | aucune donnee de test persistante | commandes_test=[529, 530, 531]
RESULTAT: 16/16 controles reussis
```

### 5.1 Devis catalogue

- Le devis est créé avec un produit du catalogue et une sélection de composants.
- Le serveur calcule `prix_revient` et `duree_production`.
- Une estimation `CATALOGUE` est créée avec `version_modele = catalogue-v1`.
- `prix_predit` et `duree_predite` sont strictement égaux aux valeurs du devis.

### 5.2 Modification des composants

- Un `PATCH` sur la sélection des composants recalcule le devis.
- L’estimation existante est mise à jour, sans doublon.
- La méthode reste `CATALOGUE` et les valeurs restent alignées.

### 5.3 Devis hors catalogue

- Le devis est créé sans `produit_catalogue`, avec `prix_revient` et `duree_production` saisis.
- Une estimation est créée avec la méthode `HEURISTIQUE` dans ce test.
- Le modèle XGBoost n’a pas été retenu ici : le service est retombé sur l’heuristique, ce qui est le comportement de repli prévu lorsque le modèle entraîné n’est pas disponible ou n’est pas suffisamment fiable. La méthode `XGBOOST` reste utilisée lorsque le modèle est chargé.

### 5.4 Filtres de la page Estimations

- `?commande=<id>` retourne uniquement l’estimation de la commande.
- `?commande=<id>&methode=CATALOGUE` retourne l’estimation catalogue.
- `?commande=<id>&methode=HEURISTIQUE` retourne 0 ligne pour un devis catalogue.

### 5.5 Permissions

- Un magasinier ne peut pas créer de devis : `403`.
- Un magasinier ne peut pas consulter la page Estimations : `403`, conformément à la permission `IsAgentSDO`.
- Un Agent SDO peut consulter la page Estimations : `200`.
- Un second devis sur la même commande est refusé : `400` (relation `OneToOne`).

---

## 6. Absence de données de test

Après le rollback :

```text
COMMANDES 78
DEVIS 11
ESTIMATIONS 11
SANS_EST 0
TEST_RESIDUELS 0
METHODES [('CATALOGUE',), ('HEURISTIQUE',), ('XGBOOST',)]
```

Les identifiants de commandes de test `529`, `530`, `531` n’existent plus. La base est revenue exactement à son état initial.

---

## 7. Limites

1. Le test hors catalogue a produit une estimation `HEURISTIQUE` et non `XGBOOST` : le repli est normal, mais il ne prouve pas l’exécution du modèle XGBoost sur ce jeu de données.
2. Les tests fonctionnels utilisent le client Django en processus, pas un navigateur. Le rendu visuel exact de la page Estimations n’a pas été capturé.
3. Les tests ont été annulés par rollback : ils ne laissent aucune trace exploitable pour un audit ultérieur en base, mais les journaux d’audit applicatifs ont bien enregistré les appels.

---

## 8. Décision

**Validation des estimations IA : RÉUSSI (16/16 contrôles).**

Les six devis historiques sont alignés en `CATALOGUE`, le rattrapage est idempotent, les créations et modifications de devis mettent correctement à jour l’estimation, et la page Estimations applique les filtres et permissions attendus.
