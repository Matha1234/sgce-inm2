import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton,
  MenuItem, Paper, Stack, TextField, Tooltip, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import CategoryIcon from "@mui/icons-material/Category";
import HistoryIcon from "@mui/icons-material/History";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import { alpha } from "@mui/material/styles";
import { useSelector } from "react-redux";

import {
  creerComposant, creerFamille, creerLigneMatiere, creerLigneOperation,
  creerPosteDeCharge, creerProduit, listerFamilles, listerPostesDeCharge,
  listerProduits, modifierPosteDeCharge, modifierProduit, recupererProduit,
  supprimerComposant, supprimerFamille, supprimerLigneMatiere,
  supprimerLigneOperation, supprimerProduit,
} from "../api/catalogueApi";
import { listerArticles } from "../api/commandesApi";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import ConfirmDialog from "../components/common/ConfirmDialog";
import HistoriqueValeursDialog from "../components/common/HistoriqueValeursDialog";
import { useNotifier } from "../components/common/Notifier";
import BoutonExport from "../components/common/BoutonExport";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDate, formaterNombre } from "../i18n/formatters";

// Libellés français de référence du catalogue : ils ne servent plus que de
// repli quand un code n'est pas encore traduit dans le dictionnaire (tRef).

const LIBELLES_FAMILLE = {
  FEUILLE_VOLANTE: "Feuille volante",
  BROCHURE: "Brochure",
  MAGAZINE_LIVRE: "Magazine / Livre / Agenda",
  CARNET_REGISTRE: "Carnet de factures / Registre",
};

const LIBELLES_TYPE_POSTE = {
  MACHINE: "Machine (amortissement + électricité)",
  MANUEL: "Manuel (main-d'œuvre directe)",
};

const LIBELLES_TYPE_CHARGE = {
  FIXE: "Fixe",
  VARIABLE: "Variable",
};

function normaliser(d) {
  return Array.isArray(d) ? d : d.results || [];
}

export default function CataloguePage() {
  const { afficherSucces } = useNotifier();
  const { t, tRef, locale } = useLangue();
  const { utilisateur } = useSelector((state) => state.auth);
  // Les écritures du catalogue sont réservées à l'Administrateur (vue
  // LectureOuAdminMixin). L'historique, lui, se consulte quel que soit le
  // rôle authentifié : la consultation n'est jamais masquée.
  const estAdmin = utilisateur?.role === "ADMIN";
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [familles, setFamilles] = useState([]);
  const [produits, setProduits] = useState([]);
  const [articles, setArticles] = useState([]);
  const [postesDeCharge, setPostesDeCharge] = useState([]);

  const [produitSelectionne, setProduitSelectionne] = useState(null);
  const [chargementDetail, setChargementDetail] = useState(false);

  const [dialogueFamille, setDialogueFamille] = useState(false);
  const [nouvelleFamille, setNouvelleFamille] = useState({ nom: "FEUILLE_VOLANTE" });
  const [dialogueProduit, setDialogueProduit] = useState(false);
  const [nouveauProduit, setNouveauProduit] = useState({
    famille: "", nom: "", reference: "", marge_min: "", marge_max: "",
  });
  // P3 : `modifierProduit` n'était appelé nulle part. La fiche du produit
  // (nom, référence, description, fourchette de marge RG36, caractère actif)
  // ne pouvait qu'être créée puis supprimée : une coquille dans un nom ou une
  // marge mal réglée obligeait à détruire le produit et son historique de
  // devis. L'écriture reste réservée à l'Administrateur (vue catalogue).
  const [produitEnEdition, setProduitEnEdition] = useState(null);
  const [enCoursProduit, setEnCoursProduit] = useState(false);
  // Erreur propre au dialogue : l'Alerte de la page est hors champ de vision
  // quand le dialogue est ouvert, et un refus RG36 doit rester visible.
  const [erreurEditionProduit, setErreurEditionProduit] = useState("");
  const [dialoguePoste, setDialoguePoste] = useState(false);
  const [nouveauPoste, setNouveauPoste] = useState({
    nom: "", type_poste: "MACHINE", cout_horaire: "",
  });
  // Module 3 : le coût horaire d'un poste n'avait aucune interface de
  // correction (seule la création existait) alors qu'il entre dans le calcul
  // du prix de revient (RG27). L'édition est ici, la consultation de
  // l'historique reste ouverte à tous.
  const [posteEnEdition, setPosteEnEdition] = useState(null);
  const [enCoursPoste, setEnCoursPoste] = useState(false);
  const [historique, setHistorique] = useState(null);

  const [nouveauComposant, setNouveauComposant] = useState({ ordre: "", designation: "" });
  const [nouvelleLigneMatiere, setNouvelleLigneMatiere] = useState({});
  const [nouvelleLigneOperation, setNouvelleLigneOperation] = useState({});
  const [confirmationSuppression, setConfirmationSuppression] = useState(null);

  const charger = async () => {
    setChargement(true);
    try {
      const [f, p, a, postes] = await Promise.all([
        listerFamilles(), listerProduits(), listerArticles(), listerPostesDeCharge(),
      ]);
      setFamilles(normaliser(f));
      setProduits(normaliser(p));
      setArticles(normaliser(a));
      setPostesDeCharge(normaliser(postes));
    } catch {
      setErreur(t("catalogue.erreurChargement"));
    } finally {
      setChargement(false);
    }
  };

  useEffect(() => { charger(); }, []);

  const ouvrirProduit = async (id) => {
    setChargementDetail(true);
    try {
      const detail = await recupererProduit(id);
      setProduitSelectionne(detail);
    } catch {
      setErreur(t("catalogue.erreurChargementProduit"));
    } finally {
      setChargementDetail(false);
    }
  };

  const ouvrirEditionProduit = (produit) => {
    setErreurEditionProduit("");
    setProduitEnEdition({
      id: produit.id,
      nom: produit.nom || "",
      reference: produit.reference || "",
      description: produit.description || "",
      marge_min: produit.marge_min == null ? "" : String(produit.marge_min),
      marge_max: produit.marge_max == null ? "" : String(produit.marge_max),
      actif: produit.actif !== false,
    });
  };

  const gererModificationProduit = async () => {
    setErreurEditionProduit("");
    setEnCoursProduit(true);
    try {
      // La famille est volontairement absente : `famille` détermine le mode de
      // calcul des coûts (RG25) et le serializer la laisse modifiable, mais
      // changer de famille sans revoir les composants rendrait la nomenclature
      // incohérente. L'Administrateur crée donc un nouveau produit.
      const maj = await modifierProduit(produitEnEdition.id, {
        nom: produitEnEdition.nom.trim(),
        reference: produitEnEdition.reference.trim(),
        description: produitEnEdition.description.trim(),
        marge_min: produitEnEdition.marge_min === "" ? null : produitEnEdition.marge_min,
        marge_max: produitEnEdition.marge_max === "" ? null : produitEnEdition.marge_max,
        actif: produitEnEdition.actif,
      });
      afficherSucces(t("catalogue.produitModifie", { nom: maj.nom }));
      setProduitEnEdition(null);
      await rafraichirProduitOuvert();
    } catch (err) {
      const donnees = err.response?.data;
      setErreurEditionProduit(
        donnees?.marge_max?.[0]
        || donnees?.marge_min?.[0]
        || t("catalogue.erreurProduitModifie")
      );
    } finally {
      setEnCoursProduit(false);
    }
  };

  const rafraichirProduitOuvert = async () => {
    if (produitSelectionne?.id) await ouvrirProduit(produitSelectionne.id);
    await charger();
  };

  const gererCreationFamille = async () => {
    try {
      await creerFamille(nouvelleFamille);
      afficherSucces(t("catalogue.familleCreee"));
      setDialogueFamille(false);
      setNouvelleFamille({ nom: "FEUILLE_VOLANTE" });
      charger();
    } catch {
      setErreur(t("catalogue.erreurFamilleCreee"));
    }
  };

  const gererCreationProduit = async () => {
    try {
      const cree = await creerProduit({
        famille: nouveauProduit.famille,
        nom: nouveauProduit.nom,
        reference: nouveauProduit.reference || "",
        marge_min: nouveauProduit.marge_min || null,
        marge_max: nouveauProduit.marge_max || null,
      });
      afficherSucces(t("catalogue.produitCree", { nom: cree.nom }));
      setDialogueProduit(false);
      setNouveauProduit({ famille: "", nom: "", reference: "", marge_min: "", marge_max: "" });
      await charger();
      ouvrirProduit(cree.id);
    } catch {
      setErreur(t("catalogue.erreurProduitCree"));
    }
  };

  const gererCreationPoste = async () => {
    try {
      await creerPosteDeCharge(nouveauPoste);
      afficherSucces(t("catalogue.posteCree"));
      setDialoguePoste(false);
      setNouveauPoste({ nom: "", type_poste: "MACHINE", cout_horaire: "" });
      charger();
    } catch {
      setErreur(t("catalogue.erreurPosteCree"));
    }
  };

  const ouvrirEditionPoste = (poste) => setPosteEnEdition({
    id: poste.id,
    nom: poste.nom || "",
    type_poste: poste.type_poste || "MACHINE",
    cout_horaire: poste.cout_horaire == null ? "" : String(poste.cout_horaire),
    justification: "",
  });

  const gererModificationPoste = async () => {
    setEnCoursPoste(true);
    try {
      // Seul le coût horaire est envoyé : le nom et le type du poste
      // n'entrent pas dans l'historique des coûts, et une coquille se
      // corrige sans risque sur les nomenclatures déjà utilisées.
      await modifierPosteDeCharge(posteEnEdition.id, {
        cout_horaire: posteEnEdition.cout_horaire,
        justification: posteEnEdition.justification.trim(),
      });
      afficherSucces(t("catalogue.posteModifie", { nom: posteEnEdition.nom }));
      setPosteEnEdition(null);
      await charger();
    } catch {
      setErreur(t("catalogue.erreurPosteModifie"));
    } finally {
      setEnCoursPoste(false);
    }
  };

  // Ouverture de l'historique : le dialogue recharge lui-même les entrées.
  const voirHistorique = (cibles, cibleId, objetNom, valeursCourantes) =>
    setHistorique({ cibles, cibleId, objetNom, valeursCourantes });

  const gererAjoutComposant = async () => {
    try {
      await creerComposant({
        produit: produitSelectionne.id,
        ordre: Number(nouveauComposant.ordre),
        designation: nouveauComposant.designation,
      });
      afficherSucces(t("catalogue.composantAjoute"));
      setNouveauComposant({ ordre: "", designation: "" });
      rafraichirProduitOuvert();
    } catch (err) {
      setErreur(err.response?.data?.ordre?.[0] || t("catalogue.erreurComposantAjout"));
    }
  };

  const gererAjoutLigneMatiere = async (composantId) => {
    const valeurs = nouvelleLigneMatiere[composantId] || {};
    if (!valeurs.article || !valeurs.quantite_unitaire) return;
    try {
      await creerLigneMatiere({
        composant: composantId,
        article: valeurs.article,
        quantite_unitaire: valeurs.quantite_unitaire,
        type_charge: valeurs.type_charge || "VARIABLE",
        formule_calcul: valeurs.formule_calcul || "",
      });
      afficherSucces(t("catalogue.matiereAjoutee"));
      setNouvelleLigneMatiere((s) => ({ ...s, [composantId]: {} }));
      rafraichirProduitOuvert();
    } catch {
      setErreur(t("catalogue.erreurMatiereAjout"));
    }
  };

  const gererAjoutLigneOperation = async (composantId) => {
    const valeurs = nouvelleLigneOperation[composantId] || {};
    if (!valeurs.poste || !valeurs.libelle || !valeurs.temps_unitaire) return;
    try {
      await creerLigneOperation({
        composant: composantId,
        poste: valeurs.poste,
        libelle: valeurs.libelle,
        temps_unitaire: valeurs.temps_unitaire,
        type_charge: valeurs.type_charge || "VARIABLE",
        formule_calcul: valeurs.formule_calcul || "",
      });
      afficherSucces(t("catalogue.operationAjoutee"));
      setNouvelleLigneOperation((s) => ({ ...s, [composantId]: {} }));
      rafraichirProduitOuvert();
    } catch {
      setErreur(t("catalogue.erreurOperationAjout"));
    }
  };

  const demanderSuppression = (type, id, nom) => setConfirmationSuppression({ type, id, nom });

  const confirmerSuppression = async () => {
    const cible = confirmationSuppression;
    if (!cible) return;
    setConfirmationSuppression(null);
    try {
      switch (cible.type) {
        case "famille":
          await supprimerFamille(cible.id);
          afficherSucces(t("catalogue.familleSupprimee"));
          charger();
          break;
        case "produit":
          await supprimerProduit(cible.id);
          setProduitSelectionne(null);
          afficherSucces(t("catalogue.produitSupprime"));
          charger();
          break;
        case "composant":
          await supprimerComposant(cible.id);
          rafraichirProduitOuvert();
          afficherSucces(t("catalogue.composantSupprime"));
          break;
        case "ligneMatiere":
          await supprimerLigneMatiere(cible.id);
          rafraichirProduitOuvert();
          afficherSucces(t("catalogue.matiereSupprimee"));
          break;
        case "ligneOperation":
          await supprimerLigneOperation(cible.id);
          rafraichirProduitOuvert();
          afficherSucces(t("catalogue.operationSupprimee"));
          break;
        default:
          return;
      }
    } catch {
      setErreur(t("catalogue.erreurSuppression"));
    }
  };

  if (chargement) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, mt: 12 }}>
        <CircularProgress />
        <Typography variant="body2" color="text.secondary">{t("catalogue.chargement")}</Typography>
      </Box>
    );
  }

  return (
    <Box>
      <PageHeader
        icone={<CategoryIcon />}
        titre={t("catalogue.titre")}
        sousTitre={t("catalogue.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
        action={
          <BoutonExport
            surExcel={async () => {
              const e = await import("../utils/exportateur");
              await e.exporterExcel({
                fichier: `Catalogue_${Date.now()}.xlsx`,
                feuilles: [{
                  nom: t("catalogue.export.feuilleProduits"),
                  titre: t("catalogue.titre"),
                  meta: e.metaEdition(produits.length, t("catalogue.export.document"), t, locale),
                  colonnes: [
                    e.colonne(t("catalogue.export.colProduit"), "nom", "left"),
                    e.colonnePerso(t("catalogue.export.colFamille"), (p) => tRef("famillesCatalogue", p.famille_nom, LIBELLES_FAMILLE), "left"),
                    e.colonnePerso(t("catalogue.export.colComposants"), (p) => String(p.nombre_composants)),
                    e.colonnePerso(t("catalogue.export.colActif"), (p) => (p.actif ? t("commun.oui") : t("commun.non"))),
                  ],
                  lignes: produits,
                }],
              });
            }}
            libelle={t("commun.exporter")}
            taille="small"
          />
        }
      />

      {erreur && (
        <Alert severity="warning" sx={{ mb: 1.5 }} onClose={() => setErreur("")}>
          {erreur}
        </Alert>
      )}      
      <Box>
        <Grid container spacing={2} alignItems="flex-start">
          {/* ========== COLONNE GAUCHE ========== */}
          <Grid size={{ xs: 12, md: 4 }}>
            <Stack spacing={2}>
              <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
                <Stack
                  direction="row"
                  justifyContent="space-between"
                  alignItems="center"
                  sx={{
                    px: 2,
                    py: 1.25,
                    bgcolor: "action.hover",
                    borderBottom: "1px solid",
                    borderColor: "divider",
                    width: "100%",
                    boxSizing: "border-box",
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {t("catalogue.produits", { n: formaterNombre(produits.length, locale) })}
                  </Typography>
                  <Button
                    size="small"
                    startIcon={<AddIcon fontSize="small" />}
                    onClick={() => setDialogueProduit(true)}
                    sx={{ flexShrink: 0, ml: "auto" }}
                  >
                    {t("catalogue.nouveau")}
                  </Button>
                </Stack>
                <Box sx={{ maxHeight: 380, overflow: "auto" }}>
                  {produits.length === 0 ? (
                    <Typography variant="body2" color="text.disabled" sx={{ p: 2.5, textAlign: "center" }}>
                      {t("catalogue.aucunProduit")}
                    </Typography>
                  ) : (
                    produits.map((p) => (
                      <Box
                        key={p.id}
                        onClick={() => ouvrirProduit(p.id)}
                        sx={{
                          px: 2, py: 1.35, cursor: "pointer",
                          borderBottom: "1px solid", borderColor: "divider",
                          bgcolor: produitSelectionne?.id === p.id
                            ? (theme) => alpha(theme.palette.primary.main, 0.12)
                            : "transparent",
                          borderLeft: "3px solid",
                          borderLeftColor: produitSelectionne?.id === p.id ? "primary.main" : "transparent",
                          "&:hover": { bgcolor: "action.hover" },
                        }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{p.nom}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block">
                          {tRef("famillesCatalogue", p.famille_nom, LIBELLES_FAMILLE)}
                        </Typography>
                        <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.25 }}>
                          <Typography variant="caption" color="text.disabled">
                            {t("catalogue.composantsCount", { n: p.nombre_composants, s: p.nombre_composants > 1 ? "s" : "" })}
                          </Typography>
                          {!p.actif && (
                            <Chip label={t("catalogue.inactif")} size="small" variant="outlined" sx={{ height: 18, fontSize: 10 }} />
                          )}
                        </Stack>
                      </Box>
                    ))
                  )}
                </Box>
              </Paper>

              <Paper
                variant="outlined"
                sx={{
                  borderRadius: 2,
                  p: 2,
                  overflow: "hidden",
                  width: "100%",
                  boxSizing: "border-box",
                }}
              >
                <Stack
                  direction="row"
                  justifyContent="space-between"
                  alignItems="center"
                  sx={{ mb: 1.5, width: "100%" }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {t("catalogue.familles")}
                  </Typography>
                  <Button
                    size="small"
                    startIcon={<AddIcon fontSize="small" />}
                    onClick={() => setDialogueFamille(true)}
                    sx={{ flexShrink: 0, ml: "auto" }}
                  >
                    {t("catalogue.ajouter")}
                  </Button>
                </Stack>

                {/* Les chips restent DANS le cadre */}
                <Box
                  sx={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 1,
                    width: "100%",
                    maxWidth: "100%",
                    overflow: "hidden",
                    boxSizing: "border-box",
                  }}
                >
                  {familles.length === 0 ? (
                    <Typography variant="caption" color="text.disabled">
                      {t("catalogue.aucuneFamille")}
                    </Typography>
                  ) : (
                    familles.map((f) => (
                      <Chip
                        key={f.id}
                        label={tRef("famillesCatalogue", f.nom, LIBELLES_FAMILLE)}
                        size="small"
                        variant="outlined"
                        onDelete={() =>
                          demanderSuppression("famille", f.id, tRef("famillesCatalogue", f.nom, LIBELLES_FAMILLE))
                        }
                        sx={{ maxWidth: "100%" }}
                      />
                    ))
                  )}
                </Box>
              </Paper>

              {/* Postes de charge : coût horaire suivable (module 3, RG31) */}
              <Paper
                variant="outlined"
                sx={{
                  borderRadius: 2,
                  p: 2,
                  overflow: "hidden",
                  width: "100%",
                  boxSizing: "border-box",
                }}
              >
                <Stack
                  direction="row"
                  justifyContent="space-between"
                  alignItems="center"
                  sx={{ mb: 1.25, width: "100%" }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {t("catalogue.postesCharge", { n: formaterNombre(postesDeCharge.length, locale) })}
                  </Typography>
                  {estAdmin && (
                    <Button
                      size="small"
                      startIcon={<AddIcon fontSize="small" />}
                      onClick={() => setDialoguePoste(true)}
                      sx={{ flexShrink: 0, ml: "auto" }}
                    >
                      {t("catalogue.ajouter")}
                    </Button>
                  )}
                </Stack>

                {postesDeCharge.length === 0 ? (
                  <Typography variant="caption" color="text.disabled">
                    {t("catalogue.aucunPoste")}
                  </Typography>
                ) : (
                  <Box sx={{ maxHeight: 260, overflow: "auto" }}>
                    {postesDeCharge.map((poste) => (
                      <Stack
                        key={poste.id}
                        direction="row"
                        alignItems="center"
                        spacing={1}
                        sx={{
                          py: 0.9, borderBottom: "1px solid", borderColor: "divider",
                          width: "100%", boxSizing: "border-box",
                        }}
                      >
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>{poste.nom}</Typography>
                          <Typography variant="caption" color="text.secondary" display="block" noWrap>
                            {tRef("typesPoste", poste.type_poste, LIBELLES_TYPE_POSTE)}
                          </Typography>
                        </Box>
                        <Typography variant="caption" sx={{ fontWeight: 700, flexShrink: 0 }}>
                          {formaterNombre(poste.cout_horaire, locale)} Ar
                        </Typography>
                        <Tooltip title={t("catalogue.historiquePoste")}>
                          <IconButton
                            size="small"
                            aria-label={t("catalogue.historiquePoste")}
                            onClick={() => voirHistorique(
                              ["POSTE_COUT_HORAIRE"],
                              poste.id,
                              poste.nom,
                              [{ libelle: t("catalogue.labelCoutHoraire"), valeur: `${formaterNombre(poste.cout_horaire, locale)} Ar` }],
                            )}
                          >
                            <HistoryIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {estAdmin && (
                          <Tooltip title={t("catalogue.modifierPoste")}>
                            <IconButton
                              size="small"
                              aria-label={t("catalogue.modifierPoste")}
                              onClick={() => ouvrirEditionPoste(poste)}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                    ))}
                  </Box>
                )}
              </Paper>
            </Stack>
          </Grid>

          {/* ========== COLONNE DROITE ========== */}
          <Grid size={{ xs: 12, md: 8 }}>
            {!produitSelectionne ? (
              <Paper variant="outlined" sx={{ borderRadius: 2, minHeight: 360, display: "flex", alignItems: "center", justifyContent: "center", p: 4 }}>
                <Typography color="text.secondary" textAlign="center">
                  {t("catalogue.selectionProduit")}
                </Typography>
              </Paper>
            ) : chargementDetail ? (
              <Box sx={{ display: "flex", justifyContent: "center", py: 10 }}>
                <CircularProgress />
              </Box>
            ) : (
              <Stack spacing={2}>
                <Paper variant="outlined" sx={{ borderRadius: 2, p: 2.5 }}>
                  <Stack
                    direction="row"
                    justifyContent="space-between"
                    alignItems="flex-start"
                    spacing={2}
                    sx={{ width: "100%" }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                        {produitSelectionne.nom}
                        {produitSelectionne.reference && (
                          <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1, fontWeight: 500 }}>
                            ({produitSelectionne.reference})
                          </Typography>
                        )}
                      </Typography>
                      {produitSelectionne.description && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                          {produitSelectionne.description}
                        </Typography>
                      )}
                      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mt: 1.25 }}>
                        <Chip
                          size="small" color="primary" variant="outlined"
                          label={produitSelectionne.famille
                            ? tRef("famillesCatalogue", produitSelectionne.famille, LIBELLES_FAMILLE)
                            : produitSelectionne.famille_nom || "—"}
                        />
                        {(produitSelectionne.marge_min != null || produitSelectionne.marge_max != null) && (
                          <Chip
                            size="small" variant="outlined"
                            label={t("catalogue.fourchetteMarge", { min: produitSelectionne.marge_min ?? "—", max: produitSelectionne.marge_max ?? "—" })}
                          />
                        )}
                        {produitSelectionne.date_maj && (
                          <Chip
                            size="small" variant="outlined"
                            label={t("catalogue.maj", { date: formaterDate(produitSelectionne.date_maj, locale) })}
                          />
                        )}
                      </Stack>
                    </Box>
                    <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0, ml: "auto" }}>
                      <IconButton
                        size="small"
                        aria-label={t("catalogue.historiqueProduit")}
                        title={t("catalogue.historiqueProduit")}
                        onClick={() => voirHistorique(
                          ["PRODUIT_MARGE_MIN", "PRODUIT_MARGE_MAX"],
                          produitSelectionne.id,
                          produitSelectionne.nom,
                          [
                            { libelle: t("catalogue.labelMargeMin"), valeur: `${produitSelectionne.marge_min ?? "—"} %` },
                            { libelle: t("catalogue.labelMargeMax"), valeur: `${produitSelectionne.marge_max ?? "—"} %` },
                          ],
                        )}
                      >
                        <HistoryIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        size="small"
                        aria-label={t("catalogue.modifierProduit")}
                        title={t("catalogue.modifierProduit")}
                        onClick={() => ouvrirEditionProduit(produitSelectionne)}
                      >
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                      <IconButton
                        color="error"
                        size="small"
                        onClick={() =>
                          demanderSuppression("produit", produitSelectionne.id, produitSelectionne.nom)
                        }
                      >
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Stack>
                  </Stack>
                </Paper>

                {(produitSelectionne.composants || []).map((composant) => (
                  <Paper key={composant.id} variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
                    <Stack
                      direction="row"
                      justifyContent="space-between"
                      alignItems="center"
                      sx={{
                        px: 2,
                        py: 1.25,
                        bgcolor: "action.hover",
                        borderBottom: "1px solid",
                        borderColor: "divider",
                        width: "100%",
                        boxSizing: "border-box",
                      }}
                    >
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, pr: 1, minWidth: 0 }} noWrap>
                        {t("catalogue.composantTitre", { ordre: composant.ordre, designation: composant.designation })}
                      </Typography>
                      <IconButton
                        size="small"
                        color="error"
                        onClick={() => demanderSuppression("composant", composant.id, composant.designation)}
                        sx={{ flexShrink: 0, ml: "auto" }}
                      >
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Stack>

                    <Grid container>
                      {/* Matières */}
                      <Grid size={{ xs: 12, md: 6 }} sx={{ p: 2, borderRight: { md: "1px solid" }, borderBottom: { xs: "1px solid", md: 0 }, borderColor: "divider" }}>
                        <Typography variant="caption" sx={{ fontWeight: 700, color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.4 }}>
                          {t("catalogue.matieres")}
                        </Typography>
                        <Stack spacing={1} sx={{ mt: 1.25, mb: 1.5 }}>
                          {(composant.lignes_matiere_premiere || []).length === 0 ? (
                            <Typography variant="caption" color="text.disabled">{t("catalogue.aucuneMatiere")}</Typography>
                          ) : (
                            (composant.lignes_matiere_premiere || []).map((l) => (
                              <Stack
                                direction="row"
                                justifyContent="space-between"
                                alignItems="flex-start"
                                spacing={1}
                                sx={{ width: "100%" }}
                              >
                                <Box sx={{ minWidth: 0, flex: 1 }}>
                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.article_designation}</Typography>
                                  <Typography variant="caption" color="text.secondary">
                                    {t("catalogue.pourUnite", {
                                      q: formaterNombre(l.quantite_unitaire, locale),
                                      u: l.article_unite || "",
                                      charge: tRef("typesCharge", l.type_charge, LIBELLES_TYPE_CHARGE),
                                    })}
                                  </Typography>
                                  {l.formule_calcul && (
                                    <Typography variant="caption" color="text.disabled" display="block" sx={{ fontStyle: "italic" }}>
                                      {t("catalogue.formule", { formule: l.formule_calcul })}
                                    </Typography>
                                  )}
                                </Box>
                                <IconButton
                                  size="small"
                                  color="error"
                                  onClick={() => demanderSuppression("ligneMatiere", l.id, l.article_designation)}
                                  sx={{ flexShrink: 0, ml: "auto" }}
                                >
                                  <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                              </Stack>
                            ))
                          )}
                        </Stack>
                        <Stack spacing={1} sx={{ p: 1.5, bgcolor: "grey.50", borderRadius: 1.5, border: "1px dashed", borderColor: "divider" }}>
                          <TextField
                            select size="small" fullWidth label={t("catalogue.labelArticle")}
                            value={nouvelleLigneMatiere[composant.id]?.article || ""}
                            onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], article: e.target.value } }))}
                          >
                            {articles.map((a) => <MenuItem key={a.id} value={a.id}>{a.designation}</MenuItem>)}
                          </TextField>
                          <Stack direction="row" spacing={1}>
                            <TextField
                              size="small" label={t("catalogue.labelQuantite")} type="number" fullWidth
                              value={nouvelleLigneMatiere[composant.id]?.quantite_unitaire || ""}
                              onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], quantite_unitaire: e.target.value } }))}
                            />
                            <TextField
                              select size="small" label={t("catalogue.labelCharge")} fullWidth
                              value={nouvelleLigneMatiere[composant.id]?.type_charge || "VARIABLE"}
                              onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], type_charge: e.target.value } }))}
                            >
                              <MenuItem value="VARIABLE">{tRef("typesCharge", "VARIABLE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                              <MenuItem value="FIXE">{tRef("typesCharge", "FIXE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                            </TextField>
                          </Stack>
                          <TextField
                            size="small" fullWidth label={t("catalogue.labelFormule")}
                            value={nouvelleLigneMatiere[composant.id]?.formule_calcul || ""}
                            onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], formule_calcul: e.target.value } }))}
                          />
                          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => gererAjoutLigneMatiere(composant.id)}>
                            {t("catalogue.ajouterMatiere")}
                          </Button>
                        </Stack>
                      </Grid>

                      {/* Opérations */}
                      <Grid size={{ xs: 12, md: 6 }} sx={{ p: 2 }}>
                        <Stack
                          direction="row"
                          justifyContent="space-between"
                          alignItems="center"
                          sx={{ width: "100%", mb: 0.5 }}
                        >
                          <Typography
                            variant="caption"
                            sx={{
                              fontWeight: 700,
                              color: "text.secondary",
                              textTransform: "uppercase",
                              letterSpacing: 0.4,
                            }}
                          >
                            {t("catalogue.operations")}
                          </Typography>
                          <Button
                            size="small"
                            onClick={() => setDialoguePoste(true)}
                            sx={{ fontSize: 11, flexShrink: 0, ml: "auto" }}
                          >
                            {t("catalogue.ajouterPoste")}
                          </Button>
                        </Stack>
                        <Stack spacing={1} sx={{ mt: 1.25, mb: 1.5 }}>
                          {(composant.lignes_operation || []).length === 0 ? (
                            <Typography variant="caption" color="text.disabled">{t("catalogue.aucuneOperation")}</Typography>
                          ) : (
                            (composant.lignes_operation || []).map((l) => (
                              <Stack
                                direction="row"
                                justifyContent="space-between"
                                alignItems="flex-start"
                                spacing={1}
                                sx={{ width: "100%" }}
                              >
                                <Box sx={{ minWidth: 0, flex: 1 }}>
                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.libelle}</Typography>
                                  <Typography variant="caption" color="text.secondary">
                                    {t("catalogue.ligneOperation", {
                                      poste: l.poste_nom,
                                      duree: formaterNombre(l.temps_unitaire, locale),
                                      charge: tRef("typesCharge", l.type_charge, LIBELLES_TYPE_CHARGE),
                                    })}
                                  </Typography>
                                  {l.formule_calcul && (
                                    <Typography variant="caption" color="text.disabled" display="block" sx={{ fontStyle: "italic" }}>
                                      {t("catalogue.formule", { formule: l.formule_calcul })}
                                    </Typography>
                                  )}
                                </Box>
                                <IconButton
                                  size="small"
                                  color="error"
                                  onClick={() => demanderSuppression("ligneOperation", l.id, l.libelle)}
                                  sx={{ flexShrink: 0, ml: "auto" }}
                                >
                                  <DeleteOutlineIcon fontSize="small" />
                                </IconButton>
                              </Stack>
                            ))
                          )}
                        </Stack>
                        <Stack spacing={1} sx={{ p: 1.5, bgcolor: "grey.50", borderRadius: 1.5, border: "1px dashed", borderColor: "divider" }}>
                          <TextField
                            size="small" fullWidth label={t("catalogue.labelLibelle")}
                            value={nouvelleLigneOperation[composant.id]?.libelle || ""}
                            onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], libelle: e.target.value } }))}
                          />
                          <Stack direction="row" spacing={1}>
                            <TextField
                              select size="small" label={t("catalogue.labelPoste")} fullWidth
                              value={nouvelleLigneOperation[composant.id]?.poste || ""}
                              onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], poste: e.target.value } }))}
                            >
                              {postesDeCharge.map((p) => <MenuItem key={p.id} value={p.id}>{p.nom}</MenuItem>)}
                            </TextField>
                            <TextField
                              size="small" label={t("catalogue.labelTemps")} type="number" fullWidth
                              value={nouvelleLigneOperation[composant.id]?.temps_unitaire || ""}
                              onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], temps_unitaire: e.target.value } }))}
                            />
                          </Stack>
                          <TextField
                            select size="small" label={t("catalogue.labelCharge")} fullWidth
                            value={nouvelleLigneOperation[composant.id]?.type_charge || "VARIABLE"}
                            onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], type_charge: e.target.value } }))}
                          >
                            <MenuItem value="VARIABLE">{tRef("typesCharge", "VARIABLE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                            <MenuItem value="FIXE">{tRef("typesCharge", "FIXE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                          </TextField>
                          <TextField
                            size="small" fullWidth label={t("catalogue.labelFormule")}
                            value={nouvelleLigneOperation[composant.id]?.formule_calcul || ""}
                            onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], formule_calcul: e.target.value } }))}
                          />
                          <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => gererAjoutLigneOperation(composant.id)}>
                            {t("catalogue.ajouterOperation")}
                          </Button>
                        </Stack>
                      </Grid>
                    </Grid>
                  </Paper>
                ))}

                <Paper variant="outlined" sx={{ borderRadius: 2, p: 2 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>{t("catalogue.ajouterComposantTitre")}</Typography>
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={1.25} alignItems={{ sm: "center" }}>
                    <TextField
                      size="small" label={t("catalogue.labelOrdre")} type="number"
                      sx={{ width: { xs: "100%", sm: 100 } }}
                      value={nouveauComposant.ordre}
                      onChange={(e) => setNouveauComposant((s) => ({ ...s, ordre: e.target.value }))}
                    />
                    <TextField
                      size="small" label={t("catalogue.labelDesignationComposant")} fullWidth
                      value={nouveauComposant.designation}
                      onChange={(e) => setNouveauComposant((s) => ({ ...s, designation: e.target.value }))}
                    />
                    <Button variant="contained" startIcon={<AddIcon />} onClick={gererAjoutComposant} sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                      {t("catalogue.ajouter")}
                    </Button>
                  </Stack>
                </Paper>
              </Stack>
            )}
          </Grid>
        </Grid>
      </Box>

      {/* Dialogues */}
      <Dialog open={dialogueFamille} onClose={() => setDialogueFamille(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.dialogFamilleTitre")}</Typography>
          <IconButton onClick={() => setDialogueFamille(false)} size="small"><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <TextField
            select fullWidth label={t("catalogue.dialogFamilleLabel")} value={nouvelleFamille.nom}
            onChange={(e) => setNouvelleFamille({ nom: e.target.value })}
            sx={{ mt: 1 }}
          >
            {Object.keys(LIBELLES_FAMILLE).map((code) => (
              <MenuItem key={code} value={code}>{tRef("famillesCatalogue", code, LIBELLES_FAMILLE)}</MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button variant="outlined" onClick={() => setDialogueFamille(false)}>{t("commun.annuler")}</Button>
          <Button variant="contained" onClick={gererCreationFamille}>{t("catalogue.creer")}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={dialogueProduit} onClose={() => setDialogueProduit(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.dialogProduitTitre")}</Typography>
          <IconButton onClick={() => setDialogueProduit(false)} size="small"><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              select fullWidth label={t("catalogue.dialogFamilleLabel")} value={nouveauProduit.famille}
              onChange={(e) => setNouveauProduit((s) => ({ ...s, famille: e.target.value }))}
            >
              {familles.map((f) => (
                <MenuItem key={f.id} value={f.id}>{tRef("famillesCatalogue", f.nom, LIBELLES_FAMILLE)}</MenuItem>
              ))}
            </TextField>
            <TextField
              fullWidth label={t("catalogue.labelNomProduit")} value={nouveauProduit.nom}
              onChange={(e) => setNouveauProduit((s) => ({ ...s, nom: e.target.value }))}
            />
            <TextField
              fullWidth label={t("catalogue.labelReference")} value={nouveauProduit.reference || ""}
              onChange={(e) => setNouveauProduit((s) => ({ ...s, reference: e.target.value }))}
            />
            <Stack direction="row" spacing={2}>
              <TextField
                fullWidth label={t("catalogue.labelMargeMin")} type="number" value={nouveauProduit.marge_min || ""}
                onChange={(e) => setNouveauProduit((s) => ({ ...s, marge_min: e.target.value }))}
              />
              <TextField
                fullWidth label={t("catalogue.labelMargeMax")} type="number" value={nouveauProduit.marge_max || ""}
                onChange={(e) => setNouveauProduit((s) => ({ ...s, marge_max: e.target.value }))}
              />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button variant="outlined" onClick={() => setDialogueProduit(false)}>{t("commun.annuler")}</Button>
          <Button
            variant="contained"
            disabled={!nouveauProduit.famille || !nouveauProduit.nom}
            onClick={gererCreationProduit}
          >
            {t("catalogue.creer")}
          </Button>
        </DialogActions>
      </Dialog>

      {/* P3.5 : correction d'un produit (modifierProduit jamais appelé jusqu'ici). */}
      <Dialog open={Boolean(produitEnEdition)} onClose={() => setProduitEnEdition(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.modifierProduit")}</Typography>
          <IconButton onClick={() => setProduitEnEdition(null)} size="small"><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        {produitEnEdition && (
          <DialogContent dividers>
            {erreurEditionProduit && (
              <Alert severity="error" sx={{ mt: 1, mb: 1 }}>{erreurEditionProduit}</Alert>
            )}
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                fullWidth label={t("catalogue.labelNomProduit")} value={produitEnEdition.nom}
                onChange={(e) => setProduitEnEdition((s) => ({ ...s, nom: e.target.value }))}
              />
              <TextField
                fullWidth label={t("catalogue.labelReference")} value={produitEnEdition.reference}
                onChange={(e) => setProduitEnEdition((s) => ({ ...s, reference: e.target.value }))}
              />
              <TextField
                fullWidth multiline minRows={2} label={t("catalogue.labelDescription")}
                value={produitEnEdition.description}
                onChange={(e) => setProduitEnEdition((s) => ({ ...s, description: e.target.value }))}
              />
              <Stack direction="row" spacing={2}>
                <TextField
                  fullWidth label={t("catalogue.labelMargeMin")} type="number" value={produitEnEdition.marge_min}
                  onChange={(e) => setProduitEnEdition((s) => ({ ...s, marge_min: e.target.value }))}
                />
                <TextField
                  fullWidth label={t("catalogue.labelMargeMax")} type="number" value={produitEnEdition.marge_max}
                  onChange={(e) => setProduitEnEdition((s) => ({ ...s, marge_max: e.target.value }))}
                  helperText={t("catalogue.aideMargeCible")}
                />
              </Stack>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={produitEnEdition.actif}
                    onChange={(e) => setProduitEnEdition((s) => ({ ...s, actif: e.target.checked }))}
                  />
                }
                label={t("catalogue.caseProduitActif")}
              />
            </Stack>
          </DialogContent>
        )}
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button variant="outlined" onClick={() => setProduitEnEdition(null)}>{t("commun.annuler")}</Button>
          <Button
            variant="contained"
            disabled={enCoursProduit || !produitEnEdition?.nom?.trim()}
            onClick={gererModificationProduit}
          >
            {t("commun.enregistrer")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={dialoguePoste} onClose={() => setDialoguePoste(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
          <Stack direction="row" alignItems="center" spacing={1.5}>
            <PastilleIcone icone={<PrecisionManufacturingIcon sx={{ fontSize: 18 }} />} taille={32} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.dialogPosteTitre")}</Typography>
          </Stack>
          <IconButton onClick={() => setDialoguePoste(false)} size="small"><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              fullWidth label={t("catalogue.labelNom")} value={nouveauPoste.nom}
              onChange={(e) => setNouveauPoste((s) => ({ ...s, nom: e.target.value }))}
            />
            <TextField
              select fullWidth label={t("catalogue.labelTypePoste")} value={nouveauPoste.type_poste}
              onChange={(e) => setNouveauPoste((s) => ({ ...s, type_poste: e.target.value }))}
            >
              {Object.keys(LIBELLES_TYPE_POSTE).map((code) => (
                <MenuItem key={code} value={code}>{tRef("typesPoste", code, LIBELLES_TYPE_POSTE)}</MenuItem>
              ))}
            </TextField>
            <TextField
              fullWidth label={t("catalogue.labelCoutHoraire")} type="number" value={nouveauPoste.cout_horaire}
              onChange={(e) => setNouveauPoste((s) => ({ ...s, cout_horaire: e.target.value }))}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button variant="outlined" onClick={() => setDialoguePoste(false)}>{t("commun.annuler")}</Button>
          <Button variant="contained" onClick={gererCreationPoste}>{t("catalogue.creer")}</Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(posteEnEdition)}
        onClose={enCoursPoste ? undefined : () => setPosteEnEdition(null)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
          <Stack direction="row" alignItems="center" spacing={1.5}>
            <PastilleIcone icone={<PrecisionManufacturingIcon sx={{ fontSize: 18 }} />} taille={32} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t("catalogue.dialogPosteModifierTitre", { nom: posteEnEdition?.nom || "" })}
            </Typography>
          </Stack>
          <IconButton onClick={() => setPosteEnEdition(null)} size="small" disabled={enCoursPoste}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              fullWidth label={t("catalogue.labelCoutHoraire")} type="number"
              value={posteEnEdition?.cout_horaire ?? ""}
              onChange={(e) => setPosteEnEdition((s) => ({ ...s, cout_horaire: e.target.value }))}
            />
            <TextField
              fullWidth multiline minRows={2} label={t("historique.justificationLabel")}
              helperText={t("historique.justificationAide")}
              value={posteEnEdition?.justification ?? ""}
              onChange={(e) => setPosteEnEdition((s) => ({ ...s, justification: e.target.value }))}
            />
            <Typography variant="caption" color="text.secondary">
              {t("historique.noteLectureSeule")}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button variant="outlined" onClick={() => setPosteEnEdition(null)} disabled={enCoursPoste}>
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            onClick={gererModificationPoste}
            disabled={enCoursPoste || posteEnEdition?.cout_horaire === ""}
            startIcon={enCoursPoste ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {enCoursPoste ? t("commun.enregistrement") : t("commun.enregistrer")}
          </Button>
        </DialogActions>
      </Dialog>

      <HistoriqueValeursDialog
        ouvert={Boolean(historique)}
        onClose={() => setHistorique(null)}
        cibles={historique?.cibles || []}
        cibleId={historique?.cibleId}
        objetNom={historique?.objetNom}
        valeursCourantes={historique?.valeursCourantes || []}
      />

      <ConfirmDialog
        ouvert={Boolean(confirmationSuppression)}
        titre={
          confirmationSuppression?.type === "famille" ? t("catalogue.supprimerFamille")
            : confirmationSuppression?.type === "produit" ? t("catalogue.supprimerProduit")
              : confirmationSuppression?.type === "composant" ? t("catalogue.supprimerComposant")
                : confirmationSuppression?.type === "ligneMatiere" ? t("catalogue.supprimerLigneMatiere")
                  : t("catalogue.supprimerLigneOperation")
        }
        message={
          confirmationSuppression
            ? t("catalogue.supprimerMessage", { nom: confirmationSuppression.nom })
            : undefined
        }
        icone={<DeleteOutlineIcon sx={{ fontSize: 24 }} />}
        couleur="error"
        texteConfirmer={t("commun.supprimer")}
        onConfirmer={confirmerSuppression}
        onAnnuler={() => setConfirmationSuppression(null)}
      />
    </Box>
  );
}