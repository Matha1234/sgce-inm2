"""
Module 7 — Traçabilité et exécution réelle des opérations de production.

Contrats vérifiés ici, dans l'ordre des sections A à G de la demande :

A. enrichissement de l'exécution réelle (étape rattachée, opérateur ou équipe,
   quantités produites et rejetées, commentaire, incident), champs
   complémentaires restant optionnels ;
B. actions démarrer / terminer avec transitions cohérentes, double démarrage et
   double clôture refusés, fin jamais antérieure au début ;
C. contrôles de quantités (jamais négatives, rejetée ≤ produite, cumul jamais
   supérieur à la commande, productions partielles autorisées) ;
D. temps estimé (LigneOperationDevis, RG39), temps machine déclaré (temps_reel,
   RG35) et durée écoulée (date_fin - date_debut) : trois notions distinctes ;
E. validation réservée au Chef d'atelier de l'atelier concerné (ou Admin),
   périmètre RG17 vérifié jusqu'au 404 pour un Chef sans atelier ;
F. traçabilité : auteur d'origine conservé, dernier correcteur horodaté côté
   backend, notification du changement de statut réutilisant le mécanisme
   existant (aucun second système d'audit créé) ;
G. garde de clôture : un dossier ne se clôt ni avec une exécution en cours, ni
   avec une exécution terminée non validée, ni avec une étape en cours ; une
   fois clôturé, plus aucune écriture de production.

Aucune règle métier nouvelle n'est inventée : les statuts restent PLANIFIEE /
EN_COURS / EXECUTEE (RG38) et le temps machine réel garde sa sémantique RG35.
"""

from datetime import timedelta
from decimal import Decimal

from django.db.models import Sum
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalogue.models import (
    Composant, FamilleProduit, PosteDeCharge, Produit,
)
from apps.notifications.models import Notification
from apps.utilisateurs.models import Utilisateur

from .models import (
    Atelier, Commande, Devis, DossierFabrication, EtapeProduction,
    ExecutionOperation, LigneDevis, LigneOperationDevis, OrganismeClient,
)


class _ExecutionReelleMixin:
    """
    Jeu de données maîtrisé : SPA dirigé par un Chef, SPB sans Chef (un autre
    dossier y sert de périmètre étranger), un Chef sans atelier, un Admin, un
    Agent SDO et un Magasinier. Les dossiers démarrent en statut CREE, sur des
    commandes validées de quantité 10 (plafond du cumul produit, section C).
    """

    def setUp(self):
        self.client = APIClient()

        self.agent = Utilisateur.objects.create_user(
            username="m7-agent", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef_spa = Utilisateur.objects.create_user(
            username="m7-chef-spa", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.chef_zero = Utilisateur.objects.create_user(
            username="m7-chef-zero", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.admin = Utilisateur.objects.create_user(
            username="m7-admin", password="x", role=Utilisateur.Role.ADMIN
        )
        self.magasinier = Utilisateur.objects.create_user(
            username="m7-magasin", password="x", role=Utilisateur.Role.MAGASINIER
        )

        self.organisme = OrganismeClient.objects.create(
            nom="Client Module 7", type=OrganismeClient.TypeOrganisme.PARTICULIER
        )
        self.spa = Atelier.objects.create(nom=Atelier.Nom.SPA, chef_atelier=self.chef_spa)
        self.spb = Atelier.objects.create(nom=Atelier.Nom.SPB, chef_atelier=None)

        self.commande_spa = Commande.objects.create(
            organisme=self.organisme, quantite=10, atelier="SPA",
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        self.dossier_spa = DossierFabrication.objects.create(
            commande=self.commande_spa, atelier=self.spa
        )
        self.commande_spb = Commande.objects.create(
            organisme=self.organisme, quantite=10, atelier="SPB",
            statut=Commande.Statut.VALIDEE, cree_par=self.agent,
        )
        self.dossier_spb = DossierFabrication.objects.create(
            commande=self.commande_spb, atelier=self.spb
        )

        self.poste = PosteDeCharge.objects.create(
            nom="Presse M7", cout_horaire=Decimal("60.00")
        )
        self.etape = EtapeProduction.objects.create(
            dossier=self.dossier_spa, ordre=1, libelle="Impression", poste=self.poste
        )

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _execution(self, dossier=None, statut="PLANIFIEE", **champs):
        """Création directe (hors API) d'une exécution dans le périmètre donné."""
        champs.setdefault("temps_reel", Decimal("30.00"))
        return ExecutionOperation.objects.create(
            dossier=dossier or self.dossier_spa,
            poste=self.poste,
            statut=statut,
            **champs,
        )

    def _action(self, execution, action, user=None):
        if user is not None:
            self.client.force_authenticate(user=user)
        return self.client.post(
            f"/api/executions-operation/{execution.id}/{action}/", format="json"
        )

    def _gamme_au_devis(self, temps_estime=Decimal("60.00")):
        """
        Chaîne minimale rendant l'opération saisissable « au devis » (RG39) :
        devis → ligne de devis → ligne d'opération portant le temps estimé.
        """
        famille = FamilleProduit.objects.create(nom=FamilleProduit.Nom.BROCHURE)
        produit = Produit.objects.create(famille=famille, nom="Brochure M7")
        composant = Composant.objects.create(
            produit=produit, ordre=1, designation="Corps"
        )
        devis = Devis.objects.create(
            commande=self.commande_spa, produit_catalogue=produit,
            prix_revient=Decimal("0.00"), prix_vente=Decimal("900.00"),
            duree_production=1,
        )
        ligne_devis = LigneDevis.objects.create(devis=devis, composant=composant)
        return LigneOperationDevis.objects.create(
            ligne_devis=ligne_devis, poste=self.poste,
            ordre_execution=1, temps_estime=temps_estime,
        )

    def _saisir(self, donnees):
        return self.client.post("/api/executions-operation/", donnees, format="json")

    def _base_saisie(self, **supplement):
        donnees = {"dossier": self.dossier_spa.id, "poste": self.poste.id, "temps_reel": 10}
        donnees.update(supplement)
        return donnees

    def _cloturer(self, dossier=None):
        return self.client.patch(
            f"/api/dossiers/{(dossier or self.dossier_spa).id}/",
            {"statut_production": "TERMINE"},
            format="json",
        )


class SaisieExecutionReelleTests(_ExecutionReelleMixin, TestCase):
    """Section A : l'exécution réelle consigne ce qui s'est vraiment passé."""

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.chef_spa)

    def test_la_saisie_porte_etape_operateur_quantites_et_incident(self):
        reponse = self._saisir(self._base_saisie(
            etape=self.etape.id,
            operateur=self.chef_spa.id,
            equipe="Équipe 2",
            quantite_produite=4,
            quantite_rejetee=1,
            commentaire="Calage en début de tirage",
            incident="Arrêt machine 10 min (bourrage)",
            statut="EN_COURS",
        ))
        self.assertEqual(reponse.status_code, 201, reponse.data)
        execution = ExecutionOperation.objects.get(id=reponse.data["id"])
        self.assertEqual(execution.etape_id, self.etape.id)
        self.assertEqual(execution.operateur_id, self.chef_spa.id)
        self.assertEqual(execution.equipe, "Équipe 2")
        self.assertEqual(execution.quantite_produite, Decimal("4.00"))
        self.assertEqual(execution.quantite_rejetee, Decimal("1.00"))
        self.assertEqual(execution.incident, "Arrêt machine 10 min (bourrage)")
        self.assertEqual(execution.statut, ExecutionOperation.Statut.EN_COURS)
        # Les libellés exposés à l'interface viennent du backend.
        self.assertEqual(reponse.data["etape_libelle"], "Impression")
        self.assertIsNotNone(reponse.data["operateur_nom"])

    def test_les_champs_complementaires_restant_optionnels(self):
        """Une saisie minimale (dossier, poste, temps réel) doit passer."""
        reponse = self._saisir(
            {"dossier": self.dossier_spa.id, "poste": self.poste.id, "temps_reel": 20}
        )
        self.assertEqual(reponse.status_code, 201, reponse.data)
        execution = ExecutionOperation.objects.get(id=reponse.data["id"])
        self.assertIsNone(execution.etape_id)
        self.assertIsNone(execution.quantite_produite)
        self.assertEqual(execution.commentaire, "")
        self.assertEqual(execution.statut, ExecutionOperation.Statut.PLANIFIEE)

    def test_aucune_execution_ne_se_veut_terminee_sans_validation(self):
        """
        Section E : la création ne peut pas se auto-valider — `valide_par` est
        posé par le backend uniquement.
        """
        reponse = self._saisir(self._base_saisie(
            temps_reel=15, statut="EXECUTEE", valide_par=self.chef_spa.id
        ))
        self.assertEqual(reponse.status_code, 201, reponse.data)
        execution = ExecutionOperation.objects.get(id=reponse.data["id"])
        self.assertIsNone(execution.valide_par_id,
                          "la validation ne s'achète pas par la saisie")


class ModeleExecutionDatesTests(_ExecutionReelleMixin, TestCase):
    """Sections B et D à l'étage du modèle : horodatage piloté par le statut."""

    def test_en_cours_horodate_le_debut_et_efface_la_fin(self):
        execution = self._execution(statut="EN_COURS")
        self.assertIsNotNone(execution.date_debut)
        self.assertIsNone(execution.date_fin)
        self.assertIsNone(execution.duree_ecoulee_minutes)

    def test_executee_complete_les_dates_manquantes(self):
        execution = self._execution(statut="EXECUTEE")
        self.assertIsNotNone(execution.date_debut)
        self.assertIsNotNone(execution.date_fin)
        self.assertGreaterEqual(execution.date_fin, execution.date_debut)

    def test_planifiee_ne_porte_aucune_date(self):
        execution = self._execution(statut="PLANIFIEE")
        self.assertIsNone(execution.date_debut)
        self.assertIsNone(execution.date_fin)

    def test_une_fin_anterieure_au_debut_est_recalee_jamais_gardee(self):
        """Donnée ancienne incohérente : le modèle la corrige à la sauvegarde."""
        debut = timezone.now() - timedelta(minutes=30)
        execution = self._execution(
            statut="EXECUTEE", date_debut=debut, date_fin=debut - timedelta(minutes=5)
        )
        self.assertGreaterEqual(execution.date_fin, execution.date_debut)

    def test_la_duree_ecoulee_se_calcule_sur_les_dates(self):
        debut = timezone.now() - timedelta(minutes=90)
        execution = self._execution(
            statut="EXECUTEE", date_debut=debut, date_fin=debut + timedelta(minutes=90)
        )
        self.assertIsNotNone(execution.duree_ecoulee_minutes)
        self.assertEqual(int(execution.duree_ecoulee_minutes), 90)


class TransitionsExecutionApiTests(_ExecutionReelleMixin, TestCase):
    """Section B : démarrer / terminer — transitions gardées côté backend."""

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.chef_spa)
        self.execution = self._execution()

    def test_demarrer_passe_en_cours_et_horodate_le_debut(self):
        reponse = self._action(self.execution, "demarrer")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.execution.refresh_from_db()
        self.assertEqual(self.execution.statut, ExecutionOperation.Statut.EN_COURS)
        self.assertIsNotNone(self.execution.date_debut)
        self.assertIsNone(self.execution.date_fin)
        self.assertEqual(reponse.data["statut"], "EN_COURS")

    def test_double_demarrage_refuse(self):
        self._action(self.execution, "demarrer")
        self.execution.refresh_from_db()
        debut = self.execution.date_debut
        reponse = self._action(self.execution, "demarrer")
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("statut", reponse.data)
        self.execution.refresh_from_db()
        self.assertEqual(self.execution.date_debut, debut,
                         "le second appel ne rehorodate pas le début")

    def test_terminer_sans_demarrer_refuse(self):
        reponse = self._action(self.execution, "terminer")
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.execution.refresh_from_db()
        self.assertEqual(self.execution.statut, ExecutionOperation.Statut.PLANIFIEE)

    def test_terminer_horodate_la_fin(self):
        self._action(self.execution, "demarrer")
        self.execution.refresh_from_db()
        debut = self.execution.date_debut
        reponse = self._action(self.execution, "terminer")
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.execution.refresh_from_db()
        self.assertEqual(self.execution.statut, ExecutionOperation.Statut.EXECUTEE)
        self.assertIsNotNone(self.execution.date_fin)
        self.assertGreaterEqual(self.execution.date_fin, debut)

    def test_double_cloture_refusee(self):
        self._action(self.execution, "demarrer")
        self._action(self.execution, "terminer")
        self.execution.refresh_from_db()
        fin = self.execution.date_fin
        reponse = self._action(self.execution, "terminer")
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.execution.refresh_from_db()
        self.assertEqual(self.execution.date_fin, fin)

    def test_redemarrer_une_execution_terminee_refuse(self):
        """Une correction passe par la modification, pas par un redémarrage."""
        self._action(self.execution, "demarrer")
        self._action(self.execution, "terminer")
        reponse = self._action(self.execution, "demarrer")
        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_action_inconnue_repond_404(self):
        reponse = self._action(self.execution, "annuler")
        self.assertEqual(reponse.status_code, 404, reponse.data)

    def test_une_fin_anterieure_au_debut_est_refusee_par_lapi(self):
        self._action(self.execution, "demarrer")
        self.execution.refresh_from_db()
        reponse = self.client.patch(
            f"/api/executions-operation/{self.execution.id}/",
            {"date_fin": (self.execution.date_debut - timedelta(minutes=10)).isoformat()},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("date_fin", reponse.data)

    def test_la_correction_de_statut_reste_possible_hors_actions(self):
        """
        Contrat hérité du module 6 (tests.py) : un Chef peut rectifier une
        exécution marquée à tort « Exécutée » en « En cours » via PATCH — les
        gardes de transition appartiennent aux seules actions dédiées.
        """
        execution = self._execution(statut="EXECUTEE")
        reponse = self.client.patch(
            f"/api/executions-operation/{execution.id}/",
            {"temps_reel": 24, "statut": "EN_COURS"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        execution.refresh_from_db()
        self.assertEqual(execution.statut, ExecutionOperation.Statut.EN_COURS)
        self.assertIsNone(execution.date_fin)


class ControleQuantitesTests(_ExecutionReelleMixin, TestCase):
    """Section C : quantités cohérentes, productions partielles admises."""

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.chef_spa)

    def _saisir_quantites(self, produite=None, rejetee=None):
        supplement = {}
        if produite is not None:
            supplement["quantite_produite"] = produite
        if rejetee is not None:
            supplement["quantite_rejetee"] = rejetee
        return self._saisir(self._base_saisie(**supplement))

    def test_une_quantite_negative_est_refusee(self):
        reponse = self._saisir_quantites(produite=-5)
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("quantite_produite", reponse.data)

    def test_le_rejet_ne_peut_depasser_la_production(self):
        reponse = self._saisir_quantites(produite=3, rejetee=4)
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("quantite_rejetee", reponse.data)

    def test_les_productions_partielles_sadditionnent(self):
        """10 attendus : 4 puis 5 produits passent, le cumul reste sous la commande."""
        self.assertEqual(self._saisir_quantites(produite=4, rejetee=1).status_code, 201)
        self.assertEqual(self._saisir_quantites(produite=5).status_code, 201)
        cumul = self.dossier_spa.executions_operation.aggregate(
            total=Sum("quantite_produite")
        )["total"]
        self.assertEqual(cumul, Decimal("9.00"))

    def test_le_cumul_ne_peut_depasser_la_quantite_commandee(self):
        self.assertEqual(self._saisir_quantites(produite=8).status_code, 201)
        reponse = self._saisir_quantites(produite=5)
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("quantite_produite", reponse.data)
        self.assertEqual(
            self.dossier_spa.executions_operation.count(), 1,
            "une saisie refusée ne laisse aucune trace partielle",
        )

    def test_une_correction_de_quantite_reste_plafonnee(self):
        execution = self._execution(quantite_produite=Decimal("2.00"))
        reponse = self.client.patch(
            f"/api/executions-operation/{execution.id}/",
            {"quantite_produite": 50},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        execution.refresh_from_db()
        self.assertEqual(execution.quantite_produite, Decimal("2.00"))


class NotionsDeTempsDistinctesTests(_ExecutionReelleMixin, TestCase):
    """Section D : estimé, temps machine déclaré, durée écoulée — jamais fusionnés."""

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.chef_spa)

    def test_les_trois_notions_coexistent_sans_ecraser_lestime(self):
        ligne = self._gamme_au_devis(temps_estime=Decimal("60.00"))
        debut = timezone.now() - timedelta(minutes=90)
        reponse = self._saisie_avec_ligne(ligne, debut)
        self.assertEqual(reponse.status_code, 201, reponse.data)
        self.assertEqual(Decimal(reponse.data["temps_reel"]), Decimal("45.00"))
        self.assertEqual(int(reponse.data["duree_ecoulee_minutes"]), 90)
        ligne.refresh_from_db()
        self.assertEqual(
            ligne.temps_estime, Decimal("60.00"),
            "la saisie réelle ne réécrit jamais l'engagement du devis (RG39)",
        )

    def test_la_duree_ecoulee_est_en_lecture_seule(self):
        execution = self._execution(
            statut="EXECUTEE",
            date_debut=timezone.now() - timedelta(minutes=40),
            date_fin=timezone.now(),
        )
        reponse = self.client.patch(
            f"/api/executions-operation/{execution.id}/",
            {"duree_ecoulee_minutes": 5},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(int(reponse.data["duree_ecoulee_minutes"]), 40)

    def _saisie_avec_ligne(self, ligne, debut):
        return self.client.post(
            "/api/executions-operation/",
            {
                "dossier": self.dossier_spa.id,
                "ligne_operation_devis": ligne.id,
                "poste": self.poste.id,
                "temps_reel": 45,
                "date_debut": debut.isoformat(),
                "date_fin": (debut + timedelta(minutes=90)).isoformat(),
                "statut": "EXECUTEE",
            },
            format="json",
        )

    def test_la_ligne_operation_doit_appartenir_au_dossier(self):
        ligne = self._gamme_au_devis()
        reponse = self.client.post(
            "/api/executions-operation/",
            {
                "dossier": self.dossier_spb.id,
                "ligne_operation_devis": ligne.id,
                "poste": self.poste.id,
                "temps_reel": 10,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)


class RattachementEtapeTests(_ExecutionReelleMixin, TestCase):
    """Section A (lien B6 débloqué) : exécution → étape réellement contrôlé."""

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.chef_spa)

    def test_une_etape_dun_autre_dossier_est_refusee(self):
        etape_spb = EtapeProduction.objects.create(
            dossier=self.dossier_spb, ordre=1, libelle="Reliure SPB"
        )
        reponse = self._saisir(self._base_saisie(etape=etape_spb.id))
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("etape", reponse.data)

    def test_le_poste_doit_correspondre_a_celui_de_l_etape(self):
        autre_poste = PosteDeCharge.objects.create(
            nom="Relieuse M7", cout_horaire=Decimal("40.00")
        )
        reponse = self._saisir(
            {"dossier": self.dossier_spa.id, "poste": autre_poste.id,
             "temps_reel": 10, "etape": self.etape.id}
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("poste", reponse.data)

    def test_letape_rattachee_survit_a_la_suppression_de_l_etape(self):
        """SET_NULL : supprimer l'étape ne perd pas l'exécution (historique)."""
        execution = self._execution(etape=self.etape)
        self.etape.delete()
        execution.refresh_from_db()
        self.assertIsNone(execution.etape_id)
        self.assertTrue(ExecutionOperation.objects.filter(pk=execution.pk).exists())


class ValidationChefAtelierTests(_ExecutionReelleMixin, TestCase):
    """Section E : validation réellement appliquée côté backend, dans l'atelier."""

    def test_le_chef_de_son_atelier_valide(self):
        execution = self._execution(statut="EXECUTEE")
        reponse = self._action(execution, "valider", user=self.chef_spa)
        self.assertEqual(reponse.status_code, 200, reponse.data)
        execution.refresh_from_db()
        self.assertEqual(execution.valide_par_id, self.chef_spa.id)
        self.assertIsNotNone(execution.date_validation)

    def test_double_validation_refusee(self):
        execution = self._execution(statut="EXECUTEE")
        self._action(execution, "valider", user=self.chef_spa)
        reponse = self._action(execution, "valider", user=self.admin)
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("valide_par", reponse.data)
        execution.refresh_from_db()
        self.assertEqual(execution.valide_par_id, self.chef_spa.id)

    def test_on_ne_valide_pas_une_execution_non_terminee(self):
        execution = self._execution(statut="EN_COURS")
        reponse = self._action(execution, "valider", user=self.chef_spa)
        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_agent_sdo_et_magasinier_ne_peuvent_pas_agir(self):
        """Aucun droit nouveau : SDO et Magasinier restent en lecture."""
        execution = self._execution(statut="EXECUTEE")
        for role in (self.agent, self.magasinier):
            reponse = self._action(execution, "valider", user=role)
            self.assertEqual(reponse.status_code, 403, (role.role, reponse.data))
        reponse = self._action(self._execution(), "demarrer", user=self.agent)
        self.assertEqual(reponse.status_code, 403, reponse.data)

    def test_un_chef_d_un_autre_atelier_ne_voit_pas_l_execution(self):
        """RG17 : hors périmètre, c'est un 404 — jamais un accès global."""
        execution_spb = self._execution(dossier=self.dossier_spb, statut="EXECUTEE")
        reponse = self._action(execution_spb, "valider", user=self.chef_spa)
        self.assertEqual(reponse.status_code, 404, reponse.data)
        execution_spb.refresh_from_db()
        self.assertIsNone(execution_spb.valide_par_id)

    def test_un_chef_sans_atelier_ne_peut_rien_ecrire(self):
        execution = self._execution()
        reponse = self._action(execution, "demarrer", user=self.chef_zero)
        self.assertEqual(reponse.status_code, 404, reponse.data)
        execution.refresh_from_db()
        self.assertEqual(execution.statut, ExecutionOperation.Statut.PLANIFIEE)

    def test_l_admin_valide_dans_les_deux_ateliers(self):
        execution_spb = self._execution(dossier=self.dossier_spb, statut="EXECUTEE")
        reponse = self._action(execution_spb, "valider", user=self.admin)
        self.assertEqual(reponse.status_code, 200, reponse.data)
        execution_spb.refresh_from_db()
        self.assertEqual(execution_spb.valide_par_id, self.admin.id)

    def test_la_validation_ne_sachete_pas_par_un_patch(self):
        execution = self._execution(statut="EXECUTEE")
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self.client.patch(
            f"/api/executions-operation/{execution.id}/",
            {"valide_par": self.admin.id, "date_validation": timezone.now().isoformat()},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        execution.refresh_from_db()
        self.assertIsNone(execution.valide_par_id)
        self.assertIsNone(execution.date_validation)


class TracabiliteExecutionTests(_ExecutionReelleMixin, TestCase):
    """Section F : correction tracée, notification du mécanisme existant."""

    def test_la_correction_horodate_l_auteur_sans_effacer_la_saisie(self):
        execution = self._execution()  # saisie ORM : aucun auteur d'origine
        date_saisie = execution.date_saisie
        self.client.force_authenticate(user=self.admin)
        reponse = self.client.patch(
            f"/api/executions-operation/{execution.id}/",
            {"temps_reel": 15},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        execution.refresh_from_db()
        self.assertEqual(execution.temps_reel, Decimal("15.00"))
        self.assertEqual(execution.modifie_par_id, self.admin.id)
        self.assertIsNotNone(execution.date_modification)
        self.assertIsNone(execution.utilisateur_id,
                          "l'auteur d'origine n'est jamais inventé par la correction")
        self.assertEqual(execution.date_saisie, date_saisie,
                         "la date de saisie d'origine n'est pas réécrite")

    def test_l_auteur_d_origine_reste_celui_qui_a_saisi(self):
        self.client.force_authenticate(user=self.chef_spa)
        reponse = self._saisir(self._base_saisie(temps_reel=12))
        self.assertEqual(reponse.status_code, 201, reponse.data)
        execution = ExecutionOperation.objects.get(id=reponse.data["id"])
        self.assertEqual(execution.utilisateur_id, self.chef_spa.id)

        self.client.force_authenticate(user=self.admin)
        self.client.patch(
            f"/api/executions-operation/{execution.id}/", {"temps_reel": 18}, format="json"
        )
        execution.refresh_from_db()
        self.assertEqual(execution.utilisateur_id, self.chef_spa.id)
        self.assertEqual(execution.modifie_par_id, self.admin.id)

    def test_le_client_ne_peut_pas_imposer_le_correcteur(self):
        execution = self._execution()
        self.client.force_authenticate(user=self.admin)
        self.client.patch(
            f"/api/executions-operation/{execution.id}/",
            {"modifie_par": self.agent.id, "temps_reel": 22},
            format="json",
        )
        execution.refresh_from_db()
        self.assertEqual(execution.modifie_par_id, self.admin.id)

    def test_chaque_transition_notifie_les_destinataires_existants(self):
        """
        Section F : le journal de statut déjà en place (signals notifications,
        RG18/RG35) reste la seule trace — aucun second système d'audit créé.
        """
        execution = self._execution()
        self.client.force_authenticate(user=self.chef_spa)
        self._action(execution, "demarrer")
        for destinataire in (self.admin, self.agent, self.chef_spa):
            self.assertTrue(
                Notification.objects.filter(
                    destinataire=destinataire,
                    categorie=Notification.Categorie.ETAPE,
                    reference_objet_id=execution.id,
                ).exists(),
                f"{destinataire.username} doit être informé du changement de statut",
            )


class GardeClotureDossierTests(_ExecutionReelleMixin, TestCase):
    """Section G : le dossier ne se clôt pas sur une production inachevée."""

    def setUp(self):
        super().setUp()
        self.client.force_authenticate(user=self.admin)

    def test_une_execution_en_cours_empeche_la_cloture(self):
        self._execution(statut="EN_COURS")
        reponse = self._cloturer()
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("statut_production", reponse.data)
        self.dossier_spa.refresh_from_db()
        self.assertNotEqual(self.dossier_spa.statut_production, DossierFabrication.Statut.TERMINE)

    def test_une_execution_validee_empeche_aussi_la_cloture(self):
        self._execution(statut="EXECUTEE")
        self.assertEqual(self._cloturer().status_code, 400)
        execution = self.dossier_spa.executions_operation.get()
        self._action(execution, "valider", user=self.chef_spa)
        reponse = self._cloturer()
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.dossier_spa.refresh_from_db()
        self.assertEqual(self.dossier_spa.statut_production, DossierFabrication.Statut.TERMINE)

    def test_une_etape_en_cours_empeche_la_cloture(self):
        EtapeProduction.objects.create(
            dossier=self.dossier_spa, ordre=2, libelle="Reliure",
            statut=EtapeProduction.Statut.EN_COURS,
        )
        reponse = self._cloturer()
        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_les_etapes_a_faire_ne_bloquent_pas_comme_avant(self):
        """
        Régression volontairement protégée (tests.py) : les étapes « À faire »
        et l'absence d'exécution laissent la clôture ouverte — aucune règle
        nouvelle non documentée n'est imposée à l'atelier.
        """
        EtapeProduction.objects.create(
            dossier=self.dossier_spa, ordre=2, libelle="Attente"
        )
        reponse = self._cloturer()
        self.assertEqual(reponse.status_code, 200, reponse.data)

    def test_un_dossier_cloture_n_accepte_plus_de_saisie(self):
        self.assertEqual(self._cloturer().status_code, 200)
        reponse = self._saisir(
            {"dossier": self.dossier_spa.id, "poste": self.poste.id, "temps_reel": 5}
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("dossier", reponse.data)

    def test_un_dossier_cloture_refuse_l_ajout_et_la_modification_d_une_etape(self):
        self.assertEqual(self._cloturer().status_code, 200)
        nombre_initial = self.dossier_spa.etapes.count()
        creation = self.client.post(
            "/api/etapes/",
            {"dossier": self.dossier_spa.id, "ordre": 2, "libelle": "Ajout interdit"},
            format="json",
        )
        self.assertEqual(creation.status_code, 400, creation.data)
        self.assertIn("dossier", creation.data)
        self.assertEqual(self.dossier_spa.etapes.count(), nombre_initial)

        modification = self.client.patch(
            f"/api/etapes/{self.etape.id}/",
            {"libelle": "Modification interdite"},
            format="json",
        )
        self.assertEqual(modification.status_code, 400, modification.data)
        self.etape.refresh_from_db()
        self.assertEqual(self.etape.libelle, "Impression")

    def test_un_dossier_cloture_refuse_demarrer_et_terminer(self):
        execution = self._execution()
        self.assertEqual(self._cloturer().status_code, 200)
        for action in ("demarrer", "terminer"):
            reponse = self._action(execution, action, user=self.admin)
            self.assertEqual(reponse.status_code, 400, (action, reponse.data))

    def test_une_commande_annulee_ne_progression_plus(self):
        Commande.objects.filter(pk=self.commande_spa.pk).update(
            statut=Commande.Statut.ANNULEE
        )
        execution = self._execution()
        reponse = self._action(execution, "demarrer", user=self.chef_spa)
        self.assertEqual(reponse.status_code, 400, reponse.data)

    def test_la_production_reste_modifiable_tant_que_le_dossier_est_ouvert(self):
        """La garde porte sur la clôture, pas sur la correction (section F)."""
        self._execution(statut="EN_COURS")
        execution = self._execution(statut="EXECUTEE")
        reponse = self.client.patch(
            f"/api/executions-operation/{execution.id}/", {"temps_reel": 33}, format="json"
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
