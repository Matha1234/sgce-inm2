"""Middlewares transverses du projet."""

import logging
import time

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger(__name__)
audit_logger = logging.getLogger("sgce.audit")

# Fréquence minimale de mise à jour de la dernière activité : évite une
# écriture en base à chaque requête tout en gardant l'indicateur fiable.
INTERVALLE_MISE_A_JOUR = 60  # secondes

# Méthodes qui modifient l'état : seules celles-ci sont journalisées.
METHODES_MUTANTES = frozenset({"POST", "PUT", "PATCH", "DELETE"})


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


class JournalisationAuditMiddleware:
    """
    Trace les requêtes d'écriture de l'API (POST/PUT/PATCH/DELETE).

    Objectif (module 12) : disposer d'une piste exploitable en cas d'action
    sensible (suppression, changement de rôle, facture, mouvement de stock)
    sans jamais journaliser de donnée confidentielle. Seuls la méthode, le
    chemin (sans query string ni corps), le statut, l'auteur, l'adresse IP et
    la durée sont écrits : aucun mot de passe, jeton, cookie ni en-tête
    d'authentification.

    Le middleware est placé après l'authentification : DRF renseigne
    ``request.user`` au moment de la vue, la lecture après ``get_response``
    permet donc d'obtenir l'utilisateur réel (JWT compris). Une erreur de
    journalisation ne doit jamais faire échouer la requête.
    """

    def __init__(self, get_response):
        self.get_response = get_response
        self.actif = getattr(settings, "AUDIT_JOURNALISER_MUTATIONS", True)

    def __call__(self, request):
        if (
            not self.actif
            or request.method not in METHODES_MUTANTES
            or not request.path.startswith("/api/")
        ):
            return self.get_response(request)

        debut = time.monotonic()
        response = self.get_response(request)

        try:
            utilisateur = getattr(request, "user", None)
            if utilisateur is not None and utilisateur.is_authenticated:
                auteur = f"{utilisateur.pk}:{utilisateur.username}"
            else:
                auteur = "anonyme"
            duree_ms = int((time.monotonic() - debut) * 1000)
            audit_logger.info(
                "action=%s %s statut=%s auteur=%s ip=%s duree_ms=%s",
                request.method,
                request.path,
                getattr(response, "status_code", "inconnu"),
                auteur,
                request.META.get("REMOTE_ADDR", "inconnue"),
                duree_ms,
            )
        except Exception:  # pragma: no cover - l'audit ne doit rien casser
            logger.debug("Journalisation d'audit impossible.", exc_info=True)

        return response
