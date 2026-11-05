export const ROLES = {
  ADMIN: "ADMIN",
  AGENT_SDO: "AGENT_SDO",
  CHEF_ATELIER: "CHEF_ATELIER",
  MAGASINIER: "MAGASINIER",
};

export const LIBELLES_ROLES = {
  ADMIN: "Administrateur",
  AGENT_SDO: "Agent SDO",
  CHEF_ATELIER: "Chef d'atelier",
  MAGASINIER: "Magasinier",
};

export const COULEURS_ROLES = {
  ADMIN: "#6A1B9A",
  AGENT_SDO: "#1565C0",
  CHEF_ATELIER: "#EF6C00",
  MAGASINIER: "#2E7D32",
};

export const LIBELLES_STATUT_COMMANDE = {
  EN_ATTENTE: "En attente",
  DEVIS: "Devis en cours",
  VALIDEE: "Validée",
  EN_PRODUCTION: "En production",
  LIVREE: "Livrée",
  ANNULEE: "Annulée",
};

export const COULEURS_STATUT_COMMANDE = {
  EN_ATTENTE: "default",
  DEVIS: "info",
  VALIDEE: "primary",
  EN_PRODUCTION: "warning",
  LIVREE: "success",
  ANNULEE: "error",
};

export const LIBELLES_NATURE_COMMANDE = {
  SUR_CONFECTION: "Sur confection (sur-mesure)",
  STANDARDISEE: "Standardisée (prix fixe)",
};

export const LIBELLES_STATUT_PRODUCTION = {
  CREE: "Créé",
  EN_COURS: "En cours",
  TERMINE: "Terminé",
};

export const LIBELLES_STATUT_ETAPE = {
  A_FAIRE: "À faire",
  EN_COURS: "En cours",
  TERMINEE: "Terminée",
};

export const LIBELLES_STATUT_EXECUTION = {
  PLANIFIEE: "Planifiée",
  EN_COURS: "En cours",
  EXECUTEE: "Exécutée",
};

// Repli français si le dictionnaire ne couvre pas le code. Module 4
// (décision Q9) : la qualification compare la marge réelle à la marge CIBLE ;
// « déficitaire » était faux (une marge positive peut rester sous la cible).
export const LIBELLES_RESULTAT_CONTROLE = {
  SOUS_MARGE: "Sous la marge cible",
  DANS_LA_NORME: "Conforme à la marge cible",
  SUR_MARGE: "Au-dessus de la marge cible",
};

export const COULEURS_RESULTAT_CONTROLE = {
  SOUS_MARGE: "error",
  DANS_LA_NORME: "success",
  SUR_MARGE: "warning",
};

// Module 8 (§8) : cycle de vie propre à la fiche de contrôle — distinct du
// `resultat` de rentabilité. Une fiche CLOTURE protège ses valeurs (ni
// recalcul ni correction), comme le verrouille le backend.
export const LIBELLES_STATUT_CONTROLE = {
  EN_COURS: "En cours",
  CLOTURE: "Clôturé",
};

export const COULEURS_STATUT_CONTROLE = {
  EN_COURS: "warning",
  CLOTURE: "success",
};

// Module 8 (§3/§4) : source de valorisation renvoyée par le backend pour
// chaque ligne de coût réel — code technique -> libellé via le dictionnaire.
export const LIBELLES_VALORISATION = {
  historique: "valeur historique figée",
  anterieure: "valeur antérieure au tarif courant",
  courante: "valeur courante (non figée à la date)",
  absente: "valeur absente",
};
