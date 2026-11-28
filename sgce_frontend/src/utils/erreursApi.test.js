import test from "node:test";
import assert from "node:assert/strict";

import {
  TYPES_ERREUR,
  analyserErreurApi,
  detailBackend,
  erreursParChamp,
  estErreurReseau,
  estRequeteAnnulee,
  messageErreurApi,
} from "./erreursApi.js";

// Traduction factice : renvoie la clé, ce qui rend les assertions lisibles.
const t = (cle) => `[${cle}]`;

function erreurAvecReponse(statut, data) {
  return {
    response: { status: statut, data },
    message: `Request failed with status code ${statut}`,
  };
}

test("réseau indisponible : type reseau, message générique traduit", () => {
  const erreur = { message: "Network Error", code: "ERR_NETWORK" };
  assert.equal(analyserErreurApi(erreur).type, TYPES_ERREUR.RESEAU);
  assert.equal(estErreurReseau(erreur), true);
  assert.equal(messageErreurApi(erreur, t), "[erreurs.reseau]");
});

test("401 : type authentification, jamais de message technique", () => {
  const erreur = erreurAvecReponse(401, { detail: "Informations d'authentification non fournies." });
  assert.equal(analyserErreurApi(erreur).type, TYPES_ERREUR.AUTHENTIFICATION);
  assert.equal(messageErreurApi(erreur, t), "Informations d'authentification non fournies.");
});

test("403 : message métier du backend conservé", () => {
  const erreur = erreurAvecReponse(403, {
    detail: "Seul un Chef d'atelier ou l'Administrateur peut modifier ce dossier (RG17).",
  });
  const analyse = analyserErreurApi(erreur);
  assert.equal(analyse.type, TYPES_ERREUR.INTERDIT);
  assert.match(messageErreurApi(erreur, t), /RG17/);
});

test("404 : type introuvable et message backend lisible", () => {
  const erreur = erreurAvecReponse(404, { detail: "Aucun dossier trouvé." });
  assert.equal(analyserErreurApi(erreur).type, TYPES_ERREUR.INTROUVABLE);
  assert.equal(messageErreurApi(erreur, t), "Aucun dossier trouvé.");
});

test("400 : erreurs DRF par champ extraites et message global", () => {
  const erreur = erreurAvecReponse(400, {
    nom: ["Ce champ est obligatoire."],
    quantite: ["La quantité doit être supérieure à zéro."],
    non_field_errors: ["Le client n'appartient pas à cet organisme."],
  });
  const champs = erreursParChamp(erreur);
  assert.equal(champs.nom, "Ce champ est obligatoire.");
  assert.equal(champs.quantite, "La quantité doit être supérieure à zéro.");
  assert.equal(champs._global, "Le client n'appartient pas à cet organisme.");
  assert.equal(analyserErreurApi(erreur).type, TYPES_ERREUR.VALIDATION);
});

test("le délai contractuel obligatoire est traduit par champ et en bannière", () => {
  const erreur = erreurAvecReponse(400, {
    delai_contractuel: ["Le délai contractuel est obligatoire pour une commande étatique (RG19)."],
  });
  assert.equal(
    erreursParChamp(erreur, t).delai_contractuel,
    "[commandes.form.erreurDelaiContractuel]"
  );
  assert.equal(
    messageErreurApi(erreur, t, { inclurePremierChamp: true }),
    "[commandes.form.erreurDelaiContractuel]"
  );
});

test("400 sans détail : message générique de validation", () => {
  const erreur = erreurAvecReponse(400, { nom: ["Champ requis."] });
  assert.equal(messageErreurApi(erreur, t), "[erreurs.validation]");
});

test("409 et 422 : types dédiés", () => {
  assert.equal(analyserErreurApi(erreurAvecReponse(409, {})).type, TYPES_ERREUR.CONFLIT);
  assert.equal(analyserErreurApi(erreurAvecReponse(422, {})).type, TYPES_ERREUR.NON_TRAITABLE);
});

test("429 : type tropDeRequetes et message générique", () => {
  const erreur = erreurAvecReponse(429, { detail: "Trop de tentatives." });
  assert.equal(analyserErreurApi(erreur).type, TYPES_ERREUR.TROP_DE_REQUETES);
  assert.equal(messageErreurApi(erreur, t), "Trop de tentatives.");
});

test("500 : le message technique est remplacé par un texte générique", () => {
  const erreur = erreurAvecReponse(500, "<html><body>Internal Server Error</body></html>");
  const analyse = analyserErreurApi(erreur);
  assert.equal(analyse.type, TYPES_ERREUR.SERVEUR);
  assert.equal(analyse.detail, "");
  assert.equal(messageErreurApi(erreur, t), "[erreurs.serveur]");
});

test("500 avec detail technique : jamais affiché", () => {
  const erreur = erreurAvecReponse(500, { detail: "Request failed with status code 500" });
  assert.equal(detailBackend(erreur), "");
  assert.equal(messageErreurApi(erreur, t), "[erreurs.serveur]");
});

test("réponse blob (justificatif) : aucune fuite d'objet dans l'interface", () => {
  const erreur = { response: { status: 404, data: new Blob(["introuvable"]) } };
  assert.deepEqual(erreursParChamp(erreur), {});
  assert.equal(detailBackend(erreur), "");
});

test("requête annulée : reconnue et sans message", () => {
  const erreur = { code: "ERR_CANCELED", name: "CanceledError" };
  assert.equal(estRequeteAnnulee(erreur), true);
  assert.equal(messageErreurApi(erreur, t), "");
});

test("erreur inconnue sans réponse : classée réseau", () => {
  const analyse = analyserErreurApi({});
  assert.equal(analyse.type, TYPES_ERREUR.RESEAU);
});

test("repli d'écran utilisé quand le backend ne fournit pas de détail", () => {
  const erreur = erreurAvecReponse(400, { nom: ["Champ requis."] });
  assert.equal(messageErreurApi(erreur, t, { repli: "Impossible d'enregistrer." }), "Impossible d'enregistrer.");
});

test("le détail métier du backend prime sur le repli d'écran", () => {
  const erreur = erreurAvecReponse(403, { detail: "Action réservée au Chef d'atelier (RG17)." });
  assert.equal(
    messageErreurApi(erreur, t, { repli: "Impossible d'enregistrer." }),
    "Action réservée au Chef d'atelier (RG17)."
  );
});

test("les erreurs de champ imbriquées restent lisibles et sans technique", () => {
  const erreur = erreurAvecReponse(400, {
    lignes: [{ quantite: ["La quantité doit être positive."] }],
    serveur: ["Request failed with status code 500"],
  });
  assert.deepEqual(erreursParChamp(erreur), {
    lignes: "La quantité doit être positive.",
  });
});

test("une réponse texte métier est conservée sans exposer la technique", () => {
  assert.equal(
    messageErreurApi(erreurAvecReponse(409, "Ce devis est déjà validé."), t),
    "Ce devis est déjà validé."
  );
  assert.equal(
    messageErreurApi(erreurAvecReponse(500, "Internal Server Error"), t),
    "[erreurs.serveur]"
  );
});

test("le premier champ peut alimenter une bannière sans perte du repli", () => {
  const erreur = erreurAvecReponse(400, { nom: ["Ce nom est déjà utilisé."] });
  assert.equal(
    messageErreurApi(erreur, t, { inclurePremierChamp: true }),
    "Ce nom est déjà utilisé."
  );
  assert.equal(
    messageErreurApi(erreurAvecReponse(400, {}), t, {
      inclurePremierChamp: true,
      repli: "Enregistrement impossible.",
    }),
    "Enregistrement impossible."
  );
});
