# Rapport de clôture — Module 14 GCFCR-INM

## A. État initial et périmètre

Le travail a repris sur la branche `audit-correction-validation-production`, sans commit, sans push, sans `git reset`, `git clean`, `git stash`, `git rebase` ni modification de l’historique Git. Les travaux locaux existants ont été conservés.

Références de départ confirmées avant toute modification :

| Contrôle | Référence initiale |
|---|---:|
| Suite backend (`core.settings_test`, SQLite mémoire) | **477/477 tests réussis** |
| Suite frontend (`node --test`) | **46/46 tests réussis** |
| Lint frontend (`oxlint`) | **0 erreur, 0 avertissement** |
| Build frontend (`vite build`) | **Réussi** |
| `manage.py check` | **Aucun problème** |
| `makemigrations --check --dry-run` | **Aucun changement détecté** |

Le Module 14 visait les parcours réels suivants : cycle de vie commande/devis, traçabilité du stock, coût réel et marge, permissions, cohérence métier, maintenance de l’IA et non-régression. Aucun accès à une base Oracle réelle n’a été utilisé et aucune migration n’a été appliquée sur Oracle.

## B. Audit ciblé et défauts confirmés

L’audit a été conduit sur le code réel des applications `commandes`, `facturation`, `controle`, `catalogue`, `ia` et `utilisateurs`, ainsi que sur les tests existants.

| # | Sévérité | Défaut confirmé | Preuve dans le code |
|---|---|---|---|
| 1 | **P1** | Une validation de devis pouvait faire **reculer** une commande `EN_PRODUCTION`, `LIVREE` ou `ANNULEE` vers `VALIDEE`. | `DevisDetailView.perform_update` affectait `VALIDEE` dès que le statut courant différait de `VALIDEE`, sans contrôler la transition. |
| 2 | **P1** | Un devis pouvait être **créé déjà validé** (`POST valide=true`), court-circuitant la transition de commande, la génération du dossier et la réservation du stock. | `DevisListCreateView` acceptait le champ `valide` à la création ; le serializer ne le refusait pas. |
| 3 | **P1** | Deux validations simultanées pouvaient créer **deux dossiers** pour la même commande, la seconde échouant en `IntegrityError` (500) sur le `OneToOneField`. | `generer_dossier_fabrication` testait `hasattr(commande, "dossier_fabrication")` **avant** la transaction et sans verrou. |
| 4 | **P1** | Deux créations manuelles simultanées de dossier pouvaient produire la même erreur 500. | `DossierFabricationSerializer.create` ne reverrouillait pas la commande sous transaction. |
| 5 | **P1** | La **première** création d’une clé `SequenceCounter` pouvait lever `IntegrityError` sous concurrence. | `get_or_create()` était protégé par `select_for_update()`, mais l’insertion initiale concurrente n’était pas rattrapée. |
| 6 | **P2** | Les garde-fous « un seul devis par commande », « commande non annulée/livrée » et « commande immuable » n’étaient pas tous explicites : le client recevait une erreur technique au lieu d’un message lisible. | Absence de contrôles dédiés dans `DevisSerializer.validate`. |
| 7 | **P2** | L’entraînement IA écrivait **directement** dans les fichiers `.joblib` actifs : un échec pouvait laisser un modèle tronqué, et aucune métrique de qualité n’était exposée. | `entrainer_modele()` faisait `joblib.dump()` sur les chemins de production, sans holdout ni métadonnées. |
| 8 | **P2** | Plusieurs parcours critiques n’avaient pas de test de non-régression dédié : refus de sortie/libération au-delà du solde du dossier, double encaissement, IDOR atelier, valeurs de référence coût/marge/écart, rollback de validation. | Les tests existants couvraient les parcours nominaux, pas tous les refus. |

Les contrôles déjà robustes ont été conservés sans modification : réservation bornée par le disponible, sortie et libération bornées au solde **du dossier**, journal des mouvements non supprimable, calcul de marge sur le prix de vente, historique d’encaissement append-only, filtrage des dossiers par atelier.

## C. Corrections apportées

### C.1. Cycle de vie commande / devis

- `apps/commandes/views.py` — `DevisDetailView.perform_update` :
  - verrouille la commande avec `Commande.objects.select_for_update().get(...)` avant toute écriture ;
  - distingue une **première validation** d’une **reconfirmation** (`etait_valide`) ;
  - refuse toute validation sur commande `ANNULEE` ;
  - refuse une première validation si la commande est déjà `EN_PRODUCTION` ou `LIVREE` ;
  - ne fait passer à `VALIDEE` que depuis `EN_ATTENTE` ou `DEVIS` ;
  - une reconfirmation sur `EN_PRODUCTION` ou `LIVREE` reste **strictement idempotente** et ne fait plus reculer le statut ;
  - conserve la transaction unique devis + statut + dossier + réservation.
- `apps/commandes/views.py` — `DevisListCreateView.perform_create` :
  - verrouille la commande et revérifie l’absence de devis **sous verrou** ;
  - refuse la création pour une commande annulée ou livrée ;
  - convertit une `IntegrityError` résiduelle en erreur 400 lisible.
- `apps/commandes/serializers.py` — `DevisSerializer.validate` :
  - refuse `valide=true` à la création ;
  - refuse la création d’un second devis pour la même commande ;
  - refuse la création pour une commande annulée ou livrée ;
  - refuse le remplacement de la commande d’un devis existant.
- `apps/commandes/services.py` — `generer_dossier_fabrication` :
  - verrouille la commande et revérifie l’existence du dossier **après** le verrou ;
  - utilise un savepoint interne et rattrape `IntegrityError` pour renvoyer le dossier du gagnant au lieu d’un 500.
- `apps/commandes/serializers.py` — `DossierFabricationSerializer.create` :
  - même verrou et même revérification pour la création manuelle de repli ;
  - conversion d’une `IntegrityError` résiduelle en 400 lisible.
- `apps/commandes/models.py` — `SequenceCounter.prochain` :
  - conserve `select_for_update()` et `F("valeur") + 1` ;
  - ajoute une reprise bornée (5 tentatives) sur `IntegrityError` de création initiale, chaque tentative dans un atomic imbriqué pour ne pas casser la transaction appelante ;
  - `SequenceCounter` est conservé, pas remplacé.

### C.2. Traçabilité du stock et cohérence métier

Aucune règle métier nouvelle n’a été inventée. Les garanties existantes ont été vérifiées et figées par des tests :

- une `SORTIE` ne peut pas dépasser la quantité encore couverte **par son propre dossier** ;
- une `LIBERATION` ne peut pas dépasser le solde réservé **par son propre dossier** ;
- une sortie après libération est refusée (pas de double consommation) ;
- l’annulation d’une commande libère une seule fois et laisse une trace `LIBERATION` ;
- un mouvement de stock ne peut pas être supprimé ;
- le stock physique et le réservé ne sont jamais désynchronisés par un refus.

### C.3. Coût réel, marge et écart

Les formules existantes ont été confirmées comme source unique :

- coût réel total = matières réelles + temps machine réel ;
- écart = réel − prévisionnel (positif = dépassement) ;
- marge réelle = part de prix de vente − coût réel ;
- marge % = `(part_vente − coût_reel) / part_vente × 100`, arrondie au centième ;
- qualification contre la marge cible ± seuil, indépendamment de la fourchette RG36.

Un test de référence vérifie : coût réel `700,00`, prix de vente `1 000,00`, marge `300,00`, marge `30,00 %`, écart `100,00`, résultat `SUR_MARGE`, écart significatif vrai.

### C.4. Maintenance de l’IA

`apps/ia/ml/estimation_service.py` — `entrainer_modele` :

- découpe un **holdout déterministe de 20 %** (au moins 1, au plus n−1) pour mesurer la qualité sur des données non vues ;
- calcule et expose `mae_prix`, `mape_prix`, `mae_duree`, `mape_duree`, les volumes d’entraînement/validation, la version et la date ;
- réentraîne ensuite sur tout l’historique ;
- prépare **les deux artefacts temporaires avant toute publication**, puis les renomme atomiquement avec `os.replace` ;
- en cas d’échec de `fit` ou de sérialisation, retourne `entraine=False` avec une raison explicite et **conserve les modèles actifs** ;
- l’API de prédiction (`predire_cout`) et son contrat de champs restent inchangés.

Aucune migration n’a été créée : aucun champ de modèle n’a changé.

## D. Tests ajoutés

Nouveau fichier : `sgce_backend/apps/commandes/tests_module14.py` — **35 tests**.

| Classe | Nombre | Couverture |
|---|---:|---|
| `StatutCommandeALaValidationTests` | 5 | refus de première validation sur `EN_PRODUCTION`, `LIVREE`, `ANNULEE` ; reconfirmation sans recul sur `EN_PRODUCTION` et `LIVREE` |
| `CreationDevisGardeFousTests` | 5 | refus de création déjà validée, second devis, commande annulée/livrée, changement de commande |
| `GenerationDossierIdempotenceTests` | 2 | idempotence du service et double création manuelle en 400 |
| `SequenceCounterTests` | 3 | séquence, reprise après course simulée, unicité des numéros de commande |
| `ControlePrixRevientReferenceTests` | 1 | valeurs de référence coût réel / marge / écart / qualification |
| `StockTraceabiliteTests` | 5 | sortie au-delà du dossier, libération au-delà du solde, sortie après libération, annulation unique, suppression interdite |
| `FacturationPaiementTests` | 3 | encaissement intégral journalisé, double constatation refusée, absence de statut partiel inventé |
| `PermissionsAtelierTests` | 4 | IDOR dossier d’un autre atelier (lecture et écriture), création dossier interdite au Magasinier, création devis interdite au Chef |
| `SnapshotEtRollbackTests` | 4 | devis validé figé, révision catalogue sans effet rétroactif, rollback stock insuffisant, rollback absence d’atelier |
| `EntrainementIAModule14Tests` | 3 | historique insuffisant, échec préservant les modèles actifs, succès avec métriques et publication atomique |

La suite backend complète passe de **477 à 512 tests** (477 + 35), sans modification des tests existants.

## E. Preuves d’exécution

Commandes exécutées avec le Python du projet (`sgce_backend/venv`) et `core.settings_test` (SQLite mémoire) :

```text
python manage.py test --settings=core.settings_test
→ Ran 512 tests ... OK

python manage.py test apps.commandes --settings=core.settings_test
→ Ran 318 tests ... OK

python manage.py test apps.commandes.tests_module14 apps.ia --settings=core.settings_test
→ Ran 9 tests ... OK

python manage.py check --settings=core.settings_test
→ System check identified no issues (0 silenced).

python manage.py makemigrations --check --dry-run --settings=core.settings_test
→ No changes detected
```

Frontend :

```text
npm test
→ 46/46 tests réussis

npm run lint
→ 0 erreur, 0 avertissement

npm run build
→ Réussi (avertissement de taille de chunk ExcelJS inchangé, chargé à la demande)
```

| Contrôle final | Résultat |
|---|---:|
| Tests backend | **512/512 réussis** |
| Tests frontend | **46/46 réussis** |
| Lint frontend | **0 erreur, 0 avertissement** |
| Build production frontend | **Réussi** |
| Django system check | **Aucun problème** |
| Migrations manquantes | **Aucune** |
| `git diff --check` | **Aucune erreur d’espacement** |

## F. Traçabilité du stock : invariants vérifiés

Les tests Module 14 confirment les invariants suivants, sans changer les règles existantes :

1. une réservation ne consomme pas le stock physique, elle augmente le réservé ;
2. une sortie consomme à la fois le stock physique et le réservé, mais uniquement dans la limite de la couverture du dossier ;
3. une libération rend au disponible la réservation du dossier, sans jamais toucher à la réservation d’un autre dossier ;
4. le solde d’un dossier est toujours `réservations − sorties − libérations`, borné à zéro ;
5. l’annulation d’une commande passe par un mouvement `LIBERATION` tracé, jamais par une suppression ou une écriture silencieuse ;
6. un mouvement de stock est une pièce append-only : il ne peut pas être supprimé ; l’API refuse toute modification d’une instance existante.

Les mouvements historiques sans dossier et les journaux déséquilibrés restent traités de façon conservative : ils ne donnent jamais le droit de puiser dans la réservation d’un autre dossier.

## G. Permissions et cohérence métier

- Le contrat établi « commandes, dossiers et factures lisibles par tout utilisateur authentifié » est **conservé** ; il n’a pas été transformé en restriction sans décision métier.
- Les écritures restent bornées par rôle : Agent SDO pour commandes/devis/factures, Chef d’atelier pour la production de son atelier, Magasinier pour le stock, Admin pour l’administration.
- Un Chef d’atelier ne peut ni lire ni modifier le dossier d’un autre atelier par identifiant direct (404), ni créer un devis (403).
- Un Magasinier ne peut pas créer de dossier de fabrication (403).
- Les transitions de statut sont désormais monotones sur le circuit de validation : une reconfirmation ne peut plus rouvrir une commande en production ou livrée.
- La création d’un devis ne peut plus contourner la validation, la génération du dossier et la réservation.

## H. Limites assumées et décisions attendues

### Bloquant pour une validation Oracle finale

1. **Concurrence réelle Oracle non exécutée.** `select_for_update()` est ignoré par SQLite : les tests vérifient l’idempotence, les refus lisibles et les rollbacks, mais pas le comportement réel des verrous de ligne Oracle. La validation doit être refaite sur un environnement Oracle isolé et explicitement autorisé.

### Décisions métier non tranchées

2. **Paiements partiels.** Aucune règle de l’INM ne permet de décider entre paiement partiel et paiement intégral. Le module ne calcule donc aucun solde et n’invente aucun statut intermédiaire. Le journal `EncaissementFacture` trace une constatation globale ; un test documente explicitement l’absence de statut `PARTIEL`. Une décision métier est nécessaire avant toute évolution.
3. **Régularisation d’une sur-consommation.** Une sortie supérieure à la réservation du dossier est refusée ; aucun circuit de régularisation n’est défini par les documents. Aucune règle n’a été inventée.
4. **Encaissement d’une proforma.** Le contrat existant permet de constater le paiement d’une proforma ; aucune source INM ne l’interdit ni ne l’impose. Le comportement est conservé et signalé, pas modifié.
5. **Immuabilité ORM des mouvements existants.** L’API refuse toute modification, mais un `save()` ORM direct sur une instance existante reste possible et ne rejoue pas les compteurs. Le test existant `tests_module5.py` documente ce choix comme un signal à inverser si l’immuabilité totale de la trace est décidée.

### Non bloquant

6. **Qualité de l’IA dépendante de l’historique.** Les métriques MAE/MAPE sont désormais exposées, mais aucun seuil de qualité minimal n’est imposé : le modèle reste un outil d’aide, avec repli heuristique.
7. **Avertissement de taille du chunk ExcelJS** au build frontend, inchangé et sans impact fonctionnel (chargement à la demande).

Aucun travail du Module 15 n’a été démarré.

## I. Fichiers modifiés ou ajoutés

### Backend

- `sgce_backend/apps/commandes/models.py`
- `sgce_backend/apps/commandes/serializers.py`
- `sgce_backend/apps/commandes/services.py`
- `sgce_backend/apps/commandes/views.py`
- `sgce_backend/apps/commandes/tests_module14.py` **(nouveau)**
- `sgce_backend/apps/ia/ml/estimation_service.py`

### Livrable

- `RAPPORT_MODULE_14.md` **(nouveau)**

### État Git

- Aucun commit, aucun push, aucun reset/clean/stash/rebase.
- Aucune migration générée.
- Aucune donnée Oracle réelle lue ou modifiée.
- Le fichier non suivi `baseline_backend_tests.txt`, antérieur au Module 14, a été conservé.

## J. Conclusion officielle

# STATUT 2 — MODULE 14 TECHNICIQUEMENT FINALISÉ, VALIDATION ORACLE EN ATTENTE

Le Module 14 est finalisé sur le plan du code, des corrections P1/P2, des tests de non-régression, de la traçabilité du stock, du coût réel et de la marge, des permissions, de la cohérence métier et de la maintenance de l’IA.

La suite backend passe de **477 à 512 tests réussis**. Les 46 tests frontend, le lint à zéro erreur/avertissement, le build de production, le `check` Django et le contrôle des migrations sont conformes.

La validation de la concurrence réelle et des verrous de ligne sur Oracle reste à effectuer dans un environnement isolé et autorisé. Les paiements partiels et la régularisation d’une sur-consommation restent des décisions métier explicitement non tranchées, donc non implémentées.

Aucun commit, aucun push et aucune modification de données de production n’ont été effectués.
