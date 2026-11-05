"""
Services metier du controle du prix de revient — module 8.

Le module 4 avait deja pose la fiche de controle (ControlePrixRevient) et son
arithmetique de marge (decisions Q1/Q9/Q10), mais les couts reels
(cout_matieres_reel, cout_temps_machine_reel) y etaient STRICTEMENT DECLARES A LA
MAIN par le Chef d'atelier. Le module 8 (objectif principal) consiste a les
CALCULER automatiquement a partir des donnees reellement enregistrees par les
modules de stock (module 5) et de production (modules 6 et 7), a les comparer au
previsionnel du devis, puis a autoriser une correction manuelle justifiee et
tracable avant cloture.

Point d'entree unique des calculs (les vues y deleguent, aucune logique dupliquee)
-------------------------------------------------------------------------------
* §3 matiere : cout reel = somme des SORTIES reellement consommees pour le
  dossier, valorisees au cout unitaire de l'article EN VIGUEUR a la date du
  mouvement (journal ModificationValeurCatalogue, jamais un tarif invente).
* §4 production : cout reel = pour chaque EXECUTION au statut EXECUTEE,
  (temps machine reel en minutes / 60) x cout horaire du poste en vigueur a la
  date de fin — formule identique a celle du devis (apps.catalogue.calculs.
  cout_operation_de_ligne), donc strictement comparable au previsionnel.
* §5 comparaison : ecart = reel - previsionnel (positif = depassement), sur la
  meme echelle (le centime) que le moteur de calcul ; une donnee ABSENTE n'est
  jamais transformee en cout nul.

Reutilisation, jamais de second systeme (§2, §7, §109 de la demande)
-------------------------------------------------------------------
- valorisation : UN SEUL cout unitaire par article, celui du moteur catalogue
  RG27 ; pas de CUMP/FIFO reinvente ;
- cout horaire historique : lu dans le JOURNAL EXISTANT des prix, pas dans une
  table parallele ;
- audit des corrections : append-only, mime la garde « lecture seule apres
  ecriture » du journal du catalogue, autorite/date posees cote backend.

Contraintes de donnees assumees et documentees (§13, decisions restantes)
------------------------------------------------------------------------
Le mouvement de stock n'a AUCUNE cle vers un composant (il est rattache au
dossier et a l'article uniquement) : le cout matiere reel n'est donc
attribuable qu'au dossier (comparaison GLOBALE). Le ramener a un composant
exigerait une cle de repartition que le projet n'a pas confirmee (precedent
Q10 : les options elles-memes ne sont reparties a aucun composant). Pour une
fiche « par composant », le cout de production est en revanche attribuable
(ExecutionOperation -> LigneOperationDevis -> LigneDevis -> Composant) ; le
cout matiere y reste saisi a la main et le service le signale plutt que de
l'inventer.
"""

from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.catalogue import calculs
from apps.catalogue.models import ModificationValeurCatalogue
from apps.catalogue.services import (
    SOURCE_ABSENTE,
    SOURCE_COURANTE,
    valeur_en_vigueur,
)
from apps.commandes.models import (
    ExecutionOperation,
    LigneDevis,
    MouvementStock,
)

from .models import ControlePrixRevient, CorrectionControlePrixRevient

ZERO = Decimal("0")

# Sources des mouvements de stock qui representent une CONSOMMATION effective
# du dossier. Seule la SORTIE sortie physiquement compte ; la RESERVATION
# (capacite bloquee, non consommee) et la LIBERATION (retour de reservation au
# magasin) en sont exclues, ce qui regle « exclure les reservations non
# consommees » et « exclure les mouvements annules » : le projet n'a pas de
# marqueur « annule » sur un mouvement, l'annulation d'une reservation passe par
# LIBERATION, et un mouvement de stock ne se supprime jamais (trace comptable).
TYPE_CONSOMMATION = MouvementStock.TypeMouvement.SORTIE


def _cout_unitaire_article_en_vigueur(article, date_ref):
    """Couple (Decimal|None, source) du cout unitaire d'un article a une date."""
    return valeur_en_vigueur(
        ModificationValeurCatalogue.Cible.ARTICLE_COUT_UNITAIRE,
        article.id,
        date_ref,
        valeur_courante=article.cout_unitaire,
    )


def _cout_horaire_poste_en_vigueur(poste, date_ref):
    """Couple (Decimal|None, source) du cout horaire d'un poste a une date."""
    return valeur_en_vigueur(
        ModificationValeurCatalogue.Cible.POSTE_COUT_HORAIRE,
        poste.id,
        date_ref,
        valeur_courante=poste.cout_horaire,
    )


# ---------------------------------------------------------------------------
# §3 — Cout reel matiere (consommation effective du dossier)
# ---------------------------------------------------------------------------
def calculer_cout_matieres_reel(dossier):
    """
    Agrege les sorties de matiere reellement consommees pour le dossier,
    valorisees au cout unitaire en vigueur a la date de chaque mouvement.

    Retourne un dict :
      total            Decimal (None si au moins une donnee est ABSENTE),
      par_article      liste de lignes detaillees (article, quantite, cout,
                       source de valorisation),
      quantite_total   somme des quantites sorties,
      bloquants        donnees obligatoires introuvables (empeche la cloture),
      avertissements   valeurs reconstruites depuis le tarif courant, etc.,
      complet          True si aucun bloquant et aucune valeur « courante ».

    Reproductible et idempotent : lecture seule des mouvements et du journal.
    """
    par_article = {}
    avertissements = []
    bloquants = []
    total = ZERO
    quantite_total = ZERO

    mouvements = (
        MouvementStock.objects.filter(
            dossier=dossier, type_mouvement=TYPE_CONSOMMATION
        )
        .select_related("article")
        .order_by("date_mouvement", "id")
    )

    for mouvement in mouvements:
        article = mouvement.article
        cout_unitaire, source = _cout_unitaire_article_en_vigueur(
            article, mouvement.date_mouvement
        )
        if source == SOURCE_ABSENTE or cout_unitaire is None:
            # Une donnee manquante n'est JAMAIS un cout nul : elle rend le
            # calcul non fiable et bloque la cloture (§8).
            bloquants.append(
                f"Coût unitaire introuvable pour l'article « {article.designation} » "
                f"consommé le {mouvement.date_mouvement:%d/%m/%Y}."
            )
            continue
        if source == SOURCE_COURANTE:
            avertissements.append(
                f"Coût unitaire de l'article « {article.designation} » repris à sa "
                "valeur courante (aucune entrée d'historique pour la date du "
                "mouvement) : valeur non figée à la date de consommation."
            )
        ligne_cout = calculs.cout_matiere_de_ligne(mouvement.quantite, cout_unitaire)
        total += ligne_cout
        quantite_total += mouvement.quantite

        ligne = par_article.setdefault(
            article.id,
            {
                "article_id": article.id,
                "article": article.designation,
                "unite": article.unite,
                "quantite": ZERO,
                "cout": ZERO,
                "valorisation": source,
            },
        )
        ligne["quantite"] += mouvement.quantite
        ligne["cout"] += ligne_cout

    return {
        "total": None if bloquants else total.quantize(calculs.CENTIME),
        "par_article": sorted(par_article.values(), key=lambda a: a["article"]),
        "quantite_total": quantite_total,
        "bloquants": bloquants,
        "avertissements": sorted(set(avertissements)),
        "complet": not bloquants and not avertissements,
    }


# ---------------------------------------------------------------------------
# §4 — Cout reel de production (executions valides)
# ---------------------------------------------------------------------------
def calculer_cout_production_reel(dossier, composant_id=None):
    """
    Agregle le cout machine reel des executions terminees (EXECUTEE) du dossier.

    Formule (identique au devis, RG29/RG31) : temps machine reel en minutes / 60
    x cout horaire du poste en vigueur a la date de fin. Le temps reel declare
    (temps_reel, RG35) est utilise — JAMAIS la duree ecoulee ni le temps estime
    (§D/§4 : trois notions distinctes).

    - exclut les executions EN_COURS et PLANIFIEE (§4 « exclure les executions
      en cours ou invalides ») ;
    - chaque execution n'est comptee qu'une fois (pas de double comptage) ;
    - si `composant_id` est fourni, ne retient que les executions rattachables a
      ce composant (via LigneOperationDevis -> LigneDevis) ; les executions
      anciennes sans ligne de devis sont alors signalees comme non imputables.

    Sémantique du total (§4, principe « exclure » et non « annuler ») : les
    exécutions EN_COURS et non validées sont EXCLUES du total (celui-ci reste
    la somme des exécutions EXÉCUTÉES validées et valorisables) et viennent
    simplement grossir les bloquants de clôture (§8). Le total ne vaut None que
    si une exécution EXÉCUTÉE VALIDÉE a un coût horaire impossible à établir
    (total_non_fiable) : une donnée absente ne devient jamais un coût nul,
    mais une exclusion justifiée ne rend pas tout le dossier incalculable.

    Retourne le meme type de dict que le calcul matiere, plus les compteurs
    d'executions.
    """
    executions = (
        ExecutionOperation.objects.filter(dossier=dossier)
        .select_related("poste", "ligne_operation_devis__ligne_devis")
        .order_by("id")
    )

    bloquants = []
    avertissements = []
    en_cours = 0
    non_validees = 0
    non_imputables = 0
    total_non_fiable = False

    lignes = []
    total = ZERO
    temps_total = ZERO
    retenu = 0

    for execution in executions:
        statut = execution.statut
        if statut == ExecutionOperation.Statut.EN_COURS:
            en_cours += 1
            # Une execution en cours rend le cout reel non fige : bloquant.
            continue
        if statut == ExecutionOperation.Statut.PLANIFIEE:
            continue  # non demarree : aucun cout reel.

        # statut == EXECUTEE
        if execution.valide_par_id is None:
            non_validees += 1

        if composant_id is not None:
            ligne_dev = execution.ligne_operation_devis
            if ligne_dev is None or ligne_dev.ligne_devis.composant_id != composant_id:
                non_imputables += 1
                continue

        if execution.valide_par_id is None:
            bloquants.append(
                f"Exécution n°{execution.id} terminée mais non validée par le "
                "Chef d'atelier : le coût réel de production reste provisoire."
            )
            continue

        date_ref = execution.date_fin or execution.date_saisie
        cout_horaire, source = _cout_horaire_poste_en_vigueur(execution.poste, date_ref)
        if source == SOURCE_ABSENTE or cout_horaire is None:
            # Une exécution EXÉCUTÉE VALIDÉE dont le tarif est impossible à
            # etablir rend le total non fiable : on n'invente pas le cout
            # horaire (§4) et une donnee absente ne devient jamais un cout nul.
            total_non_fiable = True
            bloquants.append(
                f"Coût horaire introuvable pour le poste « {execution.poste.nom} » "
                f"de l'exécution n°{execution.id}."
            )
            continue
        if source == SOURCE_COURANTE:
            avertissements.append(
                f"Coût horaire du poste « {execution.poste.nom} » repris à sa valeur "
                "courante (aucune entrée d'historique pour la date de fin) : valeur "
                "non figée à la date de production."
            )

        ligne_cout = calculs.cout_operation_de_ligne(execution.temps_reel, cout_horaire)
        total += ligne_cout
        temps_total += execution.temps_reel
        retenu += 1
        lignes.append({
            "execution_id": execution.id,
            "poste": execution.poste.nom,
            "temps_reel_minutes": execution.temps_reel,
            "cout_horaire": cout_horaire,
            "cout": ligne_cout,
            "valorisation": source,
        })

    if en_cours:
        bloquants.append(
            f"{en_cours} exécution(s) encore en cours dans le dossier : le coût "
            "réel de production ne peut être arrêté."
        )
    if composant_id is not None and non_imputables:
        avertissements.append(
            f"{non_imputables} exécution(s) EXECUTÉE(S) sans rattachement à ce "
            "composant (ligne de devis absente) : non comptées dans le coût de ce "
            "composant."
        )

    return {
        "total": None if total_non_fiable else total.quantize(calculs.CENTIME),
        "par_execution": lignes,
        "temps_total_minutes": temps_total,
        "executions_comptees": retenu,
        "executions_en_cours": en_cours,
        "executions_non_validees": non_validees,
        "executions_non_imputables": non_imputables,
        "bloquants": bloquants,
        "avertissements": sorted(set(avertissements)),
        "complet": not bloquants and not avertissements,
    }


# ---------------------------------------------------------------------------
# Previsionnel (lecture des lignes de devis, jamais reecrit)
# ---------------------------------------------------------------------------
def _lignes_previsives(dossier, composant_id=None):
    devis = getattr(dossier.commande, "devis", None)
    if devis is None:
        return None, None
    lignes = LigneDevis.objects.filter(devis=devis)
    if composant_id is not None:
        lignes = lignes.filter(composant_id=composant_id)
    agg = lignes.aggregate(
        matiere=Sum("cout_matiere_estime"), operation=Sum("cout_operation_estime")
    )
    return agg["matiere"] or ZERO, agg["operation"] or ZERO


def _ecart(reel, previsionnel):
    """Écart = réel − prévisionnel ; None si le réel est ABSENT (jamais 0)."""
    if reel is None:
        return None
    return (Decimal(reel) - Decimal(previsionnel or 0)).quantize(calculs.CENTIME)


# ---------------------------------------------------------------------------
# §5 — Tableau de comparaison reel / previsionnel
# ---------------------------------------------------------------------------
def analyser_prix_revient(dossier, composant_id=None):
    """
    Construit le tableau de comparaison attendu par l'ecran (§5) sans ecrire
    aucune donnee :

      matiere    : previsionnel (somme des LigneDevis), reel (calcul), ecart ;
      production : idem, sur les executions ;
      total      : somme des deux — le reel vaut None si une brique est absente
                   (une donnee manquante ne devient jamais un cout nul) ;
      bloquants / avertissements : diagnostics de fiabilite pour la cloture (§8).

    Fiche par composant : le matiere reel n'est pas attribuable au composant
    (aucune cle sur les mouvements de stock) — il est expose a None avec un
    avertissement explicite, et renvoie vers l'analyse globale du dossier.
    """
    matiere = calculer_cout_matieres_reel(dossier)
    production = calculer_cout_production_reel(dossier, composant_id=composant_id)

    prev_matiere, prev_operation = _lignes_previsives(dossier, composant_id)

    # Fiche par composant : la matière réelle n'étant pas imputable depuis les
    # mouvements, ses bloquants de valorisation ne concernent PAS cette fiche
    # (la matière y reste saisie à la main). Ils ne doivent donc ni bloquer la
    # clôture ni polluer le diagnostic de la fiche composant.
    if composant_id is None:
        bloquants = list(matiere["bloquants"]) + list(production["bloquants"])
    else:
        bloquants = list(production["bloquants"])
    avertissements = list(matiere["avertissements"]) + list(production["avertissements"])

    reel_matiere = matiere["total"]
    reel_production = production["total"]
    if composant_id is not None:
        # Non attribuable au composant depuis les mouvements : on n'invente
        # aucune cle de repartition (precedent Q10).
        reel_matiere = None
        if matiere["total"] is not None:
            avertissements.append(
                "Le coût matière réel n'est pas attribuable à un composant "
                "(les mouvements de stock ne portent pas de clé composant) : "
                "consulter l'analyse globale du dossier ou le saisir manuellement."
            )

    total_reel = (
        None
        if (reel_matiere is None or reel_production is None)
        else (Decimal(reel_matiere) + Decimal(reel_production)).quantize(calculs.CENTIME)
    )
    total_prev = (Decimal(prev_matiere or 0) + Decimal(prev_operation or 0)).quantize(
        calculs.CENTIME
    ) if prev_matiere is not None else None

    return {
        "dossier_id": dossier.id,
        "numero_dossier": dossier.numero_dossier,
        "composant_id": composant_id,
        "matiere": {
            "previsionnel": prev_matiere,
            "reel": reel_matiere,
            "ecart": _ecart(reel_matiere, prev_matiere),
        },
        "production": {
            "previsionnel": prev_operation,
            "reel": reel_production,
            "ecart": _ecart(reel_production, prev_operation),
        },
        "total": {
            "previsionnel": total_prev,
            "reel": total_reel,
            "ecart": _ecart(total_reel, total_prev),
        },
        "sources": {
            "matiere": {
                "par_article": matiere["par_article"],
                "quantite_total": matiere["quantite_total"],
            },
            "production": {
                "par_execution": production["par_execution"],
                "temps_total_minutes": production["temps_total_minutes"],
                "executions_comptees": production["executions_comptees"],
                "executions_en_cours": production["executions_en_cours"],
                "executions_non_validees": production["executions_non_validees"],
                "executions_non_imputables": production["executions_non_imputables"],
            },
        },
        "bloquants": sorted(set(bloquants)),
        "avertissements": sorted(set(avertissements)),
        "peut_cloturer": not bloquants,
    }


# ---------------------------------------------------------------------------
# §6 / §7 / §8 — Orchestration sur la fiche (écriture, transaction, verrou)
# ---------------------------------------------------------------------------
# Les trois fonctions ci-dessous sont les SEULS chemins d'écriture des coûts
# réels automatiques, des corrections et de la clôture. Elles :
#   - rejettent tonte écriture sur une fiche déjà clôturée (§8) ;
#   - verrouillent la ligne (select_for_update) dans une transaction (§6),
#     selon le modèle Oracle-sur du projet (get(pk=...) et non first(), qui
#     heurterait « LIMIT/OFFSET non supporté avec select_for_update ») ;
#   - ne touchent JAMAIS aux écritures sources (mouvements de stock,
#     exécutions de production) : lecture seule des sources (§3, §4).

CHAMPS_CORRIGEABLES = {
    CorrectionControlePrixRevient.Champ.COUT_MATIERES: "cout_matieres_reel",
    CorrectionControlePrixRevient.Champ.COUT_PRODUCTION: "cout_temps_machine_reel",
}


def _verrouiller_controle(pk):
    return ControlePrixRevient.objects.select_for_update().get(pk=pk)


def _controle_fermee(controle):
    message = controle.modification_interdite()
    if message:
        raise ValidationError({"statut_controle": message})


@transaction.atomic
def appliquer_calculs_automatiques(controle):
    """
    Recalcule les coûts réels depuis les sources et les enregistre (§3, §4, §6).

    - fiche globale (composant vide) : matière et production sont réécrites ;
    - fiche par composant : seule la production est imputable, la matière reste
      à sa valeur déclarée (aucune cle de repartition inventée, §13).

    Idempotent : à sources et journal invariants, le résultat est identique, et
    une nouvelle exécution ne crée aucun doublon (les *_calcule sont écrasés,
    jamais additionnés). Retourne le diagnostic complet pour l'écran.
    """
    verrouille = _verrouiller_controle(controle.pk)
    _controle_fermee(verrouille)

    dossier = verrouille.dossier
    production = calculer_cout_production_reel(dossier, composant_id=verrouille.composant_id)
    matiere = calculer_cout_matieres_reel(dossier) if verrouille.composant_id is None else None

    bloquants = []
    if production["total"] is not None:
        verrouille.cout_temps_machine_reel_calcule = production["total"]
        verrouille.cout_temps_machine_reel = production["total"]
    else:
        bloquants += production["bloquants"]

    if matiere is not None:
        if matiere["total"] is not None:
            verrouille.cout_matieres_reel_calcule = matiere["total"]
            verrouille.cout_matieres_reel = matiere["total"]
        else:
            bloquants += matiere["bloquants"]

    verrouille.date_calcul_auto = timezone.now()
    verrouille.save()  # redeclenche full_clean + _calculer (marge/ecarts)

    return {
        "controle_id": verrouille.pk,
        "matiere": matiere,
        "production": production,
        "bloquants": sorted(set(bloquants)),
        "calcule": True,
    }


@transaction.atomic
def corriger_controle(controle, champ, valeur, motif, utilisateur):
    """
    Correction manuelle justifiée et auditée (§7).

    - `champ` ∈ {"cout_matieres_reel", "cout_temps_machine_reel"} ;
    - motif obligatoire et non vide ;
    - valeur non négative, arrondie au centime (même échelle que le moteur) ;
    - la valeur issue du calcul automatique (cout_*_reel_calcule) est CONSERVEE
      et recopiée dans le journal ; la valeur effective du champ est remplacee ;
    - auteur et date poses cote backend ; le client ne peut pas les imposer ;
    - aucune écriture source (stock/production) n'est modifiée ;
    - une fiche clôturée refuse toute correction (§8).
    """
    if champ not in CHAMPS_CORRIGEABLES:
        raise ValidationError({
            "champ": f"Champ non corrigeable : « {champ} ». Champs admis : "
                     + ", ".join(sorted(CHAMPS_CORRIGEABLES)) + "."
        })
    if not (motif or "").strip():
        raise ValidationError({"motif": "Le motif de la correction est obligatoire."})

    attribut = CHAMPS_CORRIGEABLES[champ]
    try:
        nouvelle_valeur = Decimal(str(valeur)).quantize(calculs.CENTIME)
    except Exception:
        raise ValidationError({"valeur": "Montant invalide."})
    if nouvelle_valeur < 0:
        raise ValidationError({"valeur": "Un coût réel ne peut pas être négatif."})

    verrouille = _verrouiller_controle(controle.pk)
    _controle_fermee(verrouille)

    CorrectionControlePrixRevient.objects.create(
        controle=verrouille,
        champ=champ,
        valeur_calculee=getattr(verrouille, attribut + "_calcule"),
        valeur_avant=getattr(verrouille, attribut),
        valeur_corrigee=nouvelle_valeur,
        motif=motif.strip()[:255],
        auteur=utilisateur,
    )
    setattr(verrouille, attribut, nouvelle_valeur)
    verrouille.save()
    return verrouille


@transaction.atomic
def cloturer_controle(controle, utilisateur):
    """
    Clôture du contrôle (§8), bloquée si les données réelles obligatoires sont
    manquantes ou incohérentes.

    Bloquants vérifiés à la clôture (et non supposes) :
      - une ou des exécutions encore EN_COURS ;
      - une exécution EXECUTEE non validée par le Chef d'atelier ;
      - une valorisation introuvable (coût unitaire ou horaire impossible à
        établir), y compris pour la matière d'une fiche globale ;
      - l'absence de comparaison possible (le clean() du modèle refuse déjà un
        devis sans chiffrage/prix de vente exploitables — RG24).

    Une fois clôturée, la fiche est protégée : ni recalcul ni correction
    silencieuse. Aucune réouverture n'est inventée (mécanisme inexistant dans
    le projet). Ne touche ni à la livraison ni à la facturation.
    """
    verrouille = _verrouiller_controle(controle.pk)
    if verrouille.statut_controle == ControlePrixRevient.Statut.CLOTURE:
        raise ValidationError({"statut_controle": "Ce contrôle est déjà clôturé."})

    dossier = verrouille.dossier
    production = calculer_cout_production_reel(dossier, composant_id=verrouille.composant_id)
    bloquants = list(production["bloquants"])
    if verrouille.composant_id is None:
        matiere = calculer_cout_matieres_reel(dossier)
        bloquants += matiere["bloquants"]

    if bloquants:
        raise ValidationError({
            "bloquants": sorted(set(bloquants)),
            "detail": "Clôture impossible : les données réelles obligatoires sont "
                      "incomplètes ou incohérentes (module 8, §8).",
        })

    verrouille.statut_controle = ControlePrixRevient.Statut.CLOTURE
    verrouille.cloture_par = utilisateur
    verrouille.save()  # date_cloture posee ci-dessous apres validation
    verrouille.date_cloture = timezone.now()
    ControlePrixRevient.objects.filter(pk=verrouille.pk).update(date_cloture=verrouille.date_cloture)
    return verrouille
