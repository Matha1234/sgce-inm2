from django.urls import path

from .views import (
    EncaissementListView,
    FactureDetailView,
    FactureListCreateView,
    JustificatifEncaissementView,
)

urlpatterns = [
    path("factures/", FactureListCreateView.as_view(), name="factures-list"),
    path("factures/<int:pk>/", FactureDetailView.as_view(), name="factures-detail"),
    # Module 9 : historique des encaissements + telechargement protege des
    # justificatifs (les deux chemins <int:facture_pk> evitent tout conflit
    # avec <int:pk> de la fiche facture).
    path(
        "factures/<int:facture_pk>/encaissements/",
        EncaissementListView.as_view(),
        name="factures-encaissements",
    ),
    path(
        "factures/<int:facture_pk>/encaissements/<int:pk>/justificatif/",
        JustificatifEncaissementView.as_view(),
        name="factures-encaissement-justificatif",
    ),
]