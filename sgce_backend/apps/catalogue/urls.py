from django.urls import path

from .views import (
    ComposantDetailView,
    ComposantListCreateView,
    ComposantsAReviserView,
    EstimerPrixRevientCatalogueView,
    FamilleProduitDetailView,
    FamilleProduitListCreateView,
    HistoriqueValeursCatalogueView,
    LigneMatierePremiereDetailView,
    LigneMatierePremiereListCreateView,
    LigneOperationDetailView,
    LigneOperationListCreateView,
    OperationsDisponiblesView,
    PosteDeChargeDetailView,
    PosteDeChargeListCreateView,
    ProduitDetailView,
    ProduitListCreateView,
)

urlpatterns = [
    path("catalogue/familles/", FamilleProduitListCreateView.as_view(), name="famille-produit-list"),
    path("catalogue/familles/<int:pk>/", FamilleProduitDetailView.as_view(), name="famille-produit-detail"),

    path("catalogue/produits/", ProduitListCreateView.as_view(), name="produit-list"),
    path("catalogue/produits/<int:pk>/", ProduitDetailView.as_view(), name="produit-detail"),

    path("catalogue/composants/", ComposantListCreateView.as_view(), name="composant-list"),
    path("catalogue/composants/<int:pk>/", ComposantDetailView.as_view(), name="composant-detail"),

    path("catalogue/postes-de-charge/", PosteDeChargeListCreateView.as_view(), name="poste-charge-list"),
    path("catalogue/postes-de-charge/<int:pk>/", PosteDeChargeDetailView.as_view(), name="poste-charge-detail"),

    path("catalogue/lignes-matiere/", LigneMatierePremiereListCreateView.as_view(), name="ligne-matiere-list"),
    path("catalogue/lignes-matiere/<int:pk>/", LigneMatierePremiereDetailView.as_view(), name="ligne-matiere-detail"),

    path("catalogue/lignes-operation/", LigneOperationListCreateView.as_view(), name="ligne-operation-list"),
    path("catalogue/lignes-operation/<int:pk>/", LigneOperationDetailView.as_view(), name="ligne-operation-detail"),

    # Sélection des opérations existantes dans le formulaire de composant
    # (pas un nouveau référentiel : agrégation des LigneOperation).
    path("catalogue/operations/", OperationsDisponiblesView.as_view(), name="catalogue-operations"),

    path("catalogue/estimer/", EstimerPrixRevientCatalogueView.as_view(), name="catalogue-estimer"),

    # Module 3 : historique en lecture seule des prix et couts du catalogue.
    path("catalogue/historique/", HistoriqueValeursCatalogueView.as_view(), name="catalogue-historique"),

    path("catalogue/composants-a-reviser/", ComposantsAReviserView.as_view(), name="catalogue-composants-a-reviser"),
]
