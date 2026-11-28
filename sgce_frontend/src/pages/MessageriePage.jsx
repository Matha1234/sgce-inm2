import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Autocomplete, Avatar, Badge, Box, Button, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, Divider, IconButton, InputAdornment,
  List, ListItemButton, ListItemText, Stack, Tab, Tabs, TextField, Tooltip, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import MarkEmailReadIcon from "@mui/icons-material/MarkEmailRead";
import InboxIcon from "@mui/icons-material/Inbox";
import SendIcon from "@mui/icons-material/Send";
import SearchIcon from "@mui/icons-material/Search";
import ReplyIcon from "@mui/icons-material/Reply";
import RefreshIcon from "@mui/icons-material/Refresh";
import MailOutlineIcon from "@mui/icons-material/MailOutlined";
import { useSelector } from "react-redux";
import { useSearchParams } from "react-router-dom";
import { alpha } from "@mui/material/styles";

import {
  envoyerMessage, listerMessagesEnvoyes, listerMessagesRecus, marquerMessageLu, supprimerMessage,
} from "../api/messagerieApi";
import { listerAnnuaire } from "../api/utilisateursApi";
import { COULEURS_ROLES, LIBELLES_ROLES } from "../constants/roles";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDateCourte, formaterHeure } from "../i18n/formatters";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import ConfirmDialog from "../components/common/ConfirmDialog";
import { useNotifier } from "../components/common/Notifier";
import { erreursParChamp, messageErreurApi } from "../utils/erreursApi";

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees?.results || [];
}

// Palette stable dérivée du nom, pour donner à chaque correspondant un avatar
// reconnaissable au premier coup d'œil dans la liste (aucune donnée de rôle
// n'étant disponible sur un message reçu/envoyé).
const PALETTE_AVATARS = ["#1565C0", "#2E7D32", "#EF6C00", "#6A1B9A", "#AD1457", "#00838F", "#5D4037"];
function couleurDepuisNom(nom) {
  const chaine = nom || "?";
  let hachage = 0;
  for (let i = 0; i < chaine.length; i += 1) hachage = chaine.charCodeAt(i) + ((hachage << 5) - hachage);
  return PALETTE_AVATARS[Math.abs(hachage) % PALETTE_AVATARS.length];
}

export default function MessageriePage() {
  const { utilisateur } = useSelector((state) => state.auth);
  const { afficherSucces, afficherErreur } = useNotifier();
  const { t, tRef, locale } = useLangue();
  const [searchParams, setSearchParams] = useSearchParams();
  const messageCibleId = searchParams.get("message");

  // Date relative affichée dans la liste et dans le message ouvert :
  // « Aujourd'hui à 14:35 », « Hier à 09:10 », sinon date courte.
  const dateRelative = (valeur) => {
    if (!valeur) return "";
    const date = new Date(valeur);
    const maintenant = new Date();
    const hier = new Date(maintenant);
    hier.setDate(hier.getDate() - 1);
    const heure = formaterHeure(date, locale);
    if (date.toDateString() === maintenant.toDateString()) return t("messagerie.aujourdhui", { heure });
    if (date.toDateString() === hier.toDateString()) return t("messagerie.hier", { heure });
    return t("messagerie.dateHeure", { date: formaterDateCourte(date, locale), heure });
  };

  const [onglet, setOnglet] = useState(0);
  const [recus, setRecus] = useState([]);
  const [envoyes, setEnvoyes] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [erreurRecus, setErreurRecus] = useState("");
  const [erreurEnvoyes, setErreurEnvoyes] = useState("");
  const [recherche, setRecherche] = useState("");

  const [messageOuvert, setMessageOuvert] = useState(null);
  const [dialogueOuvert, setDialogueOuvert] = useState(false);
  const [annuaire, setAnnuaire] = useState([]);
  const [destinataire, setDestinataire] = useState(null);
  const [objet, setObjet] = useState("");
  const [contenu, setContenu] = useState("");
  const [envoiEnCours, setEnvoiEnCours] = useState(false);
  const [erreurEnvoi, setErreurEnvoi] = useState("");
  const [erreursEnvoi, setErreursEnvoi] = useState({});
  const [chargementAnnuaire, setChargementAnnuaire] = useState(false);
  const [erreurAnnuaire, setErreurAnnuaire] = useState("");
  const [messageASupprimer, setMessageASupprimer] = useState(null);
  const [suppressionEnCours, setSuppressionEnCours] = useState(false);
  const verrouEnvoi = useRef(false);
  const verrouSuppression = useRef(false);
  const verrouLecture = useRef(new Set());
  const demandeAnnuaire = useRef(0);
  const demandeChargement = useRef(0);
  const requeteAnnuaireEnCours = useRef(false);

  const charger = useCallback(async () => {
    const demande = ++demandeChargement.current;
    setChargement(true);
    setErreur("");
    setErreurRecus("");
    setErreurEnvoyes("");
    try {
      const [r, e] = await Promise.allSettled([listerMessagesRecus(), listerMessagesEnvoyes()]);
      if (demande !== demandeChargement.current) return false;
      if (r.status === "fulfilled") setRecus(normaliser(r.value));
      else setErreurRecus(messageErreurApi(r.reason, t, { repli: t("messagerie.erreurChargement") }));
      if (e.status === "fulfilled") setEnvoyes(normaliser(e.value));
      else setErreurEnvoyes(messageErreurApi(e.reason, t, { repli: t("messagerie.erreurChargement") }));
      return r.status === "fulfilled" || e.status === "fulfilled";
    } finally {
      if (demande === demandeChargement.current) setChargement(false);
    }
  }, [t]);

  useEffect(() => {
    let actif = true;
    const demande = ++demandeChargement.current;
    Promise.allSettled([listerMessagesRecus(), listerMessagesEnvoyes()])
      .then(([r, e]) => {
        if (!actif || demande !== demandeChargement.current) return;
        if (r.status === "fulfilled") {
          setRecus(normaliser(r.value));
          setErreurRecus("");
        } else {
          setErreurRecus(messageErreurApi(r.reason, t, { repli: t("messagerie.erreurChargement") }));
        }
        if (e.status === "fulfilled") {
          setEnvoyes(normaliser(e.value));
          setErreurEnvoyes("");
        } else {
          setErreurEnvoyes(messageErreurApi(e.reason, t, { repli: t("messagerie.erreurChargement") }));
        }
      })
      .finally(() => {
        if (actif && demande === demandeChargement.current) setChargement(false);
      });
    return () => {
      actif = false;
      if (demande === demandeChargement.current) demandeChargement.current += 1;
    };
  }, [t]);

  const assurerAnnuaireCharge = useCallback(async () => {
    if (annuaire.length > 0) return annuaire;
    if (requeteAnnuaireEnCours.current) return [];
    requeteAnnuaireEnCours.current = true;
    const demande = ++demandeAnnuaire.current;
    setChargementAnnuaire(true);
    setErreurAnnuaire("");
    try {
      const donnees = await listerAnnuaire();
      const liste = normaliser(donnees).filter((u) => u.id !== utilisateur?.id);
      if (demande === demandeAnnuaire.current) setAnnuaire(liste);
      return liste;
    } catch (err) {
      if (demande === demandeAnnuaire.current) {
        setErreurAnnuaire(messageErreurApi(err, t, { repli: t("messagerie.erreurAnnuaire") }));
      }
      return [];
    } finally {
      requeteAnnuaireEnCours.current = false;
      if (demande === demandeAnnuaire.current) setChargementAnnuaire(false);
    }
  }, [annuaire, t, utilisateur?.id]);

  const ouvrirDialogueNouveauMessage = async () => {
    setDialogueOuvert(true);
    setErreurEnvoi("");
    setErreursEnvoi({});
    setErreurAnnuaire("");
    setDestinataire(null);
    setObjet("");
    setContenu("");
    assurerAnnuaireCharge();
  };

  const gererRepondre = async (message) => {
    setErreurEnvoi("");
    setErreursEnvoi({});
    setErreurAnnuaire("");
    setObjet(message.objet ? t("messagerie.reponsePrefixe", { objet: message.objet }) : "");
    setContenu("");
    const liste = await assurerAnnuaireCharge();
    const correspondant = liste.find((u) => u.id === message.expediteur);
    setDestinataire(
      correspondant || { id: message.expediteur, nom_complet: message.expediteur_nom, role: null }
    );
    setDialogueOuvert(true);
  };

  const gererEnvoi = async () => {
    if (verrouEnvoi.current) return;
    if (!destinataire || !contenu.trim()) {
      setErreurEnvoi(t("messagerie.erreurValidation"));
      return;
    }
    verrouEnvoi.current = true;
    setEnvoiEnCours(true);
    setErreurEnvoi("");
    setErreursEnvoi({});
    try {
      await envoyerMessage({ destinataire: destinataire.id, objet, contenu });
      afficherSucces(t("messagerie.succesEnvoi"));
      setDialogueOuvert(false);
      setDestinataire(null);
      setObjet("");
      setContenu("");
      charger();
      setMessageOuvert(null);
      setSearchParams({}, { replace: true });
      setOnglet(1);
    } catch (err) {
      const champs = erreursParChamp(err);
      setErreursEnvoi(champs);
      setErreurEnvoi(champs._global || messageErreurApi(err, t, {
        repli: t("messagerie.erreurEnvoi"),
      }));
    } finally {
      verrouEnvoi.current = false;
      setEnvoiEnCours(false);
    }
  };

  const marquerLu = useCallback(async (message) => {
    if (!message || message.lu || verrouLecture.current.has(message.id)) return;
    verrouLecture.current.add(message.id);
    try {
      await marquerMessageLu(message.id);
      setRecus((liste) => liste.map((m) => (m.id === message.id ? { ...m, lu: true } : m)));
      setMessageOuvert((actuel) => (
        actuel?.id === message.id ? { ...actuel, lu: true } : actuel
      ));
    } catch (err) {
      afficherErreur(messageErreurApi(err, t, { repli: t("messagerie.erreurLecture") }));
    } finally {
      verrouLecture.current.delete(message.id);
    }
  }, [afficherErreur, t]);

  const gererOuvrirMessage = useCallback(async (message, estRecu) => {
    setSearchParams({}, { replace: true });
    setMessageOuvert(message);
    if (estRecu) await marquerLu(message);
  }, [marquerLu, setSearchParams]);

  const cibleMessage = useMemo(() => {
    if (!messageCibleId) return null;
    const id = String(messageCibleId);
    const recu = recus.find((message) => String(message.id) === id);
    if (recu) return { message: recu, estRecu: true };
    const envoye = envoyes.find((message) => String(message.id) === id);
    return envoye ? { message: envoye, estRecu: false } : null;
  }, [envoyes, messageCibleId, recus]);
  const ongletAffiche = cibleMessage ? (cibleMessage.estRecu ? 0 : 1) : onglet;
  const messageAffiche = cibleMessage?.message || messageOuvert;
  const erreurCible = !chargement && messageCibleId && !cibleMessage
    && !erreur && !erreurRecus && !erreurEnvoyes
    ? t("messagerie.messageIntrouvable")
    : "";

  useEffect(() => {
    const message = cibleMessage?.message;
    if (
      chargement ||
      !cibleMessage?.estRecu ||
      !message ||
      message.lu ||
      verrouLecture.current.has(message.id)
    ) {
      return undefined;
    }

    let actif = true;
    verrouLecture.current.add(message.id);
    marquerMessageLu(message.id)
      .then(() => {
        if (!actif) return;
        setRecus((liste) => liste.map((m) => (m.id === message.id ? { ...m, lu: true } : m)));
        setMessageOuvert((actuel) => (
          actuel?.id === message.id ? { ...actuel, lu: true } : actuel
        ));
      })
      .catch((err) => {
        if (actif) {
          afficherErreur(messageErreurApi(err, t, { repli: t("messagerie.erreurLecture") }));
        }
      })
      .finally(() => {
        verrouLecture.current.delete(message.id);
      });

    return () => {
      actif = false;
    };
  }, [afficherErreur, chargement, cibleMessage, t]);

  const gererSuppression = async (evenement, id) => {
    evenement.stopPropagation();
    if (!verrouSuppression.current) setMessageASupprimer(id);
  };

  const confirmerSuppression = async () => {
    const id = messageASupprimer;
    if (!id || verrouSuppression.current) return;
    verrouSuppression.current = true;
    setSuppressionEnCours(true);
    setErreur("");
    try {
      await supprimerMessage(id);
      afficherSucces(t("messagerie.succesSuppression"));
      setMessageASupprimer(null);
      setRecus((liste) => liste.filter((m) => m.id !== id));
      setEnvoyes((liste) => liste.filter((m) => m.id !== id));
      if (messageAffiche?.id === id) {
        setMessageOuvert(null);
        setSearchParams({}, { replace: true });
      }
    } catch (err) {
      const message = messageErreurApi(err, t, { repli: t("messagerie.erreurSuppression") });
      setErreur(message);
      afficherErreur(message);
    } finally {
      verrouSuppression.current = false;
      setSuppressionEnCours(false);
    }
  };

  const nombreNonLus = recus.filter((m) => !m.lu).length;

  const listeAffichee = useMemo(() => {
    const base = ongletAffiche === 0 ? recus : envoyes;
    const termes = recherche.trim().toLowerCase();
    if (!termes) return base;
    return base.filter((m) => {
      const correspondant = ongletAffiche === 0 ? m.expediteur_nom : m.destinataire_nom;
      return (
        (correspondant || "").toLowerCase().includes(termes) ||
        (m.objet || "").toLowerCase().includes(termes) ||
        (m.contenu || "").toLowerCase().includes(termes)
      );
    });
  }, [ongletAffiche, recus, envoyes, recherche]);

  const erreurOnglet = ongletAffiche === 0 ? erreurRecus : erreurEnvoyes;

  if (chargement) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, mt: 12 }}>
        <CircularProgress />
        <Typography variant="body2" color="text.secondary">
          {t("messagerie.chargement")}
        </Typography>
      </Box>
    );
  }

  return (
    <Box>
      {/* En-tête de page : pastille + titre + sous-titre + action principale */}
      <PageHeader
        icone={
          <Badge badgeContent={nombreNonLus} color="error" overlap="circular">
            <MailOutlineIcon />
          </Badge>
        }
        titre={t("messagerie.titre")}
        sousTitre={t("messagerie.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
        action={
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
            <Button
              variant="outlined"
              size="small"
              startIcon={<RefreshIcon />}
              onClick={charger}
              disabled={chargement}
            >
              {t("messagerie.actualiser")}
            </Button>
            <Button variant="contained" size="small" startIcon={<AddIcon />} onClick={ouvrirDialogueNouveauMessage}>
              {t("messagerie.nouveauMessage")}
            </Button>
          </Stack>
        }
      />

      {(erreurRecus || erreurEnvoyes) && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={charger} disabled={chargement}>
              {t("commun.reessayer")}
            </Button>
          }
        >
          {[...new Set([erreurRecus, erreurEnvoyes].filter(Boolean))].join(" ")}
        </Alert>
      )}
      {(erreur || erreurCible) && (
        <Alert severity="error" sx={{ mb: 3 }}>
          {erreur || erreurCible}
        </Alert>
      )}

      <Stack direction={{ xs: "column", md: "row" }} spacing={3} sx={{ alignItems: "flex-start" }}>
        {/* Colonne gauche : onglets, recherche et liste des messages */}
        <Box sx={{ width: { xs: "100%", md: 380 }, bgcolor: "background.paper", borderRadius: 2, boxShadow: 1, overflow: "hidden" }}>
          <Tabs
            value={ongletAffiche}
            onChange={(e, v) => {
              setSearchParams({}, { replace: true });
              setOnglet(v);
              setRecherche("");
            }}
            variant="fullWidth"
          >
            <Tab icon={<InboxIcon fontSize="small" />} iconPosition="start" label={`${t("messagerie.recus")}${nombreNonLus > 0 ? ` (${nombreNonLus})` : ""}`} />
            <Tab icon={<SendIcon fontSize="small" />} iconPosition="start" label={t("messagerie.envoyes")} />
          </Tabs>
          <Box sx={{ px: 2, py: 1.5, bgcolor: "background.default" }}>
            <TextField
              size="small"
              fullWidth
              placeholder={t("messagerie.recherche")}
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              sx={{ bgcolor: "background.paper" }}
              slotProps={{
                input: {
                  "aria-label": t("messagerie.recherche"),
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon fontSize="small" color="disabled" />
                    </InputAdornment>
                  ),
                },
              }}
            />
          </Box>
          <Divider />
          <List sx={{ maxHeight: 520, overflowY: "auto", p: 0 }}>
            {listeAffichee.length === 0 && !erreur && !erreurOnglet && (
              <Box sx={{ p: 4, textAlign: "center" }}>
                <InboxIcon sx={{ fontSize: 34, color: "text.disabled", mb: 1 }} />
                <Typography variant="body2" color="text.secondary">
                  {recherche
                    ? t("messagerie.aucunResultat")
                    : ongletAffiche === 0 ? t("messagerie.aucunRecu") : t("messagerie.aucunEnvoye")}
                </Typography>
              </Box>
            )}
            {listeAffichee.map((message) => {
              const correspondant = ongletAffiche === 0 ? message.expediteur_nom : message.destinataire_nom;
              const nonLu = ongletAffiche === 0 && !message.lu;
              return (
                <ListItemButton
                  key={message.id}
                  selected={messageAffiche?.id === message.id}
                  aria-label={`${t("navbar.ouvrirMessage")} : ${correspondant} — ${message.objet || message.contenu}`}
                  onClick={() => gererOuvrirMessage(message, ongletAffiche === 0)}
                  sx={{
                    alignItems: "flex-start",
                    gap: 1.25,
                    py: 1.4,
                    px: 2,
                    borderBottom: "1px solid",
                    borderColor: "divider",
                    borderLeft: "3px solid",
                    borderLeftColor: nonLu ? "primary.main" : "transparent",
                    bgcolor: nonLu ? (theme) => alpha(theme.palette.primary.main, 0.14) : "transparent",
                    "&:hover .bouton-supprimer-message": { opacity: 1 },
                  }}
                >
                  <Avatar sx={{ width: 36, height: 36, mt: 0.25, fontSize: 14, bgcolor: couleurDepuisNom(correspondant) }}>
                    {(correspondant || "?").charAt(0).toUpperCase()}
                  </Avatar>
                  <ListItemText
                    sx={{ my: 0 }}
                    primary={
                      <Typography variant="body2" sx={{ fontWeight: nonLu ? 700 : 500 }} noWrap>
                        {correspondant}
                      </Typography>
                    }
                    secondary={
                      <>
                        <Typography
                          variant="body2"
                          component="span"
                          color={nonLu ? "text.primary" : "text.secondary"}
                          noWrap
                          sx={{ display: "block", fontWeight: nonLu ? 600 : 400 }}
                        >
                          {message.objet || message.contenu}
                        </Typography>
                        <Typography variant="caption" component="span" color="text.disabled" sx={{ display: "block", mt: 0.25 }}>
                          {dateRelative(message.date_envoi)}
                        </Typography>
                      </>
                    }
                  />
                  <Tooltip title={t("commun.supprimer")}>
                    <IconButton
                      size="small"
                      className="bouton-supprimer-message"
                      aria-label={t("messagerie.supprimerCeMessage")}
                      onClick={(e) => gererSuppression(e, message.id)}
                      disabled={suppressionEnCours}
                      sx={{ opacity: { xs: 1, sm: 0 }, transition: "opacity 0.15s", mt: 0.25 }}
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </ListItemButton>
              );
            })}
          </List>
        </Box>

        {/* Colonne droite : lecture du message sélectionné */}
        <Box sx={{ flexGrow: 1, width: "100%", bgcolor: "background.paper", borderRadius: 2, boxShadow: 1, p: { xs: 2.5, sm: 3.5 }, minHeight: 440 }}>
          {!messageAffiche && (
            <Stack spacing={1.5} sx={{ height: 380, alignItems: "center", justifyContent: "center" }}>
              <PastilleIcone icone={<InboxIcon sx={{ fontSize: 24 }} />} taille={56} />
              <Typography color="text.secondary">{t("messagerie.selectionMessage")}</Typography>
            </Stack>
          )}
          {messageAffiche && (
            <Box>
              <Stack
                direction={{ xs: "column", sm: "row" }}
                spacing={2}
                sx={{
                  justifyContent: "space-between",
                  alignItems: { xs: "flex-start", sm: "flex-start" },
                }}
              >
                <Stack direction="row" spacing={2} sx={{ minWidth: 0, alignItems: "flex-start" }}>
                  <Avatar
                    sx={{
                      width: 48, height: 48, fontSize: 18, flexShrink: 0,
                      bgcolor: couleurDepuisNom(messageAffiche.expediteur_nom),
                    }}
                  >
                    {(messageAffiche.expediteur_nom || "?").charAt(0).toUpperCase()}
                  </Avatar>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                      {messageAffiche.objet || t("messagerie.sansObjet")}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
                      {t("messagerie.de")} <strong>{messageAffiche.expediteur_nom}</strong> {t("messagerie.a")}{" "}
                      <strong>{messageAffiche.destinataire_nom}</strong>
                    </Typography>
                    <Stack direction="row" spacing={1} sx={{ mt: 0.75, alignItems: "center" }}>
                      <Typography variant="caption" color="text.disabled">
                        {dateRelative(messageAffiche.date_envoi)}
                      </Typography>
                      {messageAffiche.lu && (
                        <Chip icon={<MarkEmailReadIcon />} label={t("messagerie.lu")} size="small" variant="outlined" />
                      )}
                    </Stack>
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1} sx={{ flexShrink: 0 }}>
                  {messageAffiche.expediteur !== utilisateur?.id && (
                    <Button size="small" variant="outlined" startIcon={<ReplyIcon />} onClick={() => gererRepondre(messageOuvert)}>
                      {t("messagerie.repondre")}
                    </Button>
                  )}
                  <Tooltip title={t("messagerie.supprimerCeMessage")}>
                    <IconButton
                      size="small"
                      aria-label={t("messagerie.supprimerCeMessage")}
                      onClick={(e) => gererSuppression(e, messageAffiche.id)}
                      disabled={suppressionEnCours}
                    >
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Stack>
              </Stack>
              <Divider sx={{ my: 3 }} />
              <Typography variant="body1" sx={{ whiteSpace: "pre-wrap", lineHeight: 1.75 }}>
                {messageAffiche.contenu}
              </Typography>
            </Box>
          )}
        </Box>
      </Stack>

      <Dialog open={dialogueOuvert} onClose={() => !verrouEnvoi.current && setDialogueOuvert(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
          <MailOutlineIcon color="primary" fontSize="small" />
          {t("messagerie.nouveauMessage")}
        </DialogTitle>
        <DialogContent>
          {erreurEnvoi && <Alert severity="error" sx={{ mb: 2 }}>{erreurEnvoi}</Alert>}
          {erreurAnnuaire && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={assurerAnnuaireCharge} disabled={chargementAnnuaire}>
                  {t("commun.reessayer")}
                </Button>
              }
            >
              {erreurAnnuaire}
            </Alert>
          )}
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            <Autocomplete
              options={annuaire}
              loading={chargementAnnuaire}
              disabled={envoiEnCours}
              loadingText={t("commun.chargement")}
              value={destinataire}
              onChange={(e, valeur) => setDestinataire(valeur)}
              getOptionLabel={(option) =>
                option.nom_complet
                  ? `${option.nom_complet}${option.role ? ` — ${tRef("roles", option.role, LIBELLES_ROLES)}` : ""}`
                  : ""
              }
              isOptionEqualToValue={(option, valeur) => option.id === valeur.id}
              renderOption={(props, option) => (
                <Box component="li" {...props} key={option.id}>
                  <Avatar sx={{ width: 28, height: 28, fontSize: 12, mr: 1.5, bgcolor: COULEURS_ROLES[option.role] || couleurDepuisNom(option.nom_complet) }}>
                    {(option.nom_complet || "?").charAt(0).toUpperCase()}
                  </Avatar>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" noWrap>{option.nom_complet}</Typography>
                    <Typography variant="caption" color="text.secondary">
                      {tRef("roles", option.role, LIBELLES_ROLES)}
                    </Typography>
                  </Box>
                </Box>
              )}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label={t("messagerie.destinataire")}
                  placeholder={t("messagerie.rechercherUtilisateur")}
                  error={Boolean(erreursEnvoi.destinataire)}
                  helperText={erreursEnvoi.destinataire}
                />
              )}
            />
            <TextField
              label={t("messagerie.objet")}
              value={objet}
              onChange={(e) => setObjet(e.target.value)}
              error={Boolean(erreursEnvoi.objet)}
              helperText={erreursEnvoi.objet}
              fullWidth
              disabled={envoiEnCours}
              slotProps={{ htmlInput: { maxLength: 150 } }}
            />
            <TextField
              label={t("messagerie.message")}
              value={contenu}
              onChange={(e) => setContenu(e.target.value)}
              error={Boolean(erreursEnvoi.contenu)}
              helperText={erreursEnvoi.contenu || t("messagerie.caracteres", { n: contenu.length, s: contenu.length > 1 ? "s" : "" })}
              multiline
              minRows={4}
              fullWidth
              disabled={envoiEnCours}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => !verrouEnvoi.current && setDialogueOuvert(false)} disabled={envoiEnCours}>
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            onClick={gererEnvoi}
            disabled={envoiEnCours || !destinataire || !contenu.trim()}
            startIcon={envoiEnCours ? <CircularProgress size={16} color="inherit" /> : <SendIcon />}
          >
            {envoiEnCours ? t("messagerie.envoiEnCours") : t("messagerie.envoi")}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Dialogue de confirmation : suppression d'un message */}
      <ConfirmDialog
        ouvert={Boolean(messageASupprimer)}
        titre={t("messagerie.dialogueSupprimerTitre")}
        message={t("messagerie.dialogueSupprimerMessage")}
        icone={<DeleteOutlineIcon sx={{ fontSize: 24 }} />}
        couleur="error"
        texteConfirmer={t("commun.supprimer")}
        enCours={suppressionEnCours}
        onConfirmer={confirmerSuppression}
        onAnnuler={() => {
          if (!verrouSuppression.current) setMessageASupprimer(null);
        }}
      />
    </Box>
  );
}