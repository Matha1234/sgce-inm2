import os
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import FileExtensionValidator
from django.db import models
from django.utils import timezone

from apps.commandes.models import DossierFabrication, SequenceCounter

# Justificatifs module 9 (§7) : stockes sous MEDIA_ROOT/prive/ via le
# prefixe d'upload_to — stockage par defaut du projet, aucun chemin fige en
# migration. nginx sert /media/ sans authentification : un blocage explicite
# (location ^~ /media/prive/) protege ce sous-dossier, et le telechargement
# passe exclusivement par l'endpoint API authentifie.
EXTENSIONS_JUSTIFICATIF = ["pdf", "jpg", "jpeg", "png", "webp"]
TAILLE_JUSTIFICATIF_MAX = 5 * 1024 * 1024


def chemin_justificatif(instance, nom_fichier):
    """Chemin par facture, court (storage Oracle) et trace (module 9, §7)."""
    return os.path.join("prive", "just", f"f{instance.facture_id}", nom_fichier)


class Facture(models.Model):
    """
    Facture liee a un dossier de fabrication (RG12 : un dossier peut donner
    lieu a plusieurs factures - proforma puis definitive). La facture
    definitive ne peut etre emise qu'apres la fin de la production (RG13),
    verification faite dans le serializer.
    """

    class TypeFacture(models.TextChoices):
        PROFORMA = "PROFORMA", "Facture proforma"
        DEFINITIVE = "DEFINITIVE", "Facture définitive"

    class StatutPaiement(models.TextChoices):
        EN_ATTENTE = "EN_ATTENTE", "En attente"
        PAYEE = "PAYEE", "Payée"
        IMPAYEE = "IMPAYEE", "Impayée"

    dossier = models.ForeignKey(
        DossierFabrication, on_delete=models.PROTECT, related_name="factures"
    )
    numero_facture = models.CharField(max_length=20, unique=True, blank=True)
    type_facture = models.CharField(
        max_length=15, choices=TypeFacture.choices, default=TypeFacture.PROFORMA
    )
    montant = models.DecimalField(max_digits=12, decimal_places=2)
    statut_paiement = models.CharField(
        max_length=15, choices=StatutPaiement.choices, default=StatutPaiement.EN_ATTENTE,
        help_text="Statut de paiement de la facture.",
    )
    date_facture = models.DateTimeField(auto_now_add=True)
    emise_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True,
        related_name="factures_emises",
    )

    class Meta:
        db_table = "factures"
        ordering = ["-date_facture"]

    def __str__(self):
        return f"{self.numero_facture} ({self.get_type_facture_display()})"

    def save(self, *args, **kwargs):
        if not self.numero_facture:
            annee = timezone.now().year
            prefixe = "PRO" if self.type_facture == self.TypeFacture.PROFORMA else "DEF"
            compteur = SequenceCounter.prochain(f"{prefixe}-{annee}")
            self.numero_facture = f"{prefixe}-{annee}-{compteur:04d}"
        super().save(*args, **kwargs)


class EncaissementFacture(models.Model):
    """
    Journal append-only des constatations de paiement d'une facture
    (module 9, §4 et §5).

    Decision §3 — Cas C : ni le code ni les documents de l'INM ne confirment
    les paiements partiels ni n'imposent le reglement integral. Ce journal
    n'invente donc AUCUNE regle comptable : il trace fidelement chaque
    changement de `statut_paiement` (auteur, date serveur, motif, reference,
    mode, justificatif) sans calculer de solde ni imposer de statut
    intermediaire. Il reste compatible avec la decision future :
      - Cas A (partiels) : une table Paiement viendra s'y ajouter, ce journal
        conservant l'historique des constatations deja faites ;
      - Cas B (integral) : ce journal est la piece complete du suivi.

    mecanisme d'audit du projet (module 8) : memes garanties que
    CorrectionControlePrixRevient — insertion seule, auteur et horodatage
    poses cote serveur, justification obligatoire pour une constatation
    defavorable, aucun remplacement silencieux d'un justificatif.
    """

    class ModePaiement(models.TextChoices):
        VIREMENT = "VIREMENT", "Virement bancaire"
        CHEQUE = "CHEQUE", "Chèque"
        ESPECES = "ESPECES", "Espèces"
        AUTRE = "AUTRE", "Autre mode"

    facture = models.ForeignKey(
        Facture, on_delete=models.PROTECT, related_name="encaissements"
    )
    ancien_statut = models.CharField(max_length=15, choices=Facture.StatutPaiement.choices)
    nouveau_statut = models.CharField(max_length=15, choices=Facture.StatutPaiement.choices)
    montant_constate = models.DecimalField(
        max_digits=12, decimal_places=2,
        help_text="Montant de la facture constate regle au moment de la "
                  "journalisation (piece unique par facture a ce jour : egal "
                  "au montant facture ; aucun solde calcule — decision §3).",
    )
    date_paiement = models.DateField(
        help_text="Date de reglement declaree par l'agent (jamais posterieure "
                  "au jour de la saisie, jamais anterieure a la facture).",
    )
    reference = models.CharField(
        max_length=50, blank=True,
        help_text="Reference de la piece recue (cheque, virement...) - facultative.",
    )
    mode_paiement = models.CharField(
        max_length=10, choices=ModePaiement.choices, blank=True,
        help_text="Facultatif : aucune liste de modes n'existe dans le projet, "
                  "cette liste est une hypothese documentee (module 9, §14).",
    )
    note = models.CharField(
        max_length=255, blank=True,
        help_text="Motif obligatoire quand la constatation est defavorable "
                  "(IMPAYEE) - trace d'une annulation ou regularisation §8.",
    )
    justificatif = models.FileField(
        upload_to=chemin_justificatif, null=True, blank=True,
        validators=[FileExtensionValidator(allowed_extensions=EXTENSIONS_JUSTIFICATIF)],
        max_length=255,
        help_text="Piece justificative numerisee (pdf/jpg/png/webp, 5 Mo max), "
                  "jamais publique : telechargement par endpoint authentifie.",
    )
    enregistre_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="encaissements_enregistres",
        help_text="Pose cote serveur uniquement — jamais pris du client (§9).",
    )
    date_enregistrement = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "factures_encaissements"
        verbose_name = "Constatation d'encaissement"
        verbose_name_plural = "Historique des encaissements"
        ordering = ["-date_enregistrement"]
        indexes = [models.Index(fields=["facture", "-date_enregistrement"])]

    def __str__(self):
        return (
            f"Encaissement {self.facture_id} : "
            f"{self.ancien_statut} -> {self.nouveau_statut} le {self.date_enregistrement:%Y-%m-%d}"
        )

    def clean(self):
        errors = {}
        if self.nouveau_statut == Facture.StatutPaiement.IMPAYEE and not (self.note or "").strip():
            errors["note"] = (
                "Le motif est obligatoire quand une facture est constatee impayee."
            )
        if self.montant_constate is not None:
            if self.montant_constate < 0:
                errors["montant_constate"] = "Le montant constate ne peut pas etre negatif."
            elif self.montant_constate == 0:
                errors["montant_constate"] = (
                    "Aucune regle existante n'autorise une constatation nulle."
                )
            elif self.montant_constate != self.montant_constate.quantize(Decimal("0.01")):
                errors["montant_constate"] = "Precision monetaire : 2 decimales maximum."
        if self.justificatif and self.justificatif.size > TAILLE_JUSTIFICATIF_MAX:
            errors["justificatif"] = "Le justificatif ne peut pas depasser 5 Mo."
        if errors:
            raise ValidationError(errors)

    def save(self, *args, **kwargs):
        self.full_clean()
        if self.pk is not None:
            raise ValidationError(
                "Une ecriture d'encaissement est en lecture seule : "
                "corriger un paiement passe par une nouvelle constatation "
                "motives, pas par la modification de l'historique."
            )
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError(
            "Une ecriture d'historique des encaissements ne peut pas etre supprimee."
        )