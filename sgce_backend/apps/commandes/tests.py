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
    ModificationValeurCatalogue,
    PosteDeCharge,
    Produit,
)
from apps.notifications.models import Notification
from apps.utilisateurs.models import Utilisateur

from .management.commands.reparer_devis_historiques import (
    analyser_devis,
    date_cloture_reconstruite,
    reparer_devis,
)
from .models import (
    Article,
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    EtapeProduction,
    ExecutionOperation,
    LigneDevis,
    LigneMatiereDevis,
    LigneOperationDevis,
    MouvementStock,
    OrganismeClient,
)


class DevisInstancieCatalogueApiTests(TestCase):
    """
    Couvre le parcours complet RG27 : un Agent SDO crée un devis rattaché à
    un produit du catalogue sans saisir de prix de revient - le serveur le
    calcule automatiquement à partir de la nomenclature.
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent1", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.FEUILLE_VOLANTE)
        self.produit = Produit.objects.create(famille=famille, nom="Flyer A4 test")
        article = Article.objects.create(designation="Papier A4 test", cout_unitaire=Decimal("5.00"))
        composant = Composant.objects.create(produit=self.produit, ordre=1, designation="Unique")
        LigneMatierePremiere.objects.create(
            composant=composant, article=article, quantite_unitaire=Decimal("1.000")
        )
        machine = PosteDeCharge.objects.create(nom="Presse test", cout_horaire=Decimal("60.00"))
        LigneOperation.objects.create(
            composant=composant, poste=machine, libelle="Impression", temps_unitaire=Decimal("1.00")
        )
        # Par exemplaire : matière = 1*5 = 5 ; opération = (1/60)*60 = 1 -> total 6/exemplaire

        organisme = OrganismeClient.objects.create(
            nom="Client test", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=50)

    def test_creation_devis_sans_prix_revient_calcule_via_catalogue(self):
        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": "400.00",
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        # 50 exemplaires * 6.00 / exemplaire = 300.00
        self.assertEqual(reponse.data["prix_revient"], "300.00")

    def test_creation_devis_catalogue_genere_lignes_devis(self):
        """RG27 + RG28 : une LigneDevis prévisionnelle est générée par composant."""
        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": "400.00",
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        lignes = reponse.data["lignes_devis"]
        self.assertEqual(len(lignes), 1)
        # 50 exemplaires : matière 1*5*50 = 250 ; opération (1/60)*60*50 = 50
        self.assertEqual(lignes[0]["cout_matiere_estime"], "250.00")
        self.assertEqual(lignes[0]["cout_operation_estime"], "50.00")
        self.assertEqual(lignes[0]["cout_total_estime"], "300.00")

    def test_creation_devis_catalogue_avec_remarque_rg30(self):
        """RG30 : la remarque portée par la LigneDevis prévaut sur le catalogue."""
        composant = Composant.objects.get(produit=self.produit)
        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": "400.00",
                "duree_production": 2,
                "remarques_lignes": [
                    {"composant": composant.id, "remarque": "Papier recyclé à la demande du client"},
                ],
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(
            reponse.data["lignes_devis"][0]["remarque"],
            "Papier recyclé à la demande du client",
        )

    def test_creation_devis_catalogue_refuse_prix_revient_saisi(self):
        """RG27 : le prix de revient d'un devis catalogue est calculé, jamais saisi."""
        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_revient": "999.00",
                "prix_vente": "500.00",
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("prix_revient", reponse.data)

    def test_creation_devis_hors_catalogue_sans_prix_revient_est_refusee(self):
        reponse = self.client.post(
            "/api/devis/",
            {"commande": self.commande.id, "prix_vente": "500.00", "duree_production": 2},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("prix_revient", reponse.data)


class DossierFabricationApiTests(TestCase):
    """
    Couvre RG5 (dossier cree uniquement pour une commande validee, une fois)
    et la synchronisation du statut de la commande avec l'avancement du
    dossier : EN_COURS -> EN_PRODUCTION, retour CREE -> VALIDEE.
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent2", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef1", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.client.force_authenticate(user=self.agent)

        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPA, chef_atelier=self.chef)
        organisme = OrganismeClient.objects.create(
            nom="Client test", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=100)

    def test_dossier_refuse_pour_commande_livree(self):
        """Le bug signale : la commande LIVREE (issue du seed) ne doit pas permettre la creation (RG5)."""
        self.commande.statut = Commande.Statut.LIVREE
        self.commande.save()
        reponse = self.client.post("/api/dossiers/", {"commande": self.commande.id}, format="json")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn(
            "Un dossier de fabrication ne peut être créé que pour une commande validée (RG5).",
            reponse.data["commande"],
        )

    def test_creation_dossier_pour_commande_validee(self):
        self.commande.statut = Commande.Statut.VALIDEE
        self.commande.save()
        reponse = self.client.post("/api/dossiers/", {"commande": self.commande.id}, format="json")
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["statut_production"], "CREE")

    def test_dossier_en_cours_met_commande_en_production(self):
        self.commande.statut = Commande.Statut.VALIDEE
        self.commande.save()
        dossier_id = self.client.post(
            "/api/dossiers/", {"commande": self.commande.id}, format="json"
        ).data["id"]

        # Le chef d'atelier fait passer le dossier en cours (RG17)
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/dossiers/{dossier_id}/", {"statut_production": "EN_COURS"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.EN_PRODUCTION)

    def test_retour_dossier_a_cree_remet_commande_validee(self):
        self.commande.statut = Commande.Statut.VALIDEE
        self.commande.save()
        dossier_id = self.client.post(
            "/api/dossiers/", {"commande": self.commande.id}, format="json"
        ).data["id"]

        self.client.force_authenticate(user=self.chef)
        self.client.patch(f"/api/dossiers/{dossier_id}/", {"statut_production": "EN_COURS"}, format="json")
        reponse = self.client.patch(
            f"/api/dossiers/{dossier_id}/", {"statut_production": "CREE"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.VALIDEE)


class ValidationDevisGenereDossierAutomatiquementApiTests(TestCase):
    """
    Couvre l'écart comblé entre le mémoire (UC-03, section 5.10.4, RG4/RG5/
    RG8/RG34) et le code : la validation d'un devis catalogue déclenche
    automatiquement, sans action manuelle supplémentaire, la génération du
    dossier de fabrication, l'affectation à l'atelier le moins chargé, les
    étapes de production et la réservation des matières nécessaires.
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-rg4", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

        # RG8 : SPA a déjà 3 dossiers actifs, SPB n'en a aucun -> SPB doit
        # être choisi par l'équilibrage de charge.
        self.spa = Atelier.objects.create(nom=Atelier.Nom.SPA)
        self.spb = Atelier.objects.create(nom=Atelier.Nom.SPB)
        autre_organisme = OrganismeClient.objects.create(
            nom="Autre client", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        for _ in range(3):
            commande_bis = Commande.objects.create(organisme=autre_organisme, quantite=10, atelier="SPA")
            DossierFabrication.objects.create(commande=commande_bis, atelier=self.spa)

        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(famille=famille, nom="Brochure test")
        self.article = Article.objects.create(
            designation="Papier brochure test", cout_unitaire=Decimal("2.00"), quantite_stock=Decimal("1000")
        )
        composant = Composant.objects.create(produit=self.produit, ordre=1, designation="Corps")
        LigneMatierePremiere.objects.create(
            composant=composant, article=self.article, quantite_unitaire=Decimal("2.000")
        )
        poste = PosteDeCharge.objects.create(nom="Presse brochure", cout_horaire=Decimal("60.00"))
        LigneOperation.objects.create(
            composant=composant, poste=poste, libelle="Impression", temps_unitaire=Decimal("30.00")
        )

        organisme = OrganismeClient.objects.create(
            nom="Client RG4", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=20)
        reponse_devis = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": "800.00",
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse_devis.status_code, 201, reponse_devis.data)
        self.devis_id = reponse_devis.data["id"]

    def test_validation_devis_genere_dossier_atelier_moins_charge(self):
        reponse = self.client.patch(f"/api/devis/{self.devis_id}/", {"valide": True}, format="json")
        self.assertEqual(reponse.status_code, 200, reponse.data)

        self.commande.refresh_from_db()
        self.assertTrue(hasattr(self.commande, "dossier_fabrication"))
        dossier = self.commande.dossier_fabrication
        # RG8 : SPB (0 dossier actif) est choisi plutôt que SPA (3 dossiers actifs).
        self.assertEqual(dossier.atelier_id, self.spb.id)

    def test_validation_devis_genere_etapes_depuis_gamme_devis(self):
        """RG7 : une étape de production par ligne d'opération du devis."""
        self.client.patch(f"/api/devis/{self.devis_id}/", {"valide": True}, format="json")
        self.commande.refresh_from_db()
        dossier = self.commande.dossier_fabrication
        self.assertEqual(dossier.etapes.count(), 1)

    def test_validation_devis_reserve_le_stock_necessaire(self):
        """RG34 : réservation du stock avant toute sortie physique réelle."""
        self.client.patch(f"/api/devis/{self.devis_id}/", {"valide": True}, format="json")
        self.commande.refresh_from_db()
        dossier = self.commande.dossier_fabrication

        mouvement = MouvementStock.objects.get(dossier=dossier, article=self.article)
        self.assertEqual(mouvement.type_mouvement, MouvementStock.TypeMouvement.RESERVATION)
        # 20 exemplaires * 2.000 / exemplaire = 40.000
        self.assertEqual(mouvement.quantite, Decimal("40.000"))

        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_stock, Decimal("1000.00"))
        self.assertEqual(self.article.quantite_reservee, Decimal("40.00"))
        self.assertEqual(self.article.quantite_disponible, Decimal("960.00"))

    def test_validation_devis_est_idempotente_pour_le_dossier(self):
        """RG5 : une seule fois par commande, même si la validation est rejouée."""
        self.client.patch(f"/api/devis/{self.devis_id}/", {"valide": True}, format="json")
        self.commande.refresh_from_db()
        dossier_avant = self.commande.dossier_fabrication.id

        # Reconfirmation sans changement : ne doit pas échouer ni dupliquer le dossier.
        reponse = self.client.patch(f"/api/devis/{self.devis_id}/", {"valide": True}, format="json")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.dossier_fabrication.id, dossier_avant)


class CorrectionsRegressionsApiTests(TestCase):
    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(username="agent-fix", password="x", role=Utilisateur.Role.AGENT_SDO)
        self.chef = Utilisateur.objects.create_user(username="chef-fix", password="x", role=Utilisateur.Role.CHEF_ATELIER)
        self.client.force_authenticate(user=self.agent)
        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPA, chef_atelier=self.chef)
        organisme = OrganismeClient.objects.create(nom="Client fix", type=OrganismeClient.TypeOrganisme.PARTICULIER)
        self.commande = Commande.objects.create(organisme=organisme, quantite=10)
        self.article = Article.objects.create(designation="Papier fix", cout_unitaire=Decimal("5"), quantite_stock=100)
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        produit = Produit.objects.create(famille=famille, nom="Produit fix")
        composant = Composant.objects.create(produit=produit, ordre=1, designation="Composant")
        LigneMatierePremiere.objects.create(composant=composant, article=self.article, quantite_unitaire=Decimal("1"))
        poste = PosteDeCharge.objects.create(nom="Poste fix", cout_horaire=Decimal("60"))
        LigneOperation.objects.create(composant=composant, poste=poste, libelle="Op", temps_unitaire=Decimal("1"))
        self.devis = Devis.objects.create(commande=self.commande, produit_catalogue=produit, prix_revient=Decimal("60"), prix_vente=Decimal("100"))
        self.devis.generer_lignes_devis()

    def test_option_recalcule_le_prix_revient(self):
        self.client.post("/api/options-devis/", {"devis": self.devis.id, "libelle": "Option", "surcout_matiere": "25.00"}, format="json")
        self.devis.refresh_from_db()
        self.assertEqual(self.devis.prix_revient, Decimal("85.00"))

    def test_sortie_consomme_reservation_sans_double_decrement(self):
        self.devis.valide = True
        self.devis.save(update_fields=["valide"])
        dossier = DossierFabrication.objects.create(commande=self.commande, atelier=self.atelier)
        MouvementStock.objects.create(article=self.article, dossier=dossier, type_mouvement=MouvementStock.TypeMouvement.RESERVATION, quantite=40)
        MouvementStock.objects.create(article=self.article, dossier=dossier, type_mouvement=MouvementStock.TypeMouvement.SORTIE, quantite=40)
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_stock, Decimal("60.00"))
        self.assertEqual(self.article.quantite_reservee, Decimal("0.00"))

    def test_devis_valide_ne_peut_pas_etre_reouvert(self):
        self.devis.valide = True
        self.devis.save(update_fields=["valide"])
        reponse = self.client.patch(f"/api/devis/{self.devis.id}/", {"valide": False}, format="json")
        self.assertEqual(reponse.status_code, 400)



class DevisValideNestPlusModifiableApiTests(TestCase):
    """RG16 / UC-13 : un devis déjà validé ne peut plus être modifié."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-rg16", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)
        Atelier.objects.get_or_create(nom=Atelier.Nom.SPA)

        organisme = OrganismeClient.objects.create(
            nom="Client RG16", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=10)
        self.devis = Devis.objects.create(
            commande=self.commande, prix_revient=Decimal("100.00"), prix_vente=Decimal("150.00")
        )

    def test_modification_refusee_apres_validation(self):
        self.client.patch(f"/api/devis/{self.devis.id}/", {"valide": True}, format="json")

        reponse = self.client.patch(
            f"/api/devis/{self.devis.id}/", {"prix_vente": "999.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 400)

        self.devis.refresh_from_db()
        self.assertEqual(self.devis.prix_vente, Decimal("150.00"))

    def test_reconfirmation_sans_changement_est_acceptee(self):
        self.client.patch(f"/api/devis/{self.devis.id}/", {"valide": True}, format="json")
        reponse = self.client.patch(f"/api/devis/{self.devis.id}/", {"valide": True}, format="json")
        self.assertEqual(reponse.status_code, 200, reponse.data)

    def test_modification_autorisee_avant_validation(self):
        reponse = self.client.patch(
            f"/api/devis/{self.devis.id}/", {"prix_vente": "175.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.devis.refresh_from_db()
        self.assertEqual(self.devis.prix_vente, Decimal("175.00"))


class OrganismesClientsApiTests(TestCase):
    """Liste et fiche des organismes clients (UC-14 : historique du client)."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_orga", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef_orga", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.admin = Utilisateur.objects.create_user(
            username="admin_orga", password="x", role=Utilisateur.Role.ADMIN
        )
        self.organisme = OrganismeClient.objects.create(
            nom="Ministère test",
            type=OrganismeClient.TypeOrganisme.MINISTERE,
            nif_stat="123456789",
            telephone="0340000000",
        )
        Commande.objects.create(organisme=self.organisme, quantite=10)
        Commande.objects.create(organisme=self.organisme, quantite=20)

    def test_liste_expose_le_nombre_de_commandes_et_le_type_lisible(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get("/api/organismes/")
        self.assertEqual(reponse.status_code, 200)
        ligne = next(o for o in reponse.json() if o["id"] == self.organisme.id)
        self.assertEqual(ligne["nombre_commandes"], 2)
        self.assertEqual(ligne["type_display"], "Ministère")

    def test_detail_organisme(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get(f"/api/organismes/{self.organisme.id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["nom"], "Ministère test")
        self.assertEqual(reponse.data["nif_stat"], "123456789")
        self.assertEqual(reponse.data["nombre_commandes"], 2)

    def test_detail_reserve_a_l_agent_sdo(self):
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.get(f"/api/organismes/{self.organisme.id}/")
        self.assertEqual(reponse.status_code, 403)

    def test_historique_commandes_filtre_par_organisme(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get(f"/api/commandes/?organisme={self.organisme.id}")
        self.assertEqual(reponse.status_code, 200)
        lignes = reponse.json()
        self.assertEqual(len(lignes), 2)
        self.assertTrue(all(c["organisme"] == self.organisme.id for c in lignes))

    def test_modification_organisme(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/organismes/{self.organisme.id}/",
            {"telephone": "0341111111", "contact_principal": "M. Rakoto"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.organisme.refresh_from_db()
        self.assertEqual(self.organisme.telephone, "0341111111")
        self.assertEqual(self.organisme.contact_principal, "M. Rakoto")

    def test_suppression_refusee_si_commandes_rattachees(self):
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.delete(f"/api/organismes/{self.organisme.id}/")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("commandes", reponse.data["detail"])
        self.assertTrue(OrganismeClient.objects.filter(pk=self.organisme.pk).exists())

    def test_suppression_reservee_a_l_admin(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.delete(f"/api/organismes/{self.organisme.id}/")
        self.assertEqual(reponse.status_code, 403)

    def test_admin_supprime_un_organisme_sans_commande(self):
        vide = OrganismeClient.objects.create(
            nom="Organisme sans commande",
            type=OrganismeClient.TypeOrganisme.PARTICULIER,
        )
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.delete(f"/api/organismes/{vide.id}/")
        self.assertEqual(reponse.status_code, 204, reponse.data)
        self.assertFalse(OrganismeClient.objects.filter(pk=vide.pk).exists())


class AnnulationCommandeEtClotureDossierApiTests(TestCase):
    """
    P2 : trois etats declaratifs restaient inaccessibles a l'ecriture.

    - Commande.Statut.ANNULEE : traduit et colore dans l'interface, mais `statut`
      est en lecture seule dans CommandeSerializer et aucune vue n'exposait
      d'annulation. Une commande annulee cote client restait vivante et, faute
      de liberation, ses reserves de stock (RG34) bloquaient la capacite du
      magasin.
    - DossierFabrication.date_cloture : jamais renseignee, alors que RG12/RG13
      s'appuient sur la fin reelle de production.
    - Devis hors catalogue : aucun LigneOperationDevis, donc dossier sans aucune
      etape (RG7) — le Chef d'atelier ne pouvait rien demarrer ni tracer.

    Couvre aussi la notification RG18 du changement de statut de commande, que
    les mises a jour par queryset.update() annihilait silencieusement.
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-p2", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-p2", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        # Destinataire des notifications RG18 (les destinataires sont les Admins
        # plus l'auteur de la commande : sans eux, aucune notification n'est
        # creee et le test ne prouverait plus rien).
        self.admin = Utilisateur.objects.create_user(
            username="admin-p2", password="x", role=Utilisateur.Role.ADMIN
        )
        self.client.force_authenticate(user=self.agent)

        self.spa = Atelier.objects.create(nom=Atelier.Nom.SPA, chef_atelier=self.chef)
        Atelier.objects.create(nom=Atelier.Nom.SPB, chef_atelier=self.chef)

        self.article = Article.objects.create(
            designation="Papier offset P2",
            cout_unitaire=Decimal("2.00"),
            quantite_stock=Decimal("1000"),
            seuil_securite=Decimal("0"),
        )
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(famille=famille, nom="Brochure P2")
        composant = Composant.objects.create(produit=self.produit, ordre=1, designation="Corps")
        LigneMatierePremiere.objects.create(
            composant=composant, article=self.article, quantite_unitaire=Decimal("2.000")
        )
        poste = PosteDeCharge.objects.create(nom="Presse P2", cout_horaire=Decimal("60.00"))
        LigneOperation.objects.create(
            composant=composant, poste=poste, libelle="Impression", temps_unitaire=Decimal("30.00")
        )

        self.organisme = OrganismeClient.objects.create(
            nom="Client P2", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )

    def _commande_validee_avec_dossier(self, quantite=20):
        """Parcours complet : commande -> devis catalogue -> validation -> dossier (RG4)."""
        commande = Commande.objects.create(
            organisme=self.organisme, quantite=quantite, cree_par=self.agent
        )
        reponse_devis = self.client.post(
            "/api/devis/",
            {
                "commande": commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": "800.00",
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse_devis.status_code, 201, reponse_devis.data)
        devis_id = reponse_devis.data["id"]

        reponse_validation = self.client.patch(
            f"/api/devis/{devis_id}/", {"valide": True}, format="json"
        )
        self.assertEqual(reponse_validation.status_code, 200, reponse_validation.data)

        commande.refresh_from_db()
        return commande, commande.dossier_fabrication

    def test_validation_devis_notifie_le_changement_de_statut(self):
        """RG18 : le passage a VALIDEE doit notifier (queryset.update() le perdait)."""
        commande, _ = self._commande_validee_avec_dossier()
        self.assertEqual(commande.statut, Commande.Statut.VALIDEE)
        for destinataire in (self.admin, self.agent):
            self.assertTrue(
                Notification.objects.filter(
                    destinataire=destinataire,
                    categorie=Notification.Categorie.COMMANDE,
                    reference_objet_id=commande.pk,
                ).exists(),
                f"la notification RG18 de la commande validée doit parvenir à {destinataire}",
            )

    def test_date_cloture_renseignee_quand_le_dossier_passe_termine(self):
        _, dossier = self._commande_validee_avec_dossier()
        self.assertIsNone(dossier.date_cloture)

        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/dossiers/{dossier.id}/", {"statut_production": "TERMINE"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        dossier.refresh_from_db()
        self.assertIsNotNone(dossier.date_cloture, "RG12 : la cloture doit etre tracee")

        # Rouvert, le dossier ne doit plus afficher de date de cloture.
        reponse = self.client.patch(
            f"/api/dossiers/{dossier.id}/", {"statut_production": "EN_COURS"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        dossier.refresh_from_db()
        self.assertIsNone(dossier.date_cloture)

    def test_devis_hors_catalogue_genere_au_moins_une_etape(self):
        """RG7/RG35 : un dossier sur mesure doit rester planifiable."""
        commande = Commande.objects.create(organisme=self.organisme, quantite=15)
        reponse_devis = self.client.post(
            "/api/devis/",
            {
                "commande": commande.id,
                "prix_revient": "120.00",
                "prix_vente": "200.00",
                "duree_production": 3,
            },
            format="json",
        )
        self.assertEqual(reponse_devis.status_code, 201, reponse_devis.data)
        reponse_validation = self.client.patch(
            f"/api/devis/{reponse_devis.data['id']}/", {"valide": True}, format="json"
        )
        self.assertEqual(reponse_validation.status_code, 200, reponse_validation.data)

        commande.refresh_from_db()
        dossier = commande.dossier_fabrication
        etapes = list(dossier.etapes.all())
        self.assertEqual(len(etapes), 1, "faute de gamme catalogue, une etape generic est creee")
        self.assertIsNone(etapes[0].poste, "aucun poste de charge invente pour du sur mesure")

    def test_annulation_commande_validee_libere_les_reservations(self):
        """RG34 a l'endroit : annuler rend au magasin ce qui etait reserve."""
        commande, dossier = self._commande_validee_avec_dossier()
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, Decimal("40.00"))
        self.assertEqual(self.article.quantite_disponible, Decimal("960.00"))

        reponse = self.client.post(f"/api/commandes/{commande.id}/annuler/", format="json")
        self.assertEqual(reponse.status_code, 200, reponse.data)

        commande.refresh_from_db()
        self.assertEqual(commande.statut, Commande.Statut.ANNULEE)
        self.assertTrue(
            Notification.objects.filter(
                destinataire=self.agent,
                categorie=Notification.Categorie.COMMANDE,
                reference_objet_id=commande.pk,
            ).exists(),
            "l'annulation doit aussi notifier RG18",
        )
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, Decimal("0.00"))
        self.assertEqual(self.article.quantite_stock, Decimal("1000"))
        self.assertEqual(self.article.quantite_disponible, Decimal("1000.00"))

        liberation = MouvementStock.objects.get(
            dossier=dossier, type_mouvement=MouvementStock.TypeMouvement.LIBERATION
        )
        self.assertEqual(liberation.quantite, Decimal("40.00"))

    def test_annulation_refusee_si_la_production_est_demarree(self):
        commande, dossier = self._commande_validee_avec_dossier()
        self.client.force_authenticate(user=self.chef)
        self.client.patch(
            f"/api/dossiers/{dossier.id}/", {"statut_production": "EN_COURS"}, format="json"
        )
        self.client.force_authenticate(user=self.agent)

        reponse = self.client.post(f"/api/commandes/{commande.id}/annuler/", format="json")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("statut", reponse.data)
        commande.refresh_from_db()
        self.assertEqual(commande.statut, Commande.Statut.EN_PRODUCTION)

    def test_annulation_refusee_si_commande_livree_et_acceptee_si_en_attente(self):
        commande, _ = self._commande_validee_avec_dossier()
        Commande.objects.filter(pk=commande.pk).update(statut=Commande.Statut.LIVREE)
        reponse = self.client.post(f"/api/commandes/{commande.id}/annuler/", format="json")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("livr", reponse.data["statut"][0])

        brouillon = Commande.objects.create(
            organisme=self.organisme, quantite=5, cree_par=self.agent
        )
        reponse = self.client.post(f"/api/commandes/{brouillon.id}/annuler/", format="json")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        brouillon.refresh_from_db()
        self.assertEqual(brouillon.statut, Commande.Statut.ANNULEE)

    def test_le_dossier_d_une_commande_annulee_ne_peut_plus_avancer(self):
        commande, dossier = self._commande_validee_avec_dossier()
        self.client.post(f"/api/commandes/{commande.id}/annuler/", format="json")

        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/dossiers/{dossier.id}/", {"statut_production": "EN_COURS"}, format="json"
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("commande", reponse.data)
        dossier.refresh_from_db()
        self.assertEqual(dossier.statut_production, DossierFabrication.Statut.CREE)

    def test_annulation_reservee_a_l_agent_sdo(self):
        commande, _ = self._commande_validee_avec_dossier()
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.post(f"/api/commandes/{commande.id}/annuler/", format="json")
        self.assertEqual(reponse.status_code, 403)

class ReparationDevisHistoriquesTests(TestCase):
    """
    Les devis catalogue crees avant le correctif du `bulk_create` Oracle sont
    restes sans detail matiere/operation (RG39) : le 500 partait APRES
    l'insertion des LigneDevis. Faute de detail, plus rien de la chaine n'est
    alimente — ni etape de production (RG7), ni reservation de matiere (RG34),
    ni meme prix de revient (RG27/RG28). Comme RG16 interdit de modifier un
    devis valide via l'API, la seule sortie possible est la commande de gestion
    `reparer_devis_historiques`.

    Ces tests reproduisent l'etat laisse par le bug et verifient que la
    reparation complete sans rien detruire, ne reinvente rien quand le
    catalogue est vide, et reste refusee (rouleback) si la disponibilite
    manque (RG11).
    """

    def setUp(self):
        self.admin = Utilisateur.objects.create_user(
            username="admin-rep", password="x", role=Utilisateur.Role.ADMIN
        )
        self.agent = Utilisateur.objects.create_user(
            username="agent-rep", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.spa = Atelier.objects.create(nom=Atelier.Nom.SPA)
        self.poste = PosteDeCharge.objects.create(
            nom="Presse reparation", cout_horaire=Decimal("60.00")
        )
        self.article = Article.objects.create(
            designation="Papier reparation",
            cout_unitaire=Decimal("5.00"),
            quantite_stock=Decimal("1000"),
            seuil_securite=Decimal("0"),
        )
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(famille=famille, nom="Brochure reparation")
        self.composant = Composant.objects.create(
            produit=self.produit, ordre=1, designation="Corps"
        )
        LigneMatierePremiere.objects.create(
            composant=self.composant, article=self.article, quantite_unitaire=Decimal("1.000")
        )
        LigneOperation.objects.create(
            composant=self.composant, poste=self.poste,
            libelle="Impression", temps_unitaire=Decimal("1.00"),
        )
        # Par exemplaire : matiere 1*5 = 5 Ar ; operation (1/60)*60 = 1 Ar.
        self.organisme = OrganismeClient.objects.create(
            nom="Client reparation", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )

    def _devis_historique_incomplet(self, quantite=50):
        """
        Etat laisse par le bug : une LigneDevis sans aucun detail, un devis
        valide au prix de revient a 0, et un dossier sans etape ni reservation.
        """
        commande = Commande.objects.create(
            organisme=self.organisme, quantite=quantite,
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        devis = Devis.objects.create(
            commande=commande, produit_catalogue=self.produit,
            prix_revient=Decimal("0.00"), prix_vente=Decimal("900.00"),
            duree_production=2, valide=True,
        )
        LigneDevis.objects.create(
            devis=devis, composant=self.composant,
            remarque="Papier recycle demande par le client",
        )
        dossier = DossierFabrication.objects.create(commande=commande, atelier=self.spa)
        return commande, devis, dossier

    def _reparer(self, devis=None, **options):
        sortie = StringIO()
        args = {"stdout": sortie, **options}
        if devis is not None:
            args["devis_ids"] = [devis.id]
        call_command("reparer_devis_historiques", **args)
        return sortie.getvalue()

    def test_le_diagnostic_releve_le_detail_et_les_etapes_manquants(self):
        _, devis, _ = self._devis_historique_incomplet()
        ecartes = analyser_devis(devis)
        joint = " ".join(ecartes)
        self.assertIn("RG39", joint)
        self.assertIn("RG7", joint)
        # Le besoin de matiere est inconnu tant que le detail n'existe pas :
        # RG34 n'est signalable qu'apres recopie du catalogue.
        self.assertNotIn("RG34", joint)

        devis.completer_detail_catalogue()
        joint_apres_detail = " ".join(analyser_devis(devis))
        self.assertIn("RG34", joint_apres_detail)

    def test_sans_appliquer_la_commande_necrit_rien(self):
        _, devis, dossier = self._devis_historique_incomplet()
        sortie = self._reparer(devis)
        self.assertIn("DIAGNOSTIC", sortie)
        self.assertIn("RG39", sortie)
        self.assertEqual(LigneMatiereDevis.objects.filter(ligne_devis__devis=devis).count(), 0)
        self.assertEqual(dossier.etapes.count(), 0)
        self.assertEqual(
            MouvementStock.objects.filter(dossier=dossier).count(), 0
        )

    def test_la_reparation_recopie_le_detail_sans_detruire_le_devis(self):
        _, devis, dossier = self._devis_historique_incomplet()
        sortie = self._reparer(devis, appliquer=True)
        self.assertIn("RG39 : 1 ligne(s) matiere", sortie)

        ligne = LigneDevis.objects.get(devis=devis)
        # RG30 : la remarque technique de l'Agent SDO doit survivre.
        self.assertEqual(ligne.remarque, "Papier recycle demande par le client")

        matiere = LigneMatiereDevis.objects.get(ligne_devis=ligne)
        self.assertEqual(matiere.article, self.article)
        self.assertEqual(matiere.quantite_estimee, Decimal("50.000"))
        self.assertEqual(matiere.cout_estime, Decimal("250.00"))

        operation = LigneOperationDevis.objects.get(ligne_devis=ligne)
        self.assertEqual(operation.poste, self.poste)
        self.assertEqual(operation.temps_estime, Decimal("50.00"))
        self.assertEqual(operation.cout_estime, Decimal("50.00"))

        # Tete de ligne realignee sur la somme du detail, puis RG27.
        self.assertEqual(ligne.cout_matiere_estime, Decimal("250.00"))
        self.assertEqual(ligne.cout_operation_estime, Decimal("50.00"))
        devis.refresh_from_db()
        self.assertEqual(devis.prix_revient, Decimal("300.00"))

        # RG7 : l'etape reprise de la gamme engagee au devis — libelle
        # composant + poste, exactement comme a la creation normale.
        etape = dossier.etapes.get()
        self.assertEqual(etape.poste, self.poste)
        self.assertEqual(etape.libelle, "Corps — Presse reparation")

        # RG34 : la matiere est desormais bloquee au magasin.
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, Decimal("50.00"))
        reservation = MouvementStock.objects.get(
            dossier=dossier, type_mouvement=MouvementStock.TypeMouvement.RESERVATION
        )
        self.assertEqual(reservation.quantite, Decimal("50.00"))

    def test_la_reparation_est_idempotente(self):
        _, devis, dossier = self._devis_historique_incomplet()
        self._reparer(devis, appliquer=True)
        self._reparer(devis, appliquer=True)

        self.assertEqual(LigneMatiereDevis.objects.filter(ligne_devis__devis=devis).count(), 1)
        self.assertEqual(LigneOperationDevis.objects.filter(ligne_devis__devis=devis).count(), 1)
        self.assertEqual(dossier.etapes.count(), 1)
        self.assertEqual(
            MouvementStock.objects.filter(
                dossier=dossier, type_mouvement=MouvementStock.TypeMouvement.RESERVATION
            ).count(),
            1,
            "double reservation = stock reserve deux fois pour la meme commande",
        )
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, Decimal("50.00"))

    def test_le_detail_ne_reinvente_rien_quand_le_catalogue_est_vide(self):
        """
        Cas reel constate en base : le produit catalogue instancie ne comporte
        ni nomenclature ni gamme. Aucune donnee ne peut en etre deduite — la
        commande doit le dire au lieu de creer des lignes inventees.
        """
        self.composant.lignes_matiere_premiere.all().delete()
        self.composant.lignes_operation.all().delete()

        _, devis, _ = self._devis_historique_incomplet()
        sortie = self._reparer(devis, appliquer=True)

        self.assertIn("DONNEE MAITRE A SAISIR", sortie)
        self.assertEqual(LigneMatiereDevis.objects.filter(ligne_devis__devis=devis).count(), 0)
        self.assertEqual(LigneOperationDevis.objects.filter(ligne_devis__devis=devis).count(), 0)
        devis.refresh_from_db()
        self.assertEqual(devis.prix_revient, Decimal("0.00"))

    def test_stock_insuffisant_annule_toute_la_reparation(self):
        """RG11 : pas de devis a moitie repare, ni de reservation partielle."""
        _, devis, dossier = self._devis_historique_incomplet()
        Article.objects.filter(pk=self.article.pk).update(quantite_stock=Decimal("10"))

        rapport, erreur = reparer_devis(devis)

        self.assertIsNotNone(erreur)
        self.assertIn("RG11", erreur)
        self.assertEqual(LigneMatiereDevis.objects.filter(ligne_devis__devis=devis).count(), 0)
        self.assertEqual(dossier.etapes.count(), 0)
        self.assertEqual(MouvementStock.objects.filter(dossier=dossier).count(), 0)

    def test_un_dossier_hors_catalogue_recoit_au_moins_une_etape(self):
        """RG7/P2.3 : la reparation applique aussi le plancher hors catalogue."""
        commande = Commande.objects.create(
            organisme=self.organisme, quantite=5,
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        devis = Devis.objects.create(
            commande=commande, prix_revient=Decimal("120.00"),
            prix_vente=Decimal("200.00"), duree_production=1, valide=True,
        )
        dossier = DossierFabrication.objects.create(commande=commande, atelier=self.spa)

        sortie = self._reparer(devis, appliquer=True)
        self.assertIn("etape(s) creee", sortie)

        etape = dossier.etapes.get()
        self.assertIsNone(etape.poste, "aucun poste de charge invente pour du sur mesure")
        devis.refresh_from_db()
        self.assertEqual(devis.prix_revient, Decimal("120.00"), "un hors catalogue ne se recalcule pas")

    def test_cloture_reconstruite_a_partir_de_la_derniere_trace(self):
        """
        Un dossier a TERMINE sans date_cloture bloque la facture definitive
        (RG13). La date n'est pas inventee : elle est prise a la derniere trace.
        """
        commande = Commande.objects.create(
            organisme=self.organisme, quantite=5,
            statut=Commande.Statut.EN_PRODUCTION, cree_par=self.agent,
        )
        dossier = DossierFabrication.objects.create(
            commande=commande, atelier=self.spa,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        # Le trou laisse avant le correctif P2.2 (la vue ecrivait le statut sans
        # jamais poser la date) : update() court-circuite save(), comme a l'epoque.
        DossierFabrication.objects.filter(pk=dossier.pk).update(date_cloture=None)
        etape = EtapeProduction.objects.create(
            dossier=dossier, ordre=1, libelle="Impression", statut="TERMINEE"
        )

        date_retenue, provenance = date_cloture_reconstruite(dossier)
        self.assertEqual(date_retenue, etape.date_fin)
        self.assertIn("etape", provenance)

        sortie = self._reparer(None, reparer_clotures=True, appliquer=True)
        self.assertIn("date_cloture", sortie)
        dossier.refresh_from_db()
        self.assertIsNotNone(dossier.date_cloture)

    def test_sans_loption_le_trou_de_cloture_est_seulement_signale(self):
        commande = Commande.objects.create(
            organisme=self.organisme, quantite=5,
            statut=Commande.Statut.EN_PRODUCTION, cree_par=self.agent,
        )
        dossier = DossierFabrication.objects.create(
            commande=commande, atelier=self.spa,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        DossierFabrication.objects.filter(pk=dossier.pk).update(date_cloture=None)

        sortie = self._reparer(None)
        self.assertIn("--reparer-clotures", sortie)
        dossier.refresh_from_db()
        self.assertIsNone(dossier.date_cloture)


class GardeEcritureProductionApiTests(TestCase):
    """
    P3 : la restriction RG17 (ecriture des objets de production reservee au
    Chef d'atelier et a l'Admin) etait portee par un test de role recopie dans
    chaque `perform_update`/`perform_create`. Elle est desormais declaree par
    le mixin `LectureOuEcritureChefAtelier`. Ces tests couvrent les quatre
    endpoints concernés, dans les deux sens : un Magasinier doit etre refuse
    en ecriture tout en gardant la lecture (autrement le garde aurait ferme le
    suivi d'avancement aux autres roles), et un Chef d'atelier doit toujours
    pouvoir ecrire.
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-rg17", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-rg17", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="magasin-rg17", password="x", role=Utilisateur.Role.MAGASINIER
        )

        self.spa = Atelier.objects.create(nom=Atelier.Nom.SPA, chef_atelier=self.chef)
        organisme = OrganismeClient.objects.create(
            nom="Client RG17", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(
            organisme=organisme, quantite=10, atelier="SPA",
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande, atelier=self.spa
        )
        self.etape = EtapeProduction.objects.create(
            dossier=self.dossier, ordre=1, libelle="Impression"
        )
        self.poste = PosteDeCharge.objects.create(
            nom="Presse RG17", cout_horaire=Decimal("60.00")
        )

    def _attendu_refuse(self, reponse):
        self.assertEqual(reponse.status_code, 403, reponse.data)
        self.assertIn("RG17", str(reponse.data.get("detail", "")))

    def test_le_magasinier_ne_peut_modifier_ni_dossier_ni_etape(self):
        self.client.force_authenticate(user=self.magasinier)
        self._attendu_refuse(
            self.client.patch(
                f"/api/dossiers/{self.dossier.id}/",
                {"statut_production": "EN_COURS"},
                format="json",
            )
        )
        self._attendu_refuse(
            self.client.patch(
                f"/api/etapes/{self.etape.id}/", {"statut": "EN_COURS"}, format="json"
            )
        )
        self.dossier.refresh_from_db()
        self.etape.refresh_from_db()
        self.assertEqual(self.dossier.statut_production, "CREE")
        self.assertEqual(self.etape.statut, "A_FAIRE")

    def test_le_magasinier_ne_peut_creer_ni_etape_ni_saisie_de_temps(self):
        self.client.force_authenticate(user=self.magasinier)
        self._attendu_refuse(
            self.client.post(
                "/api/etapes/",
                {"dossier": self.dossier.id, "libelle": "Découpe", "ordre": 2},
                format="json",
            )
        )
        self._attendu_refuse(
            self.client.post(
                "/api/executions-operation/",
                {"dossier": self.dossier.id, "temps_reel": 30},
                format="json",
            )
        )
        self.assertEqual(EtapeProduction.objects.filter(dossier=self.dossier).count(), 1)
        self.assertEqual(ExecutionOperation.objects.filter(dossier=self.dossier).count(), 0)

    def test_le_magasinier_ne_peut_corriger_une_execution_existante(self):
        """
        P3.6 : la correction d'un temps reel mal saisi (modifierExecutionOperation)
        doit rester fermee aux roles hors production, sinon le controle du prix
        de revient (RG28) perd sa tracabilite.
        """
        saisie = ExecutionOperation.objects.create(
            dossier=self.dossier, poste=self.poste, temps_reel=Decimal("10"),
            utilisateur=self.chef,
        )
        self.client.force_authenticate(user=self.magasinier)
        self._attendu_refuse(
            self.client.patch(
                f"/api/executions-operation/{saisie.id}/",
                {"temps_reel": 999},
                format="json",
            )
        )
        saisie.refresh_from_db()
        self.assertEqual(saisie.temps_reel, Decimal("10.00"))

    def test_le_chef_atelier_peut_corriger_un_temps_reel_mal_saisi(self):
        """
        P3.6 : la correction elle-meme (modifierExecutionOperation pointe sur
        cette vue) doit rester disponible pour le Chef d'atelier : un temps
        reel errone fausse la comparaison reel/devis (RG35) et le controle
        du prix de revient (RG28).
        """
        saisie = ExecutionOperation.objects.create(
            dossier=self.dossier, poste=self.poste, temps_reel=Decimal("240"),
            statut=ExecutionOperation.Statut.EXECUTEE, utilisateur=self.chef,
        )
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/executions-operation/{saisie.id}/",
            {"temps_reel": 24, "statut": "EN_COURS"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        saisie.refresh_from_db()
        self.assertEqual(saisie.temps_reel, Decimal("24.00"))
        self.assertEqual(saisie.statut, "EN_COURS")
        # La tracabilite reste celle de la saisie d'origine.
        self.assertEqual(saisie.utilisateur_id, self.chef.id)

    def test_la_correction_refuse_un_temps_negatif_ou_nul(self):
        saisie = ExecutionOperation.objects.create(
            dossier=self.dossier, poste=self.poste, temps_reel=Decimal("30"),
            utilisateur=self.chef,
        )
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/executions-operation/{saisie.id}/",
            {"temps_reel": 0},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        saisie.refresh_from_db()
        self.assertEqual(saisie.temps_reel, Decimal("30.00"))

    def test_les_vues_de_production_reste_ouvert_en_lecture(self):
        """Le garde ne doit surtout pas refermer la lecture (suivi d'avancement)."""
        self.client.force_authenticate(user=self.magasinier)
        self.assertEqual(self.client.get(f"/api/dossiers/{self.dossier.id}/").status_code, 200)
        self.assertEqual(self.client.get(f"/api/etapes/{self.etape.id}/").status_code, 200)
        self.assertEqual(self.client.get("/api/etapes/").status_code, 200)
        self.assertEqual(
            self.client.get("/api/executions-operation/", {"dossier": self.dossier.id}).status_code,
            200,
        )

    def test_le_chef_atelier_et_l_agent_sdo_gardent_leurs_droits(self):
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier.id}/",
            {"statut_production": "EN_COURS"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        reponse = self.client.post(
            "/api/etapes/",
            {"dossier": self.dossier.id, "libelle": "Découpe", "ordre": 2},
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)

        # La creation d'un dossier reste du ressort de l'Agent SDO (RG4/RG5),
        # le garde de production ne doit pas empieter sur cette regle.
        self.client.force_authenticate(user=self.agent)
        autre = Commande.objects.create(
            organisme=self.commande.organisme, quantite=3,
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        self.assertEqual(
            self.client.post("/api/dossiers/", {"commande": autre.id}, format="json").status_code,
            201,
        )


class PrixVenteBornesMargeApiTests(TestCase):
    """
    Correction Ecart A (RG36) : le prix de vente d'un devis catalogue saisi par
    l'Agent SDO doit respecter la fourchette de marge du produit, verifiee
    cote serveur a la creation comme a la modification. La convention est la
    marge SUR LE PRIX DE VENTE, identique au module Controle :
    marge% = (PV - PR) / PV * 100, d'ou PV = PR / (1 - marge/100).

    Produit de test : 50 exemplaires a 6.00 = prix de revient 300.00,
    marge 10 % / 30 % -> bornes [333.33 ; 428.58].
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-bornes", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.FEUILLE_VOLANTE)
        self.produit = Produit.objects.create(
            famille=famille, nom="Flyer bornes",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )
        article = Article.objects.create(designation="Papier bornes", cout_unitaire=Decimal("5.00"))
        composant = Composant.objects.create(produit=self.produit, ordre=1, designation="Unique")
        LigneMatierePremiere.objects.create(
            composant=composant, article=article, quantite_unitaire=Decimal("1.000")
        )
        machine = PosteDeCharge.objects.create(nom="Presse bornes", cout_horaire=Decimal("60.00"))
        LigneOperation.objects.create(
            composant=composant, poste=machine, libelle="Impression", temps_unitaire=Decimal("1.00")
        )
        organisme = OrganismeClient.objects.create(
            nom="Client bornes", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=50)

    def _creer(self, prix_vente):
        return self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": prix_vente,
                "duree_production": 2,
            },
            format="json",
        )

    def test_bornes_formule_modele(self):
        """Test unitaire de la formule : marge sur le prix de vente, Decimal."""
        devis = Devis(produit_catalogue=self.produit, prix_revient=Decimal("300.00"))
        borne_min, borne_max = devis.bornes_prix_vente()
        self.assertEqual(borne_min, Decimal("333.33"))  # 300 / 0.9 arrondi vers le bas
        self.assertEqual(borne_max, Decimal("428.58"))  # 300 / 0.7 arrondi vers le haut
        self.assertIsInstance(borne_min, Decimal)
        self.assertIsInstance(borne_max, Decimal)

    def test_bornes_absentes_hors_catalogue(self):
        devis = Devis(produit_catalogue=None, prix_revient=Decimal("300.00"))
        self.assertEqual(devis.bornes_prix_vente(), (None, None))

    def test_prix_vente_inferieur_borne_min_refuse(self):
        reponse = self._creer("300.00")  # marge 0 % < 10 %
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("prix_vente", reponse.data)

    def test_prix_vente_superieur_borne_max_refuse(self):
        reponse = self._creer("500.00")  # marge 40 % > 30 %
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("prix_vente", reponse.data)

    def test_prix_vente_dans_bande_accepte(self):
        reponse = self._creer("400.00")  # marge 25 %
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["prix_revient"], "300.00")
        self.assertEqual(reponse.data["prix_vente"], "400.00")

    def test_bornes_exposees_en_lecture_seule(self):
        reponse = self._creer("400.00")
        self.assertEqual(reponse.status_code, 201, reponse.data)
        # reponse.data porte les objets Python (Decimal) avant rendu JSON.
        self.assertEqual(Decimal(str(reponse.data["prix_vente_min"])), Decimal("333.33"))
        self.assertEqual(Decimal(str(reponse.data["prix_vente_max"])), Decimal("428.58"))

    def test_devis_hors_catalogue_non_soumis_aux_bornes(self):
        """La regle du catalogue ne s'applique pas au hors catalogue : tout prix
        >= 0 est accepte (le prix de revient est saisi explicitement)."""
        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "prix_revient": "120.00",
                "prix_vente": "99999.00",
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertIsNone(reponse.data["prix_vente_min"])
        self.assertIsNone(reponse.data["prix_vente_max"])

    def test_modification_prix_vente_hors_bande_refusee(self):
        cree = self._creer("400.00")
        self.assertEqual(cree.status_code, 201, cree.data)
        reponse = self.client.patch(
            f"/api/devis/{cree.data['id']}/", {"prix_vente": "500.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("prix_vente", reponse.data)

    def test_modification_prix_vente_dans_bande_acceptee(self):
        cree = self._creer("400.00")
        reponse = self.client.patch(
            f"/api/devis/{cree.data['id']}/", {"prix_vente": "350.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["prix_vente"], "350.00")


class OrganismeNifStatApiTests(TestCase):
    """
    Correction Ecart B : normalisation (espaces + casse) et dedoublonnage du
    NIF/STAT. Le champ reste facultatif ; les valeurs vides ne sont pas
    controlees (plusieurs organismes sans NIF restent autorises).
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-nif", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def _creer(self, nom, nif_stat):
        return self.client.post(
            "/api/organismes/",
            {"nom": nom, "type": "PARTICULIER", "nif_stat": nif_stat},
            format="json",
        )

    def test_normalisation_casse_et_espaces(self):
        reponse = self._creer("Org A", "  ab12  x ")
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["nif_stat"], "AB12 X")

    def test_doublon_apres_normalisation_refuse(self):
        cree = self._creer("Org A", "AB12")
        self.assertEqual(cree.status_code, 201, cree.data)
        reponse = self._creer("Org B", "  ab12 ")  # meme valeur apres normalisation
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("nif_stat", reponse.data)

    def test_vide_autorise_plusieurs_fois(self):
        self.assertEqual(self._creer("Org sans NIF 1", "").status_code, 201)
        self.assertEqual(self._creer("Org sans NIF 2", "   ").status_code, 201)

    def test_modification_exclut_soimeme(self):
        cree = self._creer("Org A", "Z9")
        reponse = self.client.patch(
            f"/api/organismes/{cree.data['id']}/", {"nif_stat": "  z9 "}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["nif_stat"], "Z9")


class _DevisCataloguePretALeValidationMixin:
    """
    Fixture partagee pour l'audit du processus validation -> dossier -> etapes
    -> reservation (Chantier n°2). Construit un devis catalogue REELLEMENT
    instancie (lignes devis + besoin matiere), pret a etre valide.

    Nomenclature : 100 exemplaires, matiere 2.000/article et operation
    (1 min au poste 60.00/h). Le prix de vente est calcule dynamiquement a
    partir du prix de revient reel (x1.2 => ~16,7 % de marge, toujours dans la
    bande 10-30 %) pour que la creation du devis reussisse quelle que soit la
    part de charges fixes du moteur catalogue.
    """

    _tag = "test"

    def _construire_devis(self, stock_article):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username=f"agent-{self._tag}", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username=f"chef-{self._tag}", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.magasinier = Utilisateur.objects.create_user(
            username=f"mag-{self._tag}", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.client.force_authenticate(user=self.agent)

        self.article = Article.objects.create(
            designation=f"Papier {self._tag}", cout_unitaire=Decimal("5.00"),
            quantite_stock=Decimal(stock_article),
        )
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(famille=famille, nom=f"Produit {self._tag}")
        composant = Composant.objects.create(produit=self.produit, ordre=1, designation="Corps")
        LigneMatierePremiere.objects.create(
            composant=composant, article=self.article, quantite_unitaire=Decimal("2.000")
        )
        poste = PosteDeCharge.objects.create(nom=f"Poste {self._tag}", cout_horaire=Decimal("60.00"))
        LigneOperation.objects.create(
            composant=composant, poste=poste, libelle="Impression", temps_unitaire=Decimal("1.00")
        )
        organisme = OrganismeClient.objects.create(
            nom=f"Client {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=100)

        # Besoin matiere total a reserver : 2.000 * 100 = 200.00 unites.
        self.besoin_matiere = Decimal("200.00")
        prix_revient = self.produit.calculer_prix_revient(self.commande.quantite)["prix_revient"]
        prix_vente = (prix_revient * Decimal("1.2")).quantize(Decimal("0.01"))

        cree = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": str(prix_vente),
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(cree.status_code, 201, cree.data)
        self.devis_id = cree.data["id"]


class ValidationAccesEtReservationApiTests(_DevisCataloguePretALeValidationMixin, TestCase):
    """Validation : controles d'acces (backend) et parcours nominal avec
    reservation reelle du stock (RG16, RG4/RG5, RG34)."""

    _tag = "acces"

    def setUp(self):
        Atelier.objects.create(nom=Atelier.Nom.SPA)
        self._construire_devis(stock_article="1000.00")

    def _valider(self, user):
        self.client.force_authenticate(user=user)
        return self.client.patch(
            f"/api/devis/{self.devis_id}/", {"valide": True}, format="json"
        )

    def test_validation_refusee_au_magasinier(self):
        """RG16 : la validation est reservee a l'Agent SDO, verifiee cote backend."""
        reponse = self._valider(self.magasinier)
        self.assertEqual(reponse.status_code, 403)
        self.assertFalse(Devis.objects.get(pk=self.devis_id).valide)

    def test_validation_refusee_au_chef_atelier(self):
        reponse = self._valider(self.chef)
        self.assertEqual(reponse.status_code, 403)
        self.assertFalse(Devis.objects.get(pk=self.devis_id).valide)

    def test_validation_ok_genere_dossier_etapes_et_reservation(self):
        reponse = self._valider(self.agent)
        self.assertEqual(reponse.status_code, 200, reponse.data)

        self.assertTrue(Devis.objects.get(pk=self.devis_id).valide)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.VALIDEE)
        self.assertTrue(hasattr(self.commande, "dossier_fabrication"))
        dossier = self.commande.dossier_fabrication
        self.assertTrue(dossier.etapes.exists())

        total_reserve = sum(
            (m.quantite for m in MouvementStock.objects.filter(dossier=dossier)), Decimal("0")
        )
        self.assertEqual(total_reserve, self.besoin_matiere)
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, self.besoin_matiere)


class ValidationRollbackStockInsuffisantApiTests(_DevisCataloguePretALeValidationMixin, TestCase):
    """Le stock disponible ne doit jamais etre sur-reserve ; un echec de
    reservation annule TOUTE la validation (transaction), sans laisser de
    devis valide, de dossier ni de commande VALIDEE."""

    _tag = "stocklow"

    def setUp(self):
        Atelier.objects.create(nom=Atelier.Nom.SPA)
        # besoin 200.00, stock 10.00 -> reservation impossible.
        self._construire_devis(stock_article="10.00")

    def test_validation_rolls_back_quand_le_stock_est_insuffisant(self):
        reponse = self.client.patch(
            f"/api/devis/{self.devis_id}/", {"valide": True}, format="json"
        )
        self.assertEqual(reponse.status_code, 400, getattr(reponse, "data", None))
        self.assertFalse(Devis.objects.get(pk=self.devis_id).valide)
        self.commande.refresh_from_db()
        self.assertNotEqual(self.commande.statut, Commande.Statut.VALIDEE)
        self.assertFalse(DossierFabrication.objects.filter(commande=self.commande).exists())
        self.assertEqual(MouvementStock.objects.filter(article=self.article).count(), 0)
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, Decimal("0"))


class ValidationRollbackSansAtelierApiTests(_DevisCataloguePretALeValidationMixin, TestCase):
    """Aucun atelier de reference configure : la generation du dossier echoue
    (RG6) et la transaction annule la validation aussi."""

    _tag = "noatel"

    def setUp(self):
        # Volontairement AUCUN Atelier cree.
        self._construire_devis(stock_article="1000.00")

    def test_validation_rolls_back_quand_aucun_atelier(self):
        reponse = self.client.patch(
            f"/api/devis/{self.devis_id}/", {"valide": True}, format="json"
        )
        self.assertEqual(reponse.status_code, 400, getattr(reponse, "data", None))
        self.assertFalse(Devis.objects.get(pk=self.devis_id).valide)
        self.commande.refresh_from_db()
        self.assertNotEqual(self.commande.statut, Commande.Statut.VALIDEE)
        self.assertFalse(DossierFabrication.objects.filter(commande=self.commande).exists())


class HistoriqueCatalogueEtDevisApiTests(_DevisCataloguePretALeValidationMixin, TestCase):
    """
    Module 3 (historique des prix et couts) cote devis : la journalisation des
    revisions du catalogue ne doit JAMAIS remodeler un devis deja etabli.

    Decisions metier appliquees :
    - le devis valide conserve ses montants et ses snapshots (RG16, RG39) ;
    - le brouillon recoit un indicateur de lecture seule signalant que les
      valeurs de reference ont change, sans aucun recalcul automatique ;
    - un devis hors catalogue ne peut rien signaler (il n'a pas de valeurs
      de reference a comparer).

    Le fixture cree article / produit / poste en base sans passer par l'API :
    le journal est donc vide au debut, ce qui permet de compter exactement les
    entrees creees par les modifications testees.
    """

    _tag = "histdev"

    def setUp(self):
        Atelier.objects.create(nom=Atelier.Nom.SPA)
        self._construire_devis(stock_article="1000.00")
        self.admin = Utilisateur.objects.create_user(
            username=f"admin-{self._tag}", password="x", role=Utilisateur.Role.ADMIN
        )
        self.poste = PosteDeCharge.objects.get(nom=f"Poste {self._tag}")
        self.devis = Devis.objects.get(pk=self.devis_id)

        # Montants et snapshots figes au moment de l'etablissement du devis.
        self.revient_initial = self.devis.prix_revient
        self.vente_initiale = self.devis.prix_vente
        self.cout_matiere_initial = LigneMatiereDevis.objects.filter(
            ligne_devis__devis=self.devis
        ).first().cout_estime
        self.cout_operation_initial = LigneOperationDevis.objects.filter(
            ligne_devis__devis=self.devis
        ).first().cout_estime
        self.assertEqual(ModificationValeurCatalogue.objects.count(), 0)

    # ------------------------------------------------------------- helpers

    def _details_du_devis(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get(f"/api/devis/{self.devis_id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        return reponse.data["indicateur_catalogue"]

    def _modifier_cout_article(self, nouveau, utilisateur=None):
        self.client.force_authenticate(user=utilisateur or self.magasinier)
        return self.client.patch(
            f"/api/articles/{self.article.id}/",
            {"cout_unitaire": str(nouveau), "justification": "Nouveau tarif fournisseur"},
            format="json",
        )

    def _modifier_cout_poste(self, nouveau):
        self.client.force_authenticate(user=self.admin)
        return self.client.patch(
            f"/api/catalogue/postes-de-charge/{self.poste.id}/",
            {"cout_horaire": str(nouveau)},
            format="json",
        )

    def _modifier_marge_produit(self, marge_min):
        self.client.force_authenticate(user=self.admin)
        return self.client.patch(
            f"/api/catalogue/produits/{self.produit.id}/",
            {"marge_min": str(marge_min)},
            format="json",
        )

    def _asserter_montants_inchanges(self):
        """Aucun recalcul implicite : les montants engages restent intacts."""
        self.devis.refresh_from_db()
        self.assertEqual(self.devis.prix_revient, self.revient_initial)
        self.assertEqual(self.devis.prix_vente, self.vente_initiale)
        ligne_matiere = LigneMatiereDevis.objects.filter(
            ligne_devis__devis=self.devis
        ).first()
        self.assertEqual(ligne_matiere.cout_estime, self.cout_matiere_initial)
        ligne_operation = LigneOperationDevis.objects.filter(
            ligne_devis__devis=self.devis
        ).first()
        self.assertEqual(ligne_operation.cout_estime, self.cout_operation_initial)

    # -------------------------------------------------------------- tests

    def test_devis_valide_conserve_ses_montants_apres_revision_du_catalogue(self):
        """RG16 : modifier un cout du catalogue apres validation ne touche ni
        au devis, ni a ses lignes, ni a la reservation deja faite."""
        valide = self.client.patch(
            f"/api/devis/{self.devis_id}/", {"valide": True}, format="json"
        )
        self.assertEqual(valide.status_code, 200, valide.data)

        self.assertEqual(self._modifier_cout_article(Decimal("8.00")).status_code, 200)
        self.assertEqual(self._modifier_cout_poste(Decimal("120.00")).status_code, 200)

        self._asserter_montants_inchanges()
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, self.besoin_matiere)
        self.assertEqual(self.article.cout_unitaire, Decimal("8.00"))

        # La revision est bien tracee, mais ne remonte pas sur un devis valide.
        self.assertEqual(ModificationValeurCatalogue.objects.count(), 2)
        self.assertIsNone(self._details_du_devis())

    def test_brouillon_signale_les_valeurs_perimees_sans_recalcul(self):
        """Decision 5 : le brouillon est seulement SIGNALE, jamais recalcule."""
        indicateur = self._details_du_devis()
        self.assertEqual(indicateur["a_reviser"], False)
        self.assertEqual(indicateur["nombre_modifications"], 0)

        self.assertEqual(self._modifier_cout_article(Decimal("8.00")).status_code, 200)

        indicateur = self._details_du_devis()
        self.assertEqual(indicateur["a_reviser"], True)
        self.assertEqual(indicateur["nombre_modifications"], 1)
        self._asserter_montants_inchanges()

    def test_chaque_cible_suivie_signale_le_brouillon(self):
        """Article, poste ET fourchette de marge du produit deplacent le
        meme signal : les trois ont servi au chiffrage."""
        self.assertEqual(self._modifier_cout_article(Decimal("8.00")).status_code, 200)
        self.assertEqual(self._modifier_cout_poste(Decimal("120.00")).status_code, 200)
        self.assertEqual(self._modifier_marge_produit(Decimal("15.00")).status_code, 200)

        indicateur = self._details_du_devis()
        self.assertEqual(indicateur["nombre_modifications"], 3)
        self.assertEqual(indicateur["a_reviser"], True)
        self._asserter_montants_inchanges()

    def test_revision_non_significative_ne_declenche_aucun_signal(self):
        """Renvoyer la valeur courante ne cree aucune entree, donc aucun
        faux signal de peremption sur les brouillons en cours."""
        reponse = self._modifier_cout_article(Decimal("5.00"))
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(ModificationValeurCatalogue.objects.count(), 0)

        indicateur = self._details_du_devis()
        self.assertEqual(indicateur["a_reviser"], False)

    def test_lignes_hors_catalogue_du_devis_ne_sont_pas_comptees(self):
        """Une revision portant sur un article etranger au chiffrage du devis
        ne doit pas le faire passer a tort en « a reviser »."""
        self.client.force_authenticate(user=self.magasinier)
        cree = self.client.post(
            "/api/articles/",
            {"designation": f"Cartonnette {self._tag}", "cout_unitaire": "25.00"},
            format="json",
        )
        self.assertEqual(cree.status_code, 201, cree.data)

        self.assertEqual(ModificationValeurCatalogue.objects.count(), 1)
        indicateur = self._details_du_devis()
        self.assertEqual(indicateur["a_reviser"], False)
        self.assertEqual(indicateur["nombre_modifications"], 0)

    def test_liste_de_commandes_ne_calcule_pas_lindicateur(self):
        """Le signal n'est evalue que sur la fiche du devis : les listes
        imbriquent le meme serializer sans couter une requete par devis."""
        self.assertEqual(self._modifier_cout_article(Decimal("8.00")).status_code, 200)

        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get(f"/api/commandes/{self.commande.id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertIsNone(reponse.data["devis"]["indicateur_catalogue"])

    def test_devis_hors_catalogue_ne_peut_rien_signaler(self):
        """Pas de produit instance : pas de valeurs de reference, donc pas
        d'historique a comparer (et aucun rapport invente)."""
        organisme = OrganismeClient.objects.create(
            nom=f"Client hors catalogue {self._tag}",
            type=OrganismeClient.TypeOrganisme.PARTICULIER,
        )
        commande_hors_catalogue = Commande.objects.create(organisme=organisme, quantite=10)
        devis_hors_catalogue = Devis.objects.create(
            commande=commande_hors_catalogue,
            prix_revient=Decimal("800.00"),
            prix_vente=Decimal("1000.00"),
            duree_production=1,
        )
        self.assertIsNone(devis_hors_catalogue.modifications_catalogue_depuis_etablissement())
