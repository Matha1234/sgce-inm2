/**
 * Normalisation centralisée des erreurs de l'API (Module 13).
 *
 * Objectif : ne jamais afficher un message technique brut (« Request failed
 * with status code 500 », « Network Error », trace HTML…) et traiter de la
 * même façon les statuts DRF dans toute l'application.
 *
 * Le backend reste l'autorité : ses messages métier (`detail`, erreurs de
 * champ) sont conservés quand ils sont lisibles, car ils expliquent la règle
 * refusée. Seuls les messages manifestement techniques sont remplacés par un
 * texte générique traduit.
 */

/** Types d'erreur exposés aux écrans. */
export const TYPES_ERREUR = Object.freeze({
  VALIDATION: "validation",
  AUTHENTIFICATION: "authentification",
  INTERDIT: "interdit",
  INTROUVABLE: "introuvable",
  CONFLIT: "conflit",
  NON_TRAITABLE: "nonTraitable",
  TROP_DE_REQUETES: "tropDeRequetes",
  SERVEUR: "serveur",
  RESEAU: "reseau",
  ANNULE: "annule",
  INCONNU: "inconnu",
});

/** Clé de traduction générique associée à chaque type. */
const CLES_MESSAGE = {
  [TYPES_ERREUR.VALIDATION]: "erreurs.validation",
  [TYPES_ERREUR.AUTHENTIFICATION]: "erreurs.authentification",
  [TYPES_ERREUR.INTERDIT]: "erreurs.interdit",
  [TYPES_ERREUR.INTROUVABLE]: "erreurs.introuvable",
  [TYPES_ERREUR.CONFLIT]: "erreurs.conflit",
  [TYPES_ERREUR.NON_TRAITABLE]: "erreurs.nonTraitable",
  [TYPES_ERREUR.TROP_DE_REQUETES]: "erreurs.tropDeRequetes",
  [TYPES_ERREUR.SERVEUR]: "erreurs.serveur",
  [TYPES_ERREUR.RESEAU]: "erreurs.reseau",
  [TYPES_ERREUR.ANNULE]: "",
  [TYPES_ERREUR.INCONNU]: "erreurs.inconnu",
};

const TYPE_PAR_STATUT = {
  400: TYPES_ERREUR.VALIDATION,
  401: TYPES_ERREUR.AUTHENTIFICATION,
  403: TYPES_ERREUR.INTERDIT,
  404: TYPES_ERREUR.INTROUVABLE,
  409: TYPES_ERREUR.CONFLIT,
  422: TYPES_ERREUR.NON_TRAITABLE,
  429: TYPES_ERREUR.TROP_DE_REQUETES,
};

// Un message contenant l'un de ces fragments est considéré comme technique :
// il ne doit jamais être présenté tel quel à l'utilisateur.
const FRAGMENTS_TECHNIQUES = [
  "request failed",
  "status code",
  "network error",
  "axioserror",
  "timeout of",
  "err_",
  "<html",
  "<!doctype",
  "traceback",
  "internal server error",
  "bad gateway",
  "service unavailable",
];

function estMessageTechnique(texte) {
  if (typeof texte !== "string") return true;
  const normalise = texte.trim().toLowerCase();
  if (!normalise) return true;
  return FRAGMENTS_TECHNIQUES.some((fragment) => normalise.includes(fragment));
}

/** Extrait le premier message lisible d'une valeur DRF (string, tableau, objet). */
function premierMessage(valeur) {
  if (typeof valeur === "string") return valeur;
  if (Array.isArray(valeur)) {
    for (const element of valeur) {
      const message = premierMessage(element);
      if (message) return message;
    }
    return "";
  }
  if (valeur && typeof valeur === "object") {
    for (const sousValeur of Object.values(valeur)) {
      const message = premierMessage(sousValeur);
      if (message) return message;
    }
  }
  return "";
}

function traduireMessageChamp(champ, message, t) {
  if (typeof t !== "function") return message;
  if (
    champ === "delai_contractuel"
    && /délai contractuel/i.test(message)
    && /obligatoire/i.test(message)
  ) {
    return t("commandes.form.erreurDelaiContractuel");
  }
  if (
    champ === "quantite"
    && /quantité/i.test(message)
    && /au moins égale à 1/i.test(message)
  ) {
    return t("commandes.form.erreurQuantite");
  }
  return message;
}

/**
 * Transforme les erreurs DRF en dictionnaire `champ -> message`.
 * `_global` regroupe `detail` et `non_field_errors`, à afficher en bannière.
 * Le traducteur optionnel localise les règles métier connues.
 */
export function erreursParChamp(erreur, t) {
  const donnees = erreur?.response?.data;
  const champs = {};
  if (!donnees || typeof donnees !== "object" || donnees instanceof Blob) return champs;

  Object.entries(donnees).forEach(([champ, valeur]) => {
    if (champ === "detail") return;
    const message = premierMessage(valeur);
    if (!message || estMessageTechnique(message)) return;
    const cleChamp = champ === "non_field_errors" ? "_global" : champ;
    champs[cleChamp] = traduireMessageChamp(cleChamp, message.trim(), t);
  });
  return champs;
}

/** Message `detail` lisible renvoyé par le backend, ou chaîne vide. */
export function detailBackend(erreur) {
  const donnees = erreur?.response?.data;
  if (!donnees || donnees instanceof Blob) return "";
  const message = typeof donnees === "string"
    ? donnees
    : premierMessage(donnees.detail);
  return estMessageTechnique(message) ? "" : message.trim();
}

/**
 * Analyse une erreur Axios et renvoie une description stable, indépendante
 * de l'écran : type, statut HTTP, erreurs de champ et indicateurs utiles.
 */
export function analyserErreurApi(erreur) {
  if (erreur?.code === "ERR_CANCELED" || erreur?.name === "CanceledError") {
    return { type: TYPES_ERREUR.ANNULE, statut: null, champs: {}, detail: "", estReseau: false };
  }

  // Pas de réponse : coupure réseau, serveur injoignable, délai dépassé.
  if (erreur && !erreur.response) {
    return {
      type: TYPES_ERREUR.RESEAU,
      statut: null,
      champs: {},
      detail: "",
      estReseau: true,
    };
  }

  const statut = erreur?.response?.status ?? null;
  const detail = detailBackend(erreur);
  let type = TYPE_PAR_STATUT[statut];

  if (!type) {
    if (statut >= 500) type = TYPES_ERREUR.SERVEUR;
    else if (statut >= 400) type = TYPES_ERREUR.VALIDATION;
    else type = TYPES_ERREUR.INCONNU;
  }

  return {
    type,
    statut,
    champs: erreursParChamp(erreur),
    detail,
    estReseau: false,
  };
}

/**
 * Message utilisateur à afficher en bannière.
 *
 * - messages métier du backend conservés (400, 403, 404, 409, 422, 429) ;
 * - messages techniques remplacés par une traduction générique ;
 * - 401 : session gérée par l'intercepteur Axios, texte court ;
 * - 500 / réseau : jamais de détail technique.
 *
 * @param {unknown} erreur erreur Axios
 * @param {(cle: string) => string} t fonction de traduction
 * @param {{ prefereDetail?: boolean, repli?: string, inclurePremierChamp?: boolean }} [options]
 *   `repli` : message spécifique à l'écran, utilisé quand le backend ne
 *   fournit pas de détail lisible (priorité : détail métier > repli > générique).
 *   `inclurePremierChamp` : utilise le premier message de champ lisible pour
 *   les écrans qui n'affichent pas eux-mêmes les erreurs DRF par champ.
 */
export function messageErreurApi(erreur, t, options = {}) {
  const { prefereDetail = true, repli = "", inclurePremierChamp = false } = options;
  const analyse = analyserErreurApi(erreur);

  if (analyse.type === TYPES_ERREUR.ANNULE) return "";

  const cle = CLES_MESSAGE[analyse.type];
  const generique = cle && typeof t === "function" ? t(cle) : "";

  const detailUtilisable =
    prefereDetail
    && analyse.detail
    && ![TYPES_ERREUR.SERVEUR, TYPES_ERREUR.RESEAU, TYPES_ERREUR.INCONNU].includes(analyse.type);

  if (detailUtilisable) return analyse.detail;
  if (inclurePremierChamp) {
    const champsTraduits = typeof t === "function"
      ? erreursParChamp(erreur, t)
      : analyse.champs;
    const premierChamp = Object.values(champsTraduits)[0];
    if (premierChamp) return premierChamp;
  }
  if (repli) return repli;
  return generique || analyse.detail || "Une erreur est survenue. Veuillez réessayer.";
}

/** Vrai si l'erreur correspond à une coupure réseau (proposition de réessai). */
export function estErreurReseau(erreur) {
  return analyserErreurApi(erreur).estReseau;
}

/** Vrai si la requête a été annulée volontairement (démontage, nouveau filtre). */
export function estRequeteAnnulee(erreur) {
  return analyserErreurApi(erreur).type === TYPES_ERREUR.ANNULE;
}
