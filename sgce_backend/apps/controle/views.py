from django.db.models import Avg
from rest_framework import generics
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.utilisateurs.permissions import IsChefAtelier, IsRole

from .models import ControlePrixRevient
from .serializers import ControlePrixRevientSerializer, TableauBordRentabiliteSerializer

# Consultation des contrôles : Agent SDO (clôture / suivi), Chef d'atelier, Admin.
# Création : Chef d'atelier (+ Admin) uniquement (PR-08).
IsConsultControle = IsRole.for_roles("ADMIN", "AGENT_SDO", "CHEF_ATELIER")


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
        ).all()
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
        serializer.save(controle_par=self.request.user)


class ControlePrixRevientDetailView(generics.RetrieveAPIView):
    """Consultation d'une fiche de contrôle du prix de revient. Non modifiable après création."""

    serializer_class = ControlePrixRevientSerializer
    permission_classes = [IsConsultControle]

    def get_queryset(self):
        return ControlePrixRevient.objects.select_related(
            "dossier", "dossier__atelier", "dossier__commande",
            "dossier__commande__devis", "composant", "ligne_devis",
        ).all()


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