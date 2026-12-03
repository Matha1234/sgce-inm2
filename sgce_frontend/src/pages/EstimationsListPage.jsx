import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from "@mui/material";
import PsychologyIcon from "@mui/icons-material/Psychology";
import CalculateOutlinedIcon from "@mui/icons-material/CalculateOutlined";
import ModelTrainingIcon from "@mui/icons-material/ModelTraining";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useSelector } from "react-redux";

import { entrainerModele, estimerCout, listerEstimations } from "../api/iaApi";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { formaterNombre, VALEUR_VIDE } from "../i18n/formatters";
import PageHeader from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import EnTeteTriable from "../components/common/EnTeteTriable";
import { STYLE_EN_TETE } from "../utils/stylesTableau";
import PaginationBar from "../components/common/PaginationBar";
import BoutonExport from "../components/common/BoutonExport";
import ConfirmDialog from "../components/common/ConfirmDialog";
import { erreursParChamp, messageErreurApi } from "../utils/erreursApi";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import { estAdmin as roleEstAdmin } from "../utils/permissions";

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees?.results || [];
}

function formaterMontant(v, locale) {
  if (v == null || v === "") return VALEUR_VIDE;
  return `${formaterNombre(v, locale)} Ar`;
}

function formaterDateHeureEstimation(v, locale) {
  if (!v) return VALEUR_VIDE;
  return new Date(v).toLocaleString(locale || "fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Libellés français de référence des méthodes d'estimation : repli uniquement
// quand un code n'est pas encore dans le dictionnaire (tRef).
const LIBELLES_METHODE = {
  XGBOOST: "XGBoost",
  HEURISTIQUE: "Heuristique",
  CATALOGUE: "Catalogue",
};

export default function EstimationsListPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // Lien depuis le détail d'une commande sans estimation : la liste est
  // restreinte aux estimations de cette commande via ?commande=<id>.
  const filtreCommande = searchParams.get("commande") || "";
  const { t, tRef, locale } = useLangue();
  const { utilisateur } = useSelector((state) => state.auth);
  const { afficherSucces } = useNotifier();
  const estAdmin = roleEstAdmin(utilisateur);
  const [estimations, setEstimations] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [erreurExport, setErreurExport] = useState("");
  const [recherche, setRecherche] = useState("");
  const [filtreMethode, setFiltreMethode] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);

  // P3.7 : `estimerCout` (POST /api/ia/estimer/, Agent SDO + Admin) et
  // `entrainerModele` (POST /api/ia/entrainer/, Admin seul) n'étaient appelés
  // nulle part : l'estimation à la volée (RG20) et le réentraînement du
  // modèle XGBoost sur l'historique restaient inaccessibles depuis l'interface.
  const [simulation, setSimulation] = useState({ type_document: "AUTRE", quantite: "100", atelier: "SPA" });
  const [resultatSimulation, setResultatSimulation] = useState(null);
  const [erreurSimulation, setErreurSimulation] = useState("");
  const [erreursSimulation, setErreursSimulation] = useState({});
  const [enCoursSimulation, setEnCoursSimulation] = useState(false);

  const [resultatReentrainement, setResultatReentrainement] = useState(null);
  const [erreurReentrainement, setErreurReentrainement] = useState("");
  const [enCoursReentrainement, setEnCoursReentrainement] = useState(false);
  const [confirmationReentrainement, setConfirmationReentrainement] = useState(false);

  const demandeListe = useRef(0);
  const verrouSimulation = useRef(false);
  const verrouReentrainement = useRef(false);

  const charger = useCallback(() => {
    const demande = ++demandeListe.current;
    setChargement(true);
    setErreur("");
    const params = {};
    if (filtreMethode) params.methode = filtreMethode;
    if (filtreCommande) params.commande = filtreCommande;
    return listerEstimations(params)
      .then((d) => {
        if (demande === demandeListe.current) setEstimations(normaliser(d));
      })
      .catch((err) => {
        if (demande === demandeListe.current) {
          setErreur(messageErreurApi(err, t, { repli: t("estimations.erreurChargement") }));
        }
      })
      .finally(() => {
        if (demande === demandeListe.current) setChargement(false);
      });
  }, [filtreMethode, filtreCommande, t]);

  useEffect(() => {
    let actif = true;
    const demande = ++demandeListe.current;
    const params = {};
    if (filtreMethode) params.methode = filtreMethode;
    if (filtreCommande) params.commande = filtreCommande;
    listerEstimations(params)
      .then((d) => {
        if (actif && demande === demandeListe.current) setEstimations(normaliser(d));
      })
      .catch((err) => {
        if (actif && demande === demandeListe.current) {
          setErreur(messageErreurApi(err, t, { repli: t("estimations.erreurChargement") }));
        }
      })
      .finally(() => {
        if (actif && demande === demandeListe.current) setChargement(false);
      });
    return () => {
      actif = false;
      if (demande === demandeListe.current) demandeListe.current += 1;
    };
  }, [filtreMethode, filtreCommande, t]);

  const gererEstimationVolée = async (evenement) => {
    evenement.preventDefault();
    if (verrouSimulation.current) return;
    const quantite = Number(simulation.quantite);
    if (!simulation.quantite || !Number.isInteger(quantite) || quantite < 1) {
      setErreursSimulation({ quantite: t("estimations.simulation.erreurQuantiteEntiere") });
      setErreurSimulation("");
      return;
    }
    setErreurSimulation("");
    setErreursSimulation({});
    setResultatSimulation(null);
    verrouSimulation.current = true;
    setEnCoursSimulation(true);
    try {
      const r = await estimerCout({
        type_document: simulation.type_document,
        quantite,
        atelier: simulation.atelier,
      });
      setResultatSimulation(r);
    } catch (err) {
      const champs = erreursParChamp(err);
      setErreursSimulation(champs);
      setErreurSimulation(champs._global || messageErreurApi(err, t, {
        repli: t("estimations.simulation.erreur"),
        inclurePremierChamp: true,
      }));
    } finally {
      verrouSimulation.current = false;
      setEnCoursSimulation(false);
    }
  };

  const gererReentrainement = async () => {
    if (verrouReentrainement.current) return;
    setConfirmationReentrainement(false);
    setErreurReentrainement("");
    setResultatReentrainement(null);
    verrouReentrainement.current = true;
    setEnCoursReentrainement(true);
    try {
      const r = await entrainerModele();
      setResultatReentrainement(r);
      if (r.entraine) {
        afficherSucces(t("estimations.reentrainement.succes", { n: r.nb_exemples }));
        await charger();
      }
    } catch (err) {
      setErreurReentrainement(messageErreurApi(err, t, {
        repli: t("estimations.reentrainement.erreur"),
      }));
    } finally {
      verrouReentrainement.current = false;
      setEnCoursReentrainement(false);
    }
  };

  const estimationsFiltrees = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!q) return estimations;
    return estimations.filter((e) =>
      [
        String(e.id),
        String(e.devis_id ?? e.devis ?? ""),
        e.commande_numero,
        String(e.commande_id ?? ""),
        e.organisme_nom,
        e.methode,
        e.version_modele,
        e.type_document,
      ]
        .filter(Boolean)
        .some((c) => String(c).toLowerCase().includes(q))
    );
  }, [estimations, recherche]);

  const { cleTri, directionTri, gererTri, donneesTriees } = useTriTableau(estimationsFiltrees);
  const pageData = useMemo(
    () => donneesTriees.slice(page * surPage, page * surPage + surPage),
    [donneesTriees, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, pageData.length);

  return (
    <Box>
      <PageHeader
        icone={<PsychologyIcon />}
        titre={t("estimations.titre")}
        sousTitre={t("estimations.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreur && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={<Button color="inherit" size="small" onClick={charger} disabled={chargement}>{t("commun.reessayer")}</Button>}
        >
          {erreur}
        </Alert>
      )}
      {erreurExport && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErreurExport("")}>
          {erreurExport}
        </Alert>
      )}
      {filtreCommande && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          onClose={() => navigate("/estimations")}
        >
          {t("estimations.commandeFiltre", { id: filtreCommande })}
        </Alert>
      )}

      {/* P3.7 : estimation à la volée + réentraînement (Admin). */}
      <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ mb: 2, alignItems: "stretch" }}>
        <Paper variant="outlined" component="form" onSubmit={gererEstimationVolée} sx={{ flex: 2, borderRadius: 2, p: 2 }}>
          <Stack direction="row" spacing={1} sx={{ mb: 1.5, alignItems: "center" }}>
            <CalculateOutlinedIcon fontSize="small" color="primary" />
            <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
              {t("estimations.simulation.titre")}
            </Typography>
          </Stack>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: "center" }}>
            <TextField
              select
              size="small"
              label={t("commandes.form.typeDocument")}
              value={simulation.type_document}
              onChange={(e) => setSimulation((s) => ({ ...s, type_document: e.target.value }))}
              disabled={enCoursSimulation}
              error={Boolean(erreursSimulation.type_document)}
              helperText={erreursSimulation.type_document}
              sx={{ minWidth: 200, flex: 2 }}
            >
              {[
                "JOURNAL_OFFICIEL", "BULLETIN_ANNONCES", "FORMULAIRE_ADMINISTRATIF",
                "CACHET_ADMINISTRATIF", "DOCUMENT_FIDUCIAIRE", "AUTRE",
              ].map((code) => (
                <MenuItem key={code} value={code}>{t(`commandes.form.typesDocument.${code}`)}</MenuItem>
              ))}
            </TextField>
            <TextField
              size="small"
              type="number"
              label={t("commandes.form.quantite")}
              value={simulation.quantite}
              onChange={(e) => setSimulation((s) => ({ ...s, quantite: e.target.value }))}
              disabled={enCoursSimulation}
              error={Boolean(erreursSimulation.quantite)}
              helperText={erreursSimulation.quantite}
              slotProps={{ htmlInput: { min: 1, step: 1 } }}
              sx={{ width: { xs: "100%", sm: 120 } }}
            />
            <TextField
              select
              size="small"
              label={t("commandes.form.atelierPrevisionnel")}
              value={simulation.atelier}
              onChange={(e) => setSimulation((s) => ({ ...s, atelier: e.target.value }))}
              disabled={enCoursSimulation}
              error={Boolean(erreursSimulation.atelier)}
              helperText={erreursSimulation.atelier}
              sx={{ minWidth: 110 }}
            >
              {["SPA", "SPB"].map((code) => (
                <MenuItem key={code} value={code}>{code}</MenuItem>
              ))}
            </TextField>
            <Button
              type="submit"
              variant="contained"
              size="small"
              disabled={enCoursSimulation}
              startIcon={enCoursSimulation ? <CircularProgress size={14} color="inherit" /> : undefined}
              sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
            >
              {t("estimations.simulation.bouton")}
            </Button>
          </Stack>
          {erreurSimulation && (
            <Alert severity="error" sx={{ mt: 1.5 }}>{erreurSimulation}</Alert>
          )}
          {resultatSimulation && (
            <Stack
              direction="row"
              spacing={2}
              useFlexGap
              sx={{
                mt: 1.5, p: 1.25, borderRadius: 1,
                bgcolor: (th) => th.palette.action.hover,
                flexWrap: "wrap",
              }}
            >
              <Box>
                <Typography variant="caption" color="text.secondary">{t("estimations.simulation.prix")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {formaterMontant(resultatSimulation.prix_predit, locale)}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("estimations.colonnes.duree")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {t("estimations.jours", { n: resultatSimulation.duree_predite, s: resultatSimulation.duree_predite > 1 ? "s" : "" })}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("estimations.colonnes.methode")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {tRef("methodesEstimation", resultatSimulation.methode, LIBELLES_METHODE)}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("estimations.colonnes.score")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {t("estimations.pourcent", { n: resultatSimulation.score_confiance })}
                </Typography>
              </Box>
              <Box>
                <Typography variant="caption" color="text.secondary">{t("estimations.simulation.version")}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {resultatSimulation.version_modele || VALEUR_VIDE}
                </Typography>
              </Box>
            </Stack>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
            {t("estimations.simulation.aide")}
          </Typography>
        </Paper>

        {estAdmin && (
          <Paper variant="outlined" sx={{ flex: 1, borderRadius: 2, p: 2 }}>
            <Stack direction="row" spacing={1} sx={{ mb: 1.5, alignItems: "center" }}>
              <ModelTrainingIcon fontSize="small" color="secondary" />
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {t("estimations.reentrainement.titre")}
              </Typography>
            </Stack>
            <Button
              variant="outlined"
              size="small"
              color="secondary"
              disabled={enCoursReentrainement}
              onClick={() => setConfirmationReentrainement(true)}
              startIcon={enCoursReentrainement ? <CircularProgress size={14} /> : undefined}
            >
              {t("estimations.reentrainement.bouton")}
            </Button>
            {erreurReentrainement && (
              <Alert severity="error" sx={{ mt: 1.5 }}>{erreurReentrainement}</Alert>
            )}
            {resultatReentrainement && (
              <Alert severity={resultatReentrainement.entraine ? "success" : "warning"} sx={{ mt: 1.5 }}>
                {resultatReentrainement.entraine
                  ? t("estimations.reentrainement.resultatOk", { n: resultatReentrainement.nb_exemples })
                  : t("estimations.reentrainement.resultatInsuffisant", {
                    raison: resultatReentrainement.raison || VALEUR_VIDE,
                    n: resultatReentrainement.nb_exemples ?? VALEUR_VIDE,
                  })}
              </Alert>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
              {t("estimations.reentrainement.aide")}
            </Typography>
          </Paper>
        )}
      </Stack>

      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{ mb: 2, alignItems: "center", justifyContent: "space-between" }}
      >
        <SearchField
          valeur={recherche}
          onChange={(e) => {
            setRecherche(e.target.value);
            setPage(0);
          }}
          placeholder={t("estimations.recherche")}
          largeur={360}
          sx={{ mb: 0, flexGrow: 1, maxWidth: 400 }}
        />
        <TextField
          select
          size="small"
          label={t("estimations.methode")}
          value={filtreMethode}
          onChange={(e) => {
            setFiltreMethode(e.target.value);
            setPage(0);
          }}
          sx={{ minWidth: 150 }}
        >
          <MenuItem value="">{t("estimations.toutesMethodes")}</MenuItem>
          <MenuItem value="XGBOOST">{tRef("methodesEstimation", "XGBOOST", LIBELLES_METHODE)}</MenuItem>
          <MenuItem value="HEURISTIQUE">{tRef("methodesEstimation", "HEURISTIQUE", LIBELLES_METHODE)}</MenuItem>
          <MenuItem value="CATALOGUE">{tRef("methodesEstimation", "CATALOGUE", LIBELLES_METHODE)}</MenuItem>
        </TextField>
        <BoutonExport
          libelle={t("commun.exporter")}
          taille="small"
          surPdf={async () => {
            try {
              const e = await import("../utils/exportateur");
              await e.exporterPDF({
                fichier: `Estimations_IA_${Date.now()}.pdf`,
                titre: t("estimations.export.titre"),
                sousTitre: filtreMethode
                  ? t("estimations.export.sousTitreMethode", { methode: tRef("methodesEstimation", filtreMethode, LIBELLES_METHODE) })
                  : "",
                meta: e.metaEdition(estimationsFiltrees.length, t("estimations.export.document"), t, locale),
                colonnes: [
                  e.colonnePerso(t("estimations.colonnes.id"), (r) => r.id),
                  e.colonnePerso(t("estimations.colonnes.commande"), (r) => r.commande_numero || r.commande_id),
                  e.colonnePerso(t("estimations.colonnes.devis"), (r) => r.devis_id || r.devis),
                  e.colonnePerso(t("estimations.colonnes.prixPredit"), (r) => formaterMontant(r.prix_predit, locale), "right"),
                  e.colonnePerso(t("estimations.colonnes.dureeJ"), (r) => r.duree_predite),
                  e.colonnePerso(t("estimations.colonnes.methode"), (r) => tRef("methodesEstimation", r.methode, LIBELLES_METHODE) || r.version_modele),
                  e.colonnePerso(t("estimations.colonnes.scorePct"), (r) => r.score_confiance ?? VALEUR_VIDE),
                  e.colonnePerso(t("estimations.colonnes.date"), (r) => formaterDateHeureEstimation(r.date_estimation, locale)),
                ],
                lignes: estimationsFiltrees,
              });
            } catch {
              setErreurExport(t("estimations.export.erreurPdf"));
            }
          }}
          surExcel={async () => {
            try {
              const e = await import("../utils/exportateur");
              await e.exporterExcel({
                fichier: `Estimations_IA_${Date.now()}.xlsx`,
                feuilles: [{
                  nom: t("estimations.export.feuille"),
                  titre: t("estimations.export.titre"),
                  meta: e.metaEdition(estimationsFiltrees.length, t("estimations.export.document"), t, locale),
                  colonnes: [
                    e.colonnePerso(t("estimations.colonnes.id"), (r) => r.id),
                    e.colonnePerso(t("estimations.colonnes.commande"), (r) => r.commande_numero || r.commande_id),
                    e.colonnePerso(t("estimations.colonnes.devis"), (r) => r.devis_id || r.devis),
                    e.colonnePerso(t("estimations.colonnes.prixPredit"), (r) => formaterMontant(r.prix_predit, locale), "right"),
                    e.colonnePerso(t("estimations.colonnes.dureeJ"), (r) => r.duree_predite),
                    e.colonnePerso(t("estimations.colonnes.methode"), (r) => tRef("methodesEstimation", r.methode, LIBELLES_METHODE) || r.version_modele),
                    e.colonnePerso(t("estimations.colonnes.scorePct"), (r) => r.score_confiance ?? VALEUR_VIDE),
                    e.colonnePerso(t("estimations.colonnes.date"), (r) => formaterDateHeureEstimation(r.date_estimation, locale)),
                  ],
                  lignes: estimationsFiltrees,
                }],
              });
            } catch {
              setErreurExport(t("estimations.export.erreurExcel"));
            }
          }}
          desactive={chargement || estimationsFiltrees.length === 0}
        />
      </Stack>

      {chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
          <CircularProgress />
        </Box>
      ) : erreur && estimations.length === 0 ? null : (
        <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
          <TableContainer ref={refCadre} sx={{ maxHeight: hauteurCadre ?? 320, overflow: "auto" }}>
            <Table stickyHeader size="small">
              <TableHead>
                <TableRow>
                  <EnTeteTriable cle="id" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.id")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="commande_numero" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.commande")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="devis_id" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.devis")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="prix_predit" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.prixPredit")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="duree_predite" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.duree")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="methode" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.methode")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="score_confiance" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.score")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="date_estimation" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("estimations.colonnes.date")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={{ ...STYLE_EN_TETE, width: 90 }}>
                    {t("estimations.colonnes.action")}
                  </TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {pageData.map((est) => (
                  <TableRow key={est.id} hover sx={{ "&:last-child td": { borderBottom: 0 } }}>
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        #{est.id}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      {est.commande_id ? (
                        <Button
                          size="small"
                          sx={{ textTransform: "none", fontWeight: 600 }}
                          onClick={() => navigate(`/commandes/${est.commande_id}`)}
                        >
                          {est.commande_numero || `CMD #${est.commande_id}`}
                        </Button>
                      ) : (
                        VALEUR_VIDE
                      )}
                    </TableCell>
                    <TableCell align="center">
                      <Button
                        size="small"
                        sx={{ textTransform: "none" }}
                        onClick={() => navigate(`/devis/${est.devis_id || est.devis}`)}
                      >
                        #{est.devis_id || est.devis}
                      </Button>
                    </TableCell>
                    <TableCell align="center" sx={{ fontWeight: 600 }}>
                      {formaterMontant(est.prix_predit, locale)}
                    </TableCell>
                    <TableCell align="center">
                      {est.duree_predite != null ? t("estimations.jours", { n: est.duree_predite, s: est.duree_predite > 1 ? "s" : "" }) : VALEUR_VIDE}
                    </TableCell>
                    <TableCell align="center">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          textTransform: "lowercase",
                          color:
                            String(est.methode || "").toUpperCase() === "XGBOOST"
                              ? "primary.main"
                              : String(est.methode || "").toUpperCase() === "HEURISTIQUE"
                                ? "secondary.main"
                                : "text.secondary",
                        }}
                      >
                        {(
                          tRef("methodesEstimation", est.methode, LIBELLES_METHODE) ||
                          est.methode ||
                          est.version_modele ||
                          VALEUR_VIDE
                        )
                          .toString()
                          .toLowerCase()}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      {est.score_confiance != null ? t("estimations.pourcent", { n: est.score_confiance }) : VALEUR_VIDE}
                    </TableCell>
                    <TableCell align="center">{formaterDateHeureEstimation(est.date_estimation, locale)}</TableCell>
                    <TableCell align="center">
                      <Tooltip title={t("estimations.voirDetail")}>
                        <Button
                          size="small"
                          startIcon={<VisibilityOutlinedIcon sx={{ fontSize: 16 }} />}
                          onClick={() => navigate(`/estimations/${est.id}`)}
                          sx={{ textTransform: "none" }}
                        >
                          {t("estimations.boutonDetail")}
                        </Button>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
                {pageData.length === 0 && !erreur && (
                  <TableRow>
                    <TableCell colSpan={9} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {recherche || filtreMethode
                        ? t("estimations.aucuneFiltre")
                        : t("estimations.aucune")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          {estimationsFiltrees.length > 0 && (
            <PaginationBar
              compte={estimationsFiltrees.length}
              page={page}
              surPage={surPage}
              onPageChange={setPage}
              onSurPageChange={(v) => {
                setSurPage(v);
                setPage(0);
              }}
            />
          )}
        </Paper>
      )}

      <ConfirmDialog
        ouvert={confirmationReentrainement}
        titre={t("estimations.reentrainement.confirmerTitre")}
        message={t("estimations.reentrainement.confirmerMessage")}
        icone={<ModelTrainingIcon sx={{ fontSize: 24 }} />}
        couleur="warning"
        texteConfirmer={t("estimations.reentrainement.bouton")}
        enCours={enCoursReentrainement}
        onConfirmer={gererReentrainement}
        onAnnuler={() => !enCoursReentrainement && setConfirmationReentrainement(false)}
      />
    </Box>
  );
}