from django.urls import path

from .views import (
    ControleAnalyseView,
    ControleCloturerView,
    ControleCalculView,
    ControleCorrigerView,
    ControlePrixRevientDetailView,
    ControlePrixRevientListCreateView,
    TableauBordRentabiliteView,
)

urlpatterns = [
    path("controles/", ControlePrixRevientListCreateView.as_view(), name="controles-list"),
    path("controles/tableau-bord/", TableauBordRentabiliteView.as_view(), name="controles-tableau-bord"),
    # Module 8 (§5/§8) : analyse sans écriture d'un dossier (doit rester avant
    # le routage par <int:pk>, « analyse » n'étant pas un identifiant numérique).
    path("controles/analyse/", ControleAnalyseView.as_view(), name="controles-analyse"),
    path("controles/<int:pk>/", ControlePrixRevientDetailView.as_view(), name="controles-detail"),
    # Module 8 : actions d'autorité sur une fiche — calculer/recalculer (§3/§4),
    # corriger de façon justifiée (§7), clôturer sous conditions de fiabilité (§8).
    path("controles/<int:pk>/calculer/", ControleCalculView.as_view(), name="controles-calculer"),
    path("controles/<int:pk>/corriger/", ControleCorrigerView.as_view(), name="controles-corriger"),
    path("controles/<int:pk>/cloturer/", ControleCloturerView.as_view(), name="controles-cloturer"),
]
