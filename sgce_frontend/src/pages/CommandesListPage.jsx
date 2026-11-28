import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogContent,
  DialogTitle, IconButton, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import VisibilityIcon from "@mui/icons-material/Visibility";
import CloseIcon from "@mui/icons-material/Close";
import AssignmentIcon from "@mui/icons-material/Assignment";
import { alpha } from "@mui/material/styles";
import { useSelector } from "react-redux";

import { listerCommandes } from "../api/commandesApi";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDate } from "../i18n/formatters";
import {
  LIBELLES_NATURE_COMMANDE, LIBELLES_STATUT_COMMANDE,
} from "../constants/roles";
import PageHeader from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import EnTeteTriable from "../components/common/EnTeteTriable";
import { STYLE_EN_TETE } from "../utils/stylesTableau";
import PaginationBar from "../components/common/PaginationBar";
import BoutonExport from "../components/common/BoutonExport";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import { messageErreurApi } from "../utils/erreursApi";
import { peutGererCommercial } from "../utils/permissions";
import NouvelleCommandeForm from "../components/commandes/NouvelleCommandeForm";
import CommandeDetailContent from "../components/commandes/CommandeDetailContent";

const COULEUR_TEXTE_STATUT = {
  EN_ATTENTE: "text.secondary",
  DEVIS: "info.main",
  VALIDEE: "primary.main",
  EN_PRODUCTION: "warning.main",
  LIVREE: "success.main",
  ANNULEE: "error.main",
};

// Codes de statut proposés au filtre : le libellé est traduit à l'affichage
// par tRef() ; la valeur vide « » correspond à « Tous ».
const OPTIONS_STATUT = ["", ...Object.keys(LIBELLES_STATUT_COMMANDE)];

export default function CommandesListPage() {
  const { t, tRef, locale } = useLangue();
  const { utilisateur } = useSelector((s) => s.auth);
  const role = utilisateur?.role;
  const peutCreer = peutGererCommercial(utilisateur);
  const peutVoir = Boolean(role);

  const { afficherSucces } = useNotifier();
  const [commandes, setCommandes] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [recherche, setRecherche] = useState("");
  const [filtreStatut, setFiltreStatut] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);

  const [modaleCreationOuverte, setModaleCreationOuverte] = useState(false);
  const [commandeSelectionneeId, setCommandeSelectionneeId] = useState(null);
  const generationRequete = useRef(0);

  const chargerDonnees = useCallback(async () => {
    const generation = ++generationRequete.current;
    try {
      const d = await listerCommandes();
      if (generation === generationRequete.current) {
        setCommandes(Array.isArray(d) ? d : d.results || []);
        setErreur("");
      }
    } catch (err) {
      if (generation === generationRequete.current) {
        setErreur(messageErreurApi(err, t, { repli: t("commandes.chargementErreur") }));
      }
    } finally {
      if (generation === generationRequete.current) setChargement(false);
    }
  }, [t]);

  const charger = useCallback(() => {
    setChargement(true);
    setErreur("");
    setPage(0);
    return chargerDonnees();
  }, [chargerDonnees]);

  useEffect(() => {
    let actif = true;
    const generation = ++generationRequete.current;
    listerCommandes()
      .then((d) => {
        if (actif && generation === generationRequete.current) {
          setCommandes(Array.isArray(d) ? d : d.results || []);
          setErreur("");
        }
      })
      .catch((err) => {
        if (actif && generation === generationRequete.current) {
          setErreur(messageErreurApi(err, t, { repli: t("commandes.chargementErreur") }));
        }
      })
      .finally(() => {
        if (actif && generation === generationRequete.current) setChargement(false);
      });
    return () => {
      actif = false;
      if (generation === generationRequete.current) generationRequete.current += 1;
    };
  }, [t]);

  const commandesFiltrees = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return commandes.filter((c) => {
      const correspondRecherche =
        !q ||
        [c.numero, c.organisme_nom, c.atelier]
          .filter(Boolean)
          .some((champ) => String(champ).toLowerCase().includes(q));
      const correspondStatut = !filtreStatut || c.statut === filtreStatut;
      return correspondRecherche && correspondStatut;
    });
  }, [commandes, recherche, filtreStatut]);

  const comptesStatut = useMemo(() => {
    const c = { "": commandes.length };
    OPTIONS_STATUT.forEach((code) => { if (code) c[code] = 0; });
    commandes.forEach((cmd) => { if (c[cmd.statut] !== undefined) c[cmd.statut] += 1; });
    return c;
  }, [commandes]);

  const { cleTri, directionTri, gererTri, donneesTriees } = useTriTableau(commandesFiltrees);
  const commandesPaginees = useMemo(
    () => donneesTriees.slice(page * surPage, page * surPage + surPage),
    [donneesTriees, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, commandesPaginees.length);

  // N'appliquer une hauteur max que s'il y a assez de lignes (évite le vide coloré en bas)
  const cadrePlein = commandesPaginees.length >= 5;

  const gererRecherche = (valeur) => {
    setRecherche(valeur);
    setPage(0);
  };

  const gererCommandeCreee = (commande) => {
    setModaleCreationOuverte(false);
    charger();
    setCommandeSelectionneeId(commande.id);
    afficherSucces(t("commandes.commandeCreee", { numero: commande.numero }));
  };

  return (
    <Box sx={{ pb: 4 }}>
      <PageHeader
        icone={<AssignmentIcon />}
        titre={t("commandes.titre")}
        sousTitre={t("commandes.sousTitre", { n: commandes.length, s: commandes.length > 1 ? "s" : "" })}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreur && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          onClose={() => setErreur("")}
          action={(
            <Button color="inherit" size="small" onClick={charger} disabled={chargement}>
              {t("commun.reessayer")}
            </Button>
          )}
        >
          {erreur}
        </Alert>
      )}

      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{ mb: 2, alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}
      >
        <SearchField
          valeur={recherche}
          onChange={(e) => gererRecherche(e.target.value)}
          placeholder={t("commandes.recherche")}
          largeur={320}
          sx={{ mb: 0, flexGrow: 1, maxWidth: 360 }}
        />

        <TextField
          select
          size="small"
          label={t("commandes.filtreStatut")}
          value={filtreStatut}
          onChange={(e) => { setFiltreStatut(e.target.value); setPage(0); }}
          sx={{ minWidth: 160, "& .MuiInputBase-root": { fontSize: 13 } }}
          slotProps={{
            select: {
              renderValue: () => (
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {filtreStatut ? tRef("statutsCommande", filtreStatut, LIBELLES_STATUT_COMMANDE) : t("commun.tous")}
                </Typography>
              ),
            },
          }}
        >
          {OPTIONS_STATUT.map((code) => (
            <MenuItem key={code} value={code} sx={{ fontSize: 13 }}>
              <Typography variant="body2" sx={{ flexGrow: 1 }}>{code ? tRef("statutsCommande", code, LIBELLES_STATUT_COMMANDE) : t("commun.tous")}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ ml: 3 }}>
                {comptesStatut[code] ?? 0}
              </Typography>
            </MenuItem>
          ))}
        </TextField>

        <BoutonExport
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Commandes_${Date.now()}.pdf`,
              titre: t("commandes.exportTitre"),
              sousTitre: recherche
                ? t("commandes.exportFiltre", { recherche })
                : filtreStatut
                  ? t("commandes.exportStatut", { statut: tRef("statutsCommande", filtreStatut, LIBELLES_STATUT_COMMANDE) })
                  : "",
              meta: e.metaEdition(commandesFiltrees.length, t("commandes.exportDocument"), t, locale),
              colonnes: [
                e.colonne(t("commandes.colonnes.numero"), "numero"),
                e.colonne(t("commandes.colonnes.organisme"), "organisme_nom"),
                e.colonnePerso(t("commandes.colonnes.nature"), (c) => tRef("naturesCommande", c.nature, LIBELLES_NATURE_COMMANDE)),
                e.colonne(t("commandes.colonnes.atelier"), "atelier"),
                e.colonne(t("commandes.colonnes.delai"), "delai_contractuel"),
                e.colonne(t("commandes.colonnes.livraisonSouhaitee"), "date_livraison_souhaitee"),
                e.colonnePerso(t("commandes.colonnes.statut"), (c) => tRef("statutsCommande", c.statut, LIBELLES_STATUT_COMMANDE)),
              ],
              lignes: commandesFiltrees,
            });
          }}
          surExcel={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterExcel({
              fichier: `Commandes_${Date.now()}.xlsx`,
              feuilles: [{
                nom: t("commandes.exportFeuille"),
                titre: t("commandes.exportTitre"),
                sousTitre: recherche
                  ? t("commandes.exportFiltre", { recherche })
                  : filtreStatut
                    ? t("commandes.exportStatut", { statut: tRef("statutsCommande", filtreStatut, LIBELLES_STATUT_COMMANDE) })
                    : "",
                meta: e.metaEdition(commandesFiltrees.length, t("commandes.exportDocument"), t, locale),
                colonnes: [
                  e.colonne(t("commandes.colonnes.numero"), "numero"),
                  e.colonne(t("commandes.colonnes.organisme"), "organisme_nom"),
                  e.colonnePerso(t("commandes.colonnes.nature"), (c) => tRef("naturesCommande", c.nature, LIBELLES_NATURE_COMMANDE)),
                  e.colonne(t("commandes.colonnes.atelier"), "atelier"),
                  e.colonne(t("commandes.colonnes.delai"), "delai_contractuel"),
                  e.colonne(t("commandes.colonnes.livraisonSouhaitee"), "date_livraison_souhaitee"),
                  e.colonnePerso(t("commandes.colonnes.statut"), (c) => tRef("statutsCommande", c.statut, LIBELLES_STATUT_COMMANDE)),
                  e.colonnePerso(t("commandes.colonnes.quantite"), (c) => String(c.quantite)),
                ],
                lignes: commandesFiltrees,
              }],
            });
          }}
          libelle={t("commun.exporter")}
          taille="small"
        />

        {peutCreer && (
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon />}
            onClick={() => setModaleCreationOuverte(true)}
            sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
          >
            {t("commandes.nouvelleCommande")}
          </Button>
        )}
      </Stack>

      {chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
          <CircularProgress />
        </Box>
      ) : !peutVoir ? (
        <Alert severity="warning">{t("commandes.accesRefuse")}</Alert>
      ) : (
        <Paper
          variant="outlined"
          sx={{
            borderRadius: 2,
            overflow: "hidden",
            bgcolor: "background.paper",
            mb: 3,
          }}
        >
          <TableContainer
            ref={refCadre}
            sx={{
              // Hauteur limitée seulement si ≥ 5 lignes → plus de zone vide colorée
              maxHeight: cadrePlein ? (hauteurCadre ?? 320) : "none",
              overflow: "auto",
              bgcolor: "background.paper",
            }}
          >
            <Table stickyHeader size="small">
              <TableHead>
                <TableRow>
                  <EnTeteTriable cle="numero" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("commandes.colonnes.numero")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="organisme_nom" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("commandes.colonnes.organisme")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="nature" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("commandes.colonnes.nature")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="atelier" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("commandes.colonnes.atelier")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="delai_contractuel" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("commandes.colonnes.delai")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="date_livraison_souhaitee" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("commandes.colonnes.livraisonSouhaitee")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="statut" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("commandes.colonnes.statut")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("commun.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {commandesPaginees.map((commande) => (
                  <TableRow
                    key={commande.id}
                    hover
                    sx={{
                      "&:last-child td": { borderBottom: 0 },
                      bgcolor: "background.paper",
                    }}
                  >
                    <TableCell align="center">{commande.numero}</TableCell>
                    <TableCell align="center">{commande.organisme_nom}</TableCell>
                    <TableCell align="center">
                      {tRef("naturesCommande", commande.nature, LIBELLES_NATURE_COMMANDE)}
                    </TableCell>
                    <TableCell align="center">{commande.atelier}</TableCell>
                    <TableCell align="center">{formaterDate(commande.delai_contractuel, locale)}</TableCell>
                    <TableCell align="center">{formaterDate(commande.date_livraison_souhaitee, locale)}</TableCell>
                    <TableCell align="center">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          color: COULEUR_TEXTE_STATUT[commande.statut] || "text.primary",
                        }}
                      >
                        {tRef("statutsCommande", commande.statut, LIBELLES_STATUT_COMMANDE)}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Tooltip title={t("commandes.voirCommande")}>
                        <IconButton
                          size="small"
                          aria-label={t("commandes.voirCommande")}
                          onClick={() => setCommandeSelectionneeId(commande.id)}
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
                {commandesPaginees.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {recherche || filtreStatut
                        ? t("commandes.aucunFiltre")
                        : t("commandes.aucuneCommande")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {commandesFiltrees.length > 0 && (
            <Box
              sx={{
                borderTop: "1px solid",
                borderColor: "divider",
                bgcolor: "background.paper",
                px: 1,
                py: 0.5,
              }}
            >
              <PaginationBar
                compte={commandesFiltrees.length}
                page={page}
                surPage={surPage}
                onPageChange={setPage}
                onSurPageChange={(nouvelleValeur) => { setSurPage(nouvelleValeur); setPage(0); }}
              />
            </Box>
          )}
        </Paper>
      )}

      <Dialog
        open={modaleCreationOuverte && peutCreer}
        onClose={() => setModaleCreationOuverte(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("commandes.nouvelleCommande")}
          <IconButton onClick={() => setModaleCreationOuverte(false)} aria-label={t("commun.fermer")} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <NouvelleCommandeForm
            onSuccess={gererCommandeCreee}
            onCancel={() => setModaleCreationOuverte(false)}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(commandeSelectionneeId)}
        onClose={() => setCommandeSelectionneeId(null)}
        fullWidth
        maxWidth="md"
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("commandes.detailCommande")}
          <IconButton onClick={() => setCommandeSelectionneeId(null)} aria-label={t("commun.fermer")} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {commandeSelectionneeId && (
            <CommandeDetailContent
              commandeId={commandeSelectionneeId}
              onClose={() => setCommandeSelectionneeId(null)}
              onDossierCreated={charger}
              onCommandeAnnulee={charger}
            />
          )}
        </DialogContent>
      </Dialog>
    </Box>
  );
}