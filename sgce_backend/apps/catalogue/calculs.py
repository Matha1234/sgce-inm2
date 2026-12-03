"""
Moteur de calcul du prix de revient (RG27, RG29) - module 4.

Toute l'arithmetique des couts de fabrication est reunie ici, dans un module
sans modele ni dependance Django, pour que le catalogue (nomenclature et
gamme) et le devis (instanciation RG39, tetes de ligne, bornes de marge)
appliquent exactement la MEME arithmetique. C'etait l'objet de la
constatation C4 de l'audit : deux chemins de calcul independants pouvaient
annonce 33.33 et stocker 33.34 pour le meme produit.

Politique d'arrondi (decision module 4, convention project)
----------------------------------------------------------
1. Tous les montants sont des Decimal ; jamais de float.
2. Un montant est arrondi UNE SEULE FOIS, a la ligne elementaire (une ligne
   de matiere ou une ligne d'operation), sur 2 decimales - le centime.
3. Les agregats (tete de ligne, partiels matiere/operation, prix de revient
   du devis) sont des SOMMES de montants deja arrondis : ils n'ont donc pas a
   etre arrondis une seconde fois et se reconcilient exactement.
   Invariant garanti : devis = somme des tetes de ligne (+ options),
   tete de ligne = somme de son detail RG39.
4. Le mode d'arrondi est celui par defaut de Decimal (ROUND_HALF_EVEN), deja
   utilise ailleurs dans le projet ; il n'est pas change ici.
5. Les quantites et les temps sont arrondis a la precision du champ qui les
   stockera (quantite_estimee : 3 decimales ; temps_estime : 2 decimales),
   afin que le cout calcule par le moteur soit identique a celui que la base
   conserve apres enregistrement.

Charges fixes et variables (RG29)
---------------------------------
Une charge FIXE (calage, plaques, cliches) est un cout de LOT : sa valeur
unitaire est reprise telle quelle, independamment de la quantite commandee.
Amortie par exemplaire, elle vaut (charge fixe / quantite) ; rapportee au
lot, elle redonne exactement la charge fixe : le total est donc identique,
et c'est le total de lot qui est stocke, le devis chiffrant le lot entier.
Une charge VARIABLE suit une regle de trois stricte sur le volume.
"""

from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR

CENTIME = Decimal("0.01")
MILLIEME = Decimal("0.001")
MINUTES_PAR_HEURE = Decimal("60")
MARGE_ASYMPTOTE = Decimal("100")


def arrondir_montant(valeur):
    """Arrondit un montant monetaire au centime (arrondi unique, cf. regle 2)."""
    return Decimal(valeur).quantize(CENTIME)


def arrondir_quantite(valeur):
    """Arrondit une quantite de matiere a la precision du champ quantite_estimee."""
    return Decimal(valeur).quantize(MILLIEME)


def arrondir_temps(valeur):
    """Arrondit un temps en minutes a la precision du champ temps_estime."""
    return Decimal(valeur).quantize(CENTIME)


def quantite_matiere_de_ligne(quantite_unitaire, quantite_lot, fixe):
    """
    Quantite de matiere retenue pour une ligne de devis (RG39).

    Charge fixe : la quantite unitaire est deja la quantite du lot (ex. un
    jeu de plaques) ; elle n'est pas proportionalisee.
    Charge variable : regle de trois stricte sur la quantite commandee.
    """
    if fixe:
        return arrondir_quantite(quantite_unitaire)
    return arrondir_quantite(Decimal(quantite_unitaire) * Decimal(quantite_lot))


def cout_matiere_de_ligne(quantite_de_ligne, cout_unitaire):
    """Cout d'une ligne de matiere : quantite de la ligne x cout unitaire de l'article."""
    return arrondir_montant(Decimal(quantite_de_ligne) * Decimal(cout_unitaire or 0))


def temps_operation_de_ligne(temps_unitaire, quantite_lot, fixe):
    """
    Temps retenu pour une ligne d'operation de devis (RG39), en minutes.

    Charge fixe : le temps du lot (calage) ; charge variable : regle de trois.
    """
    if fixe:
        return arrondir_temps(temps_unitaire)
    return arrondir_temps(Decimal(temps_unitaire) * Decimal(quantite_lot))


def cout_operation_de_ligne(temps_de_ligne, cout_horaire):
    """
    Cout d'une ligne d'operation : (temps en minutes / 60) x cout horaire du
    poste (RG29, RG31 - le cout horaire couvre l'amortissement et
    l'electricite d'une machine, ou la main-d'oeuvre directe d'un poste manuel).
    """
    return arrondir_montant(
        (Decimal(temps_de_ligne) / MINUTES_PAR_HEURE) * Decimal(cout_horaire or 0)
    )


def bornes_prix_vente(prix_revient, marge_min, marge_max):
    """
    Bornes [min, max] du prix de vente imposees par la fourchette de marge
    d'un produit (RG36), dans la convention du projet : la marge est calculee
    SUR LE PRIX DE VENTE,

        marge% = (prix_vente - prix_revient) / prix_vente x 100
        d'ou   : prix_vente = prix_revient / (1 - marge/100)

    A ne pas confondre avec un taux de majoration sur le prix de revient :
    pour un prix de revient de 1000 et 10 %, la borne basse vaut ici 1111.11
    (marge sur prix de vente) et non 1100.00 (majoration de 10 % du cout).

    Retourne (None, None) si le prix de revient est nul ou absent (aucune borne
    exploitable). Une borne individuelle vaut None lorsque la marge correspondante
    atteint ou depasse 100 % (denominateur <= 0 : pas de plafond). Les bornes sont
    quantifiees sur 2 decimales : min vers le bas (ROUND_FLOOR), max vers le haut
    (ROUND_CEILING), afin qu'un prix « pile a la limite » saisi sur 2 decimales
    soit accepte.

    Source unique : Devis.bornes_prix_vente() et l'estimation prealable du
    catalogue deleguent tous deux ici (module 4, C4).
    """
    if prix_revient is None or prix_revient <= 0:
        return None, None

    def _borne(marge):
        if marge is None:
            return None
        denominateur = Decimal("1") - Decimal(marge) / MARGE_ASYMPTOTE
        if denominateur <= 0:
            return None
        return Decimal(prix_revient) / denominateur

    borne_min = _borne(marge_min)
    borne_max = _borne(marge_max)
    if borne_min is not None:
        borne_min = borne_min.quantize(CENTIME, rounding=ROUND_FLOOR)
    if borne_max is not None:
        borne_max = borne_max.quantize(CENTIME, rounding=ROUND_CEILING)
    return borne_min, borne_max


def prix_par_exemplaire(montant_lot, quantite):
    """
    Ramene un montant de lot a l'exemplaire (module 4, decision Q4).

    Uniquement indicatif et en lecture : la regle RG36 s'applique au prix de
    vente du LOT, pas a sa valeur unitaire. Retourne None si la quantite est
    absente ou nulle (division impossible, donc aucun prix unitaire a afficher).
    """
    if montant_lot is None or quantite is None or Decimal(quantite) <= 0:
        return None
    return (Decimal(montant_lot) / Decimal(quantite)).quantize(CENTIME)


def duree_production_jours(temps_total_minutes, minutes_par_jour):
    """
    Convertit un temps de fabrication (minutes) en jours ouvrés entiers.

    Le temps total provient uniquement des lignes d'opération réellement
    rattachées aux composants retenus : aucune durée forfaitaire n'est
    introduite. La journée de travail est une convention de conversion
    configurable (paramètre ``DUREE_JOUR_TRAVAIL_MINUTES``) ; elle ne modifie
    ni les temps unitaires du catalogue ni les coûts.

    Retourne 0 lorsque le temps est absent ou nul : l'appelant doit alors
    afficher « durée non disponible » plutôt qu'une valeur inventée.
    """
    if temps_total_minutes is None or Decimal(temps_total_minutes) <= 0:
        return 0
    if minutes_par_jour is None or Decimal(minutes_par_jour) <= 0:
        return 0
    jours = Decimal(temps_total_minutes) / Decimal(minutes_par_jour)
    return max(1, int(jours.quantize(Decimal("1"), rounding=ROUND_CEILING)))

