"""
Tests de sécurité — Module 12 (permissions et cloisonnement).

Objectif : vérifier sur le code réel, côté backend, que chaque rôle ne peut
faire que ce que son métier autorise, y compris objet par objet (atelier du
Chef d'atelier), et que les actions sensibles ne sont pas seulement masquées
dans React.

Contrats testés :
  - aucune API métier n'est accessible sans authentification (401) ;
  - la matrice ADMIN / AGENT_SDO / CHEF_ATELIER / MAGASINIER est respectée ;
  - un utilisateur ne peut pas modifier son propre rôle ni s'élever ;
  - un Chef d'atelier ne voit et ne modifie que les dossiers de ses ateliers
    (IDOR : ni liste, ni détail, ni étape, ni exécution, ni contrôle) ;
  - les actions sensibles (annulation, stock, facture, paiement, IA) sont
    bornées au rôle prévu ;
  - messagerie et notifications restent strictement personnelles ;
  - l'audit des écritures ne journalise aucune donnée secrète.

Les tests utilisent la configuration SQLite `core.settings_test` : aucune
connexion à la base Oracle réelle.
"""

from decimal import Decimal
from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase, override_settings
from rest_framework import status
from rest_framework.test import APIClient

from apps.catalogue.models import PosteDeCharge
from apps.commandes.models import (
    Article,
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    EtapeProduction,
    ExecutionOperation,
    OrganismeClient,
)
from apps.controle.models import ControlePrixRevient
from apps.facturation.models import Facture
from apps.messagerie.models import Message
from apps.notifications.models import Notification
from apps.utilisateurs.models import Utilisateur
from apps.utilisateurs.throttling import ThrottleConnexion, ThrottleConnexionCompte


class _DonneesSecuriteMixin:
    """Jeu de données commun : 4 rôles, 2 ateliers, objets de chaque module."""

    @staticmethod
    def _creer_utilisateur(username, role):
        return Utilisateur.objects.create_user(
            username=username, password="MotDePasse!123", role=role
        )

    @staticmethod
    def _client(utilisateur=None):
        client = APIClient()
        if utilisateur is not None:
            client.force_authenticate(user=utilisateur)
        return client

    def setUp(self):
        cache.clear()
        self.admin = self._creer_utilisateur("admin-secu", Utilisateur.Role.ADMIN)
        self.agent = self._creer_utilisateur("agent-secu", Utilisateur.Role.AGENT_SDO)
        self.chef_spa = self._creer_utilisateur(
            "chef-spa-secu", Utilisateur.Role.CHEF_ATELIER
        )
        self.chef_spb = self._creer_utilisateur(
            "chef-spb-secu", Utilisateur.Role.CHEF_ATELIER
        )
        self.magasinier = self._creer_utilisateur(
            "magasin-secu", Utilisateur.Role.MAGASINIER
        )
        self.temoin = self._creer_utilisateur(
            "temoin-secu", Utilisateur.Role.AGENT_SDO
        )

        self.atelier_spa = Atelier.objects.create(
            nom=Atelier.Nom.SPA, chef_atelier=self.chef_spa
        )
        self.atelier_spb = Atelier.objects.create(
            nom=Atelier.Nom.SPB, chef_atelier=self.chef_spb
        )

        self.organisme = OrganismeClient.objects.create(
            nom="Organisme sécurité", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande_spa = Commande.objects.create(
            organisme=self.organisme,
            quantite=100,
            atelier=Commande.Atelier.SPA,
        )
        self.commande_spb = Commande.objects.create(
            organisme=self.organisme,
            quantite=100,
            atelier=Commande.Atelier.SPB,
        )

        self.dossier_spa = DossierFabrication.objects.create(
            commande=self.commande_spa,
            atelier=self.atelier_spa,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        self.dossier_spb = DossierFabrication.objects.create(
            commande=self.commande_spb,
            atelier=self.atelier_spb,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        # Dossier SPB sans fiche de contrôle : indispensable pour éprouver le
        # verrou d'atelier à la création (sinon RG23 répond 400 avant le 403).
        self.commande_spb_libre = Commande.objects.create(
            organisme=self.organisme,
            quantite=50,
            atelier=Commande.Atelier.SPB,
        )
        self.dossier_spb_libre = DossierFabrication.objects.create(
            commande=self.commande_spb_libre,
            atelier=self.atelier_spb,
            statut_production=DossierFabrication.Statut.TERMINE,
        )

        self.poste = PosteDeCharge.objects.create(
            nom="Presse sécurité", cout_horaire=Decimal("1200.00")
        )
        self.etape_spa = EtapeProduction.objects.create(
            dossier=self.dossier_spa, ordre=1, libelle="Impression SPA"
        )
        self.etape_spb = EtapeProduction.objects.create(
            dossier=self.dossier_spb, ordre=1, libelle="Impression SPB"
        )
        self.execution_spa = ExecutionOperation.objects.create(
            dossier=self.dossier_spa, poste=self.poste, temps_reel=Decimal("30.00")
        )
        self.execution_spb = ExecutionOperation.objects.create(
            dossier=self.dossier_spb, poste=self.poste, temps_reel=Decimal("30.00")
        )

        # Le calcul du controle exige que la commande porte deja son devis :
        # on cree les devis avant les fiches de prix de revient.
        self.devis = Devis.objects.create(
            commande=self.commande_spa,
            prix_revient=Decimal("1000.00"),
            prix_vente=Decimal("1500.00"),
            duree_production=2,
        )
        self.devis_spb = Devis.objects.create(
            commande=self.commande_spb,
            prix_revient=Decimal("800.00"),
            prix_vente=Decimal("1200.00"),
            duree_production=2,
        )
        self.devis_spb_libre = Devis.objects.create(
            commande=self.commande_spb_libre,
            prix_revient=Decimal("700.00"),
            prix_vente=Decimal("1100.00"),
            duree_production=2,
        )

        self.controle_spa = ControlePrixRevient.objects.create(
            dossier=self.dossier_spa, controle_par=self.chef_spa
        )
        self.controle_spb = ControlePrixRevient.objects.create(
            dossier=self.dossier_spb, controle_par=self.chef_spb
        )

        self.article = Article.objects.create(
            designation="Papier sécurité", cout_unitaire=Decimal("100.00")
        )
        self.facture = Facture.objects.create(
            dossier=self.dossier_spa,
            type_facture=Facture.TypeFacture.PROFORMA,
            montant=Decimal("1500.00"),
        )


# ---------------------------------------------------------------------------
# A. Accès non authentifié
# ---------------------------------------------------------------------------
class AccesNonAuthentifieTests(_DonneesSecuriteMixin, TestCase):
    def test_les_listes_metier_refusent_401(self):
        client = APIClient()
        urls = [
            "/api/utilisateurs/",
            "/api/commandes/",
            "/api/dossiers/",
            "/api/controles/",
            "/api/factures/",
            "/api/articles/",
            "/api/messages/recus/",
            "/api/notifications/",
            "/api/estimations/",
        ]
        for url in urls:
            with self.subTest(url=url):
                reponse = client.get(url)
                self.assertEqual(reponse.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_les_ecritures_refusent_401(self):
        client = APIClient()
        for url, donnees in (
            ("/api/commandes/", {"organisme": self.organisme.id, "quantite": 1}),
            ("/api/controles/", {"dossier": self.dossier_spa.id}),
            ("/api/articles/", {"designation": "Sans jeton"}),
        ):
            with self.subTest(url=url):
                reponse = client.post(url, donnees, format="json")
                self.assertEqual(reponse.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_un_justificatif_ne_se_telecharge_pas_sans_jeton(self):
        client = APIClient()
        reponse = client.get(
            f"/api/factures/{self.facture.id}/encaissements/1/justificatif/"
        )
        self.assertEqual(reponse.status_code, status.HTTP_401_UNAUTHORIZED)


# ---------------------------------------------------------------------------
# B. Matrice des rôles (lecture)
# ---------------------------------------------------------------------------
class MatriceRolesLectureTests(_DonneesSecuriteMixin, TestCase):
    def _statut(self, utilisateur, url):
        return self._client(utilisateur).get(url).status_code

    def test_gestion_des_utilisateurs_reservee_admin(self):
        for utilisateur in (self.agent, self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/utilisateurs/"),
                    status.HTTP_403_FORBIDDEN,
                )
        self.assertEqual(
            self._statut(self.admin, "/api/utilisateurs/"), status.HTTP_200_OK
        )

    def test_devis_reserves_agent_et_admin(self):
        for utilisateur in (self.agent, self.admin):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/devis/"), status.HTTP_200_OK
                )
        for utilisateur in (self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/devis/"),
                    status.HTTP_403_FORBIDDEN,
                )

    def test_stock_reserve_magasinier_et_admin(self):
        for utilisateur in (self.magasinier, self.admin):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/articles/"), status.HTTP_200_OK
                )
        for utilisateur in (self.agent, self.chef_spa):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/articles/"),
                    status.HTTP_403_FORBIDDEN,
                )

    def test_controles_consultables_par_admin_agent_et_chef(self):
        for utilisateur in (self.admin, self.agent, self.chef_spa):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/controles/"),
                    status.HTTP_200_OK,
                )
        self.assertEqual(
            self._statut(self.magasinier, "/api/controles/"),
            status.HTTP_403_FORBIDDEN,
        )

    def test_commandes_et_production_lisibles_par_tout_authentifie(self):
        # Contrat existant : la lecture des commandes et de l'avancement est
        # ouverte à tout compte authentifié (chaque rôle reste borné en écriture).
        for utilisateur in (self.admin, self.agent, self.chef_spa, self.magasinier):
            for url in ("/api/commandes/", "/api/dossiers/"):
                with self.subTest(role=utilisateur.role, url=url):
                    self.assertEqual(self._statut(utilisateur, url), status.HTTP_200_OK)

    def test_factures_lisibles_par_tout_authentifie_contrat_actuel(self):
        # Règle métier à valider par l'INM : le backend ouvre aujourd'hui la
        # lecture des factures à tout compte authentifié (écriture Agent SDO).
        for utilisateur in (self.admin, self.agent, self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/factures/"),
                    status.HTTP_200_OK,
                )

    def test_referentiels_catalogue_et_ateliers_lisibles_par_tous(self):
        """Les référentiels alimentent les formulaires et le tableau de bord."""
        urls = (
            "/api/catalogue/familles/",
            "/api/catalogue/produits/",
            "/api/catalogue/composants/",
            "/api/catalogue/postes-de-charge/",
            "/api/ateliers/",
        )
        for utilisateur in (self.admin, self.agent, self.chef_spa, self.magasinier):
            for url in urls:
                with self.subTest(role=utilisateur.role, url=url):
                    self.assertEqual(
                        self._statut(utilisateur, url), status.HTTP_200_OK
                    )

    def test_rentabilite_reservee_admin_agent_et_chef(self):
        for utilisateur in (self.admin, self.agent, self.chef_spa):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/controles/tableau-bord/"),
                    status.HTTP_200_OK,
                )
        self.assertEqual(
            self._statut(self.magasinier, "/api/controles/tableau-bord/"),
            status.HTTP_403_FORBIDDEN,
        )

    def test_composants_a_reviser_reserves_admin(self):
        self.assertEqual(
            self._statut(self.admin, "/api/catalogue/composants-a-reviser/"),
            status.HTTP_200_OK,
        )
        for utilisateur in (self.agent, self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._statut(utilisateur, "/api/catalogue/composants-a-reviser/"),
                    status.HTTP_403_FORBIDDEN,
                )


# ---------------------------------------------------------------------------
# C. Escalade de privilèges et gestion des comptes
# ---------------------------------------------------------------------------
@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend"
)
class EscaladePrivilegesTests(_DonneesSecuriteMixin, TestCase):
    def test_me_ne_permet_pas_de_changer_son_role_ni_son_activation(self):
        client = self._client(self.agent)
        reponse = client.patch(
            "/api/auth/me/", {"role": "ADMIN", "is_active": False}, format="json"
        )
        self.assertEqual(reponse.status_code, status.HTTP_200_OK, reponse.data)
        self.agent.refresh_from_db()
        self.assertEqual(self.agent.role, Utilisateur.Role.AGENT_SDO)
        self.assertTrue(self.agent.is_active)

    def test_un_non_admin_ne_peut_pas_creer_ni_lister_des_comptes(self):
        for utilisateur in (self.agent, self.chef_spa, self.magasinier):
            client = self._client(utilisateur)
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    client.post(
                        "/api/utilisateurs/",
                        {
                            "username": f"intrus-{utilisateur.pk}",
                            "password": "MotDePasse!123",
                            "role": "ADMIN",
                        },
                        format="json",
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )

    def test_admin_ne_peut_pas_modifier_son_propre_role(self):
        client = self._client(self.admin)
        reponse = client.patch(
            f"/api/utilisateurs/{self.admin.id}/",
            {"role": Utilisateur.Role.AGENT_SDO},
            format="json",
        )
        self.assertEqual(reponse.status_code, status.HTTP_403_FORBIDDEN)
        self.admin.refresh_from_db()
        self.assertEqual(self.admin.role, Utilisateur.Role.ADMIN)

    def test_admin_ne_peut_pas_se_desactiver_ni_se_supprimer(self):
        client = self._client(self.admin)
        self.assertEqual(
            client.patch(
                f"/api/utilisateurs/{self.admin.id}/",
                {"is_active": False},
                format="json",
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            client.delete(f"/api/utilisateurs/{self.admin.id}/").status_code,
            status.HTTP_403_FORBIDDEN,
        )

    def test_admin_peut_creer_un_compte_avec_role(self):
        client = self._client(self.admin)
        reponse = client.post(
            "/api/utilisateurs/",
            {
                "username": "nouveau-compte-secu",
                "password": "MotDePasse!123",
                "role": Utilisateur.Role.MAGASINIER,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, status.HTTP_201_CREATED, reponse.data)
        self.assertEqual(
            Utilisateur.objects.get(username="nouveau-compte-secu").role,
            Utilisateur.Role.MAGASINIER,
        )


# ---------------------------------------------------------------------------
# D. Permissions objet par objet — atelier du Chef
# ---------------------------------------------------------------------------
class PermissionsObjetAtelierTests(_DonneesSecuriteMixin, TestCase):
    def test_chef_ne_lit_pas_le_dossier_d_un_autre_atelier(self):
        client = self._client(self.chef_spa)
        self.assertEqual(
            client.get(f"/api/dossiers/{self.dossier_spb.id}/").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            client.get(f"/api/dossiers/{self.dossier_spa.id}/").status_code,
            status.HTTP_200_OK,
        )

    def test_chef_ne_modifie_pas_le_dossier_d_un_autre_atelier(self):
        client = self._client(self.chef_spa)
        self.assertEqual(
            client.patch(
                f"/api/dossiers/{self.dossier_spb.id}/",
                {"statut_production": "EN_COURS"},
                format="json",
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        # Non-régression : le Chef reste maître de son propre dossier.
        self.assertEqual(
            client.patch(
                f"/api/dossiers/{self.dossier_spa.id}/",
                {"statut_production": "EN_COURS"},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )

    def test_filtre_dossier_des_etapes_est_applique_avant_la_reponse(self):
        client_spa = self._client(self.chef_spa)
        reponse_spa = client_spa.get(
            "/api/etapes/", {"dossier": self.dossier_spa.id}
        )
        self.assertEqual(reponse_spa.status_code, status.HTTP_200_OK)
        self.assertEqual(
            [etape["id"] for etape in reponse_spa.data], [self.etape_spa.id]
        )
        # Le périmètre atelier et le filtre dossier se cumulent : le Chef SPA
        # ne reçoit pas les étapes SPA quand il demande explicitement SPB.
        reponse_spb = client_spa.get(
            "/api/etapes/", {"dossier": self.dossier_spb.id}
        )
        self.assertEqual(reponse_spb.status_code, status.HTTP_200_OK)
        self.assertEqual(reponse_spb.data, [])

        client_admin = self._client(self.admin)
        reponse_admin = client_admin.get(
            "/api/etapes/", {"dossier": self.dossier_spb.id}
        )
        self.assertEqual(reponse_admin.status_code, status.HTTP_200_OK)
        self.assertEqual(
            [etape["id"] for etape in reponse_admin.data], [self.etape_spb.id]
        )

    def test_chef_ne_lit_ni_ne_modifie_une_etape_d_un_autre_atelier(self):
        client = self._client(self.chef_spa)
        self.assertEqual(
            client.get(f"/api/etapes/{self.etape_spb.id}/").status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            client.patch(
                f"/api/etapes/{self.etape_spb.id}/",
                {"statut": "EN_COURS"},
                format="json",
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        # La garde de clôture est testée au Module 7 : rouvrir ici le dossier
        # SPA pour vérifier uniquement que le Chef peut modifier son périmètre.
        DossierFabrication.objects.filter(pk=self.dossier_spa.pk).update(
            statut_production=DossierFabrication.Statut.CREE
        )
        self.assertEqual(
            client.patch(
                f"/api/etapes/{self.etape_spa.id}/",
                {"statut": "EN_COURS"},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )

    def test_chef_ne_cree_pas_une_etape_sur_un_dossier_etranger(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            "/api/etapes/",
            {"dossier": self.dossier_spb.id, "ordre": 2, "libelle": "Intruse"},
            format="json",
        )
        self.assertEqual(reponse.status_code, status.HTTP_400_BAD_REQUEST, reponse.data)
        self.assertIn("dossier", reponse.data)
        self.assertFalse(
            EtapeProduction.objects.filter(libelle="Intruse").exists()
        )

    def test_chef_ne_lit_pas_une_execution_d_un_autre_atelier(self):
        client = self._client(self.chef_spa)
        self.assertEqual(
            client.get(
                f"/api/executions-operation/{self.execution_spb.id}/"
            ).status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            client.get(
                f"/api/executions-operation/{self.execution_spa.id}/"
            ).status_code,
            status.HTTP_200_OK,
        )

    def test_chef_ne_cree_pas_une_execution_sur_un_dossier_etranger(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            "/api/executions-operation/",
            {
                "dossier": self.dossier_spb.id,
                "poste": self.poste.id,
                "temps_reel": "15.00",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, status.HTTP_400_BAD_REQUEST, reponse.data)
        self.assertIn("dossier", reponse.data)

    def test_chef_ne_lance_pas_une_action_sur_une_execution_etrangere(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            f"/api/executions-operation/{self.execution_spb.id}/demarrer/",
            {},
            format="json",
        )
        self.assertEqual(reponse.status_code, status.HTTP_404_NOT_FOUND)


# ---------------------------------------------------------------------------
# E. Contrôles du prix de revient — lecture large, écriture bornée à l'atelier
# ---------------------------------------------------------------------------
class ControlesEcritureAtelierTests(_DonneesSecuriteMixin, TestCase):
    def test_chef_ne_cree_pas_un_controle_pour_un_dossier_etranger(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            "/api/controles/",
            {"dossier": self.dossier_spb_libre.id},
            format="json",
        )
        self.assertEqual(reponse.status_code, status.HTTP_403_FORBIDDEN, reponse.data)

    def test_chef_ne_calcule_pas_un_controle_etranger(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            f"/api/controles/{self.controle_spb.id}/calculer/", {}, format="json"
        )
        self.assertEqual(reponse.status_code, status.HTTP_403_FORBIDDEN, reponse.data)

    def test_chef_ne_corrige_pas_un_controle_etranger(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            f"/api/controles/{self.controle_spb.id}/corriger/",
            {"champ": "cout_matieres_reel", "valeur": "1.00", "motif": "test"},
            format="json",
        )
        self.assertEqual(reponse.status_code, status.HTTP_403_FORBIDDEN, reponse.data)

    def test_chef_ne_cloture_pas_un_controle_etranger(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            f"/api/controles/{self.controle_spb.id}/cloturer/", {}, format="json"
        )
        self.assertEqual(reponse.status_code, status.HTTP_403_FORBIDDEN, reponse.data)

    def test_chef_calcule_son_propre_controle(self):
        client = self._client(self.chef_spa)
        reponse = client.post(
            f"/api/controles/{self.controle_spa.id}/calculer/", {}, format="json"
        )
        self.assertEqual(reponse.status_code, status.HTTP_200_OK, reponse.data)

    def test_lecture_des_controles_reste_large_pour_les_chefs(self):
        # Contrat documenté : tout Chef voit les contrôles SPA et SPB ;
        # seules les écritures sont bornées à son atelier.
        client = self._client(self.chef_spa)
        self.assertEqual(
            client.get(f"/api/controles/{self.controle_spb.id}/").status_code,
            status.HTTP_200_OK,
        )

    def test_agent_lit_les_controles_mais_ne_les_ecrit_pas(self):
        client = self._client(self.agent)
        self.assertEqual(
            client.get("/api/controles/").status_code, status.HTTP_200_OK
        )
        self.assertEqual(
            client.post(
                f"/api/controles/{self.controle_spa.id}/calculer/", {}, format="json"
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )


# ---------------------------------------------------------------------------
# F. Actions sensibles (commandes, devis, stock, facturation, IA, catalogue)
# ---------------------------------------------------------------------------
class ActionsSensiblesTests(_DonneesSecuriteMixin, TestCase):
    def test_creation_de_commande_reservee_agent_et_admin(self):
        charge = {"organisme": self.organisme.id, "quantite": 5}
        self.assertEqual(
            self._client(self.agent).post(
                "/api/commandes/", charge, format="json"
            ).status_code,
            status.HTTP_201_CREATED,
        )
        for utilisateur in (self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._client(utilisateur).post(
                        "/api/commandes/", charge, format="json"
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )

    def test_annulation_de_commande_reservee_agent_et_admin(self):
        self.assertEqual(
            self._client(self.chef_spa).post(
                f"/api/commandes/{self.commande_spb.id}/annuler/", {}, format="json"
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self._client(self.agent).post(
                f"/api/commandes/{self.commande_spb.id}/annuler/", {}, format="json"
            ).status_code,
            status.HTTP_200_OK,
        )

    def test_modification_de_devis_reservee_agent_et_admin(self):
        self.assertEqual(
            self._client(self.agent).patch(
                f"/api/devis/{self.devis.id}/",
                {"duree_production": 5},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )
        for utilisateur in (self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._client(utilisateur).patch(
                        f"/api/devis/{self.devis.id}/",
                        {"duree_production": 9},
                        format="json",
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )

    def test_mouvement_de_stock_reserve_magasinier_et_admin(self):
        charge = {
            "article": self.article.id,
            "type_mouvement": "ENTREE",
            "quantite": "10.00",
        }
        self.assertEqual(
            self._client(self.magasinier).post(
                "/api/mouvements/", charge, format="json"
            ).status_code,
            status.HTTP_201_CREATED,
        )
        for utilisateur in (self.agent, self.chef_spa):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._client(utilisateur).post(
                        "/api/mouvements/", charge, format="json"
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )

    def test_facture_et_paiement_reserves_agent_et_admin(self):
        charge = {
            "dossier": self.dossier_spa.id,
            "type_facture": "PROFORMA",
            "montant": "500.00",
        }
        self.assertEqual(
            self._client(self.agent).post(
                "/api/factures/", charge, format="json"
            ).status_code,
            status.HTTP_201_CREATED,
        )
        self.assertEqual(
            self._client(self.chef_spa).post(
                "/api/factures/", charge, format="json"
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )

        self.assertEqual(
            self._client(self.chef_spa).patch(
                f"/api/factures/{self.facture.id}/",
                {"statut_paiement": "PAYEE"},
                format="json",
            ).status_code,
            status.HTTP_403_FORBIDDEN,
        )
        self.assertEqual(
            self._client(self.agent).patch(
                f"/api/factures/{self.facture.id}/",
                {"statut_paiement": "PAYEE"},
                format="json",
            ).status_code,
            status.HTTP_200_OK,
        )

    def test_justificatif_reserve_agent_et_admin(self):
        for utilisateur in (self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._client(utilisateur).get(
                        f"/api/factures/{self.facture.id}/encaissements/1/justificatif/"
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )

    def test_entrainement_ia_reserve_admin(self):
        for utilisateur in (self.agent, self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._client(utilisateur).post(
                        "/api/ia/entrainer/", {}, format="json"
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )
        with patch(
            "apps.ia.views.entrainer_modele", return_value={"statut": "ok"}
        ):
            self.assertEqual(
                self._client(self.admin).post(
                    "/api/ia/entrainer/", {}, format="json"
                ).status_code,
                status.HTTP_200_OK,
            )

    def test_estimation_ia_reservee_agent_et_admin(self):
        charge = {"type_document": "AUTRE", "quantite": 10, "atelier": "SPA"}
        for utilisateur in (self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._client(utilisateur).post(
                        "/api/ia/estimer/", charge, format="json"
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )
        with patch(
            "apps.ia.views.predire_cout",
            return_value={"prix_predit": "100.00", "duree_predite": 1},
        ):
            self.assertEqual(
                self._client(self.agent).post(
                    "/api/ia/estimer/", charge, format="json"
                ).status_code,
                status.HTTP_200_OK,
            )

    def test_ecriture_catalogue_reservee_admin(self):
        charge = {"nom": "FEUILLE_VOLANTE"}
        for utilisateur in (self.agent, self.chef_spa, self.magasinier):
            with self.subTest(role=utilisateur.role):
                self.assertEqual(
                    self._client(utilisateur).post(
                        "/api/catalogue/familles/", charge, format="json"
                    ).status_code,
                    status.HTTP_403_FORBIDDEN,
                )
        self.assertEqual(
            self._client(self.admin).post(
                "/api/catalogue/familles/", charge, format="json"
            ).status_code,
            status.HTTP_201_CREATED,
        )


# ---------------------------------------------------------------------------
# G. Messagerie et notifications — strictement personnelles
# ---------------------------------------------------------------------------
class MessagerieNotificationsTests(_DonneesSecuriteMixin, TestCase):
    def test_un_message_n_est_accessible_qu_a_ses_deux_participants(self):
        message = Message.objects.create(
            expediteur=self.agent, destinataire=self.chef_spa, contenu="Confidentiel"
        )
        self.assertEqual(
            self._client(self.chef_spa).get("/api/messages/recus/").status_code,
            status.HTTP_200_OK,
        )
        self.assertEqual(
            self._client(self.temoin)
            .patch(f"/api/messages/{message.id}/lu/", {}, format="json")
            .status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self._client(self.temoin)
            .delete(f"/api/messages/{message.id}/")
            .status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self._client(self.chef_spa)
            .delete(f"/api/messages/{message.id}/")
            .status_code,
            status.HTTP_204_NO_CONTENT,
        )

    def test_une_notification_n_est_lisible_que_par_son_destinataire(self):
        notification = Notification.objects.create(
            destinataire=self.chef_spa,
            categorie=Notification.Categorie.DOSSIER,
            message="Dossier clôturé",
        )
        self.assertEqual(
            self._client(self.temoin)
            .patch(
                f"/api/notifications/{notification.id}/lue/", {}, format="json"
            )
            .status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self._client(self.temoin)
            .delete(f"/api/notifications/{notification.id}/")
            .status_code,
            status.HTTP_404_NOT_FOUND,
        )
        self.assertEqual(
            self._client(self.chef_spa)
            .delete(f"/api/notifications/{notification.id}/")
            .status_code,
            status.HTTP_204_NO_CONTENT,
        )


# ---------------------------------------------------------------------------
# H. Authentification : plafond par compte et audit sans données sensibles
# ---------------------------------------------------------------------------
class AuthentificationEtAuditTests(_DonneesSecuriteMixin, TestCase):
    @patch.object(ThrottleConnexion, "rate", "100/min")
    @patch.object(ThrottleConnexionCompte, "rate", "2/min")
    def test_la_connexion_est_plafonnee_par_compte(self):
        # Le seuil par IP est volontairement très haut : seul le compteur par
        # identifiant peut produire le 429, ce qui prouve son effectivité.
        client = APIClient()
        for _ in range(2):
            reponse = client.post(
                "/api/auth/login/",
                {"username": "compte-cible", "password": "mauvais"},
            )
            self.assertEqual(reponse.status_code, status.HTTP_401_UNAUTHORIZED)
        reponse = client.post(
            "/api/auth/login/", {"username": "compte-cible", "password": "mauvais"}
        )
        self.assertEqual(
            reponse.status_code, status.HTTP_429_TOO_MANY_REQUESTS, reponse.data
        )

    def test_l_audit_trace_l_action_sans_journaliser_le_mot_de_passe(self):
        client = APIClient()
        with self.assertLogs("sgce.audit", level="INFO") as journal:
            client.post(
                "/api/auth/login/",
                {"username": "inconnu-audit", "password": "Secret!Ultra!Confidentiel"},
            )
        contenu = "\n".join(journal.output)
        self.assertIn("POST /api/auth/login/", contenu)
        self.assertIn("statut=401", contenu)
        self.assertNotIn("Secret!Ultra!Confidentiel", contenu)
        self.assertNotIn("password", contenu.lower())
        self.assertNotIn("bearer", contenu.lower())
