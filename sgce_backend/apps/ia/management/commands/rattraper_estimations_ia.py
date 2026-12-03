"""
Rattrapage des estimations IA manquantes sur les devis existants.

Depuis la correction, la creation d'un devis enregistre systematiquement une
estimation IA :

- devis catalogue : le calcul deterministe (prix_revient / duree_production)
  est enregistre avec la methode CATALOGUE ;
- devis hors catalogue : prediction XGBoost ou heuristique (RG20).

Cette commande complete l'historique sans jamais modifier une estimation
deja presente : elle est donc idempotente et peut etre relancee sans risque.

Par defaut elle ne fait que LIRE (diagnostic). Utiliser --appliquer pour
ecrire en base.
"""

from django.core.management.base import BaseCommand
from django.db import transaction

from apps.commandes.models import Devis
from apps.ia.ml.estimation_service import enregistrer_estimation_devis


class Command(BaseCommand):
    help = (
        "Cree les estimations IA manquantes des devis existants. "
        "SANS --appliquer, la commande ne fait QUE lire."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--appliquer",
            action="store_true",
            help="Ecrire en base. Par defaut : diagnostic seul.",
        )
        parser.add_argument(
            "--devis",
            type=int,
            action="append",
            dest="devis_ids",
            metavar="ID",
            help="Limiter le rattrapage a un ou plusieurs identifiants de devis.",
        )
        parser.add_argument(
            "--inclure-fictifs",
            action="store_true",
            help=(
                "Traiter aussi les commandes fictives (est_fictif=True) "
                "generees pour l'entrainement du modele d'estimation IA."
            ),
        )

    def handle(self, *args, **options):
        appliquer = options["appliquer"]

        devis_qs = (
            Devis.objects.select_related("commande", "produit_catalogue")
            .filter(estimation_ia__isnull=True)
            .order_by("id")
        )
        if options["devis_ids"]:
            devis_qs = devis_qs.filter(id__in=options["devis_ids"])
        elif not options["inclure_fictifs"]:
            devis_qs = devis_qs.exclude(commande__est_fictif=True)

        total = devis_qs.count()
        self.stdout.write(
            self.style.MIGRATE_HEADING(
                f"{total} devis sans estimation IA "
                f"({'RATTRAPAGE' if appliquer else 'DIAGNOSTIC - aucune ecriture'})."
            )
        )

        crees = 0
        ignores = 0
        for devis in devis_qs.iterator():
            libelle = f"devis #{devis.id} - {devis.commande.numero}"
            source = (
                "catalogue" if devis.produit_catalogue_id else "hors catalogue"
            )

            if devis.produit_catalogue_id and devis.prix_revient is None:
                ignores += 1
                self.stdout.write(
                    self.style.WARNING(
                        f"   ! {libelle} : prix_revient absent, ignore "
                        f"(corrigez le chiffrage du devis puis relancez)"
                    )
                )
                continue

            if not appliquer:
                self.stdout.write(f"   + {libelle} : estimation a creer ({source})")
                continue

            try:
                with transaction.atomic():
                    estimation = enregistrer_estimation_devis(devis)
            except Exception as exc:  # noqa: BLE001 - un devis ne bloque pas les autres
                ignores += 1
                self.stdout.write(
                    self.style.ERROR(
                        f"   ! {libelle} : echec {type(exc).__name__}: {exc}"
                    )
                )
                continue

            if estimation is None:
                ignores += 1
                self.stdout.write(
                    self.style.WARNING(
                        f"   ! {libelle} : estimation non creee "
                        f"(donnees de chiffrage incompletes)"
                    )
                )
                continue

            crees += 1
            self.stdout.write(
                self.style.SUCCESS(
                    f"   + {libelle} : estimation #{estimation.id} "
                    f"({estimation.methode})"
                )
            )

        self.stdout.write("")
        self.stdout.write(
            self.style.MIGRATE_HEADING(
                f"Bilan : {total} devis sans estimation, {crees} creee(s), "
                f"{ignores} ignore(s)."
            )
        )
        if not appliquer and total:
            self.stdout.write(
                "   Aucune ecriture effectuee. Relancez avec --appliquer."
            )
