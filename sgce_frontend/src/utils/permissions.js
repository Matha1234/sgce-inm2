/**
 * Source unique des rôles et des règles d'affichage du frontend.
 *
 * Le backend reste l'autorité finale : ces helpers ne font que reproduire les
 * `permission_classes` réellement appliquées côté API, pour éviter qu'un menu
 * ou un bouton diverge de la règle serveur. L'Administrateur passe toujours,
 * comme dans `IsRole` (toutes les sous-classes l'incluent).
 */

export const ROLES = Object.freeze({
  ADMIN: "ADMIN",
  AGENT_SDO: "AGENT_SDO",
  CHEF_ATELIER: "CHEF_ATELIER",
  MAGASINIER: "MAGASINIER",
});

/** L'utilisateur est-il Administrateur ? */
export function estAdmin(utilisateur) {
  return utilisateur?.role === ROLES.ADMIN;
}

/**
 * L'utilisateur possède-t-il l'un des rôles demandés ?
 * L'Administrateur est toujours considéré autorisé (contrat `IsRole`).
 */
export function aLeRole(utilisateur, roles = []) {
  if (!utilisateur?.role) return false;
  if (utilisateur.role === ROLES.ADMIN) return true;
  return roles.includes(utilisateur.role);
}

/* ── Listes de rôles réutilisées par les routes et le menu ─────────────── */

export const ROLES_COMMANDES = [ROLES.AGENT_SDO];
export const ROLES_PRODUCTION = [ROLES.CHEF_ATELIER, ROLES.AGENT_SDO];
export const ROLES_STOCK = [ROLES.MAGASINIER];
// Backend : IsConsultControle = ADMIN, AGENT_SDO, CHEF_ATELIER.
export const ROLES_RENTABILITE = [ROLES.AGENT_SDO, ROLES.CHEF_ATELIER];
export const ROLES_ADMIN = [ROLES.ADMIN];

// Lecture ouverte à tout profil authentifié, comme les vues GET du backend.
export const ROLES_LECTURE_AUTHENTIFIEE = Object.values(ROLES);

// Le service d'annulation refuse EN_PRODUCTION, LIVREE et ANNULEE.
export const STATUTS_ANNULABLES = Object.freeze(["EN_ATTENTE", "DEVIS", "VALIDEE"]);

/* ── Capacités métier (miroir des permissions backend) ─────────────────── */

/** Lire commandes, dossiers et catalogue (IsAuthenticated côté backend). */
export function peutLireReference(utilisateur) {
  return aLeRole(utilisateur, ROLES_LECTURE_AUTHENTIFIEE);
}

/** Créer / modifier commandes, devis, estimations, factures (IsAgentSDO). */
export function peutGererCommercial(utilisateur) {
  return aLeRole(utilisateur, [ROLES.AGENT_SDO]);
}

/** Démarrer/suivre la production et écrire les étapes (IsChefAtelier). */
export function peutGererProduction(utilisateur) {
  return aLeRole(utilisateur, [ROLES.CHEF_ATELIER]);
}

/** Écrire une fiche de contrôle (créer, calculer, corriger, clôturer). */
export function peutEcrireControle(utilisateur) {
  return aLeRole(utilisateur, [ROLES.CHEF_ATELIER]);
}

/** Enregistrer des mouvements de stock (IsMagasinier). */
export function peutGererStock(utilisateur) {
  return aLeRole(utilisateur, [ROLES.MAGASINIER]);
}

/** Émettre des factures et enregistrer des paiements (IsAgentSDO). */
export function peutGererFacturation(utilisateur) {
  return aLeRole(utilisateur, [ROLES.AGENT_SDO]);
}

/** Consulter la rentabilité et les contrôles (IsConsultControle). */
export function peutVoirRentabilite(utilisateur) {
  return aLeRole(utilisateur, [ROLES.AGENT_SDO, ROLES.CHEF_ATELIER]);
}
