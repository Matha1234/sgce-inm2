// Validation du formulaire de paiement alignée sur FacturePaiementSerializer
// et sur le service backend d'encaissement. Le backend reste autoritatif.

export const EXTENSIONS_JUSTIFICATIF = ["pdf", "jpg", "jpeg", "png", "webp"];
export const TAILLE_JUSTIFICATIF_MAX = 5 * 1024 * 1024;
export const REFERENCE_MAX = 50;
export const NOTE_MAX = 255;

const STATUTS_PAIEMENT = new Set(["EN_ATTENTE", "PAYEE", "IMPAYEE"]);

export function dateLocaleVersISO(date = new Date()) {
  const zero = (nombre) => String(nombre).padStart(2, "0");
  return `${date.getFullYear()}-${zero(date.getMonth() + 1)}-${zero(date.getDate())}`;
}

export function dateISO(valeur) {
  return valeur ? String(valeur).slice(0, 10) : "";
}

function dateValide(valeur) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(valeur)) return false;
  const [annee, mois, jour] = valeur.split("-").map(Number);
  const date = new Date(Date.UTC(annee, mois - 1, jour));
  return date.getUTCFullYear() === annee
    && date.getUTCMonth() === mois - 1
    && date.getUTCDate() === jour;
}

function decalerDateISO(valeur, nombreJours) {
  if (!dateValide(valeur)) return "";
  const [annee, mois, jour] = valeur.split("-").map(Number);
  const date = new Date(Date.UTC(annee, mois - 1, jour));
  date.setUTCDate(date.getUTCDate() + nombreJours);
  return date.toISOString().slice(0, 10);
}

/**
 * Retourne uniquement des erreurs de champ. Une réponse 400 du serveur est
 * ensuite fusionnée avec ces contrôles locaux dans l'écran de facturation.
 */
export function validerPaiement({
  statutCible,
  statutActuel,
  datePaiement,
  dateFacture,
  reference,
  note,
  justificatif,
  aujourdhui = dateLocaleVersISO(),
} = {}, t = (cle) => cle) {
  const erreurs = {};

  if (!STATUTS_PAIEMENT.has(statutCible)) {
    erreurs.statut_paiement = t("facturation.paiement.statutInvalide");
  } else if (statutCible === statutActuel) {
    erreurs.statut_paiement = t("facturation.paiement.memeStatut");
  }

  if (statutCible === "PAYEE") {
    const jourPaiement = dateISO(datePaiement);
    const jourFacture = dateISO(dateFacture);
    if (jourPaiement && !dateValide(jourPaiement)) {
      erreurs.date_paiement = t("facturation.paiement.dateInvalide");
    } else if (jourPaiement && jourPaiement > aujourdhui) {
      erreurs.date_paiement = t("facturation.paiement.dateFuture");
    } else if (jourPaiement && jourFacture) {
      // Le service backend accepte une tolérance d'un jour pour l'horloge.
      const premierJourAccepte = decalerDateISO(jourFacture, -1);
      if (premierJourAccepte && jourPaiement < premierJourAccepte) {
        erreurs.date_paiement = t("facturation.paiement.dateAnterieure");
      }
    }

    if ((reference || "").trim().length > REFERENCE_MAX) {
      erreurs.reference = t("commun.longueurMaximale", { max: REFERENCE_MAX });
    }

    if (justificatif) {
      const extension = (justificatif.name || "").includes(".")
        ? justificatif.name.split(".").pop().toLowerCase()
        : "";
      if (!EXTENSIONS_JUSTIFICATIF.includes(extension)) {
        erreurs.justificatif = t("facturation.paiement.fichierInvalide");
      } else if (Number(justificatif.size) > TAILLE_JUSTIFICATIF_MAX) {
        erreurs.justificatif = t("facturation.paiement.fichierTropVolumineux");
      }
    }
  }

  if (statutCible === "IMPAYEE") {
    if (!(note || "").trim()) {
      erreurs.note = t("facturation.paiement.motifObligatoire");
    } else if (note.trim().length > NOTE_MAX) {
      erreurs.note = t("commun.longueurMaximale", { max: NOTE_MAX });
    }
  }

  return erreurs;
}
