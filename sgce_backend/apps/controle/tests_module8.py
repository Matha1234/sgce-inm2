"""
Tests du module 8 — contrôle du prix de revient : calculs automatiques,
comparaison, corrections auditées et clôture conditionnelle.

Chaque bloc répond précisément aux points imposés par la demande (§12) :

* coût matière (§3) : consommation réelle uniquement (SORTIE), réservations et
  libérations exclues, pas de double comptage, valorisation en vigueur à la
  date du mouvement (journal existant ModificationValeurCatalogue), zéro
  distingué de l'absence ;
* coût de production (§4) : temps machine réel déclaré (jamais le temps estimé
  ni la durée écoulée), minutes/60 × coût horaire, exclusions EN_COURS et non
  validées sans annuler le total calculable, attribution par composant ;
* comparaison (§5) : écart = réel − prévisionnel, prévisionnel jamais réécrit,
  donnée absente jamais transformée en 0 ;
* recalcul (§6) : idempotence à sources constantes, écriture des valeurs
  calculées ;
* corrections (§7) : motif obligatoire, auteur/date backend, valeur
  automatique conservée, historique append-only, sources inchangées ;
* clôture (§8) : bloquée si données manquantes/incohérentes, fiche clôturée
  protégée, cas légitime « zéro consommation » autorisé.

Les fixtures prêtent laMixin du module 4 (deux composants chiffrés, option
globale, dossier clos) quand une fiche « par composant » est nécessaire, et
une fixture hors catalogue quand la fiche globale (matière imputable au
dossier) est nécessaire — conformément au RG28 existant.
"""

from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalogue.models import Composant, PosteDeCharge, Produit, FamilleProduit
from apps.catalogue.models import ModificationValeurCatalogue
from apps.catalogue.services import (
    SOURCE_ANTERIEURE,
    SOURCE_ABSENTE,
    SOURCE_COURANTE,
    SOURCE_HISTORIQUE,
    valeur_en_vigueur,
)
from apps.commandes.models import (
    Article,
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    ExecutionOperation,
    LigneDevis,
    LigneOperationDevis,
    MouvementStock,
    OrganismeClient,
)
from apps.utilisateurs.models import Utilisateur

from . import services
from .models import ControlePrixRevient, CorrectionControlePrixRevient
from .tests import _DossierClotureAvecOptionsMixin

CENTIME = Decimal("0.01")


def _dec(valeur):
    """Decimal | None depuis une valeur JSON (str/Decimal/None), sans zéro caché."""
    if valeur is None:
        return None
    return Decimal(str(valeur))


class _FixtureGlobaleMixin:
    """
    Dossier hors catalogue (fiche globale, RG28) avec :
      - un article à 100.00 Ar/unité, réservé puis sorti de 12.00 unités ;
      - un poste à 1 200.00 Ar/heure, exécuté 90 minutes réelles, validée.
    Résultat attendu : matière 1 200.00 ; production 90/60 × 1 200 = 1 800.00.
    """

    _tag = "glob8"

    def _construire_global(self):
        self.client = APIClient()
        self.chef = Utilisateur.objects.create_user(
            username=f"chef-{self._tag}", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.magasinier = Utilisateur.objects.create_user(
            username=f"magasin-{self._tag}", password="x", role=Utilisateur.Role.MAGASINIER
        )
        self.client.force_authenticate(user=self.chef)

        organisme = OrganismeClient.objects.create(
            nom=f"Client {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.commande = Commande.objects.create(organisme=organisme, quantite=100)
        self.devis = Devis.objects.create(
            commande=self.commande,
            prix_revient=Decimal("1500.00"), prix_vente=Decimal("2400.00"),
        )
        # RG17 (Module 12) : l'ecriture d'un controle est bornee a l'atelier du
        # Chef ; le Chef de la fixture doit donc etre rattache a cet atelier.
        self.atelier = Atelier.objects.create(
            nom=Atelier.Nom.SPA, chef_atelier=self.chef
        )
        self.dossier = DossierFabrication.objects.create(
            commande=self.commande, atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )

        self.article = Article.objects.create(
            designation=f"Papier test {self._tag}",
            unite="ramette", cout_unitaire=Decimal("100.00"), quantite_stock=Decimal("0.00"),
        )
        self.poste = PosteDeCharge.objects.create(
            nom=f"Machine test {self._tag}", cout_horaire=Decimal("1200.00"),
        )

    def _mouvement(self, type_mouvement, quantite):
        return MouvementStock.objects.create(
            article=self.article, dossier=self.dossier,
            type_mouvement=type_mouvement, quantite=quantite,
        )

    def _reserver_et_sortir(self, reserve=Decimal("15.00"), sorti=Decimal("12.00")):
        self._mouvement(MouvementStock.TypeMouvement.ENTREE, reserve + Decimal("50.00"))
        self._mouvement(MouvementStock.TypeMouvement.RESERVATION, reserve)
        self._mouvement(MouvementStock.TypeMouvement.SORTIE, sorti)

    def _execution(self, temps_reel, statut=ExecutionOperation.Statut.EXECUTEE,
                   valide=True, poste=None):
        return ExecutionOperation.objects.create(
            dossier=self.dossier, poste=poste or self.poste,
            temps_reel=temps_reel, statut=statut,
            valide_par=self.chef if valide else None,
        )

    def _sans_prix_courant(self, objet):
        """
        Rend la valeur courante inexploitable SUR L'OBJET EN MEMOIRE.
        Fige en base est impossible : les colonnes COUT_UNITAIRE/COUT_HORAIRE
        sont NOT NULL DEFAULT 0 cote Oracle (refus ORA-01407 verifie a
        l'execution). Le chemin « valorisation absente » est donc un chemin
        DEFENSIF du calcul — test ici au niveau du service, qui est le niveau
        ou la regle « une donnee absente ne devient jamais un cout nul »
        s'applique (§3, §4, §8).
        """
        objet.cout_unitaire = None
        return objet

    def _sans_tarif(self, poste):
        poste.cout_horaire = None
        return poste

    def _creer_fiche_globale(self, matieres="0.00", machine="0.00"):
        reponse = self.client.post(
            "/api/controles/",
            {
                "dossier": self.dossier.id,
                "cout_matieres_reel": matieres,
                "cout_temps_machine_reel": machine,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        return reponse.data["id"]


# ---------------------------------------------------------------------------
# §3 — Coût réel matière
# ---------------------------------------------------------------------------
class CoutMatieresReelServicesTests(_FixtureGlobaleMixin, TestCase):

    def setUp(self):
        self._construire_global()

    def test_seules_les_sorties_sont_comptees(self):
        """Réservation de 15, sortie de 12 : le coût = 12 × 100, jamais 15 × 100."""
        self._reserver_et_sortir(reserve=Decimal("15.00"), sorti=Decimal("12.00"))
        resultat = services.calculer_cout_matieres_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1200.00"))
        self.assertEqual(resultat["quantite_total"], Decimal("12.00"))
        self.assertEqual(resultat["bloquants"], [])

    def test_la_liberation_reste_exclue_de_la_consommation(self):
        """Réservation 15, libérée 3, sortie 12 : consommation = 12 (pas 15, pas 9)."""
        self._reserver_et_sortir(reserve=Decimal("15.00"), sorti=Decimal("12.00"))
        self._mouvement(MouvementStock.TypeMouvement.LIBERATION, Decimal("3.00"))
        resultat = services.calculer_cout_matieres_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1200.00"))
        self.assertEqual(resultat["quantite_total"], Decimal("12.00"))

    def test_pas_de_double_comptage_des_sorties_successives(self):
        """Deux sorties de 5 + 7 = 12 × 100 : chaque écriture compte une fois."""
        self._mouvement(MouvementStock.TypeMouvement.ENTREE, Decimal("100.00"))
        self._mouvement(MouvementStock.TypeMouvement.RESERVATION, Decimal("12.00"))
        self._mouvement(MouvementStock.TypeMouvement.SORTIE, Decimal("5.00"))
        self._mouvement(MouvementStock.TypeMouvement.SORTIE, Decimal("7.00"))
        resultat = services.calculer_cout_matieres_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1200.00"))
        self.assertEqual(len(resultat["par_article"]), 1)

    def test_valoration_anterieure_reconstruite_a_la_date_du_mouvement(self):
        """
        Le prix du journal en vigueur au moment de la SORTIE s'applique, pas le
        tarif courant : sortie à 100.00 (valeur « avant » de la première
        entrée, postérieure au mouvement) puis article porté à 250.00 — le coût
        réel du dossier reste 1 200.00.
        """
        self._reserver_et_sortir()
        # Windows peut attribuer la meme date aux deux ecritures successives.
        # On fixe explicitement la sortie avant la revision du catalogue pour
        # tester la regle metier sans dependre de la resolution de l'horloge.
        sortie = MouvementStock.objects.get(
            dossier=self.dossier, type_mouvement=MouvementStock.TypeMouvement.SORTIE
        )
        MouvementStock.objects.filter(pk=sortie.pk).update(
            date_mouvement=timezone.now() - timedelta(minutes=1)
        )

        ModificationValeurCatalogue.objects.create(
            cible=ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE,
            cible_id=self.article.id, cible_nom=self.article.designation,
            valeur_avant="100.00", valeur_apres="250.00",
            modifie_par=self.chef, justification="Révision RG37",
        )
        # La sortie est déjà passée (date « maintenant ») ; l'entrée du journal
        # est créée après : elle est postérieure, donc non applicable ->
        # aucun antérieur au mouvement : la valeur « avant » (100.00) s'applique.
        resultat = services.calculer_cout_matieres_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1200.00"))
        self.assertEqual(resultat["par_article"][0]["valorisation"], SOURCE_ANTERIEURE)

    def test_valoration_courante_signalee_comme_avertissement(self):
        """Aucune entrée de journal : valeur courante utilisée, explicitement signalée."""
        self._reserver_et_sortir()
        resultat = services.calculer_cout_matieres_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1200.00"))
        self.assertEqual(resultat["par_article"][0]["valorisation"], SOURCE_COURANTE)
        self.assertTrue(resultat["avertissements"])
        self.assertFalse(resultat["complet"])

    def test_donnee_manquante_jamais_zero(self):
        """
        Valorisation impossible a etablier : le helper de valorisation
        retourne (None, « absente ») — le service traduit cela en bloquant,
        jamais en un cout nul de complaisance. Chemin defensif : en base, les
        colonnes du catalogue sont NOT NULL (ORA-01407 verifie a l'execution),
        d'ou le test au niveau du service.
        """
        self._reserver_et_sortir()
        valeur, source = services._cout_unitaire_article_en_vigueur(
            self._sans_prix_courant(self.article), timezone.now()
        )
        self.assertIsNone(valeur)
        self.assertEqual(source, SOURCE_ABSENTE)

    def test_cout_nul_explicite_vaut_zero(self):
        """Un prix à 0.00 (valeur nulle, pas absente) : total 0.00, aucun bloquant."""
        self._reserver_et_sortir()
        Article.objects.filter(pk=self.article.pk).update(cout_unitaire=Decimal("0.00"))
        resultat = services.calculer_cout_matieres_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("0.00"))
        self.assertEqual(resultat["bloquants"], [])

    def test_dossier_sans_consommation_total_zero_documente(self):
        """Aucun mouvement : total 0.00 (absence d'écriture, pas d'absence de donnée)."""
        resultat = services.calculer_cout_matieres_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("0.00"))
        self.assertEqual(resultat["par_article"], [])
        self.assertTrue(resultat["complet"])

    def test_valeur_en_vigueur_historique_stricte(self):
        """Unité §3/§4 : la dernière entrée antérieure à la date sert de valeur."""
        avant = timezone.now() - timedelta(days=10)
        entree = ModificationValeurCatalogue.objects.create(
            cible=ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE,
            cible_id=self.article.id, cible_nom=self.article.designation,
            valeur_avant="80.00", valeur_apres="100.00", modifie_par=self.chef,
        )
        ModificationValeurCatalogue.objects.filter(pk=entree.pk).update(date_modification=avant)
        valeur, source = valeur_en_vigueur(
            ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE,
            self.article.id, timezone.now() - timedelta(days=1),
            valeur_courante=Decimal("999.00"),
        )
        self.assertEqual((valeur, source), (Decimal("100.00"), SOURCE_HISTORIQUE))
        valeur2, source2 = valeur_en_vigueur(
            ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE,
            self.article.id, timezone.now() - timedelta(days=20),
            valeur_courante=Decimal("999.00"),
        )
        self.assertEqual((valeur2, source2), (Decimal("80.00"), SOURCE_ANTERIEURE))


# ---------------------------------------------------------------------------
# §4 — Coût réel de production
# ---------------------------------------------------------------------------
class CoutProductionReelServicesTests(_FixtureGlobaleMixin, TestCase):

    def setUp(self):
        self._construire_global()

    def test_formule_temps_reel_sur_60_x_cout_horaire(self):
        """90 min × 1 200 Ar/h = 1 800.00 — conversion minutes/heures conforme."""
        execution = self._execution(Decimal("90.00"))
        resultat = services.calculer_cout_production_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1800.00"))
        self.assertEqual(resultat["temps_total_minutes"], Decimal("90.00"))
        self.assertEqual(resultat["executions_comptees"], 1)
        self.assertEqual(resultat["par_execution"][0]["execution_id"], execution.id)

    def test_le_temps_estime_et_la_duree_ecoulee_ne_sont_jamais_utilises(self):
        """
        Trois notions distinctes : début posé 5 heures avant, temps_reel
        déclaré à 90 minutes — le coût suit le temps déclaré (1 800.00),
        jamais la durée écoulée (300 min → 6 000.00) ni un temps estimé.
        """
        execution = self._execution(Decimal("90.00"))
        ExecutionOperation.objects.filter(pk=execution.pk).update(
            date_debut=timezone.now() - timedelta(hours=5),
            date_fin=timezone.now() + timedelta(hours=4),
        )
        execution.refresh_from_db()
        self.assertIsNotNone(execution.duree_ecoulee_minutes)
        self.assertAlmostEqual(execution.duree_ecoulee_minutes, 540.0, places=0)
        resultat = services.calculer_cout_production_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1800.00"))

    def test_execution_en_cours_exclue_sans_annuler_le_total(self):
        """
        §4 « exclure » + §8 « bloquer la clôture » : l'exécution EN_COURS est
        exclue du total (qui reste 1 800.00) mais empêche la clôture.
        """
        self._execution(Decimal("90.00"))
        self._execution(Decimal("30.00"), statut=ExecutionOperation.Statut.EN_COURS)
        resultat = services.calculer_cout_production_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1800.00"))
        self.assertEqual(resultat["executions_en_cours"], 1)
        self.assertTrue(any("en cours" in b.lower() for b in resultat["bloquants"]))

    def test_execution_terminee_non_validee_exclue_et_signalee(self):
        """EXECUTEE sans validation du Chef : exclue du coût, bloquant de clôture."""
        self._execution(Decimal("90.00"))
        self._execution(Decimal("45.00"), valide=False)
        resultat = services.calculer_cout_production_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1800.00"))
        self.assertEqual(resultat["executions_non_validees"], 1)
        self.assertEqual(resultat["executions_comptees"], 1)
        self.assertTrue(resultat["bloquants"])

    def test_execution_planifiee_jamais_comptee(self):
        self._execution(Decimal("90.00"))
        self._execution(Decimal("60.00"), statut=ExecutionOperation.Statut.PLANIFIEE)
        resultat = services.calculer_cout_production_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1800.00"))
        self.assertEqual(resultat["executions_comptees"], 1)

    def test_cout_horaire_historique_reconstruit_depuis_le_journal(self):
        """
        §4 « coût horaire historique » : le tarif en vigueur à la date de fin
        est retrouvé dans le journal existant — pas de tarif actuel imposé en
        silence pour une production passée.
        """
        execution = self._execution(Decimal("90.00"))
        entree = ModificationValeurCatalogue.objects.create(
            cible=ModificationValeurCatalogue.Cible.POSTE_COUT_HORAIRE,
            cible_id=self.poste.id, cible_nom=self.poste.nom,
            valeur_avant="1200.00", valeur_apres="600.00", modifie_par=self.chef,
        )
        # L'entrée datée après la fin d'exécution : la valeur « avant » de la
        # première entrée journalisée s'applique à la date de production.
        ModificationValeurCatalogue.objects.filter(pk=entree.pk).update(
            date_modification=execution.date_fin + timedelta(days=1)
        )
        resultat = services.calculer_cout_production_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1800.00"))
        self.assertEqual(resultat["par_execution"][0]["valorisation"], SOURCE_ANTERIEURE)

    def test_cout_horaire_introuvable_rend_le_total_non_fiable(self):
        """Tarif du poste impossible a etablir : (None, « absente »), jamais 0."""
        self._execution(Decimal("90.00"))
        valeur, source = services._cout_horaire_poste_en_vigueur(
            self._sans_tarif(self.poste), timezone.now()
        )
        self.assertIsNone(valeur)
        self.assertEqual(source, SOURCE_ABSENTE)

    def test_double_comptage_impossible(self):
        """Deux exécutions distinctes = somme des deux ; une même ligne n'est jamais revue."""
        self._execution(Decimal("90.00"))
        self._execution(Decimal("30.00"))
        resultat = services.calculer_cout_production_reel(self.dossier)
        self.assertEqual(resultat["total"], Decimal("1800.00") + Decimal("600.00"))
        self.assertEqual(len(resultat["par_execution"]), 2)


class AttributionComposantTests(_DossierClotureAvecOptionsMixin, TestCase):
    """
    Fiche par composant (fixture catalogue du module 4, tag propre pour ne pas
    heurter l'unique (dossier, composant) ni les usernames des autres suites).
    """

    _tag = "attr8"

    def setUp(self):
        self._construire()
        self.poste = PosteDeCharge.objects.create(
            nom="Presse attribution 8", cout_horaire=Decimal("1200.00"),
        )

    def test_attribution_par_composant(self):
        """
        Seules les exécutions rattachées à la ligne de devis de ce composant
        entrent dans son coût ; le reste reste compté au niveau global.
        """
        ligne_corps = LigneDevis.objects.get(devis=self.devis, composant=self.corps)
        lod = LigneOperationDevis.objects.create(
            ligne_devis=ligne_corps, poste=self.poste,
            ordre_execution=1, temps_estime=Decimal("80.00"),
        )
        ExecutionOperation.objects.create(
            dossier=self.dossier, poste=self.poste, ligne_operation_devis=lod,
            temps_reel=Decimal("90.00"), statut=ExecutionOperation.Statut.EXECUTEE,
            valide_par=self.chef,
        )
        ExecutionOperation.objects.create(
            dossier=self.dossier, poste=self.poste,
            temps_reel=Decimal("60.00"), statut=ExecutionOperation.Statut.EXECUTEE,
            valide_par=self.chef,
        )
        global_resultat = services.calculer_cout_production_reel(self.dossier)
        composant_resultat = services.calculer_cout_production_reel(
            self.dossier, composant_id=self.corps.id
        )
        self.assertEqual(
            global_resultat["total"], Decimal("3000.00")
        )  # 90 min -> 1 800.00 + 60 min -> 1 200.00
        self.assertEqual(composant_resultat["total"], Decimal("1800.00"))
        self.assertEqual(composant_resultat["executions_comptees"], 1)
        # L'exécution sans ligne de devis est bien signalée comme non imputable
        # à ce composant (elle reste comptée au niveau global).
        self.assertEqual(composant_resultat["executions_non_imputables"], 1)


# ---------------------------------------------------------------------------
# §5 — Comparaison réel / prévisionnel
# ---------------------------------------------------------------------------
class ComparaisonAnalyseTests(_FixtureGlobaleMixin, TestCase):
    """
    LigneDevis exige un composant (FK NOT NULL) même pour un devis hors
    catalogue : on pose un composant de fixture, uniquement porteur du
    prévisionnel agrégé au niveau global.
    """

    _tag = "comp8"

    def setUp(self):
        self._construire_global()
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        produit = Produit.objects.create(
            famille=famille, nom=f"Brochure {self._tag}",
            marge_min=Decimal("10"), marge_max=Decimal("30"),
        )
        self.composant_fixture = Composant.objects.create(
            produit=produit, ordre=1, designation=f"Lot {self._tag}"
        )

    def _ligne_prev(self, matiere, operation):
        return LigneDevis.objects.create(
            devis=self.devis, composant=self.composant_fixture,
            cout_matiere_estime=matiere, cout_operation_estime=operation,
        )

    def test_ecarts_convention_reel_moins_previsionnel(self):
        """Écart positif = dépassement ; total = matière + production."""
        self._ligne_prev(Decimal("1000.00"), Decimal("1500.00"))
        self._reserver_et_sortir()          # matière réelle 1 200.00 (+200 d'écart)
        self._execution(Decimal("90.00"))   # production réelle 1 800.00 (+300)
        analyse = services.analyser_prix_revient(self.dossier)
        self.assertEqual(analyse["matiere"]["ecart"], Decimal("200.00"))
        self.assertEqual(analyse["production"]["ecart"], Decimal("300.00"))
        self.assertEqual(analyse["total"]["previsionnel"], Decimal("2500.00"))
        self.assertEqual(analyse["total"]["reel"], Decimal("3000.00"))
        self.assertEqual(analyse["total"]["ecart"], Decimal("500.00"))
        self.assertTrue(analyse["peut_cloturer"])

    def test_ecart_negatif_quand_le_reel_sous_passe_le_previsionnel(self):
        self._ligne_prev(Decimal("2000.00"), Decimal("2000.00"))
        self._reserver_et_sortir()
        self._execution(Decimal("90.00"))
        analyse = services.analyser_prix_revient(self.dossier)
        self.assertEqual(analyse["matiere"]["ecart"], Decimal("-800.00"))
        self.assertEqual(analyse["production"]["ecart"], Decimal("-200.00"))

    def test_previsionnel_jamais_reecrit_par_l_analyse(self):
        avant = (self.devis.prix_revient, self.devis.prix_vente)
        lignes_avant = {
            ligne.id: (ligne.cout_matiere_estime, ligne.cout_operation_estime)
            for ligne in LigneDevis.objects.filter(devis=self.devis)
        }
        self._reserver_et_sortir()
        self._execution(Decimal("90.00"))
        services.analyser_prix_revient(self.dossier)
        services.calculer_cout_matieres_reel(self.dossier)
        services.calculer_cout_production_reel(self.dossier)
        self.devis.refresh_from_db()
        self.assertEqual((self.devis.prix_revient, self.devis.prix_vente), avant)
        for ligne in LigneDevis.objects.filter(devis=self.devis):
            self.assertEqual(
                (ligne.cout_matiere_estime, ligne.cout_operation_estime), lignes_avant[ligne.id]
            )

    def test_absence_de_reel_ne_vaut_pas_zero(self):
        """
        Un réel None (donnée absente) ne devient jamais 0 : l'écart et le
        total restent nullaires. Test au niveau du service, seule instance
        du blocage « valorisation absente » (colonnes catalogue NOT NULL).
        """
        self._ligne_prev(Decimal("1000.00"), Decimal("1500.00"))
        self._reserver_et_sortir()
        valeur, source = services._cout_unitaire_article_en_vigueur(
            self._sans_prix_courant(self.article), timezone.now()
        )
        self.assertEqual((valeur, source), (None, SOURCE_ABSENTE))
        self.assertIsNone(services._ecart(None, Decimal("1000.00")))
        self.assertEqual(services._ecart(Decimal("0.00"), Decimal("1000.00")), Decimal("-1000.00"))


# ---------------------------------------------------------------------------
# §6 — Calcul automatique, enregistrement et idempotence (API)
# ---------------------------------------------------------------------------
class CalculAutomatiqueApiTests(_FixtureGlobaleMixin, TestCase):

    def setUp(self):
        self._construire_global()
        self._reserver_et_sortir()
        self._execution(Decimal("90.00"))
        self.pk_fiche = self._creer_fiche_globale()

    def test_calculer_enregistre_valeurs_effectives_et_calculees(self):
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(_dec(reponse.data["cout_matieres_reel"]), Decimal("1200.00"))
        self.assertEqual(_dec(reponse.data["cout_temps_machine_reel"]), Decimal("1800.00"))
        self.assertEqual(_dec(reponse.data["cout_matieres_reel_calcule"]), Decimal("1200.00"))
        self.assertEqual(_dec(reponse.data["cout_temps_machine_reel_calcule"]), Decimal("1800.00"))
        self.assertIsNotNone(reponse.data["date_calcul_auto"])

    def test_idempotence_a_sources_constantes(self):
        premiere = self.client.post(f"/api/controles/{self.pk_fiche}/calculer/").data
        seconde = self.client.post(f"/api/controles/{self.pk_fiche}/calculer/").data
        self.assertEqual(premiere["cout_reel_total"], seconde["cout_reel_total"])
        self.assertEqual(
            _dec(seconde["cout_matieres_reel_calcule"]), Decimal("1200.00")
        )
        # Aucun doublon : les valeurs calculées sont écrasées, pas additionnées.
        self.assertEqual(
            _dec(seconde["cout_matieres_reel"]), Decimal("1200.00")
        )

    def test_recuperation_apres_nouvelle_source(self):
        """Comportement cohérent après modification d'une source (§12 clôture)."""
        self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        self._reserver_et_sortir(reserve=Decimal("20.00"), sorti=Decimal("8.00"))
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        self.assertEqual(_dec(reponse.data["cout_matieres_reel"]), Decimal("2000.00"))

    def test_ecriture_interdite_autre_role(self):
        self.client.force_authenticate(user=self.magasinier)
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        self.assertEqual(reponse.status_code, 403)


# ---------------------------------------------------------------------------
# §7 — Corrections manuelles justifiées et auditées (API)
# ---------------------------------------------------------------------------
class CorrectionControleApiTests(_FixtureGlobaleMixin, TestCase):

    def setUp(self):
        self._construire_global()
        self._reserver_et_sortir()
        self._execution(Decimal("90.00"))
        self.pk_fiche = self._creer_fiche_globale()
        self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")

    def _corriger(self, **donnees):
        return self.client.post(f"/api/controles/{self.pk_fiche}/corriger/", donnees, format="json")

    def test_motif_obligatoire_non_vide(self):
        for motif in (None, "", "   "):
            reponse = self._corriger(
                champ="cout_matieres_reel", valeur="1500.00", motif=motif
            )
            self.assertEqual(reponse.status_code, 400, reponse.data)
            self.assertIn("motif", reponse.data)

    def test_champ_non_corrigeable_refuse(self):
        reponse = self._corriger(
            champ="prix_vente", valeur="1.00", motif="Tentative"
        )
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("champ", reponse.data)

    def test_correction_conserve_la_valeur_calculee_et_historise(self):
        reponse = self._corriger(
            champ="cout_matieres_reel", valeur="1500.00",
            motif="Prix fournisseur réel différent du catalogue",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(_dec(reponse.data["cout_matieres_reel"]), Decimal("1500.00"))
        self.assertEqual(
            _dec(reponse.data["cout_matieres_reel_calcule"]), Decimal("1200.00")
        )
        entree = reponse.data["corrections"][0]
        self.assertEqual(_dec(entree["valeur_calculee"]), Decimal("1200.00"))
        self.assertEqual(_dec(entree["valeur_avant"]), Decimal("1200.00"))
        self.assertEqual(_dec(entree["valeur_corrigee"]), Decimal("1500.00"))
        self.assertEqual(entree["motif"], "Prix fournisseur réel différent du catalogue")
        self.assertEqual(entree["auteur"], self.chef.id)
        self.assertIsNotNone(entree["date_correction"])

    def test_auteur_et_date_imposables_par_le_serveur_seulement(self):
        autre = Utilisateur.objects.create_user(
            username=f"autre-{self._tag}", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        reponse = self._corriger(
            champ="cout_temps_machine_reel", valeur="1750.00",
            motif="Temps machine rejete a reprise", auteur=autre.id,
            date_correction="1999-01-01T00:00:00Z",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        entree = CorrectionControlePrixRevient.objects.get(controle_id=self.pk_fiche)
        self.assertEqual(entree.auteur_id, self.chef.id)
        self.assertNotEqual(entree.date_correction.year, 1999)

    def test_sources_stock_et_production_inchangees(self):
        nb_mouvements = MouvementStock.objects.filter(dossier=self.dossier).count()
        nb_executions = ExecutionOperation.objects.filter(dossier=self.dossier).count()
        self._corriger(champ="cout_matieres_reel", valeur="1500.00", motif="Test intégrité")
        self.assertEqual(MouvementStock.objects.filter(dossier=self.dossier).count(), nb_mouvements)
        self.assertEqual(
            ExecutionOperation.objects.filter(dossier=self.dossier).count(), nb_executions
        )

    def test_historique_append_only(self):
        self._corriger(champ="cout_matieres_reel", valeur="1500.00", motif="Première")
        self._corriger(champ="cout_matieres_reel", valeur="1600.00", motif="Seconde")
        entrees = list(
            CorrectionControlePrixRevient.objects.filter(controle_id=self.pk_fiche)
            .order_by("id")
        )
        self.assertEqual(len(entrees), 2)
        self.assertEqual(entrees[0].valeur_avant, Decimal("1200.00"))
        self.assertEqual(entrees[1].valeur_avant, Decimal("1500.00"))
        self.assertEqual({e.motif for e in entrees}, {"Première", "Seconde"})
        with self.assertRaises(ValidationError):
            entrees[0].delete()
        entrees[0].motif = "falsifié"
        with self.assertRaises(ValidationError):
            entrees[0].save()

    def test_valeur_invalide_refusee(self):
        reponse = self._corriger(champ="cout_matieres_reel", valeur="-5.00", motif="Négatif")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("valeur", reponse.data)
        reponse = self._corriger(champ="cout_matieres_reel", valeur="abc", motif="Non numérique")
        self.assertEqual(reponse.status_code, 400)
        self.assertIn("valeur", reponse.data)


# ---------------------------------------------------------------------------
# §8 — Clôture conditionnelle et protection (API)
# ---------------------------------------------------------------------------
class ClotureControleApiTests(_FixtureGlobaleMixin, TestCase):

    def setUp(self):
        self._construire_global()
        self._reserver_et_sortir()
        self._execution(Decimal("90.00"))
        self.pk_fiche = self._creer_fiche_globale()

    def test_cloture_autorisee_quand_les_donnees_sont_fiables(self):
        self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["statut_controle"], ControlePrixRevient.Statut.CLOTURE)
        self.assertEqual(reponse.data["cloture_par"], self.chef.id)
        self.assertIsNotNone(reponse.data["date_cloture"])

    def test_cloture_bloquee_execution_en_cours(self):
        self._execution(Decimal("30.00"), statut=ExecutionOperation.Statut.EN_COURS)
        self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 400, reponse.data)
        fiche = ControlePrixRevient.objects.get(pk=self.pk_fiche)
        self.assertEqual(fiche.statut_controle, ControlePrixRevient.Statut.EN_COURS)

    def test_cloture_bloquee_execution_terminee_non_validee(self):
        self._execution(Decimal("45.00"), valide=False)
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 400)

    def test_cloture_bloquee_donnees_source_incoherentes(self):
        """
        Blocage sur donnee source obligatoire : une EXECUTEE non validee,
        alors que le calcul produit deja un total fiable (exclusion §4),
        doit empecher la cloture (§8).
        """
        self._execution(Decimal("45.00"), valide=False)
        calcul = self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        self.assertEqual(_dec(calcul.data["cout_temps_machine_reel"]), Decimal("1800.00"))
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 400, reponse.data)
        fiche = ControlePrixRevient.objects.get(pk=self.pk_fiche)
        self.assertEqual(fiche.statut_controle, ControlePrixRevient.Statut.EN_COURS)

    def test_fiche_cloturee_proteegee_contre_recalcul_et_correction(self):
        self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 200, reponse.data)

        recalcul = self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        self.assertEqual(recalcul.status_code, 400, recalcul.data)
        correction = self.client.post(
            f"/api/controles/{self.pk_fiche}/corriger/",
            {"champ": "cout_matieres_reel", "valeur": "9999.00", "motif": "Contournement"},
            format="json",
        )
        self.assertEqual(correction.status_code, 400, correction.data)
        fiche = ControlePrixRevient.objects.get(pk=self.pk_fiche)
        self.assertEqual(fiche.cout_matieres_reel, Decimal("1200.00"))
        self.assertEqual(fiche.statut_controle, ControlePrixRevient.Statut.CLOTURE)

    def test_double_cloture_refusee(self):
        self.client.post(f"/api/controles/{self.pk_fiche}/calculer/")
        self.assertEqual(
            self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/").status_code, 200
        )
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 400)

    def test_dossier_sans_consommation_ni_machine_peut_etre_cloture(self):
        """§8 : zéro réel documenté — aucune écriture source n'est une absence de donnée."""
        # Deuxieme dossier du test, volontairement sans AUCUN mouvement ni
        # aucune execution (celui du setUp porte deja des sources) : le
        # calcul doit produire 0.00 figure, pas un blocage « donnee absente ».
        autre_commande = Commande.objects.create(
            organisme=OrganismeClient.objects.create(
                nom=f"Vide {self._tag}", type=OrganismeClient.TypeOrganisme.PARTICULIER
            ),
            quantite=5,
        )
        Devis.objects.create(
            commande=autre_commande,
            prix_revient=Decimal("100.00"), prix_vente=Decimal("200.00"),
        )
        dossier_vide = DossierFabrication.objects.create(
            commande=autre_commande, atelier=self.atelier,
            statut_production=DossierFabrication.Statut.TERMINE,
        )
        reponse = self.client.post(
            "/api/controles/",
            {
                "dossier": dossier_vide.id,
                "cout_matieres_reel": "0.00",
                "cout_temps_machine_reel": "0.00",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        id_fiche = reponse.data["id"]
        self.client.post(f"/api/controles/{id_fiche}/calculer/")
        reponse = self.client.post(f"/api/controles/{id_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(_dec(reponse.data["cout_matieres_reel"]), Decimal("0.00"))
        self.assertEqual(_dec(reponse.data["cout_temps_machine_reel"]), Decimal("0.00"))

    def test_cloture_interdite_autre_role(self):
        self.client.force_authenticate(user=self.magasinier)
        reponse = self.client.post(f"/api/controles/{self.pk_fiche}/cloturer/")
        self.assertEqual(reponse.status_code, 403)


# ---------------------------------------------------------------------------
# §5 (API) — analyse à la volée et fiche détaillée
# ---------------------------------------------------------------------------
class AnalyseApiTests(_DossierClotureAvecOptionsMixin, TestCase):
    """Fiche par composant (RG28, catalogue) : production imputable, matière non."""

    _tag = "analyse8"

    def setUp(self):
        self._construire()
        self.poste = PosteDeCharge.objects.create(
            nom="Presse analyse 8", cout_horaire=Decimal("1200.00"),
        )
        ligne_corps = LigneDevis.objects.get(devis=self.devis, composant=self.corps)
        lod = LigneOperationDevis.objects.create(
            ligne_devis=ligne_corps, poste=self.poste,
            ordre_execution=1, temps_estime=Decimal("100.00"),
        )
        ExecutionOperation.objects.create(
            dossier=self.dossier, poste=self.poste, ligne_operation_devis=lod,
            temps_reel=Decimal("90.00"), statut=ExecutionOperation.Statut.EXECUTEE,
            valide_par=self.chef,
        )

    def test_analyse_par_composant_matiere_non_attribuable_signalee(self):
        reponse = self.client.get(
            f"/api/controles/analyse/?dossier={self.dossier.id}&composant={self.corps.id}"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        donnees = reponse.data
        # Fiche par composant : la matière réelle n'est pas attribuable -> None,
        # jamais le 0 du dossier vide.
        self.assertIsNone(donnees["matiere"]["reel"])
        self.assertEqual(_dec(donnees["production"]["reel"]), Decimal("1800.00"))
        self.assertEqual(_dec(donnees["production"]["previsionnel"]), Decimal("100.00"))
        self.assertEqual(_dec(donnees["production"]["ecart"]), Decimal("1700.00"))
        self.assertTrue(
            any("attribuable" in a for a in donnees["avertissements"]),
            donnees["avertissements"],
        )

    def test_la_fiche_detail_porte_son_analyse(self):
        reponse = self._creer_controle(self.corps, Decimal("1600.00"), machine=Decimal("1800.00"))
        self.assertEqual(reponse.status_code, 201, reponse.data)
        detail = self.client.get(f"/api/controles/{reponse.data['id']}/")
        self.assertEqual(detail.status_code, 200, detail.data)
        analyse = detail.data["analyse"]
        self.assertIsNotNone(analyse)
        self.assertEqual(_dec(analyse["production"]["reel"]), Decimal("1800.00"))
        # Liste légère : l'analyse y est nullaire (pas de revue des sources par ligne).
        liste = self.client.get("/api/controles/")
        self.assertIsNone(liste.data[0]["analyse"])

    def test_calcul_fiche_composant_n_ecrase_pas_la_matiere_manuelle(self):
        """§13 : matière non attribuable au composant → la saisie manuelle reste."""
        reponse = self._creer_controle(self.corps, Decimal("1600.00"))
        id_fiche = reponse.data["id"]
        apres = self.client.post(f"/api/controles/{id_fiche}/calculer/")
        self.assertEqual(apres.status_code, 200, apres.data)
        self.assertEqual(_dec(apres.data["cout_matieres_reel"]), Decimal("1600.00"))
        self.assertIsNone(apres.data["cout_matieres_reel_calcule"])
        self.assertEqual(_dec(apres.data["cout_temps_machine_reel"]), Decimal("1800.00"))
        self.assertEqual(
            _dec(apres.data["cout_temps_machine_reel_calcule"]), Decimal("1800.00")
        )
