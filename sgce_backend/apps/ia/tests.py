"""Tests des vues IA exposees depuis l'interface (P3.7).

Les endpoints /api/ia/estimer/ et /api/ia/entrainer/ existaient cote
backend sans jamais etre appelles depuis le frontend. Ces tests figent le
contrat attendu par la page EstimationsListPage : champs de la reponse et
garde de role (Admin seul pour le reentrainement).
"""

from decimal import Decimal
from io import StringIO
from unittest import mock

from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from apps.commandes.models import Commande, Devis, OrganismeClient
from apps.utilisateurs.models import Utilisateur

from .models import EstimationIA


class EstimerCoutViewTests(TestCase):
    """POST /api/ia/estimer/ (RG20) : Agent SDO + Admin, reponse complete."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-ia-p37", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="magasin-ia-p37", password="x", role=Utilisateur.Role.MAGASINIER
        )

    def test_agent_sdo_obtient_estimation_complete(self):
        self.client.force_authenticate(user=self.agent)
        with mock.patch("apps.ia.views.predire_cout") as predire:
            predire.return_value = {
                "prix_predit": 1234.5,
                "duree_predite": 3,
                "version_modele": "heuristique-v0",
                "methode": "HEURISTIQUE",
                "score_confiance": 50.0,
            }
            reponse = self.client.post(
                "/api/ia/estimer/",
                {"type_document": "JOURNAL_OFFICIEL", "quantite": 100, "atelier": "SPA"},
                format="json",
            )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        for champ in ("prix_predit", "duree_predite", "methode", "score_confiance", "version_modele"):
            self.assertIn(champ, reponse.data)
        # Les parametres doivent parvenir au service tels que saisis.
        predire.assert_called_once_with(
            type_document="JOURNAL_OFFICIEL", quantite=100, atelier="SPA"
        )

    def test_magasinier_refuse(self):
        self.client.force_authenticate(user=self.magasinier)
        reponse = self.client.post(
            "/api/ia/estimer/",
            {"type_document": "AUTRE", "quantite": 10, "atelier": "SPA"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 403, reponse.data)

    def test_quantite_nulle_rejetee(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.post(
            "/api/ia/estimer/",
            {"type_document": "AUTRE", "quantite": 0, "atelier": "SPA"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_estimation_heuristique_reelle_servable_sans_historique(self):
        """Contrat RG20 repli : la reponse heuristique reelle porte les memes
        champs que la branche XGBoost (la page affiche ces cinq valeurs)."""
        self.client.force_authenticate(user=self.agent)
        with mock.patch("apps.ia.ml.estimation_service.Devis.objects") as objets:
            objets.count.return_value = 0
            reponse = self.client.post(
                "/api/ia/estimer/",
                {"type_document": "CACHET_ADMINISTRATIF", "quantite": 50, "atelier": "SPB"},
                format="json",
            )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["methode"], "HEURISTIQUE")
        self.assertEqual(reponse.data["version_modele"], "heuristique-v0")
        self.assertGreater(reponse.data["prix_predit"], 0)
        self.assertGreaterEqual(reponse.data["duree_predite"], 1)


class EntrainerModeleViewTests(TestCase):
    """POST /api/ia/entrainer/ : reserve a l'Administrateur (P3.7)."""

    def setUp(self):
        self.client = APIClient()
        self.admin = Utilisateur.objects.create_user(
            username="admin-ia-p37", password="x", role=Utilisateur.Role.ADMIN
        )
        self.agent = Utilisateur.objects.create_user(
            username="agent-ia-p37-b", password="x", role=Utilisateur.Role.AGENT_SDO
        )

    def test_admin_peut_relancer_l_entrainement(self):
        self.client.force_authenticate(user=self.admin)
        # Le reentrainement reel ecraserait les modeles joblib du projet :
        # on verifie ici le contrat vue <-> service, l'entrainement lui-meme
        # est couvert par les tests du sprint IA.
        with mock.patch("apps.ia.views.entrainer_modele") as entrainer:
            entrainer.return_value = {"entraine": True, "nb_exemples": 42}
            reponse = self.client.post("/api/ia/entrainer/", format="json")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertTrue(reponse.data["entraine"])
        self.assertEqual(reponse.data["nb_exemples"], 42)
        entrainer.assert_called_once_with()

    def test_agent_sdo_ne_peut_pas_relancer_l_entrainement(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.post("/api/ia/entrainer/", format="json")
        self.assertEqual(reponse.status_code, 403, reponse.data)


class RattraperEstimationsIACommandTests(TestCase):
    """Commande de rattrapage des estimations manquantes (idempotente)."""

    def setUp(self):
        self.organisme = OrganismeClient.objects.create(
            nom="Client rattrapage IA",
            type=OrganismeClient.TypeOrganisme.PARTICULIER,
        )
        self.commande = Commande.objects.create(
            organisme=self.organisme, quantite=480
        )
        self.devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=Decimal("1000.00"),
            prix_vente=Decimal("1500.00"),
            duree_production=3,
        )

    def test_diagnostic_ne_cree_rien(self):
        call_command("rattraper_estimations_ia", stdout=StringIO())

        self.assertFalse(EstimationIA.objects.filter(devis=self.devis).exists())

    def test_appliquer_cree_une_estimation_hors_catalogue(self):
        call_command(
            "rattraper_estimations_ia", "--appliquer", stdout=StringIO()
        )

        estimation = EstimationIA.objects.get(devis=self.devis)
        self.assertNotEqual(estimation.methode, EstimationIA.Methode.CATALOGUE)
        self.assertGreater(estimation.prix_predit, 0)

    def test_relance_idempotente(self):
        call_command(
            "rattraper_estimations_ia", "--appliquer", stdout=StringIO()
        )
        estimation = EstimationIA.objects.get(devis=self.devis)

        call_command(
            "rattraper_estimations_ia", "--appliquer", stdout=StringIO()
        )

        self.assertEqual(
            EstimationIA.objects.filter(devis=self.devis).count(), 1
        )
        self.assertEqual(
            EstimationIA.objects.get(devis=self.devis).id, estimation.id
        )
