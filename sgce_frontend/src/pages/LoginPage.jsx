import { useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, IconButton, InputAdornment, keyframes, Paper, Snackbar, Stack,
  TextField, Tooltip, Typography, useTheme,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import PersonOutlineIcon from "@mui/icons-material/PersonOutlined";
import Visibility from "@mui/icons-material/Visibility";
import VisibilityOff from "@mui/icons-material/VisibilityOff";
import CloseIcon from "@mui/icons-material/Close";
import LockResetIcon from "@mui/icons-material/LockReset";
import MailOutlinedIcon from "@mui/icons-material/MailOutlined";
import MarkEmailReadIcon from "@mui/icons-material/MarkEmailRead";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LightModeIcon from "@mui/icons-material/LightMode";
import { useDispatch, useSelector } from "react-redux";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";

import { demanderReinitialisationMotDePasse, recupererProfil, seConnecter } from "../api/authApi";
import { setTokens, setUtilisateur, logout } from "../store/authSlice";
import { basculerMode } from "../store/themeSlice";
import { useLangue } from "../i18n/LangueProvider";
import SelecteurLangue from "../components/common/SelecteurLangue";
import logoInm from "../assets/logo-inm.png";

const CLE_EVENEMENT_AUTH = "sgcfc_evenement_auth";

function lireMessageDeconnexion() {
  try {
    const brut = sessionStorage.getItem(CLE_EVENEMENT_AUTH);
    return brut ? JSON.parse(brut)?.type === "deconnexion" : false;
  } catch {
    return false;
  }
}

const fadeScale = keyframes`
  from { opacity: 0; transform: scale(0.97); }
  to   { opacity: 1; transform: scale(1); }
`;

const drift = keyframes`
  0%   { transform: translate(0, 0); }
  50%  { transform: translate(12px, -10px); }
  100% { transform: translate(0, 0); }
`;

export default function LoginPage() {
  const dispatch = useDispatch();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const theme = useTheme();
  const sombre = theme.palette.mode === "dark";
  const { estAuthentifie } = useSelector((state) => state.auth);
  const { t } = useLangue();

  // Depuis l'email nouveau compte (?nouveau=1) ou apres reset MDP (?deconnexion=1)
  const forcerLogin =
    searchParams.get("nouveau") === "1" ||
    searchParams.get("deconnexion") === "1";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [motDePasseVisible, setMotDePasseVisible] = useState(false);
  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [messageDeconnexion, setMessageDeconnexion] = useState(lireMessageDeconnexion);

  const [dialogueMotDePasseOublie, setDialogueMotDePasseOublie] = useState(false);
  const [emailReinitialisation, setEmailReinitialisation] = useState("");
  const [envoiReinitialisation, setEnvoiReinitialisation] = useState(false);
  const [reinitialisationEnvoyee, setReinitialisationEnvoyee] = useState(false);
  const [erreurReinitialisation, setErreurReinitialisation] = useState("");
  const verrouConnexion = useRef(false);
  const verrouReinitialisation = useRef(false);

  useEffect(() => {
    sessionStorage.removeItem(CLE_EVENEMENT_AUTH);
  }, []);

  useEffect(() => {
    if (forcerLogin) {
      dispatch(logout());
    }
  }, [forcerLogin, dispatch]);

  // Redirection auto seulement si déjà connecté, pas pendant une soumission en cours,
  // et pas en mode forcerLogin (lien email / reset)
  if (estAuthentifie && !forcerLogin && !enCours) {
    const destination = location.state?.from?.pathname || "/";
    return <Navigate to={destination} replace />;
  }

  const gererSoumission = async (evenement) => {
    evenement.preventDefault();
    if (verrouConnexion.current) return;
    verrouConnexion.current = true;
    setErreur("");
    setEnCours(true);
    try {
      const { access, refresh, utilisateur } = await seConnecter(username, password);

      // 1) Tokens d'abord (axiosClient pourra appeler l'API)
      dispatch(setTokens({ access, refresh }));

      // 2) Profil : renvoyé directement par /auth/login/ (pas d'aller-retour
      //    supplémentaire vers /auth/me/) ; repli sur /auth/me/ pour les
      //    backends plus anciens.
      const profil = utilisateur || (await recupererProfil());
      dispatch(setUtilisateur(profil));

      sessionStorage.setItem(
        CLE_EVENEMENT_AUTH,
        JSON.stringify({
          type: "connexion",
          nom: profil?.first_name || profil?.username || "",
        })
      );

      // 3) Navigation côté client : pas de rechargement complet de
      //    l'application (le bundle ~1,25 Mo n'est pas re-téléchargé).
      //    `enCours` reste vrai pour empêcher la redirection automatique de
      //    se déclencher avant cette navigation.
      navigate(location.state?.from?.pathname || "/", { replace: true });
    } catch (err) {
      // En cas d'échec partiel, ne pas laisser une demi-session
      dispatch(logout());
      if (err.response && err.response.status === 401) {
        setErreur(t("login.erreurIdentifiants"));
      } else if (err.response && err.response.status === 429) {
        // Plafond de tentatives par adresse IP (P3) : le serveur répond 429
        // avec un message anglais, on le traduit pour ne pas exposer de
        // texte non localisé à l'utilisateur.
        setErreur(t("login.erreurTropDeTentatives"));
      } else {
        setErreur(t("login.erreurServeur"));
      }
      setEnCours(false);
    } finally {
      verrouConnexion.current = false;
    }
  };

  const gererDemandeReinitialisation = async (evenement) => {
    evenement.preventDefault();
    if (verrouReinitialisation.current) return;
    verrouReinitialisation.current = true;
    setErreurReinitialisation("");
    setEnvoiReinitialisation(true);
    try {
      await demanderReinitialisationMotDePasse(emailReinitialisation);
      setReinitialisationEnvoyee(true);
    } catch (err) {
      if (err.response && err.response.status === 404) {
        setErreurReinitialisation(t("login.erreurAucunCompte"));
      } else if (err.response && err.response.status === 429) {
        setErreurReinitialisation(t("login.erreurTropDeDemandes"));
      } else {
        setErreurReinitialisation(t("login.erreurEnvoi"));
      }
    } finally {
      verrouReinitialisation.current = false;
      setEnvoiReinitialisation(false);
    }
  };

  const fermerDialogueMotDePasseOublie = () => {
    setDialogueMotDePasseOublie(false);
    setEmailReinitialisation("");
    setReinitialisationEnvoyee(false);
    setErreurReinitialisation("");
  };

  const primary = theme.palette.primary.main;
  const primaryDark = theme.palette.primary.dark;
  const fondPage = sombre
    ? `linear-gradient(145deg, ${theme.palette.background.default} 0%, ${theme.palette.background.paper} 45%, ${alpha(primary, 0.18)} 100%)`
    : `linear-gradient(145deg, #f0f4fa 0%, #dce6f2 45%, #c5d4e8 100%)`;

  const orbe1 = sombre
    ? `linear-gradient(135deg, ${alpha(primary, 0.28)}, ${alpha("#7b1fa2", 0.16)})`
    : `linear-gradient(135deg, rgba(21,101,192,0.18), rgba(123,31,162,0.12))`;

  const orbe2 = sombre
    ? `linear-gradient(135deg, ${alpha(theme.palette.error.main, 0.18)}, ${alpha(primary, 0.14)})`
    : `linear-gradient(135deg, rgba(183,28,28,0.12), rgba(21,101,192,0.1))`;

  const carteBg = sombre
    ? alpha(theme.palette.background.paper, 0.82)
    : "rgba(255,255,255,0.55)";

  const carteBorder = sombre
    ? alpha(theme.palette.common.white, 0.1)
    : "rgba(255,255,255,0.7)";

  const carteOmbre = sombre
    ? "0 24px 56px rgba(0, 0, 0, 0.55)"
    : "0 20px 50px rgba(15, 40, 80, 0.14)";

  const formulaireBg = sombre
    ? alpha(theme.palette.background.paper, 0.95)
    : "rgba(255,255,255,0.92)";

  const champBg = sombre
    ? alpha(theme.palette.common.white, 0.04)
    : "#f7f9fc";

  const gradientMarque = sombre
    ? `linear-gradient(165deg, ${primaryDark} 0%, ${primary} 55%, #5c1822 130%)`
    : "linear-gradient(165deg, #0d3a6e 0%, #1565c0 55%, #8e2434 130%)";

  const gradientBouton = `linear-gradient(90deg, ${primary}, ${primaryDark})`;
  const gradientBoutonHover = sombre
    ? `linear-gradient(90deg, ${theme.palette.primary.light}, ${primary})`
    : "linear-gradient(90deg, #1976d2, #1565c0)";

  return (
    <Box
      sx={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        px: { xs: 1.5, sm: 2 },
        py: 2.5,
        position: "relative",
        overflow: "hidden",
        background: fondPage,
        color: "text.primary",
      }}
    >
      <Box sx={{ position: "absolute", top: 14, right: 14, zIndex: 3 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          {/* Bascule clair / sombre identique à celle de la navbar : le mode
          pilote toute l'application via state.theme.mode. Style aligné sur la
          pastille du sélecteur de langue pour former une paire homogène. */}
          <Tooltip title={sombre ? t("navbar.modeClair") : t("navbar.modeSombre")}>
            <IconButton
              size="small"
              aria-label={sombre ? t("navbar.modeClair") : t("navbar.modeSombre")}
              onClick={() => dispatch(basculerMode())}
              sx={{
                bgcolor: "background.paper",
                border: "1px solid",
                borderColor: "divider",
                boxShadow: 1,
                color: "primary.main",
                width: 36,
                height: 36,
                "&:hover": { bgcolor: "action.hover" },
              }}
            >
              {sombre ? <LightModeIcon fontSize="small" /> : <DarkModeIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
          <SelecteurLangue />
        </Stack>
      </Box>

      <Box
        sx={{
          position: "absolute",
          width: 320,
          height: 320,
          borderRadius: "40% 60% 55% 45%",
          top: -80,
          left: -60,
          background: orbe1,
          animation: `${drift} 12s ease-in-out infinite`,
          pointerEvents: "none",
        }}
      />
      <Box
        sx={{
          position: "absolute",
          width: 260,
          height: 260,
          borderRadius: "55% 45% 40% 60%",
          bottom: -70,
          right: -40,
          background: orbe2,
          animation: `${drift} 15s ease-in-out infinite reverse`,
          pointerEvents: "none",
        }}
      />

      <Box
        sx={{
          display: "flex",
          width: "100%",
          maxWidth: 700,
          minHeight: { md: 400 },
          borderRadius: 3.5,
          overflow: "hidden",
          position: "relative",
          zIndex: 1,
          animation: `${fadeScale} 0.45s ease-out`,
          boxShadow: carteOmbre,
          border: "1px solid",
          borderColor: carteBorder,
          bgcolor: carteBg,
          backdropFilter: "blur(12px)",
        }}
      >
        <Box
          sx={{
            flex: "1 1 44%",
            display: { xs: "none", md: "flex" },
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            textAlign: "center",
            px: 3,
            py: 3,
            background: gradientMarque,
            color: theme.palette.primary.contrastText,
            position: "relative",
            boxShadow: sombre
              ? "inset -12px 0 18px -14px rgba(0,0,0,0.45)"
              : "inset -12px 0 18px -14px rgba(0,0,0,0.28)",
          }}
        >
          <Box
            sx={{
              position: "absolute",
              inset: 0,
              background:
                "radial-gradient(circle at 30% 20%, rgba(255,255,255,0.12), transparent 55%)",
              pointerEvents: "none",
            }}
          />
          <Box
            sx={{
              position: "absolute",
              top: "12%",
              bottom: "12%",
              right: 0,
              width: 1,
              background:
                "linear-gradient(180deg, transparent 0%, rgba(255,255,255,0.28) 35%, rgba(255,255,255,0.28) 65%, transparent 100%)",
              pointerEvents: "none",
            }}
          />

          <Box
            sx={{
              bgcolor: "#fff",
              borderRadius: 2,
              px: 1.75,
              py: 1,
              mb: 2.5,
              boxShadow: sombre
                ? "0 8px 24px rgba(0,0,0,0.35)"
                : "0 8px 24px rgba(0,0,0,0.15)",
            }}
          >
            <Box
              component="img"
              src={logoInm}
              alt="Imprimerie Nationale de Madagascar"
              sx={{ width: 112, height: 38, objectFit: "contain", display: "block" }}
            />
          </Box>

          <Typography sx={{ fontWeight: 800, fontSize: 18, letterSpacing: 0.3, mb: 0.75, color: "inherit" }}>
            {t("app.nom")}
          </Typography>
          <Typography
            sx={{
              fontSize: 12.5,
              lineHeight: 1.55,
              color: alpha("#fff", 0.9),
              maxWidth: 250,
            }}
          >
            {t("login.tagline")}
          </Typography>

          <Box
            sx={{
              mt: 2.5,
              px: 1.5,
              py: 0.6,
              borderRadius: 10,
              border: "1px solid",
              borderColor: alpha("#fff", 0.35),
              bgcolor: alpha("#fff", 0.1),
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: 0.4,
              color: "inherit",
            }}
          >
            {t("login.espaceSecurise")}
          </Box>
        </Box>

        <Paper
          elevation={0}
          square
          sx={{
            flex: "1 1 56%",
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            px: { xs: 2.5, sm: 3.25 },
            py: 3,
            bgcolor: formulaireBg,
            color: "text.primary",
            backgroundImage: "none",
          }}
        >
          <Box sx={{ display: { xs: "flex", md: "none" }, justifyContent: "center", mb: 2 }}>
            <Box
              component="img"
              src={logoInm}
              alt="INM"
              sx={{
                width: 100,
                height: 34,
                objectFit: "contain",
                filter: sombre ? "brightness(1.08)" : "none",
              }}
            />
          </Box>

          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
              mb: 2,
              textAlign: "center",
            }}
          >
            <Box
              sx={{
                width: 46,
                height: 46,
                borderRadius: 2,
                display: "grid",
                placeItems: "center",
                background: `linear-gradient(135deg, ${primary} 0%, ${primaryDark} 100%)`,
                color: theme.palette.primary.contrastText,
                boxShadow: `0 6px 16px ${alpha(primary, sombre ? 0.45 : 0.32)}`,
                mb: 1,
              }}
            >
              <LockOutlinedIcon sx={{ fontSize: 24 }} />
            </Box>
            <Typography sx={{ fontWeight: 800, fontSize: 18, mb: 0.3, textAlign: "center", color: "text.primary" }}>
              {t("login.bienvenue")}
            </Typography>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontSize: 12.5, textAlign: "center", display: "block" }}
            >
              {t("login.invite")}
            </Typography>
          </Box>

          {erreur && (
            <Alert id="login-erreur" severity="error" sx={{ mb: 1.5, py: 0.2, fontSize: 12.5, borderRadius: 1.5 }}>
              {erreur}
            </Alert>
          )}

          <Box component="form" onSubmit={gererSoumission} noValidate sx={{ width: "100%" }}>
            <TextField
              label={t("login.identifiant")}
              size="small"
              fullWidth
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoFocus
              required
              autoComplete="username"
              aria-invalid={Boolean(erreur)}
              aria-describedby={erreur ? "login-erreur" : undefined}
              sx={{
                mb: 1.5,
                "& .MuiOutlinedInput-root": {
                  borderRadius: 2,
                  bgcolor: champBg,
                },
              }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <PersonOutlineIcon sx={{ fontSize: 18, color: "primary.main" }} />
                    </InputAdornment>
                  ),
                },
              }}
            />

            <TextField
              label={t("login.motDePasse")}
              type={motDePasseVisible ? "text" : "password"}
              size="small"
              fullWidth
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              aria-invalid={Boolean(erreur)}
              aria-describedby={erreur ? "login-erreur" : undefined}
              sx={{
                mb: 0.5,
                "& .MuiOutlinedInput-root": {
                  borderRadius: 2,
                  bgcolor: champBg,
                },
              }}
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <LockOutlinedIcon sx={{ fontSize: 18, color: "primary.main" }} />
                    </InputAdornment>
                  ),
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton
                        type="button"
                        onClick={() => setMotDePasseVisible((v) => !v)}
                        aria-label={motDePasseVisible ? t("parametres.masquerMotDePasse") : t("parametres.afficherMotDePasse")}
                        aria-pressed={motDePasseVisible}
                        edge="end"
                        size="small"
                        sx={{ color: "text.secondary" }}
                      >
                        {motDePasseVisible ? (
                          <VisibilityOff sx={{ fontSize: 18 }} />
                        ) : (
                          <Visibility sx={{ fontSize: 18 }} />
                        )}
                      </IconButton>
                    </InputAdornment>
                  ),
                },
              }}
            />

            <Box sx={{ textAlign: "right", mb: 2 }}>
              <Button
                size="small"
                onClick={() => setDialogueMotDePasseOublie(true)}
                sx={{
                  textTransform: "none",
                  fontSize: 12,
                  fontWeight: 600,
                  px: 0.5,
                  color: "primary.main",
                }}
              >
                {t("login.motDePasseOublie")}
              </Button>
            </Box>

            <Button
              type="submit"
              variant="contained"
              color="primary"
              fullWidth
              disabled={enCours || !username.trim() || !password}
              sx={{
                py: 1.05,
                borderRadius: 2,
                fontWeight: 750,
                fontSize: 13.5,
                textTransform: "none",
                letterSpacing: 0.2,
                boxShadow: `0 6px 16px ${alpha(primary, sombre ? 0.4 : 0.28)}`,
                background: gradientBouton,
                color: theme.palette.primary.contrastText,
                "&:hover": {
                  background: gradientBoutonHover,
                  boxShadow: `0 8px 20px ${alpha(primary, sombre ? 0.5 : 0.35)}`,
                },
                "&.Mui-disabled": {
                  background: sombre
                    ? alpha(theme.palette.common.white, 0.12)
                    : undefined,
                  color: sombre
                    ? alpha(theme.palette.common.white, 0.35)
                    : undefined,
                },
              }}
            >
              {enCours && <CircularProgress size={18} color="inherit" sx={{ mr: 1 }} />}
              {enCours ? t("login.connexionEnCours") : t("login.seConnecter")}
            </Button>
          </Box>

          <Typography
            variant="caption"
            color="text.disabled"
            sx={{
              mt: 2.25,
              fontSize: 10,
              width: "100%",
              textAlign: "center",
              display: "block",
            }}
          >
            {t("login.copyright", { annee: new Date().getFullYear() })}
          </Typography>
        </Paper>
      </Box>

      <Dialog
        open={dialogueMotDePasseOublie}
        onClose={fermerDialogueMotDePasseOublie}
        fullWidth
        maxWidth="xs"
        slotProps={{
          paper: {
            sx: {
              borderRadius: 2.5,
              bgcolor: "background.paper",
              backgroundImage: "none",
              border: "1px solid",
              borderColor: "divider",
            },
          },
        }}
      >
        <DialogTitle
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            py: 1.5,
            px: 2,
            color: "text.primary",
          }}
        >
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <LockResetIcon color="primary" sx={{ fontSize: 22 }} />
            <Typography sx={{ fontWeight: 700, fontSize: 15 }}>
              {t("login.resetTitre")}
            </Typography>
          </Stack>
          <IconButton
            type="button"
            onClick={fermerDialogueMotDePasseOublie}
            aria-label={t("commun.fermer")}
            size="small"
            sx={{ color: "text.secondary" }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ px: 2, py: 2, borderColor: "divider" }}>
          {reinitialisationEnvoyee ? (
            <Stack spacing={1.25} sx={{ py: 1, alignItems: "center" }}>
              <MarkEmailReadIcon color="success" sx={{ fontSize: 42 }} />
              <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary", textAlign: "center" }}>
                {t("login.resetEnvoyee")}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ textAlign: "center" }}>
                {t("login.resetEnvoyeeDetail")}
              </Typography>
            </Stack>
          ) : (
            <Box component="form" onSubmit={gererDemandeReinitialisation} noValidate>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontSize: 13 }}>
                {t("login.resetIntro")}
              </Typography>
              <TextField
                label={t("parametres.email")}
                placeholder={t("login.emailPlaceholder")}
                type="email"
                size="small"
                fullWidth
                autoFocus
                required
                value={emailReinitialisation}
                onChange={(e) => setEmailReinitialisation(e.target.value)}
                autoComplete="email"
                sx={{
                  "& .MuiOutlinedInput-root": {
                    borderRadius: 1.5,
                    bgcolor: champBg,
                  },
                }}
                slotProps={{
                  input: {
                    startAdornment: (
                      <InputAdornment position="start">
                        <MailOutlinedIcon sx={{ fontSize: 18, color: "text.secondary" }} />
                      </InputAdornment>
                    ),
                  },
                }}
              />
              {erreurReinitialisation && (
                <Alert id="reset-erreur" severity="error" sx={{ mt: 1.25, py: 0.25, fontSize: 12.5 }}>
                  {erreurReinitialisation}
                </Alert>
              )}
              <Button
                type="submit"
                variant="contained"
                color="primary"
                fullWidth
                size="small"
                disabled={envoiReinitialisation}
                sx={{ mt: 1.75, py: 0.9, borderRadius: 1.5, fontWeight: 700, textTransform: "none" }}
              >
                {envoiReinitialisation && (
                  <CircularProgress size={16} color="inherit" sx={{ mr: 1 }} />
                )}
                {envoiReinitialisation ? t("login.envoiEnCours") : t("login.envoyer")}
              </Button>
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 2, pb: 1.5, justifyContent: "center" }}>
          <Button
            onClick={fermerDialogueMotDePasseOublie}
            variant={reinitialisationEnvoyee ? "contained" : "text"}
            color="primary"
            size="small"
            sx={{ textTransform: "none", borderRadius: 1.5 }}
          >
            {reinitialisationEnvoyee ? t("login.retourConnexion") : t("commun.annuler")}
          </Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={messageDeconnexion}
        autoHideDuration={4000}
        onClose={() => setMessageDeconnexion(false)}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
      >
        <Alert
          severity="success"
          variant="filled"
          onClose={() => setMessageDeconnexion(false)}
          sx={{ borderRadius: 2 }}
        >
          {t("login.deconnecte")}
        </Alert>
      </Snackbar>
    </Box>
  );
}