"""
Tests de non-regression du Module 14.

Ils figent les corrections P1/P2 apportees au cycle devis/commande/production,
au stock, au controle du prix de revient, a la facturation, aux permissions et
a l'entrainement IA. Les tests ne dependent pas d'Oracle : la concurrence reelle
(verrous de ligne) reste a valider sur la base cible, mais le comportement
applicatif (idempotence, refus lisible, rollback) est verifie ici.
"""

import os
import tempfile
from decimal import Decimal
from unittest import mock

from django.core.exceptions import ValidationError
from django.db import IntegrityError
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
from apps.controle.models import ControlePrixRevient
from apps.facturation.models import EncaissementFacture, Facture
from apps.utilisateurs.models import Utilisateur

from .models import (
    Article,
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    MouvementStock,
    OrganismeClient,
    SequenceCounter,
)
from .services import annuler_commande, generer_dossier_fabrication


D = Decimal


class _BaseModule14(TestCase):
    """Catalogue minimal : 1 composant, 1 matière, 1 opération, 1 atelier."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-m14", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-m14", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="mag-m14", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.client.force_authenticate(user=self.agent)

        self.atelier = Atelier.objects.create(
            nom=Atelier.Nom.SPA, chef_atelier=self.chef
        )
        self.organisme = OrganismeClient.objects.create(
            nom="Client Module 14", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(
            famille=famille,
            nom="Brochure Module 14",
            marge_min=D("10"),
            marge_max=D("30"),
        )
        self.article = Article.objects.create(
            designation="Papier Module 14",
            cout_unitaire=D("2.00"),
            quantite_stock=D("1000.00"),
            quantite_reservee=D("0.00"),
            seuil_securite=D("0.00"),
        )
        self.composant = Composant.objects.create(
            produit=self.produit, ordre=1, designation="Corps"
        )
        LigneMatierePremiere.objects.create(
            composant=self.composant,
            article=self.article,
            quantite_unitaire=D("2.000"),
        )
        poste = PosteDeCharge.objects.create(
            nom="Presse Module 14", cout_horaire=D("60.00")
        )
        LigneOperation.objects.create(
            composant=self.composant,
            poste=poste,
            libelle="Impression",
            temps_unitaire=D("30.00"),
        )
        self.commande = Commande.objects.create(
            organisme=self.organisme, quantite=20
        )

    def _creer_devis(self, commande=None, prix_vente="800.00"):
        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": (commande or self.commande).id,
                "produit_catalogue": self.produit.id,
                "prix_vente": prix_vente,
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        return reponse.data

    def _valider(self, devis_id):
        return self.client.patch(
            f"/api/devis/{devis_id}/", {"valide": True}, format="json"
        )


class StatutCommandeALaValidationTests(_BaseModule14):
    """P1 : une validation ne doit jamais faire reculer le statut metier."""

    def test_premiere_validation_refusee_si_commande_en_production(self):
        devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=D("100.00"),
            prix_vente=D("150.00"),
        )
        Commande.objects.filter(pk=self.commande.pk).update(
            statut=Commande.Statut.EN_PRODUCTION
        )

        reponse = self._valider(devis.id)

        self.assertEqual(reponse.status_code, 400, reponse.data)
        devis.refresh_from_db()
        self.commande.refresh_from_db()
        self.assertFalse(devis.valide)
        self.assertEqual(self.commande.statut, Commande.Statut.EN_PRODUCTION)
        self.assertFalse(
            DossierFabrication.objects.filter(commande=self.commande).exists()
        )

    def test_premiere_validation_refusee_si_commande_livree(self):
        devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=D("100.00"),
            prix_vente=D("150.00"),
        )
        Commande.objects.filter(pk=self.commande.pk).update(
            statut=Commande.Statut.LIVREE
        )

        reponse = self._valider(devis.id)

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.LIVREE)
        self.assertFalse(Devis.objects.get(pk=devis.pk).valide)

    def test_validation_refusee_si_commande_annulee(self):
        devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=D("100.00"),
            prix_vente=D("150.00"),
        )
        Commande.objects.filter(pk=self.commande.pk).update(
            statut=Commande.Statut.ANNULEE
        )

        reponse = self._valider(devis.id)

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.ANNULEE)
        self.assertFalse(Devis.objects.get(pk=devis.pk).valide)

    def test_reconfirmation_ne_fait_pas_reculer_une_commande_en_production(self):
        devis = self._creer_devis()
        self.assertEqual(self._valider(devis["id"]).status_code, 200)

        self.commande.refresh_from_db()
        dossier = self.commande.dossier_fabrication
        self.client.force_authenticate(user=self.chef)
        demarrage = self.client.patch(
            f"/api/dossiers/{dossier.id}/",
            {"statut_production": DossierFabrication.Statut.EN_COURS},
            format="json",
        )
        self.assertEqual(demarrage.status_code, 200, demarrage.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.EN_PRODUCTION)

        self.client.force_authenticate(user=self.agent)
        reponse = self._valider(devis["id"])

        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.EN_PRODUCTION)

    def test_reconfirmation_ne_fait_pas_reculer_une_commande_livree(self):
        devis = self._creer_devis()
        self.assertEqual(self._valider(devis["id"]).status_code, 200)
        Commande.objects.filter(pk=self.commande.pk).update(
            statut=Commande.Statut.LIVREE
        )

        reponse = self._valider(devis["id"])

        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.commande.refresh_from_db()
        self.assertEqual(self.commande.statut, Commande.Statut.LIVREE)


class CreationDevisGardeFousTests(_BaseModule14):
    """P1 : la creation ne doit pas contourner la validation ni le OneToOne."""

    def test_creation_devis_deja_valide_refusee(self):
        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "prix_revient": "100.00",
                "prix_vente": "150.00",
                "valide": True,
            },
            format="json",
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("valide", reponse.data)
        self.assertFalse(Devis.objects.filter(commande=self.commande).exists())

    def test_creation_second_devis_pour_la_meme_commande_refusee(self):
        Devis.objects.create(
            commande=self.commande,
            prix_revient=D("100.00"),
            prix_vente=D("150.00"),
        )

        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "prix_revient": "120.00",
                "prix_vente": "180.00",
            },
            format="json",
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("commande", reponse.data)
        self.assertEqual(Devis.objects.filter(commande=self.commande).count(), 1)

    def test_creation_devis_pour_commande_annulee_refusee(self):
        Commande.objects.filter(pk=self.commande.pk).update(
            statut=Commande.Statut.ANNULEE
        )

        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "prix_revient": "100.00",
                "prix_vente": "150.00",
            },
            format="json",
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("commande", reponse.data)

    def test_creation_devis_pour_commande_livree_refusee(self):
        Commande.objects.filter(pk=self.commande.pk).update(
            statut=Commande.Statut.LIVREE
        )

        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "prix_revient": "100.00",
                "prix_vente": "150.00",
            },
            format="json",
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_changement_de_commande_sur_un_devis_existant_refuse(self):
        devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=D("100.00"),
            prix_vente=D("150.00"),
        )
        autre = Commande.objects.create(
            organisme=self.organisme, quantite=5
        )

        reponse = self.client.patch(
            f"/api/devis/{devis.id}/", {"commande": autre.id}, format="json"
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("commande", reponse.data)
        devis.refresh_from_db()
        self.assertEqual(devis.commande_id, self.commande.id)


class GenerationDossierIdempotenceTests(_BaseModule14):
    """P1 : un seul dossier par commande, y compris en rejeu."""

    def test_service_idempotent_retourne_le_meme_dossier(self):
        devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=D("100.00"),
            prix_vente=D("150.00"),
        )

        premier = generer_dossier_fabrication(devis)
        second = generer_dossier_fabrication(devis)

        self.assertEqual(premier.pk, second.pk)
        self.assertEqual(
            DossierFabrication.objects.filter(commande=self.commande).count(), 1
        )

    def test_creation_manuelle_double_renvoie_400(self):
        self.commande.statut = Commande.Statut.VALIDEE
        self.commande.save(update_fields=["statut"])

        premier = self.client.post(
            "/api/dossiers/", {"commande": self.commande.id}, format="json"
        )
        second = self.client.post(
            "/api/dossiers/", {"commande": self.commande.id}, format="json"
        )

        self.assertEqual(premier.status_code, 201, premier.data)
        self.assertEqual(second.status_code, 400, second.data)
        self.assertIn("commande", second.data)
        self.assertEqual(
            DossierFabrication.objects.filter(commande=self.commande).count(), 1
        )


class SequenceCounterTests(TestCase):
    """Le compteur metier ne doit jamais produire deux fois le meme numero."""

    def test_prochain_incremente_et_cree_le_compteur(self):
        valeurs = [SequenceCounter.prochain("M14-TEST") for _ in range(3)]

        self.assertEqual(valeurs, [1, 2, 3])
        self.assertEqual(
            SequenceCounter.objects.get(cle="M14-TEST").valeur, 3
        )

    def test_prochain_reessaie_apres_une_course_sur_la_creation(self):
        vrai_select = SequenceCounter.objects.select_for_update
        appels = {"n": 0}

        class _QuerysetAvecCourse:
            def get_or_create(self, **kwargs):
                appels["n"] += 1
                if appels["n"] == 1:
                    raise IntegrityError("course simulee sur la cle unique")
                return vrai_select().get_or_create(**kwargs)

        with mock.patch.object(
            SequenceCounter.objects,
            "select_for_update",
            return_value=_QuerysetAvecCourse(),
        ):
            valeur = SequenceCounter.prochain("M14-COURSE")

        self.assertEqual(valeur, 1)
        self.assertEqual(appels["n"], 2)

    def test_numeros_de_commandes_uniques(self):
        organisme = OrganismeClient.objects.create(
            nom="Client numeros", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        numeros = {
            Commande.objects.create(organisme=organisme, quantite=1).numero
            for _ in range(4)
        }
        self.assertEqual(len(numeros), 4)


class ControlePrixRevientReferenceTests(TestCase):
    """Valeurs de reference du cout reel, de la marge et de l'ecart (RG24)."""

    def setUp(self):
        self.client = APIClient()
        self.chef = Utilisateur.objects.create_user(
            username="chef-m14-cout", password="x",
            role=Utilisateur.Role.CHEF_ATELIER,
        )
        self.client.force_authenticate(user=self.chef)
        self.atelier = Atelier.objects.create(
            nom=Atelier.Nom.SPA, chef_atelier=self.chef
        )
        organisme = OrganismeClient.objects.create(
            nom="Client cout", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=10)
        self.devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=D("600.00"),
            prix_vente=D("1000.00"),
        )
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande,
            atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )

    def test_cout_reel_marge_et_ecart_globaux(self):
        reponse = self.client.post(
            "/api/controles/",
            {
                "dossier": self.dossier.id,
                "composant": None,
                "cout_matieres_reel": "500.00",
                "cout_temps_machine_reel": "200.00",
            },
            format="json",
        )

        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["cout_reel_total"], "700.00")
        # Ecart = reel - previsionnel = 700 - 600 (convention module 8).
        self.assertEqual(reponse.data["ecart_prix_revient"], "100.00")
        # Marge sur le prix de vente : (1000 - 700) / 1000 x 100 = 30 %.
        self.assertEqual(reponse.data["marge_reelle"], "300.00")
        self.assertEqual(reponse.data["marge_reelle_pourcentage"], "30.00")
        # Cible par defaut 20 %, seuil 5 points -> 30 % est une sur-marge.
        self.assertEqual(reponse.data["resultat"], ControlePrixRevient.Resultat.SUR_MARGE)
        self.assertTrue(reponse.data["ecart_significatif"])


class StockTraceabiliteTests(TestCase):
    """Sorties, liberations et annulations restent bornees au dossier (RG11/RG34)."""

    def setUp(self):
        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPA)
        organisme = OrganismeClient.objects.create(
            nom="Client stock", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=10)
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande, atelier=self.atelier
        )
        self.article = Article.objects.create(
            designation="Papier stock",
            unite="ramette",
            quantite_stock=D("100.00"),
            quantite_reservee=D("0.00"),
            seuil_securite=D("0.00"),
        )

    def _mouvement(self, type_mouvement, quantite):
        return MouvementStock.objects.create(
            article=self.article,
            dossier=self.dossier,
            type_mouvement=type_mouvement,
            quantite=D(str(quantite)),
        )

    def test_sortie_superieure_a_la_reservation_du_dossier_refusee(self):
        self._mouvement(MouvementStock.TypeMouvement.RESERVATION, "40.00")

        with self.assertRaises(ValidationError):
            self._mouvement(MouvementStock.TypeMouvement.SORTIE, "50.00")

        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_stock, D("100.00"))
        self.assertEqual(self.article.quantite_reservee, D("40.00"))

    def test_liberation_superieure_au_solde_du_dossier_refusee(self):
        self._mouvement(MouvementStock.TypeMouvement.RESERVATION, "40.00")

        with self.assertRaises(ValidationError):
            self._mouvement(MouvementStock.TypeMouvement.LIBERATION, "50.00")

        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, D("40.00"))

    def test_sortie_apres_liberation_refusee(self):
        self._mouvement(MouvementStock.TypeMouvement.RESERVATION, "40.00")
        self._mouvement(MouvementStock.TypeMouvement.LIBERATION, "40.00")

        with self.assertRaises(ValidationError):
            self._mouvement(MouvementStock.TypeMouvement.SORTIE, "10.00")

    def test_annulation_libere_une_seule_fois_et_reste_tracee(self):
        self._mouvement(MouvementStock.TypeMouvement.RESERVATION, "40.00")

        annuler_commande(self.commande)

        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, D("0.00"))
        liberations = MouvementStock.objects.filter(
            dossier=self.dossier,
            type_mouvement=MouvementStock.TypeMouvement.LIBERATION,
        )
        self.assertEqual(liberations.count(), 1)

        with self.assertRaises(ValidationError):
            annuler_commande(self.commande)
        self.assertEqual(liberations.count(), 1)

    def test_mouvement_ne_peut_pas_etre_supprime(self):
        mouvement = self._mouvement(
            MouvementStock.TypeMouvement.ENTREE, "10.00"
        )
        with self.assertRaises(ValidationError):
            mouvement.delete()


class FacturationPaiementTests(TestCase):
    """Le journal d'encaissement trace une constatation globale, sans solde partiel."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-m14-fact", password="x",
            role=Utilisateur.Role.AGENT_SDO,
        )
        self.client.force_authenticate(user=self.agent)
        atelier = Atelier.objects.create(nom=Atelier.Nom.SPA)
        organisme = OrganismeClient.objects.create(
            nom="Client facture m14", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=10)
        dossier = DossierFabrication.objects.create(
            commande=commande,
            atelier=atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        self.facture = Facture.objects.create(
            dossier=dossier,
            montant=D("1500.00"),
            emise_par=self.agent,
        )

    def test_encaissement_integral_journalise_le_montant_de_la_facture(self):
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE},
            format="json",
        )

        self.assertEqual(reponse.status_code, 200, reponse.data)
        ecriture = EncaissementFacture.objects.get(facture=self.facture)
        self.assertEqual(ecriture.montant_constate, self.facture.montant)
        self.assertEqual(ecriture.ancien_statut, Facture.StatutPaiement.EN_ATTENTE)
        self.assertEqual(ecriture.nouveau_statut, Facture.StatutPaiement.PAYEE)

    def test_double_constatation_identique_refusee(self):
        url = f"/api/factures/{self.facture.id}/"
        premier = self.client.patch(
            url, {"statut_paiement": Facture.StatutPaiement.PAYEE}, format="json"
        )
        second = self.client.patch(
            url, {"statut_paiement": Facture.StatutPaiement.PAYEE}, format="json"
        )

        self.assertEqual(premier.status_code, 200, premier.data)
        self.assertEqual(second.status_code, 400, second.data)
        self.assertEqual(EncaissementFacture.objects.filter(facture=self.facture).count(), 1)

    def test_aucun_statut_partiel_n_est_invente(self):
        # Decision metier non tranchee : le modele ne connait que les constats
        # globaux. Ce test documente la limite plutot que d'inventer un solde.
        self.assertNotIn("PARTIEL", Facture.StatutPaiement.values)
        self.assertEqual(
            set(Facture.StatutPaiement.values),
            {"EN_ATTENTE", "PAYEE", "IMPAYEE"},
        )


class PermissionsAtelierTests(TestCase):
    """RG17 : un Chef ne franchit pas la frontiere de son atelier par l'ID."""

    def setUp(self):
        self.client = APIClient()
        self.chef_a = Utilisateur.objects.create_user(
            username="chef-a-m14", password="x",
            role=Utilisateur.Role.CHEF_ATELIER,
        )
        self.chef_b = Utilisateur.objects.create_user(
            username="chef-b-m14", password="x",
            role=Utilisateur.Role.CHEF_ATELIER,
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="mag-m14-perm", password="x",
            role=Utilisateur.Role.MAGASINIER,
        )
        self.atelier_a = Atelier.objects.create(
            nom=Atelier.Nom.SPA, chef_atelier=self.chef_a
        )
        self.atelier_b = Atelier.objects.create(
            nom=Atelier.Nom.SPB, chef_atelier=self.chef_b
        )
        organisme = OrganismeClient.objects.create(
            nom="Client permissions", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=5)
        self.dossier_b = DossierFabrication.objects.create(
            commande=commande, atelier=self.atelier_b
        )

    def test_chef_d_un_autre_atelier_ne_voit_pas_le_dossier(self):
        self.client.force_authenticate(user=self.chef_a)

        reponse = self.client.get(f"/api/dossiers/{self.dossier_b.id}/")

        self.assertEqual(reponse.status_code, 404)

    def test_chef_d_un_autre_atelier_ne_peut_pas_modifier_le_dossier(self):
        self.client.force_authenticate(user=self.chef_a)

        reponse = self.client.patch(
            f"/api/dossiers/{self.dossier_b.id}/",
            {"statut_production": DossierFabrication.Statut.EN_COURS},
            format="json",
        )

        self.assertEqual(reponse.status_code, 404)
        self.dossier_b.refresh_from_db()
        self.assertEqual(
            self.dossier_b.statut_production, DossierFabrication.Statut.CREE
        )

    def test_magasinier_ne_peut_pas_creer_un_dossier(self):
        self.client.force_authenticate(user=self.magasinier)
        commande = Commande.objects.create(
            organisme=self.dossier_b.commande.organisme,
            quantite=5,
            statut=Commande.Statut.VALIDEE,
        )

        reponse = self.client.post(
            "/api/dossiers/", {"commande": commande.id}, format="json"
        )

        self.assertEqual(reponse.status_code, 403)
        self.assertFalse(
            DossierFabrication.objects.filter(commande=commande).exists()
        )

    def test_chef_ne_peut_pas_creer_un_devis(self):
        self.client.force_authenticate(user=self.chef_a)
        reponse = self.client.post(
            "/api/devis/",
            {"commande": self.dossier_b.commande.id, "prix_revient": "1", "prix_vente": "2"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 403)


class SnapshotEtRollbackTests(_BaseModule14):
    """Un devis valide est fige ; un echec de validation n'ecrit rien."""

    def test_devis_valide_ne_peut_plus_changer_de_prix(self):
        devis = self._creer_devis()
        self.assertEqual(self._valider(devis["id"]).status_code, 200)

        reponse = self.client.patch(
            f"/api/devis/{devis['id']}/", {"prix_vente": "1200.00"}, format="json"
        )

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertEqual(
            Devis.objects.get(pk=devis["id"]).prix_vente, D("800.00")
        )

    def test_revision_du_catalogue_ne_change_pas_le_devis_valide(self):
        devis = self._creer_devis()
        self.assertEqual(self._valider(devis["id"]).status_code, 200)
        prix_revient_fige = Devis.objects.get(pk=devis["id"]).prix_revient

        self.article.cout_unitaire = D("99.00")
        self.article.save(update_fields=["cout_unitaire"])

        self.assertEqual(
            Devis.objects.get(pk=devis["id"]).prix_revient, prix_revient_fige
        )

    def test_stock_insuffisant_annule_tout(self):
        self.article.quantite_stock = D("10.00")
        self.article.save(update_fields=["quantite_stock"])
        devis = self._creer_devis()

        reponse = self._valider(devis["id"])

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertFalse(Devis.objects.get(pk=devis["id"]).valide)
        self.commande.refresh_from_db()
        self.assertNotEqual(self.commande.statut, Commande.Statut.VALIDEE)
        self.assertFalse(
            DossierFabrication.objects.filter(commande=self.commande).exists()
        )
        self.assertFalse(
            MouvementStock.objects.filter(article=self.article).exists()
        )
        self.article.refresh_from_db()
        self.assertEqual(self.article.quantite_reservee, D("0.00"))

    def test_absence_d_atelier_annule_tout(self):
        self.atelier.delete()
        devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=D("100.00"),
            prix_vente=D("150.00"),
        )

        reponse = self._valider(devis.id)

        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertFalse(Devis.objects.get(pk=devis.pk).valide)
        self.commande.refresh_from_db()
        self.assertNotEqual(self.commande.statut, Commande.Statut.VALIDEE)
        self.assertFalse(
            DossierFabrication.objects.filter(commande=self.commande).exists()
        )


class EntrainementIAModule14Tests(TestCase):
    """L'entrainement IA publie atomiquement et conserve l'ancien modele en cas d'echec."""

    def _dataframe(self, n=25):
        import pandas as pd

        return pd.DataFrame(
            [
                {
                    "type_document": "AUTRE",
                    "quantite": 10 + i,
                    "atelier": "SPA" if i % 2 == 0 else "SPB",
                    "prix_revient": 100.0 + 5 * i,
                    "duree_production": 1 + (i % 5),
                }
                for i in range(n)
            ]
        )

    def test_historique_insuffisant_ne_touche_aux_modeles(self):
        import apps.ia.ml.estimation_service as service

        with mock.patch.object(service, "construire_dataset", return_value=self._dataframe(3)):
            resultat = service.entrainer_modele()

        self.assertFalse(resultat["entraine"])
        self.assertEqual(resultat["nb_exemples"], 3)

    def test_echec_d_entrainement_conserve_le_modele_actif(self):
        import apps.ia.ml.estimation_service as service

        with tempfile.TemporaryDirectory() as dossier:
            chemin_prix = os.path.join(dossier, "prix.joblib")
            chemin_duree = os.path.join(dossier, "duree.joblib")
            with open(chemin_prix, "wb") as fichier:
                fichier.write(b"ANCIEN-PRIX")
            with open(chemin_duree, "wb") as fichier:
                fichier.write(b"ANCIEN-DUREE")

            with mock.patch.object(service, "MODEL_DIR", dossier), mock.patch.object(
                service, "MODEL_PATH_PRIX", chemin_prix
            ), mock.patch.object(service, "MODEL_PATH_DUREE", chemin_duree), mock.patch.object(
                service, "construire_dataset", return_value=self._dataframe(25)
            ), mock.patch(
                "xgboost.XGBRegressor.fit", side_effect=RuntimeError("echec simule")
            ):
                resultat = service.entrainer_modele()

            self.assertFalse(resultat["entraine"])
            self.assertIn("conserve", resultat["raison"])
            with open(chemin_prix, "rb") as fichier:
                self.assertEqual(fichier.read(), b"ANCIEN-PRIX")
            with open(chemin_duree, "rb") as fichier:
                self.assertEqual(fichier.read(), b"ANCIEN-DUREE")

    def test_entrainement_reussi_expose_les_metriques(self):
        import apps.ia.ml.estimation_service as service

        with tempfile.TemporaryDirectory() as dossier:
            chemin_prix = os.path.join(dossier, "prix.joblib")
            chemin_duree = os.path.join(dossier, "duree.joblib")
            with mock.patch.object(service, "MODEL_DIR", dossier), mock.patch.object(
                service, "MODEL_PATH_PRIX", chemin_prix
            ), mock.patch.object(service, "MODEL_PATH_DUREE", chemin_duree), mock.patch.object(
                service, "construire_dataset", return_value=self._dataframe(25)
            ):
                resultat = service.entrainer_modele()

            self.assertTrue(resultat["entraine"], resultat)
            self.assertEqual(resultat["version_modele"], "xgboost-v1")
            self.assertEqual(resultat["nb_exemples"], 25)
            for cle in ("mae_prix", "mape_prix", "mae_duree", "mape_duree"):
                self.assertIn(cle, resultat)
            self.assertTrue(os.path.exists(chemin_prix))
            self.assertTrue(os.path.exists(chemin_duree))
            self.assertEqual(
                [nom for nom in os.listdir(dossier) if nom.startswith(".modele-")],
                [],
            )
