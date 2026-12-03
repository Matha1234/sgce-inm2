from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Sum
from rest_framework import serializers

from apps.catalogue import calculs

from .models import (
    Article,
    Atelier,
    Client,
    Commande,
    Devis,
    DossierFabrication,
    EtapeProduction,
    ExecutionOperation,
    LigneDevis,
    LigneMatiereDevis,
    LigneOperationDevis,
    MouvementStock,
    OptionDevis,
    OrganismeClient,
)
from .services import (
    normaliser_nif_stat,
    trouver_conflit_nif_stat,
    trouver_conflit_client_nif_stat,
)


def atelier_accessible_pour_ecriture(request, dossier):
    """
    RG17 : verrou d'appartenance d'un objet de production a l'atelier du Chef
    qui ecrit.

    Retourne True pour tout role autre que Chef d'atelier (Administrateur,
    Agent SDO, Magasinier) dont l'acces a la production n'est pas borne par
    cette regle, et pour le flux sans requete (admin Django, commandes de
    gestion). Pour un Chef d'atelier, retourne True uniquement si le dossier
    considere est affecte a un atelier dont il a la charge
    (`Atelier.chef_atelier`) : un Chef rattache a zero atelier ne peut donc
    jamais ecrire, et n'obtient aucun acce global implicite.
    """
    user = getattr(request, "user", None)
    if getattr(user, "role", None) != "CHEF_ATELIER":
        return True
    if dossier is None or getattr(dossier, "atelier_id", None) is None:
        return False
    return user.ateliers_diriges.filter(pk=dossier.atelier_id).exists()


def _objets_prefetches(obj, relation, sous_relation):
    """
    Récupère les objets d'une relation imbriquée depuis le cache de
    ``prefetch_related``.

    Retourne ``None`` si le cache n'est pas disponible (ou incomplet), pour
    laisser l'appelant retomber sur une requête unique plutôt que de
    déclencher une requête par ligne.
    """
    lignes = getattr(obj, "_prefetched_objects_cache", {}).get(relation)
    if lignes is None:
        return None
    resultat = []
    for ligne in lignes:
        if sous_relation not in getattr(ligne, "_prefetched_objects_cache", {}):
            return None
        resultat.extend(getattr(ligne, sous_relation).all())
    return resultat


class OrganismeClientSerializer(serializers.ModelSerializer):
    type_display = serializers.CharField(source="get_type_display", read_only=True)
    nombre_commandes = serializers.SerializerMethodField()
    # Module 12 (§7.1) : nombre de clients rattaches, calculable et annotation
    # par la vue. Additif et en lecture seule : le contrat existant est preserve.
    nombre_clients = serializers.SerializerMethodField()
    # Champ déclare explicitement : la verification d'unicite est portee par
    # validate() (comparaison normalisee + proposition du client existant),
    # pas par le UniqueValidator auto-gene dont le message serait anglais et
    # dont la comparaison ignorerait les valeurs legacy non normalisees.
    nif_stat = serializers.CharField(
        required=False, allow_blank=True, allow_null=True, max_length=30,
    )

    class Meta:
        model = OrganismeClient
        fields = [
            "id", "nom", "type", "type_display", "adresse", "nif_stat",
            "telephone", "email", "contact_principal", "nombre_commandes",
            "nombre_clients", "date_creation",
        ]
        read_only_fields = ["date_creation", "type_display", "nombre_commandes", "nombre_clients"]

    def get_nombre_clients(self, obj):
        """Compteur annote par la vue (evite une requete par organisme)."""
        valeur = getattr(obj, "nombre_clients", None)
        if valeur is None:
            return obj.clients.count()
        return valeur

    def get_nombre_commandes(self, obj):
        """Compteur annoté par la vue (évite une requête par organisme)."""
        valeur = getattr(obj, "nombre_commandes", None)
        if valeur is None:
            return obj.commandes.count()
        return valeur

    def validate_nif_stat(self, valeur):
        """Normalisation centralisee (services.normaliser_nif_stat) appliquee
        avant toute comparaison et tout enregistrement, donc identique pour
        les creations, les modifications et les recherches."""
        return normaliser_nif_stat(valeur) or None

    def validate(self, attrs):
        """Dédoublonnage : une meme valeur normalisee de NIF/STAT ne peut pas
        exister sur deux organismes differents. Les valeurs vides ne sont pas
        controlees (plusieurs organismes sans NIF restent autorises).

        La comparaison inclut les valeurs legacy stockees avant la
        normalisation, et le message propose le client existant (id + nom)
        pour permettre de le selectionner au lieu de creer un doublon."""
        nif_stat = attrs.get("nif_stat") or ""
        if nif_stat:
            conflit = trouver_conflit_nif_stat(
                nif_stat,
                exclure_pk=self.instance.pk if self.instance is not None else None,
            )
            if conflit is not None:
                raise serializers.ValidationError({
                    "nif_stat": (
                        "Un organisme client porte déjà ce NIF/STAT "
                        f"(normalisé : « {nif_stat} ») : « {conflit['nom']} » "
                        f"(id {conflit['id']}). Sélectionnez ce client existant "
                        "au lieu d'en enregistrer un doublon."
                    )
                })
        return attrs

    def _capturer_violation_contrainte(self, action, *args, **kwargs):
        """Filet de securite contre la course entre deux validations
        simultanees : la contrainte unique de la base est la derniere ligne
        de defense, et sa violation est remontee en erreur 400 lisible
        (§3.3) au lieu d'un 500. Le bloc atomic garde la transaction
        usable apres l'erreur."""
        try:
            with transaction.atomic():
                return action(*args, **kwargs)
        except IntegrityError:
            raise serializers.ValidationError({
                "nif_stat": (
                    "Ce NIF/STAT vient d'être enregistré par un autre "
                    "utilisateur : le client existe déjà, sélectionnez-le."
                )
            })

    def create(self, validated_data):
        return self._capturer_violation_contrainte(super().create, validated_data)

    def update(self, instance, validated_data):
        return self._capturer_violation_contrainte(
            super().update, instance, validated_data
        )


class ClientSerializer(serializers.ModelSerializer):
    """Client rattache a un organisme (Module 12).

    L'organisme est obligatoire et doit exister : le backend ne fait jamais
    confiance au seul frontend (spec §8). Le NIF/STAT est normalise puis
    controle *dans l'organisme* uniquement ; un meme NIF peut exister dans
    deux organismes differents sans que ce soit un doublon."""

    organisme_nom = serializers.CharField(source="organisme.nom", read_only=True)
    nombre_commandes = serializers.SerializerMethodField()
    # nif_stat declare explicitement : la verification d'unicite est portee
    # par validate() (comparaison normalisee scoped organisme + proposition
    # du client existant), pas par le UniqueValidator auto-gere (message
    # anglais et comparaison insensible aux valeurs legacy).
    nif_stat = serializers.CharField(
        required=False, allow_blank=True, allow_null=True, max_length=30,
    )

    class Meta:
        model = Client
        fields = [
            "id", "organisme", "organisme_nom", "nom", "nif_stat", "adresse",
            "telephone", "email", "contact_responsable", "nombre_commandes",
            "date_creation",
        ]
        read_only_fields = ["date_creation", "organisme_nom", "nombre_commandes"]

    def get_nombre_commandes(self, obj):
        valeur = getattr(obj, "nombre_commandes", None)
        if valeur is None:
            return obj.commandes.count()
        return valeur

    @classmethod
    def get_unique_together_validators(cls):
        """Désactive le UniqueTogetherValidator auto-géré par DRF à partir de
        la contrainte modèle (organisme, nif_stat).

        Ce validator rendreait nif_stat OBLIGATOIRE (refusant les clients
        sans NIF, contraires à la règle métier) et bloquerait globalement la
        paire (organisme, nif_stat) derrière une non_field_errors générique,
        alors que la règle réelle est *conditionnelle* (unicité seulement
        quand le NIF est renseigné), *scopée* à l'organisme et passe par la
        normalisation du Module 10. L'absence est stockée NULL et l'index
        fonctionnel de la migration 0019 protège les valeurs renseignées tout
        en autorisant plusieurs clients sans NIF par organisme ; validate()
        fournit en plus le message normalisé et la proposition du client
        existant."""
        return []

    def validate_organisme(self, valeur):
        if valeur is None:
            raise serializers.ValidationError("Un client doit etre rattache a un organisme existant.")
        return valeur

    def validate_nif_stat(self, valeur):
        return normaliser_nif_stat(valeur) or None

    def validate(self, attrs):
        nif_stat = attrs.get("nif_stat") or ""
        organisme = attrs.get("organisme") or getattr(self.instance, "organisme", None)
        if nif_stat and organisme is not None:
            conflit = trouver_conflit_client_nif_stat(
                nif_stat,
                organisme.pk,
                exclure_pk=self.instance.pk if self.instance is not None else None,
            )
            if conflit is not None:
                raise serializers.ValidationError({
                    "nif_stat": (
                        "Ce client existe déjà dans l'organisme « "
                        f"{organisme.nom} » avec ce NIF/STAT (normalisé : « "
                        f"{nif_stat} ») : « {conflit['nom']} » (id "
                        f"{conflit['id']}). Sélectionnez-le au lieu d'en "
                        "enregistrer un doublon."
                    )
                })
        return attrs

    def create(self, validated_data):
        # Filet de securite contre la course concurrente : l'index unique
        # fonctionnel (organisme, nif_stat) est la derniere ligne de defense,
        # sa violation remonte en 400 lisible au lieu d'un 500.
        try:
            with transaction.atomic():
                return super().create(validated_data)
        except IntegrityError:
            raise serializers.ValidationError({
                "nif_stat": (
                    "Ce NIF/STAT vient d'être enregistré pour ce client dans "
                    "cet organisme : sélectionnez le client existant."
                )
            })

    def update(self, instance, validated_data):
        try:
            with transaction.atomic():
                return super().update(instance, validated_data)
        except IntegrityError:
            raise serializers.ValidationError({
                "nif_stat": (
                    "Ce NIF/STAT vient d'être enregistré pour ce client dans "
                    "cet organisme : sélectionnez le client existant."
                )
            })


class EstimationIAResumeSerializer(serializers.Serializer):
    """Resume en lecture seule de l'estimation IA liee a un devis."""

    id = serializers.IntegerField(allow_null=True)
    prix_predit = serializers.DecimalField(max_digits=12, decimal_places=2)
    duree_predite = serializers.IntegerField()
    version_modele = serializers.CharField()
    methode = serializers.CharField()
    score_confiance = serializers.DecimalField(max_digits=5, decimal_places=2, allow_null=True)
    date_estimation = serializers.DateTimeField(allow_null=True)


class OptionDevisSerializer(serializers.ModelSerializer):
    surcout_total = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)

    class Meta:
        model = OptionDevis
        fields = [
            "id", "devis", "libelle", "description",
            "surcout_matiere", "surcout_operation", "surcout_total", "date_ajout",
        ]
        read_only_fields = ["date_ajout", "surcout_total"]

    def validate(self, attrs):
        for champ in ("surcout_matiere", "surcout_operation"):
            valeur = attrs.get(champ, getattr(self.instance, champ, None) if self.instance else None)
            if valeur is not None and valeur < 0:
                raise serializers.ValidationError({champ: "Le surcoût ne peut pas être négatif."})
        devis = attrs.get("devis", getattr(self.instance, "devis", None))
        if self.instance is not None and "devis" in attrs and attrs["devis"].pk != self.instance.devis_id:
            raise serializers.ValidationError({"devis": "Une option existante ne peut pas être déplacée vers un autre devis."})
        if devis and devis.valide:
            raise serializers.ValidationError("Un devis validé ne peut plus recevoir ou modifier une option.")
        return attrs

    def create(self, validated_data):
        option = super().create(validated_data)
        option.devis.recalculer_et_sauvegarder_prix_revient()
        return option

    def update(self, instance, validated_data):
        option = super().update(instance, validated_data)
        option.devis.recalculer_et_sauvegarder_prix_revient()
        return option


class LigneMatiereDevisSerializer(serializers.ModelSerializer):
    article_designation = serializers.CharField(source="article.designation", read_only=True)

    class Meta:
        model = LigneMatiereDevis
        fields = [
            "id", "ligne_devis", "article", "article_designation",
            "quantite_estimee", "unite", "cout_estime",
        ]
        read_only_fields = ["cout_estime"]

    def validate(self, attrs):
        quantite = attrs.get("quantite_estimee", getattr(self.instance, "quantite_estimee", None))
        if quantite is not None and quantite <= 0:
            raise serializers.ValidationError({"quantite_estimee": "La quantité estimée doit être strictement positive."})
        ligne = attrs.get("ligne_devis", getattr(self.instance, "ligne_devis", None))
        if self.instance is not None and "ligne_devis" in attrs and attrs["ligne_devis"].pk != self.instance.ligne_devis_id:
            raise serializers.ValidationError({"ligne_devis": "Une ligne matière existante ne peut pas être déplacée vers un autre composant."})
        if ligne and ligne.devis.valide:
            raise serializers.ValidationError("Un devis validé ne peut plus être modifié.")
        return attrs

    def _recalculer(self, instance):
        # Module 4 (C3, decision Q5) : la tete de ligne est la SOMME des couts
        # SNAPSHOTÉS de son detail RG39 — invariant documente sur LigneDevis —
        # et non un recalcul depuis les couts unitaires du catalogue courant.
        # Relire le catalogue faisait entrer une revision des prix (RG37) dans
        # un devis deja chiffre par la simple retouche d'une autre ligne, et
        # faisait perdre la coherence tete / detail (audit : 510.00 vs 60.00).
        ligne = instance.ligne_devis
        total = sum((x.cout_estime or 0 for x in ligne.lignes_matiere.all()), Decimal("0"))
        ligne.cout_matiere_estime = total
        ligne.save(update_fields=["cout_matiere_estime"])
        ligne.devis.recalculer_et_sauvegarder_prix_revient()

    def create(self, validated_data):
        ligne = validated_data["ligne_devis"]
        article = validated_data["article"]
        quantite = validated_data["quantite_estimee"]
        # Le cout d'UNE ligne nouvellement ajoutee ne peut evidemment se
        # prendre qu'a la valeur catalogue du moment : c'est le recopiage des
        # AUTRES lignes qui etait interdit, pas la creation de la sienne.
        validated_data["cout_estime"] = calculs.cout_matiere_de_ligne(
            quantite, article.cout_unitaire
        )
        if not validated_data.get("unite"):
            validated_data["unite"] = article.unite or ""
        instance = super().create(validated_data)
        self._recalculer(instance)
        return instance

    def update(self, instance, validated_data):
        article = validated_data.get("article", instance.article)
        quantite = validated_data.get("quantite_estimee", instance.quantite_estimee)
        validated_data["cout_estime"] = calculs.cout_matiere_de_ligne(
            quantite, article.cout_unitaire
        )
        if not validated_data.get("unite"):
            validated_data["unite"] = article.unite or ""
        instance = super().update(instance, validated_data)
        self._recalculer(instance)
        return instance


class LigneOperationDevisSerializer(serializers.ModelSerializer):
    poste_nom = serializers.CharField(source="poste.nom", read_only=True)

    class Meta:
        model = LigneOperationDevis
        fields = [
            "id", "ligne_devis", "poste", "poste_nom",
            "ordre_execution", "temps_estime", "cout_estime",
        ]
        read_only_fields = ["cout_estime"]

    def validate(self, attrs):
        temps = attrs.get("temps_estime", getattr(self.instance, "temps_estime", None))
        if temps is not None and temps <= 0:
            raise serializers.ValidationError({"temps_estime": "Le temps estimé doit être strictement positif."})
        ligne = attrs.get("ligne_devis", getattr(self.instance, "ligne_devis", None))
        if self.instance is not None and "ligne_devis" in attrs and attrs["ligne_devis"].pk != self.instance.ligne_devis_id:
            raise serializers.ValidationError({"ligne_devis": "Une ligne opération existante ne peut pas être déplacée vers un autre composant."})
        if ligne and ligne.devis.valide:
            raise serializers.ValidationError("Un devis validé ne peut plus être modifié.")
        return attrs

    def _recalculer(self, instance):
        # Module 4 (C3, decision Q5) : meme regle que pour la matiere — la tete
        # d'operation additionne les couts snapshotés de son detail RG39.
        ligne = instance.ligne_devis
        total = sum(
            (x.cout_estime or 0 for x in ligne.lignes_operation.all()),
            Decimal("0"),
        )
        ligne.cout_operation_estime = total
        ligne.save(update_fields=["cout_operation_estime"])
        ligne.devis.recalculer_et_sauvegarder_prix_revient()

    def create(self, validated_data):
        poste = validated_data["poste"]
        temps = validated_data["temps_estime"]
        validated_data["cout_estime"] = calculs.cout_operation_de_ligne(
            temps, poste.cout_horaire
        )
        instance = super().create(validated_data)
        self._recalculer(instance)
        return instance

    def update(self, instance, validated_data):
        poste = validated_data.get("poste", instance.poste)
        temps = validated_data.get("temps_estime", instance.temps_estime)
        validated_data["cout_estime"] = calculs.cout_operation_de_ligne(
            temps, poste.cout_horaire
        )
        instance = super().update(instance, validated_data)
        self._recalculer(instance)
        return instance


class ExecutionOperationSerializer(serializers.ModelSerializer):
    poste_nom = serializers.CharField(source="poste.nom", read_only=True)
    utilisateur_nom = serializers.CharField(source="utilisateur.get_full_name", read_only=True, default=None)
    dossier_numero = serializers.CharField(source="dossier.numero_dossier", read_only=True)
    # Module 7 : enrichissement de l'execution reelle (etape, operateur/equipe,
    # debut/fin, quantites, commentaire, incident, validation).
    etape_libelle = serializers.CharField(source="etape.libelle", read_only=True, default=None)
    operateur_nom = serializers.CharField(source="operateur.get_full_name", read_only=True, default=None)
    valide_par_nom = serializers.SerializerMethodField()
    modifie_par_nom = serializers.SerializerMethodField()
    duree_ecoulee_minutes = serializers.SerializerMethodField()

    def _nom_utilisateur(self, obj, champ):
        utilisateur = getattr(obj, champ, None)
        if utilisateur is None:
            return None
        return utilisateur.get_full_name() or utilisateur.username

    def get_valide_par_nom(self, obj):
        return self._nom_utilisateur(obj, "valide_par")

    def get_modifie_par_nom(self, obj):
        return self._nom_utilisateur(obj, "modifie_par")

    def get_duree_ecoulee_minutes(self, obj):
        # Duree ecoulee (module 7, D) : notion DISTINCTE de temps_reel (temps
        # machine declare) — une machine arretee creuse l'ecart, les deux
        # valeurs sont exposees separement et jamais confondues.
        duree = obj.duree_ecoulee_minutes
        return None if duree is None else round(duree, 2)

    class Meta:
        model = ExecutionOperation
        fields = [
            "id", "dossier", "dossier_numero", "etape", "etape_libelle",
            "ligne_operation_devis", "poste", "poste_nom",
            "utilisateur", "utilisateur_nom", "operateur", "operateur_nom", "equipe",
            "date_debut", "date_fin", "duree_ecoulee_minutes",
            "quantite_produite", "quantite_rejetee", "commentaire", "incident",
            "temps_reel", "statut",
            "valide_par", "valide_par_nom", "date_validation",
            "modifie_par", "modifie_par_nom", "date_modification", "date_saisie",
        ]
        # Lecture seule : auteur de la saisie, traces d'audit et validation
        # sont poses par le backend uniquement (perform_create, vues d'action
        # demarrer/terminer/valider) — le client ne peut pas les imiter.
        read_only_fields = [
            "date_saisie", "utilisateur", "valide_par", "date_validation",
            "modifie_par", "date_modification",
        ]

    def validate(self, attrs):
        dossier = attrs.get("dossier", getattr(self.instance, "dossier", None))
        ligne = attrs.get("ligne_operation_devis", getattr(self.instance, "ligne_operation_devis", None))
        poste = attrs.get("poste", getattr(self.instance, "poste", None))
        temps = attrs.get("temps_reel", getattr(self.instance, "temps_reel", None))
        if temps is not None and temps <= 0:
            raise serializers.ValidationError({"temps_reel": "Le temps réel doit être strictement positif."})
        if self.instance is not None:
            for champ, valeur in (("dossier", dossier), ("ligne_operation_devis", ligne), ("poste", poste)):
                if champ in attrs and valeur != getattr(self.instance, champ):
                    raise serializers.ValidationError({champ: "Ce champ ne peut pas être modifié sur une exécution existante."})
        if dossier and dossier.statut_production == DossierFabrication.Statut.TERMINE:
            # Module 7 (G) : un dossier cloture ne doit plus voir ses
            # executions bouger, a la creation comme a la correction.
            raise serializers.ValidationError({"dossier": "Le dossier est clôturé : ses exécutions ne peuvent plus être ajoutées ni modifiées."})
        # RG17 : meme verrou que pour les etapes — la creation d'une execution
        # passe par la liste, ou has_object_permission n'est pas appelee.
        request = self.context.get("request")
        if request is not None and not atelier_accessible_pour_ecriture(request, dossier):
            raise serializers.ValidationError(
                {"dossier": "Ce dossier n'appartient pas a votre atelier (RG17)."}
            )
        if ligne:
            # Chaîne réelle du devis (RG39) : LigneOperationDevis -> LigneDevis
            # -> Devis -> Commande. L'ancienne formulation lisait un attribut
            # `ligne.devis` inexistant, ce qui partait en erreur 500 dès qu'une
            # saisie visait une opération du devis (constat du module 7).
            if dossier and ligne.ligne_devis.devis.commande_id != dossier.commande_id:
                raise serializers.ValidationError({"ligne_operation_devis": "La ligne d'opération doit appartenir au devis de ce dossier."})
            if poste and ligne.poste_id != poste.id:
                raise serializers.ValidationError({"poste": "Le poste doit correspondre à la ligne d'opération du devis."})

        # ---------- Module 7 : rattachement a l'etape (B6) ----------
        etape = attrs.get("etape", getattr(self.instance, "etape", None))
        if etape is not None and dossier is not None and etape.dossier_id != dossier.pk:
            raise serializers.ValidationError(
                {"etape": "L'étape rattachée doit appartenir au même dossier de fabrication."}
            )
        if etape is not None and etape.poste_id and poste is not None and etape.poste_id != poste.pk:
            raise serializers.ValidationError(
                {"poste": "Le poste ne correspond pas au poste de l'étape rattachée."}
            )

        # ---------- Module 7 : dates — fin jamais anterieure au debut ----------
        debut = attrs.get("date_debut", getattr(self.instance, "date_debut", None))
        fin = attrs.get("date_fin", getattr(self.instance, "date_fin", None))
        if debut is not None and fin is not None and fin < debut:
            raise serializers.ValidationError(
                {"date_fin": "La date de fin ne peut pas précéder la date de début."}
            )

        # ---------- Module 7 : controle des quantités ----------
        quantite_produite = attrs.get(
            "quantite_produite",
            getattr(self.instance, "quantite_produite", None) if self.instance else None,
        )
        quantite_rejetee = attrs.get(
            "quantite_rejetee",
            getattr(self.instance, "quantite_rejetee", None) if self.instance else None,
        )
        for nom_champ, valeur in (("quantite_produite", quantite_produite), ("quantite_rejetee", quantite_rejetee)):
            if valeur is not None and valeur < 0:
                raise serializers.ValidationError({nom_champ: "La quantité ne peut pas être négative."})
        if (
            quantite_produite is not None
            and quantite_rejetee is not None
            and quantite_rejetee > quantite_produite
        ):
            raise serializers.ValidationError(
                {"quantite_rejetee": "La quantité rejetée ne peut pas dépasser la quantité produite."}
            )
        if quantite_produite is not None and dossier is not None:
            # Cohérence avec la quantité attendue (commande.quantite) : les
            # productions partielles sont autorisees, le cumul produit ne
            # doit jamais depasser la commande. Regle conservatrice
            # documentee (pas de surproduction silencieuse comptabilisee au
            # controle de prix de revient, RG28).
            autre = dossier.executions_operation.exclude(
                pk=self.instance.pk if self.instance is not None else None
            ).aggregate(total=Sum("quantite_produite"))["total"] or 0
            cumul = autre + quantite_produite
            if cumul > dossier.commande.quantite:
                raise serializers.ValidationError(
                    {
                        "quantite_produite": (
                            f"Le cumul des quantités produites ({cumul}) dépasserait "
                            f"la quantité commandée ({dossier.commande.quantite})."
                        )
                    }
                )
        return attrs


class LigneDevisResumeSerializer(serializers.ModelSerializer):
    """
    Résumé d'une ligne de devis (RG27, RG28) : chiffrage prévisionnel par
    composant, exposé en lecture seule une fois le devis créé. Les coûts
    sont toujours calculés par le moteur de calcul du catalogue (RG27,
    RG29) — jamais saisis manuellement.
    """

    composant_designation = serializers.CharField(source="composant.designation", read_only=True)
    composant_ordre = serializers.IntegerField(source="composant.ordre", read_only=True)
    cout_total_estime = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)

    class Meta:
        model = LigneDevis
        fields = [
            "id", "composant", "composant_ordre", "composant_designation",
            "cout_matiere_estime", "cout_operation_estime", "cout_total_estime",
            "part_fixe_amortie", "part_variable", "remarque",
        ]


class LigneDevisRemarqueSerializer(serializers.Serializer):
    """
    Écriture des remarques techniques à la création du devis (RG30) :
    l'Agent SDO peut préciser, composant par composant, une observation
    qui prévaudra sur le comportement théorique du catalogue lors de la
    génération du dossier de fabrication.
    """

    composant = serializers.IntegerField()
    remarque = serializers.CharField(max_length=255, allow_blank=True, required=False, default="")


class DevisSerializer(serializers.ModelSerializer):
    estimation_ia = serializers.SerializerMethodField()
    lignes_devis = LigneDevisResumeSerializer(many=True, read_only=True)
    remarques_lignes = LigneDevisRemarqueSerializer(
        many=True, required=False, write_only=True,
        help_text="Remarques techniques par composant (RG30), uniquement à la création.",
    )
    options = OptionDevisSerializer(many=True, read_only=True)
    lignes_matiere_detail = serializers.SerializerMethodField()
    lignes_operation_detail = serializers.SerializerMethodField()
    # Bornes de marge exposees en lecture seule pour l'affichage : la formule
    # vit dans Devis.bornes_prix_vente() (source unique), le frontend ne la
    # duplique pas. None pour un devis hors catalogue / sans prix de revient.
    prix_vente_min = serializers.SerializerMethodField()
    prix_vente_max = serializers.SerializerMethodField()
    # Avertissement de marge (module 4, decision Q3) : un brouillon peut rester
    # hors bande pendant les ajustements, mais le doit SAVOIR. Lecture seule ;
    # la validation, elle, est bloquee (RG36, decision Q2).
    avertissement_marge = serializers.SerializerMethodField()
    # Valeurs ramenees a l'exemplaire (module 4, decision Q4) : lecture seule,
    # indicatives ; la regle RG36 porte sur le lot.
    prix_revient_par_exemplaire = serializers.SerializerMethodField()
    prix_vente_par_exemplaire = serializers.SerializerMethodField()
    prix_vente_min_par_exemplaire = serializers.SerializerMethodField()
    prix_vente_max_par_exemplaire = serializers.SerializerMethodField()
    # Signal de revision du catalogue (module 3) : lecture seule, aucun
    # recalcul. Absent des listes pour ne pas ajouter une requete par devis.
    indicateur_catalogue = serializers.SerializerMethodField()
    # Sélection des composants à chiffrer (écriture seule). Le parcours de
    # devis choisit le produit puis ses composants ; cette liste restreint le
    # calcul à la sélection réelle. Sans elle, tout le produit est chiffré.
    composants = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        allow_empty=False,
        write_only=True,
        help_text="Identifiants des composants du produit à retenir pour le devis.",
    )
    # Durée calculée côté serveur à partir des temps d'opération du catalogue.
    # `duree_production_auto` indique au frontend que le champ est en lecture
    # seule ; `duree_production_minutes` expose le temps brut ayant servi au
    # calcul (0 = aucune opération exploitable).
    duree_production_auto = serializers.SerializerMethodField()
    duree_production_minutes = serializers.SerializerMethodField()
    composants_selectionnes = serializers.SerializerMethodField()

    class Meta:
        model = Devis
        fields = [
            "id", "commande", "produit_catalogue", "options_ajustees",
            "composants", "composants_selectionnes",
            "prix_revient", "prix_vente", "prix_vente_min", "prix_vente_max",
            "avertissement_marge",
            "prix_revient_par_exemplaire", "prix_vente_par_exemplaire",
            "prix_vente_min_par_exemplaire", "prix_vente_max_par_exemplaire",
            "indicateur_catalogue", "duree_production", "duree_production_auto",
            "duree_production_minutes",
            "date_devis", "valide", "valide_par", "estimation_ia",
            "pluriannuel", "duree_contrat_annees", "taux_inflation_projete",
            "lignes_devis", "remarques_lignes",
            "options", "lignes_matiere_detail", "lignes_operation_detail",
        ]
        read_only_fields = [
            "date_devis", "valide_par", "estimation_ia", "lignes_devis",
            "duree_production_auto", "duree_production_minutes",
            "composants_selectionnes",
        ]
        extra_kwargs = {"prix_revient": {"required": False}}

    def get_duree_production_auto(self, obj):
        """Le champ de durée est-il piloté par le serveur (devis catalogue) ?"""
        return bool(obj.produit_catalogue_id)

    def get_composants_selectionnes(self, obj):
        """
        Composants effectivement chiffrés, relus depuis les LigneDevis.

        La sélection n'est pas un champ stocké séparément : elle est déduite
        des lignes réellement générées, ce qui évite un second référentiel et
        tout risque de divergence entre la sélection et le chiffrage.
        """
        if not obj.produit_catalogue_id:
            return []
        return list(
            obj.lignes_devis.order_by("composant__ordre")
            .values_list("composant_id", flat=True)
        )

    def get_duree_production_minutes(self, obj):
        """Temps d'opération total (minutes) ayant servi au calcul de la durée."""
        if not obj.produit_catalogue_id:
            return None
        # Calcul coûteux (parcours de la nomenclature) : réservé à la fiche
        # détail, comme l'indicateur de révision du catalogue.
        if not self.context.get("avec_indicateur_catalogue"):
            return None
        composants_ids = self.get_composants_selectionnes(obj) or None
        try:
            resultat = obj.produit_catalogue.calculer_prix_revient(
                obj.commande.quantite, composants_ids
            )
        except DjangoValidationError:
            # Produit incomplet : la durée n'est pas déterminable, on ne
            # fabrique aucune valeur de repli.
            return None
        return resultat.get("temps_operation_minutes", 0)


    def get_avertissement_marge(self, obj):
        """
        Message d'ecart a la fourchette de marge (RG36) pour un brouillon,
        None sinon.

        Aucun controle n'est rejete ici : la decision Q3 autorise un brouillon
        hors bande pendant les ajustements, a la condition expresse que
        l'avertissement soit visible. Un devis deja validé n'est pas affiche :
        il est engage (RG16) et aucun recalcul ne viendra le rattraper.
        """
        if obj.valide:
            return None
        return obj.erreur_prix_vente_hors_marge(obj.prix_vente)

    def get_prix_revient_par_exemplaire(self, obj):
        return obj.prix_revient_par_exemplaire()

    def get_prix_vente_par_exemplaire(self, obj):
        return calculs.prix_par_exemplaire(obj.prix_vente, obj.commande.quantite)

    def get_prix_vente_min_par_exemplaire(self, obj):
        borne_min, _ = obj.bornes_prix_vente_par_exemplaire()
        return borne_min

    def get_prix_vente_max_par_exemplaire(self, obj):
        _, borne_max = obj.bornes_prix_vente_par_exemplaire()
        return borne_max

    def get_estimation_ia(self, obj):
        from apps.ia.models import EstimationIA

        try:
            estimation = obj.estimation_ia
        except EstimationIA.DoesNotExist:
            return None
        return EstimationIAResumeSerializer(estimation).data

    def get_lignes_matiere_detail(self, obj):
        """Expose le detail matiere de toutes les LigneDevis du devis (RG39)."""
        lignes = _objets_prefetches(obj, "lignes_devis", "lignes_matiere")
        if lignes is None:
            lignes = LigneMatiereDevis.objects.filter(
                ligne_devis__devis=obj
            ).select_related("article")
        return LigneMatiereDevisSerializer(lignes, many=True).data

    def get_lignes_operation_detail(self, obj):
        """Expose le detail operation de toutes les LigneDevis du devis (RG39)."""
        lignes = _objets_prefetches(obj, "lignes_devis", "lignes_operation")
        if lignes is None:
            lignes = LigneOperationDevis.objects.filter(
                ligne_devis__devis=obj
            ).select_related("poste")
        return LigneOperationDevisSerializer(lignes, many=True).data

    def get_prix_vente_min(self, obj):
        borne_min, _ = obj.bornes_prix_vente()
        return borne_min

    def get_indicateur_catalogue(self, obj):
        """
        Module 3 : indique si le catalogue a ete revise depuis l'etablissement
        du devis, sur les valeurs ayant servi a son chiffrage.

        Retourne None pour un devis valide (le chiffrage est fige par RG16 : la
        mention ne declencherait aucun acte) et None hors de la fiche detail
        (flag pose par la vue), afin de ne pas surcharger les listes.
        """
        if obj.valide or not self.context.get("avec_indicateur_catalogue"):
            return None
        return obj.modifications_catalogue_depuis_etablissement()

    def get_prix_vente_max(self, obj):
        _, borne_max = obj.bornes_prix_vente()
        return borne_max

    def validate_remarques_lignes(self, valeur):
        """RG30 : les remarques ne sont acceptées qu'à la création d'un devis catalogue."""
        if self.instance is not None:
            raise serializers.ValidationError(
                "Les remarques de lignes ne peuvent être définies qu'à la création du devis (RG30)."
            )
        return valeur

    def validate(self, attrs):
        """
        RG27 (mise à jour STI) : un devis rattaché à un produit du catalogue
        calcule automatiquement son prix de revient à partir de la
        nomenclature du produit ; un devis hors catalogue doit fournir son
        prix de revient explicitement.
        """
        commande = attrs.get("commande", getattr(self.instance, "commande", None))

        # P1 : la validation d'un devis declenche le statut VALIDEE et la
        # generation du dossier (RG4/RG5). Elle ne doit donc passer que par
        # l'acte de validation (DevisDetailView), jamais par la creation d'un
        # devis deja marque valide : ce chemin creait un devis engage sans
        # dossier, sans reservation et sans transition de commande.
        if self.instance is None:
            if attrs.get("valide") is True:
                raise serializers.ValidationError(
                    {
                        "valide": (
                            "Un devis ne peut pas être créé déjà validé : créez-le "
                            "comme brouillon, puis validez-le (RG4/RG5/RG16)."
                        )
                    }
                )
            if commande is not None:
                if commande.statut in (
                    Commande.Statut.ANNULEE,
                    Commande.Statut.LIVREE,
                ):
                    raise serializers.ValidationError(
                        {
                            "commande": (
                                "Aucun devis ne peut être créé pour une commande "
                                "annulée ou déjà livrée."
                            )
                        }
                    )
                if Devis.objects.filter(commande_id=commande.pk).exists():
                    raise serializers.ValidationError(
                        {
                            "commande": (
                                "Cette commande dispose déjà d'un devis : "
                                "modifiez le devis existant plutôt que d'en créer "
                                "un second (RG3)."
                            )
                        }
                    )
        elif "commande" in attrs and attrs["commande"].pk != self.instance.commande_id:
            # OneToOne : changer la commande d'un devis existant reviendrait a
            # detacher le chiffrage de la commande engagee (RG3/RG16).
            raise serializers.ValidationError(
                {
                    "commande": (
                        "La commande d'un devis ne peut pas être remplacée ; "
                        "créez un nouveau devis pour une autre commande."
                    )
                }
            )

        produit_catalogue = attrs.get(
            "produit_catalogue", getattr(self.instance, "produit_catalogue", None)
        )
        composants = attrs.get("composants")
        if composants is not None and not produit_catalogue:
            raise serializers.ValidationError(
                {
                    "composants": (
                        "La sélection de composants ne concerne que les devis "
                        "rattachés à un produit du catalogue."
                    )
                }
            )
        if self.instance is not None and self.instance.valide and composants is not None:
            raise serializers.ValidationError(
                {
                    "composants": (
                        "La sélection des composants d'un devis validé est figée "
                        "(RG16) : créez un nouveau devis pour la modifier."
                    )
                }
            )
        prix_revient = attrs.get(
            "prix_revient", getattr(self.instance, "prix_revient", None)
        )
        if not produit_catalogue and prix_revient is None:
            raise serializers.ValidationError(
                {
                    "prix_revient": (
                        "Obligatoire pour un devis hors catalogue "
                        "(aucun produit_catalogue renseigné) - RG27."
                    )
                }
            )
        if self.instance is not None and "produit_catalogue" in attrs and attrs["produit_catalogue"] != self.instance.produit_catalogue:
            raise serializers.ValidationError({"produit_catalogue": "Le produit catalogue d'un devis existant ne peut pas être remplacé ; créez un nouveau devis."})

        # Durée de production : pour un devis catalogue, elle est calculée
        # exclusivement à partir des temps d'opération du produit (aucune
        # valeur forfaitaire). Une valeur manuelle n'est acceptée que si elle
        # correspond exactement au calcul serveur ; sinon elle est refusée.
        # Pour un devis hors catalogue, elle reste saisie (>= 1 jour).
        duree_production = attrs.get("duree_production")
        if produit_catalogue:
            if commande is not None:
                composants_pour_calcul = composants
                if composants_pour_calcul is None and self.instance is not None:
                    composants_pour_calcul = list(
                        self.instance.lignes_devis.values_list("composant_id", flat=True)
                    ) or None
                try:
                    resultat_duree = produit_catalogue.calculer_prix_revient(
                        commande.quantite, composants_pour_calcul
                    )
                except DjangoValidationError as exc:
                    raise serializers.ValidationError(
                        {"composants": list(exc.messages)}
                    )
                duree_attendue = calculs.duree_production_jours(
                    resultat_duree.get("temps_operation_minutes", 0),
                    settings.DUREE_JOUR_TRAVAIL_MINUTES,
                )
                if "duree_production" in attrs and duree_production != duree_attendue:
                    raise serializers.ValidationError(
                        {
                            "duree_production": (
                                "La durée d'un devis catalogue est calculée par le "
                                "serveur à partir des opérations du produit "
                                f"({duree_attendue} jour(s)) : elle ne peut pas être "
                                "saisie manuellement."
                            )
                        }
                    )
        elif duree_production is not None and duree_production < 1:
            raise serializers.ValidationError({"duree_production": "La durée de production doit être au moins égale à 1 jour."})


        if produit_catalogue and "prix_revient" in attrs:
            raise serializers.ValidationError(
                {
                    "prix_revient": (
                        "Le prix de revient d'un devis catalogue est calculé automatiquement "
                        "à partir des lignes du devis et des options (RG27/RG39)."
                    )
                }
            )
        if prix_revient is not None and prix_revient < 0:
            raise serializers.ValidationError({"prix_revient": "Le prix de revient ne peut pas être négatif."})
        if attrs.get("prix_vente", getattr(self.instance, "prix_vente", None)) is not None and attrs.get("prix_vente", getattr(self.instance, "prix_vente", None)) < 0:
            raise serializers.ValidationError({"prix_vente": "Le prix de vente ne peut pas être négatif."})
        # RG36 (module 4, decisions Q2 et Q3) : la bande de marge est exigible
        # (1) quand le client modifie le prix de vente et (2) au moment ou le
        # devis passe a l'etat valide — l'acte qui engage l'INM. Un brouillon
        # peut rester hors bande pendant les ajustements : l'ecart est expose
        # en lecture (champ avertissement_marge) et le refus n'intervient
        # qu'a la validation. Les devis pluriannuels echappent au controle :
        # leur prix de vente est une projection serveur (RG22), pas une saisie
        # manipulable par le client.
        prix_vente_saisi = attrs.get("prix_vente", None)
        pluriannuel_courant = attrs.get("pluriannuel", getattr(self.instance, "pluriannuel", False))
        passage_a_valide = (
            attrs.get("valide", False) is True
            and not getattr(self.instance, "valide", False)
        )
        if (
            self.instance is not None
            and self.instance.produit_catalogue is not None
            and not pluriannuel_courant
            and (prix_vente_saisi is not None or passage_a_valide)
        ):
            prix_vente_a_controle = (
                prix_vente_saisi if prix_vente_saisi is not None else self.instance.prix_vente
            )
            message = self.instance.erreur_prix_vente_hors_marge(prix_vente_a_controle)
            if message:
                raise serializers.ValidationError({"prix_vente": message})
        # UC-13 / tableau des acteurs (Agent SDO) : « modifie un devis tant
        # qu'il n'est pas validé ». Un devis déjà validé (self.instance.valide
        # True) ne peut plus être modifié, hormis la re-confirmation sans
        # changement du champ `valide` lui-même - cette contrainte n'était
        # pas encore vérifiée avant cette correction.
        if self.instance is not None and self.instance.valide:
            if attrs.get("valide", True) is False:
                raise serializers.ValidationError({"valide": "Un devis validé ne peut pas être réouvert."})
            champs_modifies = {
                cle: valeur for cle, valeur in attrs.items()
                if cle != "valide" and valeur != getattr(self.instance, cle, None)
            }
            if champs_modifies:
                raise serializers.ValidationError(
                    "Un devis déjà validé ne peut plus être modifié (RG16, UC-13)."
                )

        """RG22 : un devis pluriannuel doit porter une duree et un taux d'inflation avant validation."""
        pluriannuel = attrs.get("pluriannuel", getattr(self.instance, "pluriannuel", False))
        valide = attrs.get("valide", getattr(self.instance, "valide", False))

        if pluriannuel and valide:
            duree = attrs.get("duree_contrat_annees", getattr(self.instance, "duree_contrat_annees", None))
            taux = attrs.get("taux_inflation_projete", getattr(self.instance, "taux_inflation_projete", None))
            erreurs = {}
            if not duree:
                erreurs["duree_contrat_annees"] = "Obligatoire pour valider un devis pluriannuel (RG22)."
            elif duree > Devis.DUREE_CONTRAT_MAX_ANNEES:
                erreurs["duree_contrat_annees"] = (
                    f"Ne peut excéder {Devis.DUREE_CONTRAT_MAX_ANNEES} ans (RG22)."
                )
            if taux is None:
                erreurs["taux_inflation_projete"] = (
                    "Le taux d'inflation projeté est obligatoire pour valider un devis pluriannuel (RG22)."
                )
            if erreurs:
                raise serializers.ValidationError(erreurs)

        return attrs

    def create(self, validated_data):
        # Champs write_only portés par le devis, traités par la vue (RG30,
        # sélection des composants).
        validated_data.pop("remarques_lignes", None)
        validated_data.pop("composants", None)
        return super().create(validated_data)

    def update(self, instance, validated_data):
        validated_data.pop("remarques_lignes", None)
        validated_data.pop("composants", None)
        return super().update(instance, validated_data)


class CommandeSerializer(serializers.ModelSerializer):
    organisme_nom = serializers.CharField(source="organisme.nom", read_only=True)
    client_nom = serializers.CharField(source="client.nom", read_only=True)
    devis = DevisSerializer(read_only=True)
    a_un_dossier = serializers.SerializerMethodField()

    class Meta:
        model = Commande
        fields = [
            "id", "numero", "date_commande", "statut", "delai_contractuel",
            "date_livraison_souhaitee",
            "nature", "type_document", "quantite", "atelier", "est_fictif",
            "organisme", "organisme_nom", "client", "client_nom",
            "cree_par", "devis", "a_un_dossier",
        ]
        read_only_fields = ["numero", "date_commande", "cree_par", "est_fictif", "statut"]

    def get_a_un_dossier(self, obj):
        return hasattr(obj, "dossier_fabrication")

    def validate(self, attrs):
        """RG19 : delai contractuel obligatoire si l'organisme n'est pas un particulier."""
        organisme = attrs.get("organisme") or getattr(self.instance, "organisme", None)
        delai = attrs.get(
            "delai_contractuel",
            getattr(self.instance, "delai_contractuel", None),
        )

        # Module 12 : le client eventuel doit appartenir a l'organisme de la
        # commande. On ne fait pas confiance au seul frontend (spec §4, §8) :
        # un client d'un autre organisme est refuse, meme si l'identifiant est
        # valable. `organisme` est obligatoire (contract preserve), donc on
        # peut toujours comparer.
        client = attrs.get("client", getattr(self.instance, "client", None))
        if client is not None and organisme is not None and client.organisme_id != organisme.pk:
            raise serializers.ValidationError({
                "client": (
                    "Le client selectionne n'appartient pas a l'organisme de "
                    "cette commande. Choisissez un client de cet organisme, "
                    "ou changez d'organisme."
                )
            })

        # RG21 : la nature (sur confection / standardisee) determine le
        # circuit de devis applique des la creation et ne peut plus changer
        # une fois le devis valide, pour eviter d'appliquer retroactivement
        # une autre logique de calcul a une commande deja engagee.
        if self.instance is not None and "nature" in attrs:
            devis = getattr(self.instance, "devis", None)
            if devis is not None and devis.valide and attrs["nature"] != self.instance.nature:
                raise serializers.ValidationError(
                    {
                        "nature": (
                            "La nature de la commande ne peut plus être modifiée "
                            "après validation du devis (RG21)."
                        )
                    }
                )

        quantite = attrs.get("quantite", getattr(self.instance, "quantite", None))
        if quantite is not None and quantite < 1:
            raise serializers.ValidationError({"quantite": "La quantité commandée doit être au moins égale à 1."})

        if self.instance is not None:
            devis = getattr(self.instance, "devis", None)
            if devis is not None:
                champs_proteges = {
                    "organisme", "delai_contractuel", "date_livraison_souhaitee",
                    "nature", "type_document", "quantite", "atelier", "client",
                }
                modifies = [
                    champ for champ in champs_proteges
                    if champ in attrs and attrs[champ] != getattr(self.instance, champ)
                ]
                if modifies:
                    raise serializers.ValidationError(
                        "Une commande liée à un devis ne peut plus modifier ses données structurantes ; créez un nouveau devis si nécessaire."
                    )

        if (
            organisme
            and organisme.type != OrganismeClient.TypeOrganisme.PARTICULIER
            and not delai
        ):
            raise serializers.ValidationError(
                {
                    "delai_contractuel": (
                        "Le délai contractuel est obligatoire pour une "
                        "commande étatique (RG19)."
                    )
                }
            )
        return attrs


class AtelierSerializer(serializers.ModelSerializer):
    chef_atelier_nom = serializers.CharField(
        source="chef_atelier.get_full_name", read_only=True, default=None
    )

    class Meta:
        model = Atelier
        fields = ["id", "nom", "chef_atelier", "chef_atelier_nom", "capacite"]


class EtapeProductionSerializer(serializers.ModelSerializer):
    poste_nom = serializers.CharField(source="poste.nom", read_only=True, default=None)

    class Meta:
        model = EtapeProduction
        fields = ["id", "dossier", "ordre", "libelle", "poste", "poste_nom", "statut", "date_debut", "date_fin"]

    def validate(self, attrs):
        if self.instance is not None:
            for champ in ("dossier", "ordre", "poste"):
                if champ in attrs and attrs[champ] != getattr(self.instance, champ):
                    raise serializers.ValidationError({champ: "Ce champ ne peut pas être modifié sur une étape existante."})
        # RG17 : la creation d'une etape passe par une liste, ou DRF n'appelle
        # pas has_object_permission. Un Chef pourrait donc adresser un dossier
        # d'un autre atelier en devinant son identifiant : on verrouille ici le
        # rattachement a l'atelier dont il a la charge.
        dossier = attrs.get("dossier") or getattr(self.instance, "dossier", None)
        if dossier and dossier.statut_production == DossierFabrication.Statut.TERMINE:
            raise serializers.ValidationError({
                "dossier": "Le dossier est clôturé : ses étapes ne peuvent plus être ajoutées ni modifiées."
            })
        request = self.context.get("request")
        if request is not None and not atelier_accessible_pour_ecriture(request, dossier):
            raise serializers.ValidationError(
                {"dossier": "Ce dossier n'appartient pas a votre atelier (RG17)."}
            )
        return attrs


class DossierFabricationSerializer(serializers.ModelSerializer):
    atelier_nom = serializers.CharField(source="atelier.get_nom_display", read_only=True)
    commande_numero = serializers.CharField(source="commande.numero", read_only=True)
    etapes = EtapeProductionSerializer(many=True, read_only=True)

    class Meta:
        model = DossierFabrication
        fields = [
            "id", "commande", "commande_numero", "numero_dossier",
            "atelier", "atelier_nom", "statut_production", "date_creation", "date_cloture", "etapes",
        ]
        # Correction : le champ commande etait en lecture seule. Le bouton de
        # creation manuelle du dossier (repli officiel quand la generation
        # automatique RG4 a echoue) poste uniquement la commande : ce champ etait
        # silencieusement ignore, validated_data restait vide, et Django tentait
        # une insertion avec commande_id / atelier_id NULL -> erreur 500
        # ORA-01400 au lieu de creer le dossier. La commande reste non modifiable
        # apres la creation (garde dans validate()).
        # `atelier` est en lecture seule : la valeur n'est jamais fournie par le
        # client, elle est derivee de la commande dans validate() (a la creation)
        # ou figee ensuite (la reaffectation releve de la regle metier Q6, non
        # validee). La configuration retractait `extra_kwargs = {"atelier":
        # {"required": False}}` en plus d'un `read_only_fields` : redondant et
        # contradictoire (un champ lecture seule n'est jamais requis), supprime
        # sans changer le comportement.
        read_only_fields = ["numero_dossier", "date_creation", "atelier", "date_cloture"]

    def validate(self, attrs):
        """RG5 : dossier cree uniquement pour une commande validee, une seule fois."""
        commande = attrs.get("commande") or getattr(self.instance, "commande", None)

        # P2 : une commande annulée ne doit plus pouvoir progresser en
        # production. Sans cette garde, le Chef d'atelier pouvait faire passer a
        # EN_COURS / TERMINE le dossier d'une commande pourtant annulée — et
        # jusqu'à l'émission d'une facture définitive (RG13) sur du travail qui
        # n'a plus lieu d'être.
        if commande is not None and commande.statut == Commande.Statut.ANNULEE:
            raise serializers.ValidationError(
                {
                    "commande": (
                        "Cette commande est annulée : son dossier de fabrication "
                        "ne peut plus être créé ni progressé."
                    )
                }
            )

        if commande and self.instance is None:
            if commande.statut != Commande.Statut.VALIDEE:
                raise serializers.ValidationError(
                    {"commande": "Un dossier de fabrication ne peut être créé que pour une commande validée (RG5)."}
                )
            if hasattr(commande, "dossier_fabrication"):
                raise serializers.ValidationError(
                    {"commande": "Cette commande dispose déjà d'un dossier de fabrication (RG5)."}
                )

        # Une fois le dossier cree, il reste rattache a sa commande a vie.
        if self.instance is not None and "commande" in attrs:
            if attrs["commande"].pk != self.instance.commande_id:
                raise serializers.ValidationError(
                    {"commande": "La commande d'un dossier de fabrication ne peut pas être modifiée."}
                )

        # Module 7 (G) : cloture coherentee du dossier. Passer a TERMINE est
        # refuse quand du travail est encore ouvert — etape EN_COURS, execution
        # EN_COURS, ou execution terminee non validee par le Chef d'atelier
        # (la validation §E devient prerequis de cloture). Regle volontairement
        # limitee a l'encours : imposer toutes les etapes TERMINEE bloquerait
        # des parcours existants (tests P2, facturation RG13) et releve d'une
        # decision metier non etablie, signalee au rapport.
        statut_effectif = attrs.get("statut_production")
        if (
            self.instance is not None
            and statut_effectif == DossierFabrication.Statut.TERMINE
            and self.instance.statut_production != DossierFabrication.Statut.TERMINE
        ):
            bloquants = []
            if self.instance.etapes.filter(statut=EtapeProduction.Statut.EN_COURS).exists():
                bloquants.append("des étapes de production sont encore en cours")
            executions = self.instance.executions_operation
            if executions.filter(statut=ExecutionOperation.Statut.EN_COURS).exists():
                bloquants.append("des exécutions d'opération sont encore en cours")
            if executions.filter(
                statut=ExecutionOperation.Statut.EXECUTEE, valide_par__isnull=True
            ).exists():
                bloquants.append("des exécutions terminées n'ont pas été validées par le Chef d'atelier")
            if bloquants:
                raise serializers.ValidationError({
                    "statut_production": (
                        "Clôture impossible : " + ", ".join(bloquants)
                        + ". Terminez et faites valider le travail en cours avant de clôturer."
                    )
                })

        # Correctif : Commande.atelier (texte, choisi des la creation de la
        # commande pour l'estimation IA) et DossierFabrication.atelier (FK,
        # affectation reelle - RG6) pouvaient diverger silencieusement car
        # rien ne les reliait. Si l'atelier n'est pas explicitement fourni a
        # la creation du dossier, on le derive de Commande.atelier plutot
        # que de laisser un champ obligatoire echouer ou diverger.
        if not attrs.get("atelier") and commande:
            try:
                attrs["atelier"] = Atelier.objects.get(nom=commande.atelier)
            except Atelier.DoesNotExist:
                raise serializers.ValidationError(
                    {"atelier": f"Aucun atelier de référence pour « {commande.atelier} »."}
                )
        return attrs

    def create(self, validated_data):
        # P1 (concurrence) : le test « deja un dossier » de validate() porte sur
        # une instance Commande potentiellement perimee. Deux creations
        # manuelles simultanees pouvaient donc toutes deux passer, puis violer
        # la contrainte OneToOne (500). On verrouille la commande et on
        # reverifie sous verrou, dans la meme transaction que l'insertion.
        commande = validated_data.get("commande")
        try:
            with transaction.atomic():
                if commande is not None:
                    Commande.objects.select_for_update().get(pk=commande.pk)
                    if DossierFabrication.objects.filter(
                        commande_id=commande.pk
                    ).exists():
                        raise serializers.ValidationError(
                            {
                                "commande": (
                                    "Cette commande dispose déjà d'un dossier de "
                                    "fabrication (RG5)."
                                )
                            }
                        )
                dossier = super().create(validated_data)
                self._synchroniser_atelier_commande(dossier)
                self._synchroniser_statut_commande(dossier)
                return dossier
        except IntegrityError:
            # Course residuelle (base sans verrou effectif) : la contrainte
            # unique a fait son travail, on renvoie un 400 lisible.
            raise serializers.ValidationError(
                {
                    "commande": (
                        "Cette commande dispose déjà d'un dossier de fabrication "
                        "(RG5)."
                    )
                }
            )

    def update(self, instance, validated_data):
        dossier = super().update(instance, validated_data)
        self._synchroniser_atelier_commande(dossier)
        self._synchroniser_statut_commande(dossier)
        return dossier

    @staticmethod
    def _synchroniser_atelier_commande(dossier):
        """
        Correctif : des qu'un dossier de fabrication existe, il devient la
        source de verite pour l'atelier (RG6). On resynchronise
        Commande.atelier pour eliminer toute divergence entre les deux champs.

        Correction P1 : save() remplace queryset.update() - aucune transition
        d'etat ne doit contourner les signaux (notifications RG18), et
        l'instance en memoire reste coherente avec la base.
        """
        nom_atelier = dossier.atelier.nom
        if dossier.commande.atelier != nom_atelier:
            dossier.commande.atelier = nom_atelier
            dossier.commande.save(update_fields=["atelier"])

    @staticmethod
    def _synchroniser_statut_commande(dossier):
        """
        Synchronise le statut de la commande avec celui de son dossier, en
        n'utilisant QUE les transitions deja en vigueur dans le projet :

          - EN_COURS : une commande validee passe en production (EN_PRODUCTION)
            des que le Chef lance le dossier (RG17) ;
          - CREE : une commande en production revient a validee si le dossier
            est referme (reouverture) ;
          - TERMINE : ne modifie VOLONTAIREMENT PAS le statut de la commande.
            La fin de fabrication n'est pas la livraison : le statut LIVREE est
            pose exclusivement par l'emission de la facture definitive (RG13,
            cf. apps.facturation.views.FactureListCreateView.perform_create),
            laquelle exige justement un dossier TERMINE. Aucun statut
            intermediaire « production terminee » n'existe dans Commande.Statut ;
            en inventer un, ou pousser LIVREE ici, fausserait le circuit de
            facturation et la regle RG13. Une commande reste donc EN_PRODUCTION
            tant qu'elle n'a pas ete facturee, meme si son dossier est clos.

        Les statuts ANNULEE et LIVREE ne sont jamais ecrases : une commande deja
        livree ou annulee ne peut pas revenir en arriere du seul fait d'une
        ecriture sur son dossier.

        Correction P1 : save() remplace queryset.update() pour que le passage
        EN_PRODUCTION / VALIDEE declenche la notification automatique RG18.
        """
        commande = dossier.commande
        statut_commande = commande.statut
        if statut_commande in (Commande.Statut.ANNULEE, Commande.Statut.LIVREE):
            return
        if dossier.statut_production == DossierFabrication.Statut.EN_COURS and statut_commande == Commande.Statut.VALIDEE:
            commande.statut = Commande.Statut.EN_PRODUCTION
            commande.save(update_fields=["statut"])
        elif dossier.statut_production == DossierFabrication.Statut.CREE and statut_commande == Commande.Statut.EN_PRODUCTION:
            commande.statut = Commande.Statut.VALIDEE
            commande.save(update_fields=["statut"])
        # TERMINE : aucun changement volontaire (RG13, la livraison releve de la facture).


class ArticleSerializer(serializers.ModelSerializer):
    est_en_alerte = serializers.BooleanField(read_only=True)
    quantite_disponible = serializers.DecimalField(
        read_only=True,
        max_digits=12,
        decimal_places=2
    )

    class Meta:
        model = Article
        fields = [
            "id", "designation", "emplacement_stock", "classe_comptable", "type_papier", "type_encre",
            "type_film", "unite", "cout_unitaire", "quantite_stock", "quantite_reservee",
            "quantite_disponible", "seuil_securite", "est_en_alerte",
        ]
        # La quantite en stock ne doit jamais etre modifiee directement :
        # elle n'evolue que via la creation de MouvementStock, pour garder
        # une tracabilite complete (RG8, RG9, RG10).
        read_only_fields = ["quantite_stock", "quantite_reservee", "quantite_disponible"]


class MouvementStockSerializer(serializers.ModelSerializer):
    article_designation = serializers.CharField(source="article.designation", read_only=True)
    dossier_numero = serializers.CharField(source="dossier.numero_dossier", read_only=True, default=None)
    # RG9/RG10 : traçabilité de qui a validé le mouvement — le champ
    # valide_par n'était exposé que comme identifiant brut, sans libellé
    # exploitable côté interface.
    valide_par_nom = serializers.SerializerMethodField()

    def get_valide_par_nom(self, obj):
        if not obj.valide_par_id:
            return None
        return obj.valide_par.get_full_name() or obj.valide_par.username

    class Meta:
        model = MouvementStock
        fields = [
            "id", "article", "article_designation", "dossier", "dossier_numero",
            "type_mouvement", "quantite", "commentaire", "date_mouvement", "valide_par", "valide_par_nom",
        ]
        read_only_fields = ["date_mouvement", "valide_par"]

    def validate(self, attrs):
        if self.instance is not None:
            raise serializers.ValidationError(
                "Un mouvement de stock ne peut pas être modifié après sa création."
            )

        quantite = attrs.get("quantite")
        if quantite is None or quantite <= 0:
            raise serializers.ValidationError({"quantite": "La quantité doit être strictement positive."})

        type_mouvement = attrs.get("type_mouvement")
        dossier = attrs.get("dossier")

        # Module 5 (decision 4.2) : reservation, sortie et liberation s'imputent
        # sur le solde reserve par UN dossier. Sans dossier, la quantite ne peut
        # plus etre consommee ni liberee ensuite, et le blocage de capacite
        # devient invisible. L'ENTREE reste autorisee sans dossier (apport du
        # magasin : aucune regle existante ne l'assortit d'un dossier). Le
        # controle definitif vit aussi dans MouvementStock.clean(), pour couvrir
        # l'admin et l'ORM direct.
        if type_mouvement in MouvementStock.TYPES_EXIGEANT_UN_DOSSIER and dossier is None:
            raise serializers.ValidationError({
                "dossier": (
                    "Une réservation, une sortie ou une libération doit être "
                    "rattachée à un dossier de fabrication."
                )
            })

        # Pre- controles avant le verrou atomique du modele, pour renvoyer une
        # 400 lisible. La verification autoritaire (sous select_for_update)
        # reste dans MouvementStock.save().
        article = attrs.get("article")
        if article is not None and type_mouvement == MouvementStock.TypeMouvement.RESERVATION:
            # RG11 : on ne reserve que ce qui est disponible.
            disponible = article.quantite_stock - article.quantite_reservee
            if disponible < quantite:
                raise serializers.ValidationError({
                    "quantite": (
                        f"Quantité disponible insuffisante (RG11) : "
                        f"{disponible} {article.unite} disponible(s), "
                        f"{quantite} demandé(s)."
                    )
                })
        elif (
            article is not None
            and dossier is not None
            and type_mouvement
            in (
                MouvementStock.TypeMouvement.SORTIE,
                MouvementStock.TypeMouvement.LIBERATION,
            )
        ):
            # Decisions 4.4 et 4.5 : une sortie comme une liberation ne peuvent
            # depasser le solde propre au dossier (reservations - sorties -
            # liberations), calcule par l'helper unique du modele.
            couverte = MouvementStock.quantite_couverte_par_dossier(article.pk, dossier.pk)
            if quantite > couverte:
                raise serializers.ValidationError({
                    "quantite": (
                        f"Quantité réservée par ce dossier insuffisante (RG11/RG34) : "
                        f"{couverte} {article.unite} encore réservé(s) pour "
                        f"« {article.designation} », {quantite} demandé(s)."
                    )
                })

        return attrs