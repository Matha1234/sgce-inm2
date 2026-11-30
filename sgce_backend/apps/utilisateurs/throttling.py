"""
Limitation de debit (throttling) des points d'entree publics.

Trois routes tournent sans authentification (`AllowAny` ou connexion JWT) et
sont donc les seules attaquables depuis l'exterieur :

- POST /api/auth/login/                     -> devinette de mot de passe ;
- POST /api/auth/mot-de-passe-oublie/       -> enumeration de comptes et
  inondation de la boite mail (l'envoi SMTP est synchrone) ;
- POST /api/auth/reinitialiser-mot-de-passe/ -> recherche d'une paire
  uid/token valide.

Le reste de l'API n'est pas limite volontairement : les ecrans du GCFCR
declenchent des rafales de requetes legitimes (tableaux, exports,
telechargement de photos) qu'un seuil global finirait par casser.

`AnonRateThrottle` ne compte que les requetes anonymes : un appelant deja
authentifie n'est donc jamais bloque par ces seuils. L'identification se fait
par adresse IP. Nginx relayant l'API, l'en-tete X-Forwarded-For est pose
(nginx.conf) et DRF, a qui NUM_PROXIES est laisse a sa valeur par defaut,
exploite cet en-tete plutot que l'IP du conteneur proxy.
"""

from rest_framework.throttling import AnonRateThrottle, SimpleRateThrottle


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


class ThrottleConnexionCompte(SimpleRateThrottle):
    """
    Plafond de tentatives de connexion par identifiant, en complement du
    plafond par adresse IP.

    Le seuil par IP seul est contournable par un attaquant qui repartit ses
    essais sur plusieurs adresses (botnet, proxys), et il penalise un poste
    partage ou plusieurs agents se connectent legitimement. Ce compteur
    s'appuie sur l'identifiant soumis (normalise en minuscules) : il borne la
    devinette d'un compte precis, quelle que soit l'origine. Un identifiant
    vide n'est pas compte (la validation du serializer repond deja 400).
    """

    scope = "connexion_compte"

    # Comme SeuilPublicParIp : la valeur vient de REST_FRAMEWORK (donc du .env)
    # et reste surchargeable par patch.object dans les tests.
    rate = None

    def get_cache_key(self, request, view):
        identifiant = (request.data.get("username") or "").strip().lower()
        if not identifiant:
            return None
        return self.cache_format % {
            "scope": self.scope,
            "ident": identifiant,
        }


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
