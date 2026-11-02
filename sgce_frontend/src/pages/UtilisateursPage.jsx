import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Avatar, Box, Button, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, IconButton, InputAdornment, Menu, MenuItem, Paper,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import PeopleIcon from "@mui/icons-material/People";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import ToggleOnIcon from "@mui/icons-material/ToggleOn";
import ToggleOffIcon from "@mui/icons-material/ToggleOff";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import { useSelector } from "react-redux";

import {
  creerUtilisateur,
  listerUtilisateurs,
  modifierUtilisateur,
  supprimerUtilisateur,
} from "../api/utilisateursApi";
import { COULEURS_ROLES, LIBELLES_ROLES } from "../constants/roles";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import ConfirmDialog from "../components/common/ConfirmDialog";
import AvatarStatut from "../components/common/AvatarStatut";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { VALEUR_VIDE } from "../i18n/formatters";
import EnTeteTriable, { STYLE_EN_TETE } from "../components/common/EnTeteTriable";
import PaginationBar from "../components/common/PaginationBar";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import BoutonExport from "../components/common/BoutonExport";
import { urlMedia } from "../utils/media";

const COMPTE_VIDE = {
  username: "",
  email: "",
  first_name: "",
  last_name: "",
  telephone: "",
  password: "",
  password_confirm: "",
  role: "AGENT_SDO",
};

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees.results || [];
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

function formaterDate(valeur, locale) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleDateString(locale);
}

function LigneInfo({ label, valeur }) {
  return (
    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={2}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, minWidth: 120 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, textAlign: "right" }}>
        {valeur}
      </Typography>
    </Stack>
  );
}

export default function UtilisateursPage() {
  const { t, tRef, locale } = useLangue();
  const { utilisateur: utilisateurConnecte } = useSelector((state) => state.auth);
  const { afficherSucces } = useNotifier();

  const [utilisateurs, setUtilisateurs] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);

  const [dialogueOuvert, setDialogueOuvert] = useState(false);
  const [utilisateurEnEdition, setUtilisateurEnEdition] = useState(null);
  const [formulaire, setFormulaire] = useState(COMPTE_VIDE);
  const [enCours, setEnCours] = useState(false);
  const [voirMotDePasse, setVoirMotDePasse] = useState(false);
  const [voirConfirmation, setVoirConfirmation] = useState(false);
  const [erreurFormulaire, setErreurFormulaire] = useState("");

  const [dialogueConfirmationActivation, setDialogueConfirmationActivation] = useState({
    ouvert: false, utilisateur: null,
  });
  const [ancrageRole, setAncrageRole] = useState(null);
  const [utilisateurRoleCible, setUtilisateurRoleCible] = useState(null);
  const [confirmationRole, setConfirmationRole] = useState(null);

  const [utilisateurAVoir, setUtilisateurAVoir] = useState(null);
  const [confirmationSuppression, setConfirmationSuppression] = useState(null);
  const [suppressionEnCours, setSuppressionEnCours] = useState(false);

  const charger = async (silencieux = false) => {
    if (!silencieux) setChargement(true);
    if (!silencieux) setErreur("");
    try {
      const data = await listerUtilisateurs();
      setUtilisateurs(normaliser(data));
    } catch {
      if (!silencieux) setErreur(t("utilisateurs.chargementErreur"));
    } finally {
      if (!silencieux) setChargement(false);
    }
  };

  // Rafraîchit la liste en arrière-plan pour garder l'indicateur « en ligne »
  // à jour, sans réafficher le chargement ni gêner une édition en cours.
  useEffect(() => {
    charger();
    const intervalle = setInterval(() => {
      if (!document.hidden) charger(true);
    }, 60000);
    return () => clearInterval(intervalle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const utilisateursFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!q) return utilisateurs;
    return utilisateurs.filter((u) =>
      [u.username, u.email, u.first_name, u.last_name, u.telephone, tRef("roles", u.role, LIBELLES_ROLES)]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    );
  }, [utilisateurs, recherche, tRef]);

  const utilisateursEnrichis = useMemo(
    () => utilisateursFiltres.map((u) => ({
      ...u,
      _nomComplet: `${u.first_name || ""} ${u.last_name || ""}`.trim() || u.username,
    })),
    [utilisateursFiltres]
  );

  const { cleTri, directionTri, gererTri, donneesTriees } = useTriTableau(utilisateursEnrichis);
  const utilisateursPaginees = useMemo(
    () => donneesTriees.slice(page * surPage, page * surPage + surPage),
    [donneesTriees, page, surPage]
  );

  const refCadre = useRef(null);
  const hauteurCadre = useHauteurCinqLignes(refCadre, utilisateursPaginees.length);

  const gererRecherche = (valeur) => { setRecherche(valeur); setPage(0); };

  const ouvrirCreation = () => {
    setUtilisateurEnEdition(null);
    setFormulaire(COMPTE_VIDE);
    setVoirMotDePasse(false);
    setVoirConfirmation(false);
    setErreurFormulaire("");
    setDialogueOuvert(true);
  };

  const ouvrirModification = (utilisateur) => {
    setUtilisateurEnEdition(utilisateur);
    setFormulaire({
      username: utilisateur.username,
      email: utilisateur.email || "",
      first_name: utilisateur.first_name || "",
      last_name: utilisateur.last_name || "",
      telephone: utilisateur.telephone || "",
      password: "",
      password_confirm: "",
      role: utilisateur.role,
    });
    setVoirMotDePasse(false);
    setVoirConfirmation(false);
    setErreurFormulaire("");
    setDialogueOuvert(true);
  };

  const validerMotsDePasse = () => {
    const { password, password_confirm } = formulaire;
    if (!utilisateurEnEdition) {
      if (!password) {
        setErreurFormulaire(t("utilisateurs.motDePasseObligatoire"));
        return false;
      }
      if (password !== password_confirm) {
        setErreurFormulaire(t("utilisateurs.motsDePasseNonCorrespondants"));
        return false;
      }
      return true;
    }
    if (password || password_confirm) {
      if (!password) {
        setErreurFormulaire(t("utilisateurs.saisirNouveauMotDePasse"));
        return false;
      }
      if (password !== password_confirm) {
        setErreurFormulaire(t("utilisateurs.motsDePasseNonCorrespondants"));
        return false;
      }
    }
    return true;
  };

  const gererEnregistrement = async () => {
    setErreurFormulaire("");
    if (!validerMotsDePasse()) return;

    setEnCours(true);
    setErreur("");
    try {
      if (utilisateurEnEdition) {
        const donnees = {
          email: formulaire.email,
          first_name: formulaire.first_name,
          last_name: formulaire.last_name,
          telephone: formulaire.telephone,
          role: formulaire.role,
        };
        if (formulaire.password) donnees.password = formulaire.password;
        await modifierUtilisateur(utilisateurEnEdition.id, donnees);
      } else {
        const { password_confirm, ...payload } = formulaire;
        await creerUtilisateur(payload);
      }
      setDialogueOuvert(false);
      setFormulaire(COMPTE_VIDE);
      afficherSucces(
        utilisateurEnEdition ? t("utilisateurs.compteModifie") : t("utilisateurs.compteCree")
      );
      charger();
    } catch (err) {
      const donnees = err.response?.data;
      const premierMessage = donnees ? Object.values(donnees)[0] : null;
      setErreurFormulaire(
        Array.isArray(premierMessage)
          ? premierMessage[0]
          : premierMessage || t("utilisateurs.enregistrementImpossible")
      );
    } finally {
      setEnCours(false);
    }
  };

  const gererBasculeActivation = async (utilisateur) => {
    setErreur("");
    try {
      await modifierUtilisateur(utilisateur.id, { is_active: !utilisateur.is_active });
      afficherSucces(
        utilisateur.is_active
          ? t("utilisateurs.compteDesactive", { username: utilisateur.username })
          : t("utilisateurs.compteReactive", { username: utilisateur.username })
      );
      charger();
    } catch {
      setErreur(t("utilisateurs.modificationImpossible"));
    }
  };

  const demanderBasculeActivation = (utilisateur) => {
    setDialogueConfirmationActivation({ ouvert: true, utilisateur });
  };

  const confirmerBasculeActivation = async () => {
    const u = dialogueConfirmationActivation.utilisateur;
    if (!u) return;
    setDialogueConfirmationActivation({ ouvert: false, utilisateur: null });
    await gererBasculeActivation(u);
  };

  const ouvrirMenuRole = (evenement, utilisateur) => {
    setAncrageRole(evenement.currentTarget);
    setUtilisateurRoleCible(utilisateur);
  };

  const gererChangementRoleMenu = async (nouveauRole) => {
    if (!utilisateurRoleCible) return;
    const u = utilisateurRoleCible;
    setAncrageRole(null);
    setUtilisateurRoleCible(null);
    if (nouveauRole === u.role) return;
    setConfirmationRole({ utilisateur: u, nouveauRole });
  };

  const confirmerChangementRole = async () => {
    const { utilisateur: u, nouveauRole } = confirmationRole || {};
    if (!u) return;
    setConfirmationRole(null);
    setErreur("");
    try {
      await modifierUtilisateur(u.id, { role: nouveauRole });
      afficherSucces(
        t("utilisateurs.roleModifie", { username: u.username, role: tRef("roles", nouveauRole, LIBELLES_ROLES) })
      );
      charger();
    } catch {
      setErreur(t("utilisateurs.modificationRoleImpossible"));
    }
  };

  const ouvrirVoirInfo = (utilisateur) => setUtilisateurAVoir(utilisateur);
  const demanderSuppression = (utilisateur) => setConfirmationSuppression(utilisateur);

  const confirmerSuppression = async () => {
    const cible = confirmationSuppression;
    if (!cible) return;
    setSuppressionEnCours(true);
    setErreur("");
    try {
      await supprimerUtilisateur(cible.id);
      setConfirmationSuppression(null);
      afficherSucces(t("utilisateurs.compteSupprime", { username: cible.username }));
      charger();
    } catch (err) {
      const msg =
        err.response?.data?.detail
        || (typeof err.response?.data === "string" ? err.response.data : null)
        || t("utilisateurs.suppressionImpossible");
      setErreur(msg);
      setConfirmationSuppression(null);
    } finally {
      setSuppressionEnCours(false);
    }
  };

  const estCompteConnecte = (u) => u?.id === utilisateurConnecte?.id;

  const colonnesExport = (e) => [
    e.colonnePerso(t("utilisateurs.colonnes.nom"), (u) => u.last_name || VALEUR_VIDE, "center"),
    e.colonnePerso(t("utilisateurs.colonnes.prenom"), (u) => u.first_name || VALEUR_VIDE, "center"),
    e.colonnePerso(t("utilisateurs.colonnes.identifiant"), (u) => `@${u.username}`, "center"),
    e.colonne(t("utilisateurs.colonnes.email"), "email", "center"),
    e.colonnePerso(t("utilisateurs.colonnes.telephone"), (u) => u.telephone || VALEUR_VIDE, "center"),
    e.colonnePerso(t("utilisateurs.colonnes.role"), (u) => tRef("roles", u.role, LIBELLES_ROLES), "center"),
    e.colonnePerso(t("utilisateurs.colonnes.photo"), (u) => (u.photo ? t("commun.oui") : t("commun.non")), "center"),
    e.colonnePerso(t("utilisateurs.colonnes.statut"), (u) => (u.is_active ? t("utilisateurs.statutActif") : t("utilisateurs.statutDesactive")), "center"),
    e.colonnePerso(t("utilisateurs.colonnes.membreDepuis"), (u) => formaterDate(u.date_joined, locale), "center"),
    e.colonnePerso(t("utilisateurs.colonnes.derniereConnexion"), (u) => formaterDateHeure(u.last_login, locale), "center"),
  ];

  return (
    <Box>
      <PageHeader
        icone={<PeopleIcon />}
        titre={t("utilisateurs.titre")}
        sousTitre={t("utilisateurs.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreur && (
        <Alert severity="error" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setErreur("")}>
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
          placeholder={t("utilisateurs.recherche")}
          largeur={400}
          sx={{ mb: 0, flexGrow: 1, maxWidth: 400 }}
        />
        <BoutonExport
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Utilisateurs_${Date.now()}.pdf`,
              titre: t("utilisateurs.exportTitre"),
              sousTitre: recherche ? t("utilisateurs.exportFiltre", { recherche }) : "",
              meta: e.metaEdition(utilisateursEnrichis.length, t("utilisateurs.exportTitre"), t, locale),
              colonnes: colonnesExport(e),
              lignes: utilisateursEnrichis,
            });
          }}
          surExcel={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterExcel({
              fichier: `Utilisateurs_${Date.now()}.xlsx`,
              feuilles: [{
                nom: t("utilisateurs.feuilleUtilisateurs"),
                titre: t("utilisateurs.exportTitre"),
                sousTitre: recherche ? t("utilisateurs.exportFiltre", { recherche }) : "",
                meta: e.metaEdition(utilisateursEnrichis.length, t("utilisateurs.exportTitre"), t, locale),
                colonnes: colonnesExport(e),
                lignes: utilisateursEnrichis,
              }],
            });
          }}
          libelle={t("commun.exporter")}
          taille="small"
        />
        <Button
          variant="contained"
          size="small"
          startIcon={<AddIcon />}
          onClick={ouvrirCreation}
          sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
        >
          {t("utilisateurs.nouveauCompte")}
        </Button>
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
                  <EnTeteTriable cle="last_name" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.nom")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="first_name" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.prenom")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="username" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.identifiant")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="email" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.email")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="telephone" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.telephone")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="role" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.role")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("utilisateurs.colonnes.photo")}</TableCell>
                  <EnTeteTriable cle="is_active" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.statut")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="date_joined" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.membreDepuis")}
                  </EnTeteTriable>
                  <EnTeteTriable cle="last_login" align="center" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("utilisateurs.colonnes.derniereConnexion")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("commun.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {utilisateursPaginees.map((u) => (
                  <TableRow key={u.id} hover>
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {u.last_name || VALEUR_VIDE}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {u.first_name || VALEUR_VIDE}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Typography variant="body2" color="text.secondary">
                        @{u.username}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">{u.email || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{u.telephone || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">
                      <Chip
                        label={tRef("roles", u.role, LIBELLES_ROLES)}
                        size="small"
                        onClick={(e) => ouvrirMenuRole(e, u)}
                        onDelete={(e) => ouvrirMenuRole(e, u)}
                        deleteIcon={<KeyboardArrowDownIcon />}
                        variant="outlined"
                        sx={{ fontWeight: 600, fontSize: 11.5, cursor: "pointer" }}
                      />
                    </TableCell>
                    <TableCell align="center">
                      <Box
                        sx={{
                          display: "flex",
                          justifyContent: "center",
                          alignItems: "center",
                          width: "100%",
                        }}
                      >
                        <AvatarStatut
                          enLigne={Boolean(u.est_en_ligne)}
                          src={urlMedia(u.photo)}
                          sx={{
                            width: 36,
                            height: 36,
                            fontSize: 13,
                            bgcolor: COULEURS_ROLES[u.role] || "#455A64",
                          }}
                        >
                          {(u.first_name || u.username || "?").charAt(0).toUpperCase()}
                        </AvatarStatut>
                      </Box>
                    </TableCell>
                    <TableCell align="center">
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          color: u.is_active ? "success.main" : "error.main",
                        }}
                      >
                        {u.is_active ? t("utilisateurs.statutActif") : t("utilisateurs.statutDesactive")}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">{formaterDate(u.date_joined, locale)}</TableCell>
                    <TableCell align="center">{formaterDateHeure(u.last_login, locale)}</TableCell>
                    <TableCell align="center">
                      <Stack direction="row" spacing={0.3} justifyContent="center">
                        <Tooltip title={t("utilisateurs.voirInformations")}>
                          <IconButton size="small" color="info" onClick={() => ouvrirVoirInfo(u)}>
                            <VisibilityOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={t("utilisateurs.modifierCompte")}>
                          <IconButton size="small" onClick={() => ouvrirModification(u)}>
                            <EditOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title={u.is_active ? t("utilisateurs.desactiverCompte") : t("utilisateurs.reactiverCompte")}>
                          <span>
                            <IconButton
                              size="small"
                              color={u.is_active ? "success" : "error"}
                              disabled={estCompteConnecte(u)}
                              onClick={() => demanderBasculeActivation(u)}
                            >
                              {u.is_active
                                ? <ToggleOnIcon fontSize="small" />
                                : <ToggleOffIcon fontSize="small" />}
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title={estCompteConnecte(u) ? t("utilisateurs.suppressionPropreCompte") : t("commun.supprimer")}>
                          <span>
                            <IconButton
                              size="small"
                              color="error"
                              disabled={estCompteConnecte(u)}
                              onClick={() => demanderSuppression(u)}
                            >
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                  </TableRow>
                ))}
                {utilisateursPaginees.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={11} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {recherche
                        ? t("utilisateurs.aucunCompte")
                        : t("utilisateurs.aucunCompteListe")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {utilisateursFiltres.length > 0 && (
            <PaginationBar
              compte={utilisateursFiltres.length}
              page={page}
              surPage={surPage}
              onPageChange={setPage}
              onSurPageChange={(nouvelleValeur) => { setSurPage(nouvelleValeur); setPage(0); }}
            />
          )}
        </Paper>
      )}

      <Menu
        anchorEl={ancrageRole}
        open={Boolean(ancrageRole)}
        onClose={() => { setAncrageRole(null); setUtilisateurRoleCible(null); }}
        slotProps={{ paper: { sx: { minWidth: 200 } } }}
      >
        {Object.keys(LIBELLES_ROLES).map((code) => (
          <MenuItem
            key={code}
            selected={utilisateurRoleCible?.role === code}
            onClick={() => gererChangementRoleMenu(code)}
            sx={{ fontSize: 13, fontWeight: 500, minWidth: 200 }}
          >
            {tRef("roles", code, LIBELLES_ROLES)}
          </MenuItem>
        ))}
      </Menu>

      <Dialog open={dialogueOuvert} onClose={() => setDialogueOuvert(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
          <Stack direction="row" alignItems="center" spacing={1.5} sx={{ minWidth: 0 }}>
            <PastilleIcone icone={<PeopleIcon sx={{ fontSize: 18 }} />} taille={32} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>
              {utilisateurEnEdition ? t("utilisateurs.modifierCompteTitre", { username: utilisateurEnEdition.username }) : t("utilisateurs.nouveauCompte")}
            </Typography>
          </Stack>
          <IconButton onClick={() => setDialogueOuvert(false)} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={1.5} sx={{ pt: 0.5 }}>
            {erreurFormulaire && (
              <Alert severity="error" onClose={() => setErreurFormulaire("")}>
                {erreurFormulaire}
              </Alert>
            )}

            <TextField
              label={t("utilisateurs.colonnes.nom")}
              fullWidth
              value={formulaire.last_name}
              onChange={(e) => setFormulaire((f) => ({ ...f, last_name: e.target.value }))}
            />
            <TextField
              label={t("utilisateurs.colonnes.prenom")}
              fullWidth
              value={formulaire.first_name}
              onChange={(e) => setFormulaire((f) => ({ ...f, first_name: e.target.value }))}
            />
            {!utilisateurEnEdition && (
              <TextField
                label={t("utilisateurs.colonnes.identifiant")}
                fullWidth
                value={formulaire.username}
                onChange={(e) => setFormulaire((f) => ({ ...f, username: e.target.value }))}
                required
              />
            )}
            <TextField
              label={t("utilisateurs.colonnes.email")}
              type="email"
              fullWidth
              value={formulaire.email}
              onChange={(e) => setFormulaire((f) => ({ ...f, email: e.target.value }))}
            />
            <TextField
              label={t("utilisateurs.colonnes.telephone")}
              fullWidth
              value={formulaire.telephone}
              onChange={(e) => setFormulaire((f) => ({ ...f, telephone: e.target.value }))}
              placeholder={t("parametres.telephoneExemple")}
            />
            <TextField
              select
              label={t("utilisateurs.colonnes.role")}
              fullWidth
              value={formulaire.role}
              onChange={(e) => setFormulaire((f) => ({ ...f, role: e.target.value }))}
            >
              {Object.keys(LIBELLES_ROLES).map((code) => (
                <MenuItem key={code} value={code}>{tRef("roles", code, LIBELLES_ROLES)}</MenuItem>
              ))}
            </TextField>

            <TextField
              label={utilisateurEnEdition
                ? t("utilisateurs.nouveauMotDePasseOptionnel")
                : t("utilisateurs.motDePasse")}
              type={voirMotDePasse ? "text" : "password"}
              fullWidth
              value={formulaire.password}
              onChange={(e) => setFormulaire((f) => ({ ...f, password: e.target.value }))}
              required={!utilisateurEnEdition}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      onClick={() => setVoirMotDePasse((v) => !v)}
                      onMouseDown={(e) => e.preventDefault()}
                      edge="end"
                      size="small"
                      tabIndex={-1}
                    >
                      {voirMotDePasse ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                    </IconButton>
                  </InputAdornment>
                ),
              }}
            />

            <TextField
              label={t("utilisateurs.confirmerMotDePasse")}
              type={voirConfirmation ? "text" : "password"}
              fullWidth
              value={formulaire.password_confirm}
              onChange={(e) => setFormulaire((f) => ({ ...f, password_confirm: e.target.value }))}
              required={!utilisateurEnEdition}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton
                      onClick={() => setVoirConfirmation((v) => !v)}
                      onMouseDown={(e) => e.preventDefault()}
                      edge="end"
                      size="small"
                      tabIndex={-1}
                    >
                      {voirConfirmation ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                    </IconButton>
                  </InputAdornment>
                ),
              }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogueOuvert(false)}>{t("commun.annuler")}</Button>
          <Button variant="contained" onClick={gererEnregistrement} disabled={enCours}>
            {enCours ? <CircularProgress size={18} /> : (utilisateurEnEdition ? t("commun.enregistrer") : t("utilisateurs.creer"))}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Informations : photo centrée au-dessus du nom et de l'identifiant */}
      <Dialog
        open={Boolean(utilisateurAVoir)}
        onClose={() => setUtilisateurAVoir(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
          <Stack direction="row" alignItems="center" spacing={1.5}>
            <PastilleIcone
              icone={<VisibilityOutlinedIcon sx={{ fontSize: 18 }} />}
              couleur="info.main"
              taille={32}
            />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t("utilisateurs.informationsTitre")}
            </Typography>
          </Stack>
          <IconButton onClick={() => setUtilisateurAVoir(null)} size="small">
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {utilisateurAVoir && (
            <Stack spacing={2} alignItems="center" sx={{ py: 1.5, width: "100%" }}>
              <Box
                sx={{
                  width: "100%",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <AvatarStatut
                  enLigne={Boolean(utilisateurAVoir.est_en_ligne)}
                  src={urlMedia(utilisateurAVoir.photo)}
                  badgeSx={{ width: "14px", height: "14px", minWidth: "14px" }}
                  sx={{
                    width: 96,
                    height: 96,
                    fontSize: 36,
                    bgcolor: COULEURS_ROLES[utilisateurAVoir.role] || "#455A64",
                    boxShadow: "0 0 0 4px rgba(0,0,0,0.06)",
                    mx: "auto",
                  }}
                >
                  {(utilisateurAVoir.first_name || utilisateurAVoir.username || "?")
                    .charAt(0)
                    .toUpperCase()}
                </AvatarStatut>

                <Box sx={{ textAlign: "center", mt: 1.5, width: "100%" }}>
                  <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                    {`${utilisateurAVoir.first_name || ""} ${utilisateurAVoir.last_name || ""}`.trim()
                      || utilisateurAVoir.username}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                    @{utilisateurAVoir.username}
                  </Typography>
                  <Chip
                    size="small"
                    label={tRef("roles", utilisateurAVoir.role, LIBELLES_ROLES)}
                    sx={{
                      mt: 1,
                      fontWeight: 600,
                      bgcolor: COULEURS_ROLES[utilisateurAVoir.role] || "#455A64",
                      color: "#fff",
                    }}
                  />
                </Box>
              </Box>

              <Divider sx={{ width: "100%" }} />

              <Stack spacing={1.2} sx={{ width: "100%" }}>
                <LigneInfo label={t("utilisateurs.colonnes.nom")} valeur={utilisateurAVoir.last_name || VALEUR_VIDE} />
                <LigneInfo label={t("utilisateurs.colonnes.prenom")} valeur={utilisateurAVoir.first_name || VALEUR_VIDE} />
                <LigneInfo label={t("utilisateurs.colonnes.identifiant")} valeur={`@${utilisateurAVoir.username}`} />
                <LigneInfo label={t("utilisateurs.colonnes.email")} valeur={utilisateurAVoir.email || VALEUR_VIDE} />
                <LigneInfo label={t("utilisateurs.colonnes.telephone")} valeur={utilisateurAVoir.telephone || VALEUR_VIDE} />
                <LigneInfo
                  label={t("utilisateurs.colonnes.role")}
                  valeur={tRef("roles", utilisateurAVoir.role, LIBELLES_ROLES)}
                />
                <LigneInfo
                  label={t("utilisateurs.colonnes.statut")}
                  valeur={utilisateurAVoir.is_active ? t("utilisateurs.statutActif") : t("utilisateurs.statutDesactive")}
                />
                <LigneInfo label={t("utilisateurs.membreDepuis")} valeur={formaterDate(utilisateurAVoir.date_joined, locale)} />
                <LigneInfo label={t("utilisateurs.derniereConnexion")} valeur={formaterDateHeure(utilisateurAVoir.last_login, locale)} />
              </Stack>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setUtilisateurAVoir(null)}>{t("commun.fermer")}</Button>
          {utilisateurAVoir && (
            <Button
              variant="outlined"
              startIcon={<EditOutlinedIcon />}
              onClick={() => {
                const u = utilisateurAVoir;
                setUtilisateurAVoir(null);
                ouvrirModification(u);
              }}
            >
              {t("commun.modifier")}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      <Dialog
        open={dialogueConfirmationActivation.ouvert}
        onClose={() => setDialogueConfirmationActivation({ ouvert: false, utilisateur: null })}
        maxWidth="xs"
        fullWidth
      >
        <DialogContent sx={{ textAlign: "center", py: 3 }}>
          {dialogueConfirmationActivation.utilisateur && (
            <>
              <Box sx={{ display: "flex", justifyContent: "center", width: "100%" }}>
                <Avatar
                  src={urlMedia(dialogueConfirmationActivation.utilisateur.photo)}
                  sx={{
                    width: 64,
                    height: 64,
                    fontSize: 24,
                    bgcolor: COULEURS_ROLES[dialogueConfirmationActivation.utilisateur.role] || "#455A64",
                  }}
                >
                  {(dialogueConfirmationActivation.utilisateur.first_name
                    || dialogueConfirmationActivation.utilisateur.username
                    || "?").charAt(0).toUpperCase()}
                </Avatar>
              </Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, mt: 1.5 }}>
                {`${dialogueConfirmationActivation.utilisateur.first_name || ""} ${dialogueConfirmationActivation.utilisateur.last_name || ""}`.trim()
                  || dialogueConfirmationActivation.utilisateur.username}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                @{dialogueConfirmationActivation.utilisateur.username}
              </Typography>
              <Typography variant="h6" sx={{ fontWeight: 700, mb: 0.5 }}>
                {dialogueConfirmationActivation.utilisateur.is_active
                  ? t("utilisateurs.desactiverCompteQuestion")
                  : t("utilisateurs.reactiverCompteQuestion")}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {dialogueConfirmationActivation.utilisateur.is_active
                  ? t("utilisateurs.desactiverDetail", { username: dialogueConfirmationActivation.utilisateur.username })
                  : t("utilisateurs.reactiverDetail", { username: dialogueConfirmationActivation.utilisateur.username })}
              </Typography>
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ justifyContent: "center", pb: 3, gap: 1 }}>
          <Button onClick={() => setDialogueConfirmationActivation({ ouvert: false, utilisateur: null })}>
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            color={dialogueConfirmationActivation.utilisateur?.is_active ? "error" : "success"}
            onClick={confirmerBasculeActivation}
          >
            {dialogueConfirmationActivation.utilisateur?.is_active ? t("utilisateurs.desactiver") : t("utilisateurs.reactiver")}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        ouvert={Boolean(confirmationRole)}
        titre={t("utilisateurs.modifierRoleTitre")}
        icone={<PeopleIcon sx={{ fontSize: 24 }} />}
        couleur="warning"
        texteConfirmer={t("utilisateurs.changerRole")}
        onConfirmer={confirmerChangementRole}
        onAnnuler={() => setConfirmationRole(null)}
        message={
          confirmationRole
            ? t("utilisateurs.roleMessage", {
              username: confirmationRole.utilisateur.username,
              ancien: tRef("roles", confirmationRole.utilisateur.role, LIBELLES_ROLES),
              nouveau: tRef("roles", confirmationRole.nouveauRole, LIBELLES_ROLES),
            })
            : undefined
        }
      />

      <ConfirmDialog
        ouvert={Boolean(confirmationSuppression)}
        titre={t("utilisateurs.supprimerTitre")}
        message={
          confirmationSuppression
            ? t("utilisateurs.supprimerMessage", {
              username: confirmationSuppression.username,
              role: tRef("roles", confirmationSuppression.role, LIBELLES_ROLES),
            })
            : undefined
        }
        icone={<DeleteOutlineIcon sx={{ fontSize: 24 }} />}
        couleur="error"
        texteConfirmer={t("commun.supprimer")}
        enCours={suppressionEnCours}
        onConfirmer={confirmerSuppression}
        onAnnuler={() => !suppressionEnCours && setConfirmationSuppression(null)}
      />
    </Box>
  );
}