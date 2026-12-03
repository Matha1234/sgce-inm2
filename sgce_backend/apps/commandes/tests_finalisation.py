from decimal import Decimal
from io import StringIO

from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from apps.catalogue.models import (
    Composant,
    FamilleProduit,
    LigneMatierePremiere,
    LigneOperation,
    PosteDeCharge,
    Produit,
)
from apps.ia.models import EstimationIA
from apps.utilisateurs.models import Utilisateur

from .models import Article, Commande, Devis, LigneDevis, OrganismeClient


class _BaseFinalisationCatalogueTests(TestCase):
    """Socle commun : un produit à deux composants chiffrables et datables."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-finalisation",
            password="x",
            role=Utilisateur.Role.AGENT_SDO,
        )
        self.client.force_authenticate(user=self.agent)

        self.famille = FamilleProduit.objects.create(
            nom=FamilleProduit.Nom.FEUILLE_VOLANTE
        )
        self.article = Article.objects.create(
            designation="Papier finalisation", cout_unitaire=Decimal("10.00")
        )
        self.poste = PosteDeCharge.objects.create(
            nom="Presse finalisation", cout_horaire=Decimal("60.00")
        )
        self.organisme = OrganismeClient.objects.create(
            nom="Client finalisation",
            type=OrganismeClient.TypeOrganisme.PARTICULIER,
        )
        self.produit = self._creer_produit("Produit finalisation")
        self.composant_1, self.composant_2 = list(
            self.produit.composants.order_by("ordre")
        )

    def _creer_produit(self, nom):
        produit = Produit.objects.create(
            famille=self.famille,
            nom=nom,
            marge_min=Decimal("0"),
            marge_max=Decimal("99"),
        )
        # Composant 1 : 1 unité de matière + 1 minute/exemplaire.
        c1 = Composant.objects.create(produit=produit, ordre=1, designation="Couverture")
        LigneMatierePremiere.objects.create(
            composant=c1, article=self.article, quantite_unitaire=Decimal("1.000")
        )
        LigneOperation.objects.create(
            composant=c1,
            poste=self.poste,
            libelle="Impression couverture",
            temps_unitaire=Decimal("1.00"),
        )
        # Composant 2 : 2 unités de matière + 2 minutes/exemplaire.
        c2 = Composant.objects.create(produit=produit, ordre=2, designation="Intérieur")
        LigneMatierePremiere.objects.create(
            composant=c2, article=self.article, quantite_unitaire=Decimal("2.000")
        )
        LigneOperation.objects.create(
            composant=c2,
            poste=self.poste,
            libelle="Impression intérieur",
            temps_unitaire=Decimal("2.00"),
        )
        return produit

    def _commande(self, quantite=480):
        return Commande.objects.create(organisme=self.organisme, quantite=quantite)

    def _creer_devis(self, commande, composants=None, **extra):
        donnees = {
            "commande": commande.id,
            "produit_catalogue": self.produit.id,
            "prix_vente": "6000.00",
            **extra,
        }
        if composants is not None:
            donnees["composants"] = composants
        return self.client.post("/api/devis/", donnees, format="json")

    def _creer_devis_hors_catalogue(self, commande, **extra):
        return self.client.post(
            "/api/devis/",
            {
                "commande": commande.id,
                "prix_revient": "1000.00",
                "prix_vente": "1500.00",
                **extra,
            },
            format="json",
        )


class SelectionComposantsDevisTests(_BaseFinalisationCatalogueTests):
    def test_selection_d_un_seul_composant_limite_le_chiffrage_et_la_duree(self):
        commande = self._commande()
        reponse = self._creer_devis(commande, composants=[self.composant_1.id])

        self.assertEqual(reponse.status_code, 201, reponse.data)
        devis = Devis.objects.get(pk=reponse.data["id"])
        self.assertEqual(
            list(devis.lignes_devis.values_list("composant_id", flat=True)),
            [self.composant_1.id],
        )
        self.assertEqual(reponse.data["composants_selectionnes"], [self.composant_1.id])
        # 480 exemplaires : matière 480 x 10 = 4800 ; opération 480 min x 60/h = 480.
        self.assertEqual(devis.prix_revient, Decimal("5280.00"))
        self.assertEqual(reponse.data["duree_production"], 1)
        # Le temps brut n'est exposé que sur la fiche détail (calcul coûteux).
        detail = self.client.get(f"/api/devis/{devis.id}/")
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["duree_production_minutes"], Decimal("480.00"))

    def test_selection_de_plusieurs_composants_somme_les_lignes_et_les_temps(self):
        commande = self._commande()
        reponse = self._creer_devis(
            commande,
            composants=[self.composant_1.id, self.composant_2.id],
            prix_vente="20000.00",
        )

        self.assertEqual(reponse.status_code, 201, reponse.data)
        devis = Devis.objects.get(pk=reponse.data["id"])
        self.assertEqual(devis.lignes_devis.count(), 2)
        self.assertEqual(
            sorted(reponse.data["composants_selectionnes"]),
            sorted([self.composant_1.id, self.composant_2.id]),
        )
        # 5280 (composant 1) + 10560 (composant 2) = 15840.
        self.assertEqual(devis.prix_revient, Decimal("15840.00"))
        # 480 + 960 = 1440 minutes, soit 3 jours de 480 minutes.
        self.assertEqual(reponse.data["duree_production"], 3)
        detail = self.client.get(f"/api/devis/{devis.id}/")
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data["duree_production_minutes"], Decimal("1440.00"))

    def test_composant_etranger_au_produit_refuse(self):
        autre_produit = self._creer_produit("Autre produit finalisation")
        composant_etranger = autre_produit.composants.first()
        commande = self._commande()

        reponse = self._creer_devis(commande, composants=[composant_etranger.id])

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("composants", reponse.data)
        self.assertFalse(Devis.objects.filter(commande=commande).exists())

    def test_selection_incluant_un_composant_etranger_refusee(self):
        autre_produit = self._creer_produit("Autre produit finalisation")
        composant_etranger = autre_produit.composants.first()
        commande = self._commande()

        reponse = self._creer_devis(
            commande,
            composants=[self.composant_1.id, composant_etranger.id],
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("composants", reponse.data)

    def test_changement_de_selection_regenere_les_lignes_sans_doublon(self):
        commande = self._commande()
        cree = self._creer_devis(
            commande,
            composants=[self.composant_1.id, self.composant_2.id],
            prix_vente="20000.00",
        )
        self.assertEqual(cree.status_code, 201, cree.data)
        devis_id = cree.data["id"]

        reponse = self.client.patch(
            f"/api/devis/{devis_id}/",
            {"composants": [self.composant_1.id]},
            format="json",
        )

        self.assertEqual(reponse.status_code, 200, reponse.data)
        devis = Devis.objects.get(pk=devis_id)
        self.assertEqual(
            list(devis.lignes_devis.values_list("composant_id", flat=True)),
            [self.composant_1.id],
        )
        self.assertEqual(reponse.data["duree_production"], 1)
        self.assertEqual(devis.prix_revient, Decimal("5280.00"))


class DureeProductionDevisTests(_BaseFinalisationCatalogueTests):
    def test_duree_catalogue_calculee_par_le_serveur(self):
        commande = self._commande(quantite=481)
        reponse = self._creer_devis(commande, composants=[self.composant_1.id])

        self.assertEqual(reponse.status_code, 201, reponse.data)
        # 481 minutes : 480 minutes = 1 jour, le reste bascule sur un 2e jour.
        self.assertEqual(reponse.data["duree_production"], 2)
        self.assertTrue(reponse.data["duree_production_auto"])

    def test_duree_manuelle_incoherente_refusee_pour_un_devis_catalogue(self):
        commande = self._commande()
        reponse = self._creer_devis(
            commande, composants=[self.composant_1.id], duree_production=99
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("duree_production", reponse.data)
        self.assertFalse(Devis.objects.filter(commande=commande).exists())

    def test_duree_manuelle_identique_au_calcul_acceptee(self):
        commande = self._commande()
        reponse = self._creer_devis(
            commande, composants=[self.composant_1.id], duree_production=1
        )

        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["duree_production"], 1)

    def test_duree_hors_catalogue_reste_manuelle(self):
        commande = self._commande()
        reponse = self._creer_devis_hors_catalogue(commande, duree_production=4)

        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["duree_production"], 4)
        self.assertFalse(reponse.data["duree_production_auto"])
        self.assertIsNone(reponse.data["duree_production_minutes"])
        self.assertEqual(reponse.data["composants_selectionnes"], [])

    def test_duree_hors_catalogue_inferieure_a_un_jour_refusee(self):
        commande = self._commande()
        reponse = self._creer_devis_hors_catalogue(commande, duree_production=0)

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("duree_production", reponse.data)


class EstimationIADevisTests(_BaseFinalisationCatalogueTests):
    def test_devis_catalogue_cree_une_estimation_ia_deterministe(self):
        commande = self._commande()
        cree = self._creer_devis(commande, composants=[self.composant_1.id])
        self.assertEqual(cree.status_code, 201, cree.data)

        devis = Devis.objects.get(pk=cree.data["id"])
        estimation = EstimationIA.objects.get(devis=devis)

        self.assertEqual(estimation.methode, EstimationIA.Methode.CATALOGUE)
        self.assertEqual(estimation.version_modele, "catalogue-v1")
        self.assertEqual(estimation.prix_predit, devis.prix_revient)
        self.assertEqual(estimation.duree_predite, devis.duree_production)

        reponse = self.client.get(f"/api/devis/{devis.id}/")

        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["estimation_ia"]["id"], estimation.id)
        self.assertEqual(
            Decimal(reponse.data["estimation_ia"]["prix_predit"]),
            devis.prix_revient,
        )

    def test_devis_hors_catalogue_cree_une_estimation_ia(self):
        commande = self._commande()
        cree = self._creer_devis_hors_catalogue(commande)
        self.assertEqual(cree.status_code, 201, cree.data)

        devis = Devis.objects.get(pk=cree.data["id"])
        estimation = EstimationIA.objects.get(devis=devis)

        self.assertIn(
            estimation.methode,
            {
                EstimationIA.Methode.XGBOOST,
                EstimationIA.Methode.HEURISTIQUE,
            },
        )
        self.assertGreater(estimation.prix_predit, 0)

    def test_modification_composants_met_a_jour_estimation_catalogue(self):
        commande = self._commande()
        cree = self._creer_devis(
            commande,
            composants=[self.composant_1.id, self.composant_2.id],
            prix_vente="20000.00",
        )
        self.assertEqual(cree.status_code, 201, cree.data)
        devis = Devis.objects.get(pk=cree.data["id"])
        estimation = EstimationIA.objects.get(devis=devis)
        prix_initial = estimation.prix_predit

        reponse = self.client.patch(
            f"/api/devis/{devis.id}/",
            {"composants": [self.composant_2.id]},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)

        devis.refresh_from_db()
        estimation.refresh_from_db()
        self.assertEqual(estimation.methode, EstimationIA.Methode.CATALOGUE)
        self.assertEqual(estimation.prix_predit, devis.prix_revient)
        self.assertEqual(estimation.duree_predite, devis.duree_production)
        self.assertLess(estimation.prix_predit, prix_initial)

    def test_devis_catalogue_avec_estimation_ia_expose_le_resume(self):
        commande = self._commande()
        cree = self._creer_devis(commande, composants=[self.composant_1.id])
        devis = Devis.objects.get(pk=cree.data["id"])
        estimation = EstimationIA.objects.get(devis=devis)
        estimation.prix_predit = Decimal("4321.00")
        estimation.duree_predite = 7
        estimation.version_modele = "test-v1"
        estimation.methode = EstimationIA.Methode.HEURISTIQUE
        estimation.score_confiance = Decimal("80.00")
        estimation.save()

        reponse = self.client.get(f"/api/devis/{devis.id}/")

        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["estimation_ia"]["id"], estimation.id)
        self.assertEqual(
            Decimal(reponse.data["estimation_ia"]["prix_predit"]),
            Decimal("4321.00"),
        )

    def test_liste_estimation_filtree_par_commande(self):
        commande_1 = self._commande()
        commande_2 = self._commande()
        cree_1 = self._creer_devis(commande_1, composants=[self.composant_1.id])
        cree_2 = self._creer_devis(commande_2, composants=[self.composant_1.id])
        self.assertEqual(cree_1.status_code, 201, cree_1.data)
        self.assertEqual(cree_2.status_code, 201, cree_2.data)
        devis_1 = Devis.objects.get(pk=cree_1.data["id"])
        devis_2 = Devis.objects.get(pk=cree_2.data["id"])
        estimation_1, _ = EstimationIA.objects.update_or_create(
            devis=devis_1,
            defaults={
                "prix_predit": Decimal("1000.00"),
                "duree_predite": 2,
                "version_modele": "test-v1",
                "methode": EstimationIA.Methode.HEURISTIQUE,
            },
        )
        EstimationIA.objects.update_or_create(
            devis=devis_2,
            defaults={
                "prix_predit": Decimal("2000.00"),
                "duree_predite": 3,
                "version_modele": "test-v1",
                "methode": EstimationIA.Methode.HEURISTIQUE,
            },
        )

        reponse = self.client.get(f"/api/estimations/?commande={commande_1.id}")

        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(len(reponse.data), 1, reponse.data)
        self.assertEqual(reponse.data[0]["id"], estimation_1.id)
        self.assertEqual(reponse.data[0]["commande_id"], commande_1.id)

    def test_rattrapage_catalogue_reprend_le_calcul_deterministe(self):
        commande = self._commande()
        cree = self._creer_devis(commande, composants=[self.composant_1.id])
        self.assertEqual(cree.status_code, 201, cree.data)
        devis = Devis.objects.get(pk=cree.data["id"])
        EstimationIA.objects.filter(devis=devis).delete()

        call_command(
            "rattraper_estimations_ia",
            "--appliquer",
            "--devis",
            str(devis.id),
            stdout=StringIO(),
        )

        estimation = EstimationIA.objects.get(devis=devis)
        self.assertEqual(estimation.methode, EstimationIA.Methode.CATALOGUE)
        self.assertEqual(estimation.version_modele, "catalogue-v1")
        self.assertEqual(estimation.prix_predit, devis.prix_revient)
        self.assertEqual(estimation.duree_predite, devis.duree_production)

    def test_liste_estimation_vide_si_commande_sans_estimation(self):
        commande = self._commande()

        reponse = self.client.get(f"/api/estimations/?commande={commande.id}")

        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data, [])
