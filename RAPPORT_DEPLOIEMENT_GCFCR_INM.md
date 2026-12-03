# Rapport de déploiement — GCFCR-INM

**Date :** 3 décembre 2026
**Hôte :** `DESKTOP-VF4M42J`
**Branche :** `audit-correction-validation-production`
**Commit HEAD :** `ec7d3274b15bb00c1ff972ddae8bf9b4161e74cf`
**Base :** Oracle AI Database 26ai Free 23.26.0.0.0, service `FREEPDB1`, schéma `MATHA`
**Sauvegarde préalable :** `backups/MATHA/2026-12-03_06-10-23/`

---

## 1. Synthèse

| Étape | Statut |
|---|---|
| Sauvegarde et restauration testée avant déploiement | **RÉUSSI** |
| Autorisation explicite de déploiement et de test | **RÉUSSI** |
| Build du frontend | **RÉUSSI** |
| Reconstruction des images backend et frontend | **RÉUSSI** |
| Recréation et démarrage des conteneurs | **RÉUSSI** |
| Migrations au démarrage | **RÉUSSI** (aucune migration à appliquer) |
| Rattrapage des estimations IA | **RÉUSSI** (0 devis manquant) |
| Collecte des fichiers statiques | **RÉUSSI** |
| Démarrage de Gunicorn | **RÉUSSI** |
| Accès HTTP et HTTPS | **RÉUSSI** |
| Persistance après redémarrage | **RÉUSSI** |
| Erreurs Oracle, Django ou Nginx dans les logs | **AUCUNE** |

**Conclusion :** le code courant est déployé et en fonctionnement sur `MATHA`. L’image applicative est désormais alignée sur l’état réel de la base, qui contenait déjà les migrations `commandes.0019` et `ia.0004`.

---

## 2. Autorisation et périmètre

L’utilisateur a autorisé :

1. l’exécution de `deploy_offline.ps1` et le redémarrage des conteneurs ;
2. l’exécution de `migrate --noinput` et de `rattraper_estimations_ia --appliquer` par l’entrypoint ;
3. les tests fonctionnels post-déploiement avec données de test ;
4. la vérification de l’interface réelle et de la page Estimations.

Les tests fonctionnels ont été exécutés dans une transaction Oracle annulée à la fin : aucune donnée de test n’est restée dans `MATHA`.

---

## 3. Déroulement du déploiement

Le script `deploy_offline.ps1` a exécuté cinq étapes :

1. `npm run build` du frontend ;
2. reconstruction de l’image backend à partir de l’image de base existante ;
3. reconstruction de l’image frontend avec le `dist` local ;
4. `docker compose up -d --force-recreate` ;
5. affichage de l’état des conteneurs et des dernières lignes de logs.

Journal complet : `backups/MATHA/2026-12-03_06-10-23/logs/deploiement_offline_20261203.log` (27 532 octets).

Fin du journal :

```text
== 5/5 : verification du backend ==
NAME            IMAGE                   COMMAND                  SERVICE    CREATED          STATUS          PORTS
sgce_backend    sgce-inm/backend:1.0    "/app/entrypoint.sh"     backend    58 seconds ago   Up 16 seconds   8000/tcp
sgce_frontend   sgce-inm/frontend:1.0   "/docker-entrypoint.…"   frontend   42 seconds ago   Up 11 seconds   0.0.0.0:80->80/tcp, [::]:80->80/tcp, 0.0.0.0:443->443/tcp, [::]:443->443/tcp

Deploiement termine.
```

Le script s’est terminé avec `EXITCODE=0`.

---

## 4. Images et conteneurs

| Élément | Identifiant |
|---|---|
| Image backend | `sha256:2d518ffa6036bf0f33e935d546c7294d405413edb580a7e6d135167988d4c127` |
| Image frontend | `sha256:b0e678212b3e81786a9c3f24625e8d502ab52174cf594ee1a7599b78397f52cf` |
| Conteneur backend | `sgce_backend`, image backend ci-dessus |
| Conteneur frontend | `sgce_frontend`, image frontend ci-dessus |
| Redémarrages non planifiés | 0 |

Les deux conteneurs sont à l’état `running`. Le redémarrage de contrôle a également réussi : les conteneurs sont repartis sans erreur et sans perte de données.

---

## 5. Migrations

Au démarrage, l’entrypoint a exécuté :

```text
Operations to perform:
  Apply all migrations: admin, auth, catalogue, commandes, contenttypes, controle, facturation, ia, messagerie, notifications, sessions, utilisateurs
Running migrations:
  No migrations to apply.
```

Contrôle explicite :

```text
commandes
 [X] 0018_nif_stat_null_portability
 [X] 0019_correction_oracle_nif_stat
ia
 [X] 0003_alter_estimationia_date_estimation_and_more
 [X] 0004_alter_estimationia_methode
```

```text
Planned operations:
  No planned migration operations.
```

`manage.py check` : `System check identified no issues (0 silenced).`
`makemigrations --check --dry-run` : `No changes detected`.

---

## 6. Rattrapage des estimations IA

L’entrypoint a exécuté `rattraper_estimations_ia --appliquer` :

```text
→ Rattrapage des estimations IA manquantes...
0 devis sans estimation IA (RATTRAPAGE).

Bilan : 0 devis sans estimation, 0 creee(s), 0 ignore(s).
```

Le diagnostic manuel confirme le même résultat :

```text
0 devis sans estimation IA (DIAGNOSTIC - aucune ecriture).

Bilan : 0 devis sans estimation, 0 creee(s), 0 ignore(s).
```

Aucune estimation supplémentaire n’a été créée : le rattrapage est idempotent et la base était déjà complète.

---

## 7. Vérifications HTTP et API

| URL | Méthode | Statut |
|---|---|---|
| `http://localhost/` | GET | **200** |
| `https://localhost/` | GET | **200** |
| `http://localhost/index.html` | GET | **200** |
| `http://localhost/api/auth/login/` | POST vide | **400** (validation attendue) |
| `https://localhost/api/auth/login/` | POST vide | **400** (validation attendue) |

Le statut `400` sur le login sans identifiants est le comportement attendu : l’API est joignable et valide la requête. Aucune erreur `502`, `503` ou `500` n’a été observée.

---

## 8. Logs

Recherche d’erreurs dans les logs récents :

```text
AUCUNE ERREUR ORA/TRACEBACK/CRITICAL DANS LES LOGS RECENTS
AUCUNE ERREUR NGINX DANS LES LOGS RECENTS
```

Le backend affiche :

```text
[INFO] Starting gunicorn 26.2.0
[INFO] Listening at: http://0.0.0.0:8000
[INFO] Using worker: gthread
[INFO] Booting worker with pid: 13
[INFO] Booting worker with pid: 14
[INFO] Booting worker with pid: 15
```

---

## 9. Volumes et données

- Aucun volume Docker n’a été supprimé.
- `docker compose down -v` n’a pas été utilisé.
- Les volumes `sgce_media_data` et `sgce_static_data` sont montés et conservés.
- Docker a signalé deux volumes orphelins `sgce-inm2_media_data` et `sgce-inm2_static_data`, laissés intacts.
- La base Oracle est hors Docker ; aucune opération `TRUNCATE`, aucune suppression de table ou de séquence n’a été effectuée.

---

## 10. Limites

1. Le déploiement a reconstruit les images à partir de l’image de base existante, conformément au script hors ligne ; il ne s’agit pas d’un build totalement hermétique depuis zéro.
2. Le rattrapage ne crée que les estimations manquantes ; il ne réécrit pas les estimations existantes.
3. Les tests fonctionnels ont été exécutés via le client de test Django dans le conteneur, avec annulation transactionnelle. Ils valident la logique API et les permissions, pas le rendu visuel d’un navigateur.
4. La base reste en `NOARCHIVELOG` ; la sauvegarde disponible est un export Data Pump du schéma `MATHA`, pas une sauvegarde physique complète du CDB.

---

## 11. Décision

**Déploiement : RÉUSSI.**

Le backend et le frontend tournent sur la version courante, les migrations sont à jour, le rattrapage IA ne trouve aucun devis manquant, et les accès HTTP/HTTPS répondent correctement.
