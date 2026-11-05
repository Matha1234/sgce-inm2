import { useEffect, useMemo, useRef, useState } from "react";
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
  // Module 11 : erreurs par champ renvoyees par Django, signalement d'un
  // doublon NIF/STAT et de noms proches (propositions, jamais blocants).
  const [erreursChamps, setErreursChamps] = useState({});
  const [correspondanceNif, setCorrespondanceNif] = useState(null);
  const [suggestionsNom, setSuggestionsNom] = useState([]);

  // Module 12 (§7) : gestion du deuxieme niveau, les clients rattaches.
  // `vue` bascule entre la liste des organismes et la vue generale des clients.
  const [vue, setVue] = useState("organismes");
  // Clients de l'organisme dont la fiche est ouverte (§7.2).
  const [clientsOrganisme, setClientsOrganisme] = useState([]);
  const [chargementClients, setChargementClients] = useState(false);
  const [rechercheClientFiche, setRechercheClientFiche] = useState("");
  // Vue generale de tous les clients (§7.3), rechargee au changement d'organisme.
  const [clientsTous, setClientsTous] = useState([]);
  const [chargementClientsTous, setChargementClientsTous] = useState(false);
  const [rechercheClientVue, setRechercheClientVue] = useState("");
  // Edition d'un client (creation/modification), lie a un organisme.
  const [clientEnEdition, setClientEnEdition] = useState(null);
  const [enregistrementClient, setEnregistrementClient] = useState(false);
  const [erreursClient, setErreursClient] = useState({});
  const [correspondanceClientNif, setCorrespondanceClientNif] = useState(null);
  const [suggestionsClientNom, setSuggestionsClientNom] = useState([]);
  const [clientASupprimer, setClientASupprimer] = useState(null);
  const [suppressionClientEnCours, setSuppressionClientEnCours] = useState(false);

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
    setClientsOrganisme([]);
    setRechercheClientFiche("");
    setChargementClients(true);
    try {
      // Fiche fraîche (compteur de commandes à jour) + historique du client.
      const [fiche, commandes] = await Promise.all([
        recupererOrganisme(organisme.id),
        listerCommandes({ organisme: organisme.id }),
      ]);
      setOrganismeOuvert(fiche);
      setHistorique(Array.isArray(commandes) ? commandes : commandes.results || []);
      // §7.2 : clients de ce seul organisme, filtres par id reel cote backend.
      const d = await listerClients({ organisme: organisme.id });
      setClientsOrganisme(Array.isArray(d) ? d : d.results || []);
    } catch {
      setHistorique([]);
    } finally {
      setChargementHistorique(false);
      setChargementClients(false);
    }
  };

  const fermerFiche = () => {
    setOrganismeOuvert(null);
    setHistorique([]);
    setClientsOrganisme([]);
  };

  // §7.3 : la vue generale des clients ne charge que quand elle est activee.
  useEffect(() => {
    if (vue !== "clients") return undefined;
    let actif = true;
    setChargementClientsTous(true);
    listerClients()
      .then((d) => { if (actif) setClientsTous(Array.isArray(d) ? d : d.results || []); })
      .catch(() => { if (actif) setClientsTous([]); })
      .finally(() => { if (actif) setChargementClientsTous(false); });
    return () => { actif = false; };
  }, [vue]);

  const ouvrirEdition = (organisme) => {
    setErreursChamps({});
    setCorrespondanceNif(null);
    setSuggestionsNom([]);
    setOrganismeEnEdition({
      ...CHAMPS_VIDES,
      ...organisme,
      type: organisme.type || "MINISTERE",
    });
  };

  // Module 11 : le formulaire « Nouveau client » est autonome — on peut
  // creer un client sans etre en train de creer une commande.
  const ouvrirCreation = () => {
    setErreursChamps({});
    setCorrespondanceNif(null);
    setSuggestionsNom([]);
    setOrganismeEnEdition({ ...CHAMPS_VIDES });
  };

  const verifierNifDoublon = async () => {
    const valeur = (organismeEnEdition?.nif_stat || "").trim();
    if (!valeur) {
      setCorrespondanceNif(null);
      return;
    }
    try {
      // Recherche backend normalisee (Module 10) : la protection reelle
      // reste cote serveur ; ici on signale seulement.
      const d = await listerOrganismes({ nif_stat: valeur });
      const liste = Array.isArray(d) ? d : d.results || [];
      setCorrespondanceNif(liste.find((o) => o.id !== organismeEnEdition?.id) || null);
    } catch {
      setCorrespondanceNif(null);
    }
  };

  const verifierNomSimilarite = async () => {
    const valeur = (organismeEnEdition?.nom || "").trim();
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
      const liste = Array.isArray(d) ? d : d.results || [];
      setSuggestionsNom(liste.filter((o) => o.id !== organismeEnEdition?.id).slice(0, 3));
    } catch {
      setSuggestionsNom([]);
    }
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
      if (enCreation) {
        const cree = await creerOrganisme(donnees);
        // Rafraichissement complet : la liste suit l'ordre serveur (nom).
        const d = await listerOrganismes();
        setOrganismes(Array.isArray(d) ? d : d.results || []);
        setPage(0);
        afficherSucces(t("organismes.clientCree", { nom: cree.nom }));
      } else {
        const maj = await modifierOrganisme(organismeEnEdition.id, donnees);
        setOrganismes((liste) => liste.map((o) => (o.id === maj.id ? { ...o, ...maj } : o)));
        afficherSucces(t("organismes.modificationReussie", { nom: maj.nom }));
      }
      setOrganismeEnEdition(null);
      setCorrespondanceNif(null);
      setSuggestionsNom([]);
    } catch (e) {
      // Le formulaire reste ouvert : les erreurs Django sont affichees champ
      // par champ (§3), et la raison reelle (doublon NIF/STAT normalise…)
      // remplace le message generique qui la masquait.
      const data = e?.response?.data;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const map = {};
        Object.entries(data).forEach(([champ, msgs]) => {
          map[champ] = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
        });
        setErreursChamps(map);
        afficherErreur(map.nif_stat || map.nom || map.email || Object.values(map)[0] || "");
        if (map.nif_stat) verifierNifDoublon();
      } else {
        afficherErreur(
          data?.detail
          || t(enCreation ? "organismes.creationErreur" : "organismes.modificationErreur")
        );
      }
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

  // Module 12 : gestion des clients rattaches a un organisme.
  // Sans argument (bouton de la vue generale), le rattachement est choisi
  // dans la dialogue via une liste deroulante rechercheable.
  const ouvrirCreationClient = (organismeId = "", organismeNom = "") => {
    setErreursClient({});
    setCorrespondanceClientNif(null);
    setSuggestionsClientNom([]);
    setClientEnEdition({
      ...CHAMPS_CLIENT_VIDES,
      organisme: organismeId,
      organisme_nom: organismeNom,
    });
  };

  const ouvrirEditionClient = (client) => {
    setErreursClient({});
    setCorrespondanceClientNif(null);
    setSuggestionsClientNom([]);
    setClientEnEdition({ ...CHAMPS_CLIENT_VIDES, ...client });
  };

  const fermerEditionClient = () => {
    if (!enregistrementClient) setClientEnEdition(null);
  };

  // Recharge les clients de l'organisme courant (fiche + compteur de la liste),
  // et la vue generale si elle est activee. Un seul point de rafraichissement
  // pour creation, modification et suppression.
  const rafraichirClients = async (organismeId) => {
    if (organismeId) {
      const d = await listerClients({ organisme: organismeId });
      const liste = Array.isArray(d) ? d : d.results || [];
      setClientsOrganisme((actuels) => (actuels.length || organismeOuvert ? liste : actuels));
      // Le compteur de clients de la liste des organismes doit suivre.
      const fiche = await recupererOrganisme(organismeId);
      setOrganismes((l) => l.map((o) => (o.id === fiche.id ? { ...o, ...fiche } : o)));
      setOrganismeOuvert((ouvert) => (ouvert && ouvert.id === fiche.id ? fiche : ouvert));
    }
    if (vue === "clients") {
      const d = await listerClients();
      setClientsTous(Array.isArray(d) ? d : d.results || []);
    }
  };

  const verifierClientNifDoublon = async () => {
    const valeur = (clientEnEdition?.nif_stat || "").trim();
    const organismeId = clientEnEdition?.organisme;
    if (!valeur || !organismeId) {
      setCorrespondanceClientNif(null);
      return;
    }
    try {
      // Recherche normalisee ET scopee a l'organisme : un NIF identique dans
      // un autre organisme n'est pas un doublon (spec §6).
      const d = await listerClients({ nif_stat: valeur, organisme: organismeId });
      const liste = Array.isArray(d) ? d : d.results || [];
      setCorrespondanceClientNif(liste.find((c) => c.id !== clientEnEdition?.id) || null);
    } catch {
      setCorrespondanceClientNif(null);
    }
  };

  const verifierClientNomSimilarite = async () => {
    const valeur = (clientEnEdition?.nom || "").trim();
    const organismeId = clientEnEdition?.organisme;
    if (!valeur || organismeEnEdition?.id || clientEnEdition?.id || !organismeId) {
      setSuggestionsClientNom([]);
      return;
    }
    try {
      const d = await suggererClientsParNom(valeur, organismeId);
      const liste = Array.isArray(d) ? d : d.results || [];
      setSuggestionsClientNom(liste.filter((c) => c.id !== clientEnEdition?.id).slice(0, 3));
    } catch {
      setSuggestionsClientNom([]);
    }
  };

  const enregistrerClient = async () => {
    if (!clientEnEdition?.nom?.trim()) {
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
      if (enCreation) {
        const cree = await creerClient(donnees);
        afficherSucces(t("clients.cree", { nom: cree.nom }));
      } else {
        const maj = await modifierClient(clientEnEdition.id, donnees);
        afficherSucces(t("clients.modifie", { nom: maj.nom }));
      }
      await rafraichirClients(clientEnEdition.organisme);
      setClientEnEdition(null);
      setCorrespondanceClientNif(null);
      setSuggestionsClientNom([]);
    } catch (e) {
      const data = e?.response?.data;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const map = {};
        Object.entries(data).forEach(([champ, msgs]) => {
          map[champ] = Array.isArray(msgs) ? String(msgs[0]) : String(msgs);
        });
        setErreursClient(map);
        afficherErreur(map.nif_stat || map.nom || map.organisme || map.email || Object.values(map)[0] || "");
        if (map.nif_stat) verifierClientNifDoublon();
      } else {
        afficherErreur(data?.detail || t(enCreation ? "clients.creationErreur" : "clients.modificationErreur"));
      }
    } finally {
      setEnregistrementClient(false);
    }
  };

  const confirmerSuppressionClient = async () => {
    if (!clientASupprimer) return;
    setSuppressionClientEnCours(true);
    try {
      const organismeId = clientASupprimer.organisme;
      await supprimerClient(clientASupprimer.id);
      setClientsOrganisme((l) => l.filter((c) => c.id !== clientASupprimer.id));
      setClientsTous((l) => l.filter((c) => c.id !== clientASupprimer.id));
      afficherSucces(t("clients.supprime", { nom: clientASupprimer.nom }));
      setClientASupprimer(null);
      await rafraichirClients(organismeId);
    } catch (e) {
      afficherErreur(e?.response?.data?.detail || t("clients.suppressionErreur"));
    } finally {
      setSuppressionClientEnCours(false);
    }
  };

  const clientsFicheFiltres = useMemo(() => {
    const q = rechercheClientFiche.trim().toLowerCase();
    if (!q) return clientsOrganisme;
    return clientsOrganisme.filter((c) =>
      [c.nom, c.nif_stat, c.telephone, c.email, c.contact_responsable]
        .filter(Boolean)
        .some((champ) => String(champ).toLowerCase().includes(q))
    );
  }, [clientsOrganisme, rechercheClientFiche]);

  const clientsVueFiltres = useMemo(() => {
    const q = rechercheClientVue.trim().toLowerCase();
    if (!q) return clientsTous;
    return clientsTous.filter((c) =>
      [c.nom, c.nif_stat, c.telephone, c.email, c.contact_responsable, c.organisme_nom]
        .filter(Boolean)
        .some((champ) => String(champ).toLowerCase().includes(q))
    );
  }, [clientsTous, rechercheClientVue]);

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
        alignItems="center"
        sx={{ mb: 2, justifyContent: "space-between", flexShrink: 0 }}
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
                      <Stack direction="row" spacing={0.25} justifyContent="center">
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
                {!chargementClientsTous && clientsVueFiltres.length === 0 && (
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

              {/* Module 12 (§7.2) : clients rattaches a CET organisme uniquement
                  (liste chargee par id reel). On ne melange pas les clients de
                  plusieurs organismes ; l'ajout herite de l'organisme ouvert. */}
              <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
                <Stack direction="row" alignItems="center" spacing={1}>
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
              {chargementClients ? (
                <Box sx={{ display: "flex", justifyContent: "center", py: 2 }}>
                  <CircularProgress size={22} />
                </Box>
              ) : clientsFicheFiltres.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
                  {t("clients.aucunPourOrganisme")}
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
                            <Stack direction="row" spacing={0.25} justifyContent="center">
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
          {organismeEnEdition?.id ? t("organismes.modifierTitre") : t("organismes.nouveauClient")}
          <IconButton onClick={fermerEdition} size="small" disabled={enregistrement}>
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
                error={Boolean(erreursChamps.nom)}
                value={organismeEnEdition.nom}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, nom: e.target.value }))}
                onBlur={verifierNomSimilarite}
                helperText={erreursChamps.nom}
              />
              <TextField
                select
                label={t("organismes.colonnes.type")}
                size="small"
                fullWidth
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
                error={Boolean(erreursChamps.nif_stat)}
                value={organismeEnEdition.nif_stat}
                onChange={(e) => setOrganismeEnEdition((v) => ({ ...v, nif_stat: e.target.value }))}
                onBlur={verifierNifDoublon}
                helperText={erreursChamps.nif_stat || t("organismes.helperNifStat")}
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

              {erreursChamps.detail && (
                <Alert severity="error">{erreursChamps.detail}</Alert>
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
        onAnnuler={() => { if (!suppressionEnCours) setOrganismeASupprimer(null); }}
      />

      {/* Module 12 : creation / modification d'un client rattache a un organisme.
          Le rattachement est fixe (affiche en lecture seule) : l'agent ne le
          re-selectionne pas, le backend le verifie. */}
      <Dialog open={Boolean(clientEnEdition)} onClose={fermerEditionClient} fullWidth maxWidth="sm">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {clientEnEdition?.id ? t("clients.modifierTitre") : t("clients.ajouter")}
          <IconButton onClick={fermerEditionClient} size="small" disabled={enregistrementClient}>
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
                error={Boolean(erreursClient.nom)}
                value={clientEnEdition.nom}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, nom: e.target.value }))}
                onBlur={verifierClientNomSimilarite}
                helperText={erreursClient.nom}
              />
              <TextField
                label={t("clients.colonnes.nifStat")}
                size="small"
                fullWidth
                error={Boolean(erreursClient.nif_stat)}
                value={clientEnEdition.nif_stat}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, nif_stat: e.target.value }))}
                onBlur={verifierClientNifDoublon}
                helperText={erreursClient.nif_stat || t("clients.helperNifStat")}
              />
              <TextField
                label={t("clients.colonnes.contact")}
                size="small"
                fullWidth
                value={clientEnEdition.contact_responsable}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, contact_responsable: e.target.value }))}
              />
              <TextField
                label={t("clients.colonnes.telephone")}
                size="small"
                fullWidth
                value={clientEnEdition.telephone}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, telephone: e.target.value }))}
              />
              <TextField
                label={t("clients.colonnes.email")}
                type="email"
                size="small"
                fullWidth
                error={Boolean(erreursClient.email)}
                value={clientEnEdition.email}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, email: e.target.value }))}
                helperText={erreursClient.email}
              />
              <TextField
                label={t("clients.colonnes.adresse")}
                size="small"
                fullWidth
                value={clientEnEdition.adresse}
                onChange={(e) => setClientEnEdition((v) => ({ ...v, adresse: e.target.value }))}
              />

              {erreursClient.detail && <Alert severity="error">{erreursClient.detail}</Alert>}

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
        onAnnuler={() => { if (!suppressionClientEnCours) setClientASupprimer(null); }}
      />
    </Box>
  );
}
