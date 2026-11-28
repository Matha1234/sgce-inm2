import { useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Divider,
  Grid, IconButton, InputAdornment, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from "@mui/material";
import PhotoCameraIcon from "@mui/icons-material/PhotoCamera";
import SaveIcon from "@mui/icons-material/Save";
import LockResetIcon from "@mui/icons-material/LockReset";
import BadgeIcon from "@mui/icons-material/Badge";
import SecurityIcon from "@mui/icons-material/Security";
import SettingsIcon from "@mui/icons-material/Settings";
import PersonOutlineIcon from "@mui/icons-material/PersonOutlined";
import EventAvailableIcon from "@mui/icons-material/EventAvailable";
import PhoneOutlinedIcon from "@mui/icons-material/PhoneOutlined";
import BadgeOutlinedIcon from "@mui/icons-material/BadgeOutlined";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import { useDispatch, useSelector } from "react-redux";

import { changerMotDePasse, mettreAJourPhotoProfil, mettreAJourProfil } from "../api/utilisateursApi";
import { setUtilisateur } from "../store/authSlice";
import { COULEURS_ROLES, LIBELLES_ROLES } from "../constants/roles";
import PageHeader from "../components/common/PageHeader";
import { useLangue } from "../i18n/LangueProvider";
import { VALEUR_VIDE } from "../i18n/formatters";
import AvatarStatut from "../components/common/AvatarStatut";
import { urlMedia } from "../utils/media";

function formaterDate(valeur, loc) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleDateString(loc, {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });
}

function formaterDateHeure(valeur, loc) {
  if (!valeur) return VALEUR_VIDE;
  return new Date(valeur).toLocaleString(loc, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function EnTeteSection({ icone, titre, description }) {
  return (
    <Box sx={{ mb: 2.5 }}>
      <Stack direction="row" spacing={1.25} sx={{ mb: 0.5, alignItems: "center" }}>
        {icone}
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          {titre}
        </Typography>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        {description}
      </Typography>
    </Box>
  );
}

export default function ParametresPage() {
  const { t, tRef, locale } = useLangue();
  const dispatch = useDispatch();
  const { utilisateur } = useSelector((state) => state.auth);

  // Onglet : seul le panneau de droite change
  const [onglet, setOnglet] = useState("profil");

  const [nom, setNom] = useState(utilisateur?.last_name || "");
  const [prenom, setPrenom] = useState(utilisateur?.first_name || "");
  const [email, setEmail] = useState(utilisateur?.email || "");
  const [telephone, setTelephone] = useState(utilisateur?.telephone || "");
  const [enregistrementProfil, setEnregistrementProfil] = useState(false);
  const [messageProfil, setMessageProfil] = useState(null);

  const [televersementPhoto, setTeleversementPhoto] = useState(false);

  const [ancienMotDePasse, setAncienMotDePasse] = useState("");
  const [nouveauMotDePasse, setNouveauMotDePasse] = useState("");
  const [confirmationMotDePasse, setConfirmationMotDePasse] = useState("");
  const [voirAncien, setVoirAncien] = useState(false);
  const [voirNouveau, setVoirNouveau] = useState(false);
  const [voirConfirmation, setVoirConfirmation] = useState(false);
  const [enregistrementMdp, setEnregistrementMdp] = useState(false);
  const [messageMdp, setMessageMdp] = useState(null);
  const verrouProfil = useRef(false);
  const verrouPhoto = useRef(false);
  const verrouMotDePasse = useRef(false);

  const couleurAvatar = COULEURS_ROLES[utilisateur?.role] || "#455A64";

  const profilModifie =
    prenom !== (utilisateur?.first_name || "") ||
    nom !== (utilisateur?.last_name || "") ||
    email !== (utilisateur?.email || "") ||
    telephone !== (utilisateur?.telephone || "");

  const forceMotDePasse = useMemo(() => {
    if (!nouveauMotDePasse) return null;
    let score = 0;
    if (nouveauMotDePasse.length >= 8) score += 1;
    if (/[A-Z]/.test(nouveauMotDePasse)) score += 1;
    if (/[0-9]/.test(nouveauMotDePasse)) score += 1;
    if (/[^A-Za-z0-9]/.test(nouveauMotDePasse)) score += 1;
    const paliers = [
      { seuil: 1, libelle: t("parametres.forceFaible"), couleur: "error" },
      { seuil: 2, libelle: t("parametres.forceMoyenne"), couleur: "warning" },
      { seuil: 3, libelle: t("parametres.forceBonne"), couleur: "info" },
      { seuil: 4, libelle: t("parametres.forceExcellent"), couleur: "success" },
    ];
    return paliers.find((p) => p.seuil === Math.max(score, 1));
  }, [nouveauMotDePasse, t]);

  const gererEnregistrementProfil = async (evenement) => {
    evenement.preventDefault();
    if (verrouProfil.current) return;
    verrouProfil.current = true;
    setEnregistrementProfil(true);
    setMessageProfil(null);
    try {
      const donnees = await mettreAJourProfil({
        first_name: prenom,
        last_name: nom,
        email,
        telephone,
      });
      dispatch(setUtilisateur(donnees));
      setMessageProfil({ type: "success", texte: t("parametres.profilMisAJour") });
    } catch {
      setMessageProfil({
        type: "error",
        texte: t("parametres.profilErreur"),
      });
    } finally {
      verrouProfil.current = false;
      setEnregistrementProfil(false);
    }
  };

  const gererChangementPhoto = async (evenement) => {
    const fichier = evenement.target.files?.[0];
    evenement.target.value = "";
    if (!fichier || verrouPhoto.current) return;
    verrouPhoto.current = true;
    setTeleversementPhoto(true);
    setMessageProfil(null);
    try {
      const donnees = await mettreAJourPhotoProfil(fichier);
      dispatch(setUtilisateur(donnees));
      setMessageProfil({ type: "success", texte: t("parametres.photoMiseAJour") });
    } catch {
      setMessageProfil({ type: "error", texte: t("parametres.photoErreur") });
    } finally {
      verrouPhoto.current = false;
      setTeleversementPhoto(false);
    }
  };

  const gererChangementMotDePasse = async (evenement) => {
    evenement.preventDefault();
    if (verrouMotDePasse.current) return;
    setMessageMdp(null);
    if (nouveauMotDePasse !== confirmationMotDePasse) {
      setMessageMdp({
        type: "error",
        texte: t("parametres.confirmationNonCorrespondante"),
      });
      return;
    }
    verrouMotDePasse.current = true;
    setEnregistrementMdp(true);
    try {
      await changerMotDePasse({
        ancien_mot_de_passe: ancienMotDePasse,
        nouveau_mot_de_passe: nouveauMotDePasse,
      });
      setAncienMotDePasse("");
      setNouveauMotDePasse("");
      setConfirmationMotDePasse("");
      setMessageMdp({ type: "success", texte: t("parametres.motDePasseModifie") });
    } catch (error) {
      const detail =
        error?.response?.data?.ancien_mot_de_passe ||
        error?.response?.data?.nouveau_mot_de_passe?.[0] ||
        t("parametres.erreurModificationMotDePasse");
      setMessageMdp({
        type: "error",
        texte: Array.isArray(detail) ? detail[0] : detail,
      });
    } finally {
      verrouMotDePasse.current = false;
      setEnregistrementMdp(false);
    }
  };

  return (
    <Box>
      <PageHeader
        icone={<SettingsIcon />}
        titre={t("parametres.titre")}
        sousTitre={t("parametres.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      <Grid container spacing={3}>
        {/* ===== PROFIL TOUJOURS VISIBLE (gauche) ===== */}
        <Grid size={{ xs: 12, md: 4 }}>
          <Card sx={{ position: "sticky", top: 16, boxShadow: 1 }}>
            <CardContent sx={{ textAlign: "center", p: 3.5 }}>
              <Box sx={{ position: "relative", display: "inline-block", mb: 2 }}>
                <AvatarStatut
                  enLigne={Boolean(utilisateur)}
                  src={urlMedia(utilisateur?.photo)}
                  anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
                  badgeSx={{ width: "16px", height: "16px", minWidth: "16px" }}
                  sx={{
                    width: 104,
                    height: 104,
                    bgcolor: couleurAvatar,
                    fontSize: 36,
                    mx: "auto",
                    boxShadow: "0 0 0 4px rgba(0,0,0,0.04)",
                  }}
                >
                  {(utilisateur?.first_name?.[0] || utilisateur?.username?.[0] || "?").toUpperCase()}
                </AvatarStatut>
                <Tooltip title={t("parametres.changerPhoto")}>
                  <IconButton
                    component="label"
                    aria-label={t("parametres.changerPhoto")}
                    disabled={televersementPhoto}
                    sx={{
                      position: "absolute",
                      bottom: 2,
                      right: 2,
                      bgcolor: "primary.main",
                      color: "#fff",
                      width: 34,
                      height: 34,
                      boxShadow: 2,
                      "&:hover": { bgcolor: "primary.dark" },
                    }}
                  >
                    {televersementPhoto ? (
                      <CircularProgress size={16} sx={{ color: "#fff" }} />
                    ) : (
                      <PhotoCameraIcon sx={{ fontSize: 17 }} />
                    )}
                    <input type="file" accept="image/*" hidden onChange={gererChangementPhoto} />
                  </IconButton>
                </Tooltip>
              </Box>

              <Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>
                {utilisateur?.first_name || utilisateur?.last_name
                  ? `${utilisateur?.first_name || ""} ${utilisateur?.last_name || ""}`.trim()
                  : utilisateur?.username}
              </Typography>
              <Typography variant="body2" color="text.secondary" noWrap sx={{ mb: 1.25 }}>
                @{utilisateur?.username}
              </Typography>
              <Chip
                label={tRef("roles", utilisateur?.role, LIBELLES_ROLES) || utilisateur?.role || VALEUR_VIDE}
                size="small"
                sx={{ bgcolor: couleurAvatar, color: "#fff", fontWeight: 500 }}
              />

              <Divider sx={{ my: 2.5 }} />

              <Stack spacing={1.5} sx={{ textAlign: "left" }}>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <BadgeOutlinedIcon fontSize="small" color="action" />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                      {t("parametres.identifiant")}
                    </Typography>
                    <Typography variant="body2" noWrap>@{utilisateur?.username || "—"}</Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <PersonOutlineIcon fontSize="small" color="action" />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                      {t("parametres.email")}
                    </Typography>
                    <Typography variant="body2" noWrap>{utilisateur?.email || "—"}</Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <PhoneOutlinedIcon fontSize="small" color="action" />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                      {t("parametres.telephone")}
                    </Typography>
                    <Typography variant="body2" noWrap>{utilisateur?.telephone || "—"}</Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <EventAvailableIcon fontSize="small" color="action" />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                      {t("utilisateurs.membreDepuis")}
                    </Typography>
                    <Typography variant="body2" noWrap>{formaterDate(utilisateur?.date_joined, locale)}</Typography>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                  <EventAvailableIcon fontSize="small" color="action" />
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                      {t("utilisateurs.derniereConnexion")}
                    </Typography>
                    <Typography variant="body2" noWrap>{formaterDateHeure(utilisateur?.last_login, locale)}</Typography>
                  </Box>
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        </Grid>

        {/* ===== DROITE : onglets + formulaire qui change ===== */}
        <Grid size={{ xs: 12, md: 8 }}>
          <Card variant="outlined" sx={{ mb: 2, borderRadius: 2 }}>
            <CardContent sx={{ py: 0.75, px: { xs: 1, sm: 1.5 }, "&:last-child": { pb: 0.75 } }}>
              <Tabs
                value={onglet}
                onChange={(_, v) => setOnglet(v)}
                variant="scrollable"
                allowScrollButtonsMobile
                sx={{
                  minHeight: 42,
                  "& .MuiTab-root": {
                    minHeight: 42,
                    py: 0.75,
                    textTransform: "none",
                    fontWeight: 700,
                    fontSize: 13,
                  },
                }}
              >
                <Tab
                  value="profil"
                  icon={<BadgeIcon fontSize="small" />}
                  iconPosition="start"
                  label={t("parametres.informationsPersonnelles")}
                />
                <Tab
                  value="securite"
                  icon={<SecurityIcon fontSize="small" />}
                  iconPosition="start"
                  label={t("parametres.securite")}
                />
              </Tabs>
            </CardContent>
          </Card>

          {/* Formulaire Informations personnelles */}
          {onglet === "profil" && (
            <Card sx={{ boxShadow: 1 }}>
              <CardContent sx={{ p: 3.5 }}>
                <EnTeteSection
                  icone={<BadgeIcon color="primary" fontSize="small" />}
                  titre={t("parametres.informationsPersonnelles")}
                  description={t("parametres.infosVisibles")}
                />
                <Divider sx={{ mb: 2.5 }} />

                {messageProfil && (
                  <Alert
                    severity={messageProfil.type}
                    sx={{ mb: 2.5 }}
                    onClose={() => setMessageProfil(null)}
                  >
                    {messageProfil.texte}
                  </Alert>
                )}

                <Box component="form" onSubmit={gererEnregistrementProfil}>
                  <Stack spacing={2.5}>
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={2.5}>
                      <TextField
                        label={t("parametres.nom")}
                        value={nom}
                        onChange={(e) => setNom(e.target.value)}
                        fullWidth
                      />
                      <TextField
                        label={t("parametres.prenom")}
                        value={prenom}
                        onChange={(e) => setPrenom(e.target.value)}
                        fullWidth
                      />
                    </Stack>
                    <TextField
                      label={t("parametres.identifiant")}
                      value={utilisateur?.username || ""}
                      fullWidth
                      disabled
                      helperText={t('parametres.identifiantNonModifiable')}
                    />
                    <TextField
                      label={t("parametres.email")}
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      fullWidth
                    />
                    <TextField
                      label={t("parametres.telephone")}
                      value={telephone}
                      onChange={(e) => setTelephone(e.target.value)}
                      fullWidth
                      placeholder={t("parametres.telephoneExemple")}
                    />
                    <Box sx={{ pt: 0.5 }}>
                      <Button
                        type="submit"
                        variant="contained"
                        startIcon={
                          enregistrementProfil
                            ? <CircularProgress size={16} color="inherit" />
                            : <SaveIcon />
                        }
                        disabled={enregistrementProfil || !profilModifie}
                      >
                        {enregistrementProfil ? t("commun.enregistrement") : t("commun.enregistrer")}
                      </Button>
                    </Box>
                  </Stack>
                </Box>
              </CardContent>
            </Card>
          )}

          {/* Formulaire Sécurité */}
          {onglet === "securite" && (
            <Card sx={{ boxShadow: 1 }}>
              <CardContent sx={{ p: 3.5 }}>
                <EnTeteSection
                  icone={<SecurityIcon color="primary" fontSize="small" />}
                  titre={t("parametres.securite")}
                  description={t("parametres.conseilMotDePasse")}
                />
                <Divider sx={{ mb: 2.5 }} />

                {messageMdp && (
                  <Alert
                    severity={messageMdp.type}
                    sx={{ mb: 2.5 }}
                    onClose={() => setMessageMdp(null)}
                  >
                    {messageMdp.texte}
                  </Alert>
                )}

                <Box component="form" onSubmit={gererChangementMotDePasse}>
                  <Stack spacing={2.5} sx={{ maxWidth: 440 }}>
                    <TextField
                      label={t("parametres.motDePasseActuel")}
                      type={voirAncien ? "text" : "password"}
                      value={ancienMotDePasse}
                      onChange={(e) => setAncienMotDePasse(e.target.value)}
                      fullWidth
                      required
                      slotProps={{
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <Tooltip title={voirAncien ? t("parametres.masquerMotDePasse") : t("parametres.afficherMotDePasse")}>
                                <IconButton
                                  type="button"
                                  size="small"
                                  aria-label={voirAncien ? t("parametres.masquerMotDePasse") : t("parametres.afficherMotDePasse")}
                                  aria-pressed={voirAncien}
                                  onClick={() => setVoirAncien((v) => !v)}
                                  edge="end"
                                >
                                  {voirAncien ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                                </IconButton>
                              </Tooltip>
                            </InputAdornment>
                          ),
                        },
                      }}
                    />
                    <TextField
                      label={t("parametres.nouveauMotDePasse")}
                      type={voirNouveau ? "text" : "password"}
                      value={nouveauMotDePasse}
                      onChange={(e) => setNouveauMotDePasse(e.target.value)}
                      fullWidth
                      required
                      helperText={
                        forceMotDePasse ? (
                          <Box
                            component="span"
                            sx={{ color: `${forceMotDePasse.couleur}.main`, fontWeight: 600 }}
                          >
                            {t("parametres.robustesse", { libelle: forceMotDePasse.libelle })}
                          </Box>
                        ) : (
                          " "
                        )
                      }
                      slotProps={{
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <Tooltip title={voirNouveau ? t("parametres.masquerMotDePasse") : t("parametres.afficherMotDePasse")}>
                                <IconButton
                                  type="button"
                                  size="small"
                                  aria-label={voirNouveau ? t("parametres.masquerMotDePasse") : t("parametres.afficherMotDePasse")}
                                  aria-pressed={voirNouveau}
                                  onClick={() => setVoirNouveau((v) => !v)}
                                  edge="end"
                                >
                                  {voirNouveau ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                                </IconButton>
                              </Tooltip>
                            </InputAdornment>
                          ),
                        },
                      }}
                    />
                    <TextField
                      label={t("parametres.confirmerNouveauMotDePasse")}
                      type={voirConfirmation ? "text" : "password"}
                      value={confirmationMotDePasse}
                      onChange={(e) => setConfirmationMotDePasse(e.target.value)}
                      fullWidth
                      required
                      error={Boolean(confirmationMotDePasse) && confirmationMotDePasse !== nouveauMotDePasse}
                      helperText={
                        Boolean(confirmationMotDePasse) && confirmationMotDePasse !== nouveauMotDePasse
                          ? t("parametres.nonCorrespondant")
                          : " "
                      }
                      slotProps={{
                        input: {
                          endAdornment: (
                            <InputAdornment position="end">
                              <Tooltip title={voirConfirmation ? t("parametres.masquerMotDePasse") : t("parametres.afficherMotDePasse")}>
                                <IconButton
                                  type="button"
                                  size="small"
                                  aria-label={voirConfirmation ? t("parametres.masquerMotDePasse") : t("parametres.afficherMotDePasse")}
                                  aria-pressed={voirConfirmation}
                                  onClick={() => setVoirConfirmation((v) => !v)}
                                  edge="end"
                                >
                                  {voirConfirmation ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                                </IconButton>
                              </Tooltip>
                            </InputAdornment>
                          ),
                        },
                      }}
                    />
                    <Box sx={{ pt: 0.5 }}>
                      <Button
                        type="submit"
                        variant="outlined"
                        startIcon={
                          enregistrementMdp ? <CircularProgress size={16} /> : <LockResetIcon />
                        }
                        disabled={
                          enregistrementMdp ||
                          !ancienMotDePasse ||
                          !nouveauMotDePasse ||
                          !confirmationMotDePasse
                        }
                      >
                        {enregistrementMdp ? t("parametres.modification") : t("parametres.changerMotDePasse")}
                      </Button>
                    </Box>
                  </Stack>
                </Box>
              </CardContent>
            </Card>
          )}
        </Grid>
      </Grid>
    </Box>
  );
}