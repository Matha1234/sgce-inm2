"""
Tests des regles d'acces et de securite du module utilisateurs.

P3 : la limitation de debit des routes publiques d'authentification. Ces
routes (`AllowAny` ou delivrance de jetons) sont les seules atteignables sans
compte ; un reglage errone du seuil se traduirait soit par une porte ouverte,
soit par des utilisateurs legitimes excludes. Les tests verifient les deux
sens.
"""

from unittest.mock import patch

from django.conf import settings
from django.core.cache import cache
from rest_framework import status
from rest_framework.test import APIClient, APITestCase

from .models import Utilisateur
from .throttling import (
    ThrottleConnexion,
    ThrottleConnexionCompte,
    ThrottleReinitialisation,
    ThrottleRenouvellement,
)


class ThrottlingAuthentificationTests(APITestCase):
    """Plafond par adresse IP sur login/, mot-de-passe-oublie/, refresh/."""

    def setUp(self):
        # Le cache sert de compteur au throttling : sans vidange, un test
        # heriterait du quota consomme par le precedent.
        cache.clear()

    def test_les_seuils_attendus_sont_declares_et_parsables(self):
        # Un taux absent ou mal ecrit leve ImproperlyConfigured a la premiere
        # requete : la connexion serait alors indisponible, d'ou ce test.
        # Attention : SimpleRateThrottle fige THROTTLE_RATES a l'import du
        # module DRF, un override_settings ne suffirait pas a le changer.
        taux = settings.REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"]
        for classe in (
            ThrottleConnexion,
            ThrottleConnexionCompte,
            ThrottleReinitialisation,
            ThrottleRenouvellement,
        ):
            with self.subTest(throttle=classe.__name__):
                self.assertIn(classe.scope, taux)
                self.assertTrue(classe().rate)

    @patch.object(ThrottleConnexion, "rate", "2/min")
    def test_la_connexion_est_bloquee_au_dela_du_seuil(self):
        # Identite invalide : SimpleJWT repond 401 (jamais le detail du motif,
        # pour ne pas confirmer l'existence d'un compte). Ces tentatives
        # echouees consomment neanmoins le quota, sinon le plafond serait
        # inoperant contre une devinette.
        for _ in range(2):
            reponse = self.client.post(
                "/api/auth/login/", {"username": "inconnu", "password": "motdepasse"}
            )
            self.assertEqual(reponse.status_code, status.HTTP_401_UNAUTHORIZED)

        reponse = self.client.post(
            "/api/auth/login/", {"username": "inconnu", "password": "motdepasse"}
        )
        self.assertEqual(reponse.status_code, status.HTTP_429_TOO_MANY_REQUESTS)

    @patch.object(ThrottleReinitialisation, "rate", "1/min")
    def test_la_demande_de_reinitialisation_est_bloquee_au_dela_du_seuil(self):
        # Email inexistant : la reponse est volontairement identique a celle
        # d'un compte existant (pas d'enumeration) et aucun SMTP n'est lance.
        premiere = self.client.post(
            "/api/auth/mot-de-passe-oublie/", {"email": "sans.compte@exemple.mg"}
        )
        self.assertEqual(premiere.status_code, status.HTTP_200_OK)

        seconde = self.client.post(
            "/api/auth/mot-de-passe-oublie/", {"email": "sans.compte@exemple.mg"}
        )
        self.assertEqual(seconde.status_code, status.HTTP_429_TOO_MANY_REQUESTS)

    @patch.object(ThrottleReinitialisation, "rate", "1/min")
    def test_un_appelant_authentifie_n_est_pas_decompte(self):
        # AnonRateThrottle ne compte que l'anonyme : un agent SDO qui demande
        # un lien pour un collegue ne doit jamais etre bloque par ce seuil.
        agent = Utilisateur.objects.create_user(
            username="agent-throttle", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        client = APIClient()
        client.force_authenticate(user=agent)
        for _ in range(4):
            reponse = client.post(
                "/api/auth/mot-de-passe-oublie/", {"email": "sans.compte@exemple.mg"}
            )
            self.assertEqual(
                reponse.status_code,
                status.HTTP_200_OK,
                "un appele authentifie ne doit pas consommer le quota anonyme",
            )

    @patch.object(ThrottleRenouvellement, "rate", "1/min")
    def test_le_renouvellement_de_jeton_est_plafonne(self):
        # Un jeton invalide repond 401 ; le plafond doit neanmoins s'appliquer,
        # sinon la route publique resterait sans limite.
        self.assertEqual(
            self.client.post("/api/auth/refresh/", {"refresh": "pas-un-jeton"}).status_code,
            status.HTTP_401_UNAUTHORIZED,
        )
        self.assertEqual(
            self.client.post("/api/auth/refresh/", {"refresh": "pas-un-jeton"}).status_code,
            status.HTTP_429_TOO_MANY_REQUESTS,
        )
