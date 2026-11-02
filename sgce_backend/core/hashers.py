"""Hashers de mots de passe propres au projet.

Le PBKDF2 par défaut de Django 5.2 utilise 1 000 000 d'itérations, ce qui
représente 20 à 30 s de calcul par connexion sur le matériel cible. La
sous-classe ci-dessous conserve l'algorithme ``pbkdf2_sha256`` (donc les
hashes déjà stockés restent valides) tout en permettant de régler le coût
via la variable d'environnement ``PASSWORD_HASH_ITERATIONS``.
"""

from django.conf import settings
from django.contrib.auth.hashers import PBKDF2PasswordHasher


class IterationsPBKDF2PasswordHasher(PBKDF2PasswordHasher):
    """PBKDF2 dont le nombre d'itérations est configurable.

    Lorsqu'un hash existant a été produit avec un autre nombre d'itérations,
    Django le détecte (``must_update``) et le ré-hache automatiquement au
    coût courant après une authentification réussie.
    """

    iterations = getattr(settings, "PASSWORD_HASH_ITERATIONS", 100_000)
