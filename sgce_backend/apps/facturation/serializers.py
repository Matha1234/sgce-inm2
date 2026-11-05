from rest_framework import serializers

from apps.commandes.models import DossierFabrication

from .models import (
    EncaissementFacture,
    EXTENSIONS_JUSTIFICATIF,
    Facture,
    TAILLE_JUSTIFICATIF_MAX,
)
from .services import inscrire_changement_statut_paiement


class FactureSerializer(serializers.ModelSerializer):
    dossier_numero = serializers.CharField(source="dossier.numero_dossier", read_only=True)
    commande_numero = serializers.CharField(source="dossier.commande.numero", read_only=True)

    class Meta:
        model = Facture
        fields = [
            "id", "dossier", "dossier_numero", "commande_numero",
            "numero_facture", "type_facture", "montant", "statut_paiement",
            "date_facture", "emise_par",
        ]
        read_only_fields = ["numero_facture", "date_facture", "emise_par"]

    def validate(self, attrs):
        """RG13 : la facture definitive ne peut etre emise qu'apres la fin de la production."""
        dossier = attrs.get("dossier") or getattr(self.instance, "dossier", None)
        type_facture = attrs.get("type_facture", getattr(self.instance, "type_facture", None))

        if (
            dossier
            and type_facture == Facture.TypeFacture.DEFINITIVE
            and dossier.statut_production != DossierFabrication.Statut.TERMINE
        ):
            raise serializers.ValidationError(
                {
                    "type_facture": (
                        "Une facture définitive ne peut être émise qu'après "
                        "validation complète de la production (RG13)."
                    )
                }
            )
        return attrs


class FacturePaiementSerializer(serializers.ModelSerializer):
    """
    P2 : `statut_paiement` etait defini sur le modele (EN_ATTENTE / PAYEE /
    IMPAYEE) mais absent du serializer, et la fiche facture n'etait exposee
    qu'en lecture : le suivi d'un encaissement etait donc impossible, ni visible
    ni modifiable — d'ou une facture soldee qui reste « en attente » a vie.

    Une facture emise n'est pas modifiable (montant, dossier, type) : seul son
    statut de paiement peut evoluer.

    Module 9 (§4, §9) : le contrat est enrichi des elements de
    constatation (date, reference, mode, motif, justificatif) — tous
    FACULTATIFS pour menager le contrat P2 existant
    (PATCH {"statut_paiement": "PAYEE"} sans autre champ doit rester 200).
    Chaque evolution passe desormais par le service unique, qui journalise
    l'auteur (toujours le requesteur, jamais le client), l'horodatage serveur
    et l'etat precedent. Les champs d'audit restent en écriture seule.
    """

    justificatif = serializers.FileField(required=False, allow_null=True, write_only=True)
    # Champs de constatation portés par l'écriture d'historique, pas par la
    # facture elle-même (le montant/type de la piece restent immuables) :
    # déclarés explicitement (absents du modèle Facture) et write_only —
    # l'historique se lit sur l'endpoint dedie, la reponse PATCH reste le
    # contrat P2 {"statut_paiement": ...}.
    date_paiement = serializers.DateField(required=False, allow_null=True, write_only=True)
    mode_paiement = serializers.ChoiceField(
        choices=EncaissementFacture.ModePaiement.choices,
        required=False, allow_blank=True, write_only=True,
    )
    note = serializers.CharField(
        required=False, allow_blank=True, write_only=True,
        max_length=EncaissementFacture._meta.get_field("note").max_length,
    )
    reference = serializers.CharField(
        required=False, allow_blank=True, write_only=True,
        max_length=EncaissementFacture._meta.get_field("reference").max_length,
    )

    class Meta:
        model = Facture
        fields = ["statut_paiement", "date_paiement", "reference", "mode_paiement", "note", "justificatif"]

    def validate_justificatif(self, valeur):
        if not valeur:
            return valeur
        extension = valeur.name.rsplit(".", 1)[-1].lower() if "." in valeur.name else ""
        if extension not in EXTENSIONS_JUSTIFICATIF:
            raise serializers.ValidationError(
                f"Type de fichier non autorise (extension : {extension or 'inconnue'}). "
                f"Formats acceptes : {', '.join(EXTENSIONS_JUSTIFICATIF)}."
            )
        if valeur.size > TAILLE_JUSTIFICATIF_MAX:
            raise serializers.ValidationError("Le justificatif ne peut pas depasser 5 Mo.")
        return valeur

    def update(self, instance, validated_data):
        facture, _ = inscrire_changement_statut_paiement(
            instance.pk,
            validated_data["statut_paiement"],
            utilisateur=self.context["request"].user,
            date_paiement=validated_data.get("date_paiement"),
            reference=validated_data.get("reference", ""),
            mode_paiement=validated_data.get("mode_paiement", ""),
            note=validated_data.get("note", ""),
            justificatif=validated_data.get("justificatif"),
        )
        # Seule la facture porte l'etat persiste ; les champs write_only ne
        # re-entrent pas dans la representation de reponse.
        instance.statut_paiement = facture.statut_paiement
        return instance


class EncaissementSerializer(serializers.ModelSerializer):
    """
    Lecture seule : historique des constatations d'une facture (§4).
    Le chemin du justificatif n'est JAMAIS expose (acces protege par
    endpoint dedie, §7) ; on signale seulement sa presence.
    """

    ancien_statut_display = serializers.CharField(source="get_ancien_statut_display", read_only=True)
    nouveau_statut_display = serializers.CharField(source="get_nouveau_statut_display", read_only=True)
    mode_paiement_display = serializers.CharField(source="get_mode_paiement_display", read_only=True)
    auteur_nom = serializers.SerializerMethodField()
    a_justificatif = serializers.SerializerMethodField()

    class Meta:
        model = EncaissementFacture
        fields = [
            "id", "ancien_statut", "ancien_statut_display",
            "nouveau_statut", "nouveau_statut_display",
            "montant_constate", "date_paiement", "reference",
            "mode_paiement", "mode_paiement_display", "note",
            "a_justificatif", "auteur_nom", "date_enregistrement",
        ]
        read_only_fields = fields

    def get_auteur_nom(self, obj):
        if not obj.enregistre_par_id:
            return None
        return obj.enregistre_par.get_full_name() or obj.enregistre_par.username

    def get_a_justificatif(self, obj):
        return bool(obj.justificatif)