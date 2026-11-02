import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import BusinessIcon from "@mui/icons-material/Business";
import CloseIcon from "@mui/icons-material/Close";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import AssignmentIcon from "@mui/icons-material/Assignment";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";

import {
  listerCommandes, listerOrganismes, modifierOrganisme, recupererOrganisme, supprimerOrganisme,
} from "../api/commandesApi";
import { LIBELLES_NATURE_COMMANDE, LIBELLES_STATUT_COMMANDE } from "../constants/roles";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import EnTeteTriable, { STYLE_EN_TETE } from "../components/common/EnTeteTriable";
import PaginationBar from "../components/common/PaginationBar";
import ConfirmDialog from "../components/common/ConfirmDialog";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { VALEUR_VIDE } from "../i18n/formatters";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";

const COULEUR_STATUT = {
  EN_ATTENTE: "text.secondary",
  DEVIS: "info.main",
  VALIDEE: "primary.main",
  EN_PRODUCTION: "warning.main",
  LIVREE: "success.main",
  ANNULEE: "error.main",
};

const TYPES_ORGANISME = [
  "MINISTERE",
  "COLLECTIVITE",
  "ETABLISSEMENT_PUBLIC",
  "PARTICULIER",
];

const CHAMPS_VIDES = {
  nom: "",
  type: "MINISTERE",
  nif_stat: "",
  adresse: "",
  telephone: "",
  email: "",
  contact_principal: "",
};

function formaterDate(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleDateString(locale);
}

function formaterDateHeure(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function LigneInfo({ label, valeur }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, minWidth: 110 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, textAlign: "right", wordBreak: "break-word" }}>
        {valeur || VALEUR_VIDE}
      </Typography>
    </Stack>
  );
}

export default function OrganismesPage() {
  const navigate = useNavigate();
  const { afficherSucces, afficherErreur } = useNotifier();
  const { t, tRef, locale } = useLangue();
  const role = useSelector((state) => state.auth.utilisateur?.role);
  const peutSupprimer = role === "ADMIN";

  const [organismes, setOrganismes] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(10);

  const [organismeOuvert, setOrganismeOuvert] = useState(null);
  const [historique, setHistorique] = useState([]);
  const [chargementHistorique, setChargementHistorique] = useState(false);

  const [organismeEnEdition, setOrganismeEnEdition] = useState(null);
  const [enregistrement, setEnregistrement] = useState(false);
  const [organismeASupprimer, setOrganismeASupprimer] = useState(null);
  const [suppressionEnCours, setSuppressionEnCours] = useState(false);

  useEffect(() => {
    let actif = true;
    listerOrganismes()
      .then((d) => {
        if (actif) setOrganismes(Array.isArray(d) ? d : d.results || []);
      })
      .catch(() => {
        if (actif) setErreur(t("organismes.chargementErreur"));
      })
      .finally(() => {
        if (actif) setChargement(false);
      });
    return () => { actif = false; };
    // Le chargement initial ne doit pas être relancé à chaque changement de langue :
    // seul le message d'erreur dépend de `t`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const organismesFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!q) return organismes;
    return organismes.filter((o) =>
      [o.nom, o.type_display, o.nif_stat, o.telephone, o.email, o.contact_principal]
        .filter(Boolean)
        .some((champ) => String(champ).toLowerCase().includes(q))
    );
  }, [organismes, recherche]);

  const { cleTri, directionTri, gererTri, donneesTriees } = useTriTableau(organismesFiltres);
  const organismesPaginees = useMemo(
    () => donneesTriees.slice(page * surPage, page * surPage + surPage),
    [donneesTriees, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, organismesPaginees.length);
  const cadrePlein = organismesPaginees.length >= 5;

  const gererRecherche = (valeur) => {
    setRecherche(valeur);
    setPage(0);
  };

  const ouvrirFiche = async (organisme) => {
    setOrganismeOuvert(organisme);
    setHistorique([]);
    setChargementHistorique(true);
    try {
      // Fiche fraîche (compteur de commandes à jour) + historique du client.
      const [fiche, commandes] = await Promise.all([
        recupererOrganisme(organisme.id),
        listerCommandes({ organisme: organisme.id }),
      ]);
      setOrganismeOuvert(fiche);
      setHistorique(Array.isArray(commandes) ? commandes : commandes.results || []);
    } catch {
      setHistorique([]);
    } finally {
      setChargementHistorique(false);
    }
  };

  const fermerFiche = () => {
    setOrganismeOuvert(null);
    setHistorique([]);
  };

  const ouvrirEdition = (organisme) => {
    setOrganismeEnEdition({
      ...CHAMPS_VIDES,
      ...organisme,
      type: organisme.type || "MINISTERE",
    });
  };

  const fermerEdition = () => {
    if (!enregistrement) setOrganismeEnEdition(null);
  };

  const enregistrer = async () => {
    if (!organismeEnEdition?.nom?.trim()) {
      afficherErreur(t("organismes.nomObligatoire"));
      return;
    }
    setEnregistrement(true);
    try {
      const donnees = {
        nom: organismeEnEdition.nom.trim(),
        type: organismeEnEdition.type,
        nif_stat: organismeEnEdition.nif_stat || "",
        adresse: organismeEnEdition.adresse || "",
        telephone: organismeEnEdition.telephone || "",
        email: organismeEnEdition.email || "",
        contact_principal: organismeEnEdition.contact_principal || "",
      };
      const maj = await modifierOrganisme(organismeEnEdition.id, donnees);
      setOrganismes((liste) => liste.map((o) => (o.id === maj.id ? { ...o, ...maj } : o)));
      afficherSucces(t("organismes.modificationReussie", { nom: maj.nom }));
      setOrganismeEnEdition(null);
    } catch {
      afficherErreur(t("organismes.modificationErreur"));
    } finally {
      setEnregistrement(false);
    }
  };

  const confirmerSuppression = async () => {
    if (!organismeASupprimer) return;
    setSuppressionEnCours(true);
    try {
      await supprimerOrganisme(organismeASupprimer.id);
      setOrganismes((liste) => liste.filter((o) => o.id !== organismeASupprimer.id));
      afficherSucces(t("organismes.suppressionReussie", { nom: organismeASupprimer.nom }));
      setOrganismeASupprimer(null);
    } catch (e) {
      afficherErreur(
        e?.response?.data?.detail || t("organismes.suppressionErreur")
      );
    } finally {
      setSuppressionEnCours(false);
    }
  };

  return (
    <Box sx={{ pb: 4 }}>
      <PageHeader
        icone={<BusinessIcon />}
        titre={t("organismes.titre")}
        sousTitre={t("organismes.sousTitre", {
          n: organismes.length,
          s: organismes.length > 1 ? "s" : "",
        })}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreur && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setErreur("")}>
          {erreur}
        </Alert>
      )}

      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        alignItems="center"
        sx={{ mb: 2, justifyContent: "space-between", flexShrink: 0 }}
      >
        <SearchField
          valeur={recherche}
          onChange={(e) => gererRecherche(e.target.value)}
          placeholder={t("organismes.recherche")}
          largeur={320}
          sx={{ mb: 0, flexGrow: 1, maxWidth: 360 }}
        />
      </Stack>

      {chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
          <CircularProgress />
        </Box>
      ) : (
        <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", bgcolor: "background.paper", mb: 3 }}>
          <TableContainer
            ref={refCadre}
            sx={{
              // Défilement horizontal naturel : le tableau contient beaucoup
              // de colonnes, la dernière (Actions) doit rester accessible.
              overflowX: "auto",
              overflowY: cadrePlein ? "auto" : "visible",
              maxHeight: cadrePlein ? (hauteurCadre ?? 320) : "none",
              bgcolor: "background.paper",
            }}
          >
            <Table stickyHeader size="small" sx={{ minWidth: 1060 }}>
              <TableHead>
                <TableRow>
                  <EnTeteTriable
                    cle="nom"
                    cleTri={cleTri}
                    directionTri={directionTri}
                    onTri={gererTri}
                    sx={{ minWidth: 210 }}
                  >
                    {t("organismes.colonnes.nom")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="type_display" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.type")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="nif_stat" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.nifStat")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="contact_principal" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.contact")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="telephone" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.telephone")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="email" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.email")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="nombre_commandes" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.commandes")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="date_creation" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.creeLe")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={{ ...STYLE_EN_TETE, minWidth: 120 }}>{t("commun.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {organismesPaginees.map((organisme) => (
                  <TableRow
                    key={organisme.id}
                    hover
                    sx={{ "&:last-child td": { borderBottom: 0 }, bgcolor: "background.paper" }}
                  >
                    <TableCell align="center" sx={{ minWidth: 210 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {organisme.nom}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      {tRef("typesOrganisme", organisme.type) || VALEUR_VIDE}
                    </TableCell>
                    <TableCell align="center">{organisme.nif_stat || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{organisme.contact_principal || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{organisme.telephone || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{organisme.email || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {organisme.nombre_commandes ?? 0}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">{formaterDate(organisme.date_creation, locale)}</TableCell>
                    <TableCell align="center">
                      <Stack direction="row" spacing={0.25} justifyContent="center">
                        <Tooltip title={t("organismes.voirFiche")}>
                          <IconButton
                            size="small"
                            onClick={() => ouvrirFiche(organisme)}
                            sx={{ color: "primary.main" }}
                          >
                            <VisibilityOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={t("commun.modifier")}>
                          <IconButton
                            size="small"
                            onClick={() => ouvrirEdition(organisme)}
                            sx={{ color: "warning.main" }}
                          >
                            <EditOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {peutSupprimer && (
                          <Tooltip
                            title={
                              (organisme.nombre_commandes ?? 0) > 0
                                ? t("organismes.suppressionImpossible")
                                : t("commun.supprimer")
                            }
                          >
                            <span>
                              <IconButton
                                size="small"
                                disabled={(organisme.nombre_commandes ?? 0) > 0}
                                onClick={() => setOrganismeASupprimer(organisme)}
                                sx={{ color: "error.main" }}
                              >
                                <DeleteOutlineIcon fontSize="small" />
                              </IconButton>
                            </span>
                          </Tooltip>
                        )}
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
                {organismesPaginees.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={9} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {recherche
                        ? t("organismes.aucunResultat")
                        : t("organismes.aucunOrganisme")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {organismesFiltres.length > 0 && (
            <Box sx={{ borderTop: "1px solid", borderColor: "divider", bgcolor: "background.paper", px: 1, py: 0.5 }}>
              <PaginationBar
                compte={organismesFiltres.length}
                page={page}
                surPage={surPage}
                onPageChange={setPage}
                onSurPageChange={(nouvelleValeur) => { setSurPage(nouvelleValeur); setPage(0); }}
              />
            </Box>
          )}
        </Paper>
      )}

      {/* Fiche : coordonnées + historique des commandes */}
      <Dialog open={Boolean(organismeOuvert)} onClose={fermerFiche} fullWidth maxWidth="md">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
          <Stack direction="row" alignItems="center" spacing={1.5}>
            <PastilleIcone icone={<BusinessIcon sx={{ fontSize: 18 }} />} couleur="primary.main" taille={32} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t("organismes.ficheTitre")}
            </Typography>
          </Stack>
          <IconButton onClick={fermerFiche} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {organismeOuvert && (
            <>
              <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2 }}>
                <Box
                  sx={{
                    width: 52, height: 52, borderRadius: 2, bgcolor: "primary.main", color: "#fff",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontWeight: 700, fontSize: 22, flexShrink: 0,
                  }}
                >
                  {(organismeOuvert.nom || "?").charAt(0).toUpperCase()}
                </Box>
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.25 }}>
                    {organismeOuvert.nom}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {tRef("typesOrganisme", organismeOuvert.type) || VALEUR_VIDE}
                  </Typography>
                </Box>
              </Stack>

              <Box
                sx={{
                  display: "grid",
                  gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
                  columnGap: 3,
                  rowGap: 1,
                  p: 1.5,
                  borderRadius: 2,
                  bgcolor: "action.hover",
                }}
              >
                <LigneInfo label={t("organismes.colonnes.nifStat")} valeur={organismeOuvert.nif_stat} />
                <LigneInfo label={t("organismes.colonnes.telephone")} valeur={organismeOuvert.telephone} />
                <LigneInfo label={t("organismes.colonnes.email")} valeur={organismeOuvert.email} />
                <LigneInfo label={t("organismes.colonnes.contact")} valeur={organismeOuvert.contact_principal} />
                <LigneInfo label={t("organismes.champs.adresse")} valeur={organismeOuvert.adresse} />
                <LigneInfo label={t("organismes.colonnes.creeLe")} valeur={formaterDateHeure(organismeOuvert.date_creation, locale)} />
              </Box>

              <Divider sx={{ my: 2 }} />

              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
                <AssignmentIcon sx={{ fontSize: 18, color: "text.secondary" }} />
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  {t("organismes.historique")}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  ({historique.length})
                </Typography>
              </Stack>

              {chargementHistorique ? (
                <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
                  <CircularProgress size={24} />
                </Box>
              ) : historique.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                  {t("organismes.aucunHistorique")}
                </Typography>
              ) : (
                <TableContainer sx={{ maxHeight: 280 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("organismes.colonnes.numero")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("organismes.colonnes.date")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("organismes.colonnes.nature")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("organismes.colonnes.atelier")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("organismes.colonnes.statut")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("organismes.colonnes.action")}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {historique.map((commande) => (
                        <TableRow key={commande.id} hover>
                          <TableCell align="center">{commande.numero}</TableCell>
                          <TableCell align="center">{formaterDate(commande.date_commande, locale)}</TableCell>
                          <TableCell align="center">
                            {tRef("naturesCommande", commande.nature, LIBELLES_NATURE_COMMANDE)}
                          </TableCell>
                          <TableCell align="center">{commande.atelier || VALEUR_VIDE}</TableCell>
                          <TableCell align="center">
                            <Typography
                              variant="body2"
                              sx={{ fontWeight: 700, color: COULEUR_STATUT[commande.statut] || "text.primary" }}
                            >
                              {tRef("statutsCommande", commande.statut, LIBELLES_STATUT_COMMANDE)}
                            </Typography>
                          </TableCell>
                          <TableCell align="center">
                            <Tooltip title={t("organismes.ouvrirCommande")}>
                              <IconButton
                                size="small"
                                onClick={() => { fermerFiche(); navigate(`/commandes/${commande.id}`); }}
                                sx={{ color: "primary.main" }}
                              >
                                <VisibilityOutlinedIcon fontSize="small" />
                              </IconButton>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Modification */}
      <Dialog open={Boolean(organismeEnEdition)} onClose={fermerEdition} fullWidth maxWidth="sm">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("organismes.modifierTitre")}
          <IconButton onClick={fermerEdition} size="small" disabled={enregistrement}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {organismeEnEdition && (
            <Stack spacing={2} sx={{ pt: 0.5 }}>
              <TextField
                label={t("organismes.champs.nomOrganisme")}
                size="small"
                fullWidth
                required
                value={organismeEnEdition.nom}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, nom: e.target.value }))}
              />
              <TextField
                select
                label={t("organismes.colonnes.type")}
                size="small"
                fullWidth
                value={organismeEnEdition.type}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, type: e.target.value }))}
              >
                {TYPES_ORGANISME.map((type) => (
                  <MenuItem key={type} value={type}>{tRef("typesOrganisme", type)}</MenuItem>
                ))}
              </TextField>
              <TextField
                label={t("organismes.colonnes.nifStat")}
                size="small"
                fullWidth
                value={organismeEnEdition.nif_stat}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, nif_stat: e.target.value }))}
              />
              <TextField
                label={t("organismes.champs.adresse")}
                size="small"
                fullWidth
                value={organismeEnEdition.adresse}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, adresse: e.target.value }))}
              />
              <TextField
                label={t("organismes.colonnes.telephone")}
                size="small"
                fullWidth
                value={organismeEnEdition.telephone}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, telephone: e.target.value }))}
              />
              <TextField
                label={t("organismes.colonnes.email")}
                type="email"
                size="small"
                fullWidth
                value={organismeEnEdition.email}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, email: e.target.value }))}
              />
              <TextField
                label={t("organismes.colonnes.contact")}
                size="small"
                fullWidth
                value={organismeEnEdition.contact_principal}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, contact_principal: e.target.value }))}
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={fermerEdition} disabled={enregistrement}>{t("commun.annuler")}</Button>
          <Button
            variant="contained"
            onClick={enregistrer}
            disabled={enregistrement}
            startIcon={enregistrement ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {enregistrement ? t("commun.enregistrement") : t("commun.enregistrer")}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Suppression */}
      <ConfirmDialog
        ouvert={Boolean(organismeASupprimer)}
        titre={t("organismes.supprimerTitre")}
        message={
          organismeASupprimer
            ? t("organismes.supprimerMessage", { nom: organismeASupprimer.nom })
            : ""
        }
        icone={<DeleteOutlineIcon />}
        couleur="error"
        texteConfirmer={t("commun.supprimer")}
        enCours={suppressionEnCours}
        onConfirmer={confirmerSuppression}
        onAnnuler={() => { if (!suppressionEnCours) setOrganismeASupprimer(null); }}
      />
    </Box>
  );
}
