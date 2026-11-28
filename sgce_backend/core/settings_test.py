"""
Configuration de test locale — Module 12 (permissions et sécurité).

Cette configuration ne remplace jamais celle de production : elle n'est
utilisée que par la commande explicite

    python manage.py test --settings=core.settings_test

Objectif : exécuter la suite de tests sans créer ni migrer un schéma sur la
base Oracle réelle. La base de test est une base SQLite en mémoire, détruite
à la fin de l'exécution.
"""

import os

from .settings import *  # noqa: F401,F403  (reprise exacte de la config réelle)

# Base de test isolée : aucune connexion à Oracle, aucun schéma créé côté serveur.
# SGCE_TEST_DB permet de conserver une base fichier pour une verification
# navigateur locale ; par defaut, les tests utilisent toujours SQLite en memoire.
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": os.environ.get("SGCE_TEST_DB", ":memory:"),
        "ATOMIC_REQUESTS": False,
    }
}

# Hachage rapide : les tests ne mesurent pas le coût de production du PBKDF2.
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]

# Les tests de limitation de débit utilisent le cache local : jamais le cache
# partagé d'une instance de production.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "sgce-tests-module12",
    }
}
