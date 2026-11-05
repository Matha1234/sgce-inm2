from django.contrib import admin

from apps.catalogue.services import historiser, relever_valeurs

from .models import (
    Article,
    Atelier,
    Commande,
    Devis,
    DossierFabrication,
    EtapeProduction,
    LigneDevis,
    MouvementStock,
    OrganismeClient,
)


class LigneDevisInline(admin.TabularInline):
    model = LigneDevis
    extra = 0
    readonly_fields = ["composant", "cout_matiere_estime", "cout_operation_estime", "part_fixe_amortie", "part_variable"]
    can_delete = False


class DevisAdmin(admin.ModelAdmin):
    list_display = ["commande", "produit_catalogue", "prix_revient", "prix_vente", "valide"]
    list_filter = ["valide", "pluriannuel"]
    inlines = [LigneDevisInline]


class ArticleAdmin(admin.ModelAdmin):
    """
    Module 3 : le cout unitaire d'un article alimente le moteur de calcul du
    catalogue (RG27). Modifie depuis l'admin, il est journalise comme via
    l'API — sinon l'historique serait incomplet sans que rien ne le signale.
    """

    list_display = ["designation", "unite", "cout_unitaire", "quantite_stock"]

    def save_model(self, request, obj, form, change):
        avant = relever_valeurs(obj) if change else None
        super().save_model(request, obj, form, change)
        historiser(obj, avant, request.user)


admin.site.register(OrganismeClient)
admin.site.register(Commande)
admin.site.register(Devis, DevisAdmin)
admin.site.register(LigneDevis)
admin.site.register(Atelier)
admin.site.register(DossierFabrication)
admin.site.register(EtapeProduction)
admin.site.register(Article, ArticleAdmin)
admin.site.register(MouvementStock)