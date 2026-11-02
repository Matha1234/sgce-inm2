from django.db import transaction
from rest_framework import generics
from rest_framework.permissions import IsAuthenticated

from apps.commandes.models import Commande
from apps.utilisateurs.permissions import IsAgentSDO

from .models import Facture
from .serializers import FacturePaiementSerializer, FactureSerializer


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
    """

    queryset = Facture.objects.select_related("dossier", "dossier__commande").all()
    serializer_class = FactureSerializer
    permission_classes = [IsAuthenticated]

    def get_permissions(self):
        if self.request.method in {"PUT", "PATCH"}:
            return [IsAgentSDO()]
        return [IsAuthenticated()]

    def get_serializer_class(self):
        if self.request.method in {"PUT", "PATCH"}:
            return FacturePaiementSerializer
        return FactureSerializer