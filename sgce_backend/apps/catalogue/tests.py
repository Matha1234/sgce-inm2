from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.commandes.models import Article
from apps.utilisateurs.models import Utilisateur

from .models import (
    Composant,
    FamilleProduit,
    LigneMatierePremiere,
    LigneOperation,
    ModificationValeurCatalogue,
    PosteDeCharge,
    Produit,
)
from .serializers import ProduitSerializer

Cible = ModificationValeurCatalogue.Cible


class CalculPrixRevientCatalogueTests(TestCase):
    """Couvre Produit.calculer_prix_revient() (RG27, RG29)."""

    def setUp(self):
        self.famille = FamilleProduit.objects.create(
            nom=FamilleProduit.Nom.BROCHURE, structure_type="Couverture + intérieur"
        )
        self.produit = Produit.objects.create(famille=self.famille, nom="Brochure test")

        self.papier = Article.objects.create(
            designation="Papier offset test", cout_unitaire=Decimal("10.00")
        )
        self.encre = Article.objects.create(
            designation="Encre noire test", cout_unitaire=Decimal("50.00")
        )
        self.poste = PosteDeCharge.objects.create(
            nom="Presse offset", type_poste=PosteDeCharge.TypePoste.MACHINE,
            cout_horaire=Decimal("600.00"),
        )

        self.composant = Composant.objects.create(
            produit=self.produit, ordre=1, designation="Couverture"
        )
        LigneMatierePremiere.objects.create(
            composant=self.composant, article=self.papier, quantite_unitaire=Decimal("2.000")
        )
        LigneMatierePremiere.objects.create(
            composant=self.composant, article=self.encre, quantite_unitaire=Decimal("0.050")
        )
        LigneOperation.objects.create(
            composant=self.composant, poste=self.poste, libelle="Impression",
            temps_unitaire=Decimal("3.00"),  # minutes
        )

    def test_calcul_prix_revient_pour_une_quantite(self):
        # Par exemplaire : matière = 2*10 + 0.05*50 = 22.5 ; opération = (3/60)*600 = 30
        # Total par exemplaire = 52.5 ; pour 100 exemplaires = 5250.00
        resultat = self.produit.calculer_prix_revient(100)
        self.assertEqual(resultat["prix_revient"], Decimal("5250.00"))
        self.assertEqual(len(resultat["detail_composants"]), 1)

    def test_calcul_charge_fixe_amortie_sur_quantite_totale(self):
        # RG29 : une charge fixe (ex. calage machine 30 min) s'amortit sur
        # la quantité totale : (30/60)*600 = 300 Ar pour le lot, soit
        # 300/100 = 3 Ar par exemplaire, quelle que soit la quantité.
        LigneOperation.objects.create(
            composant=self.composant, poste=self.poste, libelle="Calage",
            temps_unitaire=Decimal("30.00"), type_charge=LigneOperation.TypeCharge.FIXE,
        )
        resultat_100 = self.produit.calculer_prix_revient(100)
        resultat_200 = self.produit.calculer_prix_revient(200)
        # Charge variable par exemplaire : 5250/100 = 52.5 ; pour 200 : 10500 + 300 (calage lot)
        self.assertEqual(resultat_100["prix_revient"], Decimal("5550.00"))
        self.assertEqual(resultat_200["prix_revient"], Decimal("10800.00"))
        self.assertEqual(
            resultat_100["detail_composants"][0]["part_fixe_amortie"], Decimal("300.00")
        )

    def test_quantite_invalide_leve_une_erreur(self):
        with self.assertRaises(ValidationError):
            self.produit.calculer_prix_revient(0)

    def test_produit_sans_composant_leve_une_erreur(self):
        produit_vide = Produit.objects.create(famille=self.famille, nom="Produit sans composant")
        with self.assertRaises(ValidationError):
            produit_vide.calculer_prix_revient(10)

    def test_rg26_numerotation_unique_par_produit(self):
        with self.assertRaises(Exception):
            Composant.objects.create(produit=self.produit, ordre=1, designation="Doublon")


class ProduitSerializerValidationTests(TestCase):
    """RG36 : la fourchette de marge est contrôlée au niveau serializer.

    DRF n'appelle jamais full_clean() du modèle : sans ProduitSerializer.validate(),
    une écriture via l'API (correction de produit, P3.5) pourrait inverser
    marge_min / marge_max et fausser la qualification des contrôles (RG36).
    """

    def setUp(self):
        self.famille = FamilleProduit.objects.create(
            nom=FamilleProduit.Nom.BROCHURE, structure_type="Couverture + intérieur"
        )
        self.produit = Produit.objects.create(
            famille=self.famille, nom="Brochure marge",
            marge_min=Decimal("10.00"), marge_max=Decimal("25.00"),
        )

    def test_fourchette_inversee_rejetee_en_creation(self):
        ser = ProduitSerializer(data={
            "famille": self.famille.id, "nom": "Produit inverse",
            "marge_min": "30.00", "marge_max": "10.00",
        })
        self.assertFalse(ser.is_valid())
        self.assertIn("marge_max", ser.errors)
        self.assertIn("RG36", str(ser.errors["marge_max"][0]))

    def test_fourchette_valide_acceptee(self):
        ser = ProduitSerializer(data={
            "famille": self.famille.id, "nom": "Produit correct",
            "marge_min": "10.00", "marge_max": "25.00",
        })
        self.assertTrue(ser.is_valid(), msg=str(ser.errors))

    def test_patch_qui_inversee_la_fourchette_existante_rejete(self):
        # Un PATCH partiel (seule marge_min envoyée) doit être confronté aux
        # valeurs déjà enregistrées de l'instance.
        ser = ProduitSerializer(
            instance=self.produit,
            data={"marge_min": "40.00"},
            partial=True,
        )
        self.assertFalse(ser.is_valid())
        self.assertIn("marge_max", ser.errors)

    def test_patch_homogene_accepte(self):
        ser = ProduitSerializer(
            instance=self.produit,
            data={"marge_min": "15.00", "marge_max": "20.00"},
            partial=True,
        )
        self.assertTrue(ser.is_valid(), msg=str(ser.errors))


class HistoriquePrixCoutCatalogueApiTests(TestCase):
    """
    Module 3 — historique des prix et des coûts du catalogue.

    Le catalogue ne conservait que la valeur courante : une révision des
    standards (RG37) ecrasait l'ancienne valeur, sans trace de ce qui avait
    servi à chiffrer un devis, ni de qui avait changé quoi et quand. Ces tests
    verrouillent le comportement attendu du journal :

    - première valeur journalisée à la création (valeur avant vide) ;
    - ancienne et nouvelle valeur, auteur, date, unité, devise, justification ;
    - aucune entrée quand la valeur ne change pas réellement (y compris
      « 600 » vs « 600.00 ») ;
    - écriture réservée aux rôles déjà autorisés sur la valeur courante, et
      aucune trace produite quand la modification est refusée ;
    - consultation ouverte à tout utilisateur authentifié ;
    - journal en lecture seule (append-only), traçabilité non imposable par le
      client.

    Le journal est alimenté par les chemins d'écriture autorisés (API, admin).
    Une écriture ORM directe dans une fixture ne journalise donc pas : c'est
    volontaire, seule une modification « effectivement autorisée » produit une
    entrée.
    """

    def setUp(self):
        self.admin = Utilisateur.objects.create_user(
            username="admin-histo", password="x", role=Utilisateur.Role.ADMIN
        )
        self.agent = Utilisateur.objects.create_user(
            username="agent-histo", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="magasinier-histo", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)
        self.famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)

    def _entrees(self, cible_id):
        return list(
            ModificationValeurCatalogue.objects.filter(cible_id=cible_id).order_by("id")
        )

    # --- poste de charge : coût horaire (machine et main-d'œuvre, RG31) ---

    def test_creation_poste_journalise_la_premiere_valeur(self):
        reponse = self.client.post(
            "/api/catalogue/postes-de-charge/",
            {"nom": "Presse offset histo", "type_poste": "MACHINE", "cout_horaire": "600.00"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)

        entrees = self._entrees(reponse.data["id"])
        self.assertEqual(len(entrees), 1)
        entree = entrees[0]
        self.assertEqual(entree.cible, Cible.POSTE_COUT_HORAIRE)
        self.assertEqual(entree.valeur_avant, "")
        self.assertEqual(entree.valeur_apres, "600.00")
        self.assertEqual(entree.unite, "heure")
        self.assertEqual(entree.devise, "Ar")
        self.assertEqual(entree.cible_nom, "Presse offset histo")
        self.assertEqual(entree.modifie_par, self.admin)

    def test_modification_cout_horaire_journalisee_avec_justification(self):
        poste = PosteDeCharge.objects.create(nom="Presse A", cout_horaire=Decimal("600.00"))
        motif = "Revision RG37 : ecart recurrent constate au controle du prix de revient"

        reponse = self.client.patch(
            f"/api/catalogue/postes-de-charge/{poste.id}/",
            {"cout_horaire": "750.00", "justification": motif},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)

        entrees = self._entrees(poste.id)
        self.assertEqual(len(entrees), 1)
        self.assertEqual(entrees[0].valeur_avant, "600.00")
        self.assertEqual(entrees[0].valeur_apres, "750.00")
        self.assertEqual(entrees[0].justification, motif)
        self.assertEqual(entrees[0].modifie_par, self.admin)
        self.assertIsNotNone(entrees[0].date_modification)

    def test_aucune_entree_quand_la_valeur_ne_change_pas(self):
        poste = PosteDeCharge.objects.create(nom="Presse B", cout_horaire=Decimal("600.00"))

        for payload in (
            {"cout_horaire": "600.00"},   # meme valeur
            {"cout_horaire": "600"},      # meme valeur, ecriture sans decimales
            {"nom": "Presse B renomee"},  # champ non suivi
        ):
            with self.subTest(payload=payload):
                reponse = self.client.patch(
                    f"/api/catalogue/postes-de-charge/{poste.id}/", payload, format="json"
                )
                self.assertEqual(reponse.status_code, 200, reponse.data)
                self.assertEqual(ModificationValeurCatalogue.objects.count(), 0)

    def test_les_anciennes_valeurs_restant_consultables(self):
        poste = PosteDeCharge.objects.create(nom="Presse C", cout_horaire=Decimal("100.00"))

        for valeur in ("200.00", "300.00"):
            self.client.patch(
                f"/api/catalogue/postes-de-charge/{poste.id}/",
                {"cout_horaire": valeur},
                format="json",
            )

        entrees = self._entrees(poste.id)
        self.assertEqual([e.valeur_avant for e in entrees], ["100.00", "200.00"])
        self.assertEqual([e.valeur_apres for e in entrees], ["200.00", "300.00"])
        poste.refresh_from_db()
        self.assertEqual(poste.cout_horaire, Decimal("300.00"))

    # --- produit du catalogue : fourchette de marge (RG36) ---

    def test_creation_produit_journalise_sa_fourchette_de_marge(self):
        reponse = self.client.post(
            "/api/catalogue/produits/",
            {
                "famille": self.famille.id, "nom": "Registre 150p histo",
                "marge_min": "12.00", "marge_max": "28.00",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)

        entrees = self._entrees(reponse.data["id"])
        self.assertEqual(
            sorted(e.cible for e in entrees),
            sorted([Cible.PRODUIT_MARGE_MIN, Cible.PRODUIT_MARGE_MAX]),
        )
        for entree in entrees:
            self.assertEqual(entree.valeur_avant, "")
            self.assertEqual(entree.unite, "%")
            self.assertEqual(entree.devise, "")
        self.assertEqual(
            {e.valeur_apres for e in entrees}, {"12.00", "28.00"}
        )

    def test_modifier_une_seule_marge_n_ecrit_qu_une_entree(self):
        produit = Produit.objects.create(
            famille=self.famille, nom="Agenda histo",
            marge_min=Decimal("10.00"), marge_max=Decimal("30.00"),
        )

        reponse = self.client.patch(
            f"/api/catalogue/produits/{produit.id}/", {"marge_max": "25.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)

        entrees = self._entrees(produit.id)
        self.assertEqual(len(entrees), 1)
        self.assertEqual(entrees[0].cible, Cible.PRODUIT_MARGE_MAX)
        self.assertEqual(entrees[0].valeur_avant, "30.00")
        self.assertEqual(entrees[0].valeur_apres, "25.00")
        self.assertEqual(entrees[0].modifie_par, self.admin)

    # --- article : coût unitaire (magasinier) ---

    def test_cout_unitaire_article_cree_et_modifie_sont_journalises(self):
        self.client.force_authenticate(user=self.magasinier)
        cree = self.client.post(
            "/api/articles/",
            {
                "designation": "Papier offset histo", "unite": "kg",
                "cout_unitaire": "250.00", "seuil_securite": "10.00",
            },
            format="json",
        )
        self.assertEqual(cree.status_code, 201, cree.data)
        article_id = cree.data["id"]

        entrees = self._entrees(article_id)
        self.assertEqual(len(entrees), 1)
        self.assertEqual(entrees[0].cible, Cible.ARTICLE_COUT_UNITAIRE)
        self.assertEqual(entrees[0].valeur_avant, "")
        self.assertEqual(entrees[0].valeur_apres, "250.00")
        self.assertEqual(entrees[0].unite, "kg")
        self.assertEqual(entrees[0].devise, "Ar")
        self.assertEqual(entrees[0].cible_nom, "Papier offset histo")
        self.assertEqual(entrees[0].modifie_par, self.magasinier)

        modifie = self.client.patch(
            f"/api/articles/{article_id}/",
            {"cout_unitaire": "275.50", "justification": "Nouveau tarif fournisseur"},
            format="json",
        )
        self.assertEqual(modifie.status_code, 200, modifie.data)

        entrees = self._entrees(article_id)
        self.assertEqual(len(entrees), 2)
        self.assertEqual((entrees[1].valeur_avant, entrees[1].valeur_apres), ("250.00", "275.50"))
        self.assertEqual(entrees[1].modifie_par, self.magasinier)

    # --- permissions : l'historique ne peut pas contourner les droits ---

    def test_ecriture_non_autorisee_ne_journalise_rien(self):
        poste = PosteDeCharge.objects.create(nom="Presse D", cout_horaire=Decimal("600.00"))

        # L'Agent SDO n'a pas le droit d'ecrire sur le catalogue (LectureOuAdminMixin).
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/catalogue/postes-de-charge/{poste.id}/", {"cout_horaire": "1.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 403)
        self.assertEqual(ModificationValeurCatalogue.objects.filter(cible_id=poste.id).count(), 0)
        poste.refresh_from_db()
        self.assertEqual(poste.cout_horaire, Decimal("600.00"))

    def test_consultation_ouverte_aux_utilisateurs_authentifies(self):
        poste = PosteDeCharge.objects.create(nom="Presse E", cout_horaire=Decimal("600.00"))
        self.client.patch(
            f"/api/catalogue/postes-de-charge/{poste.id}/", {"cout_horaire": "650.00"}, format="json"
        )

        for user in (self.agent, self.magasinier, self.admin):
            with self.subTest(role=user.role):
                self.client.force_authenticate(user=user)
                reponse = self.client.get(
                    "/api/catalogue/historique/", {"cible": Cible.POSTE_COUT_HORAIRE, "cible_id": poste.id}
                )
                self.assertEqual(reponse.status_code, 200, reponse.data)
                resultats = reponse.json()
                self.assertEqual(len(resultats), 1)
                self.assertEqual(resultats[0]["valeur_avant"], "600.00")
                self.assertEqual(resultats[0]["valeur_apres"], "650.00")
                self.assertEqual(resultats[0]["modifie_par_nom"], "admin-histo")
                self.assertEqual(resultats[0]["cible_libelle"], "Coût horaire du poste de charge")

        self.client.force_authenticate(user=None)
        self.assertEqual(self.client.get("/api/catalogue/historique/").status_code, 401)

    def test_filtre_par_periode(self):
        poste = PosteDeCharge.objects.create(nom="Presse F", cout_horaire=Decimal("600.00"))
        self.client.patch(
            f"/api/catalogue/postes-de-charge/{poste.id}/", {"cout_horaire": "620.00"}, format="json"
        )

        aujourd_hui = timezone.localdate().isoformat()
        demain = (timezone.localdate() + timedelta(days=1)).isoformat()
        hier = (timezone.localdate() - timedelta(days=1)).isoformat()

        dans_le_passe = self.client.get(
            "/api/catalogue/historique/", {"cible_id": poste.id, "du": aujourd_hui, "au": aujourd_hui}
        ).json()
        self.assertEqual(len(dans_le_passe), 1)

        apres_tout = self.client.get(
            "/api/catalogue/historique/", {"cible_id": poste.id, "du": demain}
        ).json()
        self.assertEqual(apres_tout, [])

        avant_tout = self.client.get(
            "/api/catalogue/historique/", {"cible_id": poste.id, "au": hier}
        ).json()
        self.assertEqual(avant_tout, [])

    def test_parametres_de_filtre_invalides_sont_ignores(self):
        reponse = self.client.get(
            "/api/catalogue/historique/",
            {"cible_id": "abc", "utilisateur": "", "du": "2026-13-99", "au": "pas une date"},
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)

    # --- protection du journal ---

    def test_journal_en_lecture_seule(self):
        poste = PosteDeCharge.objects.create(nom="Presse G", cout_horaire=Decimal("600.00"))
        self.client.patch(
            f"/api/catalogue/postes-de-charge/{poste.id}/", {"cout_horaire": "640.00"}, format="json"
        )
        entree = ModificationValeurCatalogue.objects.get(cible_id=poste.id)

        # Aucune vue d'écriture n'est exposee : ni creation, ni detail.
        self.assertEqual(
            self.client.post("/api/catalogue/historique/", {"cible": Cible.POSTE_COUT_HORAIRE}, format="json").status_code,
            405,
        )
        self.assertEqual(
            self.client.delete(f"/api/catalogue/historique/{entree.id}/").status_code, 404
        )

        # Le modele lui-même refuse la correction et la suppression.
        entree.valeur_apres = "999.99"
        with self.assertRaises(ValidationError):
            entree.save()
        with self.assertRaises(ValidationError):
            entree.delete()

        entree_fraiche = ModificationValeurCatalogue.objects.get(pk=entree.pk)
        self.assertEqual(entree_fraiche.valeur_apres, "640.00")

    def test_la_tracabilite_ne_peut_pas_etre_imposee_par_le_client(self):
        poste = PosteDeCharge.objects.create(nom="Presse H", cout_horaire=Decimal("600.00"))

        reponse = self.client.patch(
            f"/api/catalogue/postes-de-charge/{poste.id}/",
            {
                "cout_horaire": "700.00",
                "modifie_par": self.agent.id,
                "date_modification": "1990-01-01T00:00:00Z",
                "valeur_avant": "0.00",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)

        entree = ModificationValeurCatalogue.objects.get(cible_id=poste.id)
        self.assertEqual(entree.modifie_par, self.admin)
        self.assertEqual(entree.valeur_avant, "600.00")
        self.assertGreater(entree.date_modification, timezone.now() - timedelta(hours=1))

    def test_justification_trop_longue_est_tronquee_sans_bloquer(self):
        poste = PosteDeCharge.objects.create(nom="Presse I", cout_horaire=Decimal("600.00"))

        reponse = self.client.patch(
            f"/api/catalogue/postes-de-charge/{poste.id}/",
            {"cout_horaire": "610.00", "justification": "x" * 400},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(len(ModificationValeurCatalogue.objects.get(cible_id=poste.id).justification), 255)
