"""
Tests du module 4 — contrôle du prix de revient et analyse de rentabilité.

L'application `controle` ne comportait AUCUN test (constat de l'audit :
`apps/controle/tests.py` n'existait pas, et `marge_reelle_pourcentage` n'était
couvert nulle part). Les cas ci-dessous testent les décisions client de la
Phase B, chiffres en main :

* Q1  : marge sur PRIX DE VENTE, (PV - PR) / PV x 100 ;
* Q9  : la qualification de rentabilité porte sur la MARGE CIBLE +/- le seuil
        d'écart, la fourchette marge_min/marge_max (RG36) restant dédiée au
        prix de vente du devis ;
* Q10 : les options ne sont réparties entre aucun composant (pas de clé
        d'allocation confirmée) — le prorata ne porte que sur la part
        « composants » du prix de vente ;
* C8  : valeurs nulles et précision Oracle (aucun 0 silencieux, pas de
        dépassement de NUMBER(6, 2)).

Fixture chiffrée commune : commande de 100 exemplaires, deux composants.

    Corps        : matières 1 000.00 + opérations 100.00  = 1 100.00
    Couverture   : matières   200.00 + opérations 200.00  =   400.00
    Option « Pelliculage » (globale)                     =   500.00
    Prix de revient du devis  = 1 500.00 + 500.00        = 2 000.00
    Prix de vente retenu                                = 2 400.00
    Marge du lot = (2 400 - 2 000) / 2 400 = 16,67 %  -> dans [10 % ; 30 %]

Parts de prix de vente (prorata sur l'assiette de 1 500.00, hors option) :

    Corps      : 2 400 x 1 100 / 1 500 = 1 760.00
    Couverture : 2 400 x   400 / 1 500 =   640.00     -> somme = 2 400.00

Avec l'ancienne assiette (prix de revient du devis, options incluses), les
parts valaient 1 320.00 et 480.00, soit 1 800.00 au total : le prix de vente
n'était jamais entièrement imputé et la marge réelle était gonflée d'autant.
"""

from decimal import Decimal

from django.test import TestCase
from rest_framework.test import APIClient

from apps.catalogue.models import Composant, FamilleProduit, Produit
from apps.commandes.models import (
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    LigneDevis,
    OptionDevis,
    OrganismeClient,
)
from apps.utilisateurs.models import Utilisateur

from .models import ControlePrixRevient


class _DossierClotureAvecOptionsMixin:
    """Deux composants chiffrés, une option globale, dossier clos (RG23)."""

    _tag = "defaut"

    def _construire(self, prix_vente=Decimal("2400.00")):
        self.client = APIClient()
        self.chef = Utilisateur.objects.create_user(
            username=f"chef-{self._tag}", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.client.force_authenticate(user=self.chef)

        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(
            famille=famille, nom=f"Brochure {self._tag}",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )
        self.corps = Composant.objects.create(
            produit=self.produit, ordre=1, designation="Corps"
        )
        self.couverture = Composant.objects.create(
            produit=self.produit, ordre=2, designation="Couverture"
        )
        # Les LigneDevis sont posees directement avec leurs montants (fixture
        # chiffree deterministe) : le devis n'est pas passe par
        # generer_lignes_devis(), ce qui permet de tester le controle sur des
        # valeurs exactes connues d'avance.
        organisme = OrganismeClient.objects.create(
            nom=f"Client {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=100)
        self.devis = Devis.objects.create(
            commande=self.commande, produit_catalogue=self.produit,
            prix_revient=Decimal("0.00"), prix_vente=prix_vente,
        )
        LigneDevis.objects.create(
            devis=self.devis, composant=self.corps,
            cout_matiere_estime=Decimal("1000.00"), cout_operation_estime=Decimal("100.00"),
        )
        LigneDevis.objects.create(
            devis=self.devis, composant=self.couverture,
            cout_matiere_estime=Decimal("200.00"), cout_operation_estime=Decimal("200.00"),
        )
        OptionDevis.objects.create(
            devis=self.devis, libelle="Pelliculage", surcout_matiere=Decimal("500.00")
        )
        self.devis.recalculer_et_sauvegarder_prix_revient()
        self.assertEqual(self.devis.prix_revient, Decimal("2000.00"))

        # RG17 (Module 12) : l'ecriture d'un controle est bornee a l'atelier du
        # Chef ; le Chef de la fixture doit donc etre rattache a cet atelier.
        self.atelier = Atelier.objects.create(
            nom=Atelier.Nom.SPA, chef_atelier=self.chef
        )
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande, atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )

    def _creer_controle(self, composant, matieres, machine=Decimal("0.00"), **extra):
        donnees = {
            "dossier": self.dossier.id,
            "composant": composant.id if composant else None,
            "cout_matieres_reel": str(matieres),
            "cout_temps_machine_reel": str(machine),
        }
        donnees.update(extra)
        return self.client.post("/api/controles/", donnees, format="json")


class ProrataSansOptionsApiTests(_DossierClotureAvecOptionsMixin, TestCase):
    """
    Q10 + constat C7 : la part de prix de vente imputée à un composant se
    calcule sur l'assiette des composants, options exclues.
    """

    _tag = "prorata"

    def setUp(self):
        self._construire()

    def test_la_part_ne_dilue_plus_les_options(self):
        reponse = self._creer_controle(self.corps, Decimal("1600.00"))
        self.assertEqual(reponse.status_code, 201, reponse.data)
        # 2 400 x 1 100 / 1 500 = 1 760.00 (et non 2 400 x 1 100 / 2 000 = 1 320.00)
        self.assertEqual(Decimal(str(reponse.data["prix_vente_impute"])), Decimal("1760.00"))
        self.assertEqual(reponse.data["marge_reelle"], "160.00")
        # (1 760 - 1 600) / 1 760 x 100 = 9.0909... -> marge SUR le prix de vente (Q1)
        self.assertEqual(reponse.data["marge_reelle_pourcentage"], "9.09")

    def test_la_somme_des_parts_vaut_le_prix_de_vente_du_lot(self):
        """Invariant de la répartition : les parts couvrent exactement le PV."""
        corps = self._creer_controle(self.corps, Decimal("1600.00"))
        couverture = self._creer_controle(self.couverture, Decimal("616.00"))
        self.assertEqual(corps.status_code, 201, corps.data)
        self.assertEqual(couverture.status_code, 201, couverture.data)

        part_corps = Decimal(str(corps.data["prix_vente_impute"]))
        part_couverture = Decimal(str(couverture.data["prix_vente_impute"]))
        self.assertEqual(part_corps, Decimal("1760.00"))
        self.assertEqual(part_couverture, Decimal("640.00"))
        self.assertEqual(part_corps + part_couverture, self.devis.prix_vente)

    def test_loption_reste_traitee_au_niveau_global(self):
        """
        Q10 : l'option n'est imputée à aucun composant. La somme des
        prévisionnels comparés vaut 1 500.00, pas le prix de revient du devis
        (2 000.00) : le surcoût global n'est réparti sur personne.
        """
        reponse = self._creer_controle(self.corps, Decimal("1600.00"))
        self.assertEqual(Decimal(str(reponse.data["cout_estime_comparaison"])), Decimal("1100.00"))
        self.assertEqual(Decimal(str(reponse.data["prix_revient_estime"])), Decimal("2000.00"))

    def test_marge_reelle_arrondie_au_centieme(self):
        """C8 : le pourcentage est quantifié, pas stocké brut (NUMBER(6,2))."""
        reponse = self._creer_controle(self.corps, Decimal("1600.00"))
        self.assertEqual(reponse.data["marge_reelle_pourcentage"], "9.09")
        controle = ControlePrixRevient.objects.get(pk=reponse.data["id"])
        self.assertEqual(controle.marge_reelle_pourcentage.as_tuple().exponent, -2)


class QualificationMargeCibleApiTests(_DossierClotureAvecOptionsMixin, TestCase):
    """
    Constat C7 + décision Q9 : `resultat` et `ecart_significatif` se lisent
    contre la marge CIBLE (20 %) +/- SEUIL_ECART_SIGNIFICATIF (5 points), et
    non contre la fourchette RG36 du produit (10 % - 30 %).
    """

    _tag = "cible"

    def setUp(self):
        self._construire()

    def _marge_pour(self, pourcentage):
        """Coût réel qui donne exactement `pourcentage` de marge sur 1 760.00."""
        return (Decimal("1760.00") * (1 - Decimal(pourcentage) / Decimal("100"))).quantize(
            Decimal("0.01")
        )

    def test_dans_la_norme_a_la_cible(self):
        reponse = self._creer_controle(self.corps, self._marge_pour("20"))
        self.assertEqual(reponse.data["resultat"], ControlePrixRevient.Resultat.DANS_LA_NORME)
        self.assertFalse(reponse.data["ecart_significatif"])

    def test_bornes_de_tolerance_incluses(self):
        """15 % et 25 % sont à exactement 5 points de la cible : non significatif."""
        for pourcentage in ("15", "25"):
            with self.subTest(marge=pourcentage):
                reponse = self._creer_controle(self.corps, self._marge_pour(pourcentage))
                self.assertEqual(
                    reponse.data["resultat"], ControlePrixRevient.Resultat.DANS_LA_NORME
                )
                self.assertFalse(reponse.data["ecart_significatif"])
                # RG23 : une seule fiche par dossier et composant — on remet a
                # blanc entre les deux bornes pour ne pas heurter la contrainte.
                ControlePrixRevient.objects.filter(dossier=self.dossier).delete()

    def test_sous_la_cible_alors_que_la_fourchette_rg36_est_respectee(self):
        """
        Discriminant Q9 : 12 % de marge est DANS la fourchette produit
        (10 % - 30 %) mais 8 points SOUS la cible. L'ancien code qualifiait
        « dans la norme » ; la fiche doit désormais signaler le déficit de
        rentabilité, tout en exposant une bande RG36 conforme.
        """
        reponse = self._creer_controle(self.corps, self._marge_pour("12"))
        self.assertEqual(reponse.data["resultat"], ControlePrixRevient.Resultat.SOUS_MARGE)
        self.assertTrue(reponse.data["ecart_significatif"])
        self.assertTrue(reponse.data["bande_marge_rg36"]["dans_bande"])

    def test_sur_la_cible_alors_que_la_fourchette_rg36_est_respectee(self):
        """28 % reste dans la fourchette (<= 30 %) mais dépasse cible + 5."""
        reponse = self._creer_controle(self.corps, self._marge_pour("28"))
        self.assertEqual(reponse.data["resultat"], ControlePrixRevient.Resultat.SUR_MARGE)
        self.assertTrue(reponse.data["ecart_significatif"])

    def test_la_cible_est_modifiable_et_non_la_fourchette(self):
        """La fiche qui fixe une autre cible change sa propre qualification."""
        reponse = self._creer_controle(
            self.corps, self._marge_pour("12"), marge_cible_pourcentage="10"
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["resultat"], ControlePrixRevient.Resultat.DANS_LA_NORME)

    def test_cible_inferieure_a_cent_porcent_seule_contrainte(self):
        """
        Q6 transposé à la cible : 100 % est techniquement impossible (aucun
        prix de vente ne donne 100 % de marge sur le prix de vente). Aucune
        autre valeur n'est refusée, les négatives restent loisible au métier.
        """
        reponse = self._creer_controle(
            self.corps, Decimal("1000.00"), marge_cible_pourcentage="100"
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("marge_cible_pourcentage", reponse.data)

    def test_seuil_expose_en_lecture_seule(self):
        reponse = self._creer_controle(self.corps, self._marge_pour("20"))
        self.assertEqual(
            Decimal(str(reponse.data["seuil_ecart_significatif"])),
            ControlePrixRevient.SEUIL_ECART_SIGNIFICATIF,
        )


class BandesRG36EnLectureSeuleApiTests(_DossierClotureAvecOptionsMixin, TestCase):
    """
    Q9 et « aucune modification irréversible des devis historiques » : la
    bande RG36 d'un devis déjà engagé est exposée, mais jamais corrigée.
    """

    _tag = "bande"

    def setUp(self):
        # Prix de vente volontairement sous la bande (2 000.00 < 2 222.22) :
        # impossible par l'API depuis le module 4, donc posé en base pour
        # figurer un devis historique déjà validé.
        self._construire(prix_vente=Decimal("2000.00"))

    def test_bande_exposee_et_hors_bande_signalee(self):
        reponse = self._creer_controle(self.corps, Decimal("1600.00"))
        self.assertEqual(reponse.status_code, 201, reponse.data)
        bande = reponse.data["bande_marge_rg36"]
        self.assertEqual(Decimal(str(bande["borne_min"])), Decimal("2222.22"))
        self.assertEqual(Decimal(str(bande["borne_max"])), Decimal("2857.15"))
        self.assertFalse(bande["dans_bande"])

    def test_le_controle_ne_modifier_rien_au_devis(self):
        prix_revient_avant = self.devis.prix_revient
        prix_vente_avant = self.devis.prix_vente
        self._creer_controle(self.corps, Decimal("1600.00"))
        self.devis.refresh_from_db()
        self.assertEqual(self.devis.prix_revient, prix_revient_avant)
        self.assertEqual(self.devis.prix_vente, prix_vente_avant)


class ValeursNullesEtPrecisionApiTests(_DossierClotureAvecOptionsMixin, TestCase):
    """
    Constat C8 : des données manquantes ne doivent plus produire une marge de
    0 % silencieusement qualifiée « à l'équilibre », et un pourcentage hors de
    la plage Oracle doit être refusé au lieu de déclencher ORA-01438.
    """

    _tag = "nulles"

    def setUp(self):
        self._construire()

    def test_assiette_nulle_refusee_plutot_que_zero(self):
        """Devis historique au chiffrage nul : aucune répartition possible."""
        for ligne in LigneDevis.objects.filter(devis=self.devis):
            ligne.cout_matiere_estime = Decimal("0.00")
            ligne.cout_operation_estime = Decimal("0.00")
            ligne.save()
        reponse = self._creer_controle(self.corps, Decimal("500.00"))
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("composant", reponse.data)
        self.assertEqual(ControlePrixRevient.objects.count(), 0)

    def test_sans_prix_de_vente_la_fiche_globale_est_refusee(self):
        """Hors catalogue, prix de vente nul : la marge n'a pas d'assiette."""
        organisme = OrganismeClient.objects.create(
            nom=f"Hors bande {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=10)
        devis = Devis.objects.create(
            commande=commande, prix_revient=Decimal("500.00"), prix_vente=Decimal("0.00")
        )
        dossier = DossierFabrication.objects.create(
            commande=commande, atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        reponse = self.client.post(
            "/api/controles/",
            {
                "dossier": dossier.id,
                "cout_matieres_reel": "400.00",
                "cout_temps_machine_reel": "0.00",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("dossier", reponse.data)

    def test_marge_hors_plage_stockable_refusee(self):
        """
        (10.00 - 1 000 000.00) / 10.00 x 100 = -9 999 900 % : NUMBER(6, 2)
        refuserait l'écriture en base. Le refus vient avant, avec un message.
        """
        organisme = OrganismeClient.objects.create(
            nom=f"Extreme {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=1)
        Devis.objects.create(
            commande=commande, prix_revient=Decimal("10.00"), prix_vente=Decimal("10.00")
        )
        dossier = DossierFabrication.objects.create(
            commande=commande, atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        reponse = self.client.post(
            "/api/controles/",
            {
                "dossier": dossier.id,
                "cout_matieres_reel": "1000000.00",
                "cout_temps_machine_reel": "0.00",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("cout_matieres_reel", reponse.data)

    def test_marge_extreme_but_stockable_acceptee(self):
        """-9 900.00 % tient dans la colonne : la fiche est bien créée."""
        organisme = OrganismeClient.objects.create(
            nom=f"Limite {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=1)
        Devis.objects.create(
            commande=commande, prix_revient=Decimal("10.00"), prix_vente=Decimal("10.00")
        )
        dossier = DossierFabrication.objects.create(
            commande=commande, atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        reponse = self.client.post(
            "/api/controles/",
            {
                "dossier": dossier.id,
                "cout_matieres_reel": "1000.00",
                "cout_temps_machine_reel": "0.00",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(reponse.data["marge_reelle_pourcentage"], "-9900.00")
