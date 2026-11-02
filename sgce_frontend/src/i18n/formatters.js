/**
 * Formatage des dates et des nombres selon la langue affichée.
 *
 * Séparé de `LangueProvider` pour que ce module reste importable dans du code
 * sans composant React (exports PDF/Word, services…). La locale correspondant
 * à la langue courante est fournie par le hook `useLangue()`.
 */

/**
 * Locale de formatage des dates et des montants. Le malgache reprend la
 * présentation française, identique à celle des documents administratifs de
 * l'Imprimerie Nationale.
 */
export const LOCALES = { fr: "fr-FR", en: "en-GB", mg: "fr-FR" };

const LANGUE_DEFAUT = "fr";
export const VALEUR_VIDE = "—"; // tiret affiché lorsqu'une valeur est absente

/** Locale correspondant à une langue (« fr », « en », « mg »). */
export function localePour(langue) {
  return LOCALES[langue] || LOCALES[LANGUE_DEFAUT];
}

const localeOuDefaut = (locale) => locale || localePour(LANGUE_DEFAUT);

/** Clé localStorage où `LangueProvider` mémorise la langue choisie. */
export const CLE_STOCKAGE_LANGUE = "sgcfc_langue";

/**
 * Langue enregistrée par l'utilisateur, lue hors de tout composant React
 * (exports PDF/Word/Excel notamment). Renvoie la langue par défaut si le
 * stockage est indisponible.
 */
export function langueEnregistree() {
  try {
    return localStorage.getItem(CLE_STOCKAGE_LANGUE) || LANGUE_DEFAUT;
  } catch {
    return LANGUE_DEFAUT;
  }
}

/** Locale de la langue enregistrée : à utiliser hors composant React. */
export function localeEnregistree() {
  return localePour(langueEnregistree());
}

/** Date courte dans la locale courante, ou « — » si la valeur est vide. */
export function formaterDate(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleDateString(localeOuDefaut(locale));
}

/** Date + heure dans la locale courante, ou « — » si la valeur est vide. */
export function formaterDateHeure(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleString(localeOuDefaut(locale));
}

/** Date longue (« 05 mars 2026 ») dans la locale courante. */
export function formaterDateLongue(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleDateString(localeOuDefaut(locale), {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

/** Date courte (« 05 oct. 2026 ») dans la locale courante. */
export function formaterDateCourte(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleDateString(localeOuDefaut(locale), {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Heure seule (« 14:35 ») dans la locale courante. */
export function formaterHeure(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleTimeString(localeOuDefaut(locale), {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Nombre / montant formaté dans la locale courante, ou « — » si la valeur
 * n'est pas un nombre.
 */
export function formaterNombre(valeur, locale, options) {
  const nombre = Number(valeur);
  if (!Number.isFinite(nombre)) return VALEUR_VIDE;
  return nombre.toLocaleString(localeOuDefaut(locale), options);
}
