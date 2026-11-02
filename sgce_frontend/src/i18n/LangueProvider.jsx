import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

import { DICTIONNAIRES, LANGUES } from "./dictionnaire";
import { CLE_STOCKAGE_LANGUE, localePour } from "./formatters";

const LANGUE_DEFAUT = "fr";

const LangueContexte = createContext(null);

/** Lit une clé « a.b.c » dans un objet imbriqué. */
function lire(objet, chemin) {
  return chemin.split(".").reduce((valeur, cle) => (
    valeur === null || valeur === undefined ? undefined : valeur[cle]
  ), objet);
}

/** Remplace les jetons {nom} d'un texte par les valeurs fournies. */
function interpoler(texte, valeurs) {
  if (!valeurs) return texte;
  return Object.entries(valeurs).reduce(
    (resultat, [cle, valeur]) => resultat.split(`{${cle}}`).join(String(valeur ?? "")),
    texte
  );
}

function langueInitiale() {
  try {
    const stockee = localStorage.getItem(CLE_STOCKAGE_LANGUE);
    if (stockee && DICTIONNAIRES[stockee]) return stockee;
  } catch {
    // localStorage indisponible : on garde la langue par défaut
  }
  return LANGUE_DEFAUT;
}

/**
 * Fournit la langue courante et la fonction de traduction `t(cle, valeurs)`.
 * La langue choisie est conservée dans localStorage et appliquée à
 * `<html lang="…">` pour l'accessibilité.
 */
export function LangueProvider({ children }) {
  const [langue, setLangue] = useState(langueInitiale);

  useEffect(() => {
    try {
      localStorage.setItem(CLE_STOCKAGE_LANGUE, langue);
    } catch {
      // stockage indisponible : le choix reste valable pour la session
    }
    document.documentElement.lang = langue;
  }, [langue]);

  const t = useCallback((cle, valeurs) => {
    const texte = lire(DICTIONNAIRES[langue], cle);
    if (typeof texte === "string") return interpoler(texte, valeurs);
    // Repli sur le français si la clé n'existe pas dans la langue choisie.
    const repli = lire(DICTIONNAIRES[LANGUE_DEFAUT], cle);
    if (typeof repli === "string") return interpoler(repli, valeurs);
    return cle;
  }, [langue]);

  const changerLangue = useCallback((code) => {
    if (DICTIONNAIRES[code]) setLangue(code);
  }, []);

  /**
   * Libellé d'une donnée de référence (rôle, statut, nature…) à partir de son
   * code technique. `libelles` fournit les libellés français de secours quand
   * le code n'existe pas dans le dictionnaire (valeur ajoutée en base).
   */
  const tRef = useCallback((prefixe, valeur, libelles = {}) => {
    if (valeur == null || valeur === "") return "";
    const cle = `${prefixe}.${valeur}`;
    const texte = lire(DICTIONNAIRES[langue], cle) ?? lire(DICTIONNAIRES[LANGUE_DEFAUT], cle);
    if (typeof texte === "string") return texte;
    return libelles[valeur] ?? String(valeur);
  }, [langue]);

  const locale = localePour(langue);

  const valeur = useMemo(
    () => ({ langue, changerLangue, t, tRef, locale, langues: LANGUES }),
    [langue, changerLangue, t, tRef, locale]
  );

  return <LangueContexte.Provider value={valeur}>{children}</LangueContexte.Provider>;
}

// eslint-disable-next-line react/only-export-components -- hook exposé avec son provider
export function useLangue() {
  const contexte = useContext(LangueContexte);
  if (!contexte) {
    throw new Error("useLangue doit être utilisé sous <LangueProvider>.");
  }
  return contexte;
}
