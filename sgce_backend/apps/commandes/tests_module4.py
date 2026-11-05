"""
Tests du module 4 (Phase B) — devis : bande de marge RG36 à la validation,
avertissement du brouillon, snapshots RG39, unité et valeurs par exemplaire.

Décisions client couvertes :

* Q2 : le contrôle RG36 est obligatoire au passage du devis à l'état validé —
       un devis hors bande ne devient pas validé, et ne génère aucun dossier ;
* Q3 : un brouillon peut rester hors bande pendant les ajustements, à condition
       que l'écart soit visible (`avertissement_marge`, lecture seule) ;
* Q4 : prix de revient du lot, prix de revient par exemplaire et bornes
       unitaires exposés en lecture dès que la quantité est connue ;
* Q5 : la tête de ligne se recalcule depuis les détails RG39 snapshotés, sans
       relire les coûts catalogue courants ; les snapshots existants sont
       préservés ;
* C4 : estimation préalable, création et recalcul appliquent la même
       arithmétique et la même politique d'arrondi ;
* C9 : l'unité du détail RG39 est celle de l'article.

Fixture chiffrée commune — commande de 100 exemplaires :

    matière    : 1.000/ex × 100 = 100.000 ramettes × 3.00 Ar   = 300.00
    2 opérations à 0.10 min/ex sur un poste à 40.00 Ar/h :
                 10.00 min × 40/60 = 6.6666... -> 6.67  x 2     =  13.34
    prix de revient                                            = 313.34
    bande RG36 (10 % / 30 %, marge SUR le prix de vente) :
                 313.34 / 0.90 = 348.1555… -> 348.15 (plancher)
                 313.34 / 0.70 = 447.6285… -> 447.63 (plafond)
    prix de vente retenu 400.00 -> marge (400-313.34)/400 = 21.66 %

Le total d'opérations vaut 13.34 et non 13.33 : l'arrondi est appliqué une
seule fois, sur la ligne élémentaire (20/60 × 40 = 13.3333 → 13.33 aurait été
un second arrondi, et c'est exactement la divergence que les deux chemins de
calcul de l'audit Phase A produisaient).
"""

from decimal import Decimal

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
from apps.utilisateurs.models import Utilisateur

from .models import (
    Article,
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    LigneMatiereDevis,
    LigneOperationDevis,
    OrganismeClient,
)


class _ChiffragePhaseBMixin:
    """Nomenclature déterministe décrite dans l'en-tête du module."""

    _tag = "defaut"
    PRIX_REVIENT = Decimal("313.34")
    BORNE_MIN = Decimal("348.15")
    BORNE_MAX = Decimal("447.63")

    def _construire(self, prix_vente="400.00"):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username=f"agent-{self._tag}", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.magasinier = Utilisateur.objects.create_user(
            username=f"mag-{self._tag}", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.client.force_authenticate(user=self.agent)

        self.article = Article.objects.create(
            designation=f"Papier {self._tag}", cout_unitaire=Decimal("3.00"),
            unite="ramette", quantite_stock=Decimal("10000.00"),
        )
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        self.produit = Produit.objects.create(
            famille=famille, nom=f"Brochure {self._tag}",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )
        self.composant = Composant.objects.create(
            produit=self.produit, ordre=1, designation="Corps"
        )
        LigneMatierePremiere.objects.create(
            composant=self.composant, article=self.article, quantite_unitaire=Decimal("1.000")
        )
        self.poste = PosteDeCharge.objects.create(
            nom=f"Presse {self._tag}", cout_horaire=Decimal("40.00")
        )
        LigneOperation.objects.create(
            composant=self.composant, poste=self.poste,
            libelle="Impression recto", temps_unitaire=Decimal("0.10"),
        )
        LigneOperation.objects.create(
            composant=self.composant, poste=self.poste,
            libelle="Impression verso", temps_unitaire=Decimal("0.10"),
        )
        # RG8 : la validation affecte le dossier à un atelier existant.
        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPA)

        organisme = OrganismeClient.objects.create(
            nom=f"Client {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=100)

        reponse = self.client.post(
            "/api/devis/",
            {
                "commande": self.commande.id,
                "produit_catalogue": self.produit.id,
                "prix_vente": prix_vente,
                "duree_production": 2,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.devis_id = reponse.data["id"]
        self.devis = Devis.objects.get(pk=self.devis_id)

    def _estimation(self, quantite=100):
        reponse = self.client.post(
            "/api/catalogue/estimer/",
            {"produit": self.produit.id, "quantite": quantite},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        return reponse.data

    def _devis(self):
        reponse = self.client.get(f"/api/devis/{self.devis_id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        return reponse.data

    def _dec(self, valeur):
        return None if valeur is None else Decimal(str(valeur))


class CheminCalculUniqueApiTests(_ChiffragePhaseBMixin, TestCase):
    """
    C4 : estimation préalable, création et recalcul partagent une seule
    arithmétique — le montant annoncé est le montant stocké, centime par centime.
    """

    _tag = "calcul"

    def setUp(self):
        self._construire()

    def test_le_devis_stocke_le_montant_annonce(self):
        estimation = self._estimation()
        devis = self._devis()
        self.assertEqual(self._dec(estimation["prix_revient_catalogue"]), self.PRIX_REVIENT)
        self.assertEqual(self._dec(devis["prix_revient"]), self.PRIX_REVIENT)
        self.assertEqual(
            self._dec(devis["prix_revient"]),
            self._dec(estimation["prix_revient_catalogue"]),
        )

    def test_les_bornes_de_l_estimation_sont_celles_du_devis(self):
        estimation = self._estimation()
        devis = self._devis()
        for champ in ("prix_vente_min", "prix_vente_max"):
            with self.subTest(champ=champ):
                self.assertEqual(self._dec(devis[champ]), self._dec(estimation[champ]))
        self.assertEqual(self._dec(devis["prix_vente_min"]), self.BORNE_MIN)
        self.assertEqual(self._dec(devis["prix_vente_max"]), self.BORNE_MAX)

    def test_tete_de_ligne_egale_somme_de_son_detail_rg39(self):
        """
        Invariant de la politique d'arrondi unique : rien n'est arrondi une
        seconde fois au niveau agrégé.
        """
        devis = self._devis()
        ligne = self.devis.lignes_devis.get()
        matieres = [d for d in devis["lignes_matiere_detail"] if d["ligne_devis"] == ligne.id]
        operations = [d for d in devis["lignes_operation_detail"] if d["ligne_devis"] == ligne.id]

        self.assertEqual(
            sum((self._dec(d["cout_estime"]) for d in matieres), Decimal("0")),
            self._dec(devis["lignes_devis"][0]["cout_matiere_estime"]),
        )
        # 6.67 + 6.67 = 13.34 (et non 13.33, résultat d'un arrondi sur l'agrégat)
        self.assertEqual(
            sum((self._dec(d["cout_estime"]) for d in operations), Decimal("0")),
            Decimal("13.34"),
        )
        self.assertEqual(
            self._dec(devis["lignes_devis"][0]["cout_operation_estime"]), Decimal("13.34")
        )

    def test_prix_de_revient_egale_somme_des_tetes_plus_options(self):
        """Aucune option : le prix de revient du devis est la somme des têtes."""
        total_tetes = sum(
            (ligne.cout_total_estime for ligne in self.devis.lignes_devis.all()), Decimal("0")
        )
        self.assertEqual(total_tetes, self.devis.prix_revient)
        self.assertEqual(self.devis.options.count(), 0)


class ValidationBloqueeHorsBandeApiTests(_ChiffragePhaseBMixin, TestCase):
    """
    Q2 + Q3 : une option qui sort le devis de la bande ne bloque pas le
    brouillon, mais bloque la validation — et le refus vient du serveur.
    """

    _tag = "validation"

    def setUp(self):
        self._construire()

    def _ajouter_option(self, surcout="200.00"):
        return self.client.post(
            "/api/options-devis/",
            {"devis": self.devis_id, "libelle": "Pelliculage", "surcout_matiere": surcout},
            format="json",
        )

    def test_option_deplace_le_prix_hors_bande_sans_bloquer_le_brouillon(self):
        reponse = self._ajouter_option()
        self.assertEqual(reponse.status_code, 201, reponse.data)

        self.devis.refresh_from_db()
        self.assertEqual(self.devis.prix_revient, Decimal("513.34"))
        devis = self._devis()
        self.assertFalse(devis["valide"])
        self.assertEqual(self._dec(devis["prix_vente_min"]), Decimal("570.37"))
        # L'avertissement porte l'écart chiffré, pas un message générique.
        self.assertIn("570.37", devis["avertissement_marge"])
        self.assertIn("RG36", devis["avertissement_marge"])

    def test_validation_refusee_tant_que_le_prix_n_est_pas_dans_la_bande(self):
        self._ajouter_option()
        reponse = self.client.patch(
            f"/api/devis/{self.devis_id}/", {"valide": True}, format="json"
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("prix_vente", reponse.data)

        self.devis.refresh_from_db()
        self.assertFalse(self.devis.valide)
        # Pas d'effet de bord : la commande n'est pas validée, aucun dossier
        # de fabrication n'est ouvert (RG4/RG5), la reservation n'a pas eu lieu.
        self.assertFalse(
            DossierFabrication.objects.filter(commande=self.commande).exists()
        )
        self.assertNotEqual(self.commande.statut, Commande.Statut.VALIDEE)

    def test_validation_acceptee_des_que_le_prix_rentre_dans_la_bande(self):
        """
        Le réalignement est possible en une seule écriture : le contrôle porte
        sur le prix transmis, puis la validation s'accomplit (non-régression du
        module 3 : dossier + étapes + réservation).
        """
        self._ajouter_option()
        reponse = self.client.patch(
            f"/api/devis/{self.devis_id}/",
            {"prix_vente": "600.00", "valide": True},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)

        self.devis.refresh_from_db()
        self.assertTrue(self.devis.valide)
        self.assertEqual(self.devis.prix_vente, Decimal("600.00"))
        # Decision Q3 : la bande n'est plus commentee une fois le devis engage
        # (RG16) — plus aucun recalcul, plus aucun avertissement.
        self.assertIsNone(reponse.data["avertissement_marge"])
        self.assertTrue(DossierFabrication.objects.filter(commande=self.commande).exists())


class AvertissementBrouillonApiTests(_ChiffragePhaseBMixin, TestCase):
    """Q3 : l'avertissement apparaît, disparaît, et ne refuse jamais une saisie."""

    _tag = "avertissement"

    def setUp(self):
        self._construire()

    def test_brouillon_dans_bande_sans_avertissement(self):
        devis = self._devis()
        self.assertIsNone(devis["avertissement_marge"])

    def test_retouche_d_une_ligne_matiere_deplace_le_prix_hors_bande(self):
        """
        Ajuster le chiffrage est licite : le devis n'est pas bloqué, seul
        l'écart est signalé. 100.000 -> 200.000 ramettes : 600.00 + 13.34.
        """
        ligne = LigneMatiereDevis.objects.get(ligne_devis__devis_id=self.devis_id)
        reponse = self.client.patch(
            f"/api/lignes-matiere-devis/{ligne.id}/",
            {"quantite_estimee": "200.000"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)

        devis = self._devis()
        self.assertEqual(self._dec(devis["prix_revient"]), Decimal("613.34"))
        self.assertEqual(self._dec(devis["prix_vente_min"]), Decimal("681.48"))
        self.assertIn("681.48", devis["avertissement_marge"])
        self.assertFalse(devis["valide"])

    def test_l_avertissement_disparait_quand_le_prix_est_realigne(self):
        ligne = LigneMatiereDevis.objects.get(ligne_devis__devis_id=self.devis_id)
        self.client.patch(
            f"/api/lignes-matiere-devis/{ligne.id}/",
            {"quantite_estimee": "200.000"},
            format="json",
        )
        self.assertIsNotNone(self._devis()["avertissement_marge"])

        reponse = self.client.patch(
            f"/api/devis/{self.devis_id}/", {"prix_vente": "700.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertIsNone(reponse.data["avertissement_marge"])

    def test_la_saisie_directe_d_un_prix_hors_bande_refusee(self):
        """
        Un prix saisi reste une décision de l'Agent SDO : il ne peut pas sortir
        de la bande (décision Q2, déjà en vigueur à la création).
        """
        reponse = self.client.patch(
            f"/api/devis/{self.devis_id}/", {"prix_vente": "300.00"}, format="json"
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("prix_vente", reponse.data)


class SnapshotsRG39ConservesApresCatalogueApiTests(_ChiffragePhaseBMixin, TestCase):
    """
    Q5 : une retouche de ligne ne relit pas les coûts catalogue courants. Le
    snapshot RG39 reste la source de la tête de ligne, donc du devis.
    """

    _tag = "snapshots"

    def setUp(self):
        self._construire()

    def _modifier_cout_article(self):
        self.client.force_authenticate(user=self.magasinier)
        reponse = self.client.patch(
            f"/api/articles/{self.article.id}/",
            {"cout_unitaire": "500.00", "justification": "Révision RG37 constatée au contrôle"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.client.force_authenticate(user=self.agent)

    def test_la_revision_du_catalogue_ne_recalcule_pas_le_devis(self):
        self._modifier_cout_article()
        self.devis.refresh_from_db()
        self.assertEqual(self.devis.prix_revient, self.PRIX_REVIENT)

        devis = self._devis()
        self.assertTrue(devis["indicateur_catalogue"]["a_reviser"])

    def test_la_ligne_non_touchee_garde_son_snapshot(self):
        """
        Le point exact de la décision Q5 : retoucher une ligne d'opération ne
        doit pas re-évaluer la ligne matière au nouveau prix du catalogue
        (300.00 -> 50 000.00 si le coût courant était relu).
        """
        self._modifier_cout_article()
        ligne = LigneOperationDevis.objects.filter(
            ligne_devis__devis_id=self.devis_id
        ).first()
        reponse = self.client.patch(
            f"/api/lignes-operation-devis/{ligne.id}/",
            {"temps_estime": "20.00"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(self._dec(reponse.data["cout_estime"]), Decimal("13.33"))

        snapshot_matiere = LigneMatiereDevis.objects.get(ligne_devis__devis_id=self.devis_id)
        self.assertEqual(snapshot_matiere.cout_estime, Decimal("300.00"))

        self.devis.refresh_from_db()
        ligne_devis = self.devis.lignes_devis.get()
        self.assertEqual(ligne_devis.cout_matiere_estime, Decimal("300.00"))
        self.assertEqual(ligne_devis.cout_operation_estime, Decimal("20.00"))
        self.assertEqual(self.devis.prix_revient, Decimal("320.00"))

    def test_la_tete_reste_la_somme_des_snapshots_apres_retouche(self):
        """Invariant C3 conservé quelle que soit la ligne modifiée."""
        ligne = LigneOperationDevis.objects.filter(
            ligne_devis__devis_id=self.devis_id
        ).first()
        self.client.patch(
            f"/api/lignes-operation-devis/{ligne.id}/", {"temps_estime": "20.00"}, format="json"
        )

        ligne_devis = self.devis.lignes_devis.get()
        self.assertEqual(
            ligne_devis.cout_operation_estime,
            sum(
                (x.cout_estime for x in ligne_devis.lignes_operation.all()), Decimal("0")
            ),
        )
        self.assertEqual(
            ligne_devis.cout_matiere_estime,
            sum((x.cout_estime for x in ligne_devis.lignes_matiere.all()), Decimal("0")),
        )
        self.devis.refresh_from_db()
        self.assertEqual(
            self.devis.prix_revient,
            sum((x.cout_total_estime for x in self.devis.lignes_devis.all()), Decimal("0")),
        )


class UniteEtValeursParExemplaireApiTests(_ChiffragePhaseBMixin, TestCase):
    """C9 + Q4 : unité snapshotée, prix ramenés à l'exemplaire en lecture seule."""

    _tag = "exemplaire"

    def setUp(self):
        self._construire()

    def test_l_unite_du_detail_vient_de_l_article(self):
        """
        Constat C9 : `getattr(ligne_matiere, 'unite', ...)` laissait
        systématiquement l'unité vide, la nomenclature catalogue ne portant pas
        ce champ. L'unité est donc reprise de l'article référencé.
        """
        snapshot = LigneMatiereDevis.objects.get(ligne_devis__devis_id=self.devis_id)
        self.assertEqual(snapshot.unite, "ramette")
        self.assertEqual(self._devis()["lignes_matiere_detail"][0]["unite"], "ramette")

    def test_le_lot_et_l_exemplaire_sont_exposes(self):
        devis = self._devis()
        self.assertEqual(self._dec(devis["prix_revient"]), Decimal("313.34"))
        self.assertEqual(self._dec(devis["prix_revient_par_exemplaire"]), Decimal("3.13"))
        self.assertEqual(self._dec(devis["prix_vente_par_exemplaire"]), Decimal("4.00"))
        self.assertEqual(self._dec(devis["prix_vente_min_par_exemplaire"]), Decimal("3.48"))
        self.assertEqual(self._dec(devis["prix_vente_max_par_exemplaire"]), Decimal("4.48"))

    def test_aucun_prix_unitaire_sans_quantite_exploitable(self):
        """
        C8 : une quantité absente ou nulle ne produit aucun prix unitaire
        (division impossible) — la valeur reste None plutôt que 0.00 affiché.
        """
        organisme = OrganismeClient.objects.create(
            nom="Commande sans quantite", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=0)
        devis = Devis.objects.create(
            commande=commande, prix_revient=Decimal("313.34"), prix_vente=Decimal("400.00")
        )
        self.assertIsNone(devis.prix_revient_par_exemplaire())
        self.assertIsNone(
            devis.bornes_prix_vente_par_exemplaire()[0]
        )

        reponse = self.client.get(f"/api/devis/{devis.id}/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertIsNone(reponse.data["prix_revient_par_exemplaire"])
        self.assertIsNone(reponse.data["prix_vente_par_exemplaire"])
