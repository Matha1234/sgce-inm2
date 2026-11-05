from django.db import transaction
from django.http import FileResponse, Http404
from rest_framework import generics
from rest_framework.permissions import IsAuthenticated
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser

from apps.commandes.models import Commande
from apps.utilisateurs.permissions import IsAgentSDO

from .models import EncaissementFacture, Facture
from .serializers import (
    EncaissementSerializer,
    FacturePaiementSerializer,
    FactureSerializer,
)


class FactureListCreateView(generics.ListCreateAPIView):
    """
    Liste et creation des factures - reservees a l'Agent SDO (et l'Admin),
    en l'absence pour l'instant d'un role dedie Comptable/Financier.
    A la creation d'une facture definitive, la commande associee passe
    automatiquement au statut LIVREE.

    Correction P1 : facture et statut de la commande places dans une seule
    transaction, et passage au statut via save() (et non queryset.update(),
    qui ne declenchait ni pre_save ni post_save) afin que la notification
    automatique RG18 soit bien emise.
    """

    queryset = Facture.objects.select_related("dossier", "dossier__commande").all()
    serializer_class = FactureSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAgentSDO()]
        return [IsAuthenticated()]

    def perform_create(self, serializer):
        with transaction.atomic():
            facture = serializer.save(emise_par=self.request.user)
            if facture.type_facture == Facture.TypeFacture.DEFINITIVE:
                commande = facture.dossier.commande
                commande.statut = Commande.Statut.LIVREE
                commande.save(update_fields=["statut"])


class FactureDetailView(generics.RetrieveUpdateAPIView):
    """
    Consultation d'une facture. Une facture emise n'est pas modifiable : son
    montant, son dossier et son type restent acquis (piece comptable).

    P2 : seule l'exception du statut de paiement est ouverte en ecriture
    (PATCH {"statut_paiement": "PAYEE"}), reservee a l'Agent SDO et a l'Admin —
    jusqu'ici le champ etait invisible et aucune vue ne le modifiait, donc aucun
    encaissement ne pouvait etre constate.

    Module 9 : le PATCH accepte en plus les elements facultatifs de
    constatation (date, reference, mode, motif, justificatif multipart) ;
    toute evolution est journalisee par le service unique.
    """

    queryset = Facture.objects.select_related("dossier", "dossier__commande").all()
    serializer_class = FactureSerializer
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get_permissions(self):
        if self.request.method in {"PUT", "PATCH"}:
            return [IsAgentSDO()]
        return [IsAuthenticated()]

    def get_serializer_class(self):
        if self.request.method in {"PUT", "PATCH"}:
            return FacturePaiementSerializer
        return FactureSerializer


class EncaissementListView(generics.ListAPIView):
    """
    Historique des constatations d'encaissement d'une facture (module 9, §4).
    Lecture ouverte a tout utilisateur authentifie autorise a consulter les
    factures (aucun droit nouveau, §9) ; le contenu des justificatifs reste
    reserve a IsAgentSDO via l'endpoint de telechargement.
    """

    permission_classes = [IsAuthenticated]
    serializer_class = EncaissementSerializer

    def get_queryset(self):
        return (
            EncaissementFacture.objects.filter(facture_id=self.kwargs["facture_pk"])
            .select_related("facture", "enregistre_par")
            .order_by("-date_enregistrement")
        )


class JustificatifEncaissementView(generics.RetrieveAPIView):
    """
    Telechargement authentifie d'un justificatif (module 9, §7 : « ne rends
    pas un justificatif public par defaut »). Les fichiers sont stockes hors
    de portee publique nginx (MEDIA_ROOT/prive) et servis uniquement ici,
    aux roles habilites sur la facturation (Agent SDO / Admin, §9).
    """

    permission_classes = [IsAgentSDO]
    serializer_class = EncaissementSerializer  # non utilise ; requiert un serializer

    def get_queryset(self):
        # L'ecriture doit appartenir a la facture de l'URL : pas de
        # telechargement croise par simple substitution de pk (§9).
        return EncaissementFacture.objects.filter(facture_id=self.kwargs["facture_pk"])

    def retrieve(self, request, *args, **kwargs):
        ecriture = self.get_object()
        if not ecriture.justificatif:
            raise Http404("Aucun justificatif pour cette constatation.")
        return FileResponse(
            ecriture.justificatif.open("rb"),
            as_attachment=True,
            filename=ecriture.justificatif.name.rsplit("/", 1)[-1],
        )