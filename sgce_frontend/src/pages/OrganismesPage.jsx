import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Autocomplete, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, MenuItem, Paper, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import BusinessIcon from "@mui/icons-material/Business";
import CloseIcon from "@mui/icons-material/Close";
import GroupsIcon from "@mui/icons-material/Groups";
import PersonAddIcon from "@mui/icons-material/PersonAdd";
import PersonIcon from "@mui/icons-material/Person";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import AssignmentIcon from "@mui/icons-material/Assignment";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";

import {
  creerClient, creerOrganisme, listerClients, listerCommandes, listerOrganismes,
  modifierClient, modifierOrganisme, recupererOrganisme, suggererClientsParNom,
  suggererOrganismesParNom, supprimerClient, supprimerOrganisme,
} from "../api/commandesApi";
import { LIBELLES_NATURE_COMMANDE, LIBELLES_STATUT_COMMANDE } from "../constants/roles";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import EnTeteTriable from "../components/common/EnTeteTriable";
import { STYLE_EN_TETE } from "../utils/stylesTableau";
import PaginationBar from "../components/common/PaginationBar";
import ConfirmDialog from "../components/common/ConfirmDialog";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { VALEUR_VIDE } from "../i18n/formatters";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";
import { estAdmin } from "../utils/permissions";
import { erreursParChamp, messageErreurApi } from "../utils/erreursApi";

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

// Module 12 : champ d'un client rattache a un organisme.
const CHAMPS_CLIENT_VIDES = {
  nom: "",
  nif_stat: "",
  adresse: "",
  telephone: "",
  email: "",
  contact_responsable: "",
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
    <Stack direction="row" spacing={2} sx={{ justifyContent: "space-between", alignItems: "center" }}>
      <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, minWidth: 110 }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, textAlign: "right", wordBreak: "break-word" }}>
        {valeur || VALEUR_VIDE}
      </Typography>
    </Stack>
  );
}

// Recherche dans les listes deroulantes (Autocomplete) : selection ET frappe
// du nom, sur les champs identifiants comme cote du formulaire de commande.
function filtrerMultiplesChamps(options, { inputValue }) {
  const q = inputValue.trim().toLowerCase();
  if (!q) return options;
  return options.filter((o) =>
    [o.nom, o.nif_stat, o.telephone, o.email, o.contact_principal, o.contact_responsable]
      .filter(Boolean)
      .some((champ) => String(champ).toLowerCase().includes(q))
  );
}

export default function OrganismesPage() {
  const navigate = useNavigate();
  const { afficherSucces, afficherErreur } = useNotifier();
  const { t, tRef, locale } = useLangue();
  const role = useSelector((state) => state.auth.utilisateur?.role);
  const peutSupprimer = estAdmin({ role });

  const [organismes, setOrganismes] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(10);

  const [organismeOuvert, setOrganismeOuvert] = useState(null);
  const [historique, setHistorique] = useState([]);
  const [chargementHistorique, setChargementHistorique] = useState(false);
  const [erreurFiche, setErreurFiche] = useState("");
  const [erreurHistorique, setErreurHistorique] = useState("");

  const [organismeEnEdition, setOrganismeEnEdition] = useState(null);
  const [enregistrement, setEnregistrement] = useState(false);
  const [organismeASupprimer, setOrganismeASupprimer] = useState(null);
  const [suppressionEnCours, setSuppressionEnCours] = useState(false);
  // Module 11 : erreurs par champ renvoyees par Django, signalement d'un
  // doublon NIF/STAT et de noms proches (propositions, jamais blocants).
  const [erreursChamps, setErreursChamps] = useState({});
  const [correspondanceNif, setCorrespondanceNif] = useState(null);
  const [suggestionsNom, setSuggestionsNom] = useState([]);
  const [erreurVerificationNif, setErreurVerificationNif] = useState("");
  const [erreurVerificationNom, setErreurVerificationNom] = useState("");

  // Module 12 (§7) : gestion du deuxieme niveau, les clients rattaches.
  // `vue` bascule entre la liste des organismes et la vue generale des clients.
  const [vue, setVue] = useState("organismes");
  // Clients de l'organisme dont la fiche est ouverte (§7.2).
  const [clientsOrganisme, setClientsOrganisme] = useState([]);
  const [chargementClients, setChargementClients] = useState(false);
  const [erreurClientsFiche, setErreurClientsFiche] = useState("");
  const [rechercheClientFiche, setRechercheClientFiche] = useState("");
  // Vue generale de tous les clients (§7.3), rechargee au changement d'organisme.
  const [clientsTous, setClientsTous] = useState([]);
  const [chargementClientsTous, setChargementClientsTous] = useState(false);
  const [erreurClientsTous, setErreurClientsTous] = useState("");
  const [erreurRafraichissementClients, setErreurRafraichissementClients] = useState("");
  const [rechercheClientVue, setRechercheClientVue] = useState("");
  // Edition d'un client (creation/modification), lie a un organisme.
  const [clientEnEdition, setClientEnEdition] = useState(null);
  const [enregistrementClient, setEnregistrementClient] = useState(false);
  const [erreursClient, setErreursClient] = useState({});
  const [correspondanceClientNif, setCorrespondanceClientNif] = useState(null);
  const [suggestionsClientNom, setSuggestionsClientNom] = useState([]);
  const [erreurVerificationClientNif, setErreurVerificationClientNif] = useState("");
  const [erreurVerificationClientNom, setErreurVerificationClientNom] = useState("");
  const [clientASupprimer, setClientASupprimer] = useState(null);
  const [suppressionClientEnCours, setSuppressionClientEnCours] = useState(false);

  const demandeOrganismes = useRef(0);
  const demandeClientsTous = useRef(0);
  const demandeFiche = useRef(0);
  const demandeClientsFiche = useRef(0);
  const demandeNif = useRef(0);
  const demandeNom = useRef(0);
  const demandeClientNif = useRef(0);
  const demandeClientNom = useRef(0);
  const verrouEnregistrement = useRef(false);
  const verrouSuppression = useRef(false);
  const verrouEnregistrementClient = useRef(false);
  const verrouSuppressionClient = useRef(false);

  const charger = useCallback(async ({ arrierePlan = false } = {}) => {
    const demande = ++demandeOrganismes.current;
    setChargement(true);
    setErreur("");
    try {
      const params = recherche.trim() ? { recherche: recherche.trim() } : undefined;
      const d = await listerOrganismes(params);
      if (demande === demandeOrganismes.current) {
        setOrganismes(Array.isArray(d) ? d : d.results || []);
      }
      return true;
    } catch (err) {
      if (demande === demandeOrganismes.current) {
        setErreur(messageErreurApi(err, t, {
          repli: t(arrierePlan ? "organismes.rafraichissementErreur" : "organismes.chargementErreur"),
        }));
      }
      return false;
    } finally {
      if (demande === demandeOrganismes.current) setChargement(false);
    }
  }, [recherche, t]);

  useEffect(() => {
    const minuteur = setTimeout(() => charger(), recherche.trim() ? 250 : 0);
    return () => {
      clearTimeout(minuteur);
      demandeOrganismes.current += 1;
    };
  }, [charger, recherche]);

  const organismesFiltres = organismes;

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
    const demande = ++demandeFiche.current;
    demandeClientsFiche.current += 1;
    setOrganismeOuvert(organisme);
    setHistorique([]);
    setChargementHistorique(true);
    setErreurFiche("");
    setErreurHistorique("");
    setClientsOrganisme([]);
    setErreurClientsFiche("");
    setRechercheClientFiche("");

    const [fiche, commandes] = await Promise.allSettled([
      recupererOrganisme(organisme.id),
      listerCommandes({ organisme: organisme.id }),
    ]);
    if (demande !== demandeFiche.current) return;

    if (fiche.status === "fulfilled") {
      setOrganismeOuvert((actuel) => (actuel?.id === organisme.id ? fiche.value : actuel));
      setOrganismes((liste) => liste.map((o) => (o.id === fiche.value.id ? { ...o, ...fiche.value } : o)));
    } else {
      setErreurFiche(messageErreurApi(fiche.reason, t, { repli: t("organismes.chargementFicheErreur") }));
    }

    if (commandes.status === "fulfilled") {
      const d = commandes.value;
      setHistorique(Array.isArray(d) ? d : d.results || []);
    } else {
      setErreurHistorique(messageErreurApi(commandes.reason, t, {
        repli: t("organismes.chargementHistoriqueErreur"),
      }));
    }
    setChargementHistorique(false);
  };

  const fermerFiche = () => {
    demandeFiche.current += 1;
    demandeClientsFiche.current += 1;
    setOrganismeOuvert(null);
    setHistorique([]);
    setClientsOrganisme([]);
    setErreurFiche("");
    setErreurHistorique("");
    setErreurClientsFiche("");
  };

  const chargerClientsFiche = useCallback(async () => {
    const organismeId = organismeOuvert?.id;
    if (!organismeId) return;
    const demande = ++demandeClientsFiche.current;
    setChargementClients(true);
    setErreurClientsFiche("");
    try {
      const params = { organisme: organismeId };
      if (rechercheClientFiche.trim()) params.recherche = rechercheClientFiche.trim();
      const d = await listerClients(params);
      if (demande === demandeClientsFiche.current) {
        setClientsOrganisme(Array.isArray(d) ? d : d.results || []);
      }
    } catch (err) {
      if (demande === demandeClientsFiche.current) {
        setErreurClientsFiche(messageErreurApi(err, t, { repli: t("clients.chargementFicheErreur") }));
      }
    } finally {
      if (demande === demandeClientsFiche.current) setChargementClients(false);
    }
  }, [organismeOuvert?.id, rechercheClientFiche, t]);

  useEffect(() => {
    if (!organismeOuvert?.id) return undefined;
    const minuteur = setTimeout(() => chargerClientsFiche(), rechercheClientFiche.trim() ? 250 : 0);
    return () => {
      clearTimeout(minuteur);
      demandeClientsFiche.current += 1;
    };
  }, [chargerClientsFiche, organismeOuvert?.id, rechercheClientFiche]);

  // §7.3 : la vue generale des clients ne charge que quand elle est activee.
  const chargerClientsTous = useCallback(async ({ arrierePlan = false } = {}) => {
    const demande = ++demandeClientsTous.current;
    setChargementClientsTous(true);
    setErreurClientsTous("");
    try {
      const params = rechercheClientVue.trim() ? { recherche: rechercheClientVue.trim() } : undefined;
      const d = await listerClients(params);
      if (demande === demandeClientsTous.current) {
        setClientsTous(Array.isArray(d) ? d : d.results || []);
      }
      return true;
    } catch (err) {
      if (demande === demandeClientsTous.current) {
        setErreurClientsTous(messageErreurApi(err, t, {
          repli: t(arrierePlan ? "clients.rafraichissementErreur" : "clients.chargementErreur"),
        }));
      }
      return false;
    } finally {
      if (demande === demandeClientsTous.current) setChargementClientsTous(false);
    }
  }, [rechercheClientVue, t]);

  useEffect(() => {
    if (vue !== "clients") return undefined;
    const minuteur = setTimeout(() => chargerClientsTous(), rechercheClientVue.trim() ? 250 : 0);
    return () => {
      clearTimeout(minuteur);
      demandeClientsTous.current += 1;
    };
  }, [chargerClientsTous, rechercheClientVue, vue]);

  const ouvrirEdition = (organisme) => {
    demandeNif.current += 1;
    demandeNom.current += 1;
    setErreursChamps({});
    setCorrespondanceNif(null);
    setSuggestionsNom([]);
    setErreurVerificationNif("");
    setErreurVerificationNom("");
    setOrganismeEnEdition({
      ...CHAMPS_VIDES,
      ...organisme,
      type: organisme.type || "MINISTERE",
    });
  };

  // Module 11 : le formulaire « Nouveau client » est autonome — on peut
  // creer un client sans etre en train de creer une commande.
  const ouvrirCreation = () => {
    demandeNif.current += 1;
    demandeNom.current += 1;
    setErreursChamps({});
    setCorrespondanceNif(null);
    setSuggestionsNom([]);
    setErreurVerificationNif("");
    setErreurVerificationNom("");
    setOrganismeEnEdition({ ...CHAMPS_VIDES });
  };

  const verifierNifDoublon = async () => {
    const demande = ++demandeNif.current;
    const valeur = (organismeEnEdition?.nif_stat || "").trim();
    setErreurVerificationNif("");
    if (!valeur) {
      setCorrespondanceNif(null);
      return;
    }
    try {
      // Recherche backend normalisee (Module 10) : la protection reelle
      // reste cote serveur ; ici on signale seulement.
      const d = await listerOrganismes({ nif_stat: valeur });
      if (demande !== demandeNif.current) return;
      const liste = Array.isArray(d) ? d : d.results || [];
      setCorrespondanceNif(liste.find((o) => o.id !== organismeEnEdition?.id) || null);
    } catch (err) {
      if (demande === demandeNif.current) {
        setCorrespondanceNif(null);
        setErreurVerificationNif(messageErreurApi(err, t, {
          repli: t("organismes.verificationNifErreur"),
        }));
      }
    }
  };

  const verifierNomSimilarite = async () => {
    const demande = ++demandeNom.current;
    const valeur = (organismeEnEdition?.nom || "").trim();
    setErreurVerificationNom("");
    // Mode creation uniquement : la ressemblance de nom ne vaut pas preuve
    // d'identite (§7) — elle declenche une verification, pas un refus.
    if (!valeur || organismeEnEdition?.id) {
      setSuggestionsNom([]);
      return;
    }
    try {
      // Similarite portee par le backend (mot commun / ecart de chaine) :
      // une simple sous-chaine ne suffirait pas (« Finances » ne matche pas
      // « Ministere des Finances » dans l'autre sens).
      const d = await suggererOrganismesParNom(valeur);
      if (demande !== demandeNom.current) return;
      const liste = Array.isArray(d) ? d : d.results || [];
      setSuggestionsNom(liste.filter((o) => o.id !== organismeEnEdition?.id).slice(0, 3));
    } catch (err) {
      if (demande === demandeNom.current) {
        setSuggestionsNom([]);
        setErreurVerificationNom(messageErreurApi(err, t, {
          repli: t("organismes.verificationNomErreur"),
        }));
      }
    }
  };

  const fermerEdition = () => {
    if (verrouEnregistrement.current) return;
    demandeNif.current += 1;
    demandeNom.current += 1;
    setOrganismeEnEdition(null);
  };

  const enregistrer = async () => {
    if (verrouEnregistrement.current) return;
    if (!organismeEnEdition?.nom?.trim()) {
      setErreursChamps({ nom: t("organismes.nomObligatoire") });
      afficherErreur(t("organismes.nomObligatoire"));
      return;
    }
    verrouEnregistrement.current = true;
    setEnregistrement(true);
    setErreursChamps({});
    const enCreation = !organismeEnEdition.id;
    const donnees = {
      nom: organismeEnEdition.nom.trim(),
      type: organismeEnEdition.type,
      nif_stat: organismeEnEdition.nif_stat || "",
      adresse: organismeEnEdition.adresse || "",
      telephone: organismeEnEdition.telephone || "",
      email: organismeEnEdition.email || "",
      contact_principal: organismeEnEdition.contact_principal || "",
    };
    try {
      let enregistre;
      if (enCreation) {
        enregistre = await creerOrganisme(donnees);
        setOrganismes((liste) => [...liste, enregistre].sort((a, b) => a.nom.localeCompare(b.nom)));
        setPage(0);
        afficherSucces(t("organismes.clientCree", { nom: enregistre.nom }));
      } else {
        enregistre = await modifierOrganisme(organismeEnEdition.id, donnees);
        setOrganismes((liste) => liste.map((o) => (o.id === enregistre.id ? { ...o, ...enregistre } : o)));
        afficherSucces(t("organismes.modificationReussie", { nom: enregistre.nom }));
      }
      setOrganismeEnEdition(null);
      setCorrespondanceNif(null);
      setSuggestionsNom([]);
      // Une panne du rafraichissement ne doit pas transformer une creation
      // ou modification reussie en echec de mutation.
      await charger({ arrierePlan: true });
    } catch (err) {
      const champs = erreursParChamp(err);
      const message = champs._global || messageErreurApi(err, t, {
        repli: t(enCreation ? "organismes.creationErreur" : "organismes.modificationErreur"),
        inclurePremierChamp: true,
      });
      setErreursChamps({ ...champs, _global: message });
      afficherErreur(message);
      if (champs.nif_stat) verifierNifDoublon();
    } finally {
      verrouEnregistrement.current = false;
      setEnregistrement(false);
    }
  };

  const confirmerSuppression = async () => {
    if (!organismeASupprimer || verrouSuppression.current) return;
    verrouSuppression.current = true;
    setSuppressionEnCours(true);
    const cible = organismeASupprimer;
    try {
      await supprimerOrganisme(cible.id);
      setOrganismes((liste) => liste.filter((o) => o.id !== cible.id));
      setOrganismeASupprimer(null);
      afficherSucces(t("organismes.suppressionReussie", { nom: cible.nom }));
      await charger({ arrierePlan: true });
    } catch (err) {
      afficherErreur(messageErreurApi(err, t, { repli: t("organismes.suppressionErreur") }));
    } finally {
      verrouSuppression.current = false;
      setSuppressionEnCours(false);
    }
  };

  // Module 12 : gestion des clients rattaches a un organisme.
  // Sans argument (bouton de la vue generale), le rattachement est choisi
  // dans la dialogue via une liste deroulante rechercheable.
  const ouvrirCreationClient = (organismeId = "", organismeNom = "") => {
    demandeClientNif.current += 1;
    demandeClientNom.current += 1;
    setErreursClient({});
    setCorrespondanceClientNif(null);
    setSuggestionsClientNom([]);
    setErreurVerificationClientNif("");
    setErreurVerificationClientNom("");
    setClientEnEdition({
      ...CHAMPS_CLIENT_VIDES,
      organisme: organismeId,
      organisme_nom: organismeNom,
    });
  };

  const ouvrirEditionClient = (client) => {
    demandeClientNif.current += 1;
    demandeClientNom.current += 1;
    setErreursClient({});
    setCorrespondanceClientNif(null);
    setSuggestionsClientNom([]);
    setErreurVerificationClientNif("");
    setErreurVerificationClientNom("");
    setClientEnEdition({ ...CHAMPS_CLIENT_VIDES, ...client });
  };

  const fermerEditionClient = () => {
    if (verrouEnregistrementClient.current) return;
    demandeClientNif.current += 1;
    demandeClientNom.current += 1;
    setClientEnEdition(null);
  };

  // Recharge les clients de l'organisme courant (fiche + compteur de la liste),
  // et la vue generale si elle est activee. Un seul point de rafraichissement
  // pour creation, modification et suppression.
  const rafraichirClients = async (organismeId) => {
    const demande = demandeFiche.current;
    const taches = [];
    setErreurRafraichissementClients("");
    if (organismeId) {
      const params = { organisme: organismeId };
      if (rechercheClientFiche.trim()) params.recherche = rechercheClientFiche.trim();
      taches.push(listerClients(params), recupererOrganisme(organismeId));
    }
    if (vue === "clients") taches.push(chargerClientsTous({ arrierePlan: true }));

    const resultats = await Promise.allSettled(taches);
    let echec = resultats.some((resultat) => resultat.status === "rejected" || resultat.value === false);
    if (organismeId) {
      const [clients, fiche] = resultats;
      if (clients.status === "fulfilled") {
        const d = clients.value;
        const liste = Array.isArray(d) ? d : d.results || [];
        setClientsOrganisme((actuels) => (
          demande === demandeFiche.current && organismeOuvert?.id === organismeId ? liste : actuels
        ));
      }
      if (fiche.status === "fulfilled") {
        setOrganismes((l) => l.map((o) => (o.id === fiche.value.id ? { ...o, ...fiche.value } : o)));
        setOrganismeOuvert((ouvert) => (
          demande === demandeFiche.current && ouvert?.id === fiche.value.id ? fiche.value : ouvert
        ));
      }
    }
    if (echec) setErreurRafraichissementClients(t("clients.rafraichissementErreur"));
  };

  const verifierClientNifDoublon = async () => {
    const demande = ++demandeClientNif.current;
    const valeur = (clientEnEdition?.nif_stat || "").trim();
    const organismeId = clientEnEdition?.organisme;
    setErreurVerificationClientNif("");
    if (!valeur || !organismeId) {
      setCorrespondanceClientNif(null);
      return;
    }
    try {
      // Recherche normalisee ET scopee a l'organisme : un NIF identique dans
      // un autre organisme n'est pas un doublon (spec §6).
      const d = await listerClients({ nif_stat: valeur, organisme: organismeId });
      if (demande !== demandeClientNif.current) return;
      const liste = Array.isArray(d) ? d : d.results || [];
      setCorrespondanceClientNif(liste.find((c) => c.id !== clientEnEdition?.id) || null);
    } catch (err) {
      if (demande === demandeClientNif.current) {
        setCorrespondanceClientNif(null);
        setErreurVerificationClientNif(messageErreurApi(err, t, {
          repli: t("clients.verificationNifErreur"),
        }));
      }
    }
  };

  const verifierClientNomSimilarite = async () => {
    const demande = ++demandeClientNom.current;
    const valeur = (clientEnEdition?.nom || "").trim();
    const organismeId = clientEnEdition?.organisme;
    setErreurVerificationClientNom("");
    if (!valeur || clientEnEdition?.id || !organismeId) {
      setSuggestionsClientNom([]);
      return;
    }
    try {
      const d = await suggererClientsParNom(valeur, organismeId);
      if (demande !== demandeClientNom.current) return;
      const liste = Array.isArray(d) ? d : d.results || [];
      setSuggestionsClientNom(liste.filter((c) => c.id !== clientEnEdition?.id).slice(0, 3));
    } catch (err) {
      if (demande === demandeClientNom.current) {
        setSuggestionsClientNom([]);
        setErreurVerificationClientNom(messageErreurApi(err, t, {
          repli: t("clients.verificationNomErreur"),
        }));
      }
    }
  };

  const enregistrerClient = async () => {
    if (verrouEnregistrementClient.current) return;
    if (!clientEnEdition?.nom?.trim()) {
      setErreursClient({ nom: t("clients.nomObligatoire") });
      afficherErreur(t("clients.nomObligatoire"));
      return;
    }
    const enCreation = !clientEnEdition.id;
    // Creation depuis la vue generale : le rattachement doit etre choisi.
    // Le backend refuserait aussi (organisme obligatoire, spec §8), mais
    // signaler ici evite un aller-retour inutile.
    if (enCreation && !clientEnEdition.organisme) {
      setErreursClient({ organisme: t("clients.organismeObligatoire") });
      afficherErreur(t("clients.organismeObligatoire"));
      return;
    }
    verrouEnregistrementClient.current = true;
    setEnregistrementClient(true);
    setErreursClient({});
    const donnees = {
      organisme: clientEnEdition.organisme,
      nom: clientEnEdition.nom.trim(),
      nif_stat: clientEnEdition.nif_stat || "",
      adresse: clientEnEdition.adresse || "",
      telephone: clientEnEdition.telephone || "",
      email: clientEnEdition.email || "",
      contact_responsable: clientEnEdition.contact_responsable || "",
    };
    try {
      let enregistre;
      if (enCreation) {
        enregistre = await creerClient(donnees);
        afficherSucces(t("clients.cree", { nom: enregistre.nom }));
      } else {
        enregistre = await modifierClient(clientEnEdition.id, donnees);
        afficherSucces(t("clients.modifie", { nom: enregistre.nom }));
      }
      setClientEnEdition(null);
      setCorrespondanceClientNif(null);
      setSuggestionsClientNom([]);
      await rafraichirClients(clientEnEdition.organisme);
    } catch (err) {
      const champs = erreursParChamp(err);
      const message = champs._global || messageErreurApi(err, t, {
        repli: t(enCreation ? "clients.creationErreur" : "clients.modificationErreur"),
        inclurePremierChamp: true,
      });
      setErreursClient({ ...champs, _global: message });
      afficherErreur(message);
      if (champs.nif_stat) verifierClientNifDoublon();
    } finally {
      verrouEnregistrementClient.current = false;
      setEnregistrementClient(false);
    }
  };

  const confirmerSuppressionClient = async () => {
    if (!clientASupprimer || verrouSuppressionClient.current) return;
    verrouSuppressionClient.current = true;
    setSuppressionClientEnCours(true);
    const cible = clientASupprimer;
    try {
      await supprimerClient(cible.id);
      setClientsOrganisme((l) => l.filter((c) => c.id !== cible.id));
      setClientsTous((l) => l.filter((c) => c.id !== cible.id));
      setClientASupprimer(null);
      afficherSucces(t("clients.supprime", { nom: cible.nom }));
      await rafraichirClients(cible.organisme);
    } catch (err) {
      afficherErreur(messageErreurApi(err, t, { repli: t("clients.suppressionErreur") }));
    } finally {
      verrouSuppressionClient.current = false;
      setSuppressionClientEnCours(false);
    }
  };

  const clientsFicheFiltres = clientsOrganisme;
  const clientsVueFiltres = clientsTous;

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
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={(
            <Button color="inherit" size="small" onClick={charger} disabled={chargement}>
              {t("commun.reessayer")}
            </Button>
          )}
        >
          {erreur}
        </Alert>
      )}
      {erreurRafraichissementClients && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setErreurRafraichissementClients("")}>
          {erreurRafraichissementClients}
        </Alert>
      )}
      {vue === "clients" && erreurClientsTous && (
        <Alert
          severity="error"
          sx={{ mb: 2 }}
          action={(
            <Button color="inherit" size="small" onClick={chargerClientsTous} disabled={chargementClientsTous}>
              {t("commun.reessayer")}
            </Button>
          )}
        >
          {erreurClientsTous}
        </Alert>
      )}

      {/* Module 12 (§7.3) : bascule entre la liste des organismes et la vue
          generale de tous les clients. La vue clients complete la liste, ne la
          remplace pas. */}
      <Stack direction="row" spacing={1} sx={{ mb: 2, flexShrink: 0 }}>
        <Button
          size="small"
          variant={vue === "organismes" ? "contained" : "outlined"}
          startIcon={<BusinessIcon fontSize="small" />}
          onClick={() => setVue("organismes")}
        >
          {t("organismes.vueOrganismes")}
        </Button>
        <Button
          size="small"
          variant={vue === "clients" ? "contained" : "outlined"}
          startIcon={<GroupsIcon fontSize="small" />}
          onClick={() => setVue("clients")}
        >
          {t("clients.vueGenerale")}
        </Button>
      </Stack>

      <Stack
        direction={{ xs: "column", sm: "row" }}
        spacing={1.5}
        sx={{ mb: 2, justifyContent: "space-between", flexShrink: 0, alignItems: "center" }}
      >
        {vue === "organismes" ? (
          <>
            <SearchField
              valeur={recherche}
              onChange={(e) => gererRecherche(e.target.value)}
              placeholder={t("organismes.recherche")}
              largeur={320}
              sx={{ mb: 0, flexGrow: 1, maxWidth: 360 }}
            />
            {/* Module 11 : creation autonome, hors parcours commande. */}
            <Button
              variant="contained"
              startIcon={<PersonAddIcon />}
              onClick={ouvrirCreation}
              sx={{ flexShrink: 0, alignSelf: { xs: "stretch", sm: "auto" } }}
            >
              {t("organismes.nouveauClient")}
            </Button>
          </>
        ) : (
          <>
            <SearchField
              valeur={rechercheClientVue}
              onChange={(e) => setRechercheClientVue(e.target.value)}
              placeholder={t("clients.recherche")}
              largeur={320}
              sx={{ mb: 0, flexGrow: 1, maxWidth: 420 }}
            />
            {/* Module 12 : creer un client depuis la vue generale, comme depuis
                la fiche organisme ou le formulaire de nouvelle commande. */}
            <Button
              variant="contained"
              startIcon={<PersonAddIcon />}
              onClick={() => ouvrirCreationClient()}
              sx={{ flexShrink: 0, alignSelf: { xs: "stretch", sm: "auto" } }}
            >
              {t("clients.ajouter")}
            </Button>
          </>
        )}
      </Stack>

      {vue === "clients" ? (
        <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden", bgcolor: "background.paper", mb: 3 }}>
          <TableContainer sx={{ maxHeight: 460, overflowX: "auto" }}>
            <Table stickyHeader size="small" sx={{ minWidth: 980 }}>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ ...STYLE_EN_TETE, minWidth: 200 }}>{t("clients.colonnes.nom")}</TableCell>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.organisme")}</TableCell>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.nifStat")}</TableCell>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.contact")}</TableCell>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.telephone")}</TableCell>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.email")}</TableCell>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.commandes")}</TableCell>
                  <TableCell align="center" sx={{ ...STYLE_EN_TETE, minWidth: 96 }}>{t("commun.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {chargementClientsTous ? (
                  <TableRow>
                    <TableCell colSpan={8} align="center" sx={{ py: 4 }}>
                      <CircularProgress size={24} />
                    </TableCell>
                  </TableRow>
                ) : clientsVueFiltres.map((client) => (
                  <TableRow key={client.id} hover sx={{ "&:last-child td": { borderBottom: 0 } }}>
                    <TableCell sx={{ minWidth: 200 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{client.nom}</Typography>
                    </TableCell>
                    <TableCell align="center">{client.organisme_nom || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{client.nif_stat || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{client.contact_responsable || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{client.telephone || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">{client.email || VALEUR_VIDE}</TableCell>
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>{client.nombre_commandes ?? 0}</Typography>
                    </TableCell>
                    <TableCell align="center">
                      <Stack direction="row" spacing={0.25} sx={{ justifyContent: "center" }}>
                        <Tooltip title={t("commun.modifier")}>
                          <IconButton size="small" onClick={() => ouvrirEditionClient(client)} sx={{ color: "warning.main" }}>
                            <EditOutlinedIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {peutSupprimer && (
                          <Tooltip
                            title={(client.nombre_commandes ?? 0) > 0 ? t("clients.suppressionImpossible") : t("commun.supprimer")}
                          >
                            <span>
                              <IconButton
                                size="small"
                                disabled={(client.nombre_commandes ?? 0) > 0}
                                onClick={() => setClientASupprimer(client)}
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
                {!chargementClientsTous && !erreurClientsTous && clientsVueFiltres.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={8} align="center" sx={{ py: 5, color: "text.secondary" }}>
                      {rechercheClientVue ? t("clients.aucunResultat") : t("clients.aucun")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </Paper>
      ) : chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}>
          <CircularProgress />
        </Box>
      ) : erreur && organismesFiltres.length === 0 ? null : (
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
                  <EnTeteTriable cle="nombre_clients" cleTri={cleTri} directionTri={directionTri} onTri={gererTri}>
                    {t("organismes.colonnes.clients")}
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
                    <TableCell align="center">
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {organisme.nombre_clients ?? 0}
                      </Typography>
                    </TableCell>
                    <TableCell align="center">{formaterDate(organisme.date_creation, locale)}</TableCell>
                    <TableCell align="center">
                      <Stack direction="row" spacing={0.25} sx={{ justifyContent: "center" }}>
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
                              ((organisme.nombre_commandes ?? 0) > 0 || (organisme.nombre_clients ?? 0) > 0)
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
                {!chargement && !erreur && organismesPaginees.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={10} align="center" sx={{ py: 5, color: "text.secondary" }}>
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
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <PastilleIcone icone={<BusinessIcon sx={{ fontSize: 18 }} />} couleur="primary.main" taille={32} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t("organismes.ficheTitre")}
            </Typography>
          </Stack>
          <IconButton onClick={fermerFiche} size="small" aria-label={t("commun.fermer")}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {organismeOuvert && (
            <>
              <Stack direction="row" spacing={2} sx={{ mb: 2, alignItems: "center" }}>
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

              {erreurFiche && (
                <Alert
                  severity="error"
                  sx={{ mb: 2 }}
                  action={(
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => ouvrirFiche(organismeOuvert)}
                      disabled={chargementHistorique}
                    >
                      {t("commun.reessayer")}
                    </Button>
                  )}
                >
                  {erreurFiche}
                </Alert>
              )}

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

              {/* Module 12 (§7.2) : clients rattaches a CET organisme uniquement
                  (liste chargee par id reel). On ne melange pas les clients de
                  plusieurs organismes ; l'ajout herite de l'organisme ouvert. */}
              <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center", justifyContent: "space-between" }}>
                <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <GroupsIcon sx={{ fontSize: 18, color: "text.secondary" }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {t("clients.sectionTitre")}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">({clientsOrganisme.length})</Typography>
                </Stack>
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<PersonIcon fontSize="small" />}
                  onClick={() => ouvrirCreationClient(organismeOuvert.id, organismeOuvert.nom)}
                >
                  {t("clients.ajouter")}
                </Button>
              </Stack>
              <TextField
                size="small"
                fullWidth
                placeholder={t("clients.rechercheFiche")}
                value={rechercheClientFiche}
                onChange={(e) => setRechercheClientFiche(e.target.value)}
                sx={{ mb: 1 }}
              />
              {erreurClientsFiche && (
                <Alert
                  severity="error"
                  sx={{ mb: 1 }}
                  action={
                    <Button color="inherit" size="small" onClick={chargerClientsFiche} disabled={chargementClients}>
                      {t("commun.reessayer")}
                    </Button>
                  }
                >
                  {erreurClientsFiche}
                </Alert>
              )}
              {chargementClients ? (
                <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
                  <CircularProgress size={22} />
                </Box>
              ) : !erreurClientsFiche && clientsFicheFiltres.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                  {rechercheClientFiche ? t("clients.aucunResultat") : t("clients.aucunPourOrganisme")}
                </Typography>
              ) : (
                <TableContainer sx={{ maxHeight: 240 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell sx={STYLE_EN_TETE}>{t("clients.colonnes.nom")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.nifStat")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.telephone")}</TableCell>
                        <TableCell align="center" sx={STYLE_EN_TETE}>{t("clients.colonnes.contact")}</TableCell>
                        <TableCell align="center" sx={{ ...STYLE_EN_TETE, minWidth: 88 }}>{t("commun.actions")}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {clientsFicheFiltres.map((client) => (
                        <TableRow key={client.id} hover>
                          <TableCell>{client.nom}</TableCell>
                          <TableCell align="center">{client.nif_stat || VALEUR_VIDE}</TableCell>
                          <TableCell align="center">{client.telephone || VALEUR_VIDE}</TableCell>
                          <TableCell align="center">{client.contact_responsable || VALEUR_VIDE}</TableCell>
                          <TableCell align="center">
                            <Stack direction="row" spacing={0.25} sx={{ justifyContent: "center" }}>
                              <Tooltip title={t("commun.modifier")}>
                                <IconButton size="small" onClick={() => ouvrirEditionClient(client)} sx={{ color: "warning.main" }}>
                                  <EditOutlinedIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              {peutSupprimer && (
                                <Tooltip title={(client.nombre_commandes ?? 0) > 0 ? t("clients.suppressionImpossible") : t("commun.supprimer")}>
                                  <span>
                                    <IconButton
                                      size="small"
                                      disabled={(client.nombre_commandes ?? 0) > 0}
                                      onClick={() => setClientASupprimer(client)}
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
                    </TableBody>
                  </Table>
                </TableContainer>
              )}

              <Divider sx={{ my: 2 }} />

              <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center" }}>
                <AssignmentIcon sx={{ fontSize: 18, color: "text.secondary" }} />
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  {t("organismes.historique")}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  ({historique.length})
                </Typography>
              </Stack>

              {erreurHistorique && (
                <Alert
                  severity="error"
                  sx={{ mb: 1 }}
                  action={
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => ouvrirFiche(organismeOuvert)}
                      disabled={chargementHistorique}
                    >
                      {t("commun.reessayer")}
                    </Button>
                  }
                >
                  {erreurHistorique}
                </Alert>
              )}
              {chargementHistorique ? (
                <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
                  <CircularProgress size={24} />
                </Box>
              ) : !erreurHistorique && historique.length === 0 ? (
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
          {organismeEnEdition?.id ? t("organismes.modifierTitre") : t("organismes.nouveauClient")}
          <IconButton onClick={fermerEdition} size="small" disabled={enregistrement} aria-label={t("commun.fermer")}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {organismeEnEdition && (
            <Stack spacing={2} sx={{ pt: 0.5 }}>
              <Typography variant="caption" color="text.secondary">
                {t("organismes.informationsClient")} · {t("organismes.champsObligatoires")}
              </Typography>
              <TextField
                label={t("organismes.champs.nomOrganisme")}
                size="small"
                fullWidth
                required
                disabled={enregistrement}
                error={Boolean(erreursChamps.nom)}
                value={organismeEnEdition.nom}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, nom: e.target.value }))}
                onBlur={verifierNomSimilarite}
                helperText={erreursChamps.nom}
                slotProps={{ htmlInput: { maxLength: 100 } }}
              />
              <TextField
                select
                label={t("organismes.colonnes.type")}
                size="small"
                fullWidth
                disabled={enregistrement}
                value={organismeEnEdition.type}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, type: e.target.value }))}
                helperText={t("organismes.indicationType")}
              >
                {TYPES_ORGANISME.map((type) => (
                  <MenuItem key={type} value={type}>{tRef("typesOrganisme", type)}</MenuItem>
                ))}
              </TextField>
              <TextField
                label={t("organismes.colonnes.nifStat")}
                size="small"
                fullWidth
                disabled={enregistrement}
                error={Boolean(erreursChamps.nif_stat)}
                value={organismeEnEdition.nif_stat}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, nif_stat: e.target.value }))}
                onBlur={verifierNifDoublon}
                helperText={erreursChamps.nif_stat || t("organismes.helperNifStat")}
                slotProps={{ htmlInput: { maxLength: 30 } }}
              />
              <TextField
                label={t("organismes.champs.adresse")}
                size="small"
                fullWidth
                disabled={enregistrement}
                error={Boolean(erreursChamps.adresse)}
                value={organismeEnEdition.adresse}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, adresse: e.target.value }))}
                helperText={erreursChamps.adresse}
                slotProps={{ htmlInput: { maxLength: 255 } }}
              />
              <TextField
                label={t("organismes.colonnes.telephone")}
                size="small"
                fullWidth
                disabled={enregistrement}
                error={Boolean(erreursChamps.telephone)}
                value={organismeEnEdition.telephone}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, telephone: e.target.value }))}
                helperText={erreursChamps.telephone}
                slotProps={{ htmlInput: { maxLength: 30 } }}
              />
              <TextField
                label={t("organismes.colonnes.email")}
                type="email"
                size="small"
                fullWidth
                disabled={enregistrement}
                error={Boolean(erreursChamps.email)}
                value={organismeEnEdition.email}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, email: e.target.value }))}
                helperText={erreursChamps.email}
                slotProps={{ htmlInput: { maxLength: 254 } }}
              />
              <TextField
                label={t("organismes.colonnes.contact")}
                size="small"
                fullWidth
                disabled={enregistrement}
                error={Boolean(erreursChamps.contact_principal)}
                value={organismeEnEdition.contact_principal}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, contact_principal: e.target.value }))}
                helperText={erreursChamps.contact_principal}
                slotProps={{ htmlInput: { maxLength: 100 } }}
              />

              {erreursChamps._global && (
                <Alert severity="error">{erreursChamps._global}</Alert>
              )}
              {erreurVerificationNif && (
                <Alert severity="warning" sx={{ py: 0.5 }}>{erreurVerificationNif}</Alert>
              )}
              {erreurVerificationNom && (
                <Alert severity="warning" sx={{ py: 0.5 }}>{erreurVerificationNom}</Alert>
              )}

              {/* Signalement d'un doublon NIF/STAT : l'agent peut reprendre le
                  client existant (le dialogue se ferme, la fiche s'ouvre) ; le
                  blocage lui reste porte par le serveur. */}
              {correspondanceNif && (
                <Alert
                  severity="warning"
                  action={
                    <Button
                      size="small"
                      color="inherit"
                      disabled={enregistrement}
                      onClick={() => {
                        const clientExistant = correspondanceNif;
                        setOrganismeEnEdition(null);
                        setCorrespondanceNif(null);
                        ouvrirFiche(clientExistant);
                      }}
                    >
                      {t("organismes.reprendreClientExistant")}
                    </Button>
                  }
                >
                  {t("organismes.correspondanceNif", { nom: correspondanceNif.nom })}
                </Alert>
              )}

              {/* Ressemblance de nom = verification proposee, jamais refus. */}
              {suggestionsNom.length > 0 && (
                <Alert
                  severity="info"
                  action={
                    <Button
                      size="small"
                      color="inherit"
                      disabled={enregistrement}
                      onClick={() => {
                        const proposition = suggestionsNom[0];
                        setOrganismeEnEdition(null);
                        setSuggestionsNom([]);
                        ouvrirFiche(proposition);
                      }}
                    >
                      {t("organismes.consulterProposition")}
                    </Button>
                  }
                >
                  {t("organismes.nomProche", {
                    noms: suggestionsNom.map((o) => `« ${o.nom} »`).join(", "),
                  })}
                </Alert>
              )}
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
            {enregistrement
              ? t("commun.enregistrement")
              : organismeEnEdition?.id
                ? t("commun.enregistrer")
                : t("organismes.creerClient")}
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
        onAnnuler={() => { if (!verrouSuppression.current) setOrganismeASupprimer(null); }}
      />

      {/* Module 12 : creation / modification d'un client rattache a un organisme.
          Le rattachement est fixe (affiche en lecture seule) : l'agent ne le
          re-selectionne pas, le backend le verifie. */}
      <Dialog open={Boolean(clientEnEdition)} onClose={fermerEditionClient} fullWidth maxWidth="sm">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {clientEnEdition?.id ? t("clients.modifierTitre") : t("clients.ajouter")}
          <IconButton onClick={fermerEditionClient} size="small" disabled={enregistrementClient} aria-label={t("commun.fermer")}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {clientEnEdition && (
            <Stack spacing={2} sx={{ pt: 0.5 }}>
              {clientEnEdition.organisme ? (
                <Alert severity="info" sx={{ py: 0.5 }}>
                  {t("clients.rattacheA", { nom: clientEnEdition.organisme_nom })}
                </Alert>
              ) : (
                /* Creation depuis la vue generale : l'organisme de rattachement
                   se choisit ici, en listant ou en tapant le nom directement. */
                <Autocomplete
                  options={organismes}
                  value={organismes.find((o) => o.id === clientEnEdition.organisme) || null}
                  onChange={(_, opt) => setClientEnEdition((v) => (v ? {
                    ...v,
                    organisme: opt ? opt.id : "",
                    organisme_nom: opt ? opt.nom : "",
                  } : v))}
                  getOptionLabel={(o) => o.nom}
                  isOptionEqualToValue={(o, val) => o.id === val?.id}
                  filterOptions={filtrerMultiplesChamps}
                  noOptionsText={t("clients.aucunOrganisme")}
                  blurOnSelect
                  disabled={enregistrementClient}
                  renderOption={(props, o) => (
                    <Box
                      component="li"
                      {...props}
                      key={o.id}
                      sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", py: 0.75 }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>{o.nom}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {o.nif_stat || o.type_display || "—"}
                      </Typography>
                    </Box>
                  )}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label={t("clients.choisirOrganisme")}
                      size="small"
                      disabled={enregistrementClient}
                      error={Boolean(erreursClient.organisme)}
                      helperText={erreursClient.organisme}
                    />
                  )}
                />
              )}
              <TextField
                label={t("clients.colonnes.nom")}
                size="small"
                fullWidth
                required
                disabled={enregistrementClient}
                error={Boolean(erreursClient.nom)}
                value={clientEnEdition.nom}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, nom: e.target.value }))}
                onBlur={verifierClientNomSimilarite}
                helperText={erreursClient.nom}
                slotProps={{ htmlInput: { maxLength: 100 } }}
              />
              <TextField
                label={t("clients.colonnes.nifStat")}
                size="small"
                fullWidth
                disabled={enregistrementClient}
                error={Boolean(erreursClient.nif_stat)}
                value={clientEnEdition.nif_stat}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, nif_stat: e.target.value }))}
                onBlur={verifierClientNifDoublon}
                helperText={erreursClient.nif_stat || t("clients.helperNifStat")}
                slotProps={{ htmlInput: { maxLength: 30 } }}
              />
              <TextField
                label={t("clients.colonnes.contact")}
                size="small"
                fullWidth
                disabled={enregistrementClient}
                error={Boolean(erreursClient.contact_responsable)}
                value={clientEnEdition.contact_responsable}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, contact_responsable: e.target.value }))}
                helperText={erreursClient.contact_responsable}
                slotProps={{ htmlInput: { maxLength: 100 } }}
              />
              <TextField
                label={t("clients.colonnes.telephone")}
                size="small"
                fullWidth
                disabled={enregistrementClient}
                error={Boolean(erreursClient.telephone)}
                value={clientEnEdition.telephone}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, telephone: e.target.value }))}
                helperText={erreursClient.telephone}
                slotProps={{ htmlInput: { maxLength: 30 } }}
              />
              <TextField
                label={t("clients.colonnes.email")}
                type="email"
                size="small"
                fullWidth
                disabled={enregistrementClient}
                error={Boolean(erreursClient.email)}
                value={clientEnEdition.email}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, email: e.target.value }))}
                helperText={erreursClient.email}
                slotProps={{ htmlInput: { maxLength: 254 } }}
              />
              <TextField
                label={t("clients.colonnes.adresse")}
                size="small"
                fullWidth
                disabled={enregistrementClient}
                error={Boolean(erreursClient.adresse)}
                value={clientEnEdition.adresse}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, adresse: e.target.value }))}
                helperText={erreursClient.adresse}
                slotProps={{ htmlInput: { maxLength: 255 } }}
              />

              {erreursClient._global && <Alert severity="error">{erreursClient._global}</Alert>}
              {erreurVerificationClientNif && (
                <Alert severity="warning" sx={{ py: 0.5 }}>{erreurVerificationClientNif}</Alert>
              )}
              {erreurVerificationClientNom && (
                <Alert severity="warning" sx={{ py: 0.5 }}>{erreurVerificationClientNom}</Alert>
              )}

              {correspondanceClientNif && (
                <Alert severity="warning">
                  {t("clients.correspondanceNif", { nom: correspondanceClientNif.nom })}
                </Alert>
              )}
              {suggestionsClientNom.length > 0 && (
                <Alert severity="info">
                  {t("clients.nomProche", {
                    noms: suggestionsClientNom.map((c) => `« ${c.nom} »`).join(", "),
                  })}
                </Alert>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={fermerEditionClient} disabled={enregistrementClient}>{t("commun.annuler")}</Button>
          <Button
            variant="contained"
            onClick={enregistrerClient}
            disabled={enregistrementClient}
            startIcon={enregistrementClient ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {enregistrementClient
              ? t("commun.enregistrement")
              : clientEnEdition?.id
                ? t("commun.enregistrer")
                : t("clients.creer")}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Suppression d'un client */}
      <ConfirmDialog
        ouvert={Boolean(clientASupprimer)}
        titre={t("clients.supprimerTitre")}
        message={clientASupprimer ? t("clients.supprimerMessage", { nom: clientASupprimer.nom }) : ""}
        icone={<DeleteOutlineIcon />}
        couleur="error"
        texteConfirmer={t("commun.supprimer")}
        enCours={suppressionClientEnCours}
        onConfirmer={confirmerSuppressionClient}
        onAnnuler={() => { if (!verrouSuppressionClient.current) setClientASupprimer(null); }}
      />
    </Box>
  );
}
