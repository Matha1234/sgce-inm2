from django.urls import path

from .views import (
    ArticleDetailView,
    ArticleListCreateView,
    AtelierListView,
    ClientDetailView,
    ClientListCreateView,
    ClientSimilarairesView,
    CommandeDetailView,
    CommandeAnnulerView,
    CommandeListCreateView,
    DevisDetailView,
    DevisListCreateView,
    DossierFabricationDetailView,
    DossierFabricationListCreateView,
    EtapeProductionDetailView,
    EtapeProductionListCreateView,
    ExecutionOperationActionView,
    ExecutionOperationDetailView,
    ExecutionOperationListCreateView,
    LigneMatiereDevisDetailView,
    LigneMatiereDevisListCreateView,
    LigneOperationDevisDetailView,
    LigneOperationDevisListCreateView,
    MouvementStockListCreateView,
    OptionDevisDetailView,
    OptionDevisListCreateView,
    OrganismeClientDetailView,
    OrganismeClientListCreateView,
    OrganismeClientSimilarairesView,
)

urlpatterns = [
    path("organismes/", OrganismeClientListCreateView.as_view(), name="organismes-list"),
    # Module 11 (§7) : suggestions par nom, non bloquantes. Declaree avant la
    # route <int:pk> pour rester sans equivoque sur le préfixe.
    path("organismes/similaires/", OrganismeClientSimilarairesView.as_view(), name="organismes-similaires"),
    path("organismes/<int:pk>/", OrganismeClientDetailView.as_view(), name="organismes-detail"),

    # Module 12 : deuxieme niveau du referentiel, les clients rattaches a un
    # organisme. Routes declarees avant <int:pk> pour lever toute equivoque.
    path("clients/", ClientListCreateView.as_view(), name="clients-list"),
    path("clients/similaires/", ClientSimilarairesView.as_view(), name="clients-similaires"),
    path("clients/<int:pk>/", ClientDetailView.as_view(), name="clients-detail"),

    path("commandes/", CommandeListCreateView.as_view(), name="commandes-list"),
    path("commandes/<int:pk>/", CommandeDetailView.as_view(), name="commandes-detail"),
    path("commandes/<int:pk>/annuler/", CommandeAnnulerView.as_view(), name="commandes-annuler"),

    # Liste + création devis (Sprint A)
    path("devis/", DevisListCreateView.as_view(), name="devis-list-create"),
    path("devis/<int:pk>/", DevisDetailView.as_view(), name="devis-detail"),

    path("ateliers/", AtelierListView.as_view(), name="ateliers-list"),

    path("dossiers/", DossierFabricationListCreateView.as_view(), name="dossiers-list"),
    path("dossiers/<int:pk>/", DossierFabricationDetailView.as_view(), name="dossiers-detail"),

    path("etapes/", EtapeProductionListCreateView.as_view(), name="etapes-list"),
    path("etapes/<int:pk>/", EtapeProductionDetailView.as_view(), name="etapes-detail"),

    path("articles/", ArticleListCreateView.as_view(), name="articles-list"),
    path("articles/<int:pk>/", ArticleDetailView.as_view(), name="articles-detail"),

    path("mouvements/", MouvementStockListCreateView.as_view(), name="mouvements-list"),

    path("options-devis/", OptionDevisListCreateView.as_view(), name="options-devis-list"),
    path("options-devis/<int:pk>/", OptionDevisDetailView.as_view(), name="options-devis-detail"),

    path("lignes-matiere-devis/", LigneMatiereDevisListCreateView.as_view(), name="lignes-matiere-devis-list"),
    path("lignes-matiere-devis/<int:pk>/", LigneMatiereDevisDetailView.as_view(), name="lignes-matiere-devis-detail"),

    path("lignes-operation-devis/", LigneOperationDevisListCreateView.as_view(), name="lignes-operation-devis-list"),
    path("lignes-operation-devis/<int:pk>/", LigneOperationDevisDetailView.as_view(), name="lignes-operation-devis-detail"),

    path("executions-operation/", ExecutionOperationListCreateView.as_view(), name="executions-operation-list"),
    path("executions-operation/<int:pk>/", ExecutionOperationDetailView.as_view(), name="executions-operation-detail"),
    # Module 7 (B, E) : actions reelles demarrer / terminer / valider, gardees
    # cote backend et verrouillees en transaction (voir ExecutionOperationActionView).
    path(
        "executions-operation/<int:pk>/<str:action>/",
        ExecutionOperationActionView.as_view(),
        name="executions-operation-action",
    ),
]