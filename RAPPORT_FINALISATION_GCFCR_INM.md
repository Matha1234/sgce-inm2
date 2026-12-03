# Rapport de finalisation GCFCR-INM

**Date :** 2-3 décembre 2026  
**Branche :** `audit-correction-validation-production`  
**HEAD :** `ec7d327 Description du module`  
**Périmètre :** catalogue, devis/composants, durée de production, affichage de l'estimation IA, nettoyage des références visibles, tests et documentation.

---

## 1. Objet et résultat

Cette passe finalise les points demandés sans réinitialiser ni supprimer de données, sans modifier les fonctionnalités existantes hors périmètre et sans commit, push, merge, rebase, reset, restore ni clean.

Les fonctionnalités suivantes sont opérationnelles :

1. sélection d'une opération **existante** du catalogue dans le formulaire de composant ;
2. sélection d'un produit puis de **un ou plusieurs composants** dans le devis, avec réinitialisation au changement de produit ;
3. calcul de la **durée de production côté serveur**, champ en lecture seule pour les devis catalogue ;
4. affichage fiable de la section « Estimation intelligente des coûts (IA) », y compris lorsqu'aucune estimation n'existe ;
5. suppression des références visibles `RGx`, `UC-x` et `Module x` dans les traductions FR/EN/MG ;
6. tests backend et frontend ajoutés ou adaptés, puis exécutés réellement ;
7. contrôles Django, lint et build exécutés.

**Aucune donnée n'a été supprimée par cette passe.** Le nettoyage des données reste bloqué par l'absence de sauvegarde Oracle récente et vérifiée (voir `RAPPORT_NETTOYAGE_DONNEES_GCFCR_INM.md`).

---

## 2. Catalogue : opérations existantes

### 2.1 Backend

- Nouvel endpoint `GET /api/catalogue/operations/`.
- Source unique : les lignes `LigneOperation` déjà présentes dans les gammes du catalogue.
- Aucun second référentiel, aucun libellé inventé, aucune table supplémentaire.
- Pour un même libellé, la ligne la plus récente (tri `libelle`, `-id`) fournit le poste, le temps unitaire et le type de charge par défaut.
- Réponse triée par libellé, avec le nombre d'occurrences.
- Lecture ouverte à tout utilisateur authentifié, comme le reste du catalogue ; aucun point d'écriture exposé.

Fichiers :

- `sgce_backend/apps/catalogue/views.py`
- `sgce_backend/apps/catalogue/urls.py`
- `sgce_backend/apps/catalogue/serializers.py`

### 2.2 Frontend

- Le formulaire de composant propose une **liste déroulante d'opérations existantes** au lieu d'une saisie libre.
- Le choix d'une opération préremplit le poste, le temps unitaire et le type de charge.
- Le préremplissage est isolé dans un helper pur testé : `src/utils/catalogue.js` et `src/utils/catalogue.test.js` (5 tests).
- L'appel d'estimation du catalogue transmet désormais la sélection de composants : `estimerPrixRevientCatalogue(produitId, quantite, composants)`.

Fichiers :

- `sgce_frontend/src/pages/CataloguePage.jsx`
- `sgce_frontend/src/api/catalogueApi.js`
- `sgce_frontend/src/utils/catalogue.js`
- `sgce_frontend/src/utils/catalogue.test.js`

---

## 3. Devis : produit, composants et régénération

### 3.1 Sélection des composants

- Le devis catalogue part d'un produit du catalogue, puis affiche **une case à cocher par composant** du produit sélectionné.
- Tous les composants du produit sont sélectionnés par défaut ; l'utilisateur peut en retirer.
- Au changement de produit, la sélection est **entièrement réinitialisée** : aucun composant de l'ancien produit ne peut subsister.
- Le champ `composants` est un champ d'écriture seule du `DevisSerializer`.
- La sélection réellement retenue est relue depuis les `LigneDevis` via `composants_selectionnes` : pas de champ dupliqué, pas de divergence possible.
- Le backend vérifie que **chaque composant appartient bien au produit** ; un composant étranger est refusé en 400 avec un message lisible.
- Une liste vide est refusée pour un devis catalogue.
- La sélection d'un devis déjà validé est figée (RG16) : un nouveau devis est nécessaire.
- La mise à jour régénère les lignes du devis **sans doublon** : les anciennes lignes sont remplacées par la sélection courante dans la même transaction.

### 3.2 Calculs conservés

Les quantités, unités, coefficients, coûts et relations métier du catalogue restent ceux du moteur existant `apps.catalogue.calculs`. La sélection restreint le périmètre chiffré, elle ne réinvente aucune formule.

Fichiers principaux :

- `sgce_backend/apps/commandes/serializers.py`
- `sgce_backend/apps/commandes/views.py`
- `sgce_backend/apps/commandes/models.py`
- `sgce_backend/apps/catalogue/models.py`
- `sgce_frontend/src/components/commandes/CommandeDetailContent.jsx`

---

## 4. Durée de production calculée

### 4.1 Règle appliquée

La durée n'est plus forfaitaire pour un devis catalogue :

```text
temps_total_minutes = somme des temps d'opération des composants retenus
duree_production    = ceil(temps_total_minutes / DUREE_JOUR_TRAVAIL_MINUTES)
```

- `DUREE_JOUR_TRAVAIL_MINUTES` est configurable, valeur par défaut `480` (8 heures).
- Une journée minimale est appliquée dès qu'un temps strictement positif existe.
- Si aucun temps exploitable n'existe, la durée vaut `0` et l'interface affiche « durée non déterminable » : aucune valeur inventée.
- Le temps brut `duree_production_minutes` est exposé sur la fiche détail uniquement, pour ne pas alourdir les listes.

### 4.2 Validation

- Devis catalogue : la durée est calculée par le serveur.
- Une valeur manuelle n'est acceptée que si elle est **exactement égale** au calcul serveur ; sinon elle est refusée avec un message indiquant le nombre de jours attendu.
- Devis hors catalogue : la durée reste manuelle et doit être supérieure ou égale à 1 jour.
- Toute valeur manuelle inférieure à 1 jour est refusée.

### 4.3 Interface

- Devis catalogue : champ **lecture seule**, alimenté par le calcul serveur, avec indication du calcul en cours ou de l'indisponibilité.
- Devis hors catalogue : champ de saisie conservé.
- Le recalcul est déclenché à chaque changement de produit ou de composant.

Fichiers :

- `sgce_backend/apps/catalogue/calculs.py`
- `sgce_backend/core/settings.py`
- `sgce_backend/apps/commandes/models.py`
- `sgce_backend/apps/commandes/serializers.py`
- `sgce_frontend/src/components/commandes/CommandeDetailContent.jsx`

---

## 5. Estimation intelligente des coûts (IA)

### 5.1 Détail d'une commande

La section « Estimation intelligente des coûts (IA) » est désormais **toujours affichée** :

- si une estimation existe : prix prédit, durée prédite, version du modèle, méthode, score de confiance et date ;
- si aucune estimation n'existe : message explicatif, sans erreur technique ;
- le bouton d'ouverture reste disponible dans les deux cas :
  - estimation existante : `/estimations/<id>` ;
  - estimation absente : `/estimations?commande=<id>`.

### 5.2 Liste des estimations

- `EstimationsListPage` lit le paramètre `?commande=<id>`.
- Le filtre est transmis à l'API `GET /api/estimations/?commande=<id>`.
- Un bandeau indique le filtre actif et permet de revenir à la liste complète.
- Les permissions existantes sont conservées : la liste reste réservée au rôle prévu (`IsAgentSDO`).

Fichiers :

- `sgce_frontend/src/components/commandes/CommandeDetailContent.jsx`
- `sgce_frontend/src/pages/EstimationsListPage.jsx`
- `sgce_backend/apps/ia/views.py` (filtre déjà présent, vérifié)

---

## 6. Références visibles RG / UC / Module

### 6.1 Nettoyage réalisé

Le dictionnaire de traductions `sgce_frontend/src/i18n/dictionnaire.js` a été nettoyé :

- **189 valeurs** modifiées ;
- **0 référence restante** dans les valeurs visibles FR/EN/MG ;
- **0 anomalie** de ponctuation ou d'espacement détectée après nettoyage ;
- fins de ligne CRLF et encodage UTF-8 conservés (5 300 lignes).

Les formes traitées incluent notamment `RG37`, `RG9 à RG11`, `RG9 to RG11`, `UC-14`, `UC-01, UC-02`, `Module 12`, ainsi que les parenthèses devenues vides et les séparateurs orphelins.

### 6.2 Ce qui est conservé volontairement

Conformément à la demande, restent inchangés :

- les règles métier et validations backend ;
- la sécurité et les permissions ;
- les tests ;
- les commentaires de code ;
- les identifiants techniques backend ;
- les noms internes tels que `bandeRG36` / `decrireBandeRG36`.

Un test statique a été ajouté dans `dictionnaire.test.js` : il parcourt les trois langues et échoue si une valeur visible contient `RGx`, `UC-x` ou `Module x`.

### 6.3 Scan du code

Le scan des fichiers `.js` / `.jsx` hors commentaires ne trouve plus de référence visible. Les seules occurrences restantes sont :

- des identifiants internes (`bandeRG36`, `decrireBandeRG36`) ;
- des données de test dans `utils/erreursApi.test.js`, qui ne sont pas affichées par l'application.

---

## 7. Vérifications exécutées

| Vérification | Résultat |
|---|---|
| Tests backend ciblés finalisation (14) | **14/14 OK** |
| Tests frontend | **52/52 OK** |
| Suite backend complète (526 tests) | **522 OK, 4 échecs préexistants** (voir rapport de tests) |
| `manage.py check` | Aucun problème |
| `makemigrations --check --dry-run` | `No changes detected` |
| `npm run lint` | Succès, aucune sortie |
| `npm run build` | Build Vite réussi |

Détail complet : `RAPPORT_TESTS_GCFCR_INM.md`.

---

## 8. Points résiduels et limites

### 8.1 Quatre tests Module 12 échouent sur Oracle

Les quatre échecs de la suite complète appartiennent à `apps.commandes.tests_module12` et concernent uniquement le NIF/STAT des clients. Ils ne touchent ni le catalogue, ni les devis, ni la durée, ni l'IA.

Cause : l'index unique Oracle `UNIQ_CLIENT_NIF_PAR_ORGANISME` porte sur `(ORGANISME_ID, NIF_STAT)`. Oracle n'implémente pas les index partiels ; la condition Django de la migration `0017` est donc ignorée et l'index devient inconditionnel. Deux clients sans NIF dans le même organisme produisent alors `ORA-00001`.

Ces échecs :

- existaient avant cette passe ;
- se reproduisent sur une base de test fraîche, sans `--keepdb` ;
- ne sont pas causés par les fichiers modifiés ici.

Ils sont documentés comme anomalie préexistante hors périmètre. La correction recommandée est un index fonctionnel Oracle (ou une stratégie de sentinelle) avec migration dédiée, testée sur une copie et appliquée seulement après autorisation et sauvegarde vérifiée. Elle n'a pas été appliquée.

### 8.2 Migration

Aucune migration n'a été créée ni appliquée **pendant cette passe** : `makemigrations --check --dry-run` répond `No changes detected`. La migration `commandes.0018_nif_stat_null_portability` figure déjà comme appliquée le 2 décembre 2026 à 06:20, avant les tests finaux ; elle n'a pas été appliquée par cette passe. La base Oracle réelle n'a reçu aucune écriture de cette passe.

### 8.3 Nettoyage des données

Aucune suppression, aucun `TRUNCATE`, aucune réinitialisation effectués par cette passe. Le point bloquant reste la sauvegarde Oracle (voir rapport dédié). Le contrôle du 3 décembre montre que la base a évolué depuis l'audit (commande 501 créée le 2 décembre, organisme 41 déjà absent) ; ces changements sont extérieurs à cette passe et sont documentés dans `RAPPORT_NETTOYAGE_DONNEES_GCFCR_INM.md`.

---

## 9. État Git

- Branche active : `audit-correction-validation-production`.
- HEAD : `ec7d327 Description du module`.
- 18 fichiers suivis modifiés, 6 nouveaux fichiers non suivis.
- Aucun commit, push, merge, rebase, reset, restore ni clean effectué.

Fichiers nouveaux (code et tests) :

- `sgce_backend/apps/commandes/tests_finalisation.py`
- `sgce_frontend/src/utils/catalogue.js`
- `sgce_frontend/src/utils/catalogue.test.js`

Nouveaux rapports :

- `RAPPORT_FINALISATION_GCFCR_INM.md`
- `RAPPORT_NETTOYAGE_DONNEES_GCFCR_INM.md`
- `RAPPORT_TESTS_GCFCR_INM.md`

---

## 10. Conclusion

Les fonctionnalités demandées sont implémentées et couvertes par des tests exécutés. Les données existantes ont été préservées. La suite complète n'est pas entièrement verte à cause de quatre échecs préexistants du Module 12 sur Oracle, sans lien avec cette finalisation ; ils sont documentés et une correction dédiée est recommandée. Le nettoyage des données reste volontairement non exécuté tant qu'une sauvegarde Oracle récente, exportée et testée en restauration n'est pas disponible.
