from django.db.models import Avg
from rest_framework import generics
from rest_framework.exceptions import PermissionDenied
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.commandes.serializers import atelier_accessible_pour_ecriture
from apps.utilisateurs.permissions import IsChefAtelier, IsRole

from . import services
from .models import ControlePrixRevient
from .serializers import ControlePrixRevientSerializer, TableauBordRentabiliteSerializer

# Consultation des contrôles : Agent SDO (clôture / suivi), Chef d'atelier, Admin.
# Création : Chef d'atelier (+ Admin) uniquement (PR-08).
IsConsultControle = IsRole.for_roles("ADMIN", "AGENT_SDO", "CHEF_ATELIER")
# Module 8 : calculer / recalculer, corriger et clôturer sont des actes
# d'autorité réservés au Chef d'atelier (et à l'Admin), comme la création
# (PR-08). Aucun droit nouveau n'est accordé à l'Agent SDO ni au Magasinier.
IsEcritureControle = IsChefAtelier


def _serializer_detail(controle, request):
    """Re-sérialise la fiche avec le diagnostic d'analyse (contexte dédié)."""
    return ControlePrixRevientSerializer(
        controle, context={"request": request, "avec_analyse": True}
    )


def _verifier_atelier_ecriture(request, controle):
    """
    RG17 : un Chef d'atelier n'écrit que sur les dossiers de ses ateliers.

    Le contrôle de rôle (IsEcritureControle) ne suffit pas : sans ce verrou,
    un Chef pouvait créer une fiche, la recalculer, la corriger ou la clôturer
    sur un dossier d'un autre atelier en changeant simplement l'identifiant
    dans la requête. La lecture reste volontairement large (contrat documenté :
    tout Chef voit les contrôles SPA et SPB) ; seules les écritures sont
    restreintes. Les autres rôles habilités (Admin) ne sont pas filtrés.
    """
    dossier = getattr(controle, "dossier", None)
    if not atelier_accessible_pour_ecriture(request, dossier):
        raise PermissionDenied(
            "Vous ne pouvez modifier que les contrôles des dossiers de votre "
            "atelier (RG17)."
        )


class ControlePrixRevientListCreateView(generics.ListCreateAPIView):
    """
    GET  /api/controles/            -> liste des fiches de contrôle
    GET  /api/controles/?dossier=ID -> fiche(s) d'un dossier donné
    POST /api/controles/            -> création, réservée au Chef d'atelier (et à l'Admin) (PR-08)
    """

    serializer_class = ControlePrixRevientSerializer

    def get_queryset(self):
        queryset = ControlePrixRevient.objects.select_related(
            "dossier", "dossier__atelier", "dossier__commande",
            "dossier__commande__devis", "composant", "ligne_devis",
        ).prefetch_related("corrections__auteur").all()
        dossier_id = self.request.query_params.get("dossier")
        if dossier_id:
            queryset = queryset.filter(dossier_id=dossier_id)
        # Tout Chef d'atelier voit les contrôles SPA et SPB.
        return queryset

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsChefAtelier()]
        return [IsConsultControle()]

    def perform_create(self, serializer):
        dossier = serializer.validated_data.get("dossier")
        if not atelier_accessible_pour_ecriture(self.request, dossier):
            raise PermissionDenied(
                "Vous ne pouvez créer un contrôle que pour un dossier de votre "
                "atelier (RG17)."
            )
        serializer.save(controle_par=self.request.user)


class ControlePrixRevientDetailView(generics.RetrieveAPIView):
    """Consultation d'une fiche de contrôle du prix de revient. Non modifiable après création.

    La correction d'un coût réel ne passe PAS par un PUT/PATCH ici (aucun champ
    d'audit ni de motif ne serait exige) : elle emprunte l'endpoint dédié
    /controles/<id>/corriger/ (module 8, §7), qui impose motif, auteur et date
    côté backend et journalise l'historique.
    """

    serializer_class = ControlePrixRevientSerializer
    permission_classes = [IsConsultControle]

    def get_queryset(self):
        return ControlePrixRevient.objects.select_related(
            "dossier", "dossier__atelier", "dossier__commande",
            "dossier__commande__devis", "composant", "ligne_devis",
        ).prefetch_related("corrections__auteur", "cloture_par").all()

    def get_serializer_context(self):
        # La fiche détaillée porte son diagnostic d'analyse (écarts, sources,
        # bloquants) ; la liste l'omet pour rester légère.
        return {"request": self.request, "avec_analyse": True}


class TableauBordRentabiliteView(APIView):
    """
    GET /api/controles/tableau-bord/
    Indicateurs synthétiques de rentabilité pour la Direction (EF-7.1, PR-10).

    Correction P1 : la vue était réservée à l'Admin ([IsAdmin]) alors que le
    tableau de bord du frontend demande cet indicateur pour ADMIN *et*
    AGENT_SDO ; la réponse 403 était avalée par un .catch() et l'onglet
    « Rentabilité » restait définitivement vide pour l'Agent SDO. On applique
    désormais la même règle de lecture que GET /api/controles/
    (IsConsultControle : Admin, Agent SDO, Chef d'atelier).
    """

    permission_classes = [IsConsultControle]

    def get(self, request):
        queryset = ControlePrixRevient.objects.all()
        agregats = queryset.aggregate(marge_moyenne=Avg("marge_reelle_pourcentage"))

        donnees = {
            "nombre_controles": queryset.count(),
            "nombre_sous_marge": queryset.filter(
                resultat=ControlePrixRevient.Resultat.SOUS_MARGE
            ).count(),
            "nombre_dans_la_norme": queryset.filter(
                resultat=ControlePrixRevient.Resultat.DANS_LA_NORME
            ).count(),
            "nombre_sur_marge": queryset.filter(
                resultat=ControlePrixRevient.Resultat.SUR_MARGE
            ).count(),
            "nombre_ecarts_significatifs": queryset.filter(ecart_significatif=True).count(),
            "marge_moyenne_pourcentage": agregats["marge_moyenne"] or 0,
        }
        serializer = TableauBordRentabiliteSerializer(donnees)
        return Response(serializer.data)


class _FicheControleActionView(generics.GenericAPIView):
    """
    Base des actes d'autorité sur une fiche (calculer / corriger / clôturer) :
    même queryset, mêmes droits (Chef d'atelier ou Admin, PR-08). La logique
    métier vit dans apps.controle.services, pas ici.
    """

    permission_classes = [IsEcritureControle]
    serializer_class = ControlePrixRevientSerializer

    def get_queryset(self):
        return ControlePrixRevient.objects.select_related(
            "dossier", "dossier__atelier", "dossier__commande",
            "dossier__commande__devis", "composant", "ligne_devis",
        )

    def get_object(self):
        # RG17 : le rôle ouvre le droit d'écrire, l'atelier du dossier le borne.
        controle = super().get_object()
        _verifier_atelier_ecriture(self.request, controle)
        return controle


class ControleCalculView(_FicheControleActionView):
    """
    POST /api/controles/<pk>/calculer/ — (re)calcule les coûts réels depuis les
    sources (matières consommées + exécutions validées) et les enregistre
    (module 8, §3/§4/§6). Refusé si la fiche est clôturée (§8).
    """

    def post(self, request, pk):
        controle = self.get_object()
        services.appliquer_calculs_automatiques(controle)
        controle.refresh_from_db()
        return Response(_serializer_detail(controle, request).data)


class ControleCorrigerView(_FicheControleActionView):
    """
    POST /api/controles/<pk>/corriger/ — correction manuelle justifiée et
    auditée d'un coût réel (module 8, §7). Corps : {champ, valeur, motif}.
    L'auteur et la date sont posés côté serveur ; la valeur automatique est
    conservée et journalisée ; aucune source (stock/production) n'est touchée.
    """

    def post(self, request, pk):
        controle = self.get_object()
        services.corriger_controle(
            controle,
            champ=request.data.get("champ"),
            valeur=request.data.get("valeur"),
            motif=request.data.get("motif"),
            utilisateur=request.user,
        )
        controle.refresh_from_db()
        return Response(_serializer_detail(controle, request).data)


class ControleCloturerView(_FicheControleActionView):
    """
    POST /api/controles/<pk>/cloturer/ — clôture du contrôle (module 8, §8),
    bloquée si les données réelles obligatoires sont manquantes ou incohérentes.
    Une fois clôturée, la fiche est protégée (ni recalcul ni correction).
    """

    def post(self, request, pk):
        controle = self.get_object()
        services.cloturer_controle(controle, utilisateur=request.user)
        controle.refresh_from_db()
        return Response(_serializer_detail(controle, request).data)


class ControleAnalyseView(APIView):
    """
    GET /api/controles/analyse/?dossier=<id>[&composant=<id>]
    Comparaison réel/prévisionnel et diagnostic de fiabilité d'un dossier,
    calculés à la volée sans écrire (module 8, §5/§8). En consultation comme la
    liste des contrôles (Agent SDO, Chef d'atelier, Admin).

    Sans `composant`, l'analyse est globale (matière imputable au dossier) ;
    avec, la production seule est imputable au composant et la matière réelle
    est exposée nullaire avec l'avertissement correspondant (§13).
    """

    permission_classes = [IsConsultControle]

    def get(self, request):
        from apps.commandes.models import DossierFabrication
        from django.core.exceptions import ValidationError as DjangoValidationError

        dossier_id = request.query_params.get("dossier")
        if not dossier_id:
            raise DjangoValidationError({"dossier": "Paramètre dossier obligatoire."})
        dossier = DossierFabrication.objects.filter(pk=dossier_id).first()
        if dossier is None:
            from rest_framework.exceptions import NotFound
            raise NotFound("Dossier introuvable.")
        composant_id = request.query_params.get("composant")
        return Response(
            services.analyser_prix_revient(
                dossier, composant_id=int(composant_id) if composant_id else None
            )
        )