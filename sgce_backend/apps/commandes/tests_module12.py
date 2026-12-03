"""
Tests Module 12 — Deux niveaux : organisme client et client rattaché,
intégrés à la nouvelle commande et à la page Organismes.

Contrat testé (spécification §3 à §11) :
  - le modèle introduit un niveau « Client » rattaché à un « OrganismeClient »
    (FK obligatoire, PROTECT) sans toucher au niveau organisme existant ;
  - la commande garde son organisme obligatoire et gagne un client OPTIONNEL
    (Commande.client nullable) : contrat des Modules 5 à 11 préservé ;
  - le backend (jamais le seul frontend) vérifie que le client sélectionné
    appartient bien à l'organisme de la commande ;
  - le dédoublonnage NIF/STAT et la similarité de noms sont SCOPEs à
    l'organisme : un même NIF peut exister dans deux organismes distincts ;
  - les permissions existantes (Agent SDO / Admin) s'appliquent aux nouvelles
    routes clients, et la suppression reste protégée par PROTECT.
"""

from django.db import IntegrityError, transaction
from django.db.models.deletion import ProtectedError
from django.test import TestCase
from rest_framework.test import APIClient

from apps.utilisateurs.models import Utilisateur

from .models import Client, Commande, OrganismeClient
from .services import (
    clients_noms_similaires,
    correspondances_client_nif_stat,
    normaliser_nif_stat,
    trouver_conflit_client_nif_stat,
)


def _organisme(nom="Organisme", **kw):
    """Création directe d'un organisme (PARTICULIER par défaut : pas de délai
    contractuel exigé à la commande, RG19)."""
    champs = {"nom": nom, "type": OrganismeClient.TypeOrganisme.PARTICULIER}
    champs.update(kw)
    return OrganismeClient.objects.create(**champs)


def _client(organisme, nom="Client", **kw):
    return Client.objects.create(organisme=organisme, nom=nom, **kw)


class ServicesClientsScopedTests(TestCase):
    """§6 — le dédoublonnage client est scopé à l'organisme, en réutilisant la
    normalisation du Module 10 (aucun second système de normalisation)."""

    def test_correspondance_nif_scopee_a_organisme(self):
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        client_a = _client(org_a, "Service Compta", nif_stat="AB-12")
        # Même NIF dans l'organisme B : ici néant, car scopé sur A.
        self.assertEqual(
            [c["id"] for c in correspondances_client_nif_stat("ab 12", org_b.pk)], []
        )
        # Dans l'organisme A, la recherche normalisée retrouve le client.
        hits = correspondances_client_nif_stat(" AB-12 ", org_a.pk)
        self.assertEqual([c["id"] for c in hits], [client_a.id])

    def test_conflit_reflete_la_portee_organisme(self):
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        client_a = _client(org_a, "Service A", nif_stat="SAME-1")
        normalise = normaliser_nif_stat("same-1")
        # Conflit dans le même organisme...
        conflit = trouver_conflit_client_nif_stat(normalise, org_a.pk)
        self.assertEqual(conflit["id"], client_a.id)
        # ... et pas dans un autre organisme portant le même NIF.
        self.assertIsNone(trouver_conflit_client_nif_stat(normalise, org_b.pk))

    def test_conflit_exclusion_de_soi_meme(self):
        org = _organisme("Org")
        client = _client(org, "Client", nif_stat="X-9")
        self.assertIsNone(
            trouver_conflit_client_nif_stat("X-9", org.pk, exclure_pk=client.pk)
        )

    def test_nif_vide_jamais_conflit(self):
        org = _organisme("Org")
        _client(org, "Sans NIF 1", nif_stat="")
        # Un NIF vide n'est pas une identité : aucune correspondance.
        self.assertEqual(correspondances_client_nif_stat("", org.pk), [])
        self.assertIsNone(trouver_conflit_client_nif_stat("", org.pk))

    def test_similarite_nom_scopee_a_organisme(self):
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        _client(org_a, "Direction des Finances")
        # Dans l'organisme B, aucun client proche : la portée est respected.
        self.assertEqual(clients_noms_similaires("Finances", org_b.pk), [])
        propositions = clients_noms_similaires("Ministere des Finances", org_a.pk)
        self.assertEqual([p["nom"] for p in propositions], ["Direction des Finances"])

    def test_similarite_trop_courte_ne_propose_rien(self):
        org = _organisme("Org")
        _client(org, "JIRAMA Service")
        self.assertEqual(clients_noms_similaires("JIR", org.pk), [])


class ClientApiTests(TestCase):
    """§8 — créer / lire / modifier un client rattaché, avec les règles
    d'unicité scopées appliquées par le serveur."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_m12", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def test_creation_client_rattache_a_organisme(self):
        org = _organisme("Ministère Test")
        reponse = self.client.post(
            "/api/clients/",
            {
                "organisme": org.id,
                "nom": "Direction Budget",
                "nif_stat": "db 001",
                "telephone": "+261340000001",
                "email": "budget@test.mg",
                "contact_responsable": " Rakoto P. ",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["organisme_nom"], "Ministère Test")
        client = Client.objects.get(pk=reponse.data["id"])
        self.assertEqual(client.organisme_id, org.id)
        # NIF normalisé côté serveur : normaliser_nif_stat conserve le
        # separateur (tiret/espace) et ne fait qu'unifier casse/espaces.
        self.assertEqual(client.nif_stat, "DB 001")
        self.assertEqual(reponse.data["nombre_commandes"], 0)

    def test_organisme_obligatoire(self):
        reponse = self.client.post("/api/clients/", {"nom": "Sans Org"}, format="json")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("organisme", reponse.data)

    def test_nom_obligatoire(self):
        org = _organisme()
        reponse = self.client.post("/api/clients/", {"organisme": org.id}, format="json")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("nom", reponse.data)

    def test_doublon_nif_dans_meme_organisme_refuse(self):
        org = _organisme()
        _client(org, "Service Un", nif_stat="SAME-5")
        reponse = self.client.post(
            "/api/clients/",
            {"organisme": org.id, "nom": "Service Deux", "nif_stat": " same-5 "},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("nif_stat", reponse.data)

    def test_meme_nif_dans_autre_organisme_autorise(self):
        """§6 : on ne suppose pas que le NIF est globalement unique."""
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        _client(org_a, "Service A", nif_stat="MULTI-1")
        reponse = self.client.post(
            "/api/clients/",
            {"organisme": org_b.id, "nom": "Service B", "nif_stat": "MULTI-1"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(Client.objects.count(), 2)

    def test_plusieurs_clients_sans_nif_meme_organisme(self):
        org = _organisme()
        for nom in ("Sans A", "Sans B"):
            reponse = self.client.post(
                "/api/clients/", {"organisme": org.id, "nom": nom}, format="json"
            )
            self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(
            Client.objects.filter(organisme=org, nif_stat__isnull=True).count(), 2
        )

    def test_nif_differents_meme_organisme_autorises(self):
        org = _organisme()
        for nom, nif in (("Service A", "NIF-A"), ("Service B", "NIF-B")):
            reponse = self.client.post(
                "/api/clients/",
                {"organisme": org.id, "nom": nom, "nif_stat": nif},
                format="json",
            )
            self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(Client.objects.filter(organisme=org).count(), 2)

    def test_valeurs_vides_api_deviennent_null(self):
        org = _organisme()
        for nom, valeur in (
            ("Vide", ""),
            ("Espaces", "   "),
            ("Absent", None),
        ):
            payload = {"organisme": org.id, "nom": nom}
            if valeur is not None:
                payload["nif_stat"] = valeur
            reponse = self.client.post("/api/clients/", payload, format="json")
            self.assertEqual(reponse.status_code, 201, reponse.data)
            self.assertIsNone(reponse.data["nif_stat"])
        self.assertEqual(
            Client.objects.filter(organisme=org, nif_stat__isnull=True).count(), 3
        )

    def test_modification_avec_changement_nif_normalise(self):
        org = _organisme()
        client = _client(org, "Service", nif_stat="ANCIEN-1")
        reponse = self.client.patch(
            f"/api/clients/{client.id}/",
            {"nif_stat": " nouveau-7 "},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        client.refresh_from_db()
        self.assertEqual(client.nif_stat, "NOUVEAU-7")

    def test_doublon_nif_refuse_en_modification(self):
        org = _organisme()
        _client(org, "Service Un", nif_stat="EXISTANT-1")
        cible = _client(org, "Service Deux", nif_stat="AUTRE-2")
        reponse = self.client.patch(
            f"/api/clients/{cible.id}/",
            {"nif_stat": " existant-1 "},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("nif_stat", reponse.data)
        cible.refresh_from_db()
        self.assertEqual(cible.nif_stat, "AUTRE-2")

    def test_modification_sans_changement_nif_ignore_le_propre_conflit(self):
        org = _organisme()
        client = _client(org, "Service", nif_stat="PROPRE-3")
        reponse = self.client.patch(
            f"/api/clients/{client.id}/",
            {"nif_stat": " propre-3 ", "telephone": "+261340009999"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        client.refresh_from_db()
        self.assertEqual(client.nif_stat, "PROPRE-3")
        self.assertEqual(client.telephone, "+261340009999")

    def test_liste_filtree_par_organisme(self):
        """§4 : le filtrage par organisme est réel côté backend."""
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        _client(org_a, "A1")
        _client(org_a, "A2")
        _client(org_b, "B1")
        reponse = self.client.get("/api/clients/", {"organisme": org_a.id})
        self.assertEqual(reponse.status_code, 200)
        noms = sorted(c["nom"] for c in reponse.json())
        self.assertEqual(noms, ["A1", "A2"])

    def test_recherche_textuelle_client(self):
        org = _organisme()
        _client(org, "Conservation Des Archives", telephone="+26134999")
        reponse = self.client.get("/api/clients/", {"recherche": "archives"})
        self.assertEqual([c["nom"] for c in reponse.json()], ["Conservation Des Archives"])

    def test_recherche_nif_scopee(self):
        org = _organisme()
        cible = _client(org, "Trouve", nif_stat="FIND-9")
        reponse = self.client.get("/api/clients/", {"nif_stat": "find-9", "organisme": org.id})
        self.assertEqual([c["id"] for c in reponse.json()], [cible.id])

    def test_modification_client(self):
        org = _organisme()
        client = _client(org, "Ancien Nom", nif_stat="M-1")
        reponse = self.client.patch(
            f"/api/clients/{client.id}/",
            {"telephone": "+261340001122"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        client.refresh_from_db()
        self.assertEqual(client.telephone, "+261340001122")
        self.assertEqual(client.nif_stat, "M-1")

    def test_suggestions_clients_par_nom_et_organisme(self):
        org = _organisme()
        _client(org, "Direction des Impôts")
        reponse = self.client.get(
            "/api/clients/similaires/", {"nom": "impots", "organisme": org.id}
        )
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual([c["nom"] for c in reponse.json()], ["Direction des Impôts"])

    def test_suggestions_sans_organisme_vide(self):
        org = _organisme()
        _client(org, "Direction des Impôts")
        reponse = self.client.get("/api/clients/similaires/", {"nom": "impots"})
        self.assertEqual(reponse.json(), [])


class ContraintesNifClientTests(TestCase):
    """La base protège les NIF renseignés, sans bloquer les absences."""

    def test_unicite_directe_est_scopee_a_l_organisme(self):
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        _client(org_a, "Client A", nif_stat="DUP-12")
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                _client(org_a, "Doublon A", nif_stat="DUP-12")
        # La même valeur reste autorisée dans un autre organisme.
        _client(org_b, "Client B", nif_stat="DUP-12")

    def test_nif_differents_directs_acceptes_meme_organisme(self):
        org = _organisme()
        _client(org, "Client A", nif_stat="DIRECT-A")
        _client(org, "Client B", nif_stat="DIRECT-B")
        self.assertEqual(
            Client.objects.filter(organisme=org, nif_stat__isnull=False).count(), 2
        )

    def test_nif_renseigne_reste_unique_apres_normalisation(self):
        org = _organisme()
        _client(org, "Client A", nif_stat=" abc 1 ")
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                _client(org, "Client B", nif_stat="ABC 1")

    def test_modification_directe_du_nif_ne_contourne_pas_l_index(self):
        org = _organisme()
        _client(org, "Client A", nif_stat="MODIF-1")
        cible = _client(org, "Client B", nif_stat="MODIF-2")
        cible.nif_stat = " modif-1 "
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                cible.save()

    def test_valeurs_vides_directes_deviennent_null(self):
        org = _organisme()
        premier = _client(org, "Sans A", nif_stat="")
        second = _client(org, "Sans B", nif_stat="   ")
        self.assertIsNone(premier.nif_stat)
        self.assertIsNone(second.nif_stat)

    def test_retour_arriere_0019_refuse_si_plusieurs_clients_sans_nif(self):
        """Le reverse de 0019 doit échouer explicitement, sans perte de données."""
        from importlib import import_module

        from django.apps import apps as django_apps

        org = _organisme()
        _client(org, "Sans A")
        _client(org, "Sans B")
        migration = import_module(
            "apps.commandes.migrations.0019_correction_oracle_nif_stat"
        )
        with self.assertRaisesMessage(RuntimeError, "Retour arrière impossible"):
            migration.verifier_reversibilite(django_apps, None)


class CommandeClientApiTests(TestCase):
    """§4 / §5 — intégration du niveau client dans la commande, vérifiée
    serveur ; le contrat existant (organisme obligatoire, client optionnel)
    reste valide."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_cmd_m12", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def _commander(self, payload):
        return self.client.post("/api/commandes/", payload, format="json")

    def test_commande_sans_client_toujours_valide(self):
        """Rétro-compatibilité : une commande sans niveau client fonctionne."""
        org = _organisme("Client Unique")
        reponse = self._commander(
            {"organisme": org.id, "quantite": 10, "nature": "STANDARDISEE"}
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertIsNone(reponse.data["client"])

    def test_commande_avec_client_de_le_organisme(self):
        org = _organisme("Org Commande")
        client = _client(org, "Service Demandeur")
        reponse = self._commander(
            {
                "organisme": org.id,
                "client": client.id,
                "quantite": 3,
                "nature": "STANDARDISEE",
            },
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["client_nom"], "Service Demandeur")
        commande = Commande.objects.get(pk=reponse.data["id"])
        self.assertEqual(commande.client_id, client.id)

    def test_client_d_un_autre_organisme_refuse(self):
        """§4 : le backend refuse un client qui n'appartient pas à l'organisme."""
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        client_b = _client(org_b, "Client chez B")
        reponse = self._commander(
            {
                "organisme": org_a.id,
                "client": client_b.id,
                "quantite": 1,
                "nature": "STANDARDISEE",
            },
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("client", reponse.data)

    def test_changer_organisme_impose_changer_client(self):
        """Cohérence à la modification : on ne peut pas garder un client de
        l'ancien organisme en changeant d'organisme."""
        org_a = _organisme("Org A")
        org_b = _organisme("Org B")
        client_a = _client(org_a, "Client A")
        cree = self._commander(
            {"organisme": org_a.id, "client": client_a.id, "quantite": 1, "nature": "STANDARDISEE"}
        ).data
        reponse = self.client.patch(
            f"/api/commandes/{cree['id']}/", {"organisme": org_b.id}, format="json"
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("client", reponse.data)

    def test_client_devient_selectable_et_compte_commandes(self):
        org = _organisme("Org Compteur")
        client = _client(org, "Service X")
        self._commander(
            {"organisme": org.id, "client": client.id, "quantite": 1, "nature": "STANDARDISEE"}
        )
        fiche = self.client.get(f"/api/clients/{client.id}/").json()
        self.assertEqual(fiche["nombre_commandes"], 1)


class OrganismeNombreClientsTests(TestCase):
    """§7.1 — le champ additif nombre_clients apparaît sur l'organisme sans
    casser le contrat existant."""

    def setUp(self):
        self.client = APIClient()
        agent = Utilisateur.objects.create_user(
            username="agent_org_m12", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=agent)

    def test_organisme_expose_nombre_clients(self):
        org = _organisme("Org Compte")
        _client(org, "C1")
        _client(org, "C2")
        fiche = self.client.get(f"/api/organismes/{org.id}/").json()
        self.assertEqual(fiche["nombre_clients"], 2)
        # Contrat conservé : les champs historiques sont toujours présents.
        self.assertIn("nombre_commandes", fiche)
        self.assertIn("nom", fiche)


class ProtectionSuppressionTests(TestCase):
    """§9 — les clés étrangères PROTECT empêchent la perte d'historique."""

    def setUp(self):
        self.client = APIClient()
        self.admin = Utilisateur.objects.create_user(
            username="admin_m12", password="x", role=Utilisateur.Role.ADMIN
        )
        self.client.force_authenticate(user=self.admin)

    def test_supprimer_organisme_avec_clients_refuse(self):
        org = _organisme("Org Protégé")
        _client(org, "Client")
        with self.assertRaises(ProtectedError):
            org.delete()

    def test_supprimer_client_avec_commande_refuse_via_api(self):
        org = _organisme("Org Cmd")
        client = _client(org, "Service")
        self.client.force_authenticate(
            user=Utilisateur.objects.create_user(
                username="agent_del_m12", password="x", role=Utilisateur.Role.AGENT_SDO
            )
        )
        cree = self.client.post(
            "/api/commandes/",
            {"organisme": org.id, "client": client.id, "quantite": 1, "nature": "STANDARDISEE"},
            format="json",
        ).data
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.delete(f"/api/clients/{client.id}/")
        self.assertEqual(reponse.status_code, 400, getattr(reponse, "data", None))
        self.assertTrue(Client.objects.filter(pk=client.id).exists())

    def test_supprimer_client_sans_commande_ok(self):
        org = _organisme("Org Libre")
        client = _client(org, "Client Effurable")
        reponse = self.client.delete(f"/api/clients/{client.id}/")
        self.assertEqual(reponse.status_code, 204)
        self.assertFalse(Client.objects.filter(pk=client.id).exists())


class PermissionsClientsTests(TestCase):
    """§10 — les nouvelles routes respectent les rôles existants."""

    def test_agent_sdo_list_client(self):
        org = _organisme()
        _client(org, "C")
        agent = Utilisateur.objects.create_user(
            username="agent_perm_m12", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        client = APIClient()
        client.force_authenticate(user=agent)
        reponse = client.get("/api/clients/")
        self.assertEqual(reponse.status_code, 200)

    def test_chef_atelier_refuse(self):
        chef = Utilisateur.objects.create_user(
            username="chef_perm_m12", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        client = APIClient()
        client.force_authenticate(user=chef)
        reponse = client.get("/api/clients/")
        self.assertEqual(reponse.status_code, 403)

    def test_non_authentifie_refuse(self):
        client = APIClient()
        reponse = client.get("/api/clients/")
        self.assertIn(reponse.status_code, (401, 403))

    def test_suppression_reservee_admin(self):
        org = _organisme()
        client_ = _client(org, "C")
        agent = Utilisateur.objects.create_user(
            username="agent_nodesdel_m12", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        api = APIClient()
        api.force_authenticate(user=agent)
        reponse = api.delete(f"/api/clients/{client_.id}/")
        self.assertEqual(reponse.status_code, 403)
