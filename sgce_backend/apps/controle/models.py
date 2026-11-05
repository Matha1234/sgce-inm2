from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models

from apps.catalogue import calculs
from apps.commandes.models import DossierFabrication


class ControlePrixRevient(models.Model):
    """
    Fiche de controle du prix de revient, etablie a la cloture d'un dossier
    de fabrication (RG23, RG24).

    Objectif (theme de stage, module "Controle du prix de revient et
    analyse de rentabilite") : comparer, a la cloture, le cout reellement
    constate (matieres + temps machine) au prix de revient estime au devis,
    calculer la marge reellement degagee par rapport a une marge cible, et
    signaler les ecarts significatifs afin d'alimenter, a terme, le module
    d'estimation intelligente (apps.ia).

    RG23 : le controle ne peut etre etabli qu'apres la cloture complete du
    dossier (statut TERMINE), et un dossier ne fait l'objet que d'une seule
    fiche de controle par composant (contrainte unique dossier + composant).
    RG24 : le resultat (beneficiaire / deficitaire / a l'equilibre) et le
    signalement d'ecart significatif sont calcules automatiquement a partir
    du cout reel, du prix de vente du devis et de la marge cible - ils ne
    sont jamais saisis manuellement.
    RG28 (mise à jour STI) : lorsque le dossier est rattaché à un produit
    du catalogue, le contrôle est établi composant par composant et compare
    le réel constaté au prévisionnel de la LigneDevis correspondante ; pour
    un devis hors catalogue, une seule fiche globale compare le réel total
    au prix de revient estimé du devis.

    Deux notions DISTINCTES, a ne pas melanger (module 4, decision Q9)
    -----------------------------------------------------------------
    * la MARGE CIBLE (marge_cible_pourcentage, tolerance
      SEUIL_ECART_SIGNIFICATIF) : sert seule a la qualification de
      rentabilite (resultat, ecart_significatif) de la presente fiche ;
    * la FOURCHETTE marge_min / marge_max du produit (RG36) : sert au
      controle du prix de vente du devis a la validation. Elle n'entre pas
      dans la qualification de rentabilite ; elle est exposee en lecture
      seule par `bande_marge_rg36` pour que l'ecran puisse afficher les
      deux distinctement.

    Repartition du prix de vente (module 4, decision Q10)
    -----------------------------------------------------
    Les options du devis sont des couts GLOBAUX, rattaches au devis ou au
    dossier : aucune cle d'allocation entre composants n'etant confirmee,
    elles ne sont reparties sur aucun composant. La bascule au prorata porte
    uniquement sur la part « composants » du prix de vente.
    """

    SEUIL_ECART_SIGNIFICATIF = Decimal("5")  # points de pourcentage (marge réelle vs marge cible)
    # Le champ marge_reelle_pourcentage est un NUMBER(6, 2) : au-delà de
    # +/-9 999,99 %, Oracle refuse l'écriture (ORA-01438). Voir
    # _pourcentage_marge().
    MARGE_POURCENTAGE_STOCKABLE_MAX = Decimal("9999.99")

    class Resultat(models.TextChoices):
        # Libellés alignés sur la décision Q9 : la qualification se fait contre
        # la MARGE CIBLE, jamais contre la fourchette RG36. « Sous-marge » ne
        # voulait pas dire « déficitaire » : une marge de 5 % pour une cible de
        # 20 % reste une marge positive.
        SOUS_MARGE = "SOUS_MARGE", "Sous la marge cible"
        DANS_LA_NORME = "DANS_LA_NORME", "Conforme à la marge cible"
        SUR_MARGE = "SUR_MARGE", "Au-dessus de la marge cible"

    class Statut(models.TextChoices):
        # Module 8 (§8) : cycle de vie propre à la fiche de contrôle, distinct
        # du `resultat` (qualification de rentabilité). Une fiche EN_COURS peut
        # être recalculée et corrigée ; une fois CLOTURE, ses valeurs validées
        # sont protégées (plus de recalcul ni de correction silencieuse).
        EN_COURS = "EN_COURS", "En cours"
        CLOTURE = "CLOTURE", "Clôturé"

    dossier = models.ForeignKey(
        DossierFabrication, on_delete=models.CASCADE, related_name="controles_prix_revient"
    )
    composant = models.ForeignKey(
        "catalogue.Composant", on_delete=models.PROTECT, null=True, blank=True,
        related_name="controles_prix_revient",
        help_text=(
            "Composant contrôlé (prévisionnel/réel) lorsque le dossier est rattaché à un "
            "produit du catalogue (RG28, mise à jour STI). Laissé vide pour une "
            "comparaison globale (devis hors catalogue)."
        ),
    )
    ligne_devis = models.ForeignKey(
        "commandes.LigneDevis", on_delete=models.PROTECT, null=True, blank=True,
        related_name="controles_prix_revient",
        help_text=(
            "Ligne de devis prévisionnelle comparée (RG28, mise à jour STI) : "
            "déduite automatiquement du composant contrôlé."
        ),
    )

    cout_matieres_reel = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Coût réel des matières consommées, déclaré par le Chef d'atelier.",
    )
    cout_temps_machine_reel = models.DecimalField(
        max_digits=12, decimal_places=2, default=0,
        help_text="Coût réel du temps machine consommé, déclaré par le Chef d'atelier.",
    )
    marge_cible_pourcentage = models.DecimalField(
        max_digits=5, decimal_places=2, default=Decimal("20"),
        help_text="Marge cible attendue (%), par défaut 20 %.",
    )
    commentaire = models.CharField(max_length=255, blank=True)

    # Champs calcules automatiquement a la sauvegarde (RG24) - non saisis manuellement.
    marge_reelle = models.DecimalField(
        max_digits=12, decimal_places=2, editable=False, default=0,
        help_text="Marge réelle en valeur (part_vente - cout_reel).",
    )
    marge_reelle_pourcentage = models.DecimalField(
        max_digits=6, decimal_places=2, editable=False, default=0
    )
    ecart_prix_revient = models.DecimalField(
        max_digits=12, decimal_places=2, editable=False, default=0,
        help_text="Coût réel total - prix de revient estimé au devis (positif = dépassement).",
    )
    resultat = models.CharField(
        max_length=15, choices=Resultat.choices, editable=False, default=Resultat.DANS_LA_NORME
    )
    ecart_significatif = models.BooleanField(default=False, editable=False)

    # ---- Module 8 : calcul automatique, corrections et cloture ----------------
    # Les deux champs « *_reel » ci-dessus restent la VALEUR EFFECTIVE utilisee
    # pour la marge (auto-remplie au calcul, puis surchargeable par une
    # correction justifiee). Les champs « *_calcule » conservent la derniere
    # valeur obtenue automatiquement depuis les sources (stock + production) :
    # une correction manuelle n'efface jamais le resultat du calcul automatique
    # (§7). Nullaire tant qu'aucun calcul automatique n'a ete lance.
    cout_matieres_reel_calcule = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, editable=False,
        help_text="Dernier coût matière réel calculé automatiquement depuis les "
                  "mouvements de stock (module 8, §3) ; nullaire avant tout calcul.",
    )
    cout_temps_machine_reel_calcule = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True, editable=False,
        help_text="Dernier coût de production réel calculé automatiquement depuis "
                  "les exécutions (module 8, §4) ; nullaire avant tout calcul.",
    )
    date_calcul_auto = models.DateTimeField(
        null=True, blank=True, editable=False,
        help_text="Horodatage backend du dernier calcul automatique (§6, §7).",
    )
    statut_controle = models.CharField(
        max_length=10, choices=Statut.choices, default=Statut.EN_COURS,
        help_text="État de la fiche de contrôle : recalculable/corrigable tant "
                  "qu'en cours, protégée une fois clôturée (module 8, §8).",
    )
    cloture_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="controles_clos",
        help_text="Utilisateur ayant clôturé le contrôle (posé côté backend).",
    )
    date_cloture = models.DateTimeField(null=True, blank=True, editable=False)

    date_controle = models.DateTimeField(auto_now_add=True)
    controle_par = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="controles_effectues",
    )

    class Meta:
        db_table = "controles_prix_revient"
        verbose_name = "Contrôle du prix de revient"
        verbose_name_plural = "Contrôles du prix de revient"
        ordering = ["-date_controle"]
        constraints = [
            # RG23 + RG28 : une seule fiche par dossier et par composant.
            models.UniqueConstraint(
                fields=["dossier", "composant"], name="unique_controle_dossier_composant"
            ),
        ]

    def __str__(self):
        if self.composant_id:
            return f"Contrôle {self.dossier.numero_dossier} — {self.composant} ({self.get_resultat_display()})"
        return f"Contrôle {self.dossier.numero_dossier} ({self.get_resultat_display()})"

    @property
    def cout_reel_total(self):
        return (self.cout_matieres_reel or 0) + (self.cout_temps_machine_reel or 0)

    def clean(self):
        if self.dossier_id and self.dossier.statut_production != DossierFabrication.Statut.TERMINE:
            raise ValidationError(
                "Le contrôle du prix de revient ne peut être établi qu'après la "
                "clôture complète du dossier (RG23)."
            )
        if self.dossier_id and self.composant_id and not self.ligne_devis_id:
            raise ValidationError(
                {
                    "composant": (
                        "Le contrôle par composant exige une LigneDevis prévisionnelle "
                        "à comparer (RG28)."
                    )
                }
            )
        # Module 4 (decision Q6, transposé à la marge cible) : seule la regle
        # techniquement indispensable est imposee ici. Une cible >= 100 % est
        # inatteignable dans la convention « marge sur prix de vente »
        # (PV = PR / (1 - m/100) n'existe plus), la qualification n'aurait
        # aucun sens. Les cibles negatives ne sont PAS bloquees : elles
        # restent mathématiquement valides et le metier n'a pas confirme
        # qu'il fallait les interdire.
        if (
            self.marge_cible_pourcentage is not None
            and self.marge_cible_pourcentage >= calculs.MARGE_ASYMPTOTE
        ):
            raise ValidationError(
                {
                    "marge_cible_pourcentage": (
                        "La marge cible doit être strictement inférieure à 100 % : "
                        "la marge est calculée sur le prix de vente, une cible de "
                        "100 % et plus ne correspond à aucun prix de vente possible."
                    )
                }
            )

    def _previsionnel_composant(self):
        """Prévisionnel de la ligne de devis comparée (RG28) : coût total estimé du composant."""
        if self.ligne_devis_id:
            return self.ligne_devis.cout_total_estime
        return Decimal("0")

    def _assiette_prorata_composants(self, devis):
        """
        Assiette de repartition du prix de vente entre composants : la somme
        des previsionnels des LigneDevis du devis, OPTIONS EXCLUES
        (module 4, decision Q10).

        Correctif (constat C7) : l'assiette etait le prix de revient du devis,
        qui vaut `somme des lignes + somme des options` (recalculer_prix_revient).
        Des qu'une option existait, le denominateur etait plus grand que la
        somme des numerateurs : la part de prix de vente imputee a chaque
        composant etait sous-estimee et les parts ne se reconciliaient plus
        avec le prix de vente (marge reelle artificiellement gonflee, donc
        fausse qualification de rentabilite).
        """
        return sum(
            (ligne.cout_total_estime or Decimal("0") for ligne in devis.lignes_devis.all()),
            Decimal("0"),
        )

    def _part_prix_vente_composant(self, devis):
        """
        Part du prix de vente imputable au composant contrôlé (RG24, RG28) :
        `prix_vente x (previsionnel du composant / assiette des previsionnels)`,
        assiette hors options (decision Q10).

        Le ratio s'applique au prix de vente du lot : la somme des parts de
        tous les composants vaut donc ce prix de vente, a l'arrondi pres (une
        seule arrondi au centime par part, politique de apps.catalogue.calculs).

        Les donnees non exploitables soulevent une erreur explicite au lieu
        d'etre remplacees par 0 (module 4, constat C8) : un 0 silencieux etait
        ensuite qualifie « a l'equilibre », ce qui faisait disparaitre
        l'ecart plutot que le signaler.
        """
        cout_estime = self._previsionnel_composant()
        prix_vente = devis.prix_vente or Decimal("0")
        assiette = self._assiette_prorata_composants(devis)
        if assiette <= 0 or cout_estime is None or cout_estime <= 0 or prix_vente <= 0:
            raise ValidationError(
                {
                    "composant": (
                        "La répartition du prix de vente au prorata est impossible : "
                        f"prévisionnel du composant {cout_estime}, assiette des "
                        f"composants {assiette}, prix de vente {prix_vente}. Le devis "
                        "doit porter un chiffrage et un prix de vente non nuls pour "
                        "que le contrôle de rentabilité soit établi (RG24, RG28)."
                    )
                }
            )
        poids = Decimal(cout_estime) / assiette
        return calculs.arrondir_montant(prix_vente * poids)

    def _pourcentage_marge(self, part_vente, cout_reel):
        """
        Marge reelle en pourcentage de la part de prix de vente (decision Q1) :
        `(part_vente - cout_reel) / part_vente x 100`, arrondie au centieme, et
        verifiee contre la precision stockee par Oracle.
        """
        pourcentage = (
            (Decimal(part_vente) - Decimal(cout_reel)) / Decimal(part_vente) * Decimal("100")
        ).quantize(calculs.CENTIME)
        if abs(pourcentage) > self.MARGE_POURCENTAGE_STOCKABLE_MAX:
            raise ValidationError(
                {
                    "cout_matieres_reel": (
                        f"La marge réelle calculée ({pourcentage} %) dépasse la plage "
                        f"stockable par le champ (± {self.MARGE_POURCENTAGE_STOCKABLE_MAX} %). "
                        "Ce résultat signale un coût réel sans rapport avec le prix de "
                        "vente : vérifier les coûts déclarés. Élargir la colonne exigerait "
                        "une migration Oracle, volontairement non appliquée."
                    )
                }
            )
        return pourcentage

    def _calculer(self):
        """
        Calcule marge_reelle, marge_reelle_pourcentage, ecart_prix_revient,
        resultat et ecart_significatif (RG24, decision Q9).

        La qualification porte sur la MARGE CIBLE +/- SEUIL_ECART_SIGNIFICATIF.
        La fourchette marge_min/marge_max du produit (RG36) n'intervient pas
        ici : elle gouverne le prix de vente du devis a la validation et reste
        consultable via `bande_marge_rg36`.
        """
        devis = self.dossier.commande.devis
        cout_reel = self.cout_reel_total

        if self.composant_id:
            # RG28 : comparaison composant par composant (réel vs LigneDevis).
            self.ecart_prix_revient = calculs.arrondir_montant(
                cout_reel - self._previsionnel_composant()
            )
            part_vente = self._part_prix_vente_composant(devis)
        else:
            # Comparaison globale : réel total vs prix de revient estimé.
            self.ecart_prix_revient = calculs.arrondir_montant(
                cout_reel - (devis.prix_revient or Decimal("0"))
            )
            part_vente = devis.prix_vente or Decimal("0")
            if part_vente <= 0:
                raise ValidationError(
                    {
                        "dossier": (
                            "Le contrôle global ne peut être qualifié sans prix de vente "
                            f"sur le devis (valeur lue : {part_vente}) - RG24."
                        )
                    }
                )

        self.marge_reelle = calculs.arrondir_montant(part_vente - cout_reel)
        self.marge_reelle_pourcentage = self._pourcentage_marge(part_vente, cout_reel)

        cible = Decimal(self.marge_cible_pourcentage)
        seuil = self.SEUIL_ECART_SIGNIFICATIF
        if self.marge_reelle_pourcentage < cible - seuil:
            self.resultat = self.Resultat.SOUS_MARGE
        elif self.marge_reelle_pourcentage > cible + seuil:
            self.resultat = self.Resultat.SUR_MARGE
        else:
            self.resultat = self.Resultat.DANS_LA_NORME

        # Un seul seuil, une seule regle (decision Q9) : l'ecart significatif
        # est l'ecart a la marge cible, exprime en points de pourcentage. Il
        # coincide avec la qualification, mais reste calcule directement pour
        # que la valeur absolue de l'ecart soit tracable.
        self.ecart_significatif = abs(self.marge_reelle_pourcentage - cible) > seuil

    @property
    def bande_marge_rg36(self):
        """
        Information RG36 en lecture seule, distincte de la qualification de
        rentabilite (module 4, decision Q9) : la fourchette de marge du produit
        catalogue borne le prix de vente du LOT, pas la marge de la fiche.

        Retourne None si le devis n'est pas rattache au catalogue ou n'a aucune
        borne exploitable (prix de revient nul).
        """
        devis = self.dossier.commande.devis
        borne_min, borne_max = devis.bornes_prix_vente()
        if borne_min is None and borne_max is None:
            return None
        prix_vente = devis.prix_vente
        dans_bande = not (
            (borne_min is not None and prix_vente is not None and prix_vente < borne_min)
            or (borne_max is not None and prix_vente is not None and prix_vente > borne_max)
        )
        return {
            "borne_min": borne_min,
            "borne_max": borne_max,
            "prix_vente": prix_vente,
            "dans_bande": dans_bande,
        }

    def save(self, *args, **kwargs):
        self.full_clean()
        self._calculer()
        super().save(*args, **kwargs)

    # ------------------------------------------------------------------
    # Module 8 (§8) : protection d'une fiche clôturée.
    # ------------------------------------------------------------------
    def modification_interdite(self, *champs):
        """
        Retourne un message d'erreur si la fiche est CLOTUREE et que l'on
        tente de modifier l'un des `champs` protégés, sinon None. La cloture
        fige les valeurs validées : plus de recalcul ni de correction
        silencieuse (§8). Une réouverture n'existe pas dans le projet — ce
        garde ne l'invente pas ; elle reste à la main du métier si un jour
        elle est formalisée.
        """
        if self.statut_controle == self.Statut.CLOTURE:
            return (
                "Le contrôle est clôturé : ses valeurs validées sont protégées. "
                "Relancer un calcul ou corriger une valeur clôturée est refusé "
                "(module 8, §8)."
            )
        return None


class CorrectionControlePrixRevient(models.Model):
    """
    Journal append-only des corrections manuelles d'une fiche de contrôle
    (module 8, §7).

    Le mécanisme d'audit existant du projet (ModificationValeurCatalogue) est
    strictement réservé aux prix et coûts du catalogue (sa sauvegarde refuse
    toute autre cible) : l'utiliser pour des fiches de contrôle détournement
    son rôle. Ce journal reprend le MÊME contrat (insertion seule, auteur et
    date posés côté serveur, justification obligatoire) appliqué à l'objet
    métier du module 8 — aucun second moteur d'audit n'est introduit, seule la
    structure indispensable à « conserver l'historique des corrections » (§7)
    est ajoutée.

    Chaque entrée fige, pour un champ donné :
      - la valeur issue du calcul automatique (valeur_calculee, recopie de
        ControlePrixRevient.cout_*_reel_calcule au moment de la correction) ;
      - la valeur corrigée saisie (valeur_corrigee) ;
      - le motif (obligatoire, non vide) et l'auteur + horodatage backend.
    La fiche conserve donc la valeur automatique ET la valeur corrigée, et
    l'historique complet des corrections successibles.
    """

    class Champ(models.TextChoices):
        COUT_MATIERES = "cout_matieres_reel", "Coût matière réel"
        COUT_PRODUCTION = "cout_temps_machine_reel", "Coût de production réel"

    controle = models.ForeignKey(
        ControlePrixRevient, on_delete=models.CASCADE, related_name="corrections"
    )
    champ = models.CharField(max_length=30, choices=Champ.choices)
    valeur_calculee = models.DecimalField(
        max_digits=12, decimal_places=2, null=True, blank=True,
        help_text="Valeur issue du calcul automatique au moment de la correction "
                  "(nullaire si aucun calcul n'avait encore été lancé).",
    )
    valeur_avant = models.DecimalField(
        max_digits=12, decimal_places=2,
        help_text="Valeur effective avant la correction.",
    )
    valeur_corrigee = models.DecimalField(
        max_digits=12, decimal_places=2,
        help_text="Valeur effective après la correction.",
    )
    motif = models.CharField(
        max_length=255,
        help_text="Justification obligatoire et non vide de la correction (§7).",
    )
    auteur = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.SET_NULL, null=True, blank=True,
        related_name="corrections_controles",
        help_text="Utilisateur ayant corrigé (journalisé côté serveur, jamais pris "
                  "du client).",
    )
    date_correction = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "controle_corrections"
        verbose_name = "Correction du contrôle du prix de revient"
        verbose_name_plural = "Historique des corrections du contrôle"
        ordering = ["-date_correction"]
        indexes = [models.Index(fields=["controle", "-date_correction"])]

    def __str__(self):
        return (
            f"Correction {self.get_champ_display()} — fiche {self.controle_id} : "
            f"{self.valeur_avant} → {self.valeur_corrigee}"
        )

    def clean(self):
        if not (self.motif or "").strip():
            raise ValidationError({"motif": "Le motif de la correction est obligatoire."})

    def save(self, *args, **kwargs):
        self.full_clean()
        if self.pk is not None:
            raise ValidationError(
                "Une correction est une écriture d'historique en lecture seule : "
                "elle ne peut pas être modifiée."
            )
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise ValidationError(
            "Une écriture d'historique des corrections ne peut pas être supprimée."
        )