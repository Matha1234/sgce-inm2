"""
Limitation de debit (throttling) des points d'entree publics.

Trois routes tournent sans authentification (`AllowAny` ou connexion JWT) et
sont donc les seules attaquables depuis l'exterieur :

- POST /api/auth/login/                     -> devinette de mot de passe ;
- POST /api/auth/mot-de-passe-oublie/       -> enumeration de comptes et
  inondation de la boite mail (l'envoi SMTP est synchrone) ;
- POST /api/auth/reinitialiser-mot-de-passe/ -> recherche d'une paire
  uid/token valide.

Le reste de l'API n'est pas limite volontairement : les ecrans du SGCE
declenchent des rafales de requetes legitimes (tableaux, exports,
telechargement de photos) qu'un seuil global finirait par casser.

`AnonRateThrottle` ne compte que les requetes anonymes : un appelant deja
authentifie n'est donc jamais bloque par ces seuils. L'identification se fait
par adresse IP. Nginx relayant l'API, l'en-tete X-Forwarded-For est pose
(nginx.conf) et DRF, a qui NUM_PROXIES est laisse a sa valeur par defaut,
exploite cet en-tete plutot que l'IP du conteneur proxy.
"""

from rest_framework.throttling import AnonRateThrottle


class SeuilPublicParIp(AnonRateThrottle):
    """
    Base des plafonds publics.

    `rate` est explicitement mis a None : SimpleRateThrottle ne lit alors la
    valeur que dans REST_FRAMEWORK['DEFAULT_THROTTLE_RATES'] (donc dans le
    .env), et les tests peuvent la surcharger par `patch.object` sans avoir a
    recrer tout le bloc de reglage.
    """

    rate = None


class ThrottleConnexion(SeuilPublicParIp):
    """Seuil de tentatives de connexion par adresse IP."""

    scope = "connexion"


class ThrottleReinitialisation(SeuilPublicParIp):
    """
    Seuil de demandes de renvoi d'un lien de reinitialisation, par adresse
    IP. Le compte vise n'entrant pas en ligne de compte, un poste partage ne
    doit pas pouvoir mitarder les boites mail.
    """

    scope = "reinitialisation"


class ThrottleRenouvellement(SeuilPublicParIp):
    """
    Seuil tres permissif sur POST /api/auth/refresh/. Aucun jeton ne peut y
    etre devine (signature HMAC), mais la route reste publique : le seuil
    borne un arrosage de jetons aleatoires. Il est volontairement bien
    au-dessus de l'usage legitime - le frontend renouvelle un seul jeton a la
    fois (intercepteur « refreshEnCours ») et l'access token vit 2 heures.
    """

    scope = "renouvellement"
