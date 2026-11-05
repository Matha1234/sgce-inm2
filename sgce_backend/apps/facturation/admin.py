from django.contrib import admin

from .models import EncaissementFacture, Facture

admin.site.register(Facture)


@admin.register(EncaissementFacture)
class EncaissementFactureAdmin(admin.ModelAdmin):
    """
    Historique en lecture seule (module 9, §4) : les ecritures d'encaissement
    ne se corrigent ni ne s'effacent cote admin — le modele le refuse
    egalement en base (save()/delete()).
    """

    list_display = (
        "facture", "ancien_statut", "nouveau_statut",
        "montant_constate", "date_paiement", "enregistre_par", "date_enregistrement",
    )
    list_filter = ("nouveau_statut", "mode_paiement")
    search_fields = ("facture__numero_facture", "reference")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False
