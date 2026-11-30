# Rapport de clôture — Module 13.1 GCFCR-INM

## A. État initial

Le travail a repris sur la branche `audit-correction-validation-production`, sans commit, sans push et sans modification de l’historique Git. Les modifications héritées ont été conservées.

L’état initial de la vérification Module 13.1 présentait notamment :

- 20 pages React à auditer, auxquelles s’ajoutent les pages d’accès refusé et 404 ;
- 44 tests frontend réussis, mais 27 avertissements `oxlint` à analyser ;
- un bundle initial dominé par les routes et les bibliothèques d’export ;
- une suite backend complète encore affectée par la différence SQLite/Oracle autour des NIF/STAT vides ;
- une recette navigateur et responsive encore incomplète ;
- des corrections à confirmer sur les formulaires, les permissions, l’accessibilité, les exports et la distinction des dates de livraison.

Aucune migration ni aucun test n’a été exécuté sur une base Oracle de production. La recette a utilisé une base SQLite isolée et jetable.

## B. Audit des 20 pages

| Page | Contrôles principaux | Résultat |
|---|---|---|
| Connexion | Authentification, erreurs lisibles, clavier, focus, affichage du mot de passe | Conforme après correction |
| Réinitialisation du mot de passe | Champs obligatoires, accessibilité, navigation clavier | Conforme |
| Tableau de bord | Chargement par section, erreurs, cartes, indicateurs, traductions | Conforme |
| Messagerie | Lecture/envoi, états vides, erreurs, effets asynchrones | Conforme |
| Paramètres | Langue, profil, formulaires, protection contre double soumission | Conforme |
| Liste des commandes | Filtres, pagination, tri, dates localisées, exports | Conforme |
| Détail d’une commande | Dates distinctes, devis, options, actions selon statut/rôle | Conforme |
| Nouvelle commande | Organisme/client, recherche immédiate, RG19, validation, accessibilité | Conforme |
| Organismes et clients | Création/modification, NIF/STAT optionnel, unicité, listes déroulantes | Conforme |
| Liste des devis | Filtres, pagination, actions, exports | Conforme |
| Détail d’un devis | Validation, verrou métier, options, exports PDF/Excel/Word | Conforme |
| Liste des estimations IA | Données disponibles, résultats, fiabilité, méthode | Conforme |
| Détail d’une estimation | Résultat, score, méthode, données sources | Conforme |
| Factures | Paiements, statuts, historique, justificatifs, validation | Conforme |
| Liste des dossiers | Filtrage par atelier, rôles, pagination | Conforme |
| Détail d’un dossier | Étapes, exécutions, avancement, coût, protection des dossiers clôturés | Conforme |
| Stock | Articles, mouvements, réservations, consommation, alertes | Conforme |
| Contrôle des prix de revient | Calcul, écarts, droits de lecture/écriture, exports | Conforme |
| Catalogue | Familles, produits, composants, droits Admin, révision | Conforme |
| Utilisateurs | Création/modification, rôles, mots de passe, protections | Conforme |

Les notifications ont également été vérifiées dans le périmètre fonctionnel. Les pages `/acces-refuse` et 404 restent disponibles en complément des 20 pages auditées.

## C. Recette navigateur fonctionnelle

Une recette interactive réelle a été exécutée avec les quatre rôles :

- `ADMIN` ;
- `AGENT_SDO` ;
- `CHEF_ATELIER` ;
- `MAGASINIER`.

### Résultats obtenus

- 72 contrôles de routes UI selon les rôles réussis ;
- sondes backend de refus des actions non autorisées réussies ;
- isolation du Chef d’atelier confirmée pour le dossier de l’autre atelier ;
- cinq flux métier exercés :
  1. organisme → client → commande → devis → validation du devis ;
  2. dossier de production → étapes → exécutions → avancement ;
  3. stock → mouvements → consommation → calcul du coût ;
  4. facture → paiement → mise à jour du statut ;
  5. estimation IA → données disponibles → résultat → fiabilité/méthode.

### Recette CDP ciblée finale

Le contrôle final par Chrome DevTools Protocol a validé 20 points, sans échec :

- authentification et touche `Tab` sur le champ mot de passe ;
- chargement effectif du tableau de bord ;
- Autocomplete organisme/client, sémantique ARIA et listes en cache sans spinner bloquant ;
- message RG19 en français, anglais et malgache ;
- dates localisées dans la liste des commandes ;
- états ARIA de tri `none`, `ascending`, `descending` ;
- exports PDF et Excel des commandes ;
- distinction délai contractuel/livraison souhaitée dans le détail ;
- export Word du devis ;
- deux bascules de mot de passe et leur ordre de tabulation complet ;
- quatre contrôles responsive ;
- classification de la console navigateur.

Preuves d’export :

- PDF : 164 121 octets, `application/pdf` ;
- Excel : 34 184 octets, extension `.xlsx` ;
- Word : 35 146 octets, type DOCX correct.

La liste des commandes conserve volontairement PDF/Excel ; Word y est désactivé. Le détail du devis fournit PDF/Excel/Word.

Les seules erreurs HTTP observées dans la console sont trois réponses 400 attendues lors des validations RG19. Aucun échec réseau inattendu ni avertissement React/MUI pertinent n’a été relevé.

## D. Tests responsive

Les dimensions demandées ont été vérifiées avec contenu réellement chargé.

| Dimension | Débordement horizontal | Largeur zone principale | Largeur barre latérale | Résultat |
|---|---:|---:|---:|---|
| 1366 × 768 | Non | 1171 px | 179 px | PASS |
| 768 × 1024 | Non | 573 px | 179 px | PASS |
| 390 × 844 | Non | 338 px | 51 px | PASS |

À 390 px, la barre latérale est forcée en mode rail compact. Le tableau des commandes reste utilisable par défilement interne : 304 px visibles pour 1070 px de contenu, sans débordement de la page.

Captures finales conservées :

- `sgce_frontend/.recette_module131_evidence/dashboard-1366x768.png` ;
- `sgce_frontend/.recette_module131_evidence/dashboard-768x1024.png` ;
- `sgce_frontend/.recette_module131_evidence/dashboard-390x844.png` ;
- `sgce_frontend/.recette_module131_evidence/commandes-390x844.png`.

## E. Validation des permissions

| Rôle | Accès métier confirmé | Refus confirmé |
|---|---|---|
| ADMIN | Administration, catalogue, utilisateurs, production, contrôles, actions métier | Actions contraires aux règles de statut |
| AGENT_SDO | Commandes, organismes/clients, devis, estimations, factures | Écritures de production, stock et administration |
| CHEF_ATELIER | Production de son atelier, étapes, exécutions, avancement, contrôles autorisés | Autre atelier, écritures commerciales non autorisées |
| MAGASINIER | Stock, mouvements et opérations autorisées | Commandes, devis, production et administration |

Points particuliers :

- les mutations sur un dossier clôturé sont refusées côté backend ;
- le filtrage des étapes par dossier a été corrigé ;
- les contrôles backend refusent les accès par URL ou par identifiant d’objet altéré ;
- la lecture des factures reste plus large côté backend que dans la navigation frontend pour le Chef et le Magasinier. Cette distinction de politique est documentée en section I et n’a pas été modifiée sans décision métier.

## F. Validation Oracle et portabilité NIF/STAT

### Correction apportée

La migration `0018_nif_stat_null_portability.py` :

- convertit les anciennes chaînes vides NIF/STAT en `NULL` ;
- rend le champ optionnel et nullable ;
- conserve une contrainte d’unicité inconditionnelle pour les valeurs renseignées ;
- conserve l’unicité client sur `(organisme, nif_stat)`.

Ainsi :

- plusieurs organismes peuvent ne pas avoir de NIF/STAT ;
- plusieurs clients d’un même organisme peuvent ne pas avoir de NIF/STAT ;
- un NIF/STAT renseigné reste globalement unique pour les organismes ;
- un NIF/STAT client renseigné reste unique dans son organisme ;
- SQLite et Oracle utilisent la même représentation `NULL` pour l’absence d’identifiant.

### Preuves SQLite isolées

Après migration et normalisation :

- `organismes_blanks = 1` ;
- `clients_blanks = 3` ;
- `organismes_empty = 0` ;
- `clients_empty = 0`.

Contrôles complémentaires :

- suite backend complète : 477 tests réussis ;
- `manage.py check` : aucun problème ;
- `makemigrations --check --dry-run` : aucun changement détecté.

### Limite assumée

L’exécution de la migration et de la suite complète sur un environnement Oracle isolé et autorisé reste à effectuer. Aucun accès à la base Oracle réelle n’a été utilisé.

## G. Qualité du code et régressions

| Contrôle | Résultat final |
|---|---|
| Tests frontend | **46/46 réussis** |
| Lint frontend | **0 avertissement, 0 erreur** |
| Build de production | **Réussi** |
| Tests backend | **477/477 réussis** |
| Django system check | **Aucun problème** |
| Migrations manquantes | **Aucune** |
| `git diff --check` | **Aucune erreur d’espacement** |
| Recette CDP finale | **20 contrôles PASS, 0 FAIL** |

Les 27 avertissements frontend initiaux ont été analysés individuellement. Le code inutilisé et les configurations injustifiées ont été corrigés sans désactivation de règles. Les effets nécessaires à la synchronisation des données ont été conservés.

Le découpage des routes et des exports a supprimé l’avertissement d’import dynamique inefficace. Le chunk principal est désormais :

- 416,82 kB minifié ;
- 126,64 kB gzip.

Le seul avertissement de taille restant concerne ExcelJS :

- 929,58 kB minifié ;
- 256,44 kB gzip ;
- chargé à la demande pour l’export Excel, pas au démarrage.

## H. Fichiers modifiés ou ajoutés

Cette liste reflète l’état du répertoire de travail et inclut les modifications héritées conservées.

### Backend

- `sgce_backend/apps/commandes/models.py`
- `sgce_backend/apps/commandes/serializers.py`
- `sgce_backend/apps/commandes/services.py`
- `sgce_backend/apps/commandes/views.py`
- `sgce_backend/apps/commandes/tests_module7.py`
- `sgce_backend/apps/commandes/tests_module10.py`
- `sgce_backend/apps/commandes/tests_module12.py`
- `sgce_backend/apps/commandes/migrations/0018_nif_stat_null_portability.py`
- `sgce_backend/apps/controle/views.py`
- `sgce_backend/apps/controle/tests.py`
- `sgce_backend/apps/controle/tests_module8.py`
- `sgce_backend/apps/utilisateurs/views.py`
- `sgce_backend/apps/utilisateurs/throttling.py`
- `sgce_backend/apps/utilisateurs/tests.py`
- `sgce_backend/apps/utilisateurs/tests_securite_module12.py`
- `sgce_backend/core/settings.py`
- `sgce_backend/core/middleware.py`
- `sgce_backend/core/settings_test.py`

### Frontend

- `sgce_frontend/.gitignore`
- `sgce_frontend/package.json`
- `sgce_frontend/src/App.jsx`
- `sgce_frontend/src/api/axiosClient.js`
- `sgce_frontend/src/components/commandes/CommandeDetailContent.jsx`
- `sgce_frontend/src/components/commandes/NouvelleCommandeForm.jsx`
- `sgce_frontend/src/components/common/BoutonExport.jsx`
- `sgce_frontend/src/components/common/CartesTableauBord.jsx`
- `sgce_frontend/src/components/common/ConfirmDialog.jsx`
- `sgce_frontend/src/components/common/EnTeteTriable.jsx`
- `sgce_frontend/src/components/common/HistoriqueValeursDialog.jsx`
- `sgce_frontend/src/components/common/PageHeader.jsx`
- `sgce_frontend/src/components/common/PaginationBar.jsx`
- `sgce_frontend/src/components/common/SelecteurLangue.jsx`
- `sgce_frontend/src/i18n/dictionnaire.js`
- `sgce_frontend/src/i18n/dictionnaire.test.js`
- `sgce_frontend/src/layout/AppLayout.jsx`
- `sgce_frontend/src/pages/CataloguePage.jsx`
- `sgce_frontend/src/pages/CommandesListPage.jsx`
- `sgce_frontend/src/pages/ControlesListPage.jsx`
- `sgce_frontend/src/pages/DashboardHomePage.jsx`
- `sgce_frontend/src/pages/DevisDetailPage.jsx`
- `sgce_frontend/src/pages/DevisListPage.jsx`
- `sgce_frontend/src/pages/DossierDetailPage.jsx`
- `sgce_frontend/src/pages/DossiersListPage.jsx`
- `sgce_frontend/src/pages/EstimationDetailPage.jsx`
- `sgce_frontend/src/pages/EstimationsListPage.jsx`
- `sgce_frontend/src/pages/FacturesListPage.jsx`
- `sgce_frontend/src/pages/LoginPage.jsx`
- `sgce_frontend/src/pages/MessageriePage.jsx`
- `sgce_frontend/src/pages/OrganismesPage.jsx`
- `sgce_frontend/src/pages/ParametresPage.jsx`
- `sgce_frontend/src/pages/StockPage.jsx`
- `sgce_frontend/src/pages/UtilisateursPage.jsx`
- `sgce_frontend/src/routes/ProtectedRoute.jsx`
- `sgce_frontend/src/utils/erreursApi.js`
- `sgce_frontend/src/utils/erreursApi.test.js`
- `sgce_frontend/src/utils/exportateur.js`
- `sgce_frontend/src/utils/paiement.js`
- `sgce_frontend/src/utils/paiement.test.js`
- `sgce_frontend/src/utils/permissions.js`
- `sgce_frontend/src/utils/permissions.test.js`
- `sgce_frontend/src/utils/stylesTableau.js`

### Livrable et éléments hérités

- `RAPPORT_MODULE_13_1.md` — rapport de clôture A–J.
- `.vscode/settings.json` — modification héritée conservée.
- `Doc/GeorgesMasterII_CORRIGE_FINAL_v6.docx` — suppression héritée conservée.
- `Doc/_fix_gen.py` — suppression héritée conservée.
- `Doc/RATSIMBAZAFY Georges Mathàs_390H-TOL_Mémoire_M2_IG_Toliara.docx` — fichier utilisateur non suivi, conservé sans modification.

### Preuves de recette conservées

- `sgce_frontend/.recette_module131_evidence/browser_recette_module131.mjs`
- `sgce_frontend/.recette_module131_evidence/browser_recette_module131_result.json`
- les quatre captures responsive listées en section D.

### Nettoyage effectué

- base SQLite de recette supprimée ;
- script de peuplement temporaire supprimé ;
- captures obsolètes supprimées ;
- téléchargements de test supprimés ;
- services locaux de recette arrêtés ;
- profils Chrome et téléchargements temporaires exclus du suivi Git.

Un fichier `.crdownload` résiduel n’a pas pu être supprimé à cause de la limite de snapshot binaire de l’IDE. Il est ignoré par Git et ne fait pas partie du livrable applicatif.

## I. Anomalies restantes par sévérité

### Bloquant pour la validation Oracle finale

1. **Exécution Oracle isolée en attente.** La migration et la suite complète doivent être validées sur un environnement Oracle explicitement autorisé avant la recette technique de production.

### Non bloquant

2. **Chunk ExcelJS supérieur à 500 kB.** Il est chargé uniquement à la demande lors d’un export Excel. Une optimisation future peut réduire davantage ce chunk.
3. **Différence de politique de lecture des factures.** Le backend autorise la lecture aux utilisateurs authentifiés, tandis que l’interface masque la route au Chef et au Magasinier. Les tests backend existants confirment ce choix ; toute évolution doit faire l’objet d’une décision métier.

### Informatif

4. **En-tête mobile plus compact à 390 px.** Le contenu se réorganise, sans débordement ni blocage fonctionnel.
5. **Résidu temporaire `.crdownload`.** Fichier de navigateur ignoré, sans impact sur l’application.

Aucune anomalie critique ou haute liée aux parcours testés ne reste ouverte.

## J. Conclusion officielle

# STATUT 2 — MODULE 13 TECHNIQUEMENT FINALISÉ, VALIDATION ORACLE EN ATTENTE

Le Module 13.1 est techniquement finalisé sur le plan du code, des tests, de la recette navigateur, des permissions, de l’accessibilité vérifiée, des exports, des trois dimensions responsive et des régressions frontend/backend.

La validation Oracle réelle ne peut pas être déclarée acquise sans une autorisation explicite et un environnement Oracle isolé. Le passage au Module 14 reste donc en attente.

Aucun commit, aucun push et aucune modification de données de production n’ont été effectués.
