from rest_framework import serializers

from apps.commandes.models import DossierFabrication, LigneDevis

from . import services
from .models import ControlePrixRevient, CorrectionControlePrixRevient


class CorrectionControlePrixRevientSerializer(serializers.ModelSerializer):
    """
    Historique des corrections manuelles d'une fiche (module 8, §7), en lecture
    seule : auteur, date et valeurs sont posés par le backend et ne peuvent pas
    être imposés par le client.
    """

    champ_display = serializers.CharField(source="get_champ_display", read_only=True)
    auteur_nom = serializers.SerializerMethodField()

    class Meta:
        model = CorrectionControlePrixRevient
        fields = [
            "id", "champ", "champ_display", "valeur_calculee", "valeur_avant",
            "valeur_corrigee", "motif", "auteur", "auteur_nom", "date_correction",
        ]
        read_only_fields = fields

    def get_auteur_nom(self, obj):
        if not obj.auteur_id:
            return None
        return obj.auteur.get_full_name() or obj.auteur.username


class ControlePrixRevientSerializer(serializers.ModelSerializer):
    dossier_numero = serializers.CharField(source="dossier.numero_dossier", read_only=True)
    commande_numero = serializers.CharField(source="dossier.commande.numero", read_only=True)
    atelier_nom = serializers.CharField(source="dossier.atelier.get_nom_display", read_only=True)
    prix_revient_estime = serializers.DecimalField(
        source="dossier.commande.devis.prix_revient", max_digits=12, decimal_places=2, read_only=True
    )
    prix_vente = serializers.DecimalField(
        source="dossier.commande.devis.prix_vente", max_digits=12, decimal_places=2, read_only=True
    )
    cout_reel_total = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    composant_designation = serializers.CharField(source="composant.designation", read_only=True, default=None)
    composant_ordre = serializers.IntegerField(source="composant.ordre", read_only=True, default=None)
    cout_estime_comparaison = serializers.SerializerMethodField(
        help_text="Prévisionnel comparé : LigneDevis du composant (RG28) ou prix de revient du devis."
    )
    # RG9/RG10-like traçabilité : controle_par n'était exposé que comme
    # identifiant brut, sans libellé exploitable côté interface.
    controle_par_nom = serializers.SerializerMethodField()
    # Module 4 (decision Q9) : deux notions distinguees a l'ecran. La
    # qualification de rentabilite se lit contre marge_cible_pourcentage +/-
    # ce seuil ; la bande RG36, elle, borne le prix de vente du devis.
    seuil_ecart_significatif = serializers.SerializerMethodField(
        help_text="Tolérance (en points de pourcentage) appliquée à la marge cible pour la qualification."
    )
    bande_marge_rg36 = serializers.SerializerMethodField(
        help_text=(
            "Fourchette de prix de vente du lot issue de marge_min/marge_max (RG36). "
            "Distincte de la marge cible ; None si le devis n'a pas de bande exploitable."
        )
    )
    prix_vente_impute = serializers.SerializerMethodField(
        help_text=(
            "Part du prix de vente retenue pour la marge réelle : prix de vente du lot "
            "au prorata des composants (hors options), ou prix de vente total en "
            "comparaison globale (RG24, RG28, décision Q10)."
        )
    )

    # --- Module 8 : calcul automatique, corrections, clôture ---
    # Les deux coûts « *_reel » restent saisissables (contrat hérité du module
    # 4, création manuelle par le Chef) ; les « *_calcule » exposent la dernière
    # valeur obtenue automatiquement depuis les sources, jamais écrasée par une
    # correction. Tous ces champs calculés/audit sont en lecture seule.
    cout_matieres_reel_calcule = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True, allow_null=True
    )
    cout_temps_machine_reel_calcule = serializers.DecimalField(
        max_digits=12, decimal_places=2, read_only=True, allow_null=True
    )
    date_calcul_auto = serializers.DateTimeField(read_only=True, allow_null=True)
    cloture_par_nom = serializers.SerializerMethodField()
    corrections = CorrectionControlePrixRevientSerializer(many=True, read_only=True)
    nombre_corrections = serializers.IntegerField(source="corrections.count", read_only=True)
    analyse = serializers.SerializerMethodField(
        help_text=(
            "Comparaison réel/prévisionnel et diagnostic de fiabilité (module 8, §5/§8). "
            "Calculé à la demande uniquement (présent quand le contexte le réclame) : "
            "une comparaison globale sinon l'écart par composant."
        )
    )

    class Meta:
        model = ControlePrixRevient
        fields = [
            "id", "dossier", "dossier_numero", "commande_numero", "atelier_nom",
            "composant", "composant_designation", "composant_ordre", "ligne_devis",
            "cout_matieres_reel", "cout_temps_machine_reel", "cout_reel_total",
            "cout_matieres_reel_calcule", "cout_temps_machine_reel_calcule",
            "date_calcul_auto",
            "cout_estime_comparaison",
            "marge_cible_pourcentage", "seuil_ecart_significatif",
            "marge_reelle", "marge_reelle_pourcentage", "prix_vente_impute",
            "prix_revient_estime", "prix_vente", "bande_marge_rg36", "ecart_prix_revient",
            "resultat", "ecart_significatif", "commentaire",
            "date_controle", "controle_par", "controle_par_nom",
            "statut_controle", "cloture_par", "cloture_par_nom", "date_cloture",
            "corrections", "nombre_corrections", "analyse",
        ]
        read_only_fields = [
            "ligne_devis", "marge_reelle", "marge_reelle_pourcentage", "ecart_prix_revient", "resultat",
            "ecart_significatif", "date_controle", "controle_par",
            "statut_controle", "cloture_par", "date_cloture",
            "cout_matieres_reel_calcule", "cout_temps_machine_reel_calcule", "date_calcul_auto",
        ]

    def get_controle_par_nom(self, obj):
        if not obj.controle_par_id:
            return None
        return obj.controle_par.get_full_name() or obj.controle_par.username

    def get_seuil_ecart_significatif(self, obj):
        return obj.SEUIL_ECART_SIGNIFICATIF

    def get_bande_marge_rg36(self, obj):
        return obj.bande_marge_rg36

    def get_prix_vente_impute(self, obj):
        # marge_reelle = part de prix de vente imputee - cout reel total : on
        # reconstitue la base de la marge sans la recalculer, donc sans
        # dependre d'un eventuel decalage entre le devis et la fiche.
        return (obj.marge_reelle or 0) + obj.cout_reel_total

    def get_cout_estime_comparaison(self, obj):
        if obj.ligne_devis_id:
            return obj.ligne_devis.cout_total_estime
        return obj.dossier.commande.devis.prix_revient

    def get_cloture_par_nom(self, obj):
        if not obj.cloture_par_id:
            return None
        return obj.cloture_par.get_full_name() or obj.cloture_par.username

    def get_analyse(self, obj):
        # Calcul a la demande seulement : present sur la fiche detail et sur
        # l'endpoint d'analyse (contexte avec_analyse), absent de la liste pour
        # ne pas declencher une revue des sources par ligne affichee.
        if not self.context.get("avec_analyse"):
            return None
        return services.analyser_prix_revient(obj.dossier, composant_id=obj.composant_id)

    def validate_dossier(self, dossier):
        """RG23 : uniquement pour un dossier clôturé (statut TERMINE)."""
        if dossier.statut_production != DossierFabrication.Statut.TERMINE:
            raise serializers.ValidationError(
                "Le contrôle du prix de revient ne peut être établi qu'après la "
                "clôture complète du dossier (RG23)."
            )
        if not hasattr(dossier, "commande") or not hasattr(dossier.commande, "devis"):
            raise serializers.ValidationError(
                "Ce dossier n'est rattaché à aucun devis validé ; le contrôle est impossible."
            )
        return dossier

    def validate(self, attrs):
        """
        RG28 (mise à jour STI) : le contrôle est établi composant par
        composant lorsque le devis du dossier instancie un produit du
        catalogue (le prévisionnel comparé est la LigneDevis du composant) ;
        pour un devis hors catalogue, une seule fiche globale par dossier.
        """
        dossier = attrs.get("dossier", getattr(self.instance, "dossier", None))
        composant = attrs.get("composant", getattr(self.instance, "composant", None))

        if dossier is None:
            return attrs

        devis = dossier.commande.devis
        if self.instance is None:
            qs = ControlePrixRevient.objects.filter(dossier=dossier)
            if composant is not None:
                qs = qs.filter(composant=composant)
            else:
                qs = qs.filter(composant__isnull=True)
            if qs.exists():
                raise serializers.ValidationError(
                    {
                        "composant": (
                            "Un contrôle existe déjà pour ce dossier et ce composant "
                            "(RG23) ; un seul contrôle par composant à la clôture."
                        )
                    }
                )

        if devis.produit_catalogue_id:
            # Catalogue : contrôle obligatoirement par composant (RG28).
            if composant is None:
                raise serializers.ValidationError(
                    {
                        "composant": (
                            "Ce dossier est rattaché à un produit du catalogue : "
                            "le contrôle doit être établi composant par composant (RG28)."
                        )
                    }
                )
            ligne = LigneDevis.objects.filter(devis=devis, composant=composant).first()
            if ligne is None:
                raise serializers.ValidationError(
                    {
                        "composant": (
                            "Aucune LigneDevis prévisionnelle pour ce composant sur ce devis ; "
                            "le contrôle composant par composant est impossible (RG28)."
                        )
                    }
                )
            attrs["ligne_devis"] = ligne
        else:
            # Hors catalogue : contrôle global uniquement.
            if composant is not None:
                raise serializers.ValidationError(
                    {
                        "composant": (
                            "Ce devis ne provient pas du catalogue : le contrôle est "
                            "global (sans composant) - RG28."
                        )
                    }
                )
            attrs["ligne_devis"] = None

        return attrs


class TableauBordRentabiliteSerializer(serializers.Serializer):
    """Indicateurs agrégés destinés au tableau de bord de la Direction (EF-7.1)."""

    nombre_controles = serializers.IntegerField()
    nombre_sous_marge = serializers.IntegerField()
    nombre_dans_la_norme = serializers.IntegerField()
    nombre_sur_marge = serializers.IntegerField()
    nombre_ecarts_significatifs = serializers.IntegerField()
    marge_moyenne_pourcentage = serializers.DecimalField(max_digits=6, decimal_places=2)
