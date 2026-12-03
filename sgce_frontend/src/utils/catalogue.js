/**
 * Valeurs de préremplissage d'une ligne d'opération à partir des opérations
 * déjà présentes dans les gammes du catalogue.
 *
 * Le formulaire du catalogue ne saisit plus de libellé libre : l'administrateur
 * choisit une opération existante et le poste, le temps et le type de charge
 * sont repris de la ligne de catalogue la plus récente (endpoint
 * /api/catalogue/operations/). Aucun référentiel supplémentaire n'est créé.
 */
export function valeursOperationDepuisCatalogue(operations, libelle) {
  const operation = (operations || []).find((entree) => entree.libelle === libelle);
  if (!operation) return null;
  return {
    poste: operation.poste == null ? "" : String(operation.poste),
    temps_unitaire: operation.temps_unitaire == null ? "" : String(operation.temps_unitaire),
    type_charge: operation.type_charge || "VARIABLE",
  };
}
