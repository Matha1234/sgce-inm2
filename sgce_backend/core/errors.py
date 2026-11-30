"""
Traduction des erreurs métier en réponses HTTP normalisées.

Le GCFCR place ses règles de gestion dans les modèles (RG16, RG23, RG24, RG27,
RG36...) : elles s'expriment donc par ``django.core.exceptions.ValidationError``
levées depuis ``full_clean()`` ou ``save()``. Or le gestionnaire par défaut de
DRF ne convertit que ses propres exceptions : un ``ValidationError`` django
remontait jusqu'ici comme une exception non interceptée, et l'API répondait
**500** là où le client attend un **400** avec le motif chiffré (bande de prix,
nomenclature insuffisante, prorata impossible).

Ce module comble uniquement ce manque : il convertit l'exception, laisse les
clés de champ au premier niveau (``{"composant": [...]}``) pour que les écrans
``premierMessageErreur()`` restent lisibles, puis délègue sans rien changer tout
le reste au gestionnaire natif de DRF. Aucune logique métier n'y vit.
"""

from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework.exceptions import ValidationError as DRFValidationError
from rest_framework.views import exception_handler as exception_handler_drf


def _details_from_django_validation_error(exc):
    """
    ``message_dict`` s'il existe (erreurs rattachées à des champs), sinon la
    liste simple des messages : DRF rend alors un tableau au premier niveau.
    """
    message_dict = getattr(exc, "message_dict", None)
    if message_dict is not None:
        return dict(message_dict)
    return list(getattr(exc, "messages", None) or [str(exc)])


def exception_handler(exc, context):
    """Gestionnaire d'exceptions global enregistré dans ``REST_FRAMEWORK``."""
    if isinstance(exc, DjangoValidationError):
        exc = DRFValidationError(
            detail=_details_from_django_validation_error(exc),
            code="invalid",
        )

    return exception_handler_drf(exc, context)
