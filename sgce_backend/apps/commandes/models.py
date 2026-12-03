from django.conf import settings
from decimal import Decimal
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import IntegrityError, models, transaction
from django.db.models import F, Q, Sum
from django.utils import timezone

from apps.catalogue import calculs


class SequenceCounter(models.Model):
    """
    Compteur atomique partage, utilise pour generer des numeros metier
    sequentiels (Commande.numero, DossierFabrication.numero_dossier,
    Facture.numero_facture) sans condition de concurrence.

    Correctif : l'ancien pattern `Modele.objects.filter(...).count() + 1`
    n'est pas atomique - deux creations simultanees peuvent lire le meme
    compte avant l'ecriture et calculer le meme numero, ce qui declenche une
    IntegrityError (contrainte unique) au lieu de produire un numero valide.
    `prochain()` verrouille la ligne du compteur (select_for_update) et
    l'incremente dans une transaction, garantissant l'unicite meme sous
    acces concurrents.
    """

    cle = models.CharField(max_length=30, unique=True)
    valeur = models.PositiveIntegerField(default=0)

    class Meta:
        db_table = "sequences_compteurs"

    def __str__(self):
        return f"{self.cle} = {self.valeur}"

    @classmethod
    def prochain(cls, cle):
        """
        Retourne la valeur suivante du compteur `cle`.

        Deux garanties distinctes sont necessaires :
          - la ligne existante est verrouillee (select_for_update) puis
            incrementee par F("valeur") + 1 : deux increments concurrents ne
            peuvent pas lire la meme valeur ;
          - la PREMIERE creation est elle aussi concurrente : deux transactions
            peuvent ne rien trouver puis inserer la meme `cle`, et l'une des
            deux echoue sur la contrainte unique. L'ancien code laissait cette
            IntegrityError remonter. On reessaie alors : la ligne creee par le
            gagnant est desormais visible et sera incrementee normalement.

        Chaque tentative est un atomic imbrique (savepoint) : une IntegrityError
        attrapee ne casse pas la transaction de l'appelant (Commande.save peut
        etre appele dans une transaction plus large).
        """
        dernieres_tentatives = 5
        for tentative in range(dernieres_tentatives):
            try:
                with transaction.atomic():
                    compteur, _ = cls.objects.select_for_update().get_or_create(
                        cle=cle, defaults={"valeur": 0}
                    )
                    compteur.valeur = F("valeur") + 1
                    compteur.save(update_fields=["valeur"])
                    compteur.refresh_from_db(fields=["valeur"])
                    return compteur.valeur
            except IntegrityError:
                # Course sur la creation initiale : la ligne existe maintenant
                # (ou une autre transaction est en train de la creer). On
                # reessaie, sans jamais renvoyer un numero en double.
                if tentative == dernieres_tentatives - 1:
                    raise


class OrganismeClient(models.Model):
    """Organisme a l'origine d'une commande (RG1, RG2)."""

    class TypeOrganisme(models.TextChoices):
        MINISTERE = "MINISTERE", "Ministère"
        COLLECTIVITE = "COLLECTIVITE", "Collectivité territoriale"
        ETABLISSEMENT_PUBLIC = "ETABLISSEMENT_PUBLIC", "Établissement public"
        PARTICULIER = "PARTICULIER", "Particulier"

    nom = models.CharField(max_length=100)
    type = models.CharField(max_length=30, choices=TypeOrganisme.choices)
    nif_stat = models.CharField(
        max_length=30, blank=True, null=True,
        help_text="Numéro d'identification fiscale / statistique.",
    )
    adresse = models.CharField(max_length=255, blank=True)
    telephone = models.CharField(max_length=30, blank=True)
    email = models.EmailField(blank=True)
    contact_principal = models.CharField(
        max_length=100, blank=True,
        help_text="Nom du contact principal chez l'organisme.",
    )
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "organismes_clients"
        verbose_name = "Organisme client"
        verbose_name_plural = "Organismes clients"
        constraints = [
            # Un NIF/STAT renseigné est unique globalement. L'absence est
            # stockée NULL : SQLite et Oracle autorisent alors plusieurs NULL
            # dans l'index unique, sans contrainte partielle ni perte de la
            # protection contre les courses entre deux créations concurrentes.
            models.UniqueConstraint(
                fields=["nif_stat"],
                name="uniq_organismes_nif_stat",
            ),
        ]

    def save(self, *args, **kwargs):
        # Même normalisation pour l'API, l'admin Django et les écritures ORM
        # directes ; une valeur facultative vide est représentée par NULL.
        from .services import normaliser_nif_stat

        self.nif_stat = normaliser_nif_stat(self.nif_stat) or None
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.nom} ({self.get_type_display()})"


class Client(models.Model):
    """Client rattache a un organisme client (Module 12, objectif
    fonctionnel : deux niveaux distincts — l'organisme et le client qui lui
    appartient).

    L'entite historique `OrganismeClient` reste le niveau « organisme »
    (l'institution qui passe commande, RG1) ; `Client` est le niveau
    subordonne (service, direction ou personne physique agissant pour le
    compte de cet organisme). Le champ `contact_principal` d'`OrganismeClient`
    ne suffisait pas : il n'est qu'un nom libre, sans identifiant propre ni
    historique de commandes. Un client porte donc ses propres coordonnees et
    son propre identifiant fiscal/statistique, eventuellement different de
    celui de son organisme.

    Aucune donnee historique n'est migree automatiquement vers cette table :
    les anciennes commandes restent rattachees a leur seul organisme
    (`Commande.client` = NULL), et aucun rapprochement n'est tente sur la
    seule ressemblance de nom (spec §9).
    """

    organisme = models.ForeignKey(
        OrganismeClient,
        on_delete=models.PROTECT,
        related_name="clients",
        help_text="Organisme auquel ce client appartient. PROTECT : on ne "
        "supprime pas un organisme encore porteur de clients.",
    )
    nom = models.CharField(
        max_length=100,
        help_text="Nom ou raison sociale du client (obligatoire).",
    )
    nif_stat = models.CharField(
        max_length=30, blank=True, null=True,
        help_text="Numéro d'identification fiscale / statistique propre au client.",
    )
    adresse = models.CharField(max_length=255, blank=True)
    telephone = models.CharField(max_length=30, blank=True)
    email = models.EmailField(blank=True)
    contact_responsable = models.CharField(
        max_length=100, blank=True,
        help_text="Personne responsable ou point de contact chez ce client.",
    )
    date_creation = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "clients"
        verbose_name = "Client"
        verbose_name_plural = "Clients"
        ordering = ["nom"]
        constraints = [
            # Unicité du NIF/STAT renseigné *dans un même organisme* : le
            # même identifiant peut exister dans deux organismes distincts.
            #
            # Oracle ne gère pas les index partiels et, contrairement à
            # SQLite, n'ignore pas une valeur NULL dans un index composite :
            # une contrainte (organisme, nif_stat) rendrait donc unique un
            # client sans NIF par organisme et provoquerait ORA-00001.
            #
            # L'index fonctionnel ci-dessous neutralise LES DEUX colonnes
            # lorsque nif_stat est NULL : la clé devient entièrement NULL et
            # Oracle ne l'indexe pas, ce qui autorise plusieurs clients sans
            # NIF dans le même organisme. Dès qu'un NIF est renseigné, les
            # deux expressions reprennent organisme_id et nif_stat : le
            # couple reste unique par organisme, y compris face à deux
            # créations concurrentes.
            models.UniqueConstraint(
                models.Case(
                    models.When(
                        nif_stat__isnull=True, then=models.Value(None)
                    ),
                    default=models.F("organisme_id"),
                    output_field=models.IntegerField(),
                ),
                models.Case(
                    models.When(
                        nif_stat__isnull=True, then=models.Value(None)
                    ),
                    default=models.F("nif_stat"),
                    output_field=models.CharField(max_length=30),
                ),
                name="uniq_client_nif_par_organisme",
            ),
        ]

    def save(self, *args, **kwargs):
        from .services import normaliser_nif_stat

        self.nif_stat = normaliser_nif_stat(self.nif_stat) or None
        super().save(*args, **kwargs)

    def __str__(self):
        return f"{self.nom} ({self.organisme.nom})"


class Commande(models.Model):
    """
    Commande passee par un organisme (RG1). Le delai contractuel est
    obligatoire pour une commande etatique soumise a marche public (RG19).
    """

    class Statut(models.TextChoices):
        EN_ATTENTE = "EN_ATTENTE", "En attente"
        DEVIS = "DEVIS", "Devis en cours"
        VALIDEE = "VALIDEE", "Validée"
        EN_PRODUCTION = "EN_PRODUCTION", "En production"
        LIVREE = "LIVREE", "Livrée"
        ANNULEE = "ANNULEE", "Annulée"

    class TypeDocument(models.TextChoices):
        JOURNAL_OFFICIEL = "JOURNAL_OFFICIEL", "Journal officiel"
        BULLETIN_ANNONCES = "BULLETIN_ANNONCES", "Bulletin d'annonces légales"
        FORMULAIRE_ADMINISTRATIF = "FORMULAIRE_ADMINISTRATIF", "Formulaire administratif"
        CACHET_ADMINISTRATIF = "CACHET_ADMINISTRATIF", "Cachet administratif"
        DOCUMENT_FIDUCIAIRE = "DOCUMENT_FIDUCIAIRE", "Document fiduciaire"
        AUTRE = "AUTRE", "Autre"

    class Atelier(models.TextChoices):
        SPA = "SPA", "Service de Production A"
        SPB = "SPB", "Service de Production B"

    class Nature(models.TextChoices):
        SUR_CONFECTION = "SUR_CONFECTION", "Sur confection (sur-mesure)"
        STANDARDISEE = "STANDARDISEE", "Standardisée (prix fixe)"

    numero = models.CharField(max_length=15, unique=True, blank=True)
    date_commande = models.DateTimeField(auto_now_add=True)
    statut = models.CharField(max_length=20, choices=Statut.choices, default=Statut.EN_ATTENTE)
    delai_contractuel = models.DateField(
        null=True, blank=True,
        help_text="Obligatoire pour les commandes étatiques soumises à marché public (RG19).",
    )
    date_livraison_souhaitee = models.DateField(
        null=True, blank=True,
        help_text="Date de livraison souhaitée par le client.",
    )

    nature = models.CharField(
        max_length=20, choices=Nature.choices, default=Nature.STANDARDISEE,
        help_text=(
            "Distingue le circuit de devis applique : sur confection (devis "
            "au cas par cas) ou standardisee (prix unitaire fixe). Fixee a "
            "la creation et non modifiable apres validation du devis (RG21)."
        ),
    )

    type_document = models.CharField(
        max_length=30, choices=TypeDocument.choices, default=TypeDocument.AUTRE
    )
    quantite = models.PositiveIntegerField(default=1)
    atelier = models.CharField(max_length=5, choices=Atelier.choices, default=Atelier.SPA)

    est_fictif = models.BooleanField(
        default=False,
        help_text="Commande generee artificiellement pour entrainer le modele IA en l'absence d'historique reel.",
    )

    organisme = models.ForeignKey(
        OrganismeClient, on_delete=models.PROTECT, related_name="commandes"
    )
    # Module 12 : niveau « client » optionnel, rattache a l'organisme de la
    # commande. Le champ `organisme` reste obligatoire et inchangé (contrat
    # des API des Modules 5 a 11 preserve) : une commande peut exister sans
    # client precise (donnees historiques), et le backend verifie cote serializer
    # que `client.organisme == organisme` quand un client est fourni.
    client = models.ForeignKey(
        Client, on_delete=models.PROTECT, null=True, blank=True,
        related_name="commandes",
        help_text="Client nommement designe au sein de l'organisme (optionnel).",
    )
    cree_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True,
        related_name="commandes_creees",
    )

    class Meta:
        db_table = "commandes"
        ordering = ["-date_commande"]

    def __str__(self):
        return f"Commande {self.numero} ({self.get_statut_display()})"

    def clean(self):
        if (
            self.organisme_id
            and self.organisme.type != OrganismeClient.TypeOrganisme.PARTICULIER
            and not self.delai_contractuel
        ):
            raise ValidationError(
                "Le délai contractuel est obligatoire pour une commande étatique (RG19)."
            )

    def save(self, *args, **kwargs):
        if not self.numero:
            annee = timezone.now().year
            compteur = SequenceCounter.prochain(f"CMD-{annee}")
            self.numero = f"CMD-{annee}-{compteur:04d}"
        super().save(*args, **kwargs)


class Devis(models.Model):
    """
    Devis associe a une commande (RG3). Seul un Agent SDO peut le valider
    (RG16) - controle applique au niveau des vues/permissions.

    Pour un marche public a prix fixe pluriannuel (jusqu'a 5 ans), le taux
    d'inflation projete doit etre renseigne avant validation (RG22), afin
    d'equilibrer le prix unitaire sur toute la duree du contrat plutot que
    de le figer sur le seul cout actuel (risque de perte des l'annee 2-3,
    ou de prix hors marche des le depart).
    """

    DUREE_CONTRAT_MAX_ANNEES = 5

    commande = models.OneToOneField(Commande, on_delete=models.CASCADE, related_name="devis")
    produit_catalogue = models.ForeignKey(
        "catalogue.Produit", on_delete=models.PROTECT, null=True, blank=True,
        related_name="devis_instancies",
        help_text=(
            "Produit du catalogue instancié pour ce devis (RG27, mise à jour STI). "
            "Laissé vide pour un devis hors catalogue, dont le prix de revient est saisi manuellement."
        ),
    )
    options_ajustees = models.JSONField(
        default=dict, blank=True,
        help_text="Options mineures ajustées au devis (ex. couleur du papier de couverture).",
    )
    prix_revient = models.DecimalField(max_digits=12, decimal_places=2, validators=[MinValueValidator(Decimal("0"))])
    prix_vente = models.DecimalField(max_digits=12, decimal_places=2, validators=[MinValueValidator(Decimal("0"))])
    duree_production = models.PositiveIntegerField(
        default=1, help_text="Durée réelle ou estimée de production, en jours."
    )
    date_devis = models.DateTimeField(auto_now_add=True)
    valide = models.BooleanField(default=False)
    valide_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="devis_valides",
    )

    pluriannuel = models.BooleanField(
        default=False,
        help_text="Marché public à prix unitaire fixe sur plusieurs années.",
    )
    duree_contrat_annees = models.PositiveSmallIntegerField(
        null=True, blank=True,
        help_text=f"Durée du contrat à prix fixe, en années (maximum {DUREE_CONTRAT_MAX_ANNEES}).",
    )
    taux_inflation_projete = models.DecimalField(
        max_digits=5, decimal_places=2, null=True, blank=True,
        help_text="Taux d'inflation annuel moyen projeté (%), calculé sur l'historique des 5 dernières années.",
    )

    class Meta:
        db_table = "devis"

    def __str__(self):
        return f"Devis de {self.commande.numero}"

    def clean(self):
        if self.pluriannuel:
            if not self.duree_contrat_annees:
                raise ValidationError(
                    "La durée du contrat est obligatoire pour un devis pluriannuel (RG22)."
                )
            if self.duree_contrat_annees > self.DUREE_CONTRAT_MAX_ANNEES:
                raise ValidationError(
                    f"La durée d'un marché à prix fixe ne peut excéder {self.DUREE_CONTRAT_MAX_ANNEES} ans (RG22)."
                )
            if self.taux_inflation_projete is None:
                raise ValidationError(
                    "Le taux d'inflation projeté est obligatoire pour valider un devis pluriannuel (RG22)."
                )

    def recalculer_prix_revient(self):
        """Recalcule le coût du devis à partir de ses lignes et de ses options."""
        if not self.produit_catalogue_id:
            return self.prix_revient

        total_lignes = sum(
            (ligne.cout_total_estime for ligne in self.lignes_devis.all()),
            Decimal("0"),
        )
        total_options = sum(
            (option.surcout_total for option in self.options.all()),
            Decimal("0"),
        )
        self.prix_revient = (total_lignes + total_options).quantize(Decimal("0.01"))
        return self.prix_revient

    def recalculer_et_sauvegarder_prix_revient(self):
        self.recalculer_prix_revient()
        self.save(update_fields=["prix_revient"])

    def calculer_duree_production(self, composants_ids=None):
        """
        Durée estimée de production (en jours) d'un devis catalogue.

        Elle est déduite uniquement des temps d'opération des composants
        retenus et de la quantité commandée : aucune valeur forfaitaire n'est
        introduite. Retourne 0 lorsque le produit ne porte aucune opération
        exploitable (durée non déterminable), et None pour un devis hors
        catalogue (la durée y reste saisie manuellement).
        """
        if not self.produit_catalogue_id:
            return None
        resultat = self.produit_catalogue.calculer_prix_revient(
            self.commande.quantite, composants_ids
        )
        return calculs.duree_production_jours(
            resultat.get("temps_operation_minutes", 0),
            settings.DUREE_JOUR_TRAVAIL_MINUTES,
        )

    def bornes_prix_vente(self):
        """
        Bornes [min, max] du prix de vente imposees par la fourchette de marge
        du produit catalogue (RG36), dans la MEME convention que le module
        Controle : la marge est calculee SUR LE PRIX DE VENTE,
        marge% = (PV - PR) / PV * 100, d'ou PV = PR / (1 - marge/100).

        La formule vit dans apps.catalogue.calculs.bornes_prix_vente(), source
        unique partagee avec l'estimation prealable du catalogue (module 4, C4) :
        la plage annoncee avant creation ne peut plus diverger de celle appliquee
        au devis.

        Retourne (None, None) si le devis n'est pas rattache au catalogue ou
        si le prix de revient est nul/absent (aucune borne exploitable).
        """
        produit = self.produit_catalogue
        if produit is None:
            return None, None
        return calculs.bornes_prix_vente(self.prix_revient, produit.marge_min, produit.marge_max)

    def prix_revient_par_exemplaire(self):
        """Prix de revient ramene a l'exemplaire (module 4, decision Q4) - lecture seule."""
        return calculs.prix_par_exemplaire(self.prix_revient, self.commande.quantite)

    def bornes_prix_vente_par_exemplaire(self):
        """
        Bornes de prix de vente ramenees a l'exemplaire (module 4, decision Q4).

        Indicatif : la regle RG36 porte sur le prix de vente du LOT. Les bornes
        unitaires sont coupees dans le sens conservateur (min vers le bas, max
        vers le haut) pour rester dans la plage du lot.
        """
        quantite = self.commande.quantite
        borne_min, borne_max = self.bornes_prix_vente()
        return (
            calculs.prix_par_exemplaire(borne_min, quantite),
            calculs.prix_par_exemplaire(borne_max, quantite),
        )

    def erreur_prix_vente_hors_marge(self, prix_vente):
        """
        Retourne un message d'erreur explicite si `prix_vente` sort de la
        bande de marge du produit catalogue (RG36), sinon ``None``. Un
        `prix_vente` null ou un devis sans bande exploitable (hors catalogue,
        prix de revient nul) n'est jamais rejete ici.
        """
        if prix_vente is None:
            return None
        borne_min, borne_max = self.bornes_prix_vente()
        prix_vente = Decimal(str(prix_vente))
        if borne_min is not None and prix_vente < borne_min:
            return (
                f"Le prix de vente {prix_vente} est inferieur au minimum autorise "
                f"{borne_min} (marge minimale {self.produit_catalogue.marge_min}% "
                f"sur le prix de vente - RG36)."
            )
        if borne_max is not None and prix_vente > borne_max:
            return (
                f"Le prix de vente {prix_vente} est superieur au maximum autorise "
                f"{borne_max} (marge maximale {self.produit_catalogue.marge_max}% "
                f"sur le prix de vente - RG36)."
            )
        return None

    def modifications_catalogue_depuis_etablissement(self):
        """
        Nombre de revisions du catalogue intervenues apres l'etablissement du
        devis, sur les valeurs qui ont servi a son chiffrage (module 3).

        Decision métier confirmée (Phase B, module 3) : le devis n'est JAMAIS
        recalcule automatiquement quand un cout du catalogue change, afin que
        les montants engages restent ceux qui ont servi au chiffrage (RG16 pour
        le devis valide, et meme principe pour le brouillon). Le brouillon doit
        en revanche le savoir : l'indicateur signale que les valeurs de
        reference ont bouge depuis, et l'Agent SDO ajuste une ligne s'il veut
        reactualiser le previsionnel.

        Sont comptees : les modifications du cout unitaire des articles cites
        par les lignes matiere du devis, du cout horaire des postes cites par
        ses lignes operation, et de la fourchette de marge du produit instance
        (RG36, qui deplace la bande de prix de vente autorisee).

        Retourne None si le devis n'est pas rattache au catalogue. Cette
        methode ne cree aucune donnee historique : un devis etabli avant
        l'installation du module 3 compte simplement 0 modification.
        """
        produit = self.produit_catalogue
        if produit is None or self.date_devis is None:
            return None

        from apps.catalogue.models import ModificationValeurCatalogue

        cibles = (
            models.Q(
                cible=ModificationValeurCatalogue.Cible.PRODUIT_MARGE_MIN,
                cible_id=produit.id,
            )
            | models.Q(
                cible=ModificationValeurCatalogue.Cible.PRODUIT_MARGE_MAX,
                cible_id=produit.id,
            )
        )
        article_ids = list(
            LigneMatiereDevis.objects.filter(ligne_devis__devis=self).values_list(
                "article_id", flat=True
            )
        )
        if article_ids:
            cibles |= models.Q(
                cible=ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE,
                cible_id__in=article_ids,
            )
        poste_ids = list(
            LigneOperationDevis.objects.filter(ligne_devis__devis=self).values_list(
                "poste_id", flat=True
            )
        )
        if poste_ids:
            cibles |= models.Q(
                cible=ModificationValeurCatalogue.Cible.POSTE_COUT_HORAIRE,
                cible_id__in=poste_ids,
            )

        nombre = ModificationValeurCatalogue.objects.filter(
            cibles, date_modification__gt=self.date_devis
        ).count()
        return {
            "a_reviser": nombre > 0,
            "nombre_modifications": nombre,
            "date_etablissement": self.date_devis,
        }

    def generer_lignes_devis(self, remarques_par_composant=None, composants_ids=None):
        """
        RG27 + RG28 (mise à jour STI) : génère les LigneDevis du devis à
        partir de la nomenclature du produit du catalogue instancié — une
        ligne par composant, chiffrée par le moteur de calcul (RG27, RG29).

        `composants_ids` restreint la génération aux composants réellement
        sélectionnés dans le parcours de devis ; les identifiants sont validés
        par Produit.calculer_prix_revient (appartenance au produit).

        Chaque ligne porte le prévisionnel granulaire (coûts matières et
        opérations estimés, parts fixe et variable) qui servira de support
        de comparaison au contrôle du prix de revient à la clôture (RG28).

        RG30 : une remarque technique fournie par l'Agent SDO (option
        mineure spécifique au devis) prévaut sur le comportement théorique
        du catalogue lors de la génération du dossier de fabrication.

        RG39 (correctif) : chaque LigneDevis est en outre détaillée par
        copie depuis la nomenclature et la gamme du composant catalogue
        (LigneMatiereDevis depuis LigneMatierePremiere, LigneOperationDevis
        depuis LigneOperation), pour la quantité commandée — jusqu'ici
        documenté sur les modèles mais jamais réellement exécuté, ce qui
        laissait ExecutionOperation et la génération du dossier de
        fabrication (RG7, RG34) sans aucune donnée à exploiter.

        Ne fait rien si le devis n'est pas rattaché à un produit du
        catalogue (prévisionnel saisi manuellement, non granulaire).
        Les lignes existantes sont remplacées (recréation du chiffrage).
        """
        if not self.produit_catalogue_id:
            return []

        resultat = self.produit_catalogue.calculer_prix_revient(
            self.commande.quantite, composants_ids
        )
        remarques = remarques_par_composant or {}
        quantite = self.commande.quantite

        LigneDevis.objects.filter(devis=self).delete()
        lignes = []
        for detail in resultat["detail_composants"]:
            composant_id = detail["composant_id"]
            lignes.append(
                LigneDevis(
                    devis=self,
                    composant_id=composant_id,
                    cout_matiere_estime=detail["cout_matiere_estime"],
                    cout_operation_estime=detail["cout_operation_estime"],
                    part_fixe_amortie=detail["part_fixe_amortie"],
                    part_variable=detail["part_variable"],
                    remarque=remarques.get(composant_id, ""),
                )
            )
        # Correction : le backend Oracle ne renseigne PAS les clés primaires
        # après un bulk_create (vérifié par sonde sur la base réelle :
        # pk = [None, None] alors que les lignes sont bien insérées). Comme
        # LigneMatiereDevis et LigneOperationDevis sont rattachées à LigneDevis
        # par une FK, Django refusait ensuite l'insertion (« unsaved related
        # object 'ligne_devis' ») : la création d'un devis catalogue partait en
        # erreur 500 APRÈS l'insertion des LigneDevis, laissant un devis sans
        # détail matière/opération — donc RG39 vide, et à terme un dossier de
        # fabrication sans étape ni réservation. Le nombre de lignes est égal
        # au nombre de composants du produit (quelques lignes) : insertion
        # ligne par ligne, seule méthode qui garantit les clés sur Oracle.
        for ligne in lignes:
            ligne.save()

        # RG39 : copie du detail matiere/operation, composant par composant,
        # depuis la nomenclature et la gamme catalogue.
        lignes_matiere_a_creer = []
        lignes_operation_a_creer = []
        for ligne_devis in lignes:
            matieres, operations = self._details_catalogue_pour_ligne(ligne_devis, quantite)
            lignes_matiere_a_creer.extend(matieres)
            lignes_operation_a_creer.extend(operations)

        if lignes_matiere_a_creer:
            LigneMatiereDevis.objects.bulk_create(lignes_matiere_a_creer)
        if lignes_operation_a_creer:
            LigneOperationDevis.objects.bulk_create(lignes_operation_a_creer)

        self.recalculer_prix_revient()
        # La durée est enregistrée en même temps que le chiffrage : le champ
        # n'est jamais laissé à une valeur manuelle ou forfaitaire pour un
        # devis catalogue.
        self.duree_production = calculs.duree_production_jours(
            resultat.get("temps_operation_minutes", 0),
            settings.DUREE_JOUR_TRAVAIL_MINUTES,
        )
        self.save(update_fields=["prix_revient", "duree_production"])

        return lignes

    @staticmethod
    def _details_catalogue_pour_ligne(ligne_devis, quantite):
        """
        Construit (sans les enregistrer) les LigneMatiereDevis et
        LigneOperationDevis d'une ligne de devis, par copie de la nomenclature
        et de la gamme du composant catalogue (RG39).

        Charges FIXES : valeur unitaire reprise telle quelle, la charge n'est
        pas proportionnelle a la quantite commandee. Charges VARIABLES :
        multipliees par la quantite commandee.

        L'arithmetique est celle de apps.catalogue.calculs, c'est-a-dire
        exactement celle du moteur du catalogue (module 4, C4) : les montants
        generes ici sont centime par centime ceux que Produit.calculer_prix_revient()
        a annonces, d'ou les invariants verifies « tete de ligne = somme de son
        detail RG39 » et « prix de revient du devis = somme des tetes ».

        Methode separee de `generer_lignes_devis` pour que la commande de
        reparation des devis historiques (`reparer_devis_historiques`) recopie
        exactement la meme arithmetique : un devis valide ne peut plus etre
        modifie via l'API (RG16), sa reparation ne doit donc pas pouvoir
        produire un chiffrage different de celui de la creation normale.

        Retourne (lignes_matiere, lignes_operation) — vides si le composant ne
        comporte ni nomenclature ni gamme.
        """
        composant = ligne_devis.composant

        lignes_matiere = []
        for ligne_matiere in composant.lignes_matiere_premiere.select_related("article").all():
            fixe = ligne_matiere.type_charge == ligne_matiere.TypeCharge.FIXE
            quantite_estimee = calculs.quantite_matiere_de_ligne(
                ligne_matiere.quantite_unitaire, quantite, fixe
            )
            lignes_matiere.append(
                LigneMatiereDevis(
                    ligne_devis=ligne_devis,
                    article=ligne_matiere.article,
                    quantite_estimee=quantite_estimee,
                    # Module 4 (C9) : l'unite de mesure du snapshot est celle de
                    # l'article. La nomenclature catalogue ne porte pas de champ
                    # `unite` (pourtant present dans le dictionnaire des donnees),
                    # et l'ancien getattr() de secours laissait systematiquement
                    # l'unite vide dans le detail RG39 du devis.
                    unite=ligne_matiere.article.unite or "",
                    cout_estime=calculs.cout_matiere_de_ligne(
                        quantite_estimee, ligne_matiere.article.cout_unitaire
                    ),
                )
            )

        lignes_operation = []
        for rang, ligne_operation in enumerate(
            composant.lignes_operation.select_related("poste").all(), start=1
        ):
            fixe = ligne_operation.type_charge == ligne_operation.TypeCharge.FIXE
            temps_estime = calculs.temps_operation_de_ligne(
                ligne_operation.temps_unitaire, quantite, fixe
            )
            lignes_operation.append(
                LigneOperationDevis(
                    ligne_devis=ligne_devis,
                    poste=ligne_operation.poste,
                    ordre_execution=rang,
                    temps_estime=temps_estime,
                    cout_estime=calculs.cout_operation_de_ligne(
                        temps_estime, ligne_operation.poste.cout_horaire
                    ),
                )
            )

        return lignes_matiere, lignes_operation

    def completer_detail_catalogue(self):
        """
        Repare, sans rien detruire, le detail RG39 d'un devis instancie depuis
        le catalogue (cas des devis crees avant le correctif du 500 a la
        creation d'un devis catalogue).

        `generer_lignes_devis()` remplace TOUTES les lignes : elle ne peut pas
        etre appelee sur un devis deja valide, car les LigneDevis pourraient
        deja etre referencees par des ExecutionOperation (on_delete=PROTECT) et
        les remarques techniques (RG30) saisies par l'Agent SDO seraient perdues.
        Cette methode ne fait que COMPLETER les lignes dont le detail est absent,
        et realigne au passage les couts en tete de ligne, que LigneDevis
        definit comme la somme de son detail (invariant documente RG39).

        Retourne un dict pour le rapport : nombre de lignes completees, lignes
        matiere et operation ajoutees, tetes de ligne realignees, composants
        depourvus de nomenclature et de gamme (la, aucune reparation mecanique
        n'est possible : c'est une donnee maitre a saisir dans le catalogue),
        et le prix de revient resultants.
        """
        resultat = {
            "lignes_traitees": 0,
            "matieres_ajoutees": 0,
            "operations_ajoutees": 0,
            "tetes_realinees": 0,
            "composants_vides": [],
            "prix_revient": self.prix_revient,
        }

        if not self.produit_catalogue_id:
            # Devis hors catalogue : le previsionnel est saisi a la main, il n'y
            # a pas de nomenclature a recopier.
            return resultat

        quantite = self.commande.quantite
        for ligne_devis in self.lignes_devis.select_related("composant").all():
            if (
                ligne_devis.lignes_matiere.exists()
                or ligne_devis.lignes_operation.exists()
            ):
                continue

            matieres, operations = self._details_catalogue_pour_ligne(ligne_devis, quantite)
            if not matieres and not operations:
                resultat["composants_vides"].append(ligne_devis.composant.designation)
                continue

            if matieres:
                LigneMatiereDevis.objects.bulk_create(matieres)
                resultat["matieres_ajoutees"] += len(matieres)
            if operations:
                LigneOperationDevis.objects.bulk_create(operations)
                resultat["operations_ajoutees"] += len(operations)

            # Realignement de la tete de ligne sur la somme du detail recopie.
            somme_matiere = sum((m.cout_estime for m in matieres), Decimal("0"))
            somme_operation = sum((o.cout_estime for o in operations), Decimal("0"))
            if (
                (ligne_devis.cout_matiere_estime or 0) != somme_matiere
                or (ligne_devis.cout_operation_estime or 0) != somme_operation
            ):
                ligne_devis.cout_matiere_estime = somme_matiere
                ligne_devis.cout_operation_estime = somme_operation
                ligne_devis.save(update_fields=["cout_matiere_estime", "cout_operation_estime"])
                resultat["tetes_realinees"] += 1

            resultat["lignes_traitees"] += 1

        if resultat["matieres_ajoutees"] or resultat["operations_ajoutees"]:
            self.recalculer_et_sauvegarder_prix_revient()

        resultat["prix_revient"] = self.prix_revient
        return resultat


class OptionDevis(models.Model):
    """
    Option ou specification technique sur-mesure d'un devis (RG33, mise a
    jour STI n°2). En complement du produit catalogue de base, l'Agent SDO
    peut ajouter une ou plusieurs personnalisations (ex. couleur de papier
    differente, pelliculage, encart special), chacune pouvant ajouter un
    surcout matiere et/ou operation au prix de revient.

    RG38 (principe anti-duplication) : le devis reference le produit
    catalogue par cle etrangere sans en dupliquer les attributs ; les
    personnalisations propres a la commande transitent uniquement par
    OptionDevis.
    """

    devis = models.ForeignKey(
        Devis, on_delete=models.CASCADE, related_name="options"
    )
    libelle = models.CharField(
        max_length=100,
        help_text="Ex. « Pelliculage mat », « Papier couleur couverture ».",
    )
    description = models.TextField(
        blank=True,
        help_text="Description detaillee de l'option.",
    )
    surcout_matiere = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(Decimal("0"))],
        help_text="Surcoût matière de cette option, le cas échéant (RG33).",
    )
    surcout_operation = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(Decimal("0"))],
        help_text="Surcoût opération de cette option, le cas échéant (RG33).",
    )
    date_ajout = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "options_devis"
        verbose_name = "Option de devis"
        verbose_name_plural = "Options de devis"

    def __str__(self):
        return f"{self.libelle} (devis #{self.devis_id})"

    @property
    def surcout_total(self):
        """Surcoût total de l'option (matiere + operation)."""
        total = 0
        if self.surcout_matiere:
            total += self.surcout_matiere
        if self.surcout_operation:
            total += self.surcout_operation
        return total


class LigneDevis(models.Model):
    """
    Ligne de devis (RÉTABLIE — mise à jour STI, section 5.7) : chiffrage
    prévisionnel par composant d'un devis instancié depuis le catalogue
    (RG27).

    RG28 : chaque ligne sert de support prévisionnel granulaire à la
    comparaison du contrôle du prix de revient à la clôture, composant par
    composant, face aux consommations réelles constatées en fabrication.

    RG30 : la remarque technique portée par la ligne prévaut sur le
    comportement théorique du catalogue en cas de divergence avec la
    demande spécifique du client (génération du dossier de fabrication).
    """

    devis = models.ForeignKey(Devis, on_delete=models.CASCADE, related_name="lignes_devis")
    composant = models.ForeignKey(
        "catalogue.Composant", on_delete=models.PROTECT, related_name="lignes_devis"
    )
    cout_matiere_estime = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Coût prévisionnel des matières premières du composant (RG27).",
    )
    cout_operation_estime = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Coût prévisionnel des opérations du composant (RG27).",
    )
    part_fixe_amortie = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Part des charges fixes amortie sur la quantité totale commandée (RG29).",
    )
    part_variable = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Part des charges variables, proportionnelle à la quantité (RG29).",
    )
    remarque = models.CharField(
        max_length=255, blank=True,
        help_text="Remarque technique prévalant sur le catalogue en cas de divergence (RG30).",
    )

    class Meta:
        db_table = "lignes_devis"
        verbose_name = "Ligne de devis"
        verbose_name_plural = "Lignes de devis"
        ordering = ["devis_id", "composant__ordre"]
        unique_together = [("devis", "composant")]

    def __str__(self):
        return f"Devis #{self.devis_id} — {self.composant} ({self.cout_total_estime} Ar)"

    @property
    def cout_total_estime(self):
        return (self.cout_matiere_estime or 0) + (self.cout_operation_estime or 0)


class LigneMatiereDevis(models.Model):
    """
    Detail matiere premiere d'une ligne de devis (RG39, mise a jour STI
    n°4). Initialise par copie depuis LigneMatierePremiere du composant
    catalogue au moment de la creation du devis, et ajustable ensuite via
    les options du devis (OptionDevis).

    cout_matiere_estime de LigneDevis est la somme calculee des
    cout_estime de ses LigneMatiereDevis.
    """

    ligne_devis = models.ForeignKey(
        LigneDevis, on_delete=models.CASCADE, related_name="lignes_matiere"
    )
    article = models.ForeignKey(
        "commandes.Article", on_delete=models.PROTECT, related_name="lignes_devis"
    )
    quantite_estimee = models.DecimalField(
        max_digits=10, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))],
        help_text="Quantité estimée de matière pour ce devis.",
    )
    unite = models.CharField(max_length=20, blank=True)
    cout_estime = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Coût estimé de cette ligne matière (calculé depuis le catalogue).",
    )

    class Meta:
        db_table = "lignes_matiere_devis"
        verbose_name = "Ligne matière du devis"
        verbose_name_plural = "Lignes matière du devis"

    def __str__(self):
        return f"LigneDevis #{self.ligne_devis_id} — {self.article.designation} ({self.quantite_estimee})"


class LigneOperationDevis(models.Model):
    """
    Detail operation d'une ligne de devis (RG39, mise a jour STI n°4).
    Initialise par copie depuis LigneOperation du composant catalogue
    au moment de la creation du devis, et ajustable ensuite via les
    options du devis (OptionDevis).

    cout_operation_estime de LigneDevis est la somme calculee des
    cout_estime de ses LigneOperationDevis.

    ExecutionOperation reference cette entite (plutot que LigneOperation
    du catalogue) pour comparer le reel a l'engagement du devis (RG35,
    RG39).
    """

    ligne_devis = models.ForeignKey(
        LigneDevis, on_delete=models.CASCADE, related_name="lignes_operation"
    )
    poste = models.ForeignKey(
        "catalogue.PosteDeCharge", on_delete=models.PROTECT,
        related_name="lignes_operation_devis",
    )
    ordre_execution = models.PositiveSmallIntegerField(
        help_text="Rang d'execution de l'operation dans la gamme.",
    )
    temps_estime = models.DecimalField(
        max_digits=8, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))],
        help_text="Temps estimé pour cette opération, en minutes (RG39).",
    )
    cout_estime = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Coût estimé de cette ligne opération (calculé depuis le catalogue).",
    )

    class Meta:
        db_table = "lignes_operation_devis"
        verbose_name = "Ligne opération du devis"
        verbose_name_plural = "Lignes opération du devis"
        ordering = ["ligne_devis_id", "ordre_execution"]

    def __str__(self):
        return f"LigneDevis #{self.ligne_devis_id} — Op. {self.ordre_execution}"


class Atelier(models.Model):
    """Atelier de production (RG6). Reference fixe : SPA et SPB."""

    class Nom(models.TextChoices):
        SPA = "SPA", "Service de Production A"
        SPB = "SPB", "Service de Production B"

    nom = models.CharField(max_length=5, choices=Nom.choices, unique=True)
    chef_atelier = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="ateliers_diriges",
    )
    capacite = models.PositiveIntegerField(
        default=0,
        help_text="Capacité horaire de l'atelier (heures par période de référence).",
    )

    class Meta:
        db_table = "ateliers"
        verbose_name = "Atelier"
        verbose_name_plural = "Ateliers"

    def __str__(self):
        return self.get_nom_display()


class DossierFabrication(models.Model):
    """Dossier de fabrication (RG5, RG6, RG7)."""

    class Statut(models.TextChoices):
        CREE = "CREE", "Créé"
        EN_COURS = "EN_COURS", "En cours"
        TERMINE = "TERMINE", "Terminé"

    commande = models.OneToOneField(
        Commande, on_delete=models.CASCADE, related_name="dossier_fabrication"
    )
    numero_dossier = models.CharField(max_length=20, unique=True, blank=True)
    atelier = models.ForeignKey(Atelier, on_delete=models.PROTECT, related_name="dossiers")
    statut_production = models.CharField(
        max_length=20, choices=Statut.choices, default=Statut.CREE
    )
    date_creation = models.DateTimeField(auto_now_add=True)
    date_cloture = models.DateTimeField(
        null=True, blank=True,
        help_text="Date de cloture effective du dossier de fabrication.",
    )

    class Meta:
        db_table = "dossiers_fabrication"
        ordering = ["-date_creation"]

    def __str__(self):
        return f"Dossier {self.numero_dossier} ({self.get_statut_production_display()})"

    def save(self, *args, **kwargs):
        if not self.numero_dossier:
            annee = timezone.now().year
            compteur = SequenceCounter.prochain(f"DOS-{annee}")
            self.numero_dossier = f"DOS-{annee}-{compteur:04d}"

        # P2 : date_cloture etait un champ purement decoratif — aucune vue ne le
        # renseignait, si bien que la trace de fin de fabrication (RG12/RG13)
        # restait vide alors meme que le dossier passait a TERMINE. Elle est
        # desormais posee automatiquement a la cloture, et retiree si le dossier
        # est rouvert (un dossier non termine ne doit pas afficher de date de
        # cloture). Le champ reste en lecture seule dans l'API.
        if self.statut_production == self.Statut.TERMINE:
            if not self.date_cloture:
                self.date_cloture = timezone.now()
        elif self.date_cloture:
            self.date_cloture = None

        super().save(*args, **kwargs)


class EtapeProduction(models.Model):
    """Etape de production au sein d'un dossier de fabrication (RG7)."""

    class Statut(models.TextChoices):
        A_FAIRE = "A_FAIRE", "À faire"
        EN_COURS = "EN_COURS", "En cours"
        TERMINEE = "TERMINEE", "Terminée"

    dossier = models.ForeignKey(
        DossierFabrication, on_delete=models.CASCADE, related_name="etapes"
    )
    ordre = models.PositiveSmallIntegerField(
        default=0,
        help_text="Ordre d'execution de l'etape dans le dossier.",
    )
    libelle = models.CharField(max_length=100)
    poste = models.ForeignKey(
        "catalogue.PosteDeCharge", on_delete=models.PROTECT,
        null=True, blank=True, related_name="etapes_production",
        help_text="Poste de charge concerne par cette etape.",
    )
    statut = models.CharField(max_length=20, choices=Statut.choices, default=Statut.A_FAIRE)
    date_debut = models.DateTimeField(null=True, blank=True)
    date_fin = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = "etapes_production"
        ordering = ["dossier_id", "ordre", "id"]

    def __str__(self):
        return f"{self.libelle} - {self.dossier.numero_dossier}"

    def save(self, *args, **kwargs):
        """
        Renseigne automatiquement date_debut / date_fin selon le statut (RG7) :
        - EN_COURS  → date_debut = maintenant (si encore vide)
        - TERMINEE  → date_debut si vide, puis date_fin = maintenant (si vide)
        - A_FAIRE   → réinitialise les deux dates
        """
        from django.utils import timezone

        maintenant = timezone.now()

        if self.statut == self.Statut.EN_COURS:
            if not self.date_debut:
                self.date_debut = maintenant
            # Une étape remise « en cours » n'est plus terminée
            self.date_fin = None
        elif self.statut == self.Statut.TERMINEE:
            if not self.date_debut:
                self.date_debut = maintenant
            if not self.date_fin:
                self.date_fin = maintenant
        elif self.statut == self.Statut.A_FAIRE:
            self.date_debut = None
            self.date_fin = None

        super().save(*args, **kwargs)


class ExecutionOperation(models.Model):
    """
    Execution reelle d'une operation sur un poste de charge, dans le cadre
    d'un dossier de fabrication (RG35, mise a jour STI n°2 et n°3).

    RG35 : chaque operation reellement executee fait l'objet d'une saisie
    de temps reel, comparee a LigneOperationDevis correspondante (et non
    a la valeur standard du catalogue) pour objectiver les ecarts.

    RG38 : chaque operation transite par un statut explicite (PLANIFIEE,
    EN_COURS, EXECUTEE), symetrique de la sortie de stock pour les
    matieres.

    Module 7 : l'execution est rattachee a l'etape de production reellement
    executee (lien ExecutionOperation -> EtapeProduction, ancien point B6),
    porte l'operateur ou l'equipe responsable, le debut et la fin, les
    quantites produites et rejetees, un commentaire, un incident eventuel et
    la validation du Chef d'atelier. Le temps machine reel (temps_reel, RG35,
    declare par l'operateur) reste DISTINCT de la duree ecoulee (date_fin -
    date_debut) : une machine peut etre arretee pendant l'execution, les deux
    valeurs ne doivent pas etre confondues.
    """

    class Statut(models.TextChoices):
        PLANIFIEE = "PLANIFIEE", "Planifiée"
        EN_COURS = "EN_COURS", "En cours"
        EXECUTEE = "EXECUTEE", "Exécutée"

    dossier = models.ForeignKey(
        DossierFabrication, on_delete=models.CASCADE,
        related_name="executions_operation",
    )
    etape = models.ForeignKey(
        EtapeProduction, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="executions",
        help_text=("Etape de production reellement executee (module 7). "
                   "Nullaire : les executions saisies avant le module 7 restent "
                   "valides sans etape rattachee."),
    )
    ligne_operation_devis = models.ForeignKey(
        LigneOperationDevis, on_delete=models.PROTECT,
        null=True, blank=True, related_name="executions",
        help_text=(
            "Ligne d'operation du devis correspondante (RG39) : "
            "reference l'engagement du devis, pas le catalogue generique."
        ),
    )
    poste = models.ForeignKey(
        "catalogue.PosteDeCharge", on_delete=models.PROTECT,
        related_name="executions_operation",
    )
    utilisateur = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name="executions_saisies",
        help_text="Auteur de la saisie (trace d'origine, jamais reecrite).",
    )
    operateur = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name="executions_effectuees",
        help_text="Operateur ayant reellement execute l'operation (module 7).",
    )
    equipe = models.CharField(
        max_length=100, blank=True,
        help_text="Equipe responsable, a defaut d'operateur individuel (module 7).",
    )
    date_debut = models.DateTimeField(
        null=True, blank=True, help_text="Date et heure de debut d'execution (module 7)."
    )
    date_fin = models.DateTimeField(
        null=True, blank=True, help_text="Date et heure de fin d'execution (module 7)."
    )
    quantite_produite = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal("0"))],
        help_text="Quantite reellement produite lors de cette execution (module 7).",
    )
    quantite_rejetee = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True,
        validators=[MinValueValidator(Decimal("0"))],
        help_text="Quantite rejetee ou mise au rebut (ne peut exceder la quantite produite).",
    )
    commentaire = models.TextField(blank=True, help_text="Observations sur l'execution (module 7).")
    incident = models.TextField(
        blank=True, help_text="Incident eventuel survenu pendant l'execution (module 7)."
    )
    temps_reel = models.DecimalField(
        max_digits=8, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))],
        help_text="Temps réellement passé, en minutes (RG35).",
    )
    statut = models.CharField(
        max_length=15, choices=Statut.choices, default=Statut.PLANIFIEE,
        help_text="Statut d'execution de l'operation (RG38).",
    )
    valide_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name="executions_validees",
        help_text="Chef d'atelier (ou Admin) ayant valide l'execution (module 7, section E).",
    )
    date_validation = models.DateTimeField(null=True, blank=True)
    modifie_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name="executions_modifiees",
        help_text="Dernier correcteur ; la saisie d'origine (utilisateur, date_saisie) "
                  "reste inchangee (module 7, section F).",
    )
    date_modification = models.DateTimeField(null=True, blank=True)
    date_saisie = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "executions_operation"
        verbose_name = "Exécution d'opération"
        verbose_name_plural = "Exécutions d'opérations"
        ordering = ["-date_saisie"]

    def __str__(self):
        return f"Exécution op. #{self.id} — dossier {self.dossier.numero_dossier}"

    def save(self, *args, **kwargs):
        """
        Convention reprise d'EtapeProduction (RG7) : les dates de l'execution
        suivent le statut, sans jamais inventer de fausse plage :
          - EN_COURS : date_debut = maintenant si vide ; date_fin reinitialisee
            (une execution relancee n'est plus terminee) ;
          - EXECUTEE : date_debut completee si vide, puis date_fin = maintenant
            si vide ou anterieure au debut (garantie de coherence) ;
          - PLANIFIEE : les deux dates sont reinitialisees (execution remises
            a zero, convention identique a l'etape A_FAIRE).

        Tracabilite (module 7, section F) : modifier une execution existante
        horodate sa derniere correction ; l'auteur de la modification est
        pose par la vue (modifie_par), jamais par le client. La saisie
        d'origine (utilisateur, date_saisie) n'est jamais reecrite.
        """
        maintenant = timezone.now()

        if self.statut == self.Statut.EN_COURS:
            if not self.date_debut:
                self.date_debut = maintenant
            self.date_fin = None
        elif self.statut == self.Statut.EXECUTEE:
            if not self.date_debut:
                self.date_debut = maintenant
            if not self.date_fin or self.date_fin < self.date_debut:
                self.date_fin = maintenant
        elif self.statut == self.Statut.PLANIFIEE:
            self.date_debut = None
            self.date_fin = None

        if self.pk and ExecutionOperation.objects.filter(pk=self.pk).exists():
            self.date_modification = maintenant

        super().save(*args, **kwargs)

    @property
    def duree_ecoulee_minutes(self):
        """
        Duree reelle ecoulee entre debut et fin, en minutes (module 7, D) :
        distincte de temps_reel (temps machine declare), machine arretee
        comprise. None tant que l'execution n'est pas bornee.
        """
        if not self.date_debut or not self.date_fin:
            return None
        return (self.date_fin - self.date_debut).total_seconds() / 60.0


class Article(models.Model):
    """
    Article de stock (matiere premiere ou fourniture). Conformement aux
    remarques du STI : la designation reste generique et unique au niveau
    de la base (ex. "papier offset"), quelles que soient les declinaisons
    commerciales existantes. Les criteres type_papier/type_encre/type_film
    servent au calcul coherent des couts.
    """

    class ClasseComptable(models.TextChoices):
        CLASSE_2 = "CLASSE_2", "Classe 2 - Immobilisation"
        CLASSE_6 = "CLASSE_6", "Classe 6 - Charge / matière première"

    class TypePapier(models.TextChoices):
        OFFSET = "OFFSET", "Offset"
        DOSSIER = "DOSSIER", "Dossier"
        AUTOCOPIANT = "AUTOCOPIANT", "Autocopiant"
        NON_APPLICABLE = "NON_APPLICABLE", "Non applicable"

    designation = models.CharField(
        max_length=100, unique=True,
        help_text="Désignation générique unique (ex. « papier offset », « encre noire »).",
    )
    emplacement_stock = models.CharField(
        max_length=80, blank=True,
        help_text="Emplacement de stockage de l'article au magasin (RG32, mise à jour STI).",
    )
    classe_comptable = models.CharField(
        max_length=10, choices=ClasseComptable.choices, default=ClasseComptable.CLASSE_6
    )
    type_papier = models.CharField(
        max_length=20, choices=TypePapier.choices, default=TypePapier.NON_APPLICABLE, blank=True
    )
    type_encre = models.CharField(max_length=50, blank=True)
    type_film = models.CharField(max_length=50, blank=True)
    unite = models.CharField(max_length=20, default="unité")
    cout_unitaire = models.DecimalField(
        max_digits=12, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))],
        help_text="Coût unitaire de l'article, utilisé par le moteur de calcul du catalogue (RG27).",
    )

    quantite_stock = models.DecimalField(max_digits=12, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    quantite_reservee = models.DecimalField(
        max_digits=12, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))],
        help_text="Quantité réservée pour des dossiers de fabrication, non encore sortie physiquement.",
    )
    seuil_securite = models.DecimalField(
        max_digits=12, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))],
        help_text="Stock de sécurité : seuil en-dessous duquel une alerte est déclenchée.",
    )

    class Meta:
        db_table = "articles"
        ordering = ["designation"]

    def __str__(self):
        return self.designation

    @property
    def quantite_disponible(self):
        return self.quantite_stock - self.quantite_reservee

    @property
    def est_en_alerte(self):
        return self.quantite_disponible <= self.seuil_securite


class MouvementStock(models.Model):
    """
    Mouvement de stock (entree ou sortie), relie a un dossier de fabrication
    lorsque la sortie est destinee a la production (RG8, RG9, RG10).
    La quantite en stock de l'article est mise a jour de facon atomique a
    la creation du mouvement, avec verification de disponibilite pour une
    sortie (RG11).
    """

    class TypeMouvement(models.TextChoices):
        ENTREE = "ENTREE", "Entrée"
        SORTIE = "SORTIE", "Sortie"
        RESERVATION = "RESERVATION", "Réservation"
        # P2 : `delete()` est volontairement interdit (« utilisez un mouvement
        # inverse »). LIBERATION est exactement ce mouvement inverse d'une
        # reservation : il est utilise quand une commande est annulee apres
        # validation du devis, pour ne pas bloquer indefiniment le stock.
        LIBERATION = "LIBERATION", "Libération"

    article = models.ForeignKey(Article, on_delete=models.PROTECT, related_name="mouvements")
    dossier = models.ForeignKey(
        DossierFabrication, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="mouvements_stock",
    )
    type_mouvement = models.CharField(max_length=15, choices=TypeMouvement.choices)
    quantite = models.DecimalField(max_digits=12, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    commentaire = models.CharField(
        max_length=255, blank=True,
        help_text="Commentaire libre sur le mouvement de stock.",
    )
    date_mouvement = models.DateTimeField(auto_now_add=True)
    valide_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="mouvements_valides",
    )

    class Meta:
        db_table = "mouvements_stock"
        ordering = ["-date_mouvement"]

    # Module 5 (decision 4.2) : ces mouvements s'imputent sur le solde reserve
    # par un dossier de fabrication precis. Sans dossier, la quantite n'est
    # attribuee a personne : elle ne peut plus etre consommee ni liberee, et le
    # blocage de capacite devient invisible. L'ENTREE (apport du magasin) n'est
    # pas affectee : aucune regle existante ni aucune specification ne
    # l'assortit d'un dossier.
    TYPES_EXIGEANT_UN_DOSSIER = (
        TypeMouvement.RESERVATION,
        TypeMouvement.SORTIE,
        TypeMouvement.LIBERATION,
    )

    @classmethod
    def quantite_couverte_par_dossier(cls, article_id, dossier_id):
        """
        Quantite de la reservation d'un article encore imputable a UN dossier.

        Module 5 (decisions 4.1 et 4.5) : couverte = reservations du dossier
        - sorties du dossier - liberations du dossier.

        Unique source de ce calcul (modele et services) : le calcul precedent,
        fait dans la branche SORTIE de save(), ignorait les LIBERATION. Un
        dossier dont la reservation avait ete rendue au magasin (annulation de
        commande) restait donc « couvert » : la sortie suivante retranchait une
        deuxieme fois la meme reservation de Article.quantite_reservee, qui
        partait en negatif (mise a jour par F() : aucun validator applique),
        gonflait le disponible et laissait un dossier consommer la reservation
        d'un autre.

        Retourne au minimum Decimal("0") : un journal de dossier desequilibre
        (donnees historiques sans dossier) ne doit jamais transformer ce solde
        en droit de puiser ailleurs.
        """
        soldes = cls.objects.filter(article_id=article_id, dossier_id=dossier_id).aggregate(
            reserve=Sum("quantite", filter=Q(type_mouvement=cls.TypeMouvement.RESERVATION)),
            sorti=Sum("quantite", filter=Q(type_mouvement=cls.TypeMouvement.SORTIE)),
            libere=Sum("quantite", filter=Q(type_mouvement=cls.TypeMouvement.LIBERATION)),
        )
        couverte = (
            (soldes["reserve"] or Decimal("0"))
            - (soldes["sorti"] or Decimal("0"))
            - (soldes["libere"] or Decimal("0"))
        )
        return max(couverte, Decimal("0"))

    def __str__(self):
        return f"{self.get_type_mouvement_display()} {self.quantite} {self.article.unite} - {self.article.designation}"

    def clean(self):
        if self.quantite is None or self.quantite <= 0:
            raise ValidationError({"quantite": "La quantité du mouvement doit être strictement positive."})
        if self.type_mouvement in self.TYPES_EXIGEANT_UN_DOSSIER and not self.dossier_id:
            raise ValidationError({
                "dossier": (
                    "Une réservation, une sortie ou une libération doit être "
                    "rattachée à un dossier de fabrication."
                )
            })

    def save(self, *args, **kwargs):
        est_nouveau = self._state.adding
        if not est_nouveau:
            super().save(*args, **kwargs)
            return

        self.full_clean()
        with transaction.atomic():
            article = Article.objects.select_for_update().get(pk=self.article_id)

            if self.type_mouvement == self.TypeMouvement.RESERVATION:
                # Une réservation ne consomme pas le stock physique : elle
                # diminue uniquement la quantité disponible.
                disponible = article.quantite_stock - article.quantite_reservee
                if disponible < self.quantite:
                    raise ValidationError(
                        "Quantité disponible insuffisante pour cette réservation (RG11/RG34)."
                    )
                Article.objects.filter(pk=article.pk).update(
                    quantite_reservee=F("quantite_reservee") + self.quantite
                )

            elif self.type_mouvement == self.TypeMouvement.SORTIE:
                # Module 5 (decision 4.4, constat S1) : une sortie se paie sur la
                # reserve PROPRE du dossier. La quantite couverte vient de
                # l'helper unique, qui retire deja les LIBERATION du dossier ;
                # l'ancien calcul faisait « reserve - sorties » et ignorait donc
                # les liberations : un dossier dont la reserve avait ete rendue
                # au magasin restait « couvert », la sortie retranchait une
                # seconde fois la meme reserve et faisait passer
                # Article.quantite_reservee en negatif (update par F() : aucun
                # validator applique), gonflait le disponible et permettait de
                # puiser sur la reserve d'un autre dossier.
                couverte = self.quantite_couverte_par_dossier(article.pk, self.dossier_id)
                if self.quantite > couverte:
                    raise ValidationError(
                        "Sortie supérieure à la quantité réservée par ce dossier "
                        f"({couverte} {article.unite} encore réservés pour "
                        f"« {article.designation} ») : la réservation d'un autre "
                        "dossier ne peut pas être utilisée (RG11/RG34)."
                    )
                if self.quantite > article.quantite_reservee:
                    # Garde de dernier recours : le solde d'un dossier ne doit
                    # jamais dépasser le total réservé sur l'article. Un
                    # déséquilibre du journal (mouvement historique sans dossier,
                    # correction manuelle en base) doit refuser le mouvement au
                    # lieu de rendre un compteur négatif.
                    raise ValidationError(
                        "Quantités réservées sur cet article insuffisantes pour cette sortie."
                    )
                if self.quantite > article.quantite_stock:
                    # Le stock physique n'est pas diminue par une reservation :
                    # ce controle protege un solde physique negatif (RG11), y
                    # compris quand la couverture du dossier est correcte.
                    raise ValidationError(
                        "Quantité en stock insuffisante pour cette sortie (RG11)."
                    )

                # Expose au signal de notification (RG18) : sous cette regle,
                # une sortie est entierement couverte par la reserve du dossier,
                # elle n'entame donc plus le stock disponible (deja retranche a
                # la reservation). Le signal du module de notifications reste
                # inchange : aucune modification d'un autre module ici.
                self._quantite_hors_reservation = Decimal("0")

                Article.objects.filter(pk=article.pk).update(
                    quantite_stock=F("quantite_stock") - self.quantite,
                    quantite_reservee=F("quantite_reservee") - self.quantite,
                )

            elif self.type_mouvement == self.TypeMouvement.ENTREE:
                Article.objects.filter(pk=article.pk).update(
                    quantite_stock=F("quantite_stock") + self.quantite
                )

            elif self.type_mouvement == self.TypeMouvement.LIBERATION:
                # Module 5 (decision 4.5, constat S2) : une liberation ne peut
                # porter que sur le solde reserve PAR CE DOSSIER. L'ancien
                # controle ne regardait que Article.quantite_reservee, tous
                # dossiers confondus, et le serializer autorisait une liberation
                # « sans dossier » : sur un article reserve a 40 + 40 par deux
                # dossiers, on pouvait liberer 80 et debloquer la matiere d'un
                # dossier qui ignorait tout de cette annulation.
                couverte = self.quantite_couverte_par_dossier(article.pk, self.dossier_id)
                if self.quantite > couverte:
                    raise ValidationError(
                        "Quantité à libérer supérieure au solde réservé par ce dossier "
                        f"({couverte} {article.unite} encore réservés pour "
                        f"« {article.designation} ») : la réservation d'un autre "
                        "dossier ne peut pas être libérée."
                    )
                if self.quantite > article.quantite_reservee:
                    # Deuxieme garde : le solde du dossier ne doit jamais exceder
                    # le total reserve de l'article (journal desequilibre).
                    raise ValidationError(
                        "Quantité à libérer supérieure aux quantités réservées sur cet article."
                    )
                Article.objects.filter(pk=article.pk).update(
                    quantite_reservee=F("quantite_reservee") - self.quantite
                )

            super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        # Les mouvements sont une trace comptable : ils ne doivent pas être
        # supprimés silencieusement après avoir modifié le stock. Les vues
        # n'exposent pas DELETE, mais cette garde protège aussi l'admin/API.
        raise ValidationError(
            "Un mouvement de stock ne peut pas être supprimé ; utilisez un mouvement inverse."
        )