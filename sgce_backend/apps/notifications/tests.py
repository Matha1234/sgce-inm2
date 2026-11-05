from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import TestCase

from apps.commandes.models import (
    Article,
    Atelier,
    Commande,
    DossierFabrication,
    MouvementStock,
    OrganismeClient,
)
from apps.utilisateurs.models import Utilisateur

from .models import Notification


class MouvementStockNotificationTests(TestCase):
    """
    Couvre le signal `_notifier_mouvement_stock` (RG18 étendu au stock).

    Deux niveaux de notification coexistent, tels que voulus par le code
    (bloc « notification systématique » introduit avec la boucle PR-07) :
    - toute action sur un article (entrée, sortie, réservation) est confirmée
      au Magasinier et à l'Administrateur ;
    - le franchissement du seuil de sécurité déclenche en plus une alerte, une
      seule fois, au moment de la transition du « hors alerte » vers « en alerte ».

    Les assertions distinguent donc les deux catégories par leur message afin
    de vérifier chacune séparément.
    """

    def setUp(self):
        self.admin = Utilisateur.objects.create_user(
            username="admin1", password="x", role=Utilisateur.Role.ADMIN
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="mag1", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef1", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPA, chef_atelier=self.chef)

        self.organisme = OrganismeClient.objects.create(
            nom="Ministère X", type=OrganismeClient.TypeOrganisme.MINISTERE
        )
        self.commande = Commande.objects.create(
            organisme=self.organisme,
            delai_contractuel="2026-12-31",
            atelier=Commande.Atelier.SPA,
        )
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande, atelier=self.atelier
        )

        self.article = Article.objects.create(
            designation="Papier offset",
            quantite_stock=100,
            seuil_securite=20,
        )

    def _alertes_seuil(self, destinataire):
        """Notifications de stock portant sur le franchissement du seuil."""
        return Notification.objects.filter(
            destinataire=destinataire,
            categorie=Notification.Categorie.STOCK,
            message__contains="seuil de sécurité",
        )

    def _mouvements_notifies(self, destinataire):
        return Notification.objects.filter(
            destinataire=destinataire,
            categorie=Notification.Categorie.STOCK,
            message__contains="enregistrée",
        )

    def test_sortie_rattachee_a_un_dossier_notifie_le_chef_atelier(self):
        # Module 5 (décision 4.4) : une sortie se paie sur la réservation propre
        # du dossier. La réservation préalable est créée HORS captureOnCommit-
        # Callbacks : son callback reste attaché à la transaction du test, qui
        # ne commite jamais, donc elle ne produit aucune notification et ne
        # change pas les comptages vérifiés plus bas.
        MouvementStock.objects.create(
            article=self.article,
            dossier=self.dossier,
            type_mouvement=MouvementStock.TypeMouvement.RESERVATION,
            quantite=10,
        )

        with self.captureOnCommitCallbacks(execute=True):
            MouvementStock.objects.create(
                article=self.article,
                dossier=self.dossier,
                type_mouvement=MouvementStock.TypeMouvement.SORTIE,
                quantite=10,
            )

        notifs_chef = Notification.objects.filter(
            destinataire=self.chef, categorie=Notification.Categorie.STOCK
        )
        self.assertEqual(notifs_chef.count(), 1)
        self.assertIn(self.dossier.numero_dossier, notifs_chef.first().message)

    def test_franchissement_du_seuil_notifie_magasinier_et_admin(self):
        # Stock 100, seuil 20. Module 5 (décision 4.4) : une sortie doit rester
        # dans la couverture de son dossier, elle n'entame donc plus le stock
        # disponible — c'est la réservation qui le consomme (RG34). Le
        # franchissement du seuil provient donc de la réservation de 85.
        with self.captureOnCommitCallbacks(execute=True):
            MouvementStock.objects.create(
                article=self.article,
                dossier=self.dossier,
                type_mouvement=MouvementStock.TypeMouvement.RESERVATION,
                quantite=85,
            )

        self.article.refresh_from_db()
        self.assertTrue(self.article.est_en_alerte)

        for user in (self.magasinier, self.admin):
            self.assertEqual(self._alertes_seuil(user).count(), 1)
            self.assertIn("seuil de sécurité", self._alertes_seuil(user).first().message)
            # Le mouvement lui-même est confirmé séparément.
            self.assertEqual(self._mouvements_notifies(user).count(), 1)

    def test_pas_de_notification_repetee_si_deja_en_alerte(self):
        # Deux réservations successives sur le même dossier : 85 puis 5. La
        # première fait passer le disponible sous le seuil, la seconde trouve
        # l'article déjà en alerte : une seule alerte doit partir.
        with self.captureOnCommitCallbacks(execute=True):
            MouvementStock.objects.create(
                article=self.article,
                dossier=self.dossier,
                type_mouvement=MouvementStock.TypeMouvement.RESERVATION,
                quantite=85,
            )
        with self.captureOnCommitCallbacks(execute=True):
            MouvementStock.objects.create(
                article=self.article,
                dossier=self.dossier,
                type_mouvement=MouvementStock.TypeMouvement.RESERVATION,
                quantite=5,
            )

        notifs = self._alertes_seuil(self.magasinier)
        self.assertEqual(notifs.count(), 1)

    def test_entree_ne_declenche_pas_d_alerte_de_seuil(self):
        with self.captureOnCommitCallbacks(execute=True):
            MouvementStock.objects.create(
                article=self.article,
                type_mouvement=MouvementStock.TypeMouvement.ENTREE,
                quantite=50,
            )

        self.assertEqual(self._alertes_seuil(self.magasinier).count(), 0)
        # Le magasinier reste informé du mouvement (notification systématique).
        self.assertEqual(self._mouvements_notifies(self.magasinier).count(), 1)


class AlerteSeuilSortieCouverteParReservationTests(TestCase):
    """
    P2, puis module 5 : pour une SORTIE, seule la part « hors réservation »
    entamait le stock disponible ; la part couverte par la réservation du dossier
    en avait déjà été retranchée à la réservation. Le signal recalculait le
    « disponible avant » avec la quantité totale, ce qui faisait apparaitre une
    baisse fictive et générait une alerte de seuil en double à la sortie
    physique.

    Module 5 (décisions 4.4 et 4.5) : la part hors réservation n'existe plus —
    une sortie ne peut pas dépasser la couverture PROPRE du dossier. Une sortie
    ne touche donc plus jamais le stock disponible : le franchissement du seuil
    se produit à la réservation. L'exposé _quantite_hors_reservation reste à
    Decimal("0") pour une sortie, ce qui rend ce calcul correct sans modifier le
    signal (aucune modification du module de notifications dans cette phase).
    """

    def setUp(self):
        self.magasinier = Utilisateur.objects.create_user(
            username="mag-seuil", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-seuil", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.atelier = Atelier.objects.create(nom=Atelier.Nom.SPB, chef_atelier=self.chef)
        organisme = OrganismeClient.objects.create(
            nom="Client seuil", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        commande = Commande.objects.create(organisme=organisme, quantite=10)
        self.dossier = DossierFabrication.objects.create(commande=commande, atelier=self.atelier)

    def _article(self, stock, seuil):
        return Article.objects.create(
            designation="Papier couverture test",
            quantite_stock=stock,
            seuil_securite=seuil,
        )

    def _mouvement(self, article, type_mouvement, quantite):
        with self.captureOnCommitCallbacks(execute=True):
            return MouvementStock.objects.create(
                article=article,
                dossier=self.dossier,
                type_mouvement=type_mouvement,
                quantite=quantite,
            )

    def _alertes(self):
        return Notification.objects.filter(
            destinataire=self.magasinier,
            categorie=Notification.Categorie.STOCK,
            message__contains="seuil de sécurité",
        )

    def test_sortie_entierement_couverte_ne_duplique_pas_l_alerte(self):
        article = self._article(stock=100, seuil=40)
        self._mouvement(article, MouvementStock.TypeMouvement.RESERVATION, 60)
        # 100 - 60 = 40, seuil atteint : l'alerte est bien partie a la reservation.
        self.assertEqual(self._alertes().count(), 1)

        self._mouvement(article, MouvementStock.TypeMouvement.SORTIE, 60)
        article.refresh_from_db()
        self.assertEqual(article.quantite_stock, Decimal("40.00"))
        self.assertEqual(article.quantite_reservee, Decimal("0.00"))
        self.assertEqual(article.quantite_disponible, Decimal("40.00"))
        # Le disponible n'a pas bougé : aucune nouvelle alerte a la sortie.
        self.assertEqual(self._alertes().count(), 1)

    def test_deuxieme_reservation_franchit_le_seuil_et_la_sortie_ne_duplique_pas(self):
        """L'alerte doit refléter la consommation réelle du disponible.

        Module 5 : l'ancien scénario (réserver 40 puis sortir 80, dont 40 hors
        réservation) est devenu illégal — une sortie ne peut pas dépasser la
        couverture de son dossier. Le même contrôle de l'alerte « réelle » se
        fait donc avec deux réservations qui consomment le disponible, puis une
        sortie entièrement couverte qui ne doit rien déclencher de plus.
        """
        article = self._article(stock=100, seuil=20)
        self._mouvement(article, MouvementStock.TypeMouvement.RESERVATION, 40)
        self.assertEqual(self._alertes().count(), 0)

        # Seconde réservation de 40 : le disponible passe de 60 a 20, sous le
        # seuil. L'alerte doit partir a la réservation, pas a la sortie.
        self._mouvement(article, MouvementStock.TypeMouvement.RESERVATION, 40)
        article.refresh_from_db()
        self.assertTrue(article.est_en_alerte)
        self.assertEqual(self._alertes().count(), 1)

        # La sortie de 80 est entierement couverte : elle solde la réservation
        # sans entamer le disponible — aucune deuxieme alerte.
        self._mouvement(article, MouvementStock.TypeMouvement.SORTIE, 80)
        article.refresh_from_db()
        self.assertTrue(article.est_en_alerte)
        self.assertEqual(self._alertes().count(), 1)

    def test_liberation_confirmee_et_ne_declenche_pas_d_alerte(self):
        """La liberation (mouvement inverse d'une reservation) rend du disponible."""
        article = self._article(stock=100, seuil=20)
        self._mouvement(article, MouvementStock.TypeMouvement.RESERVATION, 90)
        self.assertEqual(self._alertes().count(), 1)

        self._mouvement(article, MouvementStock.TypeMouvement.LIBERATION, 90)
        article.refresh_from_db()
        self.assertEqual(article.quantite_reservee, Decimal("0.00"))
        self.assertEqual(article.quantite_disponible, Decimal("100.00"))
        self.assertFalse(article.est_en_alerte)

        notification = Notification.objects.filter(
            destinataire=self.magasinier,
            message__contains="Libération",
        ).first()
        self.assertIsNotNone(notification, "le libellé « Libération » doit apparaitre dans la notification")
        # Retour au-dessus du seuil : pas d'alerte supplementaire.
        self.assertEqual(self._alertes().count(), 1)

    def test_liberation_superieure_a_la_reservation_refusee(self):
        article = self._article(stock=100, seuil=20)
        self._mouvement(article, MouvementStock.TypeMouvement.RESERVATION, 30)
        with self.assertRaises(ValidationError):
            self._mouvement(article, MouvementStock.TypeMouvement.LIBERATION, 50)
