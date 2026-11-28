import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  TextField, Tooltip, Typography,
} from "@mui/material";
import RequestQuoteIcon from "@mui/icons-material/RequestQuote";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import { useNavigate } from "react-router-dom";

import { listerDevis } from "../api/commandesApi";
import PageHeader from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import EnTeteTriable from "../components/common/EnTeteTriable";
import { STYLE_EN_TETE } from "../utils/stylesTableau";
import PaginationBar from "../components/common/PaginationBar";
import BoutonExport from "../components/common/BoutonExport";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import { useLangue } from "../i18n/LangueProvider";
import { formaterNombre, VALEUR_VIDE } from "../i18n/formatters";
import { messageErreurApi } from "../utils/erreursApi";

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees?.results || [];
}

export default function DevisListPage() {
  const navigate = useNavigate();
  const { t, locale } = useLangue();
  // Formatage du montant et de la date selon la langue affichée.
  const formaterMontant = (v) => (v == null || v === "" ? VALEUR_VIDE : `${formaterNombre(v, locale)} Ar`);
  const formaterDate = (v) => (v ? new Date(v).toLocaleDateString(locale) : VALEUR_VIDE);
  const [devis, setDevis] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [recherche, setRecherche] = useState("");
  const [filtreValide, setFiltreValide] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);

  const charger = useCallback(() => {
    setChargement(true);
    setErreur("");
    const params = {};
    if (filtreValide === "true" || filtreValide === "false") {
      params.valide = filtreValide;
    }
    return listerDevis(params)
      .then((d) => setDevis(normaliser(d)))
      .catch((err) => setErreur(
        messageErreurApi(err, t, { repli: t("devis.erreurChargement") })
      ))
      .finally(() => setChargement(false));
  }, [filtreValide, t]);

  useEffect(() => {
    let actif = true;
    const params = {};
    if (filtreValide === "true" || filtreValide === "false") {
      params.valide = filtreValide;
    }
    listerDevis(params)
      .then((d) => {
        if (actif) setDevis(normaliser(d));
      })
      .catch((err) => {
        if (actif) {
          setErreur(messageErreurApi(err, t, { repli: t("devis.erreurChargement") }));
        }
      })
      .finally(() => {
        if (actif) setChargement(false);
      });
    return () => { actif = false; };
  }, [filtreValide, t]);

  const devisFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!q) return devis;
    return devis.filter((d) => {
      const champs = [
        String(d.id),
        String(d.commande ?? ""),
        d.estimation_ia?.version_modele,
        d.valide ? t("devis.valide") : t("devis.brouillon"),
      ];
      return champs.some((c) => c && String(c).toLowerCase().includes(q));
    });
  }, [devis, recherche, t]);

  const { cleTri, directionTri, gererTri, donneesTriees } = useTriTableau(devisFiltres);
  const devisPaginees = useMemo(
    () => donneesTriees.slice(page * surPage, page * surPage + surPage),
    [donneesTriees, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, devisPaginees.length);

  return (
    <Box>
      <PageHeader
        icone={<RequestQuoteIcon />}
        titre={t("devis.titre")}
        sousTitre={t("devis.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreur && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={charger} disabled={chargement}>
              {t("commun.reessayer")}
            </Button>
          }
        >
          {erreur}
        </Alert>
      )}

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
          placeholder={t("devis.recherche")}
          largeur={360}
          sx={{ mb: 0, flexGrow: 1, maxWidth: 400 }}
        />
        <TextField
          select
          size="small"
          label={t("devis.statut")}
          value={filtreValide}
          onChange={(e) => {
            setFiltreValide(e.target.value);
            setPage(0);
          }}
          sx={{ minWidth: 140 }}
        >
          <MenuItem value="">{t("commun.tous")}</MenuItem>
          <MenuItem value="false">{t("devis.filtreNonValides")}</MenuItem>
          <MenuItem value="true">{t("devis.filtreValides")}</MenuItem>
        </TextField>
        <BoutonExport
          libelle={t("devis.exporter")}
          taille="small"
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Devis_${Date.now()}.pdf`,
              titre: t("devis.listeTitre"),
              sousTitre: filtreValide
                ? t("devis.filtre", { filtre: filtreValide === "true" ? t("devis.filtreValides") : t("devis.filtreNonValides") })
                : "",
              meta: e.metaEdition(devisFiltres.length, t("devis.document"), t, locale),
              colonnes: [
                e.colonnePerso(t("devis.colonnes.id"), (d) => d.id),
                e.colonnePerso(t("devis.colonnes.commande"), (d) => d.commande),
                e.colonnePerso(t("devis.colonnes.prixRevient"), (d) => formaterMontant(d.prix_revient), "right"),
                e.colonnePerso(t("devis.colonnes.prixVente"), (d) => formaterMontant(d.prix_vente), "right"),
                e.colonnePerso(t("devis.colonnes.statut"), (d) => (d.valide ? t("devis.valide") : t("devis.brouillon"))),
                e.colonnePerso(t("devis.colonnes.date"), (d) => formaterDate(d.date_devis)),
              ],
              lignes: devisFiltres,
            });
          }}
          surExcel={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterExcel({
              fichier: `Devis_${Date.now()}.xlsx`,
              feuilles: [{
                nom: t("devis.nomFeuille"),
                titre: t("devis.listeTitre"),
                meta: e.metaEdition(devisFiltres.length, t("devis.document"), t, locale),
                colonnes: [
                  e.colonnePerso(t("devis.colonnes.id"), (d) => d.id),
                  e.colonnePerso(t("devis.colonnes.commande"), (d) => d.commande),
                  e.colonnePerso(t("devis.colonnes.prixRevient"), (d) => formaterMontant(d.prix_revient), "right"),
                  e.colonnePerso(t("devis.colonnes.prixVente"), (d) => formaterMontant(d.prix_vente), "right"),
                  e.colonnePerso(t("devis.colonnes.statut"), (d) => (d.valide ? t("devis.valide") : t("devis.brouillon"))),
                  e.colonnePerso(t("devis.colonnes.date"), (d) => formaterDate(d.date_devis)),
                ],
                lignes: devisFiltres,
              }],
            });
          }}
        />
      </Stack>

      {chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
          <CircularProgress />
        </Box>
      ) : erreur ? null : (
        <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
          <TableContainer ref={refCadre} sx={{ maxHeight: hauteurCadre ?? 320, overflow: "auto" }}>
            <Table stickyHeader size="small" sx={{ tableLayout: "fixed", width: "100%", "& .MuiTableCell-head": { whiteSpace: "normal", wordBreak: "break-word" } }}>
              <TableHead>
                <TableRow>
                  <EnTeteTriable cle="id" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri} sx={{ width: 70 }}>
                    {t("devis.colonnes.id")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="commande" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri} sx={{ width: 90 }}>
                    {t("devis.colonnes.commande")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="prix_revient" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri} sx={{ width: 110 }}>
                    {t("devis.colonnes.prixRevient")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="prix_vente" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri} sx={{ width: 110 }}>
                    {t("devis.colonnes.prixVente")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={{ ...STYLE_EN_TETE, width: 110 }}>{t("devis.colonnes.estimation")}</TableCell>
                  <EnTeteTriable cle="valide" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri} sx={{ width: 90 }}>
                    {t("devis.colonnes.statut")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="date_devis" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri} sx={{ width: 100 }}>
                    {t("devis.colonnes.date")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={{ ...STYLE_EN_TETE, width: 80 }}>{t("devis.colonnes.action")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {devisPaginees.map((d) => (
                  <TableRow key={d.id} hover sx={{ "&:last-child td": { borderBottom: 0 } }}>
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        #{d.id}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Button
                        size="small"
                        sx={{ textTransform: "none", fontWeight: 600 }}
                        onClick={() => navigate(`/commandes/${d.commande}`)}
                      >
                        CMD #{d.commande}
                      </Button>
                    </TableCell>
                    <TableCell align="center">{formaterMontant(d.prix_revient)}</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 600 }}>
                      {formaterMontant(d.prix_vente)}
                    </TableCell>
                    <TableCell align="center">
                      {d.estimation_ia ? (
                        <Typography
                          variant="body2"
                          sx={{
                            fontWeight: 600,
                            textTransform: "lowercase",
                            color:
                              String(d.estimation_ia.methode || "").toUpperCase() === "XGBOOST"
                                ? "primary.main"
                                : String(d.estimation_ia.methode || "").toUpperCase() === "HEURISTIQUE"
                                  ? "secondary.main"
                                  : "text.secondary",
                          }}
                        >
                          {(
                            d.estimation_ia.methode ||
                            d.estimation_ia.version_modele ||
                            "ia"
                          )
                            .toString()
                            .toLowerCase()}
                        </Typography>
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          —
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="center">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 600,
                          color: d.valide ? "success.main" : "warning.main",
                          textTransform: "none",
                        }}
                      >
                        {d.valide ? t("devis.valide") : t("devis.brouillon")}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">{formaterDate(d.date_devis)}</TableCell>
                    <TableCell align="center">
                      <Tooltip title={t("devis.tooltipVoir")}>
                        <Button
                          size="small"
                          startIcon={<VisibilityOutlinedIcon sx={{ fontSize: 16 }} />}
                          onClick={() => navigate(`/devis/${d.id}`)}
                          sx={{ textTransform: "none" }}
                        >
                          {t("devis.detail")}
                        </Button>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
                {devisPaginees.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {recherche || filtreValide
                        ? t("devis.videFiltres")
                        : t("devis.vide")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          {devisFiltres.length > 0 && (
            <PaginationBar
              compte={devisFiltres.length}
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
    </Box>
  );
}