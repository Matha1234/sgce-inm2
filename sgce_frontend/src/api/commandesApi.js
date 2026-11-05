import axiosClient from "./axiosClient";

// --- Organismes clients ---
// params optionnels (Module 10) : { nif_stat } recherche normalisée,
// { recherche } sous-chaine sur nom/NIF/telephone/email/contact.
export const listerOrganismes = (params) =>
  axiosClient.get("/organismes/", { params }).then((r) => r.data);
export const recupererOrganisme = (id) => axiosClient.get(`/organismes/${id}/`).then((r) => r.data);
export const creerOrganisme = (donnees) => axiosClient.post("/organismes/", donnees).then((r) => r.data);
export const modifierOrganisme = (id, donnees) =>
  axiosClient.patch(`/organismes/${id}/`, donnees).then((r) => r.data);
export const supprimerOrganisme = (id) => axiosClient.delete(`/organismes/${id}/`).then((r) => r.data);
// Module 11 (§7) : clients existants au nom semblable. Propositions uniquement —
// la ressemblance de nom ne bloque jamais la creation, la verification reelle
// reste le NIF/STAT cote serveur.
export const suggererOrganismesParNom = (nom) =>
  axiosClient.get("/organismes/similaires/", { params: { nom } }).then((r) => r.data);

// --- Clients rattaches a un organisme (Module 12) ---
// Deuxieme niveau du referentiel. params optionnels : { organisme } (requis pour
// ne charger que les clients d'un organisme), { recherche }, { nif_stat }.
export const listerClients = (params) =>
  axiosClient.get("/clients/", { params }).then((r) => r.data);
export const recupererClient = (id) => axiosClient.get(`/clients/${id}/`).then((r) => r.data);
export const creerClient = (donnees) => axiosClient.post("/clients/", donnees).then((r) => r.data);
export const modifierClient = (id, donnees) =>
  axiosClient.patch(`/clients/${id}/`, donnees).then((r) => r.data);
export const supprimerClient = (id) => axiosClient.delete(`/clients/${id}/`).then((r) => r.data);
// Suggestions de clients existants *dans un organisme* au nom semblable (§6) :
// indicatif uniquement, la verification reelle reste le NIF/STAT cote serveur.
export const suggererClientsParNom = (nom, organisme) =>
  axiosClient.get("/clients/similaires/", { params: { nom, organisme } }).then((r) => r.data);

// --- Commandes ---
// UC-14 : ?organisme=<id> pour l'historique des commandes/devis d'un client.
export const listerCommandes = (params) => axiosClient.get("/commandes/", { params }).then((r) => r.data);
export const recupererCommande = (id) => axiosClient.get(`/commandes/${id}/`).then((r) => r.data);
export const creerCommande = (donnees) => axiosClient.post("/commandes/", donnees).then((r) => r.data);
export const modifierCommande = (id, donnees) =>
  axiosClient.patch(`/commandes/${id}/`, donnees).then((r) => r.data);
// P2 : annulation d'une commande. Le statut `statut` restant en lecture seule
// dans le serializer, seul ce point d'entrée l'atteint ; le serveur libère au
// passage les quantités réservées pour cette commande (RG34).
export const annulerCommande = (id) =>
  axiosClient.post(`/commandes/${id}/annuler/`).then((r) => r.data);

// --- Devis ---
// GET /api/devis/ — liste (filtres : ?commande=<id>, ?valide=true|false)
export const listerDevis = (params) =>
  axiosClient.get("/devis/", { params }).then((r) => r.data);
export const creerDevis = (donnees) => axiosClient.post("/devis/", donnees).then((r) => r.data);
export const recupererDevis = (id) => axiosClient.get(`/devis/${id}/`).then((r) => r.data);
export const modifierDevis = (id, donnees) => axiosClient.patch(`/devis/${id}/`, donnees).then((r) => r.data);

// --- Ateliers ---
export const listerAteliers = () => axiosClient.get("/ateliers/").then((r) => r.data);

// --- Dossiers de fabrication ---
export const listerDossiers = () => axiosClient.get("/dossiers/").then((r) => r.data);
export const recupererDossier = (id) => axiosClient.get(`/dossiers/${id}/`).then((r) => r.data);
export const creerDossier = (donnees) => axiosClient.post("/dossiers/", donnees).then((r) => r.data);
export const modifierDossier = (id, donnees) =>
  axiosClient.patch(`/dossiers/${id}/`, donnees).then((r) => r.data);

// --- Etapes de production ---
export const listerEtapes = () => axiosClient.get("/etapes/").then((r) => r.data);
export const creerEtape = (donnees) => axiosClient.post("/etapes/", donnees).then((r) => r.data);
export const modifierEtape = (id, donnees) => axiosClient.patch(`/etapes/${id}/`, donnees).then((r) => r.data);

// --- Stock ---
export const listerArticles = () => axiosClient.get("/articles/").then((r) => r.data);
export const recupererArticle = (id) => axiosClient.get(`/articles/${id}/`).then((r) => r.data);
export const creerArticle = (donnees) => axiosClient.post("/articles/", donnees).then((r) => r.data);
export const modifierArticle = (id, donnees) =>
  axiosClient.patch(`/articles/${id}/`, donnees).then((r) => r.data);

export const listerMouvements = () => axiosClient.get("/mouvements/").then((r) => r.data);
export const creerMouvement = (donnees) => axiosClient.post("/mouvements/", donnees).then((r) => r.data);

// --- Facturation ---
export const listerFactures = () => axiosClient.get("/factures/").then((r) => r.data);
export const creerFacture = (donnees) => axiosClient.post("/factures/", donnees).then((r) => r.data);
// P2 : une facture émise reste immuable, seul son statut de paiement évolue.
// Module 9 : `donnees` peut être un objet JSON {statut_paiement} ou un
// FormData enrichi (date, référence, mode, motif, justificatif) — le backend
// journalise chaque constatation dans l'historique des encaissements.
export const modifierStatutPaiement = (id, donnees) =>
  axiosClient.patch(`/factures/${id}/`, donnees).then((r) => r.data);
// Module 9 : historique des constatations d'une facture (lecture seule).
export const listerEncaissements = (factureId) =>
  axiosClient.get(`/factures/${factureId}/encaissements/`).then((r) => r.data);
// Module 9 (§7) : le justificatif n'est jamais public — téléchargement
// authentifié uniquement (rôle facturation côté backend). Renvoie la réponse
// complète : l'en-tête Content-Disposition porte le nom réel du fichier.
export const telechargerJustificatifEncaissement = (factureId, encaissementId) =>
  axiosClient.get(`/factures/${factureId}/encaissements/${encaissementId}/justificatif/`, {
    responseType: "blob",
  });

// --- Options de devis (RG33) — personnalisation sur-mesure ---
export const listerOptionsDevis = (devisId) =>
  axiosClient.get("/options-devis/", { params: devisId ? { devis: devisId } : undefined }).then((r) => r.data);
export const creerOptionDevis = (donnees) => axiosClient.post("/options-devis/", donnees).then((r) => r.data);
export const modifierOptionDevis = (id, donnees) =>
  axiosClient.patch(`/options-devis/${id}/`, donnees).then((r) => r.data);
export const supprimerOptionDevis = (id) => axiosClient.delete(`/options-devis/${id}/`).then((r) => r.data);

// --- Détail matière/opération du devis (RG39) ---
export const listerLignesMatiereDevis = (ligneDevisId) =>
  axiosClient
    .get("/lignes-matiere-devis/", { params: ligneDevisId ? { ligne_devis: ligneDevisId } : undefined })
    .then((r) => r.data);
export const modifierLigneMatiereDevis = (id, donnees) =>
  axiosClient.patch(`/lignes-matiere-devis/${id}/`, donnees).then((r) => r.data);
export const supprimerLigneMatiereDevis = (id) =>
  axiosClient.delete(`/lignes-matiere-devis/${id}/`).then((r) => r.data);

export const listerLignesOperationDevis = (ligneDevisId) =>
  axiosClient
    .get("/lignes-operation-devis/", { params: ligneDevisId ? { ligne_devis: ligneDevisId } : undefined })
    .then((r) => r.data);
export const modifierLigneOperationDevis = (id, donnees) =>
  axiosClient.patch(`/lignes-operation-devis/${id}/`, donnees).then((r) => r.data);
export const supprimerLigneOperationDevis = (id) =>
  axiosClient.delete(`/lignes-operation-devis/${id}/`).then((r) => r.data);

// --- Exécutions d'opération (RG35, RG38) — temps réel saisi par le Chef d'atelier ---
export const listerExecutionsOperation = (dossierId) =>
  axiosClient
    .get("/executions-operation/", { params: dossierId ? { dossier: dossierId } : undefined })
    .then((r) => r.data);
export const creerExecutionOperation = (donnees) =>
  axiosClient.post("/executions-operation/", donnees).then((r) => r.data);
export const modifierExecutionOperation = (id, donnees) =>
  axiosClient.patch(`/executions-operation/${id}/`, donnees).then((r) => r.data);
// Module 7 : actions reelles d'execution. Le backend garde les transitions
// (demarrer/terminer) et la validation du Chef d'atelier — l'interface ne fait
// que declencher l'action ; les horodatages viennent du serveur.
export const demarrerExecutionOperation = (id) =>
  axiosClient.post(`/executions-operation/${id}/demarrer/`).then((r) => r.data);
export const terminerExecutionOperation = (id) =>
  axiosClient.post(`/executions-operation/${id}/terminer/`).then((r) => r.data);
export const validerExecutionOperation = (id) =>
  axiosClient.post(`/executions-operation/${id}/valider/`).then((r) => r.data);