"""
Tests Module 11 — Formulaire « Nouveau client », rattachement et suggestions.

Contrat testé (spécification §2, §3, §5, §7, §9, §13) :
  - un agent peut créer un client SANS être en train de créer une commande
    (formulaire autonome accessible par l'API /organismes/) ;
  - le nom est le seul champ obligatoire, les autres sont conservés tels quels
    et relus à l'identique sur la fiche ;
  - la similarité de noms est signalée par le backend sous forme de
    PROPOSITIONS : elle ne refuse jamais la création, et ne remplace pas la
    vérification du NIF/STAT héritée du Module 10 ;
  - la recherche d'un organisme existant se fait côté serveur (nom, NIF/STAT,
    coordonnées) et la sélection utilise l'identifiant réel de base ;
  - la hiérarchie parent-enfant n'est PAS implémentée (aucune règle métier
    confirmée par les documents) : le formulaire reste utilisable sans
    rattachement, et un champ inventé de toutes pièces est ignoré ;
  - les permissions existantes sont appliquées à la nouvelle route.
"""

from django.test import TestCase
from rest_framework.test import APIClient

from apps.utilisateurs.models import Utilisateur

from .models import Commande, OrganismeClient
from .services import normaliser_nom, organismes_noms_similaires


def _creer_organisme(nom, nif_stat=None, **kw):
    """Création directe (ORM) : données legacy ou états intermédiaires."""
    champs = {"nom": nom, "type": OrganismeClient.TypeOrganisme.PARTICULIER}
    if nif_stat is not None:
        champs["nif_stat"] = nif_stat
    champs.update(kw)
    return OrganismeClient.objects.create(**champs)


class NormalisationNomTests(TestCase):
    """§7 — comparaison de libellés centralisée dans services.py."""

    def test_accents_casse_et_ponctuation_ignores(self):
        # Ces éléments ne changent pas l'identité d'un libellé : la
        # normalisation est limitée à ce qui reste sans ambiguity.
        self.assertEqual(normaliser_nom("  Ministère  des FINANCES, "), "ministere des finances")
        self.assertEqual(normaliser_nom("Ministere des Finances"), normaliser_nom("MINISTÈRE DES FINANCES"))

    def test_idempotence(self):
        une = normaliser_nom(" C.A.C - Bureau ")
        self.assertEqual(normaliser_nom(une), une)

    def test_valeurs_vides(self):
        self.assertEqual(normaliser_nom(None), "")
        self.assertEqual(normaliser_nom("   "), "")

    def test_query_trop_courte_ne_propose_rien(self):
        _creer_organisme("JIRAMA")
        # « JIR » est trop court pour être discriminant : aucune proposition.
        self.assertEqual(organismes_noms_similaires("JIR"), [])

    def test_mot_partage_suffit_a_proposer(self):
        _creer_organisme("Ministère des Finances et du Budget")
        propositions = organismes_noms_similaires("DIRECTION DES FINANCES")
        self.assertEqual([p["nom"] for p in propositions], ["Ministère des Finances et du Budget"])

    def test_aucune_ressemblance_ne_propose_rien(self):
        _creer_organisme("Imprimerie Nationale")
        self.assertEqual(organismes_noms_similaires("Totalement Different"), [])

    def test_exclusion_de_soi_meme(self):
        organisme = _creer_organisme("Client Alpha")
        propositions = organismes_noms_similaires("Client Alpha", exclure_pk=organisme.pk)
        self.assertEqual(propositions, [])


class SuggestionsNomApiTests(TestCase):
    """§7 / §13 items 5, 6, 11 — la ressemblance de nom propose, ne bloque pas."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_m11", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def _suggestions(self, nom):
        return self.client.get("/api/organismes/similaires/", {"nom": nom})

    def test_suggestion_par_nom_retourne_l_organisme_proche(self):
        _creer_organisme("Ministère des Finances et du Budget", nif_stat="MF-001")
        reponse = self._suggestions("Ministere des Finances")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        noms = [o["nom"] for o in reponse.json()]
        self.assertIn("Ministère des Finances et du Budget", noms)
        # Seuls les champs utiles au choix sont exposés.
        self.assertIn("nif_stat", reponse.json()[0])

    def test_suggestion_meilleure_scoree_en_premier(self):
        _creer_organisme("Direction des Impôts", nif_stat="DI-9")
        _creer_organisme("Ministère des Finances et du Budget")
        reponse = self._suggestions("Ministere des Finances")
        self.assertEqual(reponse.json()[0]["nom"], "Ministère des Finances et du Budget")

    def test_suggestion_sans_parametre_est_vide(self):
        _creer_organisme("Client Existatnt")
        reponse = self.client.get("/api/organismes/similaires/")
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(reponse.json(), [])

    def test_suggestion_ne_cree_et_ne_supprime_rien(self):
        _creer_organisme("Client Zeta")
        self._suggestions("Client Zeta")
        self.assertEqual(OrganismeClient.objects.count(), 1)

    def test_la_route_propose_meme_le_client_recherche(self):
        # La route ne connait pas l'enregistrement en cours de saisie : c'est
        # au formulaire d'ecarter le client qu'il edite (exclure_pk / filtre
        # cote frontend), d'ou la presence du client lui-meme ici.
        organisme = _creer_organisme("Office Beta", nif_stat="OB-1")
        reponse = self._suggestions("Office Beta")
        self.assertEqual([o["id"] for o in reponse.json()], [organisme.id])
        self.assertEqual(
            organismes_noms_similaires("Office Beta", exclure_pk=organisme.pk), []
        )

    def test_nom_similaire_n_empeche_pas_la_creation(self):
        """§7 : la ressemblance de nom n'est pas une preuve d'identité."""
        _creer_organisme("Ministère des Finances et du Budget", nif_stat="MF-001")
        reponse = self.client.post(
            "/api/organismes/",
            {"nom": "Ministere des Finances - Service Budget", "type": "MINISTERE"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(OrganismeClient.objects.count(), 2)

    def test_deux_clients_sans_nif_peuvent_porter_le_meme_nom(self):
        """La protection réelle reste le NIF/STAT, pas le nom."""
        _creer_organisme("Société XYZ")
        reponse = self.client.post(
            "/api/organismes/", {"nom": "Société XYZ", "type": "PARTICULIER"}, format="json"
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)

    def test_nif_stat_doublon_toujours_refuse(self):
        """Non-régression du Module 10 (§7 : réutiliser, ne pas dupliquer)."""
        _creer_organisme("Org A", nif_stat="AB-12")
        reponse = self.client.post(
            "/api/organismes/", {"nom": "Org B", "type": "PARTICULIER", "nif_stat": " ab-12 "},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("nif_stat", reponse.data)


class FormulaireClientAutonomeTests(TestCase):
    """§2, §3, §8 / §13 items 1, 2, 3, 10, 11 — création hors commande."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_form_m11", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def test_creation_possible_sans_commande(self):
        reponse = self.client.post(
            "/api/organismes/",
            {
                "nom": "Commune Urbaine Antsirabe",
                "type": "COLLECTIVITE",
                "nif_stat": "CUA-777",
                "adresse": "Antsirabe",
                "telephone": "+261340000011",
                "email": "contact@antsirabe.mg",
                "contact_principal": " Rakoto Jean ",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(Commande.objects.count(), 0)

    def test_nom_obligatoire(self):
        reponse = self.client.post(
            "/api/organismes/", {"type": "PARTICULIER"}, format="json"
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("nom", reponse.data)

    def test_champs_facultatifs_peuvent_rester_vides(self):
        reponse = self.client.post(
            "/api/organismes/", {"nom": "Sans Coordonnees", "type": "PARTICULIER"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        for champ in ("nif_stat", "adresse", "telephone", "email", "contact_principal"):
            self.assertFalse(reponse.data[champ])

    def test_email_invalide_refuse_par_le_backend(self):
        reponse = self.client.post(
            "/api/organismes/",
            {"nom": "Mail Cassé", "type": "PARTICULIER", "email": "pas-un-email"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("email", reponse.data)

    def test_information_du_client_sont_conservees_apres_relecture(self):
        """§14 étapes 7 à 9 : la fiche relue porte bien la saisie."""
        cree = self.client.post(
            "/api/organismes/",
            {
                "nom": "Direction des Douanes",
                "type": "ETABLISSEMENT_PUBLIC",
                "nif_stat": "DDG-4242",
                "adresse": "Tojoary",
                "telephone": "+261340000022",
                "email": "ddouanes@finances.mg",
                "contact_principal": "Rabe Alice",
            },
            format="json",
        ).data
        fiche = self.client.get(f"/api/organismes/{cree['id']}/").json()
        self.assertEqual(fiche["nom"], "Direction des Douanes")
        self.assertEqual(fiche["nif_stat"], "DDG-4242")
        self.assertEqual(fiche["adresse"], "Tojoary")
        self.assertEqual(fiche["telephone"], "+261340000022")
        self.assertEqual(fiche["email"], "ddouanes@finances.mg")
        self.assertEqual(fiche["contact_principal"], "Rabe Alice")
        self.assertEqual(fiche["nombre_commandes"], 0)

    def test_modification_d_un_client_existant(self):
        organisme = _creer_organisme("Client a Modifier", nif_stat="CM-1")
        reponse = self.client.patch(
            f"/api/organismes/{organisme.id}/",
            {"telephone": "+261340000033"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        organisme.refresh_from_db()
        self.assertEqual(organisme.telephone, "+261340000033")
        self.assertEqual(organisme.nif_stat, "CM-1")

    def test_creation_non_authetifiee_refusee(self):
        client_anonyme = APIClient()
        reponse = client_anonyme.post(
            "/api/organismes/", {"nom": "Client Anonyme", "type": "PARTICULIER"},
            format="json",
        )
        self.assertIn(reponse.status_code, (401, 403))
        self.assertFalse(OrganismeClient.objects.filter(nom="Client Anonyme").exists())

    def test_le_frontend_ne_peut_pas_inventer_un_rattachement_hierarchique(self):
        """§6 : aucune règle hiérarchique n'étant confirmée, le modèle ne
        porte pas de parent — un champ soumis de l'extérieur est ignoré, et
        le formulaire reste pleinement utilisable sans rattachement."""
        reponse = self.client.post(
            "/api/organismes/",
            {
                "nom": "Service Sans Parent",
                "type": "ETABLISSEMENT_PUBLIC",
                "parent": 1,
                "organisme_parent": 1,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertNotIn("parent", reponse.data)
        self.assertNotIn("organisme_parent", reponse.data)
        organisme = OrganismeClient.objects.get(nom="Service Sans Parent")
        self.assertFalse(hasattr(organisme, "parent"))


class RechercheOrganismeApiTests(TestCase):
    """§5 / §13 item 5 — retrouver un organisme déjà enregistré côté serveur."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_Rech_m11", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def test_recherche_par_nom(self):
        _creer_organisme("Imprimerie Nationale de Madagascar")
        reponse = self.client.get("/api/organismes/", {"recherche": "imprimerie"})
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(len(reponse.json()), 1)

    def test_recherche_par_nif_normalisee(self):
        cible = _creer_organisme("MEF", nif_stat="MF-000123")
        reponse = self.client.get("/api/organismes/", {"nif_stat": " mf-000123 "})
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual([o["id"] for o in reponse.json()], [cible.id])

    def test_selection_utilise_l_identifiant_reel_de_base(self):
        """§5 : la sélection d'un organisme existant passe par son id, pas son
        nom — une commande créée sur cet id ne peut donc pas dupliquer un
        homonyme."""
        organisme = _creer_organisme("Homonyme SARL", nif_stat="HO-1")
        _creer_organisme("Homonyme SARL Zone Franche", nif_stat="HO-2")
        reponse = self.client.post(
            "/api/commandes/",
            {"organisme": organisme.id, "quantite": 5, "nature": "STANDARDISEE"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        commande = Commande.objects.get(pk=reponse.data["id"])
        self.assertEqual(commande.organisme_id, organisme.id)


class PermissionsSuggestionsTests(TestCase):
    """§10 / §13 item 12 — la nouvelle route respecte les rôles existants."""

    def setUp(self):
        self.client = APIClient()
        _creer_organisme("Client Temoignage", nif_stat="CT-1")

    def test_chef_atelier_refuse(self):
        chef = Utilisateur.objects.create_user(
            username="chef_m11", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.client.force_authenticate(user=chef)
        reponse = self.client.get("/api/organismes/similaires/", {"nom": "Client"})
        self.assertEqual(reponse.status_code, 403)

    def test_non_authetifie_refuse(self):
        reponse = self.client.get("/api/organismes/similaires/", {"nom": "Client"})
        self.assertIn(reponse.status_code, (401, 403))

    def test_agent_sdo_accepte(self):
        agent = Utilisateur.objects.create_user(
            username="agent_perm_m11", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=agent)
        reponse = self.client.get("/api/organismes/similaires/", {"nom": "Client Temoignage"})
        self.assertEqual(reponse.status_code, 200)
        self.assertEqual(len(reponse.json()), 1)


class CommandeAvecClientTests(TestCase):
    """§9 / §13 items 13, 14 — intégration du parcours dans la commande."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent_cmd_m11", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.client.force_authenticate(user=self.agent)

    def _commander(self, organisme_id):
        return self.client.post(
            "/api/commandes/",
            {"organisme": organisme_id, "quantite": 10, "nature": "STANDARDISEE"},
            format="json",
        )

    def test_commande_avec_un_client_existant(self):
        organisme = _creer_organisme("Client Agence", nif_stat="CA-9")
        reponse = self._commander(organisme.id)
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(OrganismeClient.objects.count(), 1)
        self.assertEqual(reponse.data["organisme_nom"], "Client Agence")

    def test_commande_apres_creation_d_un_nouveau_client(self):
        """Parcours complet : création du client (sans doublon) puis commande."""
        cree = self.client.post(
            "/api/organismes/",
            {"nom": "Nouveau Client Commande", "type": "PARTICULIER", "nif_stat": "NC-42"},
            format="json",
        )
        self.assertEqual(cree.status_code, 201, cree.data)
        reponse = self._commander(cree.data["id"])
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(OrganismeClient.objects.count(), 1)
        self.assertEqual(Commande.objects.count(), 1)

    def test_client_en_double_n_est_pas_cree_par_la_commande(self):
        organisme = _creer_organisme("Client Unique", nif_stat="UQ-1")
        self._commander(organisme.id)
        self._commander(organisme.id)
        self.assertEqual(OrganismeClient.objects.count(), 1)
        self.assertEqual(Commande.objects.count(), 2)
