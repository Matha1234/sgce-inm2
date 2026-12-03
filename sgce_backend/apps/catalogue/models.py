"""
Module Catalogue (mise a jour STI - memoire, section 5.2.5/5.2.6).

Contexte metier : plutot que de laisser l'Agent SDO ressaisir librement la
structure de cout de chaque commande, le SDO/STI ont clarifie un principe de
Catalogue de produits, decompose en composants numerotes, chacun porteur de
sa propre nomenclature de matieres premieres et de sa propre gamme
d'operations. Un Devis instancie ensuite ce catalogue pour une quantite
donnee (RG27), au lieu de recalculer une structure de cout ad hoc.

Bounded context : Referentiel & Catalogue (BC1, memoire section 5.8.1).
"""

from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import MinValueValidator
from django.db import models

from . import calculs


class FamilleProduit(models.Model):
    """
    Regroupe les produits du catalogue partageant un meme mode de calcul de
    cout (RG25). Le decoupage en familles evite de melanger des logiques de
    decomposition incompatibles (ex. feuille volante vs brochure reliee).
    """

    class Nom(models.TextChoices):
        FEUILLE_VOLANTE = "FEUILLE_VOLANTE", "Feuille volante"
        BROCHURE = "BROCHURE", "Brochure"
        MAGAZINE_LIVRE = "MAGAZINE_LIVRE", "Magazine / Livre / Agenda"
        CARNET_REGISTRE = "CARNET_REGISTRE", "Carnet de factures / Registre"

    nom = models.CharField(max_length=30, choices=Nom.choices, unique=True)
    structure_type = models.CharField(
        max_length=30, blank=True,
        help_text="Description libre du mode de décomposition attendu pour cette famille.",
    )

    class Meta:
        db_table = "familles_produits"
        verbose_name = "Famille de produits"
        verbose_name_plural = "Familles de produits"
        ordering = ["nom"]

    def __str__(self):
        return self.get_nom_display()


class Produit(models.Model):
    """
    Modele du catalogue (ex. « Registre 150p », « Agenda », « Flyer A4 »),
    instancie par un Devis pour une quantite donnee (RG27).

    RG36 (mise a jour STI) : le produit porte une fourchette de marge
    acceptable (marge_min / marge_max), qui borne le PRIX DE VENTE du devis
    (module 4, decision Q9). La qualification de rentabilite a la cloture,
    elle, repose sur la marge cible du controle (RG24) : les deux notions
    restent distinctes.
    """

    # Marge a 100 % ou plus annule le denominateur de PV = PR / (1 - marge/100).
    MARGE_FORMULE_MAX = Decimal("100")

    famille = models.ForeignKey(
        FamilleProduit, on_delete=models.PROTECT, related_name="produits"
    )
    reference = models.CharField(
        max_length=30, blank=True,
        help_text="Reference interne du produit (optionnelle).",
    )
    nom = models.CharField(max_length=80)
    description = models.TextField(
        blank=True,
        help_text="Description libre du produit.",
    )
    actif = models.BooleanField(
        default=True,
        help_text="Un produit désactivé n'apparaît plus dans le choix du devis.",
    )
    marge_min = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("10"),
        help_text="Marge minimale acceptable (en %) — RG36.",
    )
    marge_max = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("30"),
        validators=[MinValueValidator(Decimal("0"))],
        help_text="Marge maximale acceptable (en %) — RG36.",
    )
    date_maj = models.DateTimeField(
        auto_now=True,
        help_text="Date de derniere modification du produit.",
    )

    class Meta:
        db_table = "produits_catalogue"
        verbose_name = "Produit du catalogue"
        verbose_name_plural = "Produits du catalogue"
        ordering = ["famille__nom", "nom"]

    def __str__(self):
        return f"{self.nom} ({self.famille.get_nom_display()})"

    def clean(self):
        self._valider_fourchette_marge()

    def _valider_fourchette_marge(self):
        """
        Garde-fous de la fourchette de marge (RG36, module 4 Q6).

        Seulement deux regles, toutes deux techniquement necessaires :
        - une marge ne peut etre negative (un prix de vente inferieur au prix
          de revient n'est pas une borne « minimale ») ;
        - une marge doit etre strictement inferieure a 100 %. La marge etant
          definie sur le prix de vente (PV = PR / (1 - marge/100)), une marge
          de 100 % ou plus annule le denominateur : les bornes cessent
          d'exister et le controle RG36 disparait silencieusement (C5).

        Toute autre contrainte (plafond métier de la marge minimale, ecart
        minimum entre min et max) reste a confirmer par le PO : elle n'est pas
        imposee ici.
        """
        for champ, valeur in (("marge_min", self.marge_min), ("marge_max", self.marge_max)):
            if valeur is not None and valeur < 0:
                raise ValidationError({champ: "La marge ne peut pas être négative."})
            if valeur is not None and valeur >= self.MARGE_FORMULE_MAX:
                raise ValidationError({
                    champ: (
                        f"La marge doit rester strictement inferieure a 100 % : au-dela, le prix de "
                        "vente minimal calculé sur le prix de revient n'existe plus et le controle "
                        "RG36 serait inoperant (module 4)."
                    )
                })
        if (
            self.marge_min is not None and self.marge_max is not None
            and self.marge_min > self.marge_max
        ):
            raise ValidationError({"marge_max": "La marge maximale doit être supérieure ou égale à la marge minimale (RG36)."})

    def calculer_prix_revient(self, quantite, composants_ids=None):
        """
        RG27 + RG29 (mise à jour STI) : calcule le prix de revient d'un
        devis instanciant ce produit pour `quantite` exemplaires.

        `composants_ids` permet de ne chiffrer qu'une sélection de composants
        du produit (parcours de devis). Il est optionnel : sans lui, tous les
        composants sont retenus, ce qui conserve le comportement historique.
        Les identifiants fournis doivent tous appartenir au produit ; un
        identifiant étranger est refusé plutôt qu'ignoré silencieusement.

        L'arithmetique et la politique d'arrondi vivent dans un seul module,
        apps.catalogue.calculs (module 4, C4) : le catalogue et le devis
        (generer_lignes_devis, tetes de ligne) appliquent des lors exactement
        les memes formules, et le montant annonce est le montant stocke.

        Une ligne (matière première ou opération) est qualifiée de charge
        fixe (indépendante du volume, ex. calage machine, création de
        plaques/clichés) ou de charge variable (proportionnelle à la
        quantité). La charge fixe est un coût de lot : elle est incluse en
        totalité dans le prix de revient et s'amortit sur la quantité totale
        commandée (coût par exemplaire = charge fixe / quantité) ; seule la
        part variable suit une règle de trois stricte sur le volume (RG29).

        Retourne un dictionnaire contenant le prix de revient total et le
        détail par composant (coûts matières, opérations, parts fixe et
        variable), qui sert de support prévisionnel à la génération des
        LigneDevis (RG27) puis à la comparaison du contrôle du prix de
        revient à la clôture (RG28).

        Le champ `formule_calcul` des lignes de nomenclature et de gamme est
        saissable mais VOLONTAIREMENT NON applique ici (module 4, decision Q8) :
        les cas de calcul non lineaires (ex. variation saisonniere du papier)
        ne sont pas encore identifies par le metier. Il n'est donc pas supprime
        et ne doit pas etre interprete comme une regle en vigueur.
        """
        if quantite is None or quantite <= 0:
            raise ValidationError("La quantité commandée doit être strictement positive (RG27).")

        quantite = Decimal(str(quantite))
        total = Decimal("0")
        total_temps = Decimal("0")
        detail_composants = []

        composants = self.composants.prefetch_related(
            "lignes_matiere_premiere__article", "lignes_operation__poste"
        )
        if composants_ids is not None:
            ids = []
            for identifiant in composants_ids:
                try:
                    identifiant = int(identifiant)
                except (TypeError, ValueError):
                    raise ValidationError(
                        "La sélection des composants contient un identifiant invalide."
                    )
                if identifiant not in ids:
                    ids.append(identifiant)
            if not ids:
                raise ValidationError(
                    "Sélectionnez au moins un composant du produit pour chiffrer le devis."
                )
            composants = composants.filter(id__in=ids)
            trouves = {composant.id for composant in composants}
            inconnus = [identifiant for identifiant in ids if identifiant not in trouves]
            if inconnus:
                raise ValidationError(
                    "Les composants "
                    + ", ".join(str(identifiant) for identifiant in inconnus)
                    + f" n'appartiennent pas au produit « {self.nom} »."
                )
        if not composants.exists():
            raise ValidationError(
                f"Le produit « {self.nom} » ne comporte aucun composant : "
                "impossible de calculer un prix de revient (RG26)."
            )

        for composant in composants:
            lignes_matiere = list(composant.lignes_matiere_premiere.all())
            lignes_operation = list(composant.lignes_operation.all())

            # Garde-fou (module 4, decision Q7) : un composant qui ne porte ni
            # nomenclature ni gamme ne peut pas etre fabrique ; le chiffrer a
            # zero reviendrait a inventer un cout. Seuls les chiffrages NEUFS
            # sont concernes : les devis deja tablis ne sont jamais recalcules.
            if not lignes_matiere and not lignes_operation:
                raise ValidationError(
                    f"Le composant {composant.ordre} « {composant.designation} » du produit "
                    f"« {self.nom} » ne porte aucune nomenclature et aucune gamme : le prix de "
                    "revient ne peut pas être établi (RG26, RG27)."
                )

            cout_matiere = Decimal("0")
            cout_operation = Decimal("0")
            temps_operation = Decimal("0")
            part_fixe = Decimal("0")
            part_variable = Decimal("0")

            for ligne in lignes_matiere:
                fixe = ligne.type_charge == LigneMatierePremiere.TypeCharge.FIXE
                # Arithmetique unique (apps.catalogue.calculs) : la quantite de
                # ligne est ramenee a la precision du champ qui la stockera, le
                # cout de la ligne est arrondi UNE seule fois au centime, et la
                # charge fixe n'est pas proportionalisee (RG29).
                quantite_de_ligne = calculs.quantite_matiere_de_ligne(
                    ligne.quantite_unitaire, quantite, fixe
                )
                cout_ligne = calculs.cout_matiere_de_ligne(
                    quantite_de_ligne, ligne.article.cout_unitaire
                )
                cout_matiere += cout_ligne
                if fixe:
                    part_fixe += cout_ligne
                else:
                    part_variable += cout_ligne

            for ligne in lignes_operation:
                fixe = ligne.type_charge == LigneOperation.TypeCharge.FIXE
                # temps_unitaire est exprime en minutes (memoire, dictionnaire des donnees).
                temps_de_ligne = calculs.temps_operation_de_ligne(
                    ligne.temps_unitaire, quantite, fixe
                )
                temps_operation += temps_de_ligne
                cout_ligne = calculs.cout_operation_de_ligne(
                    temps_de_ligne, ligne.poste.cout_horaire
                )
                cout_operation += cout_ligne
                if fixe:
                    part_fixe += cout_ligne
                else:
                    part_variable += cout_ligne

            # Les addendes sont deja des centimes : la somme ne requiert pas de
            # second arrondi (regle 3 de apps.catalogue.calculs). C'est ce qui
            # garantit les invariants tete de ligne = somme de son detail RG39
            # et prix de revient du devis = somme des tetes de ligne.
            total += cout_matiere + cout_operation
            total_temps += temps_operation
            detail_composants.append(
                {
                    "composant_id": composant.id,
                    "ordre": composant.ordre,
                    "designation": composant.designation,
                    "cout_matiere_estime": cout_matiere,
                    "cout_operation_estime": cout_operation,
                    "temps_operation_minutes": temps_operation,
                    "part_fixe_amortie": part_fixe,
                    "part_variable": part_variable,
                }
            )

        # Garde-fou (module 4, decision Q7) : un prix de revient a zero n'est
        # pas un resultat mais une donnee maitre manquante (articles non prices,
        # postes sans cout horaire). Un chiffrage a zero supprimerait de surcroit
        # toute borne de marge et ferait afficher une marge de 100 % (C6).
        if total <= 0:
            raise ValidationError(
                f"Le produit « {self.nom} » ne porte aucun coût exploitable : les prix des "
                "articles de sa nomenclature et les coûts horaires de ses postes doivent être "
                "renseignés avant de chiffrer un devis (RG27, RG31)."
            )

        return {
            "prix_revient": total,
            "temps_operation_minutes": total_temps,
            "composants_selectionnes": [detail["composant_id"] for detail in detail_composants],
            "detail_composants": detail_composants,
        }


class Composant(models.Model):
    """
    Decomposition numerotee d'un produit du catalogue (RG26). Ex. pour une
    brochure : Composant 1 = Couverture, Composant 2 = Interieur.
    """

    produit = models.ForeignKey(Produit, on_delete=models.CASCADE, related_name="composants")
    ordre = models.PositiveSmallIntegerField(help_text="Rang du composant (1..N).")
    designation = models.CharField(max_length=60)

    class Meta:
        db_table = "composants_produit"
        verbose_name = "Composant"
        verbose_name_plural = "Composants"
        ordering = ["produit_id", "ordre"]
        unique_together = [("produit", "ordre")]

    def __str__(self):
        return f"{self.produit.nom} — Composant {self.ordre} ({self.designation})"

    def clean(self):
        if self.ordre is not None and self.ordre < 1:
            raise ValidationError({"ordre": "Le rang d'un composant doit être supérieur ou égal à 1 (RG26)."})


class PosteDeCharge(models.Model):
    """
    Poste de production automatisé ou manuel référencé par une ligne
    d'opération (RG31, mise à jour STI — ex-Machine). Son coût horaire
    couvre selon le cas l'amortissement et l'électricité (poste Machine),
    ou la main-d'œuvre directe (poste Manuel).
    """

    class TypePoste(models.TextChoices):
        MACHINE = "MACHINE", "Machine (amortissement + électricité)"
        MANUEL = "MANUEL", "Manuel (main-d'œuvre directe)"

    nom = models.CharField(max_length=60)
    type_poste = models.CharField(
        max_length=10, choices=TypePoste.choices, default=TypePoste.MACHINE,
        help_text="Nature du poste : automatisé (machine) ou manuel (RG31).",
    )
    cout_horaire = models.DecimalField(max_digits=10, decimal_places=2, default=0)

    class Meta:
        db_table = "postes_de_charge"
        verbose_name = "Poste de charge"
        verbose_name_plural = "Postes de charge"
        ordering = ["nom"]

    def __str__(self):
        return self.nom


class LigneMatierePremiere(models.Model):
    """
    Ligne de nomenclature d'un composant (RG26, RG27).

    RG29 (mise à jour STI) : la ligne est qualifiée de charge fixe
    (indépendante du volume, ex. plaques/clichés, calage) ou de charge
    variable (proportionnelle à la quantité). La part fixe est amortie sur
    la quantité totale commandée ; la part variable suit une règle de
    trois stricte sur le volume.
    """

    class TypeCharge(models.TextChoices):
        FIXE = "FIXE", "Charge fixe (amortie sur la quantité totale)"
        VARIABLE = "VARIABLE", "Charge variable (proportionnelle à la quantité)"

    composant = models.ForeignKey(
        Composant, on_delete=models.CASCADE, related_name="lignes_matiere_premiere"
    )
    article = models.ForeignKey(
        "commandes.Article", on_delete=models.PROTECT, related_name="lignes_catalogue"
    )
    quantite_unitaire = models.DecimalField(
        max_digits=10, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))],
        help_text="Quantité de matière requise par exemplaire produit (ou par lot pour une charge fixe).",
    )
    type_charge = models.CharField(
        max_length=10, choices=TypeCharge.choices, default=TypeCharge.VARIABLE,
        help_text="Nature de la charge : fixe (amortie) ou variable (proportionnelle) — RG29.",
    )
    formule_calcul = models.CharField(
        max_length=255, blank=True,
        help_text="Formule spécifique pour les cas non strictement linéaires (optionnel).",
    )

    class Meta:
        db_table = "lignes_matiere_premiere_composant"
        verbose_name = "Ligne de matière première"
        verbose_name_plural = "Lignes de matière première"

    def __str__(self):
        return f"{self.composant} — {self.article.designation} ({self.quantite_unitaire})"


class LigneOperation(models.Model):
    """
    Ligne de gamme d'un composant (RG26, RG27).

    RG29 (mise à jour STI) : comme pour la matière première, la ligne est
    qualifiée de charge fixe (ex. calage machine, montage de la plaque)
    ou de charge variable (ex. impression, pliage, piquage par exemplaire).
    """

    class TypeCharge(models.TextChoices):
        FIXE = "FIXE", "Charge fixe (amortie sur la quantité totale)"
        VARIABLE = "VARIABLE", "Charge variable (proportionnelle à la quantité)"

    composant = models.ForeignKey(
        Composant, on_delete=models.CASCADE, related_name="lignes_operation"
    )
    poste = models.ForeignKey(
        PosteDeCharge, on_delete=models.PROTECT, related_name="lignes_catalogue"
    )
    libelle = models.CharField(
        max_length=60,
        help_text="Ex. impression recto/verso, pliage, piquage, assemblage.",
    )
    temps_unitaire = models.DecimalField(
        max_digits=8, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))],
        help_text="Temps requis par exemplaire produit (ou par lot pour une charge fixe), en minutes.",
    )
    type_charge = models.CharField(
        max_length=10, choices=TypeCharge.choices, default=TypeCharge.VARIABLE,
        help_text="Nature de la charge : fixe (amortie) ou variable (proportionnelle) — RG29.",
    )
    formule_calcul = models.CharField(max_length=255, blank=True)

    class Meta:
        db_table = "lignes_operation_composant"
        verbose_name = "Ligne d'opération"
        verbose_name_plural = "Lignes d'opération"

    def __str__(self):
        return f"{self.composant} — {self.libelle} ({self.temps_unitaire} min)"


class ModificationValeurCatalogue(models.Model):
    """
    Journal append-only des prix et des couts du catalogue (module 3).

    Probleme corrige : le catalogue ne stockait que la valeur courante de
    chaque cout. Une revision des standards (RG37) ecrasait l'ancienne valeur
    sans laisser le moyen de retrouver ce qui avait servi a chiffrer un devis,
    ni qui avait change quoi, ni quand. Cette table journalise chaque
    changement reel de valeur :

    - valeur avant / valeur apres, unite et devise ;
    - auteur et date d'application, toujours pris cote backend ;
    - justification facultative saisie par le role autorise a modifier.

    Regles métier confirmees (Phase B, module 3) :
    - sont suivis : Article.cout_unitaire, PosteDeCharge.cout_horaire,
      Produit.marge_min et Produit.marge_max. Aucun prix de vente standard
      n'est cree au catalogue : le prix de vente de reference d'un produit
      reste celui de son dernier devis valide (structure existante Devis) ;
    - la premiere valeur est elle-meme journalisee (valeur avant vide) ;
    - le journal est en lecture seule : ni modification ni suppression,
      meme pour l'Administrateur (meme garde que MouvementStock) ;
    - aucune entree n'est ecrite quand la valeur ne change pas reellement.

    Le lien vers l'objet historise est volontairement une reference logique
    (cible + cible_id) et non une cle etrangere : la trace doit survivre a la
    suppression ou a la désactivation de l'article, du poste ou du produit.
    """

    class Cible(models.TextChoices):
        ARTICLE_COUT_UNITAIRE = "ARTICLE_COUT_UNITAIRE", "Coût unitaire de l'article"
        POSTE_COUT_HORAIRE = "POSTE_COUT_HORAIRE", "Coût horaire du poste de charge"
        PRODUIT_MARGE_MIN = "PRODUIT_MARGE_MIN", "Marge minimale du produit (RG36)"
        PRODUIT_MARGE_MAX = "PRODUIT_MARGE_MAX", "Marge maximale du produit (RG36)"

    cible = models.CharField(
        max_length=30, choices=Cible.choices,
        help_text="Nature de la valeur suivie (couple objet / champ).",
    )
    cible_id = models.PositiveIntegerField(
        help_text="Identifiant de l'objet historise (article, poste ou produit).",
    )
    cible_nom = models.CharField(
        max_length=120,
        help_text="Libellé de l'objet au moment de la modification (figé, comme une facture).",
    )
    valeur_avant = models.CharField(
        max_length=30, blank=True,
        help_text="Valeur précédente ; vide pour une création.",
    )
    valeur_apres = models.CharField(max_length=30)
    unite = models.CharField(
        max_length=20, blank=True,
        help_text="Unité de la valeur au moment de la modification (ex. « kg », « heure », « % »).",
    )
    devise = models.CharField(
        max_length=5, blank=True,
        help_text="Devise du montant (« Ar » pour l'ariary) ; vide pour un pourcentage.",
    )
    modifie_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL,
        null=True, blank=True, related_name="modifications_valeurs_catalogue",
        help_text="Utilisateur ayant réellement effectué la modification (journalisé côté serveur).",
    )
    date_modification = models.DateTimeField(auto_now_add=True)
    justification = models.CharField(
        max_length=255, blank=True,
        help_text="Motif facultatif saisi par l'auteur (jamais inventé par le serveur).",
    )

    class Meta:
        db_table = "historique_valeurs_catalogue"
        verbose_name = "Modification de valeur du catalogue"
        verbose_name_plural = "Historique des prix et coûts du catalogue"
        ordering = ["-date_modification"]
        indexes = [
            models.Index(fields=["cible", "cible_id"]),
            models.Index(fields=["date_modification"]),
        ]

    def __str__(self):
        return (
            f"{self.get_cible_display()} — {self.cible_nom} : "
            f"{self.valeur_avant or '—'} → {self.valeur_apres}"
        )

    def save(self, *args, **kwargs):
        # Journal en lecture seule : une fois écrite, une entrée ne peut plus
        # être corrigée. La seule écriture autorisée est l'insertion faite par
        # apps.catalogue.services lorsqu'une valeur courante change réellement.
        if self.pk is not None:
            raise ValidationError(
                "Un enregistrement d'historique est en lecture seule : "
                "il ne peut pas être modifié."
            )
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError(
            "Un enregistrement d'historique ne peut pas être supprimé."
        )
