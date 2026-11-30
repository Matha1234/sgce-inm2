"""
Services metier du domaine Devis & Estimation / Production & Stock.

Comble un ecart identifie entre le memoire (chapitre 5) et le code : la
section 5.10.4 (diagramme de sequence UC-03) et les regles RG4/RG5/RG8/RG34
decrivent un declenchement AUTOMATIQUE, par signal, de la generation du
dossier de fabrication a la validation du devis - alors que le code ne
proposait jusqu'ici qu'une creation manuelle (DossierFabricationListCreateView).

`generer_dossier_fabrication` est appele depuis DevisDetailView des qu'un
devis passe a valide=True (RG4) et réalise, en une seule transaction :

  1. RG8 : affectation a l'atelier (SPA/SPB) le moins charge parmi les
     ateliers de reference (equilibrage de charge entre machines) ;
  2. RG7 : generation des etapes de production a partir de la gamme
     d'operations reellement engagee au devis (LigneOperationDevis),
     composant par composant, dans l'ordre d'execution ;
  3. RG34 : reservation des matieres premieres necessaires (mouvement
     RESERVATION), agregee par article, avant toute sortie physique
     reelle - avec verification de disponibilite (RG11) via le modele
     MouvementStock existant.

Idempotent : ne fait rien si la commande dispose deja d'un dossier (RG5 -
« une seule fois par commande »).

`completer_dossier_fabrication` est la variante de REPARATION : elle agit sur
un dossier DEJA existant (ne peut donc pas passer par la vue, un devis valide
etant bloque par RG16) et ne fait que combler ce qui manque — etapes et
reservations. Elle partage les memes helpers que la generation normale, pour
qu'un dossier repare soit strictement identique a un dossier bien genere.
"""

# Comparaison de libelles (Module 11, §7) : bibliotheque standard uniquement,
# aucune dependance nouvelle n'est justifiee pour signaler des noms proches.
from decimal import ROUND_CEILING, Decimal
from difflib import SequenceMatcher
import unicodedata

from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Q, Sum

from .models import (
    Article,
    Atelier,
    Commande,
    DossierFabrication,
    EtapeProduction,
    LigneMatiereDevis,
    LigneOperationDevis,
    MouvementStock,
)

# Libelle de l'etape unique cree pour un dossier hors catalogue (P2.3, RG7).
# Partage entre la generation normale et la reparation des dossiers historiques
# pour que les deux ecrivent exactement la meme trace.
LIBELLE_ETAPE_HORS_CATALOGUE = "Fabrication sur mesure — à planifier (hors catalogue)"


def _choisir_atelier_le_moins_charge():
    """
    RG8 : « l'affectation d'un dossier à un atelier équilibre la charge
    entre les machines disponibles ». Choisit l'atelier de reference
    (SPA/SPB) ayant le moins de dossiers actifs (non termines) en cours.
    """
    ateliers = list(
        Atelier.objects.annotate(
            charge_active=Count(
                "dossiers",
                filter=~Q(dossiers__statut_production=DossierFabrication.Statut.TERMINE),
            )
        ).order_by("charge_active", "nom")
    )
    if not ateliers:
        raise ValidationError(
            "Aucun atelier de référence (SPA/SPB) n'est configuré : "
            "impossible d'affecter automatiquement le dossier de "
            "fabrication (RG6)."
        )
    return ateliers[0]


def generer_dossier_fabrication(devis):
    """
    RG4/RG5 (mise à jour STI, UC-03) : génère automatiquement le dossier
    de fabrication d'une commande à la validation de son devis.

    Retourne le dossier créé, ou le dossier déjà existant (idempotent,
    RG5 : une seule fois par commande).

    Concurrence (P1) : le test d'existence était fait AVANT l'ouverture de la
    transaction, sur l'instance `devis.commande` éventuellement périmée. Deux
    validations simultanées pouvaient donc toutes deux le croire absent, puis
    créer deux dossiers : la seconde écriture violait la contrainte OneToOne
    (500) au lieu de renvoyer le dossier déjà créé. La commande est désormais
    verrouillée (select_for_update) et l'existence est revérifiée APRÈS le
    verrou, dans la transaction. Le savepoint interne rattrape le cas résiduel
    où la base ne sérialise pas les deux insertions (SQLite notamment) : le
    perdant relit le dossier du gagnant au lieu d'échouer.
    """
    with transaction.atomic():
        # Verrou de ligne compatible Oracle (jamais .first() : LIMIT/OFFSET
        # n'est pas supporte avec FOR UPDATE).
        commande = Commande.objects.select_for_update().get(pk=devis.commande_id)
        devis.commande = commande

        dossier_existant = DossierFabrication.objects.filter(
            commande_id=commande.pk
        ).first()
        if dossier_existant is not None:
            return dossier_existant

        atelier = _choisir_atelier_le_moins_charge()
        try:
            with transaction.atomic():
                dossier = DossierFabrication.objects.create(
                    commande=commande, atelier=atelier
                )
        except IntegrityError:
            # Course residuelle (base sans verrou de ligne effectif) : le
            # gagnant a cree le dossier entre notre verification et notre
            # insertion. On renvoie SON dossier, sans dupliquer ni reserver.
            return DossierFabrication.objects.get(commande_id=commande.pk)

        # Correctif de coherence (meme logique que DossierFabricationSerializer
        # cote creation manuelle) : Commande.atelier (texte, utilise par le
        # module IA) doit rester synchronise avec l'affectation reelle (RG6).
        if commande.atelier != atelier.nom:
            commande.atelier = atelier.nom
            commande.save(update_fields=["atelier"])

        # RG7 : une ou plusieurs etapes de production, generees a partir de
        # la gamme d'operations effectivement engagee au devis (et non du
        # catalogue générique - RG35/RG39), composant par composant, dans
        # l'ordre d'execution.
        etapes_creees = _generer_etapes_manquantes(dossier, devis)

        # P2 : un devis hors catalogue ne comporte aucune gamme (pas de
        # LigneOperationDevis — le catalogue n'a pas ete instancie), le dossier
        # n'avait alors AUCUNE etape. Faute d'etape, le Chef d'atelier ne peut
        # rien demarrer ni saisir d'execution reelle (RG17, RG35), et le
        # controle du prix de revient a posteriori (RG28) n'a plus de support :
        # la fabrication sur mesure sortait du circuit de suivi. On cree une
        # etape unique, volontairement generique et sans poste de charge, que le
        # Chef d'atelier ajuste lui-meme (il peut en ajouter d'autres via
        # l'api, l'etape restant la trace minimale de la mise en production).
        if etapes_creees == 0 and not dossier.etapes.exists():
            EtapeProduction.objects.create(
                dossier=dossier,
                ordre=1,
                libelle=LIBELLE_ETAPE_HORS_CATALOGUE,
                poste=None,
            )

        # RG34 : reservation des matieres necessaires avant toute sortie
        # physique reelle (voir _reserver_besoins_matieres).
        _reserver_besoins_matieres(devis, dossier)

    return dossier


def besoins_matieres_par_article(devis):
    """
    RG34 : besoins de matiere d'un devis, agreges par article (plusieurs
    composants ou options du devis peuvent partager le meme article).
    """
    besoins = {}
    lignes_matiere = LigneMatiereDevis.objects.filter(
        ligne_devis__devis=devis
    ).select_related("article")
    for ligne in lignes_matiere:
        besoins[ligne.article_id] = (
            besoins.get(ligne.article_id, Decimal("0")) + ligne.quantite_estimee
        )
    return besoins


def _reserver_besoins_matieres(devis, dossier, commentaire=None):
    """
    RG34 : reserve les matieres necessaires au devis pour ce dossier.

    Idempotent par construction : la quantite deja reservee POUR CE MEME DOSSIER
    est deduite du besoin, de sorte que la generation a la validation d'un devis
    (dossier neuf, rien de reserve) et la reparation d'un dossier ancien
    (`reparer_devis_historiques`) passent par le meme code sans jamais
    double-reserver.

    La verification de disponibilite (RG11) est appliquee par
    MouvementStock.save() : une reservation impossible leve une ValidationError,
    et l'appelant decide s'il rouleback (generation normale : aucune
    reservation partielle) ou s'il le signale (reparation).

    Retourne la liste des mouvements crees.
    """
    besoins = besoins_matieres_par_article(devis)
    if commentaire is None:
        commentaire = (
            f"Réservation automatique à la génération du dossier "
            f"{dossier.numero_dossier} (RG34)."
        )

    deja_reserve = {
        ligne["article_id"]: ligne["total"] or Decimal("0")
        for ligne in MouvementStock.objects.filter(
            dossier=dossier,
            type_mouvement=MouvementStock.TypeMouvement.RESERVATION,
        ).values("article_id").annotate(total=Sum("quantite"))
    }

    # Cohérence des échelles décimales : LigneMatiereDevis.quantite_estimee
    # est définie sur 3 décimales (le catalogue peut décrire 0,025 kg par
    # exemplaire), alors que MouvementStock.quantite et les colonnes de
    # stock de l'article n'en admettent que 2. MouvementStock.save()
    # appelant full_clean(), la réservation était refusée (« Assurez-vous
    # qu'il n'y a pas plus de 2 chiffres après la virgule ») : la
    # validation d'un devis catalogue partait en 400 sans dossier. On
    # ramène le besoin à l'échelle du stock en arrondissant À LA HAUSSE,
    # pour ne jamais sous-réserver (RG11/RG34 restent prudents).
    echelle_stock = MouvementStock._meta.get_field("quantite").decimal_places

    mouvements = []
    for article_id, quantite in besoins.items():
        manquant = quantite - deja_reserve.get(article_id, Decimal("0"))
        if manquant <= 0:
            continue
        quantite_reservation = manquant.quantize(
            Decimal(1).scaleb(-echelle_stock), rounding=ROUND_CEILING
        )
        mouvements.append(
            MouvementStock.objects.create(
                article_id=article_id,
                dossier=dossier,
                type_mouvement=MouvementStock.TypeMouvement.RESERVATION,
                quantite=quantite_reservation,
                commentaire=commentaire,
            )
        )
    return mouvements


def _generer_etapes_manquantes(dossier, devis):
    """
    RG7 : cree les etapes de production du dossier a partir de la gamme
    reellement engagee au devis.

    Ne s'applique que si le dossier n'a AUCUNE etape : `EtapeProduction` ne
    porte pas de cle vers `LigneOperationDevis` (uniquement un libelle, un poste
    et un ordre), il est donc impossible de savoir quelle etape existante
    correspond a quelle ligne du devis. Injecter des etapes a cote d'etapes deja
    saisies a la main — eventuellement deja TERMINEE — reviendrait a fausser le
    suivi de production (RG17) et le controle du prix de revient (RG28).

    Retourne le nombre d'etapes creees.
    """
    if dossier.etapes.exists():
        return 0

    lignes_operation = (
        LigneOperationDevis.objects.filter(ligne_devis__devis=devis)
        .select_related("poste", "ligne_devis__composant")
        .order_by("ligne_devis__composant__ordre", "ordre_execution")
    )
    for rang, ligne in enumerate(lignes_operation, start=1):
        EtapeProduction.objects.create(
            dossier=dossier,
            ordre=rang,
            libelle=f"{ligne.ligne_devis.composant.designation} — {ligne.poste.nom}",
            poste=ligne.poste,
        )
    return lignes_operation.count()


def completer_dossier_fabrication(devis):
    """
    Repare le dossier de fabrication deja existant d'un devis (RG7, RG34), sans
    le recrer : complete mecaniquement ce qui manque.

    Utilise par `reparer_devis_historiques` sur les dossiers nés avant que la
    génération automatique ne soit corrigée (dossier sans étape, donc sans
    trace de mise en production, et sans reservation, donc matiere non bloquee
    au magasin).

    Retourne un dict pour le rapport.
    """
    resultat = {
        "dossier": None,
        "etapes_creees": 0,
        "reservations_creees": 0,
        "avertissements": [],
    }

    dossier = getattr(devis.commande, "dossier_fabrication", None)
    if dossier is None:
        resultat["avertissements"].append(
            "aucun dossier de fabrication pour cette commande"
        )
        return resultat

    resultat["etapes_creees"] = _generer_etapes_manquantes(dossier, devis)
    if resultat["etapes_creees"] == 0 and not dossier.etapes.exists():
        if not devis.produit_catalogue_id:
            # Dossier hors catalogue : meme etape minimale que a la creation
            # normale (RG7, P2.3), que le Chef d'atelier detaille ensuite.
            EtapeProduction.objects.create(
                dossier=dossier,
                ordre=1,
                libelle=LIBELLE_ETAPE_HORS_CATALOGUE,
                poste=None,
            )
            resultat["etapes_creees"] = 1
        else:
            # Sans gamme au devis, aucune etape ne peut être déduite. Labelliser
            # l'etape « hors catalogue » serait un mensonge puisque le devis
            # reference un produit : la donnee maitre est a completer dans le
            # catalogue, puis relancer la reparation.
            resultat["avertissements"].append(
                "aucune ligne d'operation au devis : aucune etape ne peut être "
                "generee (completer la gamme du produit en catalogue)"
            )

    mouvements = _reserver_besoins_matieres(
        devis, dossier,
        commentaire=(
            f"Réservation complémentaire à la réparation du dossier "
            f"{dossier.numero_dossier} (RG34)."
        ),
    )
    resultat["reservations_creees"] = len(mouvements)
    resultat["dossier"] = dossier
    return resultat


# ---------------------------------------------------------------------
# Annulation d'une commande (P2)
# ---------------------------------------------------------------------
def _liberer_reservations_dossier(dossier, commande, mention_auteur=""):
    """
    Rend au magasin les quantites encore reservees pour un dossier.

    La liberation passe obligatoirement par un mouvement de type LIBERATION :
    les mouvements de stock sont une trace comptable (MouvementStock.delete()
    est interdit, RG9/RG10), on ne peut pas revenir en arriere silencieusement
    en touchant Article.quantite_reservee.

    Le solde a liberer est calcule de facon conservative (reservations - sorties
    - liberations deja enregistrees) : une sortie superieure a la reservation ne
    doit jamais faire liberer plus que ce qui etait reserve, et la quantite est
    de toute facon plafonnee au reserve reel de l'article.

    Module 5 : ce calcul passe desormais par l'helper unique
    MouvementStock.quantite_couverte_par_dossier, le meme que celui qu'utilisent
    save() pour une sortie et pour une liberation manuelle. La version precedente
    le replicait ici : des qu'un des deux evolutions, les chiffres arretaient de
    correspondre (constats S1 et S2).
    """
    article_ids = list(
        MouvementStock.objects.filter(dossier=dossier)
        .order_by()
        .values_list("article_id", flat=True)
        .distinct()
    )

    for article_id in article_ids:
        en_reserve = MouvementStock.quantite_couverte_par_dossier(article_id, dossier.pk)
        if en_reserve <= 0:
            continue

        article = Article.objects.get(pk=article_id)
        quantite_a_liberer = min(en_reserve, article.quantite_reservee)
        if quantite_a_liberer <= 0:
            continue

        MouvementStock.objects.create(
            article_id=article_id,
            dossier=dossier,
            type_mouvement=MouvementStock.TypeMouvement.LIBERATION,
            quantite=quantite_a_liberer,
            commentaire=(
                f"Libération automatique — commande {commande.numero} "
                f"annulée{mention_auteur}."
            ),
        )


@transaction.atomic
def annuler_commande(commande, par=None):
    """
    P2 : `Commande.Statut.ANNULEE` etait declare, traduit dans l'interface et
    colore, mais aucune ecriture ne pouvait l'atteindre — `statut` est en
    lecture seule dans CommandeSerializer et aucune vue n'exposait
    d'annulation. Une commande annulee par l'organisme client restait donc
    vivante dans le systeme et, pire, conservait ses reserves de stock (RG34)
    qui bloquaient la capacite disponible pour les autres commandes.

    Regles appliquees :
      - annulation possible tant que la fabrication n'a pas demarre
        (EN_ATTENTE, DEVIS, VALIDEE) ;
      - refusee si la production est lancee (le Chef d'atelier doit d'abord
        traiter le dossier) ou si la commande est deja LIVREE — dans ce cas
        c'est le circuit facture (RG12/RG13) qui traite le retour ;
      - les quantites encore reservees sont liberees par un mouvement trace ;
      - le statut est pose par save(), donc la notification automatique RG18
        part vers l'Administrateur et l'auteur de la commande.
    """
    if commande.statut == Commande.Statut.ANNULEE:
        raise ValidationError("Cette commande est déjà annulée.")
    if commande.statut == Commande.Statut.LIVREE:
        raise ValidationError(
            "Une commande livrée ne peut plus être annulée : la marchandise a "
            "été produite et remise ; cela se traite par le circuit de facturation."
        )
    if commande.statut == Commande.Statut.EN_PRODUCTION:
        raise ValidationError(
            "La production est démarrée : terminez d'abord le dossier de "
            "fabrication avant d'annuler la commande."
        )

    mention_auteur = f" par {par.username}" if par is not None else ""
    dossier = getattr(commande, "dossier_fabrication", None)
    if dossier is not None:
        _liberer_reservations_dossier(dossier, commande, mention_auteur)

    commande.statut = Commande.Statut.ANNULEE
    commande.save(update_fields=["statut"])
    return commande


# ------------------------------------------------------------------
# Referentiel clients (Module 10) : normalisation des identifiants
# ------------------------------------------------------------------

def normaliser_nif_stat(valeur):
    """Normalisation unique et centralisee du NIF/STAT (Module 10, §3.1).

    Regles volontairement minimales, deduites du code existant et du
    dictionnaire des donnees du memoire (nif_stat : « AN 30, facultatif »,
    aucun format officiel n'est documente) :

      - suppression des espaces de bordure ;
      - espaces internes reduits a un seul ;
      - mise en majuscules (l'identification fiscale ne depend pas de la casse) ;
      - None / chaine composee uniquement d'espaces -> chaine vide.

    Les separateurs (tirets, points) ne sont PAS supprimes : aucune regle de
    format n'etablit qu'ils sont interchangeables, et modifier autrement un
    identifiant officiel est interdit. Cette incertitude est signalee au
    rapport (choix conservateur, pas une regle inventee).

    La fonction est idempotente : normaliser(normaliser(x)) == normaliser(x).
    """
    if valeur is None:
        return ""
    return " ".join(str(valeur).split()).upper()


def correspondances_nif_stat(valeur_brute):
    """Retourne la liste des organismes dont le NIF/STAT correspond a la
    valeur passee, apres normalisation des deux cotes (§3.2 : recherche a
    partir des identifiants renseignes, y compris sur les enregistrements
    legacy stockes avant la normalisation).

    Retourne des dicts legers (id, nom, nif_stat) : de quoi proposer la
    selection du client existant sans exposer plus de donnees que necessaire.
    Une valeur vide ne correspond a rien : le champ est facultatif et les
    vides ne sont pas des identifiants.
    """
    from .models import OrganismeClient  # import local : évite tout cycle

    normalise = normaliser_nif_stat(valeur_brute)
    if not normalise:
        return []

    queryset = OrganismeClient.objects.exclude(nif_stat="").exclude(
        nif_stat__isnull=True
    ).only("id", "nom", "nif_stat")
    # Cas frequent : la valeur en base est deja normalisee -> requete exacte.
    exactes = list(queryset.filter(nif_stat=normalise))
    if exactes:
        return [
            {"id": o.id, "nom": o.nom, "nif_stat": o.nif_stat} for o in exactes
        ]
    # Cas legacy : valeur stockee non normalisee -> comparaison apres
    # normalisation en Python (table petite ; l'unicite globale reste assuree
    # par la contrainte de base, voir models).
    return [
        {"id": o.id, "nom": o.nom, "nif_stat": o.nif_stat}
        for o in queryset
        if normaliser_nif_stat(o.nif_stat) == normalise
    ]


def trouver_conflit_nif_stat(nif_stat_normalise, exclure_pk=None):
    """Retourne l'organisme existant dont le NIF/STAT normalise entre en
    conflit avec la valeur deja normalisee passee en parametre, ou None.

    Detecte aussi les enregistrements posterieurs a la normalisation (valeurs
    legacy saisies en minuscules ou avec espaces multiples). L'appelant doit
    passer une valeur DEJA normalisee (via normaliser_nif_stat).
    """
    for correspondance in correspondances_nif_stat(nif_stat_normalise):
        if exclure_pk is not None and correspondance["id"] == exclure_pk:
            continue
        return correspondance
    return None


def normaliser_nom(valeur):
    """Forme de comparaison d'un nom d'organisme (Module 11, §7).

    Uniquement ce qui ne change pas l'identite d'un libelle : mise en
    minuscules, separateurs reduits a un espace, accents retires
    (« Ministère » et « Ministere » designent le meme organisme) et
    ponctuation de signes ignoree. Les mots eux-memes ne sont ni coupes ni
    fusionnes : aucune regle de typographie officielle n'est documentee.
    """
    if valeur is None:
        return ""
    sans_accents = "".join(
        c for c in unicodedata.normalize("NFKD", str(valeur)) if not unicodedata.combining(c)
    )
    sans_ponctuation = " ".join(
        mot.strip("'.,-:/()[]&").lower() for mot in sans_accents.split()
    )
    return " ".join(sans_ponctuation.split())


def organismes_noms_similaires(valeur_brute, limite=5, seuil=0.72, exclure_pk=None):
    """Organismes dont le NOM ressemble a la valeur passee (§7 Module 11).

    But volontairement limite : « la similarite des noms doit seulement
    declencher une proposition de verification, jamais une preuve d'identite ».
    Le resultat n'empêche donc NI la creation NI l'enregistrement : il est
    affiche a l'agent, qui garde seul la decision de reprendre un client
    existant. Aucune fusion automatique n'est produite ici.

    Deux signaux faibles suffissent pour proposer : mot commun (une recherche
    par sous-chaine ne voit pas « Finances » si l'organisme saisi est « MEF »,
    mais elle voit « Finances » dans « Ministere des Finances ») ou forte
    ressemblance globale de la chaine. La table est petite (referentiel
    clients) : le parcours Python reste moins couteux qu'un equivalent SQL
    non indexable, et la regle de comparaison reste centralisee ici, comme
    celle du NIF/STAT.
    """
    from .models import OrganismeClient  # import local : évite tout cycle

    reference = normaliser_nom(valeur_brute)
    if len(reference) < 3:
        return []
    mots_reference = set(reference.split())

    resultats = []
    for organisme in OrganismeClient.objects.only("id", "nom", "nif_stat", "type"):
        if exclure_pk is not None and organisme.pk == exclure_pk:
            continue
        nom_normalise = normaliser_nom(organisme.nom)
        if not nom_normalise:
            continue
        mots_organisme = set(nom_normalise.split())
        partages = mots_reference & mots_organisme
        similarite = SequenceMatcher(None, reference, nom_normalise).ratio()
        if not partages and similarite < seuil:
            continue
        score = max(similarite, min(1.0, len(partages) / max(len(mots_reference), 1)))
        resultats.append((
            score,
            {
                "id": organisme.id,
                "nom": organisme.nom,
                "nif_stat": organisme.nif_stat,
                "type": organisme.type,
                "score": round(score, 2),
            },
        ))
    resultats.sort(key=lambda item: (-item[0], item[1]["nom"]))
    return [item[1] for item in resultats[:limite]]


# ------------------------------------------------------------------
# Referentiel clients (Module 12) : meme niveau de normalisation, mais
# compare *a l'interieur d'un organisme*. On reutilise les fonctions du
# Module 10 (normaliser_nif_stat, normaliser_nom, SequenceMatcher) : il n'y
# a pas deux systemes de normalisation distincts (spec §6).
# ------------------------------------------------------------------

def correspondances_client_nif_stat(valeur_brute, organisme_pk):
    """Clients du meme organisme dont le NIF/STAT correspond a la valeur
    passee, normalisation des deux cotes (y compris donnees legacy). Une
    valeur vide ne correspond a rien ; un organisme manquant ne correspond a
    rien non plus."""
    from .models import Client  # import local : evite tout cycle

    normalise = normaliser_nif_stat(valeur_brute)
    if not normalise or not organisme_pk:
        return []

    queryset = Client.objects.filter(organisme_id=organisme_pk).exclude(
        nif_stat=""
    ).exclude(nif_stat__isnull=True).only("id", "nom", "nif_stat", "organisme_id")
    exactes = list(queryset.filter(nif_stat=normalise))
    if exactes:
        return [
            {"id": c.id, "nom": c.nom, "nif_stat": c.nif_stat,
             "organisme": c.organisme_id} for c in exactes
        ]
    return [
        {"id": c.id, "nom": c.nom, "nif_stat": c.nif_stat, "organisme": c.organisme_id}
        for c in queryset
        if normaliser_nif_stat(c.nif_stat) == normalise
    ]


def trouver_conflit_client_nif_stat(nif_stat_normalise, organisme_pk, exclure_pk=None):
    """Client du meme organisme portant deja ce NIF/STAT normalise, ou None.
    L'appelant doit passer une valeur DEJA normalisee."""
    for correspondance in correspondances_client_nif_stat(nif_stat_normalise, organisme_pk):
        if exclure_pk is not None and correspondance["id"] == exclure_pk:
            continue
        return correspondance
    return None


def clients_noms_similaires(valeur_brute, organisme_pk, limite=5, seuil=0.72, exclure_pk=None):
    """Clients d'UN meme organisme dont le nom ressemble a la valeur passee.
    Purement indicatif (propositions, jamais refus ni fusion) : la regle de
    comparaison est identique a celle des organismes, simplement restreinte a
    l'organisme courant, pour ne pas melanger les homonymes d'organismes
    differents (spec §6 : ressemblance de nom != preuve d'identite)."""
    from .models import Client  # import local : evite tout cycle

    reference = normaliser_nom(valeur_brute)
    if len(reference) < 3 or not organisme_pk:
        return []
    mots_reference = set(reference.split())

    resultats = []
    queryset = Client.objects.filter(organisme_id=organisme_pk).only(
        "id", "nom", "nif_stat", "organisme_id"
    )
    for client in queryset:
        if exclure_pk is not None and client.pk == exclure_pk:
            continue
        nom_normalise = normaliser_nom(client.nom)
        if not nom_normalise:
            continue
        mots_client = set(nom_normalise.split())
        partages = mots_reference & mots_client
        similarite = SequenceMatcher(None, reference, nom_normalise).ratio()
        if not partages and similarite < seuil:
            continue
        score = max(similarite, min(1.0, len(partages) / max(len(mots_reference), 1)))
        resultats.append((
            score,
            {"id": client.id, "nom": client.nom, "nif_stat": client.nif_stat,
             "organisme": client.organisme_id, "score": round(score, 2)},
        ))
    resultats.sort(key=lambda item: (-item[0], item[1]["nom"]))
    return [item[1] for item in resultats[:limite]]
