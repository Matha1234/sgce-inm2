"""
Tests Module 10 — Clients et organismes : normalisation centralisée,
prévention fiable des doublons NIF/STAT, contrainte d'unicité en base,
recherche par identifiant et non-régression des données liées.

Contrat testé (spécification §3, §7, §9) :
  - la normalisation est une fonction unique et réutilisée (services) ;
  - le dédoublonnage compare des valeurs normalisées, y compris aux
    enregistrements legacy stockés avant la normalisation ;
  - la contrainte d'unicité protège en base quand le champ est renseigné,
    tout en laissant plusieurs organismes sans NIF/STAT ;
  - une violation de contrainte (course entre deux utilisateurs) remonte
    en 400 lisible et non en 500 ;
  - les filtres ?nif_stat= et ?recherche= sont additifs ;
  - modifier un client ne touche pas les commandes/devis existants.
"""

from decimal import Decimal

from django.db import IntegrityError
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.test import APIClient

from django.test import TestCase

from apps.utilisateurs.models import Utilisateur

from .models import Commande, Devis, OrganismeClient
from .serializers import OrganismeClientSerializer
from .services import correspondances_nif_stat, normaliser_nif_stat


def _creer_organisme(nom, nif_stat=None, **kw):
    """Creation directe (ORM) en contournant le serializer : sert a simuler
    les donnees legacy et les courses concurrentes."""
    champs = {"nom": nom, "type": OrganismeClient.TypeOrganisme.PARTICULIER}
    if nif_stat is not None:
        champs["nif_stat"] = nif_stat
    champs.update(kw)
    return OrganismeClient.objects.create(**champs)


class NormalisationCentraliseeTests(TestCase):
    """§3.1 — la normalisation est centralisée dans services.py."""

    def test_normalisation_de_bordure_et_interne(self):
        self.assertEqual(normaliser_nif_stat("  ab12   x  "), "AB12 X")

    def test_normalisation_casse(self):
        self.assertEqual(normaliser_nif_stat("stat-00123"), "STAT-00123")

    def test_valeurs_vides_et_none_deviennent_vide(self):
        self.assertEqual(normaliser_nif_stat(None), "")
        self.assertEqual(normaliser_nif_stat("     "), "")
        self.assertEqual(normaliser_nif_stat(""), "")

    def test_separateurs_non_modifies(self):
        # Aucune règle de format n'étant documentée, les tirets/points sont
        # conservés tels quels : on n'invente pas de transformation d'un
        # identifiant officiel.
        self.assertEqual(normaliser_nif_stat("12.34-56"), "12.34-56")

    def test_idempotence(self):
        une = normaliser_nif_stat(" a  B  ")
        self.assertEqual(normaliser_nif_stat(une), une)

    def test_correspondances_normalisent_aussi_la_recherche(self):
        _creer_organisme("Client Normalisé", "AB12")
        # La valeur de recherche brute passe par la même normalisation.
        self.assertEqual(len(correspondances_nif_stat("  ab12 ")), 1)
        self.assertEqual(correspondances_nif_stat(""), [])
        self.assertEqual(correspondances_nif_stat("   "), [])


class DoublonsApiTests(TestCase):
    """§3.2 / §9 items 1-4, 6, 9 — rejet des doublons par l'API."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_m10", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def _post(self, nom, nif_stat=None):
        donnees = {"nom": nom, "type": "PARTICULIER"}
        if nif_stat is not None:
            donnees["nif_stat"] = nif_stat
        return self.client.post("/api/organismes/", donnees, format="json")

    def test_creation_nif_valide(self):
        reponse = self._post("MEF", "MF-000123")
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["nif_stat"], "MF-000123")

    def test_creation_stat_valide(self):
        reponse = self._post("JIRAMA", "STAT-99887766")
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["nif_stat"], "STAT-99887766")

    def test_doublon_nif_refuse_apres_normalisation(self):
        cree = self._post("Org A", "AB12")
        self.assertEqual(cree.status_code, 201, cree.data)
        reponse = self._post("Org B", "  ab12  ")
        self.assertEqual(reponse.status_code, 400)
        message = str(reponse.data["nif_stat"][0])
        self.assertIn("AB12", message)
        # §3.2 : la reponse designe le client existant pour permettre de le
        # selectionner plutot que de creer un doublon.
        self.assertIn(str(cree.data["id"]), message)
        self.assertIn("Org A", message)
        self.assertEqual(OrganismeClient.objects.count(), 1)

    def test_doublon_detecte_meme_sur_valeur_legacy_non_normalisee(self):
        # Donnee ancienne stockee en contournant le serializer (minuscules +
        # espaces doubles) : la comparaison normalisee doit malgre tout la
        # trouver.
        legacy = _creer_organisme("Legacy Corp", "XY-0099")
        OrganismeClient.objects.filter(pk=legacy.pk).update(nif_stat="  xy-0099  ")
        reponse = self._post("Nouvel Org", "XY-0099")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn(str(legacy.id), str(reponse.data["nif_stat"][0]))

    def test_deux_clients_distincts_acceptes(self):
        self.assertEqual(self._post("Org A", "NIF-A").status_code, 201)
        self.assertEqual(self._post("Org B", "NIF-B").status_code, 201)
        self.assertEqual(OrganismeClient.objects.count(), 2)

    def test_vide_et_absent_autorises_plusieurs_fois(self):
        self.assertEqual(self._post("Sans NIF 1", "").status_code, 201)
        self.assertEqual(self._post("Sans NIF 2", "    ").status_code, 201)
        self.assertEqual(self._post("Sans NIF 3").status_code, 201)
        self.assertEqual(OrganismeClient.objects.count(), 3)

    def test_modification_vers_doublon_refusee(self):
        a = self._post("Org A", "AAAA").data["id"]
        self._post("Org B", "BBBB")
        reponse = self.client.patch(
            f"/api/organismes/{a}/", {"nif_stat": "bbbb"}, format="json"
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("nif_stat", reponse.data)

    def test_modification_de_soimeme_meme_valeur_acceptee(self):
        cree = self._post("Org A", "Z9").data
        reponse = self.client.patch(
            f"/api/organismes/{cree['id']}/", {"nif_stat": "  z9 "}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["nif_stat"], "Z9")


class ContrainteBaseTests(TestCase):
    """§3.3 / §9 item 10 — la base est la derniere ligne de defense."""

    def test_contrainte_unique_rejetee_par_orm_direct(self):
        _creer_organisme("Org A", "DUP-1")
        with self.assertRaises(IntegrityError):
            _creer_organisme("Org B", "DUP-1")

    def test_valeurs_vides_acceptees_par_la_base(self):
        # L'absence est normalisée en NULL par le modèle : l'index unique
        # accepte plusieurs organismes sans NIF sur SQLite comme sur Oracle.
        premier = _creer_organisme("Vide 1", "")
        second = _creer_organisme("Vide 2", "   ")
        self.assertIsNone(premier.nif_stat)
        self.assertIsNone(second.nif_stat)
        self.assertEqual(OrganismeClient.objects.count(), 2)

    def test_course_entre_utilisateurs_remonte_en_erreur_lisible(self):
        # Validation passe, puis un autre utilisateur enregistre la meme
        # valeur avant la sauvegarde : l'IntegrityError doit etre convertie
        # en erreur metier 400 (§3.3), pas en 500.
        serializer = OrganismeClientSerializer(
            data={"nom": "Org Race", "type": "PARTICULIER", "nif_stat": "RACE-1"}
        )
        self.assertTrue(serializer.is_valid(), serializer.errors)
        _creer_organisme("Gagne en premier", "RACE-1")
        with self.assertRaises(DRFValidationError) as ctx:
            serializer.save()
        self.assertIn("nif_stat", ctx.exception.detail)
        self.assertEqual(OrganismeClient.objects.filter(nif_stat="RACE-1").count(), 1)


class RechercheOrganismesApiTests(TestCase):
    """§3.2 / §6 / §9 items 7-9 — recherche par identifiants et champs."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_m10_rech", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def test_recherche_par_nif_normalise_depuis_valeur_brute(self):
        cible = _creer_organisme("Ministere Cible", "MC-777")
        _creer_organisme("Autre", "AUTRE-1")
        reponse = self.client.get("/api/organismes/?nif_stat=  mc-777 ")
        self.assertEqual(reponse.status_code, 200)
        ids = [o["id"] for o in reponse.json()]
        self.assertEqual(ids, [cible.id])

    def test_recherche_par_nif_trouve_aussi_les_valeurs_legacy(self):
        legacy = _creer_organisme("Legacy", "LG-42")
        OrganismeClient.objects.filter(pk=legacy.pk).update(nif_stat="  lg-42  ")
        reponse = self.client.get("/api/organismes/?nif_stat=LG-42")
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual([o["id"] for o in reponse.json()], [legacy.id])

    def test_recherche_par_texte_insensible_casse(self):
        cible = _creer_organisme("Imprimerie Test", "IT-1", email="Contact@INM.mg")
        _creer_organisme("Personne Autre", "PA-1")
        for filtre in ("imprimerie", "CONTACT@inm.mg", "test"):
            reponse = self.client.get(f"/api/organismes/?recherche={filtre}")
            self.assertEqual(reponse.status_code, 200, filtre)
            self.assertIn(cible.id, [o["id"] for o in reponse.json()])

    def test_sans_parametre_liste_complete_comme_avant(self):
        # Non-regression du contrat existant : les filtres sont additifs.
        _creer_organisme("Un")
        _creer_organisme("Deux")
        reponse = self.client.get("/api/organismes/")
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(len(reponse.json()), 2)
        self.assertIn("nombre_commandes", reponse.json()[0])


class PermissionsOrganismesTests(TestCase):
    """§7 / §9 item 11 — aucun role nouveau ; IsAgentSDO sur les écritures."""

    def setUp(self):
        self.client = APIClient()

    def _post(self):
        return self.client.post(
            "/api/organismes/",
            {"nom": "Test Role", "type": "PARTICULIER", "nif_stat": "ROLE-1"},
            format="json",
        )

    def test_agent_sdo_cree(self):
        agent = Utilisateur.objects.create_user(
            username="a_m10", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=agent)
        self.assertEqual(self._post().status_code, 201)

    def test_admin_cree(self):
        admin = Utilisateur.objects.create_user(
            username="ad_m10", password="x", role=Utilisateur.Role.ADMIN
        )
        self.client.force_authenticate(user=admin)
        self.assertEqual(self._post().status_code, 201)

    def test_chef_atelier_refuse(self):
        chef = Utilisateur.objects.create_user(
            username="ch_m10", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.client.force_authenticate(user=chef)
        self.assertEqual(self._post().status_code, 403)
        self.assertEqual(OrganismeClient.objects.count(), 0)

    def test_non_authentifie_refuse(self):
        self.assertIn(self._post().status_code, (401, 403))


class NonRegressionDonneesLieesTests(TestCase):
    """§7 / §9 item 12 — modifier un client ne réécrit pas l'historique."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_m10_lie", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)
        self.organisme = _creer_organisme("Client Historique", "HI-1")
        self.commande = Commande.objects.create(
            organisme=self.organisme, quantite=100
        )
        self.devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=Decimal("100.00"),
            prix_vente=Decimal("150.00"),
        )

    def test_champ_identifiant_officiel_modifiable_seulement_par_agent_sdo(self):
        reponse = self.client.patch(
            f"/api/organismes/{self.organisme.id}/",
            {"nif_stat": "  hi-2  "},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["nif_stat"], "HI-2")

    def test_commandes_et_devis_inchanges_apres_modification_client(self):
        self.client.patch(
            f"/api/organismes/{self.organisme.id}/",
            {"nom": "Client Renomme", "nif_stat": "HI-9"},
            format="json",
        )
        self.commande.refresh_from_db()
        self.devis.refresh_from_db()
        self.assertEqual(self.commande.organisme_id, self.organisme.id)
        self.assertEqual(self.commande.quantite, 100)
        self.assertEqual(self.devis.commande_id, self.commande.id)

    def test_suppression_protgee_si_commandes_rattachees(self):
        admin = Utilisateur.objects.create_user(
            username="ad_m10_lie", password="x", role=Utilisateur.Role.ADMIN
        )
        self.client.force_authenticate(user=admin)
        reponse = self.client.delete(f"/api/organismes/{self.organisme.id}/")
        self.assertEqual(reponse.status_code, 400)
        self.assertTrue(OrganismeClient.objects.filter(pk=self.organisme.id).exists())
