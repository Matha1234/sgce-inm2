import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, IconButton, MenuItem, Paper,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import VisibilityIcon from "@mui/icons-material/Visibility";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import { Link } from "react-router-dom";
import { alpha } from "@mui/material/styles";

import { listerDossiers } from "../api/commandesApi";
import { LIBELLES_STATUT_PRODUCTION } from "../constants/roles";
import PageHeader from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import EnTeteTriable from "../components/common/EnTeteTriable";
import { STYLE_EN_TETE } from "../utils/stylesTableau";
import PaginationBar from "../components/common/PaginationBar";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import BoutonExport from "../components/common/BoutonExport";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDate } from "../i18n/formatters";
import { messageErreurApi } from "../utils/erreursApi";

const COULEUR_TEXTE_STATUT_PRODUCTION = {
  CREE: "text.secondary",
  EN_COURS: "warning.main",
  TERMINE: "success.main",
};

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees.results || [];
}

export default function DossiersListPage() {
  const [dossiers, setDossiers] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [recherche, setRecherche] = useState("");
  const [filtreStatut, setFiltreStatut] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);

  const { t, tRef, locale } = useLangue();

  const OPTIONS_STATUT = useMemo(() => [
    { code: "", libelle: t("commun.tous") },
    { code: "CREE", libelle: t("statutsProduction.CREE") },
    { code: "EN_COURS", libelle: t("statutsProduction.EN_COURS") },
    { code: "TERMINE", libelle: t("statutsProduction.TERMINE") },
  ], [t]);

  const LIBELLE_STATUT = useMemo(() =>
    Object.fromEntries(OPTIONS_STATUT.map((o) => [o.code, o.libelle])),
    [OPTIONS_STATUT]);

  const charger = useCallback(() => {
    setChargement(true);
    setErreur("");
    return listerDossiers()
      .then((d) => setDossiers(normaliser(d)))
      .catch((err) => setErreur(
        messageErreurApi(err, t, { repli: t("production.erreurChargement") })
      ))
      .finally(() => setChargement(false));
  }, [t]);

  useEffect(() => {
    let actif = true;
    listerDossiers()
      .then((d) => {
        if (actif) setDossiers(normaliser(d));
      })
      .catch((err) => {
        if (actif) {
          setErreur(messageErreurApi(err, t, { repli: t("production.erreurChargement") }));
        }
      })
      .finally(() => {
        if (actif) setChargement(false);
      });
    return () => { actif = false; };
  }, [t]);

  const dossiersFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return dossiers.filter((dossier) => {
      const correspondRecherche =
        !q ||
        [dossier.numero_dossier, dossier.commande_numero, dossier.atelier_nom]
          .filter(Boolean)
          .some((champ) => String(champ).toLowerCase().includes(q));
      const correspondStatut = !filtreStatut || dossier.statut_production === filtreStatut;
      return correspondRecherche && correspondStatut;
    });
  }, [dossiers, recherche, filtreStatut]);

  const comptesStatut = useMemo(() => {
    const c = { "": dossiers.length };
    OPTIONS_STATUT.forEach((o) => { if (o.code) c[o.code] = 0; });
    dossiers.forEach((d) => { if (c[d.statut_production] !== undefined) c[d.statut_production] += 1; });
    return c;
  }, [dossiers, OPTIONS_STATUT]);

  const { cleTri, directionTri, gererTri, donneesTriees } = useTriTableau(dossiersFiltres);
  const dossiersPaginees = useMemo(
    () => donneesTriees.slice(page * surPage, page * surPage + surPage),
    [donneesTriees, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, dossiersPaginees.length);

  const gererRecherche = (valeur) => {
    setRecherche(valeur);
    setPage(0);
  };

  return (
    <Box>
      <PageHeader
        icone={<PrecisionManufacturingIcon />}
        titre={t("production.titre")}
        sousTitre={t("production.sousTitre")}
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
          onChange={(e) => gererRecherche(e.target.value)}
          placeholder={t("production.recherche")}
          largeur={400}
          sx={{ mb: 0, flexGrow: 1, maxWidth: 400 }}
        />
        <TextField
          select
          size="small"
          label={t("production.statut")}
          value={filtreStatut}
          onChange={(e) => { setFiltreStatut(e.target.value); setPage(0); }}
          sx={{ minWidth: 200, flexShrink: 0, "& .MuiInputBase-root": { fontSize: 13 } }}
          slotProps={{
            select: {
              renderValue: (v) => (
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {LIBELLE_STATUT[v] || t("commun.tous")}
                </Typography>
              ),
            },
          }}
        >
          {OPTIONS_STATUT.map((o) => (
            <MenuItem key={o.code} value={o.code} sx={{ fontSize: 13 }}>
              <Typography variant="body2" sx={{ flexGrow: 1 }}>{o.libelle}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ ml: 3 }}>
                {comptesStatut[o.code] ?? 0}
              </Typography>
            </MenuItem>
          ))}
        </TextField>
        <BoutonExport
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Dossiers_${Date.now()}.pdf`,
              titre: t("production.listeTitre"),
              sousTitre: recherche
                ? t("production.filtre", { recherche })
                : filtreStatut
                  ? t("production.statutFiltre", { statut: tRef("statutsProduction", filtreStatut, LIBELLES_STATUT_PRODUCTION) })
                  : "",
              meta: e.metaEdition(dossiersFiltres.length, t("production.document"), t, locale),
              colonnes: [
                e.colonne(t("production.colonnes.numero"), "numero_dossier"),
                e.colonne(t("production.colonnes.commande"), "commande_numero"),
                e.colonne(t("production.colonnes.atelier"), "atelier_nom", "left"),
                e.colonnePerso(t("production.colonnes.statut"), (d) => tRef("statutsProduction", d.statut_production, LIBELLES_STATUT_PRODUCTION)),
                e.colonnePerso(t("production.colonnes.creeLe"), (d) => formaterDate(d.date_creation, locale)),
              ],
              lignes: dossiersFiltres,
            });
          }}
          surExcel={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterExcel({
              fichier: `Dossiers_${Date.now()}.xlsx`,
              feuilles: [{
                nom: t("production.nomFeuille"),
                titre: t("production.listeTitre"),
                sousTitre: recherche
                  ? t("production.filtre", { recherche })
                  : filtreStatut
                    ? t("production.statutFiltre", { statut: tRef("statutsProduction", filtreStatut, LIBELLES_STATUT_PRODUCTION) })
                    : "",
                meta: e.metaEdition(dossiersFiltres.length, t("production.document"), t, locale),
                colonnes: [
                  e.colonne(t("production.colonnes.numero"), "numero_dossier"),
                  e.colonne(t("production.colonnes.commande"), "commande_numero"),
                  e.colonne(t("production.colonnes.atelier"), "atelier_nom", "left"),
                  e.colonnePerso(t("production.colonnes.statut"), (d) => tRef("statutsProduction", d.statut_production, LIBELLES_STATUT_PRODUCTION)),
                  e.colonnePerso(t("production.colonnes.creeLe"), (d) => formaterDate(d.date_creation, locale)),
                ],
                lignes: dossiersFiltres,
              }],
            });
          }}
          libelle={t("production.exporter")}
          taille="small"
        />
      </Stack>

      {chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
          <CircularProgress />
        </Box>
      ) : erreur ? null : (
        <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
          <TableContainer ref={refCadre} sx={{ maxHeight: hauteurCadre ?? 320, overflow: "auto" }}>
            <Table stickyHeader size="small">
              <TableHead>
                <TableRow>
                  <EnTeteTriable cle="numero_dossier" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("production.colonnes.numero")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="commande_numero" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("production.colonnes.commande")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="atelier_nom" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("production.colonnes.atelier")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="statut_production" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("production.colonnes.statut")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="date_creation" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("production.colonnes.creeLe")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("production.colonnes.action")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {dossiersPaginees.map((dossier) => (
                  <TableRow
                    key={dossier.id}
                    hover
                    sx={{ "&:last-child td": { borderBottom: 0 } }}
                  >
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {dossier.numero_dossier}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">{dossier.commande_numero}</TableCell>
                    <TableCell align="center">{dossier.atelier_nom}</TableCell>
                    <TableCell align="center">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          color: COULEUR_TEXTE_STATUT_PRODUCTION[dossier.statut_production] || "text.primary",
                        }}
                      >
                        {tRef("statutsProduction", dossier.statut_production, LIBELLES_STATUT_PRODUCTION)}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      {formaterDate(dossier.date_creation, locale)}
                    </TableCell>
                    <TableCell align="center">
                      <Tooltip title={t("production.tooltipVoir")}>
                        <IconButton
                          size="small"
                          component={Link}
                          to={`/dossiers/${dossier.id}`}
                          sx={{
                            color: "primary.main",
                            "&:hover": { bgcolor: (t) => alpha(t.palette.primary.main, 0.1) },
                          }}
                        >
                          <VisibilityIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
                {dossiersPaginees.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {recherche || filtreStatut
                        ? t("production.videFiltres")
                        : t("production.vide")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {dossiersFiltres.length > 0 && (
            <PaginationBar
              compte={dossiersFiltres.length}
              page={page}
              surPage={surPage}
              onPageChange={setPage}
              onSurPageChange={(nouvelleValeur) => { setSurPage(nouvelleValeur); setPage(0); }}
            />
          )}
        </Paper>
      )}
    </Box>
  );
}