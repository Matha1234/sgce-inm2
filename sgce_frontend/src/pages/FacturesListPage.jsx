import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, IconButton, MenuItem, Paper,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import PaidIcon from "@mui/icons-material/Paid";
import HistoryIcon from "@mui/icons-material/History";
import FileDownloadOutlinedIcon from "@mui/icons-material/FileDownloadOutlined";
import SaveOutlinedIcon from "@mui/icons-material/SaveOutlined";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import TableChartIcon from "@mui/icons-material/TableChart";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import { useSelector } from "react-redux";
import {
  creerFacture, listerDossiers, listerEncaissements, listerFactures,
  modifierStatutPaiement, recupererCommande, telechargerJustificatifEncaissement,
} from "../api/commandesApi";
import PageHeader from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import ConfirmDialog from "../components/common/ConfirmDialog";
import { useNotifier } from "../components/common/Notifier";
import EnTeteTriable, { STYLE_EN_TETE } from "../components/common/EnTeteTriable";
import PaginationBar from "../components/common/PaginationBar";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import BoutonExport from "../components/common/BoutonExport";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDate, formaterNombre, VALEUR_VIDE } from "../i18n/formatters";

const COULEUR_TEXTE_TYPE = {
  PROFORMA: "info.main",
  DEFINITIVE: "success.main",
};

// P2 : `statut_paiement` existait en base et dans les traductions, mais
// aucune vue ne l'exposait ni ne le modifiait — un encaissement ne pouvait
// donc jamais être constaté dans l'interface.
const LIBELLES_PAIEMENT = { EN_ATTENTE: "En attente", PAYEE: "Payée", IMPAYEE: "Impayée" };

const COULEUR_PAIEMENT = {
  EN_ATTENTE: "warning",
  PAYEE: "success",
  IMPAYEE: "error",
};

// Module 9 (§7) : le backend ne connaît qu'une liste de modes — hypothèse
// documentée (aucune liste INM n'existe dans le code ni les documents).
const LIBELLES_MODE_PAIEMENT = {
  VIREMENT: "Virement bancaire",
  CHEQUE: "Chèque",
  ESPECES: "Espèces",
  AUTRE: "Autre",
};

function dateLocaleVersISO(d = new Date()) {
  const zero = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${zero(d.getMonth() + 1)}-${zero(d.getDate())}`;
}

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees.results || [];
}

/** Colonnes pour l'export de la LISTE (plusieurs factures). */
function colonnesExportListe(e, t, tRef, locale) {
  return [
    e.colonne(t("facturation.colonnes.numero"), "numero_facture"),
    e.colonnePerso(t("facturation.colonnes.type"), (f) => tRef("facturation.libellesType", f.type_facture?.toLowerCase()) || f.type_facture),
    e.colonne(t("facturation.colonnes.dossier"), "dossier_numero"),
    e.colonne(t("facturation.colonnes.commande"), "commande_numero"),
    e.colonnePerso(t("facturation.colonnes.montant"), (f) => `${formaterNombre(f.montant, locale)} Ar`, "right"),
    e.colonnePerso(t("facturation.colonnes.statutPaiement"), (f) => tRef("facturation.statutsPaiement", f.statut_paiement, LIBELLES_PAIEMENT)),
    e.colonnePerso(t("facturation.colonnes.dateEmission"), (f) => formaterDate(f.date_facture, locale)),
  ];
}

/**
 * Lignes verticales pour l'export d'UNE facture :
 * colonne gauche = libellé, colonne droite = valeur.
 */
function lignesDetailFacture(facture, t, tRef, locale) {
  return [
    { libelle: t("facturation.colonnes.numero"), valeur: facture.numero_facture || VALEUR_VIDE },
    {
      libelle: t("facturation.colonnes.type"),
      valeur: tRef("facturation.libellesType", facture.type_facture?.toLowerCase()) || facture.type_facture || VALEUR_VIDE,
    },
    { libelle: t("facturation.colonnes.dossier"), valeur: facture.dossier_numero || VALEUR_VIDE },
    { libelle: t("facturation.colonnes.commande"), valeur: facture.commande_numero || VALEUR_VIDE },
    {
      libelle: t("facturation.colonnes.montant"),
      valeur: `${formaterNombre(facture.montant, locale)} Ar`,
    },
    {
      libelle: t("facturation.colonnes.statutPaiement"),
      valeur: tRef("facturation.statutsPaiement", facture.statut_paiement, LIBELLES_PAIEMENT) || VALEUR_VIDE,
    },
    {
      libelle: t("facturation.colonnes.dateEmission"),
      valeur: formaterDate(facture.date_facture, locale),
    },
  ];
}

function colonnesExportDetail(e, t) {
  return [
    e.colonnePerso(t("facturation.detail.champ"), (r) => r.libelle, "left"),
    e.colonnePerso(t("facturation.detail.valeur"), (r) => r.valeur, "left"),
  ];
}

function libelleDossier(d) {
  if (!d) return "";
  const statut = d.statut_production || "";
  const cmd = d.commande_numero || "";
  return [d.numero_dossier, cmd, statut].filter(Boolean).join(" — ");
}

export default function FacturesListPage() {
  const { utilisateur } = useSelector((state) => state.auth);
  const { afficherSucces, afficherErreur } = useNotifier();
  const { t, tRef, locale } = useLangue();
  const peutEmettre = utilisateur?.role === "ADMIN" || utilisateur?.role === "AGENT_SDO";

  const [factures, setFactures] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);

  const [dialogueOuvert, setDialogueOuvert] = useState(false);
  const [dossiers, setDossiers] = useState([]);
  const [dossierId, setDossierId] = useState("");
  const [typeFacture, setTypeFacture] = useState("PROFORMA");
  const [montant, setMontant] = useState("");
  const [chargementDevis, setChargementDevis] = useState(false);
  const [enCours, setEnCours] = useState(false);
  const [erreurEnvoi, setErreurEnvoi] = useState("");
  const [confirmationEmission, setConfirmationEmission] = useState(false);
  const [exportEnCoursId, setExportEnCoursId] = useState(null);
  const [factureDetail, setFactureDetail] = useState(null);
  // P2 : suivi d'encaissement — seul champ modifiable d'une facture émise.
  const [statutPaiementCible, setStatutPaiementCible] = useState("");
  const [paiementEnCours, setPaiementEnCours] = useState(false);
  // Module 9 : éléments de constatation (facultatifs) + historique.
  const [datePaiement, setDatePaiement] = useState("");
  const [modePaiement, setModePaiement] = useState("");
  const [referencePaiement, setReferencePaiement] = useState("");
  const [motifPaiement, setMotifPaiement] = useState("");
  const [justificatif, setJustificatif] = useState(null);
  const [erreursPaiement, setErreursPaiement] = useState({});
  const [encaissements, setEncaissements] = useState([]);
  const [chargementEncaissements, setChargementEncaissements] = useState(false);
  const [telechargementEnCoursId, setTelechargementEnCoursId] = useState(null);

  const charger = () => {
    setChargement(true);
    listerFactures()
      .then((d) => setFactures(normaliser(d)))
      .catch(() => setErreur(t("facturation.erreurChargement")))
      .finally(() => setChargement(false));
  };

  useEffect(() => {
    charger();
  }, []);

  const facturesFiltrees = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!q) return factures;
    return factures.filter((f) =>
      [f.numero_facture, f.dossier_numero, f.commande_numero]
        .filter(Boolean)
        .some((champ) => String(champ).toLowerCase().includes(q))
    );
  }, [factures, recherche]);

  const { cleTri, directionTri, gererTri, donneesTriees } = useTriTableau(facturesFiltrees);
  const facturesPaginees = useMemo(
    () => donneesTriees.slice(page * surPage, page * surPage + surPage),
    [donneesTriees, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, facturesPaginees.length);

  const gererRecherche = (valeur) => {
    setRecherche(valeur);
    setPage(0);
  };

  const dossierSelectionne = useMemo(
    () => dossiers.find((d) => d.id === dossierId) || null,
    [dossiers, dossierId]
  );

  const ouvrirDialogue = async () => {
    setDialogueOuvert(true);
    setErreurEnvoi("");
    setDossierId("");
    setTypeFacture("PROFORMA");
    setMontant("");
    try {
      setDossiers(normaliser(await listerDossiers()));
    } catch {
      setErreurEnvoi(t("facturation.erreurDossiers"));
    }
  };

  const gererChoixDossier = async (id) => {
    setDossierId(id || "");
    setMontant("");
    if (!id) return;
    setChargementDevis(true);
    try {
      const dossier = dossiers.find((d) => d.id === id);
      if (dossier?.commande) {
        const commande = await recupererCommande(dossier.commande);
        if (commande?.devis?.prix_vente) setMontant(String(commande.devis.prix_vente));
      }
    } catch {
      // pas bloquant
    } finally {
      setChargementDevis(false);
    }
  };

  const gererEmission = async () => {
    setConfirmationEmission(false);
    setErreurEnvoi("");
    if (!dossierId) {
      setErreurEnvoi(t("facturation.erreurSelectionDossier"));
      return;
    }
    if (!montant || Number(montant) <= 0) {
      setErreurEnvoi(t("facturation.erreurMontant"));
      return;
    }
    setEnCours(true);
    try {
      const facture = await creerFacture({
        dossier: dossierId,
        type_facture: typeFacture,
        montant: Number(montant),
      });
      afficherSucces(
        typeFacture === "DEFINITIVE"
          ? t("facturation.succesDefinitive", { numero: facture.numero_facture })
          : t("facturation.succesProforma", { numero: facture.numero_facture })
      );
      setDialogueOuvert(false);
      charger();
    } catch (err) {
      const donnees = err.response?.data;
      if (donnees?.type_facture) {
        setErreurEnvoi(
          Array.isArray(donnees.type_facture) ? donnees.type_facture[0] : donnees.type_facture
        );
      } else if (donnees?.dossier) {
        setErreurEnvoi(Array.isArray(donnees.dossier) ? donnees.dossier[0] : donnees.dossier);
      } else {
        setErreurEnvoi(t("facturation.erreurEmission"));
      }
    } finally {
      setEnCours(false);
    }
  };

  const chargerEncaissements = (factureId) => {
    setChargementEncaissements(true);
    listerEncaissements(factureId)
      .then((d) => setEncaissements(Array.isArray(d) ? d : d.results || []))
      .catch(() => setEncaissements([]))
      .finally(() => setChargementEncaissements(false));
  };

  const ouvrirDetail = (facture) => {
    setFactureDetail(facture);
    setStatutPaiementCible(facture.statut_paiement || "");
    // Module 9 : réinitialise le formulaire de constatation et charge l'historique.
    setDatePaiement(dateLocaleVersISO());
    setModePaiement("");
    setReferencePaiement("");
    setMotifPaiement("");
    setJustificatif(null);
    setErreursPaiement({});
    chargerEncaissements(facture.id);
  };

  const gererEnregistrementPaiement = async () => {
    if (!factureDetail || statutPaiementCible === factureDetail.statut_paiement) return;
    setPaiementEnCours(true);
    setErreursPaiement({});
    // FormData : permet le justificatif en multipart ; les champs de
    // constatation ne sortent que pour le statut concerné (§7).
    const donnees = new FormData();
    donnees.append("statut_paiement", statutPaiementCible);
    if (statutPaiementCible === "PAYEE") {
      if (datePaiement) donnees.append("date_paiement", datePaiement);
      if (modePaiement) donnees.append("mode_paiement", modePaiement);
      if (referencePaiement.trim()) donnees.append("reference", referencePaiement.trim());
      if (justificatif) donnees.append("justificatif", justificatif);
    }
    if (statutPaiementCible === "IMPAYEE" && motifPaiement.trim()) {
      donnees.append("note", motifPaiement.trim());
    }
    try {
      const factureModifiee = await modifierStatutPaiement(factureDetail.id, donnees);
      const statut = factureModifiee.statut_paiement || statutPaiementCible;
      setFactureDetail((courante) => (courante ? { ...courante, statut_paiement: statut } : courante));
      setFactures((courantes) =>
        courantes.map((f) => (f.id === factureDetail.id ? { ...f, statut_paiement: statut } : f))
      );
      afficherSucces(
        t("facturation.paiement.enregistre", {
          numero: factureDetail.numero_facture,
          statut: tRef("facturation.statutsPaiement", statut, LIBELLES_PAIEMENT),
        })
      );
      setJustificatif(null);
      setReferencePaiement("");
      setMotifPaiement("");
      chargerEncaissements(factureDetail.id);
    } catch (err) {
      // Le backend répond un dictionnaire {champ: [messages]} (core/errors.py)
      // — on affiche le premier message sous le champ concerné (§11).
      const detail = err.response?.data || {};
      const mappe = {};
      Object.entries(detail).forEach(([cle, valeur]) => {
        if (typeof valeur === "string") mappe[cle] = valeur;
        else if (Array.isArray(valeur) && valeur.length) mappe[cle] = String(valeur[0]);
      });
      setErreursPaiement(mappe);
      afficherErreur(t("facturation.paiement.erreur"));
    } finally {
      setPaiementEnCours(false);
    }
  };

  /** Module 9 (§7) : téléchargement authentifié du justificatif. */
  const gererTelechargementJustificatif = async (enc) => {
    if (!factureDetail) return;
    setTelechargementEnCoursId(enc.id);
    try {
      const reponse = await telechargerJustificatifEncaissement(factureDetail.id, enc.id);
      const disposition = reponse.headers?.["content-disposition"] || "";
      const correspondance = disposition.match(/filename="?([^";]+)"?/);
      const lien = document.createElement("a");
      lien.href = window.URL.createObjectURL(reponse.data);
      lien.download = correspondance?.[1] || `justificatif-${enc.id}.pdf`;
      document.body.appendChild(lien);
      lien.click();
      lien.remove();
      window.URL.revokeObjectURL(lien.href);
    } catch {
      afficherErreur(t("facturation.paiement.erreurTelechargement"));
    } finally {
      setTelechargementEnCoursId(null);
    }
  };

  /** Export PDF d'une seule facture — tableau vertical (sans horodatage en bas) */
  const exporterFacturePdf = async (facture) => {
    setExportEnCoursId(`${facture.id}-pdf`);
    try {
      const e = await import("../utils/exportateur");
      const numero = facture.numero_facture || facture.id;
      await e.exporterPDF({
        fichier: `Facture_${numero}_${Date.now()}.pdf`,
        titre: t("facturation.export.factureTitre", { numero }),
        sousTitre: tRef("facturation.libellesType", facture.type_facture?.toLowerCase()) || facture.type_facture,
        meta: e.metaEdition(1, t("facturation.export.facture"), t, locale),
        colonnes: colonnesExportDetail(e, t),
        lignes: lignesDetailFacture(facture, t, tRef, locale),
      });
      afficherSucces(t("facturation.succesExportPdf", { numero }));
    } catch {
      afficherErreur(t("facturation.erreurExportPdf"));
    } finally {
      setExportEnCoursId(null);
    }
  };

  /** Export Excel d'une seule facture — tableau vertical */
  const exporterFactureExcel = async (facture) => {
    setExportEnCoursId(`${facture.id}-xlsx`);
    try {
      const e = await import("../utils/exportateur");
      const numero = facture.numero_facture || facture.id;
      await e.exporterExcel({
        fichier: `Facture_${numero}_${Date.now()}.xlsx`,
        feuilles: [{
          nom: t("facturation.export.facture"),
          titre: t("facturation.export.factureTitre", { numero }),
          sousTitre: tRef("facturation.libellesType", facture.type_facture?.toLowerCase()) || facture.type_facture,
          meta: e.metaEdition(1, t("facturation.export.facture"), t, locale),
          colonnes: colonnesExportDetail(e, t),
          lignes: lignesDetailFacture(facture, t, tRef, locale),
        }],
      });
      afficherSucces(t("facturation.succesExportExcel", { numero }));
    } catch {
      afficherErreur(t("facturation.erreurExportExcel"));
    } finally {
      setExportEnCoursId(null);
    }
  };

  return (
    <Box>
      <PageHeader
        icone={<ReceiptLongIcon />}
        titre={t("facturation.titre")}
        sousTitre={t("facturation.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreur && <Alert severity="error" sx={{ mb: 2 }}>{erreur}</Alert>}

      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        alignItems="center"
        sx={{ mb: 2, justifyContent: "space-between" }}
      >
        <SearchField
          valeur={recherche}
          onChange={(e) => gererRecherche(e.target.value)}
          placeholder={t("facturation.recherche")}
          largeur={400}
          sx={{ mb: 0, flexGrow: 1, maxWidth: 400 }}
        />
        <BoutonExport
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Factures_${Date.now()}.pdf`,
              titre: t("facturation.export.listeTitre"),
              sousTitre: recherche ? t("facturation.export.filtre", { recherche }) : "",
              meta: e.metaEdition(facturesFiltrees.length, t("facturation.export.facture"), t, locale),
              colonnes: colonnesExportListe(e, t, tRef, locale),
              lignes: facturesFiltrees,
            });
          }}
          surExcel={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterExcel({
              fichier: `Factures_${Date.now()}.xlsx`,
              feuilles: [{
                nom: t("facturation.export.nomFeuille"),
                titre: t("facturation.export.listeTitre"),
                sousTitre: recherche ? t("facturation.export.filtre", { recherche }) : "",
                meta: e.metaEdition(facturesFiltrees.length, t("facturation.export.facture"), t, locale),
                colonnes: colonnesExportListe(e, t, tRef, locale),
                lignes: facturesFiltrees,
              }],
            });
          }}
          libelle={t("facturation.exporter")}
          taille="small"
        />
        {peutEmettre && (
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon />}
            onClick={ouvrirDialogue}
            sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
          >
            {t("facturation.emettre")}
          </Button>
        )}
      </Stack>

      {chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
          <CircularProgress />
        </Box>
      ) : (
        <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
          <TableContainer ref={refCadre} sx={{ maxHeight: hauteurCadre ?? 320, overflow: "auto" }}>
            <Table stickyHeader size="small">
              <TableHead>
                <TableRow>
                  <EnTeteTriable cle="numero_facture" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("facturation.colonnes.numero")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="type_facture" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("facturation.colonnes.type")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="dossier_numero" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("facturation.colonnes.dossier")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="commande_numero" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("facturation.colonnes.commande")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="montant" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("facturation.colonnes.montant")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="statut_paiement" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("facturation.colonnes.statutPaiement")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="date_facture" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("facturation.colonnes.dateEmission")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={{ ...STYLE_EN_TETE, width: 130 }}>
                    {t("facturation.colonnes.action")}
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {facturesPaginees.map((facture) => (
                  <TableRow
                    key={facture.id}
                    hover
                    sx={{ "&:last-child td": { borderBottom: 0 } }}
                  >
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {facture.numero_facture}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          color: COULEUR_TEXTE_TYPE[facture.type_facture] || "text.primary",
                        }}
                      >
                        {tRef("facturation.libellesType", facture.type_facture?.toLowerCase()) || facture.type_facture}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">{facture.dossier_numero}</TableCell>
                    <TableCell align="center">{facture.commande_numero}</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 600 }}>
                      {`${formaterNombre(facture.montant, locale)} Ar`}
                    </TableCell>
                    <TableCell align="center">
                      <Chip
                        size="small"
                        label={tRef("facturation.statutsPaiement", facture.statut_paiement, LIBELLES_PAIEMENT) || VALEUR_VIDE}
                        color={COULEUR_PAIEMENT[facture.statut_paiement] || "default"}
                      />
                    </TableCell>
                    <TableCell align="center">
                      {formaterDate(facture.date_facture, locale)}
                    </TableCell>
                    <TableCell align="center">
                      <Stack direction="row" spacing={0.25} justifyContent="center" alignItems="center">
                        <Tooltip title={t("facturation.tooltip.voirDetail")}>
                          <IconButton
                            size="small"
                            onClick={() => ouvrirDetail(facture)}
                            sx={{ color: "primary.main" }}
                            aria-label={t("facturation.tooltip.voirDetailAria", { numero: facture.numero_facture })}
                          >
                            <VisibilityOutlinedIcon sx={{ fontSize: 18 }} />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={t("facturation.tooltip.exporterPdf")}>
                          <span>
                            <IconButton
                              size="small"
                              onClick={() => exporterFacturePdf(facture)}
                              disabled={Boolean(exportEnCoursId)}
                              sx={{ color: "#d93025" }}
                              aria-label={t("facturation.tooltip.exporterPdfAria", { numero: facture.numero_facture })}
                            >
                              {exportEnCoursId === `${facture.id}-pdf` ? (
                                <CircularProgress size={16} color="inherit" />
                              ) : (
                                <PictureAsPdfIcon sx={{ fontSize: 18 }} />
                              )}
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title={t("facturation.tooltip.exporterExcel")}>
                          <span>
                            <IconButton
                              size="small"
                              onClick={() => exporterFactureExcel(facture)}
                              disabled={Boolean(exportEnCoursId)}
                              sx={{ color: "#107c41" }}
                              aria-label={t("facturation.tooltip.exporterExcelAria", { numero: facture.numero_facture })}
                            >
                              {exportEnCoursId === `${facture.id}-xlsx` ? (
                                <CircularProgress size={16} color="inherit" />
                              ) : (
                                <TableChartIcon sx={{ fontSize: 18 }} />
                              )}
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
                {facturesPaginees.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {recherche
                        ? t("facturation.tableau.videRecherche")
                        : t("facturation.tableau.vide")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          {facturesFiltrees.length > 0 && (
            <PaginationBar
              compte={facturesFiltrees.length}
              page={page}
              surPage={surPage}
              onPageChange={setPage}
              onSurPageChange={(nouvelleValeur) => { setSurPage(nouvelleValeur); setPage(0); }}
            />
          )}
        </Paper>
      )}

      {/* Dialogue : détail d'une facture */}
      <Dialog
        open={Boolean(factureDetail)}
        onClose={() => setFactureDetail(null)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("facturation.detail.titre")}
          <IconButton onClick={() => setFactureDetail(null)} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {factureDetail && (
            <Stack spacing={1.5}>
              {[
                [t("facturation.colonnes.numero"), factureDetail.numero_facture],
                [t("facturation.colonnes.type"), tRef("facturation.libellesType", factureDetail.type_facture?.toLowerCase()) || factureDetail.type_facture],
                [t("facturation.colonnes.dossier"), factureDetail.dossier_numero],
                [t("facturation.colonnes.commande"), factureDetail.commande_numero],
                [t("facturation.colonnes.montant"), `${formaterNombre(factureDetail.montant, locale)} Ar`],
                [
                  t("facturation.colonnes.dateEmission"),
                  formaterDate(factureDetail.date_facture, locale),
                ],
              ].map(([libelle, valeur]) => (
                <Box
                  key={libelle}
                  sx={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 2,
                    py: 0.5,
                    borderBottom: "1px solid",
                    borderColor: "divider",
                  }}
                >
                  <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
                    {libelle}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, textAlign: "right" }}>
                    {valeur || VALEUR_VIDE}
                  </Typography>
                </Box>
              ))}

              <Divider sx={{ my: 0.5 }} />

              {/* Module 9 : constatation d'encaissement — le statut reste le
                  seul élément modifiable de la facture (P2), mais chaque
                  évolution est journalisée avec date, référence, mode,
                  motif et justificatif (lecture seule ensuite). */}
              <Box>
                <Stack direction="row" spacing={1} alignItems="center">
                  <PaidIcon fontSize="small" sx={{ color: "text.secondary" }} />
                  <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
                    {t("facturation.paiement.titre")}
                  </Typography>
                </Stack>
                {peutEmettre ? (
                  <Stack spacing={1.25} sx={{ mt: 1 }}>
                    <TextField
                      select
                      size="small"
                      fullWidth
                      label={t("facturation.colonnes.statutPaiement")}
                      value={statutPaiementCible}
                      onChange={(e) => setStatutPaiementCible(e.target.value)}
                      error={Boolean(erreursPaiement.statut_paiement)}
                      helperText={erreursPaiement.statut_paiement}
                    >
                      {Object.keys(LIBELLES_PAIEMENT).map((code) => (
                        <MenuItem key={code} value={code}>
                          {tRef("facturation.statutsPaiement", code, LIBELLES_PAIEMENT)}
                        </MenuItem>
                      ))}
                    </TextField>

                    {statutPaiementCible === "PAYEE" && (
                      <>
                        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                          <TextField
                            size="small"
                            type="date"
                            fullWidth
                            label={t("facturation.paiement.date")}
                            value={datePaiement}
                            onChange={(e) => setDatePaiement(e.target.value)}
                            error={Boolean(erreursPaiement.date_paiement)}
                            helperText={erreursPaiement.date_paiement}
                            slotProps={{ inputLabel: { shrink: true } }}
                          />
                          <TextField
                            select
                            size="small"
                            fullWidth
                            label={t("facturation.paiement.mode")}
                            value={modePaiement}
                            onChange={(e) => setModePaiement(e.target.value)}
                            error={Boolean(erreursPaiement.mode_paiement)}
                            helperText={erreursPaiement.mode_paiement}
                          >
                            <MenuItem value="">{VALEUR_VIDE}</MenuItem>
                            {Object.keys(LIBELLES_MODE_PAIEMENT).map((code) => (
                              <MenuItem key={code} value={code}>
                                {tRef("facturation.modesPaiement", code, LIBELLES_MODE_PAIEMENT)}
                              </MenuItem>
                            ))}
                          </TextField>
                        </Stack>
                        <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
                          <TextField
                            size="small"
                            fullWidth
                            label={t("facturation.paiement.reference")}
                            value={referencePaiement}
                            onChange={(e) => setReferencePaiement(e.target.value)}
                            error={Boolean(erreursPaiement.reference)}
                            helperText={erreursPaiement.reference}
                          />
                          <TextField
                            size="small"
                            fullWidth
                            type="file"
                            label={t("facturation.paiement.justificatif")}
                            onChange={(e) => setJustificatif(e.target.files?.[0] || null)}
                            error={Boolean(erreursPaiement.justificatif)}
                            helperText={erreursPaiement.justificatif || justificatif?.name}
                            slotProps={{ htmlInput: { accept: ".pdf,.jpg,.jpeg,.png,.webp" } }}
                          />
                        </Stack>
                      </>
                    )}

                    {statutPaiementCible === "IMPAYEE" && (
                      <TextField
                        size="small"
                        fullWidth
                        multiline
                        minRows={2}
                        label={t("facturation.paiement.motif")}
                        value={motifPaiement}
                        onChange={(e) => setMotifPaiement(e.target.value)}
                        error={Boolean(erreursPaiement.note)}
                        helperText={erreursPaiement.note || t("facturation.paiement.motifObligatoire")}
                      />
                    )}

                    <Button
                      size="small"
                      variant="contained"
                      onClick={gererEnregistrementPaiement}
                      disabled={paiementEnCours || statutPaiementCible === factureDetail.statut_paiement}
                      startIcon={paiementEnCours ? <CircularProgress size={16} color="inherit" /> : <SaveOutlinedIcon />}
                      sx={{ alignSelf: "flex-start", whiteSpace: "nowrap" }}
                    >
                      {t("facturation.paiement.enregistrer")}
                    </Button>
                  </Stack>
                ) : (
                  <Chip
                    size="small"
                    sx={{ mt: 1 }}
                    label={tRef("facturation.statutsPaiement", factureDetail.statut_paiement, LIBELLES_PAIEMENT)}
                    color={COULEUR_PAIEMENT[factureDetail.statut_paiement] || "default"}
                  />
                )}
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
                  {t("facturation.paiement.helper")}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                  {t("facturation.paiement.regleCourante")}
                </Typography>
              </Box>

              <Divider sx={{ my: 0.5 }} />

              {/* Module 9 (§4) : historique des constatations — lecture seule,
                  aucune écriture ne peut être modifiée ni supprimée. */}
              <Box>
                <Stack direction="row" spacing={1} alignItems="center">
                  <HistoryIcon fontSize="small" sx={{ color: "text.secondary" }} />
                  <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
                    {t("facturation.paiement.historique")}
                  </Typography>
                </Stack>
                {chargementEncaissements ? (
                  <Box sx={{ display: "flex", justifyContent: "center", py: 1.5 }}>
                    <CircularProgress size={20} />
                  </Box>
                ) : encaissements.length === 0 ? (
                  <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                    {t("facturation.paiement.historiqueVide")}
                  </Typography>
                ) : (
                  <Stack spacing={1} sx={{ mt: 1 }}>
                    {encaissements.map((enc) => (
                      <Paper key={enc.id} variant="outlined" sx={{ p: 1, borderRadius: 1.5 }}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Chip
                            size="small"
                            label={`${tRef("facturation.statutsPaiement", enc.ancien_statut, LIBELLES_PAIEMENT)} → ${tRef("facturation.statutsPaiement", enc.nouveau_statut, LIBELLES_PAIEMENT)}`}
                            color={COULEUR_PAIEMENT[enc.nouveau_statut] || "default"}
                          />
                          <Typography variant="caption" color="text.secondary">
                            {formaterDate(enc.date_paiement, locale)}
                          </Typography>
                          <Typography variant="caption" sx={{ fontWeight: 700 }}>
                            {`${formaterNombre(enc.montant_constate, locale)} Ar`}
                          </Typography>
                        </Stack>
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                          {[
                            enc.mode_paiement
                              ? `${t("facturation.paiement.mode")}: ${tRef("facturation.modesPaiement", enc.mode_paiement, LIBELLES_MODE_PAIEMENT)}`
                              : null,
                            enc.reference
                              ? `${t("facturation.paiement.reference")}: ${enc.reference}`
                              : null,
                            enc.note || null,
                            enc.auteur_nom
                              ? `${t("facturation.paiement.auteur")}: ${enc.auteur_nom}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" — ") || VALEUR_VIDE}
                        </Typography>
                        {enc.a_justificatif && peutEmettre && (
                          <Button
                            size="small"
                            onClick={() => gererTelechargementJustificatif(enc)}
                            disabled={Boolean(telechargementEnCoursId)}
                            startIcon={
                              telechargementEnCoursId === enc.id ? (
                                <CircularProgress size={14} color="inherit" />
                              ) : (
                                <FileDownloadOutlinedIcon sx={{ fontSize: 16 }} />
                              )
                            }
                            sx={{ mt: 0.5 }}
                          >
                            {t("facturation.paiement.telecharger")}
                          </Button>
                        )}
                        {enc.a_justificatif && !peutEmettre && (
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                            {t("facturation.paiement.justificatifPresent")}
                          </Typography>
                        )}
                      </Paper>
                    ))}
                  </Stack>
                )}
              </Box>

              <Divider sx={{ my: 0.5 }} />
              <Stack direction="row" spacing={1} justifyContent="flex-end">
                <Button
                  size="small"
                  startIcon={<PictureAsPdfIcon />}
                  onClick={() => exporterFacturePdf(factureDetail)}
                  sx={{ color: "#d93025" }}
                >
                  PDF
                </Button>
                <Button
                  size="small"
                  startIcon={<TableChartIcon />}
                  onClick={() => exporterFactureExcel(factureDetail)}
                  sx={{ color: "#107c41" }}
                >
                  Excel
                </Button>
              </Stack>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFactureDetail(null)}>{t("facturation.detail.fermer")}</Button>
        </DialogActions>
      </Dialog>

      {/* Dialogue : émission — dossier avec recherche */}
      <Dialog open={dialogueOuvert} onClose={() => setDialogueOuvert(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("facturation.emission.titre")}
          <IconButton onClick={() => setDialogueOuvert(false)} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            {erreurEnvoi && (
              <Alert severity="error" onClose={() => setErreurEnvoi("")}>{erreurEnvoi}</Alert>
            )}

            <Autocomplete
              options={dossiers}
              value={dossierSelectionne}
              onChange={(_, nouveau) => gererChoixDossier(nouveau?.id ?? "")}
              getOptionLabel={(option) => libelleDossier(option)}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              filterOptions={(options, state) => {
                const q = state.inputValue.trim().toLowerCase();
                if (!q) return options;
                return options.filter((d) =>
                  [
                    d.numero_dossier,
                    d.commande_numero,
                    d.statut_production,
                  ]
                    .filter(Boolean)
                    .some((c) => String(c).toLowerCase().includes(q))
                );
              }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label={t("facturation.emission.dossier")}
                  required
                  placeholder={t("facturation.emission.rechercheDossier")}
                  helperText={t("facturation.emission.filtreDossier")}
                />
              )}
              noOptionsText={t("facturation.emission.aucunDossier")}
              fullWidth
            />

            <TextField
              select
              label={t("facturation.emission.typeFacture")}
              value={typeFacture}
              onChange={(e) => setTypeFacture(e.target.value)}
              fullWidth
              helperText={
                typeFacture === "DEFINITIVE" && dossierSelectionne?.statut_production !== "TERMINE"
                  ? t("facturation.emission.helperDefinitive")
                  : t("facturation.emission.helperProforma")
              }
            >
              <MenuItem value="PROFORMA">{t("facturation.types.proforma")}</MenuItem>
              <MenuItem
                value="DEFINITIVE"
                disabled={dossierSelectionne?.statut_production !== "TERMINE"}
              >
                {t("facturation.types.definitive")}
              </MenuItem>
            </TextField>
            <TextField
              label={t("facturation.emission.montant")}
              type="number"
              value={montant}
              onChange={(e) => setMontant(e.target.value)}
              fullWidth
              disabled={chargementDevis}
              slotProps={{ htmlInput: { min: 0 } }}
              helperText={chargementDevis ? t("facturation.emission.chargementDevis") : undefined}
            />
            {dossierSelectionne && (
              <Alert severity="info">
                {t("facturation.emission.infoDossier", { numero: dossierSelectionne.numero_dossier, statut: tRef("statutsProduction", dossierSelectionne.statut_production) })}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogueOuvert(false)}>{t("facturation.emission.annuler")}</Button>
          <Button
            variant="contained"
            onClick={() => setConfirmationEmission(true)}
            disabled={enCours || !dossierId || !montant}
            startIcon={enCours ? <CircularProgress size={16} color="inherit" /> : <AddIcon />}
          >
            {enCours ? t("facturation.emission.emissionEnCours") : t("facturation.emission.emettre")}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        ouvert={confirmationEmission}
        titre={t("facturation.emission.confirmerTitre")}
        icone={<ReceiptLongIcon sx={{ fontSize: 24 }} />}
        couleur={typeFacture === "DEFINITIVE" ? "success" : "primary"}
        texteConfirmer={t("facturation.emission.emettre")}
        enCours={enCours}
        onConfirmer={gererEmission}
        onAnnuler={() => setConfirmationEmission(false)}
        message={
          typeFacture === "DEFINITIVE"
            ? t("facturation.emission.messageDefinitive")
            : t("facturation.emission.messageProforma")
        }
      />
    </Box>
  );
}