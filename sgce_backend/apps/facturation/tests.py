from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from apps.commandes.models import Atelier, Commande, DossierFabrication, OrganismeClient
from apps.notifications.models import Notification
from apps.utilisateurs.models import Utilisateur

from .models import Facture


class SuiviPaiementFactureApiTests(TestCase):
    """
    P2 : `statut_paiement` etait defini sur le modele mais expose nulle part et
    aucune vue ne permettait de le modifier (FactureDetailView etait en lecture
    seule). Un encaissement ne pouvait donc jamais etre constate.

    La correction ouvre une exception d'ecriture limitee a ce champ, reservee a
    l'Agent SDO (et l'Admin), le reste de la facture restant immuable.
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-fact", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-fact", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPA)
        organisme = OrganismeClient.objects.create(
            nom="Client facture", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(
            organisme=organisme, quantite=10, cree_par=self.agent
        )
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande,
            atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        self.facture = Facture.objects.create(
            dossier=self.dossier,
            type_facture=Facture.TypeFacture.PROFORMA,
            montant=Decimal("1500.00"),
            emise_par=self.agent,
        )

    def test_statut_paiement_expose_en_consultation(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get(f"/api/factures/{self.facture.id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["statut_paiement"], Facture.StatutPaiement.EN_ATTENTE)

    def test_agent_sdo_constate_un_encaissement(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.facture.refresh_from_db()
        self.assertEqual(self.facture.statut_paiement, Facture.StatutPaiement.PAYEE)

    def test_montant_de_la_facture_reste_immuable(self):
        """Piece comptable : seul le statut de paiement peut evoluer."""
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE, "montant": "1.00"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.facture.refresh_from_db()
        self.assertEqual(self.facture.montant, Decimal("1500.00"))

    def test_statut_paiement_invalide_refuse(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": "DEJA_REGLE"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_encaissement_reserve_a_l_agent_sdo(self):
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE},
            format="json",
        )
        self.assertEqual(reponse.status_code, 403)
        self.facture.refresh_from_db()
        self.assertEqual(self.facture.statut_paiement, Facture.StatutPaiement.EN_ATTENTE)

    def test_consultation_rest_ouverte_aux_roles_lecture(self):
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.get(f"/api/factures/{self.facture.id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)


class EmissionFactureDefinitiveApiTests(TestCase):
    """
    P1 : l'emission d'une facture definitive faisait passer la commande a LIVREE
    par `queryset.update()`, ce qui court-circuitait la notification RG18.
    Couvre aussi RG13 (facture definitive apres production terminee) et la
    cloture automatique du dossier (date_cloture, P2).
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-def", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.admin = Utilisateur.objects.create_user(
            username="admin-def", password="x", role=Utilisateur.Role.ADMIN
        )
        self.client.force_authenticate(user=self.agent)

        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPB)
        organisme = OrganismeClient.objects.create(
            nom="Client definitive", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(
            organisme=organisme, quantite=25, cree_par=self.agent
        )
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande, atelier=self.atelier
        )

    def _emettre(self, type_facture):
        return self.client.post(
            "/api/factures/",
            {
                "dossier": self.dossier.id,
                "type_facture": type_facture,
                "montant": "2500.00",
            },
            format="json",
        )

    def test_facture_definitive_refusee_tant_que_production_non_terminee(self):
        """RG13."""
        reponse = self._emettre(Facture.TypeFacture.DEFINITIVE)
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("type_facture", reponse.data)
        self.commande.refresh_from_db()
        self.assertNotEqual(self.commande.statut, Commande.Statut.LIVREE)

    def test_date_cloture_renseignee_a_la_fin_de_production(self):
        """P2 : la date de clôture n'est plus laissée vide."""
        self.assertIsNone(self.dossier.date_cloture)
        self.dossier.statut_production = DossierFabrication.Statut.TERMINE
        self.dossier.save()
        self.dossier.refresh_from_db()
        self.assertIsNotNone(self.dossier.date_cloture)

        self.dossier.statut_production = DossierFabrication.Statut.EN_COURS
        self.dossier.save()
        self.dossier.refresh_from_db()
        self.assertIsNone(self.dossier.date_cloture)

    def test_facture_definitive_livre_la_commande_et_notifie(self):
        self.dossier.statut_production = DossierFabrication.Statut.TERMINE
        self.dossier.save()

        reponse = self._emettre(Facture.TypeFacture.DEFINITIVE)
        self.assertEqual(reponse.status_code, 201, reponse.data)

        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.LIVREE)

        # RG18 : notification emise malgre le changement de statut indirect.
        for destinataire in (self.agent, self.admin):
            self.assertTrue(
                Notification.objects.filter(
                    destinataire=destinataire,
                    categorie=Notification.Categorie.COMMANDE,
                    reference_objet_id=self.commande.pk,
                ).exists(),
                f"la notification RG18 de la commande livree doit parvenir a {destinataire}",
            )

    def test_facture_proforma_ne_change_pas_le_statut_de_la_commande(self):
        reponse = self._emettre(Facture.TypeFacture.PROFORMA)
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.commande.refresh_from_db()
        self.assertNotEqual(self.commande.statut, Commande.Statut.LIVREE)
