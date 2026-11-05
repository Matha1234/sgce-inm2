"""
Tests du module 4 (Phase B) — catalogue : garde-fous de la fourchette de marge,
chiffrage refusé quand la nomenclature est insuffisante, chemin de calcul unique.

Décisions client couvertes :

* Q6 : les configurations qui rendent la formule de marge invalide sont
       refusées (marge ≥ 100 % : PV = PR / (1 - marge/100) annule le
       dénominateur et fait disparaître le contrôle RG36 ; marge négative :
       règle déjà portée par `Produit.clean()`, miroitée dans le sérialiseur
       pour que l'API et le modèle concordent). Aucune autre contrainte
       n'est imposée — elle reste à confirmer par le métier ;
* Q7 : un chiffrage NEUF est refusé quand la nomenclature ne permet pas
       d'établir un prix de revient (composant sans ligne, coûts tous nuls).
       Les devis déjà établis ne sont ni recalculés ni réparés ;
* C4 : une seule arithmétique, un seul point d'arrondi, partagés entre
       l'estimation préalable et le devis ;
* Q8 : `formule_calcul` reste saisissable mais volontairement inerte.
"""

from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import TestCase
from rest_framework.test import APIClient

from apps.commandes.models import Article, Commande, Devis, OrganismeClient
from apps.utilisateurs.models import Utilisateur

from . import calculs
from .models import (
    Composant,
    FamilleProduit,
    LigneMatierePremiere,
    LigneOperation,
    PosteDeCharge,
    Produit,
)


class GardeFousFourchetteMargeApiTests(TestCase):
    """
    Q6 / constat C5 : la fourchette de marge est la seule source de la bande
    RG36. Une marge mal saisie ne doit pas pouvoir éteindre le contrôle.
    """

    def setUp(self):
        self.client = APIClient()
        self.admin = _creer_admin()
        self.client.force_authenticate(user=self.admin)
        self.famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)

    def _produit(self, **kwargs):
        return self.client.post(
            "/api/catalogue/produits/",
            {"famille": self.famille.id, "nom": "Produit garde-fou", **kwargs},
            format="json",
        )

    def test_marge_de_100_pour_cent_refusee(self):
        """PV = PR / (1 - 100/100) : le dénominateur s'annule, plus de borne."""
        reponse = self._produit(marge_min="10", marge_max="100")
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("marge_max", reponse.data)
        self.assertEqual(Produit.objects.count(), 0)

    def test_marge_superieure_a_100_pour_cent_refusee_en_patch(self):
        produit = Produit.objects.create(
            famille=self.famille, nom="Agenda patch",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )
        reponse = self.client.patch(
            f"/api/catalogue/produits/{produit.id}/", {"marge_max": "140"}, format="json"
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("marge_max", reponse.data)
        produit.refresh_from_db()
        self.assertEqual(produit.marge_max, Decimal("30.00"))

    def test_marge_negative_refusee_par_api_comme_par_le_modele(self):
        """
        La règle vivait dans `Produit.clean()` seulement : DRF n'appelle pas
        full_clean(), l'API l'acceptait donc. Les deux chemins doivent refuser
        la même chose (une marge est un pourcentage de prix de vente).
        """
        reponse = self._produit(marge_min="-5", marge_max="30")
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("marge_min", reponse.data)

        with self.assertRaises(ValidationError):
            Produit(
                famille=self.famille, nom="Produit modele negatif",
                marge_min=Decimal("-5"), marge_max=Decimal("30"),
            ).full_clean()

    def test_fourchette_valide_acceptee_y_compris_marge_nulle(self):
        """0 % de marge minimale reste valide : vendre au prix de revient."""
        reponse = self._produit(marge_min="0", marge_max="99.99")
        self.assertEqual(reponse.status_code, 201, reponse.data)

    def test_bornes_inexistantes_au_dela_de_100_pour_cent(self):
        """
        Test unitaire de la formule : une marge de 100 % ne produit aucune
        borne. C'est précisément ce qui rendait RG36 muet (C5).
        """
        self.assertEqual(
            calculs.bornes_prix_vente(Decimal("1000.00"), Decimal("10"), Decimal("100")),
            (Decimal("1111.11"), None),
        )

    def test_marge_sur_prix_de_vente_et_non_majoration(self):
        """
        Q1, chiffré : à 10 % la borne basse vaut 1 111.11 (marge sur prix de
        vente) et non 1 100.00 (majoration du coût).
        """
        borne_min, borne_max = calculs.bornes_prix_vente(
            Decimal("1000.00"), Decimal("10"), Decimal("30")
        )
        self.assertEqual(borne_min, Decimal("1111.11"))
        self.assertEqual(borne_max, Decimal("1428.58"))


class ChiffrageRefuseQuandNomenclatureInsuffisanteTests(TestCase):
    """
    Q7 / constat C6 : un prix de revient à zéro n'est pas un résultat, c'est
    une donnée maître manquante. Le chiffrage doit échouer plutôt que d'inscrire
    un devis gratuit (et de supprimer toute bande de marge).
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = _creer_agent()
        self.client.force_authenticate(user=self.agent)
        self.famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(
            famille=self.famille, nom="Registre sans nomenclature",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )

    def test_composant_sans_lignes_refuse_le_chiffrage(self):
        """RG26 : un composant ni nomenclature ni gamme ne se fabrique pas."""
        Composant.objects.create(produit=self.produit, ordre=1, designation="Corps vide")
        with self.assertRaises(ValidationError) as refus:
            self.produit.calculer_prix_revient(100)
        self.assertIn("aucune nomenclature", str(refus.exception))

        reponse = self.client.post(
            "/api/catalogue/estimer/",
            {"produit": self.produit.id, "quantite": 100},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_couts_non_renseignes_refuses(self):
        """
        Nomenclature complète mais prix maîtres à zéro (article non chiffré,
        poste sans coût horaire) : le total serait 0.00, ce qui n'est pas un
        prix de revient.
        """
        composant = Composant.objects.create(
            produit=self.produit, ordre=1, designation="Corps"
        )
        article = Article.objects.create(designation="Papier non price", cout_unitaire=Decimal("0.00"))
        LigneMatierePremiere.objects.create(
            composant=composant, article=article, quantite_unitaire=Decimal("1.000")
        )
        poste = PosteDeCharge.objects.create(nom="Poste sans cout", cout_horaire=Decimal("0.00"))
        LigneOperation.objects.create(
            composant=composant, poste=poste, libelle="Impression", temps_unitaire=Decimal("10.00")
        )

        with self.assertRaises(ValidationError) as refus:
            self.produit.calculer_prix_revient(100)
        self.assertIn("aucun coût exploitable", str(refus.exception))

    def test_la_creation_du_devis_ne_laisse_aucun_orphelin(self):
        """
        Le refus intervient avant l'insertion : aucune ligne Devis ne reste en
        base avec un prix de revient de 0.00.
        """
        organisme = OrganismeClient.objects.create(
            nom="Client Q7", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=100)
        Composant.objects.create(produit=self.produit, ordre=1, designation="Corps vide")

        reponse = self.client.post(
            "/api/devis/",
            {"commande": commande.id, "produit_catalogue": self.produit.id, "prix_vente": "400.00"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertEqual(Devis.objects.count(), 0)


class DevisHistoriquePrixRevientNulLectureSeuleTests(TestCase):
    """
    Q7 (seconde partie) : « ne répare ni ne modifie les devis historiques à PR
    nul ». Un devis déjà tabli à 0.00 reste consultable ; l'exposition des
    bornes doit s'effacer au lieu d'inventer un prix ou d'afficher une marge de
    100 % (constat C6).
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = _creer_agent()
        self.client.force_authenticate(user=self.agent)

        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(
            famille=famille, nom="Registre historique",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )
        organisme = OrganismeClient.objects.create(
            nom="Client historique", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=100)

    def _devis(self):
        # Écriture ORM directe : un devis catalogue à PR nul ne peut plus être
        # obtenu par l'API depuis les garde-fous Q7 — c'est bien le cas visé,
        # une donnée antérieure à la correction.
        return Devis.objects.create(
            commande=self.commande, produit_catalogue=self.produit,
            prix_revient=Decimal("0.00"), prix_vente=Decimal("0.00"),
        )

    def test_aucune_borne_inventee_sur_un_prix_de_revient_nul(self):
        devis = self._devis()
        self.assertEqual(devis.bornes_prix_vente(), (None, None))
        self.assertIsNone(devis.erreur_prix_vente_hors_marge(Decimal("500.00")))
        self.assertEqual(devis.prix_revient_par_exemplaire(), Decimal("0.00"))

    def test_la_consultation_d_un_devis_nul_ne_le_transforme_pas(self):
        devis = self._devis()
        reponse = self.client.get(f"/api/devis/{devis.id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertIsNone(reponse.data["prix_vente_min"])
        self.assertIsNone(reponse.data["prix_vente_max"])
        self.assertIsNone(reponse.data["avertissement_marge"])

        devis.refresh_from_db()
        self.assertEqual(devis.prix_revient, Decimal("0.00"))
        self.assertEqual(devis.prix_vente, Decimal("0.00"))
        self.assertFalse(devis.valide)


class FormuleCalculSaisieMaisInerteTests(TestCase):
    """
    Q8 : aucune formule non linéaire n'est appliquée tant que les cas métier ne
    sont pas identifiés. Le champ reste saisissable et documenté, mais son
    contenu ne doit en aucun cas modifier le montant calculé — un test pour que
    l'inertie reste un choix explicite et non un oubli.
    """

    def setUp(self):
        self.famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(famille=self.famille, nom="Flyer formule")
        self.composant = Composant.objects.create(
            produit=self.produit, ordre=1, designation="Corps"
        )

    def test_la_formule_ne_change_aucun_montant(self):
        article = Article.objects.create(designation="Papier formule", cout_unitaire=Decimal("3.00"))
        LigneMatierePremiere.objects.create(
            composant=self.composant, article=article, quantite_unitaire=Decimal("1.000"),
            formule_calcul="quantite * cout_unitaire * 2",
        )
        poste = PosteDeCharge.objects.create(nom="Presse formule", cout_horaire=Decimal("60.00"))
        LigneOperation.objects.create(
            composant=self.composant, poste=poste, libelle="Impression",
            temps_unitaire=Decimal("10.00"), formule_calcul="cout * 3",
        )

        resultat = self.produit.calculer_prix_revient(100)
        # 1.000 x 100 x 3.00 = 300.00 ; 10.00 min x 100 = 1000.00 min -> 1000/60*60 = 1000.00
        self.assertEqual(resultat["prix_revient"], Decimal("1300.00"))

        ligne = resultat["detail_composants"][0]
        self.assertEqual(ligne["cout_matiere_estime"], Decimal("300.00"))
        self.assertEqual(ligne["cout_operation_estime"], Decimal("1000.00"))


class ArithmetiqueUniqueEstimationTests(TestCase):
    """
    C4 : une seule politique d'arrondi. Le montant arrêté est celui de la ligne
    élémentaire ; les agrégats sont des sommes de montants déjà arrêtés, jamais
    un second arrondi.

    Fixture : 100 exemplaires, matière 1.000/ex à 3.00 Ar, DEUX opérations à
    0.10 min/ex sur un poste à 40.00 Ar/h.

        temps de ligne   = 0.10 x 100 = 10.00 min
        coût de ligne    = 10 / 60 x 40 = 6.6666... -> 6.67 (un seul arrondi)
        total opérations = 6.67 + 6.67 = 13.34

    Si l'arrondi était fait sur l'agrégat (20 / 60 x 40 = 13.3333 -> 13.33), le
    prix de revient vaudrait 313.33 : les deux chemins de calcul de l'audit
    Phase A divergeaient précisément de ce centime.
    """

    def setUp(self):
        self.client = APIClient()
        self.agent = _creer_agent()
        self.client.force_authenticate(user=self.agent)

        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(
            famille=famille, nom="Brochure arithmétique",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )
        composant = Composant.objects.create(produit=self.produit, ordre=1, designation="Corps")
        article = Article.objects.create(
            designation="Papier arithmetique", cout_unitaire=Decimal("3.00"), unite="ramette"
        )
        LigneMatierePremiere.objects.create(
            composant=composant, article=article, quantite_unitaire=Decimal("1.000")
        )
        poste = PosteDeCharge.objects.create(nom="Presse arithmétique", cout_horaire=Decimal("40.00"))
        LigneOperation.objects.create(
            composant=composant, poste=poste, libelle="Impression recto",
            temps_unitaire=Decimal("0.10"),
        )
        LigneOperation.objects.create(
            composant=composant, poste=poste, libelle="Impression verso",
            temps_unitaire=Decimal("0.10"),
        )

    def _estimer(self, quantite=100):
        reponse = self.client.post(
            "/api/catalogue/estimer/",
            {"produit": self.produit.id, "quantite": quantite},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        return reponse.data

    def test_le_centime_vient_de_la_ligne_elementaire(self):
        donnees = self._estimer()
        self.assertEqual(Decimal(str(donnees["prix_revient_catalogue"])), Decimal("313.34"))
        detail = donnees["detail_composants"][0]
        self.assertEqual(Decimal(str(detail["cout_operation_estime"])), Decimal("13.34"))
        self.assertEqual(Decimal(str(detail["cout_matiere_estime"])), Decimal("300.00"))

    def test_l_estimation_expose_les_bornes_de_la_meme_formule(self):
        donnees = self._estimer()
        self.assertEqual(Decimal(str(donnees["prix_vente_min"])), Decimal("348.15"))
        self.assertEqual(Decimal(str(donnees["prix_vente_max"])), Decimal("447.63"))
        # Decision Q4 : valeurs ramenees a l'exemplaire, en lecture seule.
        self.assertEqual(Decimal(str(donnees["prix_revient_par_exemplaire"])), Decimal("3.13"))
        self.assertEqual(Decimal(str(donnees["prix_vente_min_par_exemplaire"])), Decimal("3.48"))
        self.assertEqual(Decimal(str(donnees["prix_vente_max_par_exemplaire"])), Decimal("4.48"))

    def test_quantite_nulle_ou_absente_refusee(self):
        """Le moteur ne produit aucun montant pour une commande vide (RG27)."""
        with self.assertRaises(ValidationError):
            self.produit.calculer_prix_revient(0)
        reponse = self.client.post(
            "/api/catalogue/estimer/", {"produit": self.produit.id, "quantite": 0}, format="json"
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)


def _creer_admin():
    return Utilisateur.objects.create_user(
        username="admin-m4", password="x", role=Utilisateur.Role.ADMIN
    )


def _creer_agent():
    return Utilisateur.objects.create_user(
        username="agent-m4", password="x", role=Utilisateur.Role.AGENT_SDO
    )
