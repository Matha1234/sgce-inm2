# Rapport de sauvegarde — base Oracle MATHA

**Projet :** GCFCR-INM — Gestion des Coûts, de la Fabrication et du Contrôle du Prix de Revient pour l’Imprimerie Nationale
**Date de la sauvegarde :** 3 décembre 2026, 06:10–06:37 (heure locale)
**Base concernée :** Oracle AI Database 26ai Free, service `FREEPDB1`, schéma applicatif `MATHA`
**Hôte :** `DESKTOP-VF4M42J`
**Version Oracle :** 23.26.0.0.0
**Mode de journalisation :** `NOARCHIVELOG`

---

## 1. Synthèse

| Opération | Statut |
|---|---|
| Export Data Pump du schéma `MATHA` | **RÉUSSI** |
| Vérification de l’intégrité de l’export | **RÉUSSI** |
| Sauvegarde du volume des médias Docker | **RÉUSSI** |
| Sauvegarde des fichiers de configuration | **RÉUSSI** |
| Restauration réelle dans un schéma isolé | **RÉUSSI** |
| Connexion Django sur le schéma restauré | **RÉUSSI** |
| Sauvegarde physique complète du CDB avec RMAN | **NON EXÉCUTÉ** |

**Conclusion :** la sauvegarde du schéma applicatif `MATHA` est réalisée, vérifiée et **restaurable**. La restauration a été testée dans un schéma Oracle isolé, puis ce schéma de test a été supprimé. Aucune donnée de `MATHA` n’a été modifiée par le test de restauration.

> **Point de vigilance constaté avant la sauvegarde :** la base `MATHA` contenait déjà les migrations `commandes.0019_correction_oracle_nif_stat` et `ia.0004_alter_estimationia_methode`, ainsi que les six estimations `CATALOGUE` des devis historiques. La sauvegarde est donc une photographie de l’état **déjà migré**, et non une sauvegarde antérieure aux migrations. Aucune commande `migrate` n’a été exécutée pendant cette intervention ; ce constat provient de la lecture de `django_migrations` et des tables `DEVIS` / `ESTIMATIONS_IA`.

---

## 2. Emplacement de la sauvegarde

```text
backups/MATHA/2026-12-03_06-10-23/
├── application/
│   └── media_data.tar.gz
├── configuration/
│   ├── .env
│   ├── docker-compose.yml
│   ├── nginx.conf
│   ├── certs/
│   └── certs-ca/
├── export/
│   └── MATHA_20261203_061023_01.DMP
├── logs/
│   ├── MATHA_20261203_061023_export.log
│   └── MATHA_restore_test_20261203.log
├── verification/
│   ├── SHA256SUMS.txt
│   ├── comportement_index_nif.txt
│   ├── connexion_django_restauration.txt
│   └── restauration_isolee.txt
└── timestamp.txt
```

Le dossier `backups/` a été ajouté au `.gitignore`. Les fichiers de sauvegarde ne sont pas suivis par Git. Le dossier `configuration/` contient des secrets (`.env`, clés privées) : il ne doit jamais être commité, poussé ou transmis sans protection.

---

## 3. Méthode de sauvegarde

### 3.1 Base de données

La base est en mode `NOARCHIVELOG`. Une sauvegarde RMAN à chaud n’est donc pas possible sans arrêt de la base. Pour éviter toute interruption de service non autorisée, la sauvegarde retenue est un **export Data Pump complet du schéma applicatif** :

```text
expdp userid="/@//localhost:1521/FREEPDB1 as sysdba"
      DIRECTORY=GCFCR_BACKUP_DIR
      DUMPFILE=MATHA_20261203_061023_%U.dmp
      LOGFILE=MATHA_20261203_061023_export.log
      SCHEMAS=MATHA
      CONTENT=ALL
      PARALLEL=1
      FILESIZE=512M
      COMPRESSION=NONE
```

Le mot de passe n’a jamais été affiché : la connexion utilise l’authentification OS `SYSDBA` (`ORA_DBA`).

L’export couvre le schéma `MATHA` : tables, données, index, index fonctionnels, contraintes, séquences, LOB et objets nécessaires à l’application. Il ne couvre pas les objets internes du CDB, les autres schémas Oracle ni les fichiers physiques de la base. Une sauvegarde physique complète du CDB n’a pas été réalisée.

### 3.2 Médias Docker

Le volume `sgce_media_data` a été archivé avec l’image backend existante, sans démarrer l’application :

```text
media_data.tar.gz
```

### 3.3 Configuration

Ont été copiés : `.env`, `docker-compose.yml`, `nginx.conf`, `certs/` et `certs-ca/`.

---

## 4. Vérification de l’export

| Contrôle | Résultat |
|---|---|
| Fichier dump présent | **RÉUSSI** |
| Taille du dump | 3 989 504 octets |
| Journal Data Pump terminé sans erreur | **RÉUSSI** |
| Ligne finale du journal | `successfully completed at Thu Dec 3 06:28:29 2026 elapsed 0 00:12:23` |
| Tables exportées | 39 |
| Index dans le schéma | 133 |
| Séquences | 38 |
| LOB | 9 |
| Contraintes | 296 |
| Commandes présentes dans l’export | 78 |
| Devis présents dans l’export | 11 |
| Estimations IA présentes dans l’export | 11 |

Le journal d’export ne contient aucune erreur `ORA-` ni aucun arrêt fatal. L’export a dépassé le délai d’attente du terminal, mais le job Data Pump a continué côté Oracle et s’est terminé avec succès ; le journal final le confirme.

---

## 5. Test de restauration isolé

### 5.1 Méthode

Un schéma Oracle temporaire distinct, `MATHA_RESTORE_20261203`, a été créé avec les seuls privilèges `CREATE SESSION` et `RESOURCE`, sans rôle `DBA`. L’import a été réalisé avec :

```text
impdp userid="/@//localhost:1521/FREEPDB1 as sysdba"
      DIRECTORY=GCFCR_BACKUP_DIR
      DUMPFILE=MATHA_20261203_061023_01.DMP
      LOGFILE=MATHA_restore_test_20261203.log
      REMAP_SCHEMA=MATHA:MATHA_RESTORE_20261203
      EXCLUDE=USER, ROLE_GRANT, SYSTEM_GRANT, DEFAULT_ROLE, TABLESPACE_QUOTA, STATISTICS
      TABLE_EXISTS_ACTION=SKIP
```

Aucun objet de `MATHA` n’a été ciblé : l’import a été redirigé vers le schéma isolé par `REMAP_SCHEMA`. Après les contrôles, le schéma de test a été supprimé. Cette suppression ne concerne que le schéma temporaire, pas `MATHA`.

### 5.2 Résultats

```text
PASS | même ensemble de tables | source=39 cible=39
PASS | mêmes nombres de lignes sur toutes les tables | []
PASS | mêmes nombres d'objets par type | source={'INDEX': 133, 'LOB': 9, 'SEQUENCE': 38, 'TABLE': 39}
PASS | même nombre d'index | source=133 cible=133
PASS | même nombre de séquences | source=38 cible=38
PASS | même nombre de contraintes | source=296 cible=296
PASS | aucun objet invalide dans la cible | 0
PASS | six devis avec estimation identiques | lignes=6
PASS | méthodes d'estimation restaurées | [('CATALOGUE', 6), ('HEURISTIQUE', 3), ('XGBOOST', 2)]
PASS | index unique NIF/STAT restauré | [('SYS_C0011241', 'UNIQUE', 'VALID'), ('UNIQ_ORGANISMES_NIF_STAT', 'UNIQUE', 'VALID')]
PASS | migrations 0019 et ia.0004 présentes dans la copie
PASS | aucun rôle DBA accordé au schéma de test
```

Contrôle Django sur le schéma restauré :

```text
UTILISATEUR_DJANGO MATHA_RESTORE_20261203
COMMANDES 78
DEVIS 11
ESTIMATIONS 11
CATALOGUE 6
SIX_DEVIS [(401, 'CATALOGUE'), (422, 'CATALOGUE'), (441, 'CATALOGUE'), (461, 'CATALOGUE'), (481, 'CATALOGUE'), (501, 'CATALOGUE')]
```

Comportement de l’index fonctionnel NIF/STAT vérifié dans le schéma isolé, puis annulé par rollback :

```text
DEUX_CLIENTS_SANS_NIF_ACCEPTES True True
DOUBLON_NIF_REFUSE IntegrityError
ROLLBACK_OK True
ROLLBACK_FINAL_OK True
```

Les clients de test n’ont pas été conservés.

---

## 6. Sommes SHA-256

```text
68e1c24a47059c6ea81281f530de19db779c0fd703d94b68bcf3baecd7ac31d8  application\media_data.tar.gz
af8766de5660e3c2ad4d913cbcab615b03b129baf1598bad035d89f08cc91fd8  configuration\.env
3c6178385275a88a9fe118dc19cc7c5703477ea989154fbf3758fc1c6ecd1671  configuration\certs\backup\server.crt
850b517e970a228001ac8e02e0ade61b0dd0f92410616856edeef0e6bc0e83d7  configuration\certs\backup\server.key
e807ce4956cb181bf38f7983ad93db81ad7979407e333ae2fad60d33a5aa041e  configuration\certs\ca.crt
d82874ac3aecd72601eb6cbf46bdd42153afd5c35e459251c5989af029073467  configuration\certs\server.crt
8ed6c6d60eb5261af2b3a6586c45ba03eee2dbd7565a873dce825a06d943870f  configuration\certs\server.key
cb166728facec5db5068d75f0ae5f573342b25a11ee23f7cb77ba8cbe7834247  configuration\certs-ca\ca.key
10d06380ef30f8bf912663158fc18dbff3c10dba9a01ce146c8c95447d0b1459  configuration\docker-compose.yml
0003a15140bb9965cdac0b388ca9e7e0b55e8a046139b9065b401778f9edc2ef  configuration\nginx.conf
117e080e806368639e96a4cc26e10c4377a7f7eef1e6b268c3be7c85461c8e08  export\MATHA_20261203_061023_01.DMP
a6d96a0ab25524178fe616a9962782f6cd5ee61e235a69ae98ac8a55907dcb8b  logs\MATHA_20261203_061023_export.log
2a941087984207db154d4ba9061a5e5270be11435c6b6f3ac8b244cd3f95956a  logs\MATHA_restore_test_20261203.log
94b1f89c91e57980fa18369ca17ae55a442f389c774275e5439ffd2bc990378d  timestamp.txt
378f2d85ce376bcb3d10f20408f686876ca84985905a10c3a860d8346853c59f  verification\comportement_index_nif.txt
b5ed812fd1ba06a97b6e2a633d15492a6e8f8e939215dcdf006486924a676248  verification\connexion_django_restauration.txt
8e3484c5116715c877c781cd40edc32d23691690c6bb6788c8f2c7107f1c1544  verification\restauration_isolee.txt
```

Le fichier de référence est `verification/SHA256SUMS.txt`.

---

## 7. Limites et réserves

1. **Pas de sauvegarde physique complète du CDB.** La base est en `NOARCHIVELOG` ; une sauvegarde RMAN complète aurait nécessité un arrêt ou une modification du mode d’archivage. Aucune de ces opérations n’a été réalisée.
2. **Périmètre schéma.** L’export couvre le schéma `MATHA`, qui contient l’application. Il ne permet pas de reconstruire les autres schémas Oracle ni le CDB.
3. **Migrations déjà appliquées.** La sauvegarde ne permet pas de revenir à l’état antérieur à `0019` / `ia.0004`, car ces migrations étaient déjà présentes. Un retour arrière n’a pas été tenté.
4. **Fichiers sensibles.** `.env` et les clés privées sont dans `backups/`, exclu de Git. Leur diffusion doit rester contrôlée.
5. **Restauration testée sur le même serveur Oracle**, dans un schéma isolé, et non sur une seconde instance physique. Le test valide les objets et les données logiques, pas une reconstruction complète du serveur.

---

## 8. Décision

**Sauvegarde effectuée, vérifiée et restaurabilité testée : RÉUSSI.**

Les migrations `commandes.0019` et `ia.0004` étant déjà appliquées, aucune migration supplémentaire n’est en attente. Le déploiement du code applicatif reste à autoriser et à exécuter.
