# RAPPORT D'AUDIT DES DONNÉES DE DÉMONSTRATION — GCFCR-INM

> **Statut : Phase 1 terminée — audit en lecture seule.**
> **Aucune donnée n'a été supprimée, modifiée ou archivée.**
> **Aucune table, aucun schéma, aucune séquence, aucune migration et aucun fichier de code n'a été modifié.**
> **La Phase 4 (suppression) reste bloquée jusqu'à votre autorisation explicite et jusqu'à la vérification d'une sauvegarde Oracle exploitable et à jour.**

- **Date de l'audit :** 1er décembre 2026
- **Application :** GCFCR-INM — Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient
- **Base auditée :** Oracle `MATHA@FREEPDB1` (PDB `FREEPDB1`, serveur `desktop-vf4m42j`)
- **Mode :** lecture seule (SELECT uniquement), via Django ORM et les vues du dictionnaire Oracle
- **Périmètre :** 39 tables Oracle, 483 enregistrements, 8 applications Django métier + tables système Django
- **Point d'attention :** le `.env` pointe vers `host.docker.internal`, non résolu depuis Windows. Pour l'audit, la variable `ORACLE_HOST=localhost` a été surchargée **dans la session uniquement**. Le fichier `.env` n'a pas été modifié.

---

## 1. Synthèse exécutive

| Catégorie | Nombre d'enregistrements | Part |
|---|---:|---:|
| **A — Données de démonstration supprimables sous réserve de validation** | **65** | 13,5 % |
| **B — Données à examiner avant toute suppression** | **105** | 21,7 % |
| **C — Données à conserver impérativement** | **313** | 64,8 % |
| **Total examiné** | **483** | 100 % |

### Faits marquants

1. **60 commandes sont explicitement marquées fictives** : `est_fictif = True`, numéros `FIC-*`, générées par la commande Django `seed_historique` pour amorcer le modèle IA. Elles n'ont **aucun devis, aucun dossier, aucune facture, aucun mouvement de stock et aucun contrôle** associés. C'est le noyau incontestable du nettoyage.
2. **Un organisme placeholder `a` (ID 41)** existe sans aucune commande ni client.
3. **Deux messages internes de test** (`a` / `a`, `Re : z dsds`) et **deux notifications de test** (`TEST_SEUIL_PAPIER`) complètent la catégorie A.
4. **Aucune preuve documentaire ne permet de qualifier les 17 commandes non fictives de « réelles » ou de « fictives ».** Elles sont donc classées **B** et **conservées par défaut**. Plusieurs présentent des indices forts de scénarios de test (lots créés le même jour, quantités identiques, devis validés à prix de revient 0, produit `b`, poste `C`/`E`, etc.).
5. **Des anomalies d'intégrité existent** (devis validés à prix de revient 0, devis sans lignes, dossiers terminés sans étapes, mouvements de stock sans dossier). Elles ne prouvent pas à elles seules qu'une donnée est fictive, mais elles sont documentées au § 9.
6. **La sauvegarde Oracle n'est pas suffisante pour autoriser la Phase 4 en l'état** :
   - aucune exportation Data Pump (`.dmp`) récente n'a été trouvée ;
   - le répertoire `D:\Sauvegardes\Oracle` et l'objet `DIRECTORY DP_SGCE` attendus par `sauvegarde_oracle.ps1` n'existent pas ;
   - la variable `SGCE_ORACLE_PASSWORD` n'est pas définie ;
   - une **sauvegarde à froid** des fichiers de données existe dans `C:\Sauvegarde_Oracle_froid` (copie du 11–12 octobre 2026), mais elle est **antérieure aux dernières données** (30 novembre 2026) et sa restauration n'a pas été testée. Elle ne constitue donc pas la sauvegarde exploitable et à jour exigée avant suppression.

---

## 2. Méthode et limites

### 2.1 Ce qui a été fait

- Inventaire de tous les modèles Django et de leurs tables Oracle (`db_table`).
- Comptage de chaque table (ORM + `SELECT COUNT(*)`).
- Lecture des données métier : organismes, clients, commandes, devis, options, lignes, catalogue, matières, fournisseurs (absent du modèle), stock, dossiers, opérations, ateliers, factures, encaissements, IA, notifications, contrôles, messagerie, utilisateurs, séquences.
- Recherche des marqueurs de démonstration : `est_fictif`, préfixe `FIC-`, noms `Test`, `TEST_`, `Demo`, `Exemple`, `Sample`, `fictif`, `essai`, `tmp`, `dummy`, `fake`, `lorem`, `ipsum`.
- Recherche des noms d'une seule lettre (`a`, `b`, `c`, `C`, `E`, `s`) et des doublons.
- Cartographie des 61 contraintes de clé étrangère Oracle (`USER_CONSTRAINTS`).
- Vérification des dépendances réelles de chaque candidat (ORM + comptages).
- Vérification de l'état de la sauvegarde Oracle.

### 2.2 Ce qui n'a pas été fait

- Aucun `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `DROP`, `ALTER`.
- Aucune migration, aucun `manage.py migrate`.
- Aucune modification de modèle, de serializer, de vue, de route, de permission, de test ou de configuration.
- Aucun commit, aucun push, aucun changement de branche.
- Aucune suppression, désactivation ou archivage.
- Aucune modification des séquences ni des compteurs.

### 2.3 Limites

- L'absence de marqueur explicite ne prouve pas qu'une donnée est réelle ; inversement, un nom inhabituel ne prouve pas qu'elle est fictive. La classification B traduit cette incertitude.
- Les données ont été lues à un instant donné (1er décembre 2026). Toute écriture concurrente postérieure n'est pas couverte.
- Le modèle ne comporte pas de table « fournisseurs » distincte ; les achats/mouvements d'entrée sont portés par `MouvementStock`.
- Le champ `Notification.reference_objet_id` est **polymorphe** (il peut désigner une commande, un dossier, une étape…) et **n'est pas une clé étrangère**. Les correspondances d'ID entre catégories ne doivent pas être interprétées comme des dépendances.

---

## 3. Inventaire des tables et classification

| Module | Table Oracle | Modèle Django | Total | A | B | C | Commentaire |
|---|---|---|---:|---:|---:|---:|---|
| Système | `AUTH_PERMISSION` | `auth.Permission` | 144 | 0 | 0 | 144 | Référentiel des permissions — conserver |
| Système | `DJANGO_CONTENT_TYPE` | `contenttypes.ContentType` | 35 | 0 | 0 | 35 | Référentiel Django — conserver |
| Système | `DJANGO_MIGRATIONS` | `migrations.Migration` | 61 | 0 | 0 | 61 | Historique des migrations — conserver |
| Système | `DJANGO_SESSION` | `sessions.Session` | 5 | 0 | 0 | 5 | Sessions actives — conserver |
| Système | `DJANGO_ADMIN_LOG` | `admin.LogEntry` | 0 | 0 | 0 | 0 | Vide |
| Système | `AUTH_GROUP` | `auth.Group` | 0 | 0 | 0 | 0 | Vide |
| Système | `AUTH_GROUP_PERMISSIONS` | M2M | 0 | 0 | 0 | 0 | Vide |
| Système | `UTILISATEURS_GROUPS` | M2M | 0 | 0 | 0 | 0 | Vide |
| Système | `UTILISATEURS_USER_PERMISSIONS` | M2M | 0 | 0 | 0 | 0 | Vide |
| Utilisateurs | `UTILISATEURS` | `utilisateurs.Utilisateur` | 5 | 0 | 0 | 5 | Comptes réels — conserver impérativement |
| Référentiel | `ATELIERS` | `commandes.Atelier` | 2 | 0 | 0 | 2 | SPA / SPB — conserver |
| Référentiel | `ORGANISMES_CLIENTS` | `commandes.OrganismeClient` | 4 | 1 | 0 | 3 | 3 organismes réels + 1 placeholder `a` |
| Référentiel | `CLIENTS` | `commandes.Client` | 2 | 0 | 1 | 1 | Rabe (réel) + Matha (à examiner) |
| Référentiel | `FAMILLES_PRODUITS` | `catalogue.FamilleProduit` | 4 | 0 | 0 | 4 | Référentiel catalogue — conserver |
| Référentiel | `PRODUITS_CATALOGUE` | `catalogue.Produit` | 5 | 0 | 2 | 3 | `b` et `Registre…` à examiner |
| Référentiel | `COMPOSANTS_PRODUIT` | `catalogue.Composant` | 6 | 0 | 2 | 4 | `c` et `s` à examiner |
| Référentiel | `POSTES_DE_CHARGE` | `catalogue.PosteDeCharge` | 5 | 0 | 4 | 1 | `b`, `C`, `E`, doublon `Offset SPA` à examiner |
| Référentiel | `ARTICLES` | `commandes.Article` | 5 | 0 | 3 | 2 | 3 articles à examiner, 2 réels |
| Référentiel | `LIGNES_MATIERE_PREMIERE_COD444` | `catalogue.LigneMatierePremiere` | 5 | 0 | 1 | 4 | 1 ligne liée au composant `s` |
| Référentiel | `LIGNES_OPERATION_COMPOSANT` | `catalogue.LigneOperation` | 4 | 0 | 1 | 3 | 1 ligne liée au composant `s` |
| Référentiel | `HISTORIQUE_VALEURS_CATALOGUE` | `catalogue.ModificationValeurCatalogue` | 4 | 0 | 0 | 4 | Journal append-only — conserver |
| Commandes | `COMMANDES` | `commandes.Commande` | 77 | 60 | 17 | 0 | 60 fictives + 17 à examiner |
| Devis | `DEVIS` | `commandes.Devis` | 9 | 0 | 9 | 0 | Tous rattachés à des commandes B |
| Devis | `OPTIONS_DEVIS` | `commandes.OptionDevis` | 3 | 0 | 3 | 0 | Dépendances des devis B |
| Devis | `LIGNES_DEVIS` | `commandes.LigneDevis` | 9 | 0 | 9 | 0 | Dépendances des devis B |
| Devis | `LIGNES_MATIERE_DEVIS` | `commandes.LigneMatiereDevis` | 6 | 0 | 6 | 0 | Dépendances des lignes B |
| Devis | `LIGNES_OPERATION_DEVIS` | `commandes.LigneOperationDevis` | 5 | 0 | 5 | 0 | Dépendances des lignes B |
| Production | `DOSSIERS_FABRICATION` | `commandes.DossierFabrication` | 10 | 0 | 10 | 0 | Tous rattachés à des commandes B |
| Production | `ETAPES_PRODUCTION` | `commandes.EtapeProduction` | 5 | 0 | 5 | 0 | Dépendances des dossiers B |
| Production | `EXECUTIONS_OPERATION` | `commandes.ExecutionOperation` | 0 | 0 | 0 | 0 | Vide |
| Stock | `MOUVEMENTS_STOCK` | `commandes.MouvementStock` | 15 | 0 | 15 | 0 | Journal append-only, lié aux chaînes B |
| Facturation | `FACTURES` | `facturation.Facture` | 4 | 0 | 4 | 0 | Dépendances des dossiers B |
| Facturation | `FACTURES_ENCAISSEMENTS` | `facturation.EncaissementFacture` | 0 | 0 | 0 | 0 | Vide |
| IA | `ESTIMATIONS_IA` | `ia.EstimationIA` | 5 | 0 | 5 | 0 | Dépendances des devis B |
| Contrôle | `CONTROLES_PRIX_REVIENT` | `controle.ControlePrixRevient` | 3 | 0 | 3 | 0 | Dépendances des dossiers B |
| Contrôle | `CONTROLE_CORRECTIONS` | `controle.CorrectionControlePrixRevient` | 0 | 0 | 0 | 0 | Vide |
| Notifications | `NOTIFICATIONS` | `notifications.Notification` | 30 | 2 | 0 | 28 | 2 notifications de test |
| Messagerie | `MESSAGES_INTERNES` | `messagerie.Message` | 2 | 2 | 0 | 0 | 2 messages de test |
| Séquences | `SEQUENCES_COMPTEURS` | `commandes.SequenceCounter` | 4 | 0 | 0 | 4 | Compteurs — ne pas modifier |
| **TOTAL** | **39 tables** | — | **483** | **65** | **105** | **313** | — |

---

## 4. Catégorie A — Données de démonstration supprimables sous réserve de validation

**65 enregistrements.** Ils présentent un marqueur explicite et ne dépendent d'aucune donnée métier protégée.

| Module | Table | ID | Donnée | Motif | Dépendances | Risque | Recommandation |
|---|---|---|---|---|---|---|---|
| Commandes | `COMMANDES` | **88 à 147** (60 ID, voir annexe A) | 60 commandes `FIC-*` | `est_fictif = True` ; générées par `seed_historique` ; numéros `FIC-` ; dates antidatées ; toutes `LIVREE` | 0 devis, 0 dossier, 0 facture, 0 mouvement, 0 contrôle, 0 estimation IA | **Faible** | **Supprimer** après export CSV de sécurité |
| Organismes | `ORGANISMES_CLIENTS` | **41** | `a` | Nom d'une seule lettre ; type `MINISTERE` ; tous les champs facultatifs vides ; 0 commande ; 0 client | Aucune | **Faible** | **Supprimer** |
| Messagerie | `MESSAGES_INTERNES` | **42** | `Re : z dsds` | Contenu manifestement de test (`z dsds`) ; expéditeur Matha, destinataire Georges | Utilisateurs 1 et 21 (FK `PROTECT` côté utilisateurs, mais les utilisateurs sont conservés) | **Faible** | **Supprimer** |
| Messagerie | `MESSAGES_INTERNES` | **81** | `a` / `a` | Objet et contenu d'une seule lettre ; expéditeur Matha, destinataire Felicien | Utilisateurs 1 et 23 | **Faible** | **Supprimer** |
| Notifications | `NOTIFICATIONS` | **322, 324** | Réservation et alerte de seuil `TEST_SEUIL_PAPIER` | Générées par le test de seuil de stock ; message contient `TEST_SEUIL_PAPIER` | Article 101 et mouvement 121 (référence logique non FK) | **Faible** | **Supprimer** avec le test de seuil |

### Annexe A — Détail des 60 commandes fictives (ID 88 à 147)

Toutes les lignes ci-dessous vérifient : `est_fictif = True`, `numero` commençant par `FIC-`, `statut = LIVREE`, **0 devis, 0 dossier, 0 facture, 0 mouvement de stock, 0 contrôle, 0 estimation IA**. Elles sont toutes rattachées à l'organisme 21 (`Ministère du traveaux`), qui est conservé.

| ID | Numéro | Date commande | Type document | Quantité | Atelier |
|---:|---|---|---|---:|---|
| 88 | `FIC-0001-2679` | 2026-02-21 | AUTRE | 254 | SPA |
| 89 | `FIC-0002-4811` | 2025-12-02 | AUTRE | 4887 | SPA |
| 90 | `FIC-0003-7873` | 2025-01-01 | DOCUMENT_FIDUCIAIRE | 4647 | SPA |
| 91 | `FIC-0004-7924` | 2026-01-31 | BULLETIN_ANNONCES | 4877 | SPB |
| 92 | `FIC-0005-2519` | 2026-03-31 | FORMULAIRE_ADMINISTRATIF | 1323 | SPB |
| 93 | `FIC-0006-8527` | 2026-05-30 | CACHET_ADMINISTRATIF | 2990 | SPA |
| 94 | `FIC-0007-6925` | 2024-10-08 | DOCUMENT_FIDUCIAIRE | 3150 | SPA |
| 95 | `FIC-0008-2307` | 2025-09-20 | DOCUMENT_FIDUCIAIRE | 619 | SPA |
| 96 | `FIC-0009-3664` | 2025-07-05 | BULLETIN_ANNONCES | 3163 | SPA |
| 97 | `FIC-0010-2169` | 2024-08-13 | FORMULAIRE_ADMINISTRATIF | 1766 | SPB |
| 98 | `FIC-0011-5422` | 2025-06-20 | DOCUMENT_FIDUCIAIRE | 4425 | SPA |
| 99 | `FIC-0012-1525` | 2025-11-21 | AUTRE | 2706 | SPA |
| 100 | `FIC-0013-6155` | 2024-12-10 | FORMULAIRE_ADMINISTRATIF | 2243 | SPB |
| 101 | `FIC-0014-5339` | 2026-02-17 | BULLETIN_ANNONCES | 3291 | SPB |
| 102 | `FIC-0015-7543` | 2025-05-01 | BULLETIN_ANNONCES | 4648 | SPA |
| 103 | `FIC-0016-2796` | 2026-05-26 | FORMULAIRE_ADMINISTRATIF | 1183 | SPA |
| 104 | `FIC-0017-8668` | 2024-11-10 | BULLETIN_ANNONCES | 3508 | SPA |
| 105 | `FIC-0018-9797` | 2026-03-18 | DOCUMENT_FIDUCIAIRE | 4582 | SPB |
| 106 | `FIC-0019-5315` | 2026-07-10 | FORMULAIRE_ADMINISTRATIF | 963 | SPB |
| 107 | `FIC-0020-9317` | 2025-09-11 | DOCUMENT_FIDUCIAIRE | 4208 | SPA |
| 108 | `FIC-0021-1009` | 2025-01-16 | DOCUMENT_FIDUCIAIRE | 1302 | SPA |
| 109 | `FIC-0022-4923` | 2025-09-02 | DOCUMENT_FIDUCIAIRE | 4052 | SPB |
| 110 | `FIC-0023-2133` | 2025-03-03 | JOURNAL_OFFICIEL | 4697 | SPA |
| 111 | `FIC-0024-5342` | 2026-01-25 | DOCUMENT_FIDUCIAIRE | 1101 | SPA |
| 112 | `FIC-0025-4295` | 2024-08-06 | DOCUMENT_FIDUCIAIRE | 1785 | SPB |
| 113 | `FIC-0026-9479` | 2025-04-21 | AUTRE | 3318 | SPB |
| 114 | `FIC-0027-4770` | 2024-11-18 | CACHET_ADMINISTRATIF | 2080 | SPA |
| 115 | `FIC-0028-2104` | 2025-11-21 | DOCUMENT_FIDUCIAIRE | 108 | SPA |
| 116 | `FIC-0029-4510` | 2025-03-03 | JOURNAL_OFFICIEL | 630 | SPB |
| 117 | `FIC-0030-7669` | 2025-03-16 | DOCUMENT_FIDUCIAIRE | 4727 | SPA |
| 118 | `FIC-0031-8651` | 2025-05-19 | BULLETIN_ANNONCES | 844 | SPA |
| 119 | `FIC-0032-5073` | 2026-03-24 | AUTRE | 856 | SPA |
| 120 | `FIC-0033-8579` | 2025-10-01 | BULLETIN_ANNONCES | 4443 | SPA |
| 121 | `FIC-0034-1828` | 2026-04-04 | BULLETIN_ANNONCES | 3680 | SPA |
| 122 | `FIC-0035-7658` | 2026-01-24 | AUTRE | 814 | SPA |
| 123 | `FIC-0036-7209` | 2026-01-26 | CACHET_ADMINISTRATIF | 1801 | SPB |
| 124 | `FIC-0037-7930` | 2025-09-24 | JOURNAL_OFFICIEL | 2222 | SPB |
| 125 | `FIC-0038-9883` | 2026-05-15 | AUTRE | 1318 | SPB |
| 126 | `FIC-0039-3579` | 2025-01-16 | JOURNAL_OFFICIEL | 518 | SPB |
| 127 | `FIC-0040-7615` | 2025-11-15 | JOURNAL_OFFICIEL | 1572 | SPA |
| 128 | `FIC-0041-9565` | 2025-05-10 | JOURNAL_OFFICIEL | 4792 | SPA |
| 129 | `FIC-0042-7484` | 2025-10-15 | FORMULAIRE_ADMINISTRATIF | 1723 | SPB |
| 130 | `FIC-0043-1152` | 2026-04-30 | BULLETIN_ANNONCES | 3795 | SPB |
| 131 | `FIC-0044-6718` | 2026-02-28 | CACHET_ADMINISTRATIF | 650 | SPA |
| 132 | `FIC-0045-5956` | 2025-01-03 | JOURNAL_OFFICIEL | 3077 | SPA |
| 133 | `FIC-0046-5333` | 2026-02-26 | DOCUMENT_FIDUCIAIRE | 4593 | SPA |
| 134 | `FIC-0047-6617` | 2025-12-10 | JOURNAL_OFFICIEL | 4582 | SPA |
| 135 | `FIC-0048-2512` | 2026-05-22 | BULLETIN_ANNONCES | 4190 | SPB |
| 136 | `FIC-0049-5291` | 2026-03-02 | AUTRE | 2316 | SPB |
| 137 | `FIC-0050-2232` | 2026-03-21 | BULLETIN_ANNONCES | 4569 | SPB |
| 138 | `FIC-0051-3426` | 2024-12-25 | AUTRE | 4519 | SPA |
| 139 | `FIC-0052-6862` | 2026-06-03 | CACHET_ADMINISTRATIF | 392 | SPA |
| 140 | `FIC-0053-3532` | 2025-05-23 | BULLETIN_ANNONCES | 892 | SPA |
| 141 | `FIC-0054-7745` | 2025-08-07 | BULLETIN_ANNONCES | 1500 | SPA |
| 142 | `FIC-0055-1634` | 2025-06-17 | AUTRE | 2235 | SPA |
| 143 | `FIC-0056-4728` | 2025-09-04 | CACHET_ADMINISTRATIF | 1684 | SPA |
| 144 | `FIC-0057-5573` | 2026-05-03 | BULLETIN_ANNONCES | 1632 | SPA |
| 145 | `FIC-0058-3925` | 2025-10-19 | FORMULAIRE_ADMINISTRATIF | 4442 | SPB |
| 146 | `FIC-0059-8149` | 2025-08-26 | DOCUMENT_FIDUCIAIRE | 363 | SPB |
| 147 | `FIC-0060-8144` | 2026-05-29 | DOCUMENT_FIDUCIAIRE | 3205 | SPA |

---

## 5. Catégorie B — Données à examiner avant toute suppression

**105 enregistrements.** Ils ne portent pas de marqueur de démonstration explicite, mais plusieurs indices (noms d'une lettre, lots créés le même jour, devis à prix de revient 0, données incomplètes, commentaires « Test ») justifient une validation métier. **Ils sont conservés par défaut.**

### 5.1 Commandes non fictives (17)

| ID | Numéro | Date | Statut | Qté | Organisme | Indice de suspicion | Dépendances principales | Risque | Recommandation |
|---:|---|---|---|---:|---|---|---|---|---|
| 1 | `CMD-2026-0001` | 2026-07-22 | EN_ATTENTE | 1 | Ministère de la Santé | **Fort** : première commande, quantité 1, type `AUTRE`, aucun devis, aucun dossier | Aucune | Faible | Examiner ; probable test initial |
| 148 | `CMD-2026-0025` | 2026-07-23 11:11 | EN_PRODUCTION | 800 | Ministère de la Santé | **Fort** : lot de 5 commandes créées en 30 min, même type, même quantité | Dossier 22, facture 43, mouvement 41 | Moyen | Examiner le lot 0025–0029 |
| 149 | `CMD-2026-0026` | 2026-07-23 11:21 | EN_PRODUCTION | 800 | Ministère de la Santé | **Fort** : même lot | Dossier 24 | Moyen | Examiner le lot |
| 150 | `CMD-2026-0027` | 2026-07-23 11:29 | VALIDEE | 800 | Ministère de la Santé | **Fort** : même lot | Dossier 23, facture 44 | Moyen | Examiner le lot |
| 151 | `CMD-2026-0028` | 2026-07-23 11:40 | VALIDEE | 800 | Ministère de la Santé | **Fort** : même lot | Dossier 102 | Moyen | Examiner le lot |
| 261 | `CMD-2026-0029` | 2026-07-27 | LIVREE | 500 | Ministère de la Santé | **Fort** : même période, même type, sans devis | Dossier 1, factures 1 et 21, mouvement 2 | Moyen | Examiner le lot |
| 282 | `CMD-2026-0002` | 2026-08-31 | EN_PRODUCTION | 1 | Ministère du traveaux | **Fort** : quantité 1, sans devis | Dossier 101 | Moyen | Examiner |
| 303 | `CMD-2026-0005` | 2026-09-01 | VALIDEE | 2 | Ministère du traveaux | **Fort** : produit `b`, devis validé à prix de revient 0 | Devis 304, dossier 41, contrôle 21 | **Élevé** | Examiner ; ne pas supprimer sans traiter le devis/contrôle |
| 321 | `CMD-2026-0008` | 2026-09-03 | EN_PRODUCTION | 3 | Ministère du traveaux | **Fort** : produit `b`, devis validé à prix de revient 0 | Devis 321, dossier 61, contrôle 22, estimation IA 81, mouvement 63 | **Élevé** | Examiner |
| 341 | `CMD-2026-0009` | 2026-09-09 | VALIDEE | 1 | Ministère de la Santé | **Fort** : produit `b`, devis validé à prix de revient 0 | Devis 341, dossier 81, contrôle 61, estimation IA 101, mouvement 101 | **Élevé** | Examiner |
| 361 | `CMD-2026-0010` | 2026-10-19 | EN_ATTENTE | 5000 | Direction Générale des Impôts | Moyen : devis sans lignes | Devis 361, option 1, estimation IA 121 | Moyen | Examiner |
| 381 | `CMD-2026-0011` | 2026-10-26 | EN_ATTENTE | 5000 | Direction Générale des Impôts | Moyen : devis sans lignes | Devis 381, estimation IA 141 | Moyen | Examiner |
| 401 | `CMD-2026-0012` | 2026-11-02 | EN_ATTENTE | 10000 | Ministère de la Santé | Moyen : données récentes, produit `Brochure A4` | Devis 401, option 21 | Moyen | Conserver par défaut ; confirmer |
| 421 | `CMD-2026-0013` | 2026-11-03 | EN_ATTENTE | 1000 | Ministère de la Santé | Moyen : aucun devis, aucun dossier | Aucune | Faible | Conserver par défaut ; confirmer |
| 441 | `CMD-2026-0014` | 2026-11-05 | EN_PRODUCTION | 100 | Direction Générale des Impôts | Moyen : données récentes, dossier en cours | Devis 422, dossier 141, mouvement 141, étape 161 | Moyen | Conserver par défaut ; confirmer |
| 461 | `CMD-2026-0015` | 2026-11-05 | EN_ATTENTE | 200 | Direction Générale des Impôts | Moyen : données récentes | Devis 441, option 41 | Moyen | Conserver par défaut ; confirmer |
| 481 | `CMD-2026-0016` | 2026-11-30 | EN_ATTENTE | 1000 | Direction Générale des Impôts | Moyen : dernière commande créée | Devis 461 | Moyen | Conserver par défaut ; confirmer |

### 5.2 Devis, production, facturation, IA et contrôles liés aux commandes B

Ces enregistrements sont les **dépendances directes** des 17 commandes ci-dessus. Ils ne peuvent pas être supprimés séparément sans casser une chaîne métier. Ils sont classés B avec leurs commandes.

| Module | Table | ID | Donnée | Motif / indice | Dépendances | Risque | Recommandation |
|---|---|---|---|---|---|---|---|
| Devis | `DEVIS` | 304, 321, 341 | Devis validés à **prix de revient 0** | Anomalie métier : un devis validé ne devrait pas avoir un PR nul ; produit `b` | Commandes 303, 321, 341 ; lignes 4/21/41 ; contrôles 21/22/61 | **Élevé** | Examiner en priorité |
| Devis | `DEVIS` | 361, 381 | Devis **sans aucune ligne** | Devis incomplets, non validés | Commandes 361, 381 ; estimations 121/141 | Moyen | Examiner |
| Devis | `DEVIS` | 401, 422, 441, 461 | Devis récents avec lignes/options | Aucun marqueur explicite ; données récentes | Commandes 401, 441, 461, 481 | Moyen | Conserver par défaut |
| Devis | `OPTIONS_DEVIS` | 1, 21, 41 | Options de devis | Dépendances des devis B | Devis 361, 401, 441 | Moyen | Conserver tant que le devis parent est B |
| Devis | `LIGNES_DEVIS` | 4, 21, 41, 61, 81, 101, 102, 121, 122 | Lignes de devis | Dépendances des devis B | Devis B ; contrôles 21/22/61 | **Élevé** | Conserver tant que le devis parent est B |
| Devis | `LIGNES_MATIERE_DEVIS` | 1, 21, 41, 42, 61, 62 | Détail matière des lignes | Dépendances des lignes B | Articles 1, 21, 81 | **Élevé** | Conserver |
| Devis | `LIGNES_OPERATION_DEVIS` | 1, 21, 22, 41, 42 | Détail opération des lignes | Dépendances des lignes B | Postes 21, 61 | **Élevé** | Conserver |
| Production | `DOSSIERS_FABRICATION` | 1, 22, 23, 24, 41, 61, 81, 101, 102, 141 | Dossiers de fabrication | Dépendances des commandes B ; 6 dossiers `TERMINE` sans étapes | Commandes B ; factures ; mouvements ; contrôles | **Élevé** | Conserver tant que la commande parente est B |
| Production | `ETAPES_PRODUCTION` | 61, 81, 121, 142, 161 | Étapes de production | Dépendances des dossiers B | Dossiers 23, 41, 81, 141 | Moyen | Conserver |
| Stock | `MOUVEMENTS_STOCK` | 1, 2, 21, 22, 23, 24, 25, 41, 61, 62, 63, 81, 101, 121, 141 (15) | Mouvements de stock | Journal append-only ; dépendances des articles/dossiers B ; le 121 est le test `TEST_SEUIL_PAPIER` | Articles 1, 21, 81, 101 ; dossiers B | **Élevé** | **Ne pas supprimer** ; utiliser un mouvement inverse |
| Facturation | `FACTURES` | 1, 21, 43, 44 | Factures proforma/définitive | Dépendances des dossiers B | Dossiers 1, 22, 23 | **Élevé** | Conserver tant que le dossier parent est B |
| IA | `ESTIMATIONS_IA` | 64, 81, 101, 121, 141 | Estimations IA | Dépendances des devis B | Devis 304, 321, 341, 361, 381 | Moyen | Conserver tant que le devis parent est B |
| Contrôle | `CONTROLES_PRIX_REVIENT` | 21, 22, 61 | Fiches de contrôle | Commentaires « Test normal » / « Test écart RG37 » pour 21 et 22 ; dépendances des dossiers B | Dossiers 41, 61, 81 ; lignes de devis 4, 21, 41 | **Élevé** | Examiner ; conserver par défaut |

### 5.3 Catalogue, articles, postes et client à examiner

| Module | Table | ID | Donnée | Motif / indice | Dépendances | Risque | Recommandation |
|---|---|---|---|---|---|---|---|
| Catalogue | `PRODUITS_CATALOGUE` | **2** | `b` | Nom d'une lettre ; description vide ; utilisé par 3 devis validés | 3 devis (304, 321, 341), composant 21, lignes de devis | **Élevé** | Conserver tant que les devis 304/321/341 ne sont pas tranchés |
| Catalogue | `COMPOSANTS_PRODUIT` | **21** | `c` | Nom d'une lettre ; aucun ligne catalogue ; utilisé par 3 lignes de devis | Produit 2, lignes de devis 4/21/41 | **Élevé** | Conserver tant que le produit 2 est B |
| Catalogue | `PRODUITS_CATALOGUE` | **41** | `Registre de renseignement` | Référence `Optionnel` ; composant `s` d'une lettre | Devis 422, composant 81 | Moyen | Examiner |
| Catalogue | `COMPOSANTS_PRODUIT` | **81** | `s` | Nom d'une lettre ; porte une nomenclature et une gamme | Produit 41, lignes de devis 81 | Moyen | Examiner |
| Catalogue | `POSTES_DE_CHARGE` | **1** | `b` | Nom d'une lettre ; **inutilisé** (0 ligne, 0 étape, 0 exécution) | Aucune | Faible | Examiner ; candidat à la suppression si confirmé test |
| Catalogue | `POSTES_DE_CHARGE` | **21** | `C` | Nom d'une lettre ; utilisé par 1 ligne catalogue et 2 lignes de devis | Composant 102, lignes de devis 22/42 | Moyen | Conserver tant que les devis B existent |
| Catalogue | `POSTES_DE_CHARGE` | **22** | `E` | Nom d'une lettre ; utilisé par 1 ligne catalogue | Composant 62 (produit 22 `Carnet`) | Moyen | Examiner |
| Catalogue | `POSTES_DE_CHARGE` | **62** | `Offset SPA` | **Doublon** exact du poste 61 (`Offset SPA`, 3,00 Ar/h) ; utilisé uniquement par l'historique | Historique 1 (référence logique) | Moyen | Examiner ; ne pas supprimer sans décider du doublon |
| Stock | `ARTICLES` | **21** | `Papier test A4` | Nom contient `test` ; utilisé par 2 lignes catalogue et 1 ligne de devis | Composants 61/62, ligne de devis 1, mouvement 61 | **Élevé** | Conserver tant que le devis 401 n'est pas tranché |
| Stock | `ARTICLES` | **61** | `Encre noir` | Métadonnées incohérentes (`type_encre = za`, `type_film = za`) ; **inutilisé** | Aucune ligne, aucun mouvement | Faible | Examiner ; candidat à la suppression si confirmé test |
| Stock | `ARTICLES` | **101** | `TEST_SEUIL_PAPIER` | Nom explicite `TEST` ; mouvement `Test seuil` ; réservation sans dossier | Mouvement 121, notifications 322/324 | Moyen | Examiner avec le mouvement 121 |
| Stock | `MOUVEMENTS_STOCK` | **121** | `RESERVATION 85 TEST_SEUIL_PAPIER` | Commentaire `Test seuil` ; réservation **sans dossier** (viole la règle métier) | Article 101 | Moyen | **Ne pas supprimer** (journal append-only) ; créer un mouvement `LIBERATION` puis décider |
| Clients | `CLIENTS` | **21** | `Matha` | Client nommé comme l'administrateur ; 0 commande ; créé après les autres | Organisme 1 | Faible | Examiner ; probable client de test |

---

## 6. Catégorie C — Données à conserver impérativement

**313 enregistrements**, dont **245 lignes système** et **68 lignes de référence/métier**. Elles ne doivent pas être supprimées.

### 6.1 Comptes, rôles et système

| Élément | ID / volume | Justification |
|---|---|---|
| Utilisateurs | 1 (`Matha`, ADMIN), 21 (`Georges`, AGENT_SDO), 22 (`Fiacre`, CHEF_ATELIER), 23 (`Felicien`, MAGASINIER), 161 (`Keylor`, AGENT_SDO) | Comptes réels, rôles et permissions ; ne jamais supprimer |
| Permissions | 144 | Référentiel Django |
| Content types | 35 | Référentiel Django |
| Migrations | 61 | Historique des migrations |
| Sessions | 5 | Sessions actives |
| Groupes / M2M | 0 | — |
| Séquences | 1 (`DOS-2026` = 10), 2 (`DEF-2026` = 1), 3 (`PRO-2026` = 3), 21 (`CMD-2026` = 16) | Compteurs métier ; ne pas modifier sans nécessité démontrée |

### 6.2 Référentiel et données métier à conserver

| Module | Table | ID | Donnée | Justification |
|---|---|---|---|---|
| Ateliers | `ATELIERS` | 1, 2 | SPA, SPB | Ateliers réels de référence (RG6) |
| Organismes | `ORGANISMES_CLIENTS` | 1, 21, 61 | Ministère de la Santé, Ministère du traveaux, Direction Générale des Impôts | Organismes clients réels ; l'organisme 21 reste même après suppression des 60 fictives |
| Clients | `CLIENTS` | 1 | Rabe (Direction Générale des Impôts) | Client réel, 3 commandes |
| Articles | `ARTICLES` | 1, 81 | Papier offset 80g, Papier offset 50g | Articles utilisés par le catalogue, les devis et le stock |
| Familles | `FAMILLES_PRODUITS` | 1, 2, 22, 23 | BROCHURE, FEUILLE_VOLANTE, MAGAZINE_LIVRE, CARNET_REGISTRE | Référentiel catalogue |
| Produits | `PRODUITS_CATALOGUE` | 21, 22, 61 | Brochure A4, Carnet, Certificat d'origine | Produits de référence ; le produit 61 a une référence `optionnel` à vérifier mais reste plausible |
| Composants | `COMPOSANTS_PRODUIT` | 61, 62, 101, 102 | Couverture, Carnet, Couverture, intercalaire | Composants de référence |
| Postes | `POSTES_DE_CHARGE` | 61 | Offset SPA | Poste réel utilisé par le catalogue, les devis et une étape |
| Historique | `HISTORIQUE_VALEURS_CATALOGUE` | 1, 2, 21, 22 | Journal des prix/coûts | Journal append-only, lecture seule (RG37) |
| Notifications | `NOTIFICATIONS` | 28 autres | Notifications métier | Historique des événements réels ; conserver |
| Lignes catalogue | `LIGNES_MATIERE_PREMIERE_COD444` | 41, 42, 81, 82 | Nomenclatures | Référentiel catalogue |
| Lignes catalogue | `LIGNES_OPERATION_COMPOSANT` | 42, 81, 82 | Gammes | Référentiel catalogue |
| Toutes les autres | — | — | Tables système et référentiels | Ne pas toucher |

---

## 7. Dépendances et contraintes de clés étrangères

L'audit a relevé **61 contraintes de clé étrangère** dans le schéma Oracle. Les règles de suppression portées par Django sont les suivantes :

### 7.1 Relations `PROTECT` (suppression du parent refusée)

| Parent | Enfant | Conséquence |
|---|---|---|
| `OrganismeClient` | `Client`, `Commande` | Impossible de supprimer un organisme qui a des clients ou des commandes |
| `Client` | `Commande` | Impossible de supprimer un client qui a des commandes |
| `Produit` | `Devis` | Impossible de supprimer un produit utilisé par un devis |
| `Composant` | `LigneDevis`, `ControlePrixRevient` | Impossible de supprimer un composant utilisé |
| `PosteDeCharge` | `LigneOperation`, `LigneOperationDevis`, `EtapeProduction`, `ExecutionOperation` | Impossible de supprimer un poste utilisé |
| `Article` | `LigneMatierePremiere`, `LigneMatiereDevis`, `MouvementStock` | Impossible de supprimer un article utilisé |
| `DossierFabrication` | `Facture` | Impossible de supprimer un dossier facturé |
| `Facture` | `EncaissementFacture` | Impossible de supprimer une facture encaissée |
| `LigneDevis` | `ControlePrixRevient` | Impossible de supprimer une ligne contrôlée |
| `LigneOperationDevis` | `ExecutionOperation` | Impossible de supprimer une ligne exécutée |
| `MouvementStock` | — | `delete()` est **interdit** par le modèle : utiliser un mouvement inverse |

### 7.2 Relations `CASCADE` (à ne jamais utiliser sans contrôle)

| Parent | Enfant | Conséquence |
|---|---|---|
| `Commande` | `Devis`, `DossierFabrication` | Une suppression de commande entraînerait ses devis et dossiers |
| `Devis` | `OptionDevis`, `LigneDevis`, `EstimationIA` | Une suppression de devis entraînerait ses lignes/options/estimations |
| `LigneDevis` | `LigneMatiereDevis`, `LigneOperationDevis` | Une suppression de ligne entraînerait son détail |
| `DossierFabrication` | `EtapeProduction`, `ExecutionOperation`, `ControlePrixRevient` | Une suppression de dossier entraînerait ses étapes/exécutions/contrôles |
| `Utilisateur` | `Notification`, `Message` | Ne jamais supprimer un utilisateur |

> **Règle retenue pour la Phase 4 :** ne jamais s'appuyer sur le `CASCADE` Django. Supprimer explicitement les enfants validés, du plus profond au plus haut, avec vérification après chaque opération.

---

## 8. Risques identifiés

| Risque | Description | Niveau | Mitigation |
|---|---|---|---|
| Suppression d'une donnée réelle | Les 17 commandes non fictives et leurs chaînes ne sont pas prouvées fictives | **Élevé** | Les classer B et attendre une validation métier nominative |
| Cascade non maîtrisée | `Commande` → `Devis`/`Dossier` ; `Dossier` → `Étapes`/`Contrôles` | **Élevé** | Suppression enfant par enfant, IDs explicites, transaction, vérification |
| Perte de la traçabilité stock | `MouvementStock` est append-only et alimente le stock | **Élevé** | Ne jamais supprimer ; utiliser un mouvement inverse (`LIBERATION`) |
| Perte de la traçabilité comptable | `Facture` et `EncaissementFacture` sont protégés | **Élevé** | Conserver tant que le dossier parent n'est pas validé pour suppression |
| Perte de la traçabilité d'audit | `HistoriqueValeursCatalogue` et `CorrectionControlePrixRevient` sont en lecture seule | **Élevé** | Ne jamais supprimer |
| Suppression d'un compte | Les utilisateurs sont liés aux commandes, devis, contrôles, messages | **Élevé** | Ne jamais supprimer un utilisateur |
| Perte du référentiel | Produits, composants, postes, articles, ateliers, organismes | **Élevé** | Conserver les référentiels ; ne supprimer que sur validation explicite |
| Sauvegarde insuffisante | Pas d'export Data Pump récent et vérifié | **Bloquant** | Créer et vérifier une sauvegarde avant toute suppression |
| Doublon de poste | `Offset SPA` existe en 61 et 62 | Moyen | Décider du doublon avant toute suppression ; ne pas casser l'historique |
| Données incohérentes | Devis validés à PR 0, devis sans lignes, dossiers terminés sans étapes | Moyen | Ne pas confondre incohérence et fictivité ; analyser au cas par cas |

---

## 9. Anomalies d'intégrité constatées (lecture seule)

Ces anomalies sont signalées pour l'analyse métier. **Elles ne constituent pas une autorisation de suppression.**

1. **3 devis validés avec `prix_revient = 0`** : devis 304 (`CMD-2026-0005`), 321 (`CMD-2026-0008`), 341 (`CMD-2026-0009`). Un devis validé à prix de revient nul est contraire à la logique de chiffrage (RG27/RG36) et suggère un scénario de test.
2. **2 devis sans aucune ligne** : devis 361 (`CMD-2026-0010`) et 381 (`CMD-2026-0011`).
3. **6 dossiers `TERMINE` sans étape de production** : dossiers 1, 22, 24, 61, 101, 102. Certains ont des factures, ce qui rend la traçabilité incomplète.
4. **3 mouvements de stock `RESERVATION`/`SORTIE` sans dossier** : mouvements 121 (test), 24 et 23. Les mouvements 23 et 24 sont antérieurs à la règle « dossier obligatoire » ; le mouvement 121 est un test explicite.
5. **Doublon de poste** : `Offset SPA` (61 et 62), même coût horaire 3,00 Ar/h ; le 62 n'est référencé que par l'historique.
6. **Métadonnées d'articles incohérentes** : `Encre noir` (61) a `type_encre = za` et `type_film = za` ; `Papier offset 50g` (81) a `type_encre = c` et `type_film = C`.
7. **Noms d'une seule lettre** : organisme `a` (41), produit `b` (2), composant `c` (21), composant `s` (81), postes `b` (1), `C` (21), `E` (22).
8. **Références produit `Optionnel` / `optionnel`** : produits 41 et 61 ; à confirmer comme références réelles ou valeurs de test.

---

## 10. État de la sauvegarde Oracle — point bloquant

### 10.1 Constats

| Élément | État |
|---|---|
| Export Data Pump `.dmp` récent | **Aucun trouvé** (recherche dans `C:\Oracle\...\dpdump`, `C:\Sauvegarde_Oracle_froid`, `C:\Sauvegarde_SGCE_INM`, dépôt) |
| Répertoire `D:\Sauvegardes\Oracle` (attendu par `sauvegarde_oracle.ps1`) | **Absent** (lecteur `D:` inexistant) |
| Objet Oracle `DIRECTORY DP_SGCE` | **Absent** ; seul `DATA_PUMP_DIR` existe (`C:\Oracle\product\26ai\26ai\admin\free\dpdump`) |
| Variable `SGCE_ORACLE_PASSWORD` | **Non définie dans la session courante** (à définir avant toute sauvegarde) |
| Sauvegarde à froid `C:\Sauvegarde_Oracle_froid` | **Présente** (copie de fichiers de données, control files, redo logs, spfile ; 4,84 Go ; 11–12 octobre 2026) |
| Fraîcheur de la sauvegarde à froid | **Antérieure** aux dernières données (30 novembre 2026) ; une restauration perdrait les données postérieures |
| Procédure de restauration testée | **Non** |

### 10.2 Conclusion

**La Phase 4 ne peut pas commencer en l'état.** La sauvegarde à froid existante ne satisfait pas les exigences :
- elle n'est pas une exportation logique récente ;
- elle est antérieure aux dernières données ;
- sa restauration n'a pas été vérifiée.

### 10.3 Procédure recommandée avant toute suppression (à exécuter après votre autorisation)

1. Créer l'objet `DIRECTORY DP_SGCE` pointant vers un répertoire dédié (par exemple `D:\Sauvegardes\Oracle` ou un répertoire existant), ou utiliser `DATA_PUMP_DIR`.
2. Définir `SGCE_ORACLE_PASSWORD` dans la session.
3. Exécuter un export Data Pump complet du schéma `MATHA` :
   ```powershell
   expdp MATHA/<mot_de_passe>@localhost:1521/FREEPDB1 `
     schemas=MATHA directory=DP_SGCE `
     dumpfile=sgce_avant_nettoyage_YYYYMMDD_HHMM.dmp `
     logfile=sgce_avant_nettoyage_YYYYMMDD_HHMM.log
   ```
4. Vérifier que le `.dmp` et le `.log` existent, que le log ne contient pas d'erreur, et que la taille est cohérente.
5. Tester la restauration sur une base ou un schéma de recette (ou au minimum vérifier la procédure `impdp` avec `CONTENT=METADATA_ONLY` / `SQLFILE`).
6. Exporter en CSV les 65 ID de la catégorie A (et, le cas échéant, les ID B validés) pour disposer d'une trace lisible.
7. Ne lancer la Phase 4 qu'après confirmation écrite de votre part.

---

## 11. Ordre de suppression recommandé (si la catégorie A est autorisée)

> **Aucune de ces opérations n'a été exécutée.** Elles sont proposées pour la Phase 4.

### Étape 0 — Préparation

- Sauvegarde Data Pump vérifiée (voir § 10.3).
- Export CSV des 65 ID de la catégorie A.
- Relevé des counts initiaux (voir § 3).
- Transaction ouverte ; aucune suppression hors transaction.

### Étape 1 — Nettoyage des dépendances légères de la catégorie A

1. Supprimer les notifications **322** et **324**.
2. Supprimer les messages **42** et **81**.
3. Vérifier : `Notification.objects.filter(id__in=[322,324]).count() == 0` ; `Message.objects.filter(id__in=[42,81]).count() == 0`.

### Étape 2 — Organisme placeholder

4. Supprimer l'organisme **41** (`a`).
5. Vérifier : 0 client, 0 commande rattachés ; `OrganismeClient.objects.filter(id=41).exists() == False`.

### Étape 3 — Commandes fictives

6. Pour chaque ID de **88 à 147** :
   - vérifier `est_fictif == True` ;
   - vérifier 0 devis, 0 dossier, 0 facture, 0 mouvement, 0 contrôle ;
   - supprimer l'enregistrement ;
   - vérifier l'absence.
7. Vérifier le total : `Commande.objects.filter(est_fictif=True).count() == 0` et `Commande.objects.count() == 17`.
8. Vérifier que l'organisme 21 et ses 3 commandes non fictives sont intacts.

### Étape 4 — Vérifications finales

- Counts de toutes les tables (comparer au § 3).
- Intégrité référentielle : aucune FK orpheline.
- Connexion Oracle et `manage.py check`.
- Tests backend et frontend.
- Tableaux de bord, calculs de coûts, relations commandes/devis/dossiers, stock, factures/paiements.

### Ce qu'il ne faut pas faire

- Pas de `TRUNCATE TABLE`.
- Pas de `DELETE FROM commandes` sans filtre.
- Pas de suppression en cascade non maîtrisée.
- Pas de suppression des mouvements de stock, des factures, des contrôles, des historiques, des utilisateurs, des séquences.
- Pas de modification des tables, schémas, séquences ou migrations.

---

## 12. Décision demandée

Merci de valider explicitement, point par point :

1. **Catégorie A (65 enregistrements)** :
   - [ ] Les **60 commandes fictives ID 88 à 147** (`FIC-*`, `est_fictif=True`).
   - [ ] L'**organisme 41** (`a`).
   - [ ] Les **messages 42 et 81**.
   - [ ] Les **notifications 322 et 324**.
2. **Catégorie B (105 enregistrements)** :
   - [ ] Confirmer que les **17 commandes non fictives** et leurs chaînes doivent être **conservées** (recommandation par défaut) ;
   - [ ] ou indiquer **nommément** les ID à supprimer après examen.
3. **Sauvegarde** :
   - [ ] Confirmer la création et la vérification d'une sauvegarde Data Pump **avant** toute suppression ;
   - [ ] ou fournir le chemin d'une sauvegarde existante déjà vérifiée.

**Tant que ces validations ne sont pas reçues, je ne supprimerai, ne modifierai et n'archiverai aucun enregistrement.**

---

## 13. Annexes

### Annexe B — Counts initiaux complets (39 tables)

| Table | Count |
|---|---:|
| `ARTICLES` | 5 |
| `ATELIERS` | 2 |
| `AUTH_GROUP` | 0 |
| `AUTH_GROUP_PERMISSIONS` | 0 |
| `AUTH_PERMISSION` | 144 |
| `CLIENTS` | 2 |
| `COMMANDES` | 77 |
| `COMPOSANTS_PRODUIT` | 6 |
| `CONTROLE_CORRECTIONS` | 0 |
| `CONTROLES_PRIX_REVIENT` | 3 |
| `DEVIS` | 9 |
| `DJANGO_ADMIN_LOG` | 0 |
| `DJANGO_CONTENT_TYPE` | 35 |
| `DJANGO_MIGRATIONS` | 61 |
| `DJANGO_SESSION` | 5 |
| `DOSSIERS_FABRICATION` | 10 |
| `ESTIMATIONS_IA` | 5 |
| `ETAPES_PRODUCTION` | 5 |
| `EXECUTIONS_OPERATION` | 0 |
| `FACTURES` | 4 |
| `FACTURES_ENCAISSEMENTS` | 0 |
| `FAMILLES_PRODUITS` | 4 |
| `HISTORIQUE_VALEURS_CATALOGUE` | 4 |
| `LIGNES_DEVIS` | 9 |
| `LIGNES_MATIERE_DEVIS` | 6 |
| `LIGNES_MATIERE_PREMIERE_COD444` | 5 |
| `LIGNES_OPERATION_COMPOSANT` | 4 |
| `LIGNES_OPERATION_DEVIS` | 5 |
| `MESSAGES_INTERNES` | 2 |
| `MOUVEMENTS_STOCK` | 15 |
| `NOTIFICATIONS` | 30 |
| `OPTIONS_DEVIS` | 3 |
| `ORGANISMES_CLIENTS` | 4 |
| `POSTES_DE_CHARGE` | 5 |
| `PRODUITS_CATALOGUE` | 5 |
| `SEQUENCES_COMPTEURS` | 4 |
| `UTILISATEURS` | 5 |
| `UTILISATEURS_GROUPS` | 0 |
| `UTILISATEURS_USER_PERMISSIONS` | 0 |
| **TOTAL** | **483** |

### Annexe C — Source des marqueurs de démonstration

- `sgce_backend/apps/commandes/management/commands/seed_historique.py` : génère des commandes `est_fictif=True`, numéros `FIC-*`, pour l'organisme « Organisme fictif (test IA) ».
- `sgce_backend/apps/commandes/models.py` : champ `Commande.est_fictif` documenté comme « Commande generee artificiellement pour entrainer le modele IA en l'absence d'historique reel ».
- `sgce_backend/apps/commandes/management/commands/seed_ateliers.py` : crée les ateliers de référence SPA/SPB (à conserver).
- `sgce_backend/apps/commandes/management/commands/reparer_devis_historiques.py` : exclut par défaut les commandes `est_fictif=True`.

> **Note :** l'organisme « Organisme fictif (test IA) » mentionné dans `seed_historique.py` n'existe plus dans la base actuelle. Les 60 commandes fictives sont rattachées à l'organisme 21 (`Ministère du traveaux`). La suppression des commandes ne supprime pas cet organisme.

---

**Fin du rapport — Phase 1. Aucune suppression effectuée.**
