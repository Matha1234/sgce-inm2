/**
 * Description textuelle de la bande de prix de vente (RG36) — module 4,
 * constat C13.
 *
 * Une borne peut manquer sans que l'autre existe : une marge maximale
 * atteignant 100 % ne laisse aucun plafond possible (PV = PR / (1 - m/100)
 * diverge), et une marge minimale non renseignée ne laisse aucun plancher.
 * Ecrire « entre 1 000.00 et null » serait trompeur, taire la borne connue
 * ferait perdre une information dont l'Agent SDO a besoin avant de saisir un
 * prix. La phrase est donc choisie selon les bornes réellement disponibles.
 *
 * Les clés de phrases sont passées en paramètre : le même mécanisme sert pour
 * le lot (bande RG36) et pour les valeurs ramenées à l'exemplaire (décision
 * Q4), sans dupliquer la logique dans chaque page.
 */
export function decrirePlagePrix({ t, min, max, clePlage, cleMinSeul, cleMaxSeul, formater }) {
  if (min != null && max != null) {
    return t(clePlage, { min: formater(min), max: formater(max) });
  }
  if (min != null) {
    return t(cleMinSeul, { min: formater(min) });
  }
  if (max != null) {
    return t(cleMaxSeul, { max: formater(max) });
  }
  // Aucune borne exploitable : devis hors catalogue ou prix de revient nul.
  // L'appelant affiche son aide par défaut plutôt qu'une plage vide.
  return null;
}
