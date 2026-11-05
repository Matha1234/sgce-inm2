"""
Services metier de la facturation (module 9).

Point d'entree UNIQUE de toute evolution du statut de paiement d'une facture
(§10 : « ne dupliquez pas les calculs du solde dans plusieurs endpoints »).
Le PATCH existant et le futur endpoint d'encaissement detaille passent par
`inscrire_changement_statut_paiement`, qui journalise chaque constatation
dans le historique append-only EncaissementFacture.

Decision §3 — Cas C : la regle « paiements partiels ou integraux » n'est pas
determinable a partir du code ni des documents de l'INM. Ce service n'invente
donc aucune regle comptable : il ne calcule pas de solde et n'ajoute aucun
statut intermediaire. Il trace fidelement ce que l'agent constate, avec auteur, date
serveur, motif, mode, reference et justificatif — exactement ce que les deux
issues possibles (Cas A ou Cas B) exigeront de toute facon.
"""

from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from .models import EncaissementFacture, Facture


def inscrire_changement_statut_paiement(
    facture_id,
    nouveau_statut,
    *,
    utilisateur,
    date_paiement=None,
    reference="",
    mode_paiement="",
    note="",
    justificatif=None,
):
    """
    Change `statut_paiement` de la facture et journalise la constatation,
    dans une seule transaction atomic avec verrou de ligne Oracle
    (`select_for_update().get()`) : deux agents ne peuvent pas constate
    simultanement deux reglements sur la meme facture sans que le second
    voie le statut dejà evolve (§5 : empecher les doubles enregistrements).

    Retourne le couple (facture actualisee, ecriture d'historique creee).

    Regles appliquees (conservatrices, aucune invention comptable) :
      - statut inconnu refuse ;
      - changement identique refuse (double emploi evident, §5) ;
      - une constatation IMPAYEE doit etre motivee (§4 : motif des corrections
        et annulations) ;
      - montant constate = montant de la facture : a ce jour le modele ne
        connait qu'une piece par facture et l'agent declare le statut global
        (aucune donnee partielle n'existe — decision §3, Cas C) ;
      - la date declaree ne peut pas etre future ni anterieure a l'emission.

    Point documente (pas une regle imposee) : le contrat P2 existant permet de
    solder le statut d'une PROFORMA (test `test_agent_sdo_constate_un_encaissement`)
    ; aucune source INM n'interdit ni n'impose ce cas, la garde-proforma est
    donc signalee dans le rapport §J comme decision attendue, pas appliquee.
    """
    statut_valide = {choix for choix, _ in Facture.StatutPaiement.choices}
    if nouveau_statut not in statut_valide:
        raise ValidationError({"statut_paiement": "Statut de paiement inconnu."})

    with transaction.atomic():
        # select_for_update().get() : verrou de ligne compatible Oracle
        # (jamais .first() — LIMIT/OFFSET non supporte avec FOR UPDATE).
        facture = Facture.objects.select_for_update().get(pk=facture_id)

        if nouveau_statut == facture.statut_paiement:
            raise ValidationError(
                {
                    "statut_paiement": (
                        "La facture porte deja ce statut de paiement : "
                        "une constation identique serait un double emploi."
                    )
                }
            )

        if nouveau_statut == Facture.StatutPaiement.IMPAYEE and not (note or "").strip():
            raise ValidationError(
                {"note": "Le motif est obligatoire quand une facture est constatee impayee."}
            )

        date_paiement = date_paiement or timezone.localdate()
        if date_paiement > timezone.localdate():
            raise ValidationError({"date_paiement": "La date de paiement ne peut pas etre future."})
        date_emission = timezone.localdate(facture.date_facture)
        if date_paiement < date_emission - timedelta(days=1):
            # -1 j : tolerance d'horloge pour un reglement le jour meme de l'emission.
            raise ValidationError(
                {
                    "date_paiement": (
                        "La date de paiement ne peut pas etre anterieure a l'emission "
                        "de la facture."
                    )
                }
            )

        ancien_statut = facture.statut_paiement
        facture.statut_paiement = nouveau_statut
        facture.save(update_fields=["statut_paiement"])

        ecriture = EncaissementFacture.objects.create(
            facture=facture,
            ancien_statut=ancien_statut,
            nouveau_statut=nouveau_statut,
            montant_constate=Decimal(facture.montant),
            date_paiement=date_paiement,
            reference=(reference or "").strip(),
            mode_paiement=mode_paiement or "",
            note=(note or "").strip(),
            justificatif=justificatif,
            enregistre_par=utilisateur,
        )

    facture.refresh_from_db()
    return facture, ecriture
