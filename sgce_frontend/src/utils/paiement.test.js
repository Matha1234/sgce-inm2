import test from "node:test";
import assert from "node:assert/strict";

import {
  EXTENSIONS_JUSTIFICATIF,
  NOTE_MAX,
  REFERENCE_MAX,
  TAILLE_JUSTIFICATIF_MAX,
  dateISO,
  dateLocaleVersISO,
  validerPaiement,
} from "./paiement.js";

const t = (cle, variables = {}) => (
  variables.max === undefined ? cle : `${cle}:${variables.max}`
);

const paiementValide = {
  statutCible: "PAYEE",
  statutActuel: "EN_ATTENTE",
  datePaiement: "2026-03-15",
  dateFacture: "2026-03-01",
  aujourdhui: "2026-03-15",
};

test("les dates locales utilisent l'horloge locale sans décalage UTC", () => {
  assert.equal(dateLocaleVersISO(new Date(2026, 0, 2, 23, 30)), "2026-01-02");
  assert.equal(dateLocaleVersISO(new Date(2026, 11, 31, 0, 30)), "2026-12-31");
});

test("une date de réponse ISO est réduite à son jour", () => {
  assert.equal(dateISO("2026-03-15T23:59:59+03:00"), "2026-03-15");
  assert.equal(dateISO(null), "");
  assert.equal(dateISO(undefined), "");
});

test("un paiement valide ne produit aucune erreur locale", () => {
  assert.deepEqual(validerPaiement(paiementValide, t), {});
});

test("un statut inconnu ou identique au statut actuel est refusé", () => {
  assert.deepEqual(
    validerPaiement({ ...paiementValide, statutCible: "INCONNU" }, t),
    { statut_paiement: "facturation.paiement.statutInvalide" }
  );
  assert.deepEqual(
    validerPaiement({ ...paiementValide, statutActuel: "PAYEE" }, t),
    { statut_paiement: "facturation.paiement.memeStatut" }
  );
});

test("une date de paiement mal formée ou impossible est refusée", () => {
  for (const datePaiement of ["15/03/2026", "2026-02-30", "2026-13-01"]) {
    assert.deepEqual(
      validerPaiement({ ...paiementValide, datePaiement }, t),
      { date_paiement: "facturation.paiement.dateInvalide" }
    );
  }
});

test("une date de paiement future est refusée", () => {
  assert.deepEqual(
    validerPaiement({ ...paiementValide, datePaiement: "2026-03-16" }, t),
    { date_paiement: "facturation.paiement.dateFuture" }
  );
});

test("la tolérance d'un jour avant l'émission est conservée", () => {
  const options = {
    ...paiementValide,
    datePaiement: "2026-02-28",
    dateFacture: "2026-03-01",
  };
  assert.deepEqual(validerPaiement(options, t), {});
  assert.deepEqual(
    validerPaiement({ ...options, datePaiement: "2026-02-27" }, t),
    { date_paiement: "facturation.paiement.dateAnterieure" }
  );
});

test("une date omise reste autorisée car le backend applique le jour courant", () => {
  assert.deepEqual(validerPaiement({ ...paiementValide, datePaiement: "" }, t), {});
});

test("la référence respecte la limite de 50 caractères", () => {
  assert.deepEqual(
    validerPaiement({ ...paiementValide, reference: "R".repeat(REFERENCE_MAX) }, t),
    {}
  );
  assert.deepEqual(
    validerPaiement({ ...paiementValide, reference: "R".repeat(REFERENCE_MAX + 1) }, t),
    { reference: `commun.longueurMaximale:${REFERENCE_MAX}` }
  );
});

test("une facture impayée exige un motif non vide", () => {
  const options = { ...paiementValide, statutCible: "IMPAYEE", statutActuel: "PAYEE" };
  assert.deepEqual(
    validerPaiement({ ...options, note: "   " }, t),
    { note: "facturation.paiement.motifObligatoire" }
  );
  assert.deepEqual(validerPaiement({ ...options, note: "Relance en cours" }, t), {});
});

test("le motif d'une facture impayée respecte la limite de 255 caractères", () => {
  const options = { ...paiementValide, statutCible: "IMPAYEE", statutActuel: "PAYEE" };
  assert.deepEqual(
    validerPaiement({ ...options, note: "N".repeat(NOTE_MAX) }, t),
    {}
  );
  assert.deepEqual(
    validerPaiement({ ...options, note: "N".repeat(NOTE_MAX + 1) }, t),
    { note: `commun.longueurMaximale:${NOTE_MAX}` }
  );
});

test("toutes les extensions de justificatif autorisées sont acceptées", () => {
  for (const extension of EXTENSIONS_JUSTIFICATIF) {
    const justificatif = { name: `preuve.${extension.toUpperCase()}`, size: 1024 };
    assert.deepEqual(validerPaiement({ ...paiementValide, justificatif }, t), {});
  }
});

test("une extension absente ou non autorisée est refusée", () => {
  for (const name of ["preuve.exe", "sans-extension", "preuve."]) {
    assert.deepEqual(
      validerPaiement({ ...paiementValide, justificatif: { name, size: 1024 } }, t),
      { justificatif: "facturation.paiement.fichierInvalide" }
    );
  }
});

test("la limite de 5 Mio du justificatif est inclusive", () => {
  const justificatif = { name: "preuve.pdf", size: TAILLE_JUSTIFICATIF_MAX };
  assert.deepEqual(validerPaiement({ ...paiementValide, justificatif }, t), {});
  assert.deepEqual(
    validerPaiement({
      ...paiementValide,
      justificatif: { ...justificatif, size: TAILLE_JUSTIFICATIF_MAX + 1 },
    }, t),
    { justificatif: "facturation.paiement.fichierTropVolumineux" }
  );
});
