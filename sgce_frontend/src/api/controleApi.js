import axiosClient from "./axiosClient";

// --- Contrôle du prix de revient ---
export const listerControles = () => axiosClient.get("/controles/").then((r) => r.data);

// RG28 : un dossier peut porter plusieurs fiches (une par composant) —
// la liste complète est retournée, le composant NULL désigne le contrôle global.
export const recupererControlesParDossier = (dossierId) =>
  axiosClient
    .get("/controles/", { params: { dossier: dossierId } })
    .then((r) => {
      const data = Array.isArray(r.data) ? r.data : r.data.results || [];
      return data;
    });

export const creerControle = (donnees) =>
  axiosClient.post("/controles/", donnees).then((r) => r.data);

export const recupererTableauBordRentabilite = () =>
  axiosClient.get("/controles/tableau-bord/").then((r) => r.data);

// --- Module 8 : calcul automatique, correction auditée, clôture, analyse ---
// La fiche détaillée porte en plus le diagnostic d'analyse (comparaison
// réel/prévisionnel, sources, bloquants) que la liste omet volontairement.
export const recupererControle = (id) =>
  axiosClient.get(`/controles/${id}/`).then((r) => r.data);

// (Re)calcul des coûts réels depuis les sources (Chef d'atelier/Admin only).
export const calculerControle = (id) =>
  axiosClient.post(`/controles/${id}/calculer/`).then((r) => r.data);

// Correction manuelle justifiée : {champ, valeur, motif}. Auteur et date
// posés côté serveur — le client ne peut pas les imposer.
export const corrigerControle = (id, donnees) =>
  axiosClient.post(`/controles/${id}/corriger/`, donnees).then((r) => r.data);

// Clôture du contrôle — le backend la refuse si les données réelles
// obligatoires sont manquantes ou incohérentes (bloquants dans la 400).
export const cloturerControle = (id) =>
  axiosClient.post(`/controles/${id}/cloturer/`).then((r) => r.data);

// Analyse à la volée sans écriture : dossier obligatoire, composant optionnel.
export const analyserControle = (dossierId, composantId = null) =>
  axiosClient
    .get("/controles/analyse/", {
      params: composantId ? { dossier: dossierId, composant: composantId } : { dossier: dossierId },
    })
    .then((r) => r.data);
