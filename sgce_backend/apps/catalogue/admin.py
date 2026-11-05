from django.contrib import admin

from .models import (
    Composant,
    FamilleProduit,
    LigneMatierePremiere,
    LigneOperation,
    PosteDeCharge,
    Produit,
)
from .services import historiser, relever_valeurs


class HistoriseValeursAdmin:
    """
    Journalise les valeurs suivies modifiees depuis l'admin Django.

    Sans ce crochet, une modification de cout faite dans /admin/ echapperait au
    historique du module 3, alors que le meme changement passe par la meme
    regle via l'API. L'admin n'a pas de champ « justification » : l'entree est
    donc enregistree sans motif, l'auteur et la date restant fiables.
    """

    def save_model(self, request, obj, form, change):
        avant = relever_valeurs(obj) if change else None
        super().save_model(request, obj, form, change)
        historiser(obj, avant, request.user)


class ComposantInline(admin.TabularInline):
    model = Composant
    extra = 1


@admin.register(FamilleProduit)
class FamilleProduitAdmin(admin.ModelAdmin):
    list_display = ["nom", "structure_type"]


@admin.register(Produit)
class ProduitAdmin(HistoriseValeursAdmin, admin.ModelAdmin):
    list_display = ["nom", "famille", "actif"]
    list_filter = ["famille", "actif"]
    inlines = [ComposantInline]


class LigneMatierePremiereInline(admin.TabularInline):
    model = LigneMatierePremiere
    extra = 1


class LigneOperationInline(admin.TabularInline):
    model = LigneOperation
    extra = 1


@admin.register(Composant)
class ComposantAdmin(admin.ModelAdmin):
    list_display = ["produit", "ordre", "designation"]
    list_filter = ["produit"]
    inlines = [LigneMatierePremiereInline, LigneOperationInline]


@admin.register(PosteDeCharge)
class PosteDeChargeAdmin(HistoriseValeursAdmin, admin.ModelAdmin):
    list_display = ["nom", "type_poste", "cout_horaire"]
    list_filter = ["type_poste"]
