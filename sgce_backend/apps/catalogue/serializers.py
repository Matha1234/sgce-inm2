from rest_framework import serializers

from . import calculs
from .models import (
    Composant,
    FamilleProduit,
    LigneMatierePremiere,
    LigneOperation,
    ModificationValeurCatalogue,
    PosteDeCharge,
    Produit,
)


class ModificationValeurCatalogueSerializer(serializers.ModelSerializer):
    """
    Lecture seule du journal des prix et couts (module 3).

    Aucun champ d'ecriture n'est expose : le journal est alimente par
    apps.catalogue.services au moment d'une modification autorisee de la valeur
    courante. Les valeurs sont rendues en chaine pour conserver l'exactitude
    des decimales enregistrees (l'interface les formate a l'affichage).
    """

    cible_libelle = serializers.CharField(source="get_cible_display", read_only=True)
    modifie_par_nom = serializers.SerializerMethodField()

    def get_modifie_par_nom(self, obj):
        if not obj.modifie_par_id:
            return None
        return obj.modifie_par.get_full_name() or obj.modifie_par.username

    class Meta:
        model = ModificationValeurCatalogue
        fields = [
            "id", "cible", "cible_libelle", "cible_id", "cible_nom",
            "valeur_avant", "valeur_apres", "unite", "devise",
            "modifie_par", "modifie_par_nom", "date_modification", "justification",
        ]
        read_only_fields = [
            "id", "cible", "cible_id", "cible_nom",
            "valeur_avant", "valeur_apres", "unite", "devise",
            "modifie_par", "date_modification", "justification",
        ]


class FamilleProduitSerializer(serializers.ModelSerializer):
    class Meta:
        model = FamilleProduit
        fields = ["id", "nom", "structure_type"]


class PosteDeChargeSerializer(serializers.ModelSerializer):
    type_poste_libelle = serializers.CharField(source="get_type_poste_display", read_only=True)

    class Meta:
        model = PosteDeCharge
        fields = ["id", "nom", "type_poste", "type_poste_libelle", "cout_horaire"]


class LigneMatierePremiereSerializer(serializers.ModelSerializer):
    article_designation = serializers.CharField(source="article.designation", read_only=True)
    article_unite = serializers.CharField(source="article.unite", read_only=True)
    type_charge_libelle = serializers.CharField(source="get_type_charge_display", read_only=True)

    class Meta:
        model = LigneMatierePremiere
        fields = [
            "id", "composant", "article", "article_designation", "article_unite",
            "quantite_unitaire", "type_charge", "type_charge_libelle", "formule_calcul",
        ]


class LigneOperationSerializer(serializers.ModelSerializer):
    poste_nom = serializers.CharField(source="poste.nom", read_only=True)
    poste_type_libelle = serializers.CharField(source="poste.get_type_poste_display", read_only=True)
    type_charge_libelle = serializers.CharField(source="get_type_charge_display", read_only=True)

    class Meta:
        model = LigneOperation
        fields = [
            "id", "composant", "poste", "poste_nom", "poste_type_libelle", "libelle",
            "temps_unitaire", "type_charge", "type_charge_libelle", "formule_calcul",
        ]


class OperationDisponibleSerializer(serializers.Serializer):
    """
    Opération déjà utilisée dans une gamme du catalogue.

    Il ne s'agit pas d'un nouveau référentiel : la liste est dérivée des
    LigneOperation existantes. Pour chaque libellé, le poste et le temps
    affichés sont ceux de la ligne la plus récente, afin de préremplir le
    formulaire sans réinventer de valeurs.
    """

    libelle = serializers.CharField()
    poste = serializers.IntegerField()
    poste_nom = serializers.CharField()
    temps_unitaire = serializers.DecimalField(max_digits=8, decimal_places=2)
    type_charge = serializers.CharField()
    type_charge_libelle = serializers.CharField()
    occurrences = serializers.IntegerField()


class ComposantSerializer(serializers.ModelSerializer):
    lignes_matiere_premiere = LigneMatierePremiereSerializer(many=True, read_only=True)
    lignes_operation = LigneOperationSerializer(many=True, read_only=True)

    class Meta:
        model = Composant
        fields = [
            "id", "produit", "ordre", "designation",
            "lignes_matiere_premiere", "lignes_operation",
        ]

    def validate(self, attrs):
        """RG26 : numérotation unique et ordonnée par produit."""
        produit = attrs.get("produit") or getattr(self.instance, "produit", None)
        ordre = attrs.get("ordre", getattr(self.instance, "ordre", None))
        if produit and ordre:
            qs = Composant.objects.filter(produit=produit, ordre=ordre)
            if self.instance is not None:
                qs = qs.exclude(pk=self.instance.pk)
            if qs.exists():
                raise serializers.ValidationError(
                    {"ordre": f"Le rang {ordre} est déjà utilisé pour ce produit (RG26)."}
                )
        return attrs


class ProduitSerializer(serializers.ModelSerializer):
    famille_nom = serializers.CharField(source="famille.get_nom_display", read_only=True)
    composants = ComposantSerializer(many=True, read_only=True)
    nombre_composants = serializers.IntegerField(source="composants.count", read_only=True)

    class Meta:
        model = Produit
        fields = [
            "id", "famille", "famille_nom", "reference", "nom", "description", "actif",
            "marge_min", "marge_max", "date_maj",
            "composants", "nombre_composants",
        ]

    def validate(self, attrs):
        """
        RG36 : la fourchette marge_min / marge_max borne le prix de vente des
        devis qui instancient ce produit. `Produit.clean()` porte les memes
        regles mais DRF n'appelle pas full_clean() : sans ce controle, une
        correction de produit via l'API pourrait inverser la fourchette, ou
        saisir une marge a 100 % et plus, ce qui annule le denominateur de
        PV = PR / (1 - marge/100) et rendrait le controle RG36 inoperant
        (module 4, C5 et decision Q6).
        """
        marge_min = attrs.get("marge_min", getattr(self.instance, "marge_min", None))
        marge_max = attrs.get("marge_max", getattr(self.instance, "marge_max", None))
        for champ, valeur in (("marge_min", marge_min), ("marge_max", marge_max)):
            if valeur is not None and valeur < 0:
                # Règle reprise de Produit.clean() : DRF n'appelle pas
                # full_clean(), donc sans ce miroir l'API accepterait une marge
                # négative que le modèle refuse (module 4, décision Q6).
                raise serializers.ValidationError({champ: "La marge ne peut pas être négative."})
            if valeur is not None and valeur >= Produit.MARGE_FORMULE_MAX:
                raise serializers.ValidationError({
                    champ: (
                        f"La marge doit rester strictement inferieure a 100 % : au-dela, le prix de "
                        "vente minimal calcule sur le prix de revient n'existe plus et le controle "
                        "RG36 serait inoperant (module 4)."
                    )
                })
        if marge_min is not None and marge_max is not None and marge_min > marge_max:
            raise serializers.ValidationError({
                "marge_max": (
                    "La marge maximale doit être supérieure ou égale à la "
                    "marge minimale (RG36)."
                )
            })
        return attrs


class ProduitEstimationInputSerializer(serializers.Serializer):
    """Entrée pour le calcul du prix de revient catalogue (RG27)."""

    produit = serializers.PrimaryKeyRelatedField(queryset=Produit.objects.filter(actif=True))
    quantite = serializers.IntegerField(min_value=1)
    # Sélection facultative des composants à chiffrer. Sans ce champ, tout le
    # produit est chiffré comme auparavant (compatibilité avec les appels
    # existants). Les identifiants sont contrôlés dans Produit.calculer_prix_revient.
    composants = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        allow_empty=False,
        write_only=True,
    )

    def calculer(self):
        from django.conf import settings

        produit = self.validated_data["produit"]
        quantite = self.validated_data["quantite"]
        composants = self.validated_data.get("composants")
        resultat = produit.calculer_prix_revient(quantite, composants)
        # Module 4 (C13, decision Q4) : l'estimation prealable expose deja les
        # bornes de marge (RG36) et les valeurs ramenrees a l'exemplaire, pour
        # que l'Agent SDO voie la plage autorisee AVANT de creer le devis au
        # lieu de la decouvrir a la rejection. Ces bornes proviennent du meme
        # calcul que celui du devis (apps.catalogue.calculs) : elles ne peuvent
        # plus diverger du prix de revient retenu.
        prix_revient = resultat["prix_revient"]
        borne_min, borne_max = calculs.bornes_prix_vente(
            prix_revient, produit.marge_min, produit.marge_max
        )
        temps_minutes = resultat.get("temps_operation_minutes", 0)
        return {
            "produit": produit.id,
            "produit_nom": produit.nom,
            "quantite": quantite,
            "composants_selectionnes": resultat.get("composants_selectionnes", []),
            "prix_revient_catalogue": prix_revient,
            "prix_revient_par_exemplaire": calculs.prix_par_exemplaire(prix_revient, quantite),
            "marge_min": produit.marge_min,
            "marge_max": produit.marge_max,
            "prix_vente_min": borne_min,
            "prix_vente_max": borne_max,
            "prix_vente_min_par_exemplaire": calculs.prix_par_exemplaire(borne_min, quantite),
            "prix_vente_max_par_exemplaire": calculs.prix_par_exemplaire(borne_max, quantite),
            # Durée calculée exclusivement à partir des temps d'opération du
            # catalogue (aucune valeur forfaitaire). 0 = données insuffisantes.
            "temps_operation_minutes": temps_minutes,
            "duree_production": calculs.duree_production_jours(
                temps_minutes, settings.DUREE_JOUR_TRAVAIL_MINUTES
            ),
            "duree_jour_travail_minutes": settings.DUREE_JOUR_TRAVAIL_MINUTES,
            "detail_composants": resultat["detail_composants"],
        }