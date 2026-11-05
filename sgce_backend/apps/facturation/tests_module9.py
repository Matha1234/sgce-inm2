"""
Tests MODULE 9 — Facturation et paiements : suivi d'encaissement journalise.

Couvre les fonctionnalités reellement implémentées sous la decision §3
Cas C (regle partiels/integral non determinable) :

- enrichissement du PATCH statut_paiement (date, reference, mode, motif,
  justificatif) SANS casser le contrat P2 (PATCH minimal -> 200) ;
- journalisation append-only de chaque constatation (auteur/serveur, etat
  precedent, montant fige) ;
- refus des doubles emplois, des dates incoherentes, du motif manquant sur
  IMPAYEE ;
- permissions inchangees (ecriture = Agent SDO/Admin ; historique en lecture
  pour les roles ayant deja acces aux factures ; justificatif protege) ;
- aucune modification du montant initial de la facture (§5 general).
"""

from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.commandes.models import Atelier, Commande, DossierFabrication, OrganismeClient
from apps.utilisateurs.models import Utilisateur

from .models import EncaissementFacture, Facture
from .services import inscrire_changement_statut_paiement


def _facture(agent, montant="1500.00", type_facture=Facture.TypeFacture.PROFORMA):
    atelier = Atelier.objects.create(nom=Atelier.Nom.SPA)
    organisme = OrganismeClient.objects.create(
        nom="Client M9", type=OrganismeClient.TypeOrganisme.PARTICULIER
    )
    commande = Commande.objects.create(organisme=organisme, quantite=10, cree_par=agent)
    dossier = DossierFabrication.objects.create(
        commande=commande,
        atelier=atelier,
        statut_production=DossierFabrication.Statut.TERMINE,
    )
    return Facture.objects.create(
        dossier=dossier,
        type_facture=type_facture,
        montant=Decimal(montant),
        emise_par=agent,
    )


class EncaissementSuiviApiTests(TestCase):
    """Le PATCH existant reste le contrat P2, enrichi des champs de constatation."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-m9", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-m9", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.facture = _facture(self.agent)

    def test_patch_minimal_p2_toujours_valide_et_journalise(self):
        """Le contrat P2 (PATCH sans autre champ) passe ET journalise desormais."""
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(reponse.data["statut_paiement"], Facture.StatutPaiement.PAYEE)
        ecriture = EncaissementFacture.objects.get(facture=self.facture)
        self.assertEqual(ecriture.ancien_statut, Facture.StatutPaiement.EN_ATTENTE)
        self.assertEqual(ecriture.nouveau_statut, Facture.StatutPaiement.PAYEE)
        self.assertEqual(ecriture.montant_constate, Decimal("1500.00"))
        self.assertEqual(ecriture.enregistre_par, self.agent)

    def test_constatation_enrichie_journalise_tous_les_champs(self):
        self.client.force_authenticate(user=self.agent)
        hier = (timezone.localdate() - timedelta(days=1)).isoformat()
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {
                "statut_paiement": Facture.StatutPaiement.PAYEE,
                "date_paiement": hier,
                "reference": "CHQ-0001",
                "mode_paiement": EncaissementFacture.ModePaiement.CHEQUE,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        ecriture = EncaissementFacture.objects.get(facture=self.facture)
        self.assertEqual(ecriture.date_paiement.isoformat(), hier)
        self.assertEqual(ecriture.reference, "CHQ-0001")
        self.assertEqual(ecriture.mode_paiement, EncaissementFacture.ModePaiement.CHEQUE)

    def test_impaye_sans_motif_refuse(self):
        """§4 : une constatation defavorable doit etre motivee."""
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.IMPAYEE},
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("note", reponse.data)
        self.facture.refresh_from_db()
        self.assertEqual(self.facture.statut_paiement, Facture.StatutPaiement.EN_ATTENTE)

    def test_impaye_avec_motif_accepte(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {
                "statut_paiement": Facture.StatutPaiement.IMPAYEE,
                "note": "Client non solvable en attente de relance",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        ecriture = EncaissementFacture.objects.get(facture=self.facture)
        self.assertEqual(ecriture.nouveau_statut, Facture.StatutPaiement.IMPAYEE)
        self.assertIn("relance", ecriture.note)

    def test_double_constatation_identique_refusee(self):
        """§5 : empecher les doubles enregistrements."""
        self.client.force_authenticate(user=self.agent)
        premier = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE},
            format="json",
        )
        self.assertEqual(premier.status_code, 200, premier.data)
        second = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE},
            format="json",
        )
        self.assertEqual(second.status_code, 400, second.data)
        self.assertEqual(EncaissementFacture.objects.filter(facture=self.facture).count(), 1)

    def test_date_paiement_future_refusee(self):
        self.client.force_authenticate(user=self.agent)
        demain = (timezone.localdate() + timedelta(days=2)).isoformat()
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {
                "statut_paiement": Facture.StatutPaiement.PAYEE,
                "date_paiement": demain,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("date_paiement", reponse.data)

    def test_date_paiement_antérieure_a_l_emission_refusee(self):
        self.client.force_authenticate(user=self.agent)
        passe = (timezone.localdate() - timedelta(days=30)).isoformat()
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {
                "statut_paiement": Facture.StatutPaiement.PAYEE,
                "date_paiement": passe,
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("date_paiement", reponse.data)

    def test_mode_paiement_invalide_refuse(self):
        """§7 : le mode est valide cote backend."""
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {
                "statut_paiement": Facture.StatutPaiement.PAYEE,
                "mode_paiement": "BITCOIN",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("mode_paiement", reponse.data)

    def test_montant_initial_de_la_facture_immuable(self):
        """§5 general : aucun calcul ne modifie le montant de la piece."""
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE, "montant": "1.00"},
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.facture.refresh_from_db()
        self.assertEqual(self.facture.montant, Decimal("1500.00"))

    def test_auteur_imposable_par_le_client_inerte(self):
        """§9 : un client ne peut pas changer l'auteur du paiement."""
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {
                "statut_paiement": Facture.StatutPaiement.PAYEE,
                "enregistre_par": self.chef.id,
                "date_enregistrement": "2020-01-01T00:00:00Z",
            },
            format="json",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        ecriture = EncaissementFacture.objects.get(facture=self.facture)
        self.assertEqual(ecriture.enregistre_par, self.agent)
        self.assertGreater(ecriture.date_enregistrement, timezone.now() - timedelta(minutes=5))

    def test_ecriture_encaissement_reservee_agent_sdo(self):
        """§9 : aucune droit nouveau — l'ecriture reste IsAgentSDO (P2)."""
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE},
            format="json",
        )
        self.assertEqual(reponse.status_code, 403)
        self.assertEqual(EncaissementFacture.objects.count(), 0)


class HistoriqueEncaissementTests(TestCase):
    """§4 : l'historique des constatations est consultable et complet."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-m9-hist", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-m9-hist", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.facture = _facture(self.agent, type_facture=Facture.TypeFacture.DEFINITIVE)

    def _url_historique(self):
        return f"/api/factures/{self.facture.id}/encaissements/"

    def test_historique_vide_apres_emission(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get(self._url_historique())
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(len(reponse.data), 0)

    def test_historique_presente_deux_constatations_ordonnees(self):
        inscrire_changement_statut_paiement(
            self.facture.pk,
            Facture.StatutPaiement.IMPAYEE,
            utilisateur=self.agent,
            note="Premiere relance impayee",
        )
        inscrire_changement_statut_paiement(
            self.facture.pk,
            Facture.StatutPaiement.PAYEE,
            utilisateur=self.agent,
            reference="VIR-77",
            mode_paiement=EncaissementFacture.ModePaiement.VIREMENT,
        )
        self.client.force_authenticate(user=self.chef)
        reponse = self.client.get(self._url_historique())
        self.assertEqual(reponse.status_code, 200, reponse.data)
        self.assertEqual(len(reponse.data), 2)
        recente, ancienne = reponse.data
        self.assertEqual(recente["nouveau_statut"], Facture.StatutPaiement.PAYEE)
        self.assertEqual(recente["ancien_statut"], Facture.StatutPaiement.IMPAYEE)
        self.assertEqual(recente["reference"], "VIR-77")
        self.assertEqual(ancienne["nouveau_statut"], Facture.StatutPaiement.IMPAYEE)
        self.assertIn("relance", ancienne["note"])
        self.assertIsNotNone(ancienne["auteur_nom"])
        # Le chemin du fichier n'est jamais expose (§7).
        self.assertNotIn("justificatif", ancienne)

    def test_historique_exige_authentification(self):
        reponse = self.client.get(self._url_historique())
        self.assertIn(reponse.status_code, (401, 403))


class JustificatifEncaissementTests(TestCase):
    """§7 : justificatif stocke hors portee publique, types/size valides."""

    def setUp(self):
        self.client = APIClient()
        self.agent = Utilisateur.objects.create_user(
            username="agent-m9-just", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.chef = Utilisateur.objects.create_user(
            username="chef-m9-just", password="x", role=Utilisateur.Role.CHEF_ATELIER
        )
        self.facture = _facture(self.agent, type_facture=Facture.TypeFacture.DEFINITIVE)

    def _telecharger(self, ecriture, utilisateur):
        self.client.force_authenticate(user=utilisateur)
        return self.client.get(
            f"/api/factures/{self.facture.id}/encaissements/{ecriture.pk}/justificatif/"
        )

    def test_justificatif_valide_enregistre_et_retelechargeable(self):
        fichier = SimpleUploadedFile(
            "recu-virement.pdf", b"%PDF-1.4 contenu test", content_type="application/pdf"
        )
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {"statut_paiement": Facture.StatutPaiement.PAYEE, "justificatif": fichier},
            format="multipart",
        )
        self.assertEqual(reponse.status_code, 200, reponse.data)
        ecriture = EncaissementFacture.objects.get(facture=self.facture)
        self.assertTrue(ecriture.justificatif)
        self.assertIn("prive/just/", ecriture.justificatif.name.replace("\\", "/"))
        telechargement = self._telecharger(ecriture, self.agent)
        self.assertEqual(telechargement.status_code, 200)
        telechargement.close()

    def test_justificatif_reserve_aux_roles_facturation(self):
        _, ecriture = inscrire_changement_statut_paiement(
            self.facture.pk,
            Facture.StatutPaiement.PAYEE,
            utilisateur=self.agent,
            justificatif=SimpleUploadedFile("recu.pdf", b"%PDF test"),
        )
        reponse = self._telecharger(ecriture, self.chef)
        self.assertEqual(reponse.status_code, 403)

    def test_extension_interdite_refusee(self):
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.patch(
            f"/api/factures/{self.facture.id}/",
            {
                "statut_paiement": Facture.StatutPaiement.PAYEE,
                "justificatif": SimpleUploadedFile("malware.exe", b"MZ"),
            },
            format="multipart",
        )
        self.assertEqual(reponse.status_code, 400, reponse.data)
        self.assertIn("justificatif", reponse.data)

    def test_historique_signale_la_presence_du_justificatif(self):
        inscrire_changement_statut_paiement(
            self.facture.pk,
            Facture.StatutPaiement.PAYEE,
            utilisateur=self.agent,
            justificatif=SimpleUploadedFile("cheque.jpg", b"JPEG data"),
        )
        self.client.force_authenticate(user=self.agent)
        reponse = self.client.get(f"/api/factures/{self.facture.id}/encaissements/")
        self.assertTrue(reponse.data[0]["a_justificatif"])


class JournalAppendSeulTests(TestCase):
    """§4 : aucune suppression ni modification silencieuse des ecritures."""

    def setUp(self):
        self.agent = Utilisateur.objects.create_user(
            username="agent-m9-journal", password="x", role=Utilisateur.Role.AGENT_SDO
        )
        self.facture = _facture(self.agent)

    def test_ecriture_inmodifiable(self):
        _, ecriture = inscrire_changement_statut_paiement(
            self.facture.pk,
            Facture.StatutPaiement.PAYEE,
            utilisateur=self.agent,
        )
        ecriture.note = "reinterpretation"
        with self.assertRaises(ValidationError):
            ecriture.save()

    def test_ecriture_nonsupprimable(self):
        _, ecriture = inscrire_changement_statut_paiement(
            self.facture.pk,
            Facture.StatutPaiement.PAYEE,
            utilisateur=self.agent,
        )
        with self.assertRaises(ValidationError):
            ecriture.delete()
        self.assertEqual(EncaissementFacture.objects.count(), 1)

    def test_statut_inconnu_refuse_par_le_service(self):
        with self.assertRaises(ValidationError):
            inscrire_changement_statut_paiement(
                self.facture.pk, "REMBOURSEE", utilisateur=self.agent
            )
