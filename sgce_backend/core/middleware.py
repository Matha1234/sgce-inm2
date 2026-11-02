"""Middlewares transverses du projet."""

import logging

from django.utils import timezone

logger = logging.getLogger(__name__)

# Fréquence minimale de mise à jour de la dernière activité : évite une
# écriture en base à chaque requête tout en gardant l'indicateur fiable.
INTERVALLE_MISE_A_JOUR = 60  # secondes


class PresenceMiddleware:
    """
    Enregistre la dernière activité des utilisateurs authentifiés.

    L'information alimente ``Utilisateur.est_en_ligne`` (point vert de
    présence affiché sur les avatars). L'écriture est limitée à une fois
    par minute et par utilisateur ; une erreur de mise à jour ne doit
    jamais faire échouer la requête elle-même.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)

        try:
            utilisateur = getattr(request, "user", None)
            if utilisateur is None or not utilisateur.is_authenticated:
                return response

            maintenant = timezone.now()
            derniere = utilisateur.derniere_activite
            if derniere is None or (maintenant - derniere).total_seconds() >= INTERVALLE_MISE_A_JOUR:
                type(utilisateur).objects.filter(pk=utilisateur.pk).update(
                    derniere_activite=maintenant
                )
                utilisateur.derniere_activite = maintenant
        except Exception:  # pragma: no cover - la présence ne doit rien casser
            logger.debug("Impossible de mettre à jour la dernière activité.", exc_info=True)

        return response
