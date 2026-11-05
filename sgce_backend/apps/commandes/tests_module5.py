"""
Tests du module 5 (Phase B) — intégrité des réservations et des libérations.

Deux défauts critiques de l'audit Phase A sont visés ici :

* S1 — la couverture d'un dossier se calculait « réservations − sorties », en
       ignorant les LIBERATION : un dossier dont la réservation avait déjà été
       rendue au magasin restait « couvert ». La sortie suivante retranchait une
       seconde fois la même réservation de Article.quantite_reservee (mise à
       jour par F(), donc sans validator) : le compteur passait en négatif, le
       stock disponible se retrouvait gonflé, et un dossier pouvait consommer la
       réservation d'un autre ;
* S2 — une libération n'était bornée que par la réservation GLOBALE de
       l'article, et le serializer autorisait une libération « sans dossier » :
       sur un article réservé 40 + 40 par deux dossiers, on pouvait libérer 80
       et débloquer la matière d'un dossier qui ignorait tout de l'annulation.

Décisions appliquées (spécification Phase B, §4) :

    4.1  couverte = réservations du dossier − sorties du dossier − libérations
         du dossier, calculé POUR LE DOSSIER et non sur l'article ;
    4.2  dossier obligatoire pour RESERVATION, SORTIE et LIBERATION (ENTREE
         inchangée : aucune règle existante ne l'assortit d'un dossier) ;
    4.3  réservation bornée par le disponible, mécanisme transactionnel et
         select_for_update conservés ;
    4.4  une sortie ne peut pas dépasser la couverture propre du dossier ;
    4.5  une libération est strictement limitée au solde réservé par ce dossier ;
    4.6  les mouvements historiques sans dossier ne sont ni rattachés ni supprimés.

Fixture chiffrée commune : article « Papier Phase B » à 1000 ramettes, seuil de
sécurité à 0 (aucun bruit dans les compteurs), deux dossiers D1 et D2 qui
consomment le même article.
"""

from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import TestCase
from rest_framework.test import APIClient

from apps.utilisateurs.models import Utilisateur

from .models import (
    Article,
    Atelier,
    Commande,
    DossierFabrication,
    MouvementStock,
    OrganismeClient,
)

RESERVATION = MouvementStock.TypeMouvement.RESERVATION
SORTIE = MouvementStock.TypeMouvement.SORTIE
LIBERATION = MouvementStock.TypeMouvement.LIBERATION
ENTREE = MouvementStock.TypeMouvement.ENTREE

D = Decimal


class _StockPhaseBMixin:
    """Article de 1000 ramettes et deux dossiers de fabrication distincts."""

    _tag = "p5"

    def _construire(self):
        self.magasinier = Utilisateur.objects.create_user(
            username=f"mag-{self._tag}", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.chef = Utilisateur.objects.create_user(
            username=f"chef-{self._tag}", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.api = APIClient()
        self.api.force_authenticate(user=self.magasinier)

        self.atelier = Atelier.objects.create(
            nom=Atelier.Nom.SPA, chef_atelier=self.chef
        )
        organisme = OrganismeClient.objects.create(
            nom=f"Ministère {self._tag}",
            type=OrganismeClient.TypeOrganisme.MINISTERE,
        )
        self.d1 = self._nouveau_dossier(organisme)
        self.d2 = self._nouveau_dossier(organisme)

        self.article = Article.objects.create(
            designation=f"Papier Phase B {self._tag}",
            unite="ramette",
            quantite_stock=D("1000.00"),
            quantite_reservee=D("0.00"),
            seuil_securite=D("0.00"),
        )

    def _nouveau_dossier(self, organisme):
        commande = Commande.objects.create(
            organisme=organisme,
            delai_contractuel="2026-12-31",
            atelier=Commande.Atelier.SPA,
        )
        return DossierFabrication.objects.create(
            commande=commande, atelier=self.atelier
        )

    def _mouvement(self, type_mouvement, quantite, dossier=None, article=None):
        return MouvementStock.objects.create(
            article=article or self.article,
            dossier=dossier,
            type_mouvement=type_mouvement,
            quantite=D(str(quantite)),
        )

    def _compteurs(self):
        self.article.refresh_from_db()
        return self.article.quantite_stock, self.article.quantite_reservee

    def _solde(self, dossier, article=None):
        return MouvementStock.quantite_couverte_par_dossier(
            (article or self.article).pk, dossier.pk
        )


class CouvertureReservationDossierTests(_StockPhaseBMixin, TestCase):
    """Décisions 4.1 et 4.3 : le solde d'un dossier et la réservation."""

    def setUp(self):
        self._construire()

    def test_reservation_valide_est_acceptee(self):
        """Scénario 1 — une réservation dans le disponible passe."""
        self._mouvement(RESERVATION, "100", dossier=self.d1)

        stock, reserve = self._compteurs()
        self.assertEqual(reserve, D("100.00"))
        # Une réservation ne consomme pas le stock physique (RG34).
        self.assertEqual(stock, D("1000.00"))
        self.assertEqual(self.article.quantite_disponible, D("900.00"))
        self.assertEqual(self._solde(self.d1), D("100.00"))

    def test_reservation_superieure_au_disponible_est_refusee(self):
        """Scénario 2 — on ne réserve que ce qui est disponible (RG11)."""
        with self.assertRaises(ValidationError):
            self._mouvement(RESERVATION, "1000.01", dossier=self.d1)

        self.assertEqual(self._compteurs(), (D("1000.00"), D("0.00")))

    def test_reservation_ne_tient_compte_que_du_disponible_restant(self):
        """Le deuxième dossier ne voit que ce que le premier a laissé libre."""
        self._mouvement(RESERVATION, "600", dossier=self.d1)
        self._mouvement(RESERVATION, "400", dossier=self.d2)

        with self.assertRaises(ValidationError):
            self._mouvement(RESERVATION, "1", dossier=self._nouveau_dossier(
                self.d1.commande.organisme
            ))

    def test_reecriture_d_un_mouvement_enregistre_diverge_du_compteur(self):
        """Caractérisation du constat S5, hors périmètre de cette Phase B.

        save() n'applique les compteurs qu'à la création : réécrire une ligne
        déjà enregistrée ne rejoue donc aucun effet sur le stock (partie
        préservée ci-dessous). Mais la couverture du dossier se relit au
        journal : elle suit la valeur réécrite, et journal et compteur cessent
        de correspondre. L'API ne permet pas cette écriture
        (MouvementStockSerializer refuse toute instance existante) : elle
        n'est reachable que par l'admin Django ou l'ORM direct.

        Si l'immuabilité de la trace est décidée plus tard, ce test devra être
        inversé — c'est le signal voulu.
        """
        mouvement = self._mouvement(RESERVATION, "40", dossier=self.d1)
        avant = self._compteurs()

        mouvement.quantite = D("999.00")
        mouvement.save()

        self.assertEqual(self._compteurs(), avant)
        self.assertEqual(self._solde(self.d1), D("999.00"))

    def test_mouvement_ne_peut_pas_etre_supprime(self):
        mouvement = self._mouvement(RESERVATION, "40", dossier=self.d1)
        with self.assertRaises(ValidationError):
            mouvement.delete()


class DossierObligatoireTests(_StockPhaseBMixin, TestCase):
    """Décision 4.2 — dossier exigé pour RESERVATION, SORTIE, LIBERATION."""

    def setUp(self):
        self._construire()

    def test_reservation_sans_dossier_est_refusee(self):
        """Scénario 3."""
        with self.assertRaises(ValidationError):
            self._mouvement(RESERVATION, "10", dossier=None)

        self.assertEqual(self._compteurs(), (D("1000.00"), D("0.00")))

    def test_sortie_sans_dossier_est_refusee(self):
        """Scénario 4."""
        with self.assertRaises(ValidationError):
            self._mouvement(SORTIE, "10", dossier=None)

        self.assertEqual(self._compteurs(), (D("1000.00"), D("0.00")))

    def test_liberation_sans_dossier_est_refusee(self):
        """Scénario 5 — le trou S2 : la libération « sans dossier »."""
        self._mouvement(RESERVATION, "40", dossier=self.d1)

        with self.assertRaises(ValidationError):
            self._mouvement(LIBERATION, "40", dossier=None)

        self.assertEqual(self._compteurs()[1], D("40.00"))

    def test_une_liberation_totale_ne_peut_plus_se_faire_au_nom_d_un_seul_dossier(self):
        """Reproduction chiffrée de S2 : 40 réservés par D1, 40 par D2.

        L'ancien code bornait une libération à Article.quantite_reservee (= 80)
        et acceptait un dossier vide : une seule écriture débloquait la matière
        des deux dossiers. Le solde libérable est désormais celui du dossier.
        """
        self._mouvement(RESERVATION, "40", dossier=self.d1)
        self._mouvement(RESERVATION, "40", dossier=self.d2)

        with self.assertRaises(ValidationError):
            self._mouvement(LIBERATION, "80", dossier=self.d1)
        self.assertEqual(self._compteurs()[1], D("80.00"))

        self._mouvement(LIBERATION, "40", dossier=self.d1)
        self.assertEqual(self._compteurs()[1], D("40.00"))
        # La réservation de D2 est intacte.
        self.assertEqual(self._solde(self.d2), D("40.00"))

    def test_entree_reste_autorisee_sans_dossier(self):
        """4.2 ne s'étend pas aux ENTRÉES : aucun texte ne l'exige."""
        self._mouvement(ENTREE, "50", dossier=None)

        self.assertEqual(self._compteurs(), (D("1050.00"), D("0.00")))


class LiberationParDossierTests(_StockPhaseBMixin, TestCase):
    """Décision 4.5 — une libération bornée au solde propre du dossier."""

    def setUp(self):
        self._construire()

    def test_liberation_superieure_au_solde_du_dossier_est_refusee(self):
        """Scénario 6."""
        self._mouvement(RESERVATION, "30", dossier=self.d1)

        with self.assertRaises(ValidationError):
            self._mouvement(LIBERATION, "30.01", dossier=self.d1)

        self.assertEqual(self._compteurs()[1], D("30.00"))

    def test_liberation_partielle_puis_solde_restant(self):
        self._mouvement(RESERVATION, "100", dossier=self.d1)
        self._mouvement(LIBERATION, "40", dossier=self.d1)

        self.assertEqual(self._compteurs()[1], D("60.00"))
        self.assertEqual(self._solde(self.d1), D("60.00"))

        self._mouvement(LIBERATION, "60", dossier=self.d1)
        self.assertEqual(self._compteurs()[1], D("0.00"))
        self.assertEqual(self._solde(self.d1), D("0.00"))

    def test_liberation_du_dossier_A_nentame_pas_la_reservation_du_dossier_B(self):
        """Scénario 9 + preuve demandée avec deux dossiers sur un même article."""
        self._mouvement(RESERVATION, "40", dossier=self.d1)
        self._mouvement(RESERVATION, "40", dossier=self.d2)

        self._mouvement(LIBERATION, "40", dossier=self.d1)

        self.assertEqual(self._compteurs()[1], D("40.00"))
        self.assertEqual(self._solde(self.d1), D("0.00"))
        self.assertEqual(self._solde(self.d2), D("40.00"))
        # D2 peut toujours sortir sa propre réservation.
        self._mouvement(SORTIE, "40", dossier=self.d2)
        self.assertEqual(self._compteurs(), (D("960.00"), D("0.00")))

    def test_repetition_dune_liberation_est_refusee(self):
        """Rejeu d'écriture : le solde devenu nul ne peut plus financer."""
        self._mouvement(RESERVATION, "50", dossier=self.d1)
        self._mouvement(LIBERATION, "50", dossier=self.d1)

        with self.assertRaises(ValidationError):
            self._mouvement(LIBERATION, "50", dossier=self.d1)

        self.assertEqual(self._compteurs()[1], D("0.00"))


class CouvertureReplayTests(_StockPhaseBMixin, TestCase):
    """Décision 4.1 — les libérations antérieures pèsent dans la couverture."""

    def setUp(self):
        self._construire()

    def test_liberation_anterieure_prise_en_compte_dans_la_couverture(self):
        """Scénario 7 — reproduction chiffrée de S1.

        40 réservés par D1, 40 libérés par D1 : l'ancien calcul faisait
        « reserve − sorties » = 40, donc une sortie de 40 restait « couverte »
        et retranchait 40 de plus à Article.quantite_reservee → −40.
        """
        self._mouvement(RESERVATION, "40", dossier=self.d1)
        self._mouvement(LIBERATION, "40", dossier=self.d1)

        self.assertEqual(self._solde(self.d1), D("0.00"))
        with self.assertRaises(ValidationError):
            self._mouvement(SORTIE, "40", dossier=self.d1)

        stock, reserve = self._compteurs()
        self.assertEqual(reserve, D("0.00"))
        self.assertGreaterEqual(reserve, D("0"))
        self.assertEqual(stock, D("1000.00"))

    def test_sortie_partielle_apres_liberation_partielle(self):
        self._mouvement(RESERVATION, "100", dossier=self.d1)
        self._mouvement(LIBERATION, "60", dossier=self.d1)

        self.assertEqual(self._solde(self.d1), D("40.00"))
        with self.assertRaises(ValidationError):
            self._mouvement(SORTIE, "40.01", dossier=self.d1)

        self._mouvement(SORTIE, "40", dossier=self.d1)
        self.assertEqual(self._compteurs(), (D("960.00"), D("0.00")))
        self.assertEqual(self._solde(self.d1), D("0.00"))


class SortieParDossierTests(_StockPhaseBMixin, TestCase):
    """Décision 4.4 — une sortie se paie sur la réservation de son dossier."""

    def setUp(self):
        self._construire()

    def test_sortie_ne_peut_pas_utiliser_la_reservation_dun_autre_dossier(self):
        """Scénario 8 — D2 n'a rien réservé : il ne peut rien sortir."""
        self._mouvement(RESERVATION, "100", dossier=self.d1)
        self._compteurs()  # relire l'article : la réservation a bougé le disponible

        self.assertEqual(self._solde(self.d2), D("0.00"))
        with self.assertRaises(ValidationError):
            self._mouvement(SORTIE, "1", dossier=self.d2)

        # Le disponible de l'article était pourtant largement suffisant : seule
        # la couverture PROPRE du dossier compte désormais (décision 4.4).
        self.assertEqual(self.article.quantite_disponible, D("900.00"))
        self.assertEqual(self._compteurs(), (D("1000.00"), D("100.00")))

    def test_sortie_ne_peut_pas_depasser_la_couverture_du_dossier(self):
        self._mouvement(RESERVATION, "40", dossier=self.d1)

        with self.assertRaises(ValidationError):
            self._mouvement(SORTIE, "40.01", dossier=self.d1)

        self.assertEqual(self._compteurs(), (D("1000.00"), D("40.00")))

    def test_sortie_egale_a_la_couverture_laisse_disponible_intact(self):
        """Cohérence physique / réservée : la sortie solde les deux compteurs."""
        self._mouvement(RESERVATION, "70", dossier=self.d1)
        self._compteurs()
        avant = self.article.quantite_disponible
        self.assertEqual(avant, D("930.00"))

        self._mouvement(SORTIE, "70", dossier=self.d1)

        stock, reserve = self._compteurs()
        self.assertEqual(stock, D("930.00"))
        self.assertEqual(reserve, D("0.00"))
        # Le disponible avait été consommé par la réservation, pas par la sortie.
        self.assertEqual(self.article.quantite_disponible, avant)

    def test_sortie_successives_cumulees_sur_la_meme_reservation(self):
        self._mouvement(RESERVATION, "100", dossier=self.d1)
        self._mouvement(SORTIE, "30", dossier=self.d1)
        self._mouvement(SORTIE, "70", dossier=self.d1)

        self.assertEqual(self._solde(self.d1), D("0.00"))
        with self.assertRaises(ValidationError):
            self._mouvement(SORTIE, "0.01", dossier=self.d1)
        self.assertEqual(self._compteurs(), (D("900.00"), D("0.00")))


class NegativeJournalTests(_StockPhaseBMixin, TestCase):
    """Décisions 4.4 et 4.5 — aucune écriture négative, aucun compteur négatif."""

    def setUp(self):
        self._construire()

    def test_quantite_nulle_ou_negative_refusee(self):
        for quantite in ("0", "-10"):
            with self.subTest(quantite=quantite):
                with self.assertRaises(ValidationError):
                    self._mouvement(RESERVATION, quantite, dossier=self.d1)

    def test_compteurs_ne_deviennent_jamais_negatifs(self):
        """Scénario 12 — enchaînement complet réservation, sortie, libération."""
        self._mouvement(RESERVATION, "200", dossier=self.d1)
        self._mouvement(RESERVATION, "300", dossier=self.d2)
        self._mouvement(SORTIE, "150", dossier=self.d1)
        self._mouvement(LIBERATION, "50", dossier=self.d1)
        self._mouvement(SORTIE, "300", dossier=self.d2)

        stock, reserve = self._compteurs()
        self.assertGreaterEqual(stock, D("0"))
        self.assertGreaterEqual(reserve, D("0"))
        self.assertEqual(stock, D("550.00"))
        self.assertEqual(reserve, D("0.00"))
        self.assertEqual(self._solde(self.d1), D("0.00"))
        self.assertEqual(self._solde(self.d2), D("0.00"))

    def test_mouvement_invalide_ne_modifie_aucun_compteur(self):
        """Scénario 11 — chaque refus laisse stock et réserve intacts."""
        self._mouvement(RESERVATION, "100", dossier=self.d1)
        avant = self._compteurs()

        ecritures_interdites = (
            (SORTIE, "100.01", self.d2),      # couverture nulle pour D2
            (LIBERATION, "100.01", self.d1),  # au-delà du solde de D1
            (RESERVATION, "5000", self.d2),   # disponible insuffisant
            (SORTIE, "10", None),             # sans dossier
            (LIBERATION, "10", None),         # sans dossier
            (RESERVATION, "10", None),        # sans dossier
        )
        for type_mouvement, quantite, dossier in ecritures_interdites:
            with self.subTest(type_mouvement=type_mouvement, quantite=quantite):
                with self.assertRaises(ValidationError):
                    self._mouvement(type_mouvement, quantite, dossier=dossier)

        self.assertEqual(self._compteurs(), avant)
        self.assertEqual(MouvementStock.objects.count(), 1)


class HelperCouvertureTests(_StockPhaseBMixin, TestCase):
    """L'helper est la source unique du calcul (décisions 4.1 et 4.6)."""

    def setUp(self):
        self._construire()

    def test_helper_ne_voit_que_le_dossier_demande(self):
        self._mouvement(RESERVATION, "40", dossier=self.d1)
        self._mouvement(RESERVATION, "60", dossier=self.d2)

        self.assertEqual(self._solde(self.d1), D("40.00"))
        self.assertEqual(self._solde(self.d2), D("60.00"))
        # Un mouvement historique sans dossier ne finance aucune couverture.
        self.assertEqual(
            MouvementStock.quantite_couverte_par_dossier(self.article.pk, None), D("0.00")
        )

    def test_helper_reste_a_zero_sur_un_journal_desequilibre(self):
        """4.6 — un solde négatif ne devient jamais un droit de puiser ailleurs.

        Le journal est volontairement déséquilibré par un update de queryset
        (qui contourne save()) pour simuler une donnée historique ou une
        correction manuelle : 10 libérés alors que rien n'est réservé.
        """
        mouvement = self._mouvement(RESERVATION, "10", dossier=self.d1)
        MouvementStock.objects.filter(pk=mouvement.pk).update(
            type_mouvement=LIBERATION
        )

        self.assertEqual(self._solde(self.d1), D("0.00"))
        with self.assertRaises(ValidationError):
            self._mouvement(LIBERATION, "0.01", dossier=self.d1)
        with self.assertRaises(ValidationError):
            self._mouvement(SORTIE, "0.01", dossier=self.d1)


class MouvementStockApiTests(_StockPhaseBMixin, TestCase):
    """Même intégrité par l'API POST /api/mouvements/ (constat S9).

    L'audit Phase A notait qu'aucun test n'écrivait jamais un mouvement par
    l'interface : les garde-fous du modèle étaient vérifiés uniquement en ORM.
    """

    def setUp(self):
        self._construire()

    def _post(self, type_mouvement, quantite, dossier=None, article=None):
        payload = {
            "article": (article or self.article).pk,
            "type_mouvement": type_mouvement,
            "quantite": str(quantite),
        }
        if dossier is not None:
            payload["dossier"] = dossier.pk
        return self.api.post("/api/mouvements/", payload, format="json")

    def test_api_refuse_un_mouvement_sans_dossier(self):
        """Scénarios 3, 4 et 5 côté HTTP, avec l'erreur sur le bon champ."""
        for type_mouvement in (RESERVATION, SORTIE, LIBERATION):
            with self.subTest(type_mouvement=type_mouvement):
                reponse = self._post(type_mouvement, "10")
                self.assertEqual(reponse.status_code, 400)
                self.assertIn("dossier", reponse.data)

        self.assertEqual(MouvementStock.objects.count(), 0)
        self.assertEqual(self._compteurs(), (D("1000.00"), D("0.00")))

    def test_api_accepte_une_entree_sans_dossier(self):
        reponse = self._post(ENTREE, "50")
        self.assertEqual(reponse.status_code, 201)
        self.assertEqual(self._compteurs(), (D("1050.00"), D("0.00")))

    def test_api_reservation_puis_sortie_entierement_couverte(self):
        self.assertEqual(self._post(RESERVATION, "100", dossier=self.d1).status_code, 201)
        self.assertEqual(self._post(SORTIE, "100", dossier=self.d1).status_code, 201)

        self.assertEqual(self._compteurs(), (D("900.00"), D("0.00")))

    def test_api_refuse_une_sortie_superieure_au_solde_du_dossier(self):
        self._post(RESERVATION, "40", dossier=self.d1)

        reponse = self._post(SORTIE, "40.01", dossier=self.d1)
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("quantite", reponse.data)
        self.assertEqual(self._compteurs(), (D("1000.00"), D("40.00")))

    def test_api_refuse_une_liberation_superieure_au_solde_du_dossier(self):
        """Reproduction S2 par l'interface : 40 + 40 réservés, 80 réclamés."""
        self._post(RESERVATION, "40", dossier=self.d1)
        self._post(RESERVATION, "40", dossier=self.d2)

        reponse = self._post(LIBERATION, "80", dossier=self.d1)
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("quantite", reponse.data)
        self.assertEqual(self._compteurs()[1], D("80.00"))

        # La matière de D2 reste réservée : D2 peut toujours la sortir.
        self.assertEqual(self._post(SORTIE, "40", dossier=self.d2).status_code, 201)
        self.assertEqual(self._solde(self.d2), D("0.00"))
        self.assertEqual(self._compteurs(), (D("960.00"), D("40.00")))

    def test_api_refuse_une_liberation_deja_effectuee(self):
        """Rejeu de la même requête : le second POST échoue, rien ne se débloque."""
        self._post(RESERVATION, "50", dossier=self.d1)
        self.assertEqual(self._post(LIBERATION, "50", dossier=self.d1).status_code, 201)

        reponse = self._post(LIBERATION, "50", dossier=self.d1)
        self.assertEqual(reponse.status_code, 400)
        self.assertEqual(self._compteurs(), (D("1000.00"), D("0.00")))

    def test_ecriture_api_invalide_ne_laisse_aucune_trace(self):
        self._post(RESERVATION, "100", dossier=self.d1)
        avant = self._compteurs()

        self._post(SORTIE, "100.01", dossier=self.d2)
        self._post(LIBERATION, "100.01", dossier=self.d1)
        self._post(RESERVATION, "5000", dossier=self.d2)

        self.assertEqual(self._compteurs(), avant)
        self.assertEqual(MouvementStock.objects.count(), 1)
