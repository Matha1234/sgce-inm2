import { useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import {
  Alert, Box, Card, CardContent, Chip, CircularProgress, Grid,
  Paper, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Typography,
} from "@mui/material";
import AssessmentIcon from "@mui/icons-material/Assessment";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { alpha } from "@mui/material/styles";

import { listerControles, recupererTableauBordRentabilite } from "../api/controleApi";
import { LIBELLES_RESULTAT_CONTROLE } from "../constants/roles";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDate, formaterNombre } from "../i18n/formatters";
import PageHeader from "../components/common/PageHeader";
import EnTeteTriable from "../components/common/EnTeteTriable";
import PaginationBar from "../components/common/PaginationBar";
import BoutonExport from "../components/common/BoutonExport";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import { CarteDonutLegende } from "../components/common/CartesTableauBord";
import { estAdmin as roleEstAdmin } from "../utils/permissions";

const COULEUR_TEXTE_RESULTAT = {
  SOUS_MARGE: "error.main",
  DANS_LA_NORME: "success.main",
  SUR_MARGE: "warning.main",
};

const MARGE_HEX = {
  SOUS_MARGE: "#d32f2f",
  DANS_LA_NORME: "#2e7d32",
  SUR_MARGE: "#ed6c02",
};

const CARD_BASE = {
  height: "100%",
  border: "1px solid",
  borderColor: "divider",
  borderRadius: 2,
  bgcolor: "background.paper",
  boxShadow: "0 1px 4px rgba(15,35,60,.06)",
  transition: "box-shadow .15s, transform .15s",
};

/** Carte indicateur — même modèle que le tableau de bord */
function CarteIndicateur({ titre, valeur, sousTitre, couleur, icone }) {
  return (
    <Card
      sx={{
        ...CARD_BASE,
        minHeight: 150,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <CardContent
        sx={{
          p: 2,
          flex: 1,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          width: "100%",
          boxSizing: "border-box",
          "&:last-child": { pb: 2 },
        }}
      >
        <Box
          sx={{
            width: 42,
            height: 42,
            borderRadius: 2,
            display: "grid",
            placeItems: "center",
            bgcolor: alpha(couleur, 0.1),
            color: couleur,
            mb: 0.7,
          }}
        >
          {icone}
        </Box>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: 0.5,
            fontSize: 11,
            width: "100%",
            textAlign: "center",
          }}
        >
          {titre}
        </Typography>
        <Typography
          sx={{
            fontSize: 30,
            lineHeight: 1.1,
            fontWeight: 800,
            color: couleur,
            width: "100%",
            textAlign: "center",
            my: 0.3,
          }}
        >
          {valeur}
        </Typography>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ fontSize: 11.5, width: "100%", textAlign: "center" }}
        >
          {sousTitre}
        </Typography>
      </CardContent>
    </Card>
  );
}

/** Panneau avec en-tête — même modèle que le tableau de bord */
function Panneau({ titre, sousTitre, children }) {
  return (
    <Card sx={{ ...CARD_BASE, minHeight: 200, display: "flex", flexDirection: "column" }}>
      <Box
        sx={{
          px: 1.75,
          py: 1.15,
          bgcolor: "action.hover",
          borderBottom: "1px solid",
          borderColor: "divider",
          flexShrink: 0,
        }}
      >
        <Typography variant="subtitle2" sx={{ fontWeight: 750, fontSize: 13.5, lineHeight: 1.3 }}>
          {titre}
        </Typography>
        {sousTitre && (
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5 }}>
            {sousTitre}
          </Typography>
        )}
      </Box>
      <Box
        sx={{
          p: 1.5,
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          bgcolor: "background.paper",
        }}
      >
        <Box sx={{ width: "100%" }}>{children}</Box>
      </Box>
    </Card>
  );
}

export default function ControlesListPage() {
  const { utilisateur } = useSelector((state) => state.auth);
  const estAdmin = roleEstAdmin(utilisateur);
  const { t, tRef, locale } = useLangue();

  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [controles, setControles] = useState([]);
  const [indicateurs, setIndicateurs] = useState(null);

  useEffect(() => {
    async function charger() {
      setChargement(true);
      setErreur("");
      try {
        const listeControles = await listerControles();
        setControles(Array.isArray(listeControles) ? listeControles : listeControles.results || []);
        if (estAdmin) {
          try {
            const tableauBord = await recupererTableauBordRentabilite();
            setIndicateurs(tableauBord);
          } catch {
            setIndicateurs(null);
          }
        } else {
          setIndicateurs(null);
        }
      } catch {
        setErreur(t("controles.erreurChargement"));
      } finally {
        setChargement(false);
      }
    }
    charger();
  }, [estAdmin, t]);

  const { cleTri, directionTri, gererTri, donneesTriees: controlesTries } = useTriTableau(controles);

  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);
  const controlesPaginees = useMemo(
    () => controlesTries.slice(page * surPage, page * surPage + surPage),
    [controlesTries, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, controlesPaginees.length);

  const rentabiliteSegments = useMemo(() => {
    if (!indicateurs) return [];
    return [
      ["SOUS_MARGE", indicateurs.nombre_sous_marge],
      ["DANS_LA_NORME", indicateurs.nombre_dans_la_norme],
      ["SUR_MARGE", indicateurs.nombre_sur_marge],
    ]
      .filter((x) => x[1] > 0)
      .map(([code, value]) => ({
        label: tRef("resultatsControle", code, LIBELLES_RESULTAT_CONTROLE),
        value,
        couleur: MARGE_HEX[code],
      }));
  }, [indicateurs, tRef]);

  if (chargement) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, mt: 12 }}>
        <CircularProgress />
        <Typography variant="body2" color="text.secondary">
          {t("controles.chargement")}
        </Typography>
      </Box>
    );
  }

  return (
    <Box>
      <PageHeader
        icone={<AssessmentIcon />}
        titre={t("controles.titre")}
        sousTitre={t("controles.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreur && <Alert severity="warning" sx={{ mb: 3 }}>{erreur}</Alert>}

      <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 1.5 }}>
        <BoutonExport
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Rentabilite_${Date.now()}.pdf`,
              titre: t("controles.export.titre"),
              sousTitre: t("controles.export.sousTitre"),
              meta: e.metaEdition(controles.length, t("controles.export.document"), t, locale),
              colonnes: [
                e.colonne(t("controles.colonnes.dossier"), "dossier_numero"),
                e.colonne(t("controles.colonnes.atelier"), "atelier_nom"),
                e.colonnePerso(t("controles.colonnes.composant"), (c) =>
                  c.composant_designation ? `C${c.composant_ordre} · ${c.composant_designation}` : t("controles.global")
                ),
                e.colonnePerso(t("controles.colonnes.coutReel"), (c) =>
                  `${formaterNombre(c.cout_reel_total, locale)} Ar`, "right"
                ),
                e.colonnePerso(t("controles.colonnes.ecart"), (c) =>
                  c.ecart_prix_revient != null
                    ? `${formaterNombre(c.ecart_prix_revient, locale)} Ar`
                    : "",
                  "right"
                ),
                e.colonnePerso(t("controles.colonnes.margePct"), (c) => `${c.marge_reelle_pourcentage}%`, "right"),
                e.colonnePerso(t("controles.colonnes.resultat"), (c) => tRef("resultatsControle", c.resultat, LIBELLES_RESULTAT_CONTROLE)),
                e.colonnePerso(t("controles.colonnes.ecartSignificatif"), (c) => (c.ecart_significatif ? t("controles.significatif") : "")),
                e.colonnePerso(t("controles.colonnes.date"), (c) => formaterDate(c.date_controle, locale)),
              ],
              lignes: controles,
            });
          }}
          surExcel={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterExcel({
              fichier: `Rentabilite_${Date.now()}.xlsx`,
              feuilles: [{
                nom: t("controles.export.feuille"),
                titre: t("controles.export.ficheTitre"),
                meta: e.metaEdition(controles.length, t("controles.export.document"), t, locale),
                colonnes: [
                  e.colonne(t("controles.colonnes.dossier"), "dossier_numero"),
                  e.colonne(t("controles.colonnes.atelier"), "atelier_nom"),
                  e.colonnePerso(t("controles.colonnes.composant"), (c) =>
                    c.composant_designation ? `C${c.composant_ordre} · ${c.composant_designation}` : t("controles.global")
                  ),
                  e.colonnePerso(t("controles.colonnes.coutReelAr"), (c) => formaterNombre(c.cout_reel_total, locale), "right"),
                  e.colonnePerso(t("controles.colonnes.ecartAr"), (c) =>
                    c.ecart_prix_revient != null
                      ? formaterNombre(c.ecart_prix_revient, locale)
                      : "",
                    "right"
                  ),
                  e.colonnePerso(t("controles.colonnes.margePct"), (c) => String(c.marge_reelle_pourcentage), "right"),
                  e.colonnePerso(t("controles.colonnes.resultat"), (c) => tRef("resultatsControle", c.resultat, LIBELLES_RESULTAT_CONTROLE)),
                  e.colonnePerso(t("controles.colonnes.ecartSignificatif"), (c) => (c.ecart_significatif ? t("controles.significatif") : "")),
                  e.colonnePerso(t("controles.colonnes.date"), (c) => formaterDate(c.date_controle, locale)),
                ],
                lignes: controles,
              }],
            });
          }}
          libelle={t("commun.exporter")}
          taille="small"
        />
      </Box>

      {/* Indicateurs — même présentation que le tableau de bord */}
      {estAdmin && indicateurs && (
        <Stack spacing={1.5} sx={{ mb: 3 }}>
          <Grid container spacing={1.5} sx={{ alignItems: "stretch" }}>
            <Grid size={{ xs: 12, sm: 6, md: 4 }} sx={{ display: "flex" }}>
              <Box sx={{ width: "100%" }}>
                <CarteIndicateur
                  titre={t("dashboard.indicateurs.margeMoyenne")}
                  valeur={`${indicateurs.marge_moyenne_pourcentage ?? 0}%`}
                  sousTitre={t("dashboard.sousTitres.controles", { n: indicateurs.nombre_controles ?? 0 })}
                  couleur="#1565c0"
                  icone={<TrendingUpIcon fontSize="small" />}
                />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 4 }} sx={{ display: "flex" }}>
              <Box sx={{ width: "100%" }}>
                <CarteIndicateur
                  titre={t("dashboard.indicateurs.ecartsSignificatifs")}
                  valeur={indicateurs.nombre_ecarts_significatifs ?? 0}
                  sousTitre={t("dashboard.sousTitres.surFiches", { n: indicateurs.nombre_controles ?? 0 })}
                  couleur={
                    indicateurs.nombre_ecarts_significatifs ? "#d32f2f" : "#2e7d32"
                  }
                  icone={<WarningAmberIcon fontSize="small" />}
                />
              </Box>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 4 }} sx={{ display: "flex" }}>
              <Box sx={{ width: "100%" }}>
                <CarteIndicateur
                  titre={t("dashboard.indicateurs.controlesRealises")}
                  valeur={indicateurs.nombre_controles ?? 0}
                  sousTitre={t("dashboard.sousTitres.fichesAnalysees")}
                  couleur="#6a1b9a"
                  icone={<AssessmentIcon fontSize="small" />}
                />
              </Box>
            </Grid>
          </Grid>

          {rentabiliteSegments.length > 0 && (
            <Grid container spacing={1.5} sx={{ alignItems: "stretch" }}>
              <Grid size={{ xs: 12, md: 6 }} sx={{ display: "flex" }}>
                <Box sx={{ width: "100%" }}>
                  <Panneau titre={t("dashboard.panneaux.resultatsControle")} sousTitre={t("dashboard.panneaux.repartitionMarges")}>
                    <CarteDonutLegende titre={t("dashboard.donutTitres.resultats")} segments={rentabiliteSegments} />
                  </Panneau>
                </Box>
              </Grid>
            </Grid>
          )}
        </Stack>
      )}

      <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
        <Stack
          direction="row"
          spacing={1.25}
          sx={{
            px: 2,
            py: 1.5,
            borderBottom: "1px solid",
            borderColor: "divider",
            bgcolor: "background.default",
            flexShrink: 0,
            alignItems: "center",
          }}
        >
          <FactCheckIcon color="primary" fontSize="small" />
          <Typography variant="h6" sx={{ fontWeight: 700, fontSize: 15 }}>
            {t("controles.fichesTitre")}
          </Typography>
          <Chip label={t("controles.fichesNombre", { n: controles.length, s: controles.length > 1 ? "s" : "" })} size="small" variant="outlined" />
        </Stack>

        <TableContainer ref={refCadre} sx={{ maxHeight: hauteurCadre ?? 320, overflow: "auto" }}>
          <Table stickyHeader size="small">
            <TableHead>
              <TableRow>
                <EnTeteTriable cle="dossier_numero" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.dossier")}
                </EnTeteTriable>
                <EnTeteTriable cle="atelier_nom" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.atelier")}
                </EnTeteTriable>
                <EnTeteTriable cle="composant_ordre" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.composant")}
                </EnTeteTriable>
                <EnTeteTriable cle="cout_reel_total" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.coutReel")}
                </EnTeteTriable>
                <EnTeteTriable cle="marge_reelle_pourcentage" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.margeReelle")}
                </EnTeteTriable>
                <EnTeteTriable cle="resultat" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.resultat")}
                </EnTeteTriable>
                <EnTeteTriable cle="ecart_significatif" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.ecart")}
                </EnTeteTriable>
                <EnTeteTriable cle="date_controle" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                  {t("controles.colonnes.date")}
                </EnTeteTriable>
              </TableRow>
            </TableHead>
            <TableBody>
              {controlesPaginees.map((controle) => (
                <TableRow
                  key={controle.id}
                  hover
                  sx={{ "&:last-child td": { borderBottom: 0 } }}
                >
                  <TableCell align="center" sx={{ fontWeight: 600 }}>
                    {controle.dossier_numero}
                  </TableCell>
                  <TableCell align="center">{controle.atelier_nom}</TableCell>
                  <TableCell align="center">
                    {controle.composant_designation
                      ? `C${controle.composant_ordre} · ${controle.composant_designation}`
                      : t("controles.global")}
                  </TableCell>
                  <TableCell align="center">
                    {formaterNombre(controle.cout_reel_total, locale)} Ar
                    {controle.prix_revient_estime != null && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        {t("controles.estime", { montant: formaterNombre(controle.prix_revient_estime, locale) })}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell align="center" sx={{ fontWeight: 600 }}>
                    {controle.marge_reelle_pourcentage}%
                  </TableCell>

                  {/* Résultat : texte coloré */}
                  <TableCell align="center">
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 700,
                        color: COULEUR_TEXTE_RESULTAT[controle.resultat] || "text.primary",
                      }}
                    >
                      {tRef("resultatsControle", controle.resultat, LIBELLES_RESULTAT_CONTROLE)}
                    </Typography>
                  </TableCell>

                  {/* Écart : montant normal ; seul « Significatif » en couleur */}
                  <TableCell align="center">
                    {controle.ecart_prix_revient != null && (
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {formaterNombre(controle.ecart_prix_revient, locale)} Ar
                      </Typography>
                    )}
                    {controle.ecart_significatif && (
                      <Typography
                        variant="caption"
                        sx={{
                          display: "block",
                          fontWeight: 700,
                          color: "warning.main",
                          mt: 0.25,
                        }}
                      >
                        {t("controles.significatif")}
                      </Typography>
                    )}
                  </TableCell>

                  <TableCell align="center">
                    {formaterDate(controle.date_controle, locale)}
                  </TableCell>
                </TableRow>
              ))}
              {controles.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} align="center" sx={{ py: 5, color: "text.secondary" }}>
                    {t("controles.aucunControle")}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>

        <PaginationBar
          compte={controles.length}
          page={page}
          surPage={surPage}
          onPageChange={setPage}
          onSurPageChange={(nouvelleValeur) => { setSurPage(nouvelleValeur); setPage(0); }}
        />
      </Paper>
    </Box>
  );
}