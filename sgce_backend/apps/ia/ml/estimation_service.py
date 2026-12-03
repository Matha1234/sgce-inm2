"""
Service d'estimation intelligente des couts (Sprint 4-5 / Phase 1 Sprint A).

Deux modes (RG20) :
- historique insuffisant → heuristique (version_modele = heuristique-v0)
- assez de devis → XGBoost (version_modele = xgboost-v1)
"""

import os
import tempfile

from django.conf import settings
from django.utils import timezone

from apps.commandes.models import Devis

MODEL_DIR = os.path.join(settings.BASE_DIR, "apps", "ia", "ml", "modeles")
MODEL_PATH_PRIX = os.path.join(MODEL_DIR, "modele_prix.joblib")
MODEL_PATH_DUREE = os.path.join(MODEL_DIR, "modele_duree.joblib")

SEUIL_HISTORIQUE_MINIMAL = 20

PRIX_BASE_HEURISTIQUE = {
    "JOURNAL_OFFICIEL": 500,
    "BULLETIN_ANNONCES": 300,
    "FORMULAIRE_ADMINISTRATIF": 150,
    "CACHET_ADMINISTRATIF": 2000,
    "DOCUMENT_FIDUCIAIRE": 1200,
    "AUTRE": 400,
}


def construire_dataset():
    """Construit un DataFrame a partir de tous les devis existants."""
    import pandas as pd

    qs = Devis.objects.select_related("commande").all()
    lignes = [
        {
            "type_document": devis.commande.type_document,
            "quantite": devis.commande.quantite,
            "atelier": devis.commande.atelier,
            "prix_revient": float(devis.prix_revient),
            "duree_production": devis.duree_production,
        }
        for devis in qs
        if devis.commande_id and devis.prix_revient is not None
    ]
    return pd.DataFrame(lignes)


def _charger_modele(chemin):
    if not os.path.exists(chemin):
        return None
    import joblib
    return joblib.load(chemin)


def _metriques_erreur(previsions, reels):
    """MAE et MAPE (%), calculees sans dependance supplementaire."""
    import numpy as np

    prev = np.asarray(previsions, dtype=float)
    reel = np.asarray(reels, dtype=float)
    mae = float(np.mean(np.abs(prev - reel)))
    masque = reel != 0
    mape = (
        float(np.mean(np.abs((prev[masque] - reel[masque]) / reel[masque])) * 100)
        if bool(masque.any())
        else None
    )
    return mae, mape


def _preparer_artefact(joblib, contenu):
    """Ecrit un artefact dans un fichier temporaire et retourne son chemin."""
    descripteur, temporaire = tempfile.mkstemp(
        dir=MODEL_DIR, prefix=".modele-", suffix=".joblib"
    )
    os.close(descripteur)
    try:
        joblib.dump(contenu, temporaire)
    except Exception:
        if os.path.exists(temporaire):
            os.remove(temporaire)
        raise
    return temporaire


def _publier_modeles(joblib, contenus, chemins):
    """
    Prepare TOUS les artefacts avant d'en publier un seul, puis les renomme
    atomiquement (os.replace). Un echec de serialisation laisse donc l'ensemble
    des modeles actifs intact ; un echec de renommage ne peut concerner qu'un
    fichier deja complet, jamais un joblib tronque.
    """
    temporaires = []
    try:
        for contenu in contenus:
            temporaires.append(_preparer_artefact(joblib, contenu))
        for temporaire, chemin in zip(temporaires, chemins):
            os.replace(temporaire, chemin)
        temporaires = []
    finally:
        for temporaire in temporaires:
            if os.path.exists(temporaire):
                os.remove(temporaire)


def entrainer_modele():
    """
    Entraine les modeles XGBoost (prix et duree) et publie les artefacts.

    Robustesse (Module 14) :
      - les metriques sont mesurees sur un echantillon de validation (holdout
        deterministe, 20 %) avant le reentrainement final sur tout l'historique ;
      - les deux fichiers sont ecrits en temporaire puis renommes atomiquement :
        un echec de fit ou d'ecriture laisse le modele actif intact ;
      - la reponse expose version, date, volumes et MAE/MAPE pour rendre la
        qualite du modele verifiable sans changer l'API de prediction.
    """
    import joblib
    import numpy as np
    import pandas as pd
    from xgboost import XGBRegressor

    df = construire_dataset()
    if len(df) < SEUIL_HISTORIQUE_MINIMAL:
        return {
            "entraine": False,
            "raison": f"Historique insuffisant ({len(df)} < {SEUIL_HISTORIQUE_MINIMAL})",
            "nb_exemples": len(df),
        }

    os.makedirs(MODEL_DIR, exist_ok=True)

    y_prix = df["prix_revient"]
    y_duree = df["duree_production"]
    X = pd.get_dummies(
        df[["type_document", "quantite", "atelier"]],
        columns=["type_document", "atelier"],
    )

    # Holdout deterministe : 20 % (au moins 1, au plus n-1) pour mesurer la
    # qualite sur des donnees non vues, puis reentrainement sur tout.
    indices = np.arange(len(df))
    np.random.RandomState(42).shuffle(indices)
    nb_validation = min(max(1, int(round(len(df) * 0.2))), len(df) - 1)
    idx_validation = indices[:nb_validation]
    idx_entrainement = indices[nb_validation:]

    try:
        modele_prix_eval = XGBRegressor(
            n_estimators=50, max_depth=4, random_state=42
        )
        modele_duree_eval = XGBRegressor(
            n_estimators=50, max_depth=4, random_state=42
        )
        modele_prix_eval.fit(X.iloc[idx_entrainement], y_prix.iloc[idx_entrainement])
        modele_duree_eval.fit(X.iloc[idx_entrainement], y_duree.iloc[idx_entrainement])

        mae_prix, mape_prix = _metriques_erreur(
            modele_prix_eval.predict(X.iloc[idx_validation]),
            y_prix.iloc[idx_validation],
        )
        mae_duree, mape_duree = _metriques_erreur(
            modele_duree_eval.predict(X.iloc[idx_validation]),
            y_duree.iloc[idx_validation],
        )

        modele_prix = XGBRegressor(n_estimators=50, max_depth=4, random_state=42)
        modele_duree = XGBRegressor(n_estimators=50, max_depth=4, random_state=42)
        modele_prix.fit(X, y_prix)
        modele_duree.fit(X, y_duree)

        date_entrainement = timezone.now().isoformat()
        metriques = {
            "nb_entrainement": int(len(idx_entrainement)),
            "nb_validation": int(len(idx_validation)),
            "mae_prix": round(mae_prix, 2),
            "mape_prix": round(mape_prix, 2) if mape_prix is not None else None,
            "mae_duree": round(mae_duree, 2),
            "mape_duree": round(mape_duree, 2) if mape_duree is not None else None,
        }
        commun = {
            "version": "xgboost-v1",
            "date_entrainement": date_entrainement,
            "nb_exemples": len(df),
            "metriques": metriques,
            "colonnes": list(X.columns),
        }
        _publier_modeles(
            joblib,
            [
                {**commun, "modele": modele_prix},
                {**commun, "modele": modele_duree},
            ],
            [MODEL_PATH_PRIX, MODEL_PATH_DUREE],
        )
    except Exception as exc:  # noqa: BLE001 - l'ancien modele doit rester actif
        # Aucun fichier actif n'a ete remplace avant la reussite des deux
        # ecritures : le modele precedent continue de servir les predictions.
        return {
            "entraine": False,
            "raison": f"Entrainement echoue, modele precedent conserve : {exc}",
            "nb_exemples": len(df),
        }

    return {
        "entraine": True,
        "nb_exemples": len(df),
        "version_modele": "xgboost-v1",
        "date_entrainement": date_entrainement,
        **metriques,
    }


def predire_cout(type_document, quantite, atelier):
    """Predoit prix et duree ; renvoie aussi methode et score_confiance."""
    import pandas as pd

    n = Devis.objects.count()
    if n < SEUIL_HISTORIQUE_MINIMAL:
        return _estimation_heuristique(type_document, quantite, atelier)

    modele_prix_data = _charger_modele(MODEL_PATH_PRIX)
    modele_duree_data = _charger_modele(MODEL_PATH_DUREE)

    if modele_prix_data is None or modele_duree_data is None:
        return _estimation_heuristique(type_document, quantite, atelier)

    colonnes = modele_prix_data["colonnes"]
    ligne = pd.DataFrame(
        [{"type_document": type_document, "quantite": quantite, "atelier": atelier}]
    )
    ligne_encoded = pd.get_dummies(ligne, columns=["type_document", "atelier"])
    ligne_encoded = ligne_encoded.reindex(columns=colonnes, fill_value=0)

    prix_predit = float(modele_prix_data["modele"].predict(ligne_encoded)[0])
    duree_predite = max(1, round(float(modele_duree_data["modele"].predict(ligne_encoded)[0])))

    if prix_predit <= 0:
        return _estimation_heuristique(type_document, quantite, atelier)

    return {
        "prix_predit": round(prix_predit, 2),
        "duree_predite": int(duree_predite),
        "version_modele": "xgboost-v1",
        "methode": "XGBOOST",
        "score_confiance": 75.00,
    }


def enregistrer_estimation_devis(devis):
    """
    Enregistre (ou met a jour) l'estimation IA d'un devis (RG4).

    - devis catalogue : le calcul deterministe composant par composant fait
      foi ; on enregistre prix_revient/duree_production avec la methode
      CATALOGUE, pour que le detail de la commande et la liste des estimations
      soient complets sans introduire de valeur divergente.
    - devis hors catalogue : prediction XGBoost/heuristique (RG20), comme
      auparavant.

    Retourne l'estimation enregistree, ou None si un devis catalogue n'a pas
    encore de prix de revient exploitable.
    """
    from apps.ia.models import EstimationIA

    if devis.produit_catalogue_id:
        if devis.prix_revient is None:
            return None
        defaults = {
            "prix_predit": devis.prix_revient,
            "duree_predite": devis.duree_production or 0,
            "version_modele": "catalogue-v1",
            "methode": EstimationIA.Methode.CATALOGUE,
            "score_confiance": None,
        }
    else:
        resultat = predire_cout(
            type_document=devis.commande.type_document,
            quantite=devis.commande.quantite,
            atelier=devis.commande.atelier,
        )
        defaults = {
            "prix_predit": resultat["prix_predit"],
            "duree_predite": resultat["duree_predite"],
            "version_modele": resultat["version_modele"],
            "methode": resultat.get("methode", EstimationIA.Methode.HEURISTIQUE),
            "score_confiance": resultat.get("score_confiance"),
        }

    estimation, _ = EstimationIA.objects.update_or_create(
        devis=devis,
        defaults=defaults,
    )
    return estimation


def _estimation_heuristique(type_document, quantite, atelier):
    """Estimation de secours (RG20)."""
    prix_base = PRIX_BASE_HEURISTIQUE.get(type_document, 400)
    multiplicateur = 1.4 if atelier == "SPB" else 1.0

    prix_predit = round(prix_base * multiplicateur * (quantite / 100), 2)
    duree_predite = max(1, int(round(2 + (quantite / 800) * multiplicateur)))

    return {
        "prix_predit": prix_predit,
        "duree_predite": duree_predite,
        "version_modele": "heuristique-v0",
        "methode": "HEURISTIQUE",
        "score_confiance": 50.00,
    }