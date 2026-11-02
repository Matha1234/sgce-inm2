"""
Diagnostic et reparation des devis historiques restes incomplets.

Probleme corrige : la creation d'un devis catalogue passait par des
`bulk_create`, que le driver Oracle ne sait pas rendre avec leurs cles
primaires. Les LigneDevis etaient inserees, puis l'insertion du detail
(LigneMatiereDevis / LigneOperationDevis) echouait EN 500 APRES coup — un
devis valide (RG16) ne pouvant plus etre corrige par l'API, le trou restait.
Sans ce detail, la chaine metier s'arrete la : pas d'etape de production (RG7),
pas de reservation de matiere (RG34), prix de revient laisse a 0 (RG27/RG28),
et donc controle du prix de revient impossible a la cloture (RG28).

La commande est PENSÉE D'ABORD POUR LIRE : sans `--appliquer`, elle ne ecrit
RIEN et se contente de signaler les ecarts, y compris ceux qu'aucune
reparation mecanique ne peut resoudre (donnees maitres absentes du catalogue).

Reparation volontairement NON destructive : `generer_lignes_devis()` remplace
toutes les lignes d'un devis, ce qui est interdit sur un devis valide (les
remarques techniques RG30 seraient perdues et des ExecutionOperation peuvent
referencer les lignes d'operation, on_delete=PROTECT). On ne fait donc que
COMPLETER ce qui manque, avec la meme arithmetique que la creation normale.
"""

from decimal import Decimal

from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand
from django.db import transaction
from django.db.models import Max, Sum

from apps.commandes.models import (
    Devis,
    DossierFabrication,
    LigneMatiereDevis,
    LigneOperationDevis,
    MouvementStock,
)
from apps.commandes.services import (
    besoins_matieres_par_article,
    completer_dossier_fabrication,
    generer_dossier_fabrication,
)


def analyser_devis(devis):
    """
    Retourne la liste des ecarts constates sur la chaine
    devis -> lignes -> detail -> prix de revient -> dossier -> etapes ->
    reservations. Liste vide = devis coherent.
    """
    ecartes = []
    catalogue = devis.produit_catalogue_id is not None

    nb_lignes = devis.lignes_devis.count()
    nb_matiere = LigneMatiereDevis.objects.filter(ligne_devis__devis=devis).count()
    nb_operation = LigneOperationDevis.objects.filter(ligne_devis__devis=devis).count()

    if catalogue:
        if nb_lignes == 0:
            ecartes.append(
                f"RG27 : devis instancie depuis le catalogue "
                f"(produit #{devis.produit_catalogue_id}) SANS aucune ligne de devis"
            )
        elif nb_matiere == 0 and nb_operation == 0:
            ecartes.append(
                f"RG39 : {nb_lignes} ligne(s) de devis mais AUCUN detail matiere/"
                f"operation — rien a reserver ni a planifier"
            )

        somme_lignes = sum(
            (l.cout_total_estime for l in devis.lignes_devis.all()), Decimal("0")
        )
        if nb_lignes and devis.prix_revient in (None, Decimal("0")) and somme_lignes > 0:
            ecartes.append(
                f"RG27/RG28 : prix_revient a {devis.prix_revient} alors que les "
                f"lignes totalisent {somme_lignes} Ar — jamais recalcule"
            )

    dossier = getattr(devis.commande, "dossier_fabrication", None)

    if devis.valide and dossier is None:
        ecartes.append(
            "RG4/RG5 : devis valide sans dossier de fabrication "
            "(la generation automatique n'a pas abouti)"
        )

    if dossier is not None and dossier.etapes.count() == 0:
        ecartes.append(
            f"RG7 : dossier {dossier.numero_dossier} sans AUCUNE etape de "
            f"production — le Chef d'atelier ne peut rien demarrer (RG17)"
        )

    if dossier is not None and catalogue:
        besoins = besoins_matieres_par_article(devis)
        total_besoin = sum(besoins.values(), Decimal("0"))
        total_reserve = (
            MouvementStock.objects.filter(
                dossier=dossier,
                type_mouvement=MouvementStock.TypeMouvement.RESERVATION,
            ).aggregate(total=Sum("quantite"))["total"]
            or Decimal("0")
        )
        if total_besoin > 0 and total_reserve < total_besoin:
            ecartes.append(
                f"RG34 : besoins matiere de {total_besoin} pour seulement "
                f"{total_reserve} reserve(s) sur le dossier "
                f"{dossier.numero_dossier} — capacite non bloquee au magasin"
            )

    return ecartes


def reparer_devis(devis):
    """
    Repare un devis et son dossier, dans UNE SEULE transaction : si une
    reservation est refusee par RG11, rien n'est ecrit (pas de devis
    a moitie repare) et l'ecart est remonte a l'operateur.
    Retourne (rapport, erreur).
    """
    rapport = {}
    try:
        with transaction.atomic():
            if devis.produit_catalogue_id and devis.lignes_devis.count() == 0:
                # Aucune ligne a preservation : la voie normale est utilisable.
                devis.generer_lignes_devis()
                rapport["lignes_generees"] = True

            detail = devis.completer_detail_catalogue()
            rapport["detail"] = detail

            if devis.valide:
                if getattr(devis.commande, "dossier_fabrication", None) is None:
                    dossier = generer_dossier_fabrication(devis)
                    rapport["dossier_cree"] = dossier.numero_dossier
                else:
                    # Toujours rapporte, meme sans creation : les avertissements
                    # expliquent POURQUOI il reste un trou non rebouchable.
                    rapport["dossier"] = completer_dossier_fabrication(devis)
    except Exception as exc:
        # ValidationError (RG11 : disponibilite insuffisante) en tete, mais tout
        # echec d'ecriture doit remonter a l'operateur plutot que laisser un
        # devis a moitie repare — la transaction a deja rouleback.
        if isinstance(exc, ValidationError):
            return rapport, str(exc)
        return rapport, f"{type(exc).__name__}: {exc}"
    return rapport, None


def date_cloture_reconstruite(dossier):
    """
    Un dossier passe a TERMINE avant le correctif P2.2 n'a aucune date de
    cloture, ce qui bloque la facture definitive (RG13). La vraie date n'est
    pas recuperable : on la prend a la DERNIERE trace horodatee connue du
    dossier (fin d'etape, puis mouvement de stock, puis creation), pour ne
    jamais inventer une date posterieure aux evenements.
    Retourne (date, provenance).
    """
    candidates = []

    fin_etape = dossier.etapes.aggregate(total=Max("date_fin"))["total"]
    if fin_etape:
        candidates.append((fin_etape, "date de fin de la derniere etape"))

    dernier_mouvement = dossier.mouvements_stock.aggregate(
        total=Max("date_mouvement")
    )["total"]
    if dernier_mouvement:
        candidates.append((dernier_mouvement, "date du dernier mouvement de stock"))

    candidates.append((dossier.date_creation, "date de creation du dossier (minorante)"))
    return max(candidates, key=lambda c: c[0])


class Command(BaseCommand):
    help = (
        "Diagnostique et repare les devis historiques sans detail matiere/"
        "operation (RG39), sans etape de production (RG7) ou sans reservation "
        "(RG34). SANS --appliquer, la commande ne fait QUE lire."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--appliquer", action="store_true",
            help="Ecrire en base. Par defaut : diagnostic seul.",
        )
        parser.add_argument(
            "--devis", type=int, action="append", dest="devis_ids", metavar="ID",
            help="Limiter la reparation a un ou plusieurs identifiants de devis.",
        )
        parser.add_argument(
            "--inclure-fictifs", action="store_true",
            help="Traiter aussi les commandes fictives (est_fictif=True) generees "
                 "pour l'entrainement du modele d'estimation IA.",
        )
        parser.add_argument(
            "--reparer-clotures", action="store_true",
            help="Renseigner date_cloture des dossiers deja a TERMINE mais sans "
                 "date de cloture (RG12/RG13 — bloque la facture definitive).",
        )

    def handle(self, *args, **options):
        appliquer = options["appliquer"]

        devis_qs = (
            Devis.objects.select_related("commande", "produit_catalogue")
            .order_by("id")
        )
        if options["devis_ids"]:
            # Identifiants cites explicitement : pas d'exclusion des fictifs.
            devis_qs = devis_qs.filter(id__in=options["devis_ids"])
        elif not options["inclure_fictifs"]:
            devis_qs = devis_qs.exclude(commande__est_fictif=True)

        self.stdout.write(self.style.MIGRATE_HEADING(
            f"Analyse de {devis_qs.count()} devis "
            f"({'REPARATION' if appliquer else 'DIAGNOSTIC — aucune ecriture'})."
        ))

        ids_anormaux = 0
        ids_repare = 0
        ids_bloques = 0

        for devis in devis_qs:
            ecartes = analyser_devis(devis)
            if not ecartes:
                continue

            ids_anormaux += 1
            self.stdout.write("")
            self.stdout.write(self.style.WARNING(
                f"devis #{devis.id} — {devis.commande.numero} "
                f"[{devis.commande.statut}] valide={devis.valide} "
                f"produit={devis.produit_catalogue_id or 'hors catalogue'}"
            ))
            for ecart in ecartes:
                self.stdout.write(f"   - {ecart}")

            if not appliquer:
                continue

            rapport, erreur = reparer_devis(devis)
            if erreur is not None:
                ids_bloques += 1
                self.stdout.write(self.style.ERROR(
                    f"   REPARATION IMPOSSIBLE (tout est rouleback) : {erreur}"
                ))
                self.stdout.write(
                    "   => corrigez la donnee bloquante (stock disponible, "
                    "nomenclature/gamme du catalogue) puis relancez."
                )
                continue

            ids_repare += 1
            for ligne in decrire_rapport(rapport):
                self.stdout.write(self.style.SUCCESS(f"   + {ligne}"))

            restantes = analyser_devis(Devis.objects.get(pk=devis.id))
            for ecart in restantes:
                self.stdout.write(self.style.WARNING(f"   ! persiste : {ecart}"))

        self.stdout.write("")
        if options["reparer_clotures"]:
            ids_clotures = self.reparer_clotures(appliquer)
        else:
            orphelines = DossierFabrication.objects.filter(
                statut_production=DossierFabrication.Statut.TERMINE,
                date_cloture__isnull=True,
            ).count()
            ids_clotures = 0
            if orphelines:
                self.stdout.write(self.style.WARNING(
                    f"{orphelines} dossier(s) a TERMINE sans date de cloture "
                    f"(RG12/RG13 : facture definitive refusee). "
                    f"Utilisez --reparer-clotures pour les renseigner."
                ))

        self.stdout.write(self.style.MIGRATE_HEADING(
            f"Bilan : {ids_anormaux} devis anomalies, {ids_repare} repares, "
            f"{ids_bloques} bloques, {ids_clotures} clotures reparees."
        ))
        if not appliquer and ids_anormaux:
            self.stdout.write(
                "Aucune ecriture effectuee. Relancez avec --appliquer pour reparer."
            )

    # ------------------------------------------------------------------
    def reparer_clotures(self, appliquer):
        """Renseigne date_cloture des dossiers TERMINE sans date (RG12/RG13)."""
        dossiers = DossierFabrication.objects.filter(
            statut_production=DossierFabrication.Statut.TERMINE,
            date_cloture__isnull=True,
        ).order_by("numero_dossier")

        total = 0
        for dossier in dossiers:
            date, provenance = date_cloture_reconstruite(dossier)
            total += 1
            if not appliquer:
                self.stdout.write(self.style.WARNING(
                    f"dossier {dossier.numero_dossier} a TERMINE sans date de "
                    f"cloture — serait renseigne a {date} ({provenance})"
                ))
                continue
            dossier.date_cloture = date
            dossier.save(update_fields=["date_cloture"])
            self.stdout.write(self.style.SUCCESS(
                f"dossier {dossier.numero_dossier} : date_cloture = {date} "
                f"({provenance})"
            ))
        return total


def decrire_rapport(rapport):
    """Formate les lignes de resultats d'une reparation pour l'affichage."""
    lignes = []
    if rapport.get("lignes_generees"):
        lignes.append("lignes de devis regenerees depuis le catalogue (RG27)")
    detail = rapport.get("detail")
    if detail:
        if detail["lignes_traitees"]:
            lignes.append(
                f"detail RG39 : {detail['matieres_ajoutees']} ligne(s) matiere et "
                f"{detail['operations_ajoutees']} ligne(s) operation recopiees sur "
                f"{detail['lignes_traitees']} ligne(s) de devis"
            )
            if detail.get("tetes_realinees"):
                lignes.append(
                    f"{detail['tetes_realinees']} tete(s) de ligne realignee(s) sur la "
                    f"somme du detail"
                )
            if detail.get("prix_revient") is not None:
                lignes.append(f"prix_revient du devis : {detail['prix_revient']} Ar")
        if detail.get("composants_vides"):
            lignes.append(
                "composant(s) du catalogue sans nomenclature ni gamme : "
                + ", ".join(detail["composants_vides"])
                + " — DONNEE MAITRE A SAISIR, aucune reparation mecanique possible"
            )
    if rapport.get("dossier_cree"):
        lignes.append(f"dossier de fabrication cree : {rapport['dossier_cree']} (RG4/RG5)")
    dossier = rapport.get("dossier")
    if dossier:
        numero = (
            dossier["dossier"].numero_dossier if dossier.get("dossier") else "sans dossier"
        )
        if dossier["etapes_creees"] or dossier["reservations_creees"]:
            lignes.append(
                f"dossier {numero} : {dossier['etapes_creees']} etape(s) creee(s) (RG7), "
                f"{dossier['reservations_creees']} reservation(s) creee(s) (RG34)"
            )
        else:
            lignes.append(f"dossier {numero} : rien a completer (deja a jour)")
        for avertissement in dossier["avertissements"]:
            lignes.append(f"attention : {avertissement}")
    if not lignes:
        lignes.append("rien a completer mecaniquement")
    return lignes
