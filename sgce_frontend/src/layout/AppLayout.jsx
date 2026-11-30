import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, AppBar, Badge, Box, Button, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, Divider, Drawer, IconButton, keyframes, LinearProgress, List, ListItemButton,
  ListItemIcon, ListItemText, Menu, MenuItem, Stack, Toolbar, Tooltip, Typography, useMediaQuery,
} from "@mui/material";
import MenuIcon from "@mui/icons-material/Menu";
import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import DashboardIcon from "@mui/icons-material/Dashboard";
import AssignmentIcon from "@mui/icons-material/Assignment";
import BusinessIcon from "@mui/icons-material/Business";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import Inventory2Icon from "@mui/icons-material/Inventory2";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import PeopleIcon from "@mui/icons-material/People";
import AssessmentIcon from "@mui/icons-material/Assessment";
import SettingsIcon from "@mui/icons-material/Settings";
import PlaylistAddCheckIcon from "@mui/icons-material/PlaylistAddCheck";
import NotificationsIcon from "@mui/icons-material/Notifications";
import NotificationsNoneIcon from "@mui/icons-material/NotificationsNone";
import MailOutlineIcon from "@mui/icons-material/MailOutlined";
import FiberManualRecordIcon from "@mui/icons-material/FiberManualRecord";
import DoneAllIcon from "@mui/icons-material/DoneAll";
import DeleteSweepIcon from "@mui/icons-material/DeleteSweep";
import CloseIcon from "@mui/icons-material/Close";
import LogoutIcon from "@mui/icons-material/Logout";
import AlternateEmailIcon from "@mui/icons-material/AlternateEmail";
import BadgeIcon from "@mui/icons-material/Badge";
import AccountCircleIcon from "@mui/icons-material/AccountCircle";
import EventAvailableIcon from "@mui/icons-material/EventAvailable";
import PhotoCameraIcon from "@mui/icons-material/PhotoCamera";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import WavingHandIcon from "@mui/icons-material/WavingHand";
import CategoryIcon from "@mui/icons-material/Category";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LightModeIcon from "@mui/icons-material/LightMode";
import RequestQuoteIcon from "@mui/icons-material/RequestQuote";
import PsychologyIcon from "@mui/icons-material/Psychology";
import { alpha } from "@mui/material/styles";
import { useDispatch, useSelector } from "react-redux";
import { NavLink, Outlet, useNavigate } from "react-router-dom";

import { logout, setUtilisateur } from "../store/authSlice";
import { basculerMode } from "../store/themeSlice";
import {
  marquerLue, marquerToutesLues, setNotifications, supprimerNotification, viderNotifications,
} from "../store/notificationsSlice";
import {
  listerNotifications, marquerNotificationLue, marquerToutesNotificationsLues,
  mettreAJourPhotoProfil,
  supprimerNotification as apiSupprimerNotification,
  supprimerToutesNotifications as apiSupprimerToutesNotifications,
} from "../api/utilisateursApi";
import { listerMessagesRecus } from "../api/messagerieApi";
import { COULEURS_ROLES, LIBELLES_ROLES } from "../constants/roles";
import {
  aLeRole,
  ROLES_ADMIN,
  ROLES_COMMANDES,
  ROLES_RENTABILITE,
  ROLES_STOCK,
} from "../utils/permissions";
import ConfirmDialog from "../components/common/ConfirmDialog";
import AvatarStatut from "../components/common/AvatarStatut";
import SelecteurLangue from "../components/common/SelecteurLangue";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDateLongue, VALEUR_VIDE } from "../i18n/formatters";
import { urlMedia } from "../utils/media";
import { erreursParChamp, messageErreurApi } from "../utils/erreursApi";
import logoInm from "../assets/logo-inm.png";

const LARGEUR_SIDEBAR_OUVERTE = 180;
const LARGEUR_SIDEBAR_REDUITE = 52;
const CLE_SIDEBAR = "sgcfc_sidebar_ouverte";
const CLE_EVENEMENT_AUTH = "sgcfc_evenement_auth";

const navFadeIn = keyframes`
  from { opacity: 0; transform: translateY(-6px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const navShimmer = keyframes`
  0% { background-position: 0% 50%; }
  50% { background-position: 100% 50%; }
  100% { background-position: 0% 50%; }
`;

const sideItemIn = keyframes`
  from { opacity: 0; transform: translateX(-6px); }
  to   { opacity: 1; transform: translateX(0); }
`;

const HAUTEUR_NAV = { xs: 44, sm: 46 };

const ELEMENTS_MENU = [
  { cle: "nav.tableauDeBord", to: "/", icon: <DashboardIcon />, roles: null },
  { cle: "nav.commandes", to: "/commandes", icon: <AssignmentIcon />, roles: null },
  { cle: "nav.clients", to: "/clients", icon: <BusinessIcon />, roles: ROLES_COMMANDES },
  { cle: "nav.devis", to: "/devis", icon: <RequestQuoteIcon />, roles: ROLES_COMMANDES },
  { cle: "nav.estimations", to: "/estimations", icon: <PsychologyIcon />, roles: ROLES_COMMANDES },
  { cle: "nav.production", to: "/dossiers", icon: <PrecisionManufacturingIcon />, roles: null },
  { cle: "nav.stock", to: "/stock", icon: <Inventory2Icon />, roles: ROLES_STOCK },
  { cle: "nav.facturation", to: "/factures", icon: <ReceiptLongIcon />, roles: ROLES_COMMANDES },
  { cle: "nav.rentabilite", to: "/rentabilite", icon: <AssessmentIcon />, roles: ROLES_RENTABILITE },
  { cle: "nav.utilisateurs", to: "/utilisateurs", icon: <PeopleIcon />, roles: ROLES_ADMIN },
  { cle: "nav.catalogue", to: "/catalogue", icon: <CategoryIcon />, roles: null },
  { cle: "nav.parametres", to: "/parametres", icon: <SettingsIcon />, roles: null },
];

const ICONES_CATEGORIE_NOTIF = {
  COMMANDE: <AssignmentIcon fontSize="small" />,
  DOSSIER: <PrecisionManufacturingIcon fontSize="small" />,
  ETAPE: <PlaylistAddCheckIcon fontSize="small" />,
  STOCK: <Inventory2Icon fontSize="small" />,
  CONTROLE: <AssessmentIcon fontSize="small" />,
};

function initialesUtilisateur(utilisateur) {
  if (!utilisateur) return "?";
  const prenom = utilisateur.first_name || "";
  const nom = utilisateur.last_name || "";
  if (prenom || nom) {
    return `${prenom.charAt(0)}${nom.charAt(0)}`.toUpperCase() || "?";
  }
  return (utilisateur.username || "?").charAt(0).toUpperCase();
}

function nomComplet(utilisateur) {
  if (!utilisateur) return "";
  const prenom = utilisateur.first_name || "";
  const nom = utilisateur.last_name || "";
  const complet = `${prenom} ${nom}`.trim();
  return complet || utilisateur.username;
}

function lireEvenementAuth() {
  try {
    const brut = sessionStorage.getItem(CLE_EVENEMENT_AUTH);
    return brut ? JSON.parse(brut) : null;
  } catch {
    return null;
  }
}

export default function AppLayout() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { afficherSucces, afficherErreur } = useNotifier();
  const { t, tRef, locale } = useLangue();
  const { utilisateur, estAuthentifie } = useSelector((state) => state.auth);
  const { liste: notifications, nonLues } = useSelector((state) => state.notifications);
  const { mode } = useSelector((state) => state.theme.mode);
  const estMobile = useMediaQuery("(max-width:599.95px)");

  const [sidebarOuverte, setSidebarOuverte] = useState(() => {
    const enregistre = localStorage.getItem(CLE_SIDEBAR);
    return enregistre === null ? true : enregistre === "true";
  });
  const [ancrageNotifs, setAncrageNotifs] = useState(null);
  const [ancrageMessages, setAncrageMessages] = useState(null);
  const [ancrageProfil, setAncrageProfil] = useState(null);
  const [televersementPhoto, setTeleversementPhoto] = useState(false);
  const [erreurPhoto, setErreurPhoto] = useState("");
  const [messages, setMessages] = useState([]);
  const [messagesNonLus, setMessagesNonLus] = useState(0);
  const [chargementMessages, setChargementMessages] = useState(false);
  const [erreurMessages, setErreurMessages] = useState("");
  const [chargementNotifications, setChargementNotifications] = useState(false);
  const [erreurNotifications, setErreurNotifications] = useState("");
  const [erreurActionNotifications, setErreurActionNotifications] = useState("");
  const [actionNotificationEnCours, setActionNotificationEnCours] = useState("");
  const [effacementNotificationsEnCours, setEffacementNotificationsEnCours] = useState(false);
  const [evenementAuth, setEvenementAuth] = useState(lireEvenementAuth);
  const [dialogueDeconnexionOuvert, setDialogueDeconnexionOuvert] = useState(false);
  const [confirmationViderNotifs, setConfirmationViderNotifs] = useState(false);
  const inputPhotoRef = useRef(null);
  const demandeNotifications = useRef(0);
  const demandeMessages = useRef(0);
  const requeteNotificationsEnCours = useRef(false);
  const requeteMessagesEnCours = useRef(false);
  const verrouNotification = useRef(false);
  const verrouPhoto = useRef(false);
  const generationSession = useRef(0);

  // Sur mobile, le rail d'icônes reste visible mais l'état développé est ignoré
  // afin de préserver la largeur utile du contenu.
  const sidebarAgrandie = sidebarOuverte && !estMobile;
  const largeurSidebar = sidebarAgrandie ? LARGEUR_SIDEBAR_OUVERTE : LARGEUR_SIDEBAR_REDUITE;

  const basculerSidebar = () => {
    setSidebarOuverte((valeur) => {
      localStorage.setItem(CLE_SIDEBAR, String(!valeur));
      return !valeur;
    });
  };

  const chargerNotifications = useCallback(async () => {
    if (!estAuthentifie || requeteNotificationsEnCours.current) return false;
    requeteNotificationsEnCours.current = true;
    const demande = ++demandeNotifications.current;
    const generation = generationSession.current;
    setChargementNotifications(true);
    setErreurNotifications("");
    try {
      const data = await listerNotifications();
      if (demande === demandeNotifications.current && generation === generationSession.current) {
        dispatch(setNotifications(Array.isArray(data) ? data : data.results || []));
      }
      return true;
    } catch (err) {
      if (demande === demandeNotifications.current && generation === generationSession.current) {
        setErreurNotifications(messageErreurApi(err, t, { repli: t("navbar.erreurChargementNotifications") }));
      }
      return false;
    } finally {
      requeteNotificationsEnCours.current = false;
      if (demande === demandeNotifications.current) setChargementNotifications(false);
    }
  }, [dispatch, estAuthentifie, t]);

  const chargerMessages = useCallback(async () => {
    if (!estAuthentifie || requeteMessagesEnCours.current) return false;
    requeteMessagesEnCours.current = true;
    const demande = ++demandeMessages.current;
    const generation = generationSession.current;
    setChargementMessages(true);
    setErreurMessages("");
    try {
      const data = await listerMessagesRecus();
      const liste = Array.isArray(data) ? data : data.results || [];
      if (demande === demandeMessages.current && generation === generationSession.current) {
        setMessages(liste);
        setMessagesNonLus(liste.filter((m) => !m.lu).length);
      }
      return true;
    } catch (err) {
      if (demande === demandeMessages.current && generation === generationSession.current) {
        setErreurMessages(messageErreurApi(err, t, { repli: t("navbar.erreurChargementMessages") }));
      }
      return false;
    } finally {
      requeteMessagesEnCours.current = false;
      if (demande === demandeMessages.current && generation === generationSession.current) {
        setChargementMessages(false);
      }
    }
  }, [estAuthentifie, t]);

  // Polling uniquement si authentifié — évite les 401 en boucle après logout.
  // Les verrous de requête empechent aussi les cycles longs de se chevaucher.
  useEffect(() => {
    if (!estAuthentifie) return undefined;

    let actif = true;
    const lancer = () => {
      if (!actif || document.hidden) return;
      Promise.allSettled([chargerNotifications(), chargerMessages()]);
    };

    lancer();
    const intervalle = setInterval(lancer, 30000);
    const surVisibilite = () => {
      if (!document.hidden) lancer();
    };
    document.addEventListener("visibilitychange", surVisibilite);

    return () => {
      actif = false;
      clearInterval(intervalle);
      document.removeEventListener("visibilitychange", surVisibilite);
    };
  }, [chargerMessages, chargerNotifications, estAuthentifie]);

  useEffect(() => {
    sessionStorage.removeItem(CLE_EVENEMENT_AUTH);
  }, []);

  const signalerEchecNotifications = (err, repli) => {
    const message = messageErreurApi(err, t, { repli });
    setErreurActionNotifications(message);
    afficherErreur(message);
  };

  const gererClicNotification = async (notification) => {
    if (notification.lue || verrouNotification.current) return;
    verrouNotification.current = true;
    setActionNotificationEnCours(`lue:${notification.id}`);
    setErreurActionNotifications("");
    try {
      await marquerNotificationLue(notification.id);
      demandeNotifications.current += 1;
      dispatch(marquerLue(notification.id));
    } catch (err) {
      signalerEchecNotifications(err, t("navbar.erreurActionNotifications"));
    } finally {
      verrouNotification.current = false;
      setActionNotificationEnCours("");
    }
  };

  const gererToutMarquerLu = async () => {
    if (nonLues === 0 || verrouNotification.current) return;
    verrouNotification.current = true;
    setActionNotificationEnCours("toutes");
    setErreurActionNotifications("");
    try {
      await marquerToutesNotificationsLues();
      demandeNotifications.current += 1;
      dispatch(marquerToutesLues());
    } catch (err) {
      signalerEchecNotifications(err, t("navbar.erreurActionNotifications"));
    } finally {
      verrouNotification.current = false;
      setActionNotificationEnCours("");
    }
  };

  const gererSupprimerNotification = async (evenement, id) => {
    evenement.stopPropagation();
    if (verrouNotification.current) return;
    verrouNotification.current = true;
    setActionNotificationEnCours(`supprimer:${id}`);
    setErreurActionNotifications("");
    try {
      await apiSupprimerNotification(id);
      demandeNotifications.current += 1;
      dispatch(supprimerNotification(id));
    } catch (err) {
      signalerEchecNotifications(err, t("navbar.erreurActionNotifications"));
    } finally {
      verrouNotification.current = false;
      setActionNotificationEnCours("");
    }
  };

  const demanderViderNotifications = () => {
    if (verrouNotification.current) return;
    setAncrageNotifs(null);
    setConfirmationViderNotifs(true);
  };

  const gererViderNotifications = async () => {
    if (verrouNotification.current) return;
    verrouNotification.current = true;
    setEffacementNotificationsEnCours(true);
    setActionNotificationEnCours("vider");
    setErreurActionNotifications("");
    try {
      await apiSupprimerToutesNotifications();
      demandeNotifications.current += 1;
      dispatch(viderNotifications());
      setConfirmationViderNotifs(false);
      afficherSucces(t("navbar.notificationsSupprimees"));
    } catch (err) {
      signalerEchecNotifications(err, t("navbar.erreurActionNotifications"));
      setConfirmationViderNotifs(false);
    } finally {
      verrouNotification.current = false;
      setEffacementNotificationsEnCours(false);
      setActionNotificationEnCours("");
    }
  };

  const demanderDeconnexion = () => {
    setAncrageProfil(null);
    setDialogueDeconnexionOuvert(true);
  };

  const annulerDeconnexion = () => {
    setDialogueDeconnexionOuvert(false);
  };

  // Hard redirect : coupe polling, requêtes en cours et état bloqué
  const confirmerDeconnexion = () => {
    generationSession.current += 1;
    setDialogueDeconnexionOuvert(false);
    dispatch(logout());
    window.location.assign("/login");
  };

  const gererChoixPhoto = () => {
    if (!verrouPhoto.current) inputPhotoRef.current?.click();
  };

  const gererChangementPhoto = async (evenement) => {
    const fichier = evenement.target.files?.[0];
    evenement.target.value = "";
    if (!fichier || verrouPhoto.current) return;
    if (!fichier.type.startsWith("image/")) {
      setErreurPhoto(t("navbar.erreurPhoto"));
      return;
    }
    verrouPhoto.current = true;
    setTeleversementPhoto(true);
    setErreurPhoto("");
    try {
      const utilisateurMisAJour = await mettreAJourPhotoProfil(fichier);
      dispatch(setUtilisateur(utilisateurMisAJour));
      afficherSucces(t("navbar.photoMiseAJour"));
    } catch (err) {
      const champs = erreursParChamp(err);
      const message = champs.photo || messageErreurApi(err, t, { repli: t("navbar.erreurPhoto") });
      setErreurPhoto(message);
      afficherErreur(message);
    } finally {
      verrouPhoto.current = false;
      setTeleversementPhoto(false);
    }
  };

  const menuVisible = useMemo(
    () => ELEMENTS_MENU.filter((item) => !item.roles || aLeRole(utilisateur, item.roles)),
    [utilisateur]
  );

  const couleurAvatar = COULEURS_ROLES[utilisateur?.role] || "#455A64";

  // Libellé traduit du rôle, avec repli sur la constante française.
  const libelleRole = (role) => tRef("roles", role, LIBELLES_ROLES) || VALEUR_VIDE;

  return (
    <Box sx={{ display: "flex", height: "100vh", overflow: "hidden", bgcolor: "background.default" }}>
      <AppBar
        position="fixed"
        elevation={0}
        sx={{
          zIndex: (theme) => theme.zIndex.drawer + 1,
          background: (theme) =>
            theme.palette.mode === "dark"
              ? `linear-gradient(90deg, ${theme.palette.background.paper} 0%, ${alpha(theme.palette.primary.dark, 0.55)} 100%)`
              : "linear-gradient(90deg, #0b2d4d 0%, #134a7a 40%, #1a5f96 100%)",
          backgroundSize: "200% 100%",
          animation: `${navFadeIn} 0.4s ease-out, ${navShimmer} 14s ease infinite`,
          borderBottom: "none",
          boxShadow: (theme) =>
            theme.palette.mode === "dark"
              ? "0 4px 20px rgba(0,0,0,0.45)"
              : "0 4px 18px rgba(11, 45, 77, 0.28)",
          "&::after": {
            content: '""',
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: 2,
            background: (theme) =>
              `linear-gradient(90deg, transparent, ${theme.palette.primary.light}, ${alpha("#fff", 0.7)}, ${theme.palette.primary.light}, transparent)`,
            backgroundSize: "200% 100%",
            animation: `${navShimmer} 5s linear infinite`,
            opacity: 0.85,
          },
        }}
      >
        <Toolbar
          variant="dense"
          sx={{
            minHeight: HAUTEUR_NAV,
            height: HAUTEUR_NAV,
            px: { xs: 1, sm: 1.75 },
            display: "flex",
            justifyContent: "space-between",
            gap: 1,
          }}
        >
          <Stack direction="row" spacing={1} sx={{ minWidth: 0, alignItems: "center" }}>
            <Box
              component="img"
              src={logoInm}
              alt="Logo Imprimerie Nationale de Madagascar"
              sx={{
                height: 26,
                borderRadius: 1,
                bgcolor: "#fff",
                p: 0.3,
                boxShadow: "0 0 0 1px rgba(255,255,255,0.5), 0 2px 8px rgba(0,0,0,0.2)",
                objectFit: "contain",
                transition: "transform 0.2s ease",
                "&:hover": { transform: "scale(1.05)" },
              }}
            />
            <Box sx={{ display: { xs: "none", sm: "block" }, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 800, fontSize: 13, lineHeight: 1.1, color: "#fff", letterSpacing: 0.6 }}>
                {t("app.nom")}
              </Typography>
              <Typography sx={{ fontSize: 9, lineHeight: 1.15, color: "rgba(255,255,255,0.7)", letterSpacing: 0.2 }} noWrap>
                {t("app.organisation")}
              </Typography>
            </Box>
          </Stack>

          <Stack
            direction="row"
            spacing={0.2}
            sx={{
              ml: "auto",
              alignItems: "center",
              "& .MuiIconButton-root": {
                color: "rgba(255,255,255,0.92)",
                width: 32,
                height: 32,
                transition: "background-color 0.2s, transform 0.15s",
                "&:hover": {
                  bgcolor: "rgba(255,255,255,0.12)",
                  transform: "translateY(-1px)",
                },
              },
            }}
          >
            <SelecteurLangue variante="navbar" />
            <Tooltip title={t("navbar.notifications")}>
              <IconButton
                color="inherit"
                size="small"
                aria-label={t("navbar.notifications")}
                aria-haspopup="menu"
                aria-expanded={Boolean(ancrageNotifs)}
                aria-controls={ancrageNotifs ? "menu-notifications" : undefined}
                onClick={(e) => setAncrageNotifs(e.currentTarget)}
              >
                <Badge badgeContent={nonLues} color="error">
                  {nonLues > 0 ? <NotificationsIcon fontSize="small" /> : <NotificationsNoneIcon fontSize="small" />}
                </Badge>
              </IconButton>
            </Tooltip>
            <Menu
              id="menu-notifications"
              anchorEl={ancrageNotifs}
              open={Boolean(ancrageNotifs)}
              onClose={() => setAncrageNotifs(null)}
              slotProps={{ paper: { sx: { width: 320, maxHeight: 420, overflow: "hidden" } } }}
            >
              <Box
                sx={{
                  px: 1.5, py: 1, display: "flex", justifyContent: "space-between", alignItems: "center",
                  bgcolor: "action.hover",
                }}
              >
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <NotificationsIcon fontSize="small" color="action" />
                  <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                    {t("navbar.notifications")}
                  </Typography>
                  {nonLues > 0 && (
                    <Chip label={t("navbar.nonLues", { n: nonLues, s: nonLues > 1 ? "s" : "" })} size="small" color="error" />
                  )}
                </Stack>
                <Stack direction="row" spacing={0.5}>
                  {nonLues > 0 && (
                    <Tooltip title={t("navbar.toutMarquerLu")}>
                      <IconButton
                        size="small"
                        aria-label={t("navbar.toutMarquerLu")}
                        onClick={gererToutMarquerLu}
                        disabled={Boolean(actionNotificationEnCours)}
                      >
                        <DoneAllIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                  {notifications.length > 0 && (
                    <Tooltip title={t("navbar.supprimerNotifications")}>
                      <IconButton
                        size="small"
                        color="error"
                        aria-label={t("navbar.supprimerNotifications")}
                        onClick={demanderViderNotifications}
                        disabled={Boolean(actionNotificationEnCours)}
                      >
                        <DeleteSweepIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Stack>
              </Box>
              <Divider />
              {chargementNotifications && (
                <LinearProgress aria-label={t("navbar.actualiserNotifications")} sx={{ height: 2 }} />
              )}
              {erreurNotifications && (
                <Alert
                  severity="error"
                  sx={{ mx: 1, mt: 1 }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      aria-label={t("navbar.actualiserNotifications")}
                      onClick={chargerNotifications}
                      disabled={chargementNotifications}
                    >
                      {t("commun.reessayer")}
                    </Button>
                  }
                >
                  {erreurNotifications}
                </Alert>
              )}
              {erreurActionNotifications && (
                <Alert severity="error" sx={{ mx: 1, mt: 1 }}>
                  {erreurActionNotifications}
                </Alert>
              )}
              {notifications.length === 0 && !chargementNotifications && !erreurNotifications && (
                <Box sx={{ px: 2, py: 3, textAlign: "center" }}>
                  <NotificationsNoneIcon sx={{ fontSize: 36, color: "text.disabled", mb: 1 }} />
                  <Typography variant="body2" color="text.secondary">
                    {t("navbar.aucuneNotification")}
                  </Typography>
                </Box>
              )}
              <Box sx={{ maxHeight: 300, overflowY: "auto" }} aria-busy={chargementNotifications}>
                {notifications.slice(0, 15).map((notification, index) => (
                  <Box key={notification.id}>
                    <MenuItem
                      onClick={() => gererClicNotification(notification)}
                      disabled={Boolean(actionNotificationEnCours)}
                      sx={{
                        whiteSpace: "normal",
                        alignItems: "flex-start",
                        gap: 1,
                        py: 0.9,
                        px: 1.5,
                        borderLeft: "3px solid",
                        borderLeftColor: notification.lue ? "transparent" : "primary.main",
                        bgcolor: notification.lue ? "transparent" : (th) => alpha(th.palette.primary.main, 0.14),
                        "&:hover .bouton-supprimer-notif": { opacity: 1 },
                      }}
                    >
                      <Box
                        sx={{
                          mt: 0.4,
                          color: notification.lue ? "text.disabled" : "primary.main",
                          display: "flex",
                        }}
                      >
                        {ICONES_CATEGORIE_NOTIF[notification.categorie] || <NotificationsNoneIcon fontSize="small" />}
                      </Box>
                      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                          {!notification.lue && (
                            <FiberManualRecordIcon sx={{ fontSize: 8, color: "primary.main" }} />
                          )}
                          <Typography
                            variant="body2"
                            sx={{
                              fontWeight: notification.lue ? 400 : 600,
                              color: notification.lue ? "text.secondary" : "text.primary",
                              fontSize: 13,
                            }}
                          >
                            {notification.message}
                          </Typography>
                        </Stack>
                        <Stack direction="row" spacing={1} sx={{ mt: 0.4 }}>
                          <Chip
                            label={notification.categorie_libelle}
                            size="small"
                            variant="outlined"
                            sx={{ height: 18, fontSize: 10 }}
                          />
                          <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                            {new Date(notification.date_envoi).toLocaleString(locale)}
                          </Typography>
                        </Stack>
                      </Box>
                      <Tooltip title={t("commun.supprimer")}>
                        <IconButton
                          size="small"
                          className="bouton-supprimer-notif"
                          aria-label={`${t("commun.supprimer")} : ${notification.message}`}
                          onClick={(e) => gererSupprimerNotification(e, notification.id)}
                          disabled={Boolean(actionNotificationEnCours)}
                          sx={{ opacity: { xs: 1, sm: 0 }, transition: "opacity 0.15s" }}
                        >
                          <CloseIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    </MenuItem>
                    {index < notifications.slice(0, 15).length - 1 && <Divider component="li" />}
                  </Box>
                ))}
              </Box>
            </Menu>

            <Tooltip title={t("navbar.messagerie")}>
              <IconButton
                color="inherit"
                size="small"
                aria-label={t("navbar.messagerie")}
                aria-haspopup="menu"
                aria-expanded={Boolean(ancrageMessages)}
                aria-controls={ancrageMessages ? "menu-messages" : undefined}
                onClick={(e) => setAncrageMessages(e.currentTarget)}
              >
                <Badge badgeContent={messagesNonLus} color="error">
                  <MailOutlineIcon fontSize="small" />
                </Badge>
              </IconButton>
            </Tooltip>
            <Tooltip title={mode === "clair" ? t("navbar.modeSombre") : t("navbar.modeClair")}>
              <IconButton
                color="inherit"
                size="small"
                aria-label={mode === "clair" ? t("navbar.modeSombre") : t("navbar.modeClair")}
                onClick={() => dispatch(basculerMode())}
              >
                {mode === "clair" ? <DarkModeIcon fontSize="small" /> : <LightModeIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
            <Menu
              id="menu-messages"
              anchorEl={ancrageMessages}
              open={Boolean(ancrageMessages)}
              onClose={() => setAncrageMessages(null)}
              slotProps={{ paper: { sx: { width: 340, maxHeight: 440, overflow: "hidden" } } }}
            >
              <Box
                sx={{
                  px: 1.5, py: 1, display: "flex", justifyContent: "space-between", alignItems: "center",
                  bgcolor: "action.hover",
                }}
              >
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <MailOutlineIcon fontSize="small" color="action" />
                  <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                    {t("navbar.messagerie")}
                  </Typography>
                  {messagesNonLus > 0 && (
                    <Chip label={t("navbar.nonLus", { n: messagesNonLus, s: messagesNonLus > 1 ? "s" : "" })} size="small" color="error" />
                  )}
                </Stack>
              </Box>
              <Divider />
              {chargementMessages && (
                <LinearProgress aria-label={t("navbar.actualiserMessages")} sx={{ height: 2 }} />
              )}
              {erreurMessages && (
                <Alert
                  severity="error"
                  sx={{ mx: 1, mt: 1 }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      aria-label={t("navbar.actualiserMessages")}
                      onClick={chargerMessages}
                      disabled={chargementMessages}
                    >
                      {t("commun.reessayer")}
                    </Button>
                  }
                >
                  {erreurMessages}
                </Alert>
              )}
              {messages.length === 0 && !chargementMessages && !erreurMessages && (
                <Box sx={{ px: 2, py: 3, textAlign: "center" }}>
                  <MailOutlineIcon sx={{ fontSize: 36, color: "text.disabled", mb: 1 }} />
                  <Typography variant="body2" color="text.secondary">
                    {t("navbar.aucunMessage")}
                  </Typography>
                </Box>
              )}
              <Box sx={{ maxHeight: 300, overflowY: "auto" }} aria-busy={chargementMessages}>
                {messages.slice(0, 15).map((message, index) => (
                  <Box key={message.id}>
                    <MenuItem
                      aria-label={t("navbar.ouvrirMessage")}
                      onClick={() => {
                        setAncrageMessages(null);
                        navigate(`/messagerie?message=${encodeURIComponent(message.id)}`);
                      }}
                      sx={{
                        whiteSpace: "normal",
                        alignItems: "flex-start",
                        gap: 1,
                        py: 0.9,
                        px: 1.5,
                        borderLeft: "3px solid",
                        borderLeftColor: message.lu ? "transparent" : "primary.main",
                        bgcolor: message.lu ? "transparent" : (th) => alpha(th.palette.primary.main, 0.14),
                      }}
                    >
                      <Box sx={{ mt: 0.4, color: message.lu ? "text.disabled" : "primary.main", display: "flex" }}>
                        <MailOutlineIcon fontSize="small" />
                      </Box>
                      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center" }}>
                          {!message.lu && <FiberManualRecordIcon sx={{ fontSize: 8, color: "primary.main" }} />}
                          <Typography
                            variant="body2"
                            noWrap
                            sx={{
                              fontWeight: message.lu ? 400 : 600,
                              color: message.lu ? "text.secondary" : "text.primary",
                              fontSize: 13,
                            }}
                          >
                            {message.expediteur_nom || message.expediteur || t("navbar.expediteurInconnu")}
                          </Typography>
                        </Stack>
                        <Typography variant="body2" noWrap sx={{ fontSize: 12.5, color: "text.secondary" }}>
                          {message.objet || message.sujet || message.titre || t("navbar.sansObjet")}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 10.5 }}>
                          {message.date_envoi ? new Date(message.date_envoi).toLocaleString(locale) : ""}
                        </Typography>
                      </Box>
                    </MenuItem>
                    {index < messages.slice(0, 15).length - 1 && <Divider component="li" />}
                  </Box>
                ))}
              </Box>
              <Divider />
              <MenuItem
                onClick={() => {
                  setAncrageMessages(null);
                  navigate("/messagerie");
                }}
                sx={{ justifyContent: "center", py: 1, color: "primary.main", fontWeight: 600, fontSize: 13 }}
              >
                {t("navbar.voirTousMessages")}
              </MenuItem>
            </Menu>

            <Box
              sx={{
                width: 1,
                height: 22,
                mx: 0.5,
                background: "linear-gradient(180deg, transparent, rgba(255,255,255,0.4), transparent)",
              }}
            />
            <Box
              component="button"
              type="button"
              aria-label={t("navbar.ouvrirProfil")}
              aria-haspopup="menu"
              aria-expanded={Boolean(ancrageProfil)}
              aria-controls={ancrageProfil ? "menu-profil" : undefined}
              onClick={(e) => setAncrageProfil(e.currentTarget)}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 0.7,
                px: 0.7,
                py: 0.25,
                borderRadius: 5,
                cursor: "pointer",
                color: "#fff",
                font: "inherit",
                border: "1px solid rgba(255,255,255,0.18)",
                bgcolor: "rgba(255,255,255,0.06)",
                transition: "background-color 0.2s, border-color 0.2s, transform 0.15s",
                "&:hover": {
                  bgcolor: "rgba(255,255,255,0.14)",
                  borderColor: "rgba(255,255,255,0.35)",
                  transform: "translateY(-1px)",
                },
              }}
            >
              <AvatarStatut
                enLigne={estAuthentifie}
                src={urlMedia(utilisateur?.photo)}
                badgeSx={{ width: "8px", height: "8px", minWidth: "8px" }}
                sx={{
                  width: 26,
                  height: 26,
                  bgcolor: couleurAvatar,
                  fontSize: 11,
                  border: "1.5px solid #fff",
                }}
              >
                {initialesUtilisateur(utilisateur)}
              </AvatarStatut>
              <Box sx={{ display: { xs: "none", md: "block" }, minWidth: 0, maxWidth: 120 }}>
                <Typography sx={{ color: "#fff", fontWeight: 700, fontSize: 11.5, lineHeight: 1.15 }} noWrap>
                  {nomComplet(utilisateur)}
                </Typography>
                <Typography sx={{ color: "rgba(255,255,255,0.7)", fontSize: 9, lineHeight: 1.1 }} noWrap>
                  {libelleRole(utilisateur?.role)}
                </Typography>
              </Box>
              <KeyboardArrowDownIcon sx={{ display: { xs: "none", md: "block" }, fontSize: 14, color: "rgba(255,255,255,0.75)" }} />
            </Box>
            <Menu
              id="menu-profil"
              anchorEl={ancrageProfil}
              open={Boolean(ancrageProfil)}
              onClose={() => setAncrageProfil(null)}
              slotProps={{ paper: { sx: { width: 300, overflow: "hidden" } } }}
            >
              <Box
                sx={{
                  px: 2.5, py: 2.5, display: "flex", flexDirection: "column", alignItems: "center",
                  textAlign: "center", bgcolor: "action.hover",
                }}
              >
                <Box sx={{ position: "relative", mb: 1 }}>
                  <AvatarStatut
                    enLigne={estAuthentifie}
                    src={urlMedia(utilisateur?.photo)}
                    anchorOrigin={{ vertical: "top", horizontal: "right" }}
                    badgeSx={{ width: "13px", height: "13px", minWidth: "13px" }}
                    sx={{ width: 60, height: 60, bgcolor: couleurAvatar, fontSize: 22 }}
                  >
                    {initialesUtilisateur(utilisateur)}
                  </AvatarStatut>
                  <Tooltip title={t("navbar.changerPhoto")}>
                    <IconButton
                      size="small"
                      onClick={gererChoixPhoto}
                      aria-label={t("navbar.changerPhoto")}
                      aria-busy={televersementPhoto}
                      disabled={televersementPhoto}
                      sx={{
                        position: "absolute", bottom: -2, right: -2, width: 24, height: 24,
                        bgcolor: "primary.main", color: "#fff",
                        "&:hover": { bgcolor: "primary.dark" },
                      }}
                    >
                      {televersementPhoto ? (
                        <CircularProgress size={13} sx={{ color: "#fff" }} />
                      ) : (
                        <PhotoCameraIcon sx={{ fontSize: 13 }} />
                      )}
                    </IconButton>
                  </Tooltip>
                  <input
                    ref={inputPhotoRef}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={gererChangementPhoto}
                  />
                </Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }} noWrap>
                  {nomComplet(utilisateur)}
                </Typography>
                <Chip
                  label={libelleRole(utilisateur?.role)}
                  size="small"
                  sx={{ bgcolor: couleurAvatar, color: "#fff", fontWeight: 500, mt: 0.75 }}
                />
              </Box>
              {erreurPhoto && (
                <Alert severity="error" sx={{ mx: 1.5, mb: 1 }}>
                  {erreurPhoto}
                </Alert>
              )}
              <Divider />
              <Box sx={{ px: 2.5, py: 1.5 }}>
                <Stack spacing={1.1}>
                  <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
                    <AccountCircleIcon fontSize="small" color="action" />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                        {t("navbar.identifiant")}
                      </Typography>
                      <Typography variant="body2" noWrap>{utilisateur?.username || "—"}</Typography>
                    </Box>
                  </Stack>
                  <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
                    <AlternateEmailIcon fontSize="small" color="action" />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                        {t("navbar.email")}
                      </Typography>
                      <Typography variant="body2" noWrap>{utilisateur?.email || "—"}</Typography>
                    </Box>
                  </Stack>
                  <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
                    <BadgeIcon fontSize="small" color="action" />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                        {t("navbar.role")}
                      </Typography>
                      <Typography variant="body2" noWrap>
                        {libelleRole(utilisateur?.role)}
                      </Typography>
                    </Box>
                  </Stack>
                  <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
                    <EventAvailableIcon fontSize="small" color="action" />
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
                        {t("navbar.membreDepuis")}
                      </Typography>
                      <Typography variant="body2" noWrap>{formaterDateLongue(utilisateur?.date_joined, locale)}</Typography>
                    </Box>
                  </Stack>
                </Stack>
              </Box>
              <Divider />
              <MenuItem onClick={demanderDeconnexion} sx={{ py: 1.25, color: "error.main" }}>
                <ListItemIcon sx={{ color: "error.main" }}>
                  <LogoutIcon fontSize="small" />
                </ListItemIcon>
                {t("navbar.deconnexion")}
              </MenuItem>
            </Menu>
          </Stack>
        </Toolbar>
      </AppBar>

      <Drawer
        variant="permanent"
        sx={{
          width: largeurSidebar,
          flexShrink: 0,
          whiteSpace: "nowrap",
          transition: (theme) =>
            theme.transitions.create("width", {
              easing: theme.transitions.easing.easeInOut,
              duration: 180,
            }),
          [`& .MuiDrawer-paper`]: {
            width: largeurSidebar,
            boxSizing: "border-box",
            overflowX: "hidden",
            display: "flex",
            flexDirection: "column",
            borderRight: (theme) =>
              `1px solid ${theme.palette.mode === "dark" ? alpha("#fff", 0.08) : alpha("#0d3c73", 0.1)}`,
            background: (theme) =>
              theme.palette.mode === "dark"
                ? `linear-gradient(180deg, ${theme.palette.background.paper} 0%, ${alpha(theme.palette.primary.dark, 0.15)} 100%)`
                : `linear-gradient(180deg, #ffffff 0%, ${alpha("#1565c0", 0.04)} 100%)`,
            transition: (theme) =>
              theme.transitions.create("width", {
                easing: theme.transitions.easing.easeInOut,
                duration: 180,
              }),
          },
        }}
      >
        <Toolbar variant="dense" sx={{ minHeight: HAUTEUR_NAV }} />

        <Box
          sx={{
            display: { xs: "none", sm: "flex" },
            justifyContent: sidebarAgrandie ? "flex-end" : "center",
            px: sidebarAgrandie ? 1 : 0.5,
            pt: 0.5,
            pb: 0.75,
          }}
        >
          <Box
            component="button"
            type="button"
            aria-label={t(sidebarAgrandie ? "navbar.reduireSidebar" : "navbar.developperSidebar")}
            aria-expanded={sidebarAgrandie}
            aria-controls="navigation-principale"
            onClick={basculerSidebar}
            sx={{
              width: 26,
              height: 26,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 1.25,
              cursor: "pointer",
              color: "text.secondary",
              font: "inherit",
              border: "1px solid",
              borderColor: "divider",
              bgcolor: (theme) => alpha(theme.palette.primary.main, 0.04),
              transition: "background-color 0.2s, color 0.2s, transform 0.15s",
              "&:hover": {
                bgcolor: (theme) => alpha(theme.palette.primary.main, 0.12),
                color: "primary.main",
                transform: "scale(1.05)",
              },
            }}
          >
            {sidebarAgrandie ? <ChevronLeftIcon sx={{ fontSize: 18 }} /> : <MenuIcon sx={{ fontSize: 18 }} />}
          </Box>
        </Box>

        <List id="navigation-principale" sx={{ px: sidebarAgrandie ? 0.6 : 0.4, py: 0.25, flex: 1, gap: 0 }}>
          {menuVisible.map((item, index) => {
            const bouton = (
              <ListItemButton
                key={item.to}
                component={NavLink}
                to={item.to}
                end={item.to === "/"}
                aria-label={t(item.cle)}
                sx={{
                  minHeight: 34,
                  py: 0.3,
                  mb: 0.6,
                  borderRadius: 1.25,
                  justifyContent: sidebarAgrandie ? "flex-start" : "center",
                  px: sidebarAgrandie ? 0.75 : 0.4,
                  pr: sidebarAgrandie ? 2.5 : 0.4,
                  gap: 0.5,
                  color: "text.secondary",
                  position: "relative",
                  overflow: "hidden",
                  animation: `${sideItemIn} 0.3s ease-out ${Math.min(index, 8) * 0.04}s both`,
                  transition: "background-color 0.2s, color 0.2s, transform 0.15s, box-shadow 0.2s",
                  "&:hover": {
                    bgcolor: (th) => alpha(th.palette.primary.main, 0.08),
                    color: "primary.main",
                    transform: "translateX(2px)",
                  },
                  "&.active": {
                    bgcolor: (th) => alpha(th.palette.primary.main, 0.14),
                    color: "primary.main",
                    fontWeight: 700,
                    boxShadow: (th) => `inset 3px 0 0 ${th.palette.primary.main}`,
                    "& .MuiListItemIcon-root": { color: "primary.main" },
                    "&::after": sidebarAgrandie
                      ? {
                          content: '""',
                          position: "absolute",
                          right: 8,
                          top: "50%",
                          transform: "translateY(-50%)",
                          width: 6,
                          height: 6,
                          borderRadius: "50%",
                          bgcolor: "primary.main",
                          boxShadow: (th) => `0 0 0 3px ${alpha(th.palette.primary.main, 0.2)}`,
                        }
                      : {},
                  },
                  "& .MuiListItemText-root": {
                    margin: 0,
                    pr: sidebarAgrandie ? 2 : 0,
                    maxWidth: sidebarAgrandie ? "calc(100% - 12px)" : "100%",
                  },
                }}
              >
                <ListItemIcon
                  sx={{
                    minWidth: 0,
                    justifyContent: "center",
                    color: "inherit",
                    "& .MuiSvgIcon-root": { fontSize: 14 },
                  }}
                >
                  {item.icon}
                </ListItemIcon>
                {sidebarAgrandie && (
                  <ListItemText
                    primary={t(item.cle)}
                    slotProps={{
                      primary: {
                        fontSize: 10.5,
                        fontWeight: 600,
                        noWrap: true,
                        lineHeight: 1.2,
                      },
                    }}
                  />
                )}
              </ListItemButton>
            );
            return sidebarAgrandie ? (
              bouton
            ) : (
              <Tooltip key={item.to} title={t(item.cle)} placement="right">
                {bouton}
              </Tooltip>
            );
          })}
        </List>

        <Box
          sx={{
            mx: sidebarAgrandie ? 0.75 : 0.5,
            mb: 1,
            mt: 0.5,
            p: sidebarAgrandie ? 0.85 : 0.55,
            borderRadius: 2,
            bgcolor: (theme) => alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.12 : 0.06),
            border: "1px solid",
            borderColor: (theme) => alpha(theme.palette.primary.main, 0.14),
          }}
        >
          {sidebarAgrandie ? (
            <Stack direction="row" spacing={0.85} sx={{ alignItems: "center" }}>
              <AvatarStatut
                enLigne={estAuthentifie}
                src={urlMedia(utilisateur?.photo)}
                badgeSx={{ width: "9px", height: "9px", minWidth: "9px" }}
                sx={{ width: 28, height: 28, bgcolor: couleurAvatar, fontSize: 11.5 }}
              >
                {initialesUtilisateur(utilisateur)}
              </AvatarStatut>
              <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 700, fontSize: 12, lineHeight: 1.2 }} noWrap>
                  {nomComplet(utilisateur)}
                </Typography>
                <Typography sx={{ fontSize: 10, color: "text.secondary", lineHeight: 1.2 }} noWrap>
                  {libelleRole(utilisateur?.role)}
                </Typography>
              </Box>
              <Tooltip title={t("navbar.deconnexion")}>
                <IconButton
                  size="small"
                  onClick={demanderDeconnexion}
                  aria-label={t("navbar.deconnexion")}
                  sx={{ color: "error.main", p: 0.4 }}
                >
                  <LogoutIcon sx={{ fontSize: 16 }} />
                </IconButton>
              </Tooltip>
            </Stack>
          ) : (
            <Stack spacing={0.5} sx={{ alignItems: "center" }}>
              <Tooltip title={nomComplet(utilisateur)} placement="right">
                <AvatarStatut
                  enLigne={estAuthentifie}
                  src={urlMedia(utilisateur?.photo)}
                  badgeSx={{ width: "9px", height: "9px", minWidth: "9px" }}
                  sx={{ width: 28, height: 28, bgcolor: couleurAvatar, fontSize: 11.5 }}
                >
                  {initialesUtilisateur(utilisateur)}
                </AvatarStatut>
              </Tooltip>
              <Tooltip title={t("navbar.deconnexion")} placement="right">
                <IconButton
                  size="small"
                  onClick={demanderDeconnexion}
                  aria-label={t("navbar.deconnexion")}
                  sx={{ color: "error.main", p: 0.35 }}
                >
                  <LogoutIcon sx={{ fontSize: 16 }} />
                </IconButton>
              </Tooltip>
            </Stack>
          )}
        </Box>
      </Drawer>

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          p: { xs: 2, sm: 3 },
          minWidth: 0,
          overflow: "auto",
          transition: (theme) =>
            theme.transitions.create("margin", {
              easing: theme.transitions.easing.easeInOut,
              duration: 100,
            }),
        }}
      >
        <Toolbar variant="dense" sx={{ minHeight: HAUTEUR_NAV }} />
        <Outlet />
      </Box>

      <Dialog open={Boolean(evenementAuth)} onClose={() => setEvenementAuth(null)} maxWidth="xs">
        <DialogContent sx={{ textAlign: "center", py: 4 }}>
          {evenementAuth?.type === "connexion" ? (
            <>
              <WavingHandIcon sx={{ fontSize: 48, color: "primary.main", mb: 1 }} />
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {evenementAuth?.nom
                  ? t("accueil.bienvenueNom", { nom: evenementAuth.nom })
                  : t("accueil.bienvenue")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {t("accueil.connecte")}
              </Typography>
            </>
          ) : (
            <>
              <CheckCircleIcon sx={{ fontSize: 48, color: "success.main", mb: 1 }} />
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {t("deconnexion.reussie")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {t("deconnexion.aBientot")}
              </Typography>
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ justifyContent: "center", pb: 3 }}>
          <Button variant="contained" onClick={() => setEvenementAuth(null)}>
            OK
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        ouvert={confirmationViderNotifs}
        titre={t("deconnexion.effacerTitre")}
        message={t("deconnexion.effacerMessage", {
          n: notifications.length,
          s: notifications.length > 1 ? "s" : "",
        })}
        icone={<DeleteSweepIcon />}
        couleur="error"
        texteConfirmer={t("deconnexion.toutEffacer")}
        enCours={effacementNotificationsEnCours}
        onConfirmer={gererViderNotifications}
        onAnnuler={() => {
          if (!verrouNotification.current) setConfirmationViderNotifs(false);
        }}
      />

      <Dialog
        open={dialogueDeconnexionOuvert}
        onClose={annulerDeconnexion}
        maxWidth="xs"
      >
        <DialogContent sx={{ textAlign: "center", py: 4 }}>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 1 }}>
            {t("deconnexion.confirmerTitre")}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {t("deconnexion.confirmerMessage", { nom: nomComplet(utilisateur) })}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ justifyContent: "center", pb: 3, gap: 1 }}>
          <Button onClick={annulerDeconnexion}>{t("commun.annuler")}</Button>
          <Button onClick={confirmerDeconnexion} variant="contained" color="error" startIcon={<LogoutIcon />}>
            {t("commun.confirmer")}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}