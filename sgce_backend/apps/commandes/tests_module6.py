from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from apps.catalogue.models import PosteDeCharge
from apps.utilisateurs.models import Utilisateur

from .models import (
    Atelier,
    Commande,
    DossierFabrication,
    EtapeProduction,
    ExecutionOperation,
    OrganismeClient,
)


class _PerimetreProductionMixin:
    """
    Jeu de données contrôlé pour le Module 6 : deux ateliers de référence,
    un Chef à la tête de SPA uniquement, un Chef sans atelier, un Admin, un
    Agent SDO et un Magasinier ; un dossier par atelier, en statut CREE sur
    des commandes validées.
    """

    def setUp(self):
        self.client = APIClient()

        self.agent = Utilisateur.objects.create_user(
            username="m6-agent", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef_spa = Utilisateur.objects.create_user(
            username="m6-chef-spa", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.chef_zero = Utilisateur.objects.create_user(
            username="m6-chef-zero", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.admin = Utilisateur.objects.create_user(
            username="m6-admin", password="x", role=Utilisateur.Role.ADMIN
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="m6-magasin", password="x", role=Utilisateur.Role.MAGASINIER
        )

        self.organisme = OrganismeClient.objects.create(
            nom="Client Module 6", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.spa = Atelier.objects.create(nom=Atelier.Nom.SPA, chef_atelier=self.chef_spa)
        self.spb = Atelier.objects.create(nom=Atelier.Nom.SPB, chef_atelier=None)

        self.commande_spa = Commande.objects.create(
            organisme=self.organisme, quantite=10, atelier="SPA",
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        self.dossier_spa = DossierFabrication.objects.create(
            commande=self.commande_spa, atelier=self.spa
        )
        self.commande_spb = Commande.objects.create(
            organisme=self.organisme, quantite=20, atelier="SPB",
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        self.dossier_spb = DossierFabrication.objects.create(
            commande=self.commande_spb, atelier=self.spb
        )
        self.poste = PosteDeCharge.objects.create(
            nom="Presse M6", cout_horaire=Decimal("50.00")
        )


class PerimetreAtelierChefApiTests(_PerimetreProductionMixin, TestCase):
    """
    RG17 : un Chef d'atelier ne consulte ni ne modifie que les objets de
    production de son atelier. L'Administrateur, l'Agent SDO et le Magasinier
    gardent la lecture des deux ateliers (suivi d'avancement).
    """

    def _ids(self, reponse):
        return {d["id"] for d in reponse.data}

    def test_un_chef_voit_seulement_les_dossiers_de_son_atelier(self):
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.get("/api/dossiers/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        ids = self._ids(reponse)
        self.assertIn(self.dossier_spa.id, ids)
        self.assertNotIn(self.dossier_spb.id, ids)

    def test_un_chef_ne_peut_pas_consulter_un_dossier_dun_autre_atelier(self):
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.get(f"/api/dossiers/{self.dossier_spb.id}/")
        self.assertEqual(reponse.status_code, 404, reponse.data)

    def test_un_chef_ne_peut_pas_modifier_un_dossier_dun_autre_atelier(self):
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier_spb.id}/",
            {"statut_production": "EN_COURS"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 404, reponse.data)
        self.dossier_spb.refresh_from_db()
        self.assertEqual(self.dossier_spb.statut_production, "CREE")

    def test_un_chef_agit_sur_son_propre_atelier(self):
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "EN_COURS"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.dossier_spa.refresh_from_db()
        self.assertEqual(self.dossier_spa.statut_production, "EN_COURS")

    def test_un_chef_ne_peut_pas_creer_une_etape_sur_un_dossier_etranger(self):
        """Le POST passe par la liste : la garde est portée par le serializer."""
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.post(
            "/api/etapes/",
            {"dossier": self.dossier_spb.id, "libelle": "Découpe", "ordre": 1},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("dossier", reponse.data)
        self.assertEqual(EtapeProduction.objects.filter(dossier=self.dossier_spb).count(), 0)

    def test_un_chef_peut_creer_une_etape_sur_un_dossier_de_son_atelier(self):
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.post(
            "/api/etapes/",
            {"dossier": self.dossier_spa.id, "libelle": "Impression", "ordre": 1},
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(EtapeProduction.objects.filter(dossier=self.dossier_spa).count(), 1)

    def test_un_chef_ne_peut_pas_saisir_une_execution_sur_un_dossier_etranger(self):
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.post(
            "/api/executions-operation/",
            {"dossier": self.dossier_spb.id, "poste": self.poste.id, "temps_reel": 30},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("dossier", reponse.data)
        self.assertEqual(ExecutionOperation.objects.filter(dossier=self.dossier_spb).count(), 0)

    def test_un_chef_ne_voit_les_etapes_que_de_son_atelier(self):
        EtapeProduction.objects.create(dossier=self.dossier_spa, ordre=1, libelle="SPA")
        EtapeProduction.objects.create(dossier=self.dossier_spb, ordre=1, libelle="SPB")
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.get("/api/etapes/")
        dossiers_vus = {e["dossier"] for e in reponse.data}
        self.assertEqual(dossiers_vus, {self.dossier_spa.id})

    def test_un_chef_sans_atelier_ne_voit_et_ne_crit_rien(self):
        """Chef rattaché à zéro atelier : jamais d'accès global implicite."""
        self.client.force_authenticate(user=self.chef_zero)
        liste = self.client.get("/api/dossiers/")
        self.assertEqual(liste.status_code, 200, liste.data)
        self.assertEqual(len(liste.data), 0)
        detail = self.client.get(f"/api/dossiers/{self.dossier_spa.id}/")
        self.assertEqual(detail.status_code, 404, detail.data)
        creation = self.client.post(
            "/api/etapes/",
            {"dossier": self.dossier_spa.id, "libelle": "Test", "ordre": 1},
            format="json",
        )
        self.assertEqual(creation.status_code, 400, creation.data)
        self.assertIn("dossier", creation.data)

    def test_admin_voit_les_deux_ateliers(self):
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.get("/api/dossiers/")
        ids = self._ids(reponse)
        self.assertIn(self.dossier_spa.id, ids)
        self.assertIn(self.dossier_spb.id, ids)

    def test_lecture_des_dossiers_ouverte_aux_autres_roles(self):
        """Agent SDO et Magasinier suivent l'avancement des deux ateliers."""
        for user in (self.agent, self.magasinier):
            self.client.force_authenticate(user=user)
            reponse = self.client.get("/api/dossiers/")
            ids = self._ids(reponse)
            self.assertEqual(
                {self.dossier_spa.id, self.dossier_spb.id}, ids,
                f"{user.role} doit lire les deux ateliers",
            )


class SynchronisationStatutCommandeDossierTests(_PerimetreProductionMixin, TestCase):
    """
    Transitions déjà en vigueur dans le projet : EN_COURS lance la production,
    CREE la rouvre, TERMINE ne touche pas au statut de commande (LIVREE relève
    de la facture définitive, RG13). Les commandes LIVREE/ANNULEE ne sont
    jamais écrasées.
    """

    def test_termine_ne_pousse_jamais_la_commande_a_livree(self):
        self.client.force_authenticate(user=self.admin)
        # On démarre la production pour obtenir EN_PRODUCTION.
        self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "EN_COURS"}, format="json",
        )
        self.commande_spa.refresh_from_db()
        self.assertEqual(self.commande_spa.statut, Commande.Statut.EN_PRODUCTION)

        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "TERMINE"}, format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande_spa.refresh_from_db()
        self.assertEqual(
            self.commande_spa.statut, Commande.Statut.EN_PRODUCTION,
            "un dossier terminé reste en production tant que la facture "
            "définitive n'a pas été émise (RG13)",
        )
        self.dossier_spa.refresh_from_db()
        self.assertIsNotNone(self.dossier_spa.date_cloture)

    def test_termine_sur_commande_validee_ne_change_pas_le_statut(self):
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "TERMINE"}, format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande_spa.refresh_from_db()
        self.assertEqual(self.commande_spa.statut, Commande.Statut.VALIDEE)

    def test_reouverture_termine_vers_en_cours_reste_en_production(self):
        self.client.force_authenticate(user=self.admin)
        self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "EN_COURS"}, format="json",
        )
        self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "TERMINE"}, format="json",
        )
        self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "EN_COURS"}, format="json",
        )
        self.commande_spa.refresh_from_db()
        self.assertEqual(self.commande_spa.statut, Commande.Statut.EN_PRODUCTION)

    def test_commande_livree_ne_redevient_pas_en_production(self):
        # Commande livrée (état terminal posé par la facture) : une écriture
        # sur le dossier ne doit jamais la faire régresser.
        Commande.objects.filter(pk=self.commande_spa.pk).update(statut=Commande.Statut.LIVREE)
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "EN_COURS"}, format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande_spa.refresh_from_db()
        self.assertEqual(self.commande_spa.statut, Commande.Statut.LIVREE)

    def test_en_cours_passe_toujours_la_commande_validee_en_production(self):
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier_spa.id}/",
            {"statut_production": "EN_COURS"}, format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande_spa.refresh_from_db()
        self.assertEqual(self.commande_spa.statut, Commande.Statut.EN_PRODUCTION)
