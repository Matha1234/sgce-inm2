import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, CircularProgress, Grid,
  IconButton, LinearProgress, Paper, Stack, Tab, Tabs, Tooltip as TooltipMui, Typography, keyframes,
} from "@mui/material";
import DashboardIcon from "@mui/icons-material/Dashboard";
import AssignmentIcon from "@mui/icons-material/Assignment";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import Inventory2Icon from "@mui/icons-material/Inventory2";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import AssessmentIcon from "@mui/icons-material/Assessment";
import TrendingUpIcon from "@mui/icons-material/TrendingUp";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import RefreshIcon from "@mui/icons-material/Refresh";
import { alpha } from "@mui/material/styles";
import { useSelector } from "react-redux";
import { useNavigate } from "react-router-dom";
import {
  listerCommandes, listerDossiers, listerArticles, listerAteliers,
} from "../api/commandesApi";
import { recupererTableauBordRentabilite } from "../api/controleApi";
import { listerComposantsAReviser } from "../api/catalogueApi";
import { useLangue } from "../i18n/LangueProvider";
import {
  COULEURS_STATUT_COMMANDE,
  LIBELLES_STATUT_COMMANDE,
  LIBELLES_STATUT_PRODUCTION,
} from "../constants/roles";
import BoutonExport from "../components/common/BoutonExport";
import {
  aLeRole,
  estAdmin,
  peutLireReference,
  ROLES,
  ROLES_RENTABILITE,
  ROLES_STOCK,
} from "../utils/permissions";
import { messageErreurApi } from "../utils/erreursApi";
import {
  CarteDonutLegende,
  CarteComparaisonBarres,
  CarteProgressionListe,
  CarteTendance,
  CarteEscalier,
} from "../components/common/CartesTableauBord";

const fadeUp = keyframes`
  from { opacity: 0; transform: translateY(10px); }
  to   { opacity: 1; transform: translateY(0); }
`;

const CARD_BASE = {
  height: "100%",
  border: "1px solid",
  borderColor: "divider",
  borderRadius: 1.5,
  bgcolor: "background.paper",
  boxShadow: "0 1px 3px rgba(15,35,60,.05)",
  transition: "box-shadow .2s ease, transform .2s ease, border-color .2s ease",
  animation: `${fadeUp} 0.4s ease-out both`,
};

const HEX = {
  default: "#9e9e9e", info: "#0288d1", primary: "#1565c0",
  warning: "#ed6c02", success: "#2e7d32", error: "#d32f2f",
};
const PROD = { CREE: "#9e9e9e", EN_COURS: "#ed6c02", TERMINE: "#2e7d32" };
const MARGE = { SOUS_MARGE: "#d32f2f", DANS_LA_NORME: "#2e7d32", SUR_MARGE: "#ed6c02" };
const CLES_MOIS = [
  "jan", "fev", "mar", "avr", "mai", "juin",
  "juil", "aout", "sept", "oct", "nov", "dec",
];
const normaliser = (d) => (Array.isArray(d) ? d : d?.results || []);

function AlerteSection({ message, onRetry, disabled = false }) {
  const { t } = useLangue();
  if (!message) return null;
  return (
    <Alert
      severity="error"
      sx={{ my: 1.25 }}
      action={
        <Button color="inherit" size="small" onClick={onRetry} disabled={disabled}>
          {t("commun.reessayer")}
        </Button>
      }
    >
      {message}
    </Alert>
  );
}

function disponibleArticle(a) {
  if (a.quantite_disponible != null && a.quantite_disponible !== "") {
    return Number(a.quantite_disponible);
  }
  return Number(a.quantite_stock || 0) - Number(a.quantite_reservee || 0);
}

function estEnAlerte(a) {
  if (typeof a.est_en_alerte === "boolean") return a.est_en_alerte;
  return disponibleArticle(a) <= Number(a.seuil_securite || 0);
}

function CarteIndicateur({ titre, valeur, sousTitre, couleur, icone, onClick }) {
  return (
    <Card
      component={onClick ? "button" : "div"}
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-label={onClick ? `${titre} : ${valeur}. ${sousTitre}` : undefined}
      sx={{
        ...CARD_BASE,
        minHeight: 128,
        width: "100%",
        display: "flex",
        flexDirection: "column",
        cursor: onClick ? "pointer" : "default",
        textAlign: "left",
        font: "inherit",
        color: "inherit",
        appearance: "none",
        overflow: "hidden",
        position: "relative",
        "&:focus-visible": onClick ? {
          outline: "2px solid",
          outlineColor: "primary.main",
          outlineOffset: 2,
        } : {},
        "&::before": {
          content: '""',
          position: "absolute",
          top: 0, left: 0, right: 0, height: 3,
          bgcolor: couleur, opacity: 0.9,
        },
        "&:hover": onClick ? {
          transform: "translateY(-3px)",
          boxShadow: `0 6px 16px ${alpha(couleur, 0.18)}`,
          borderColor: alpha(couleur, 0.35),
        } : {},
      }}
    >
      <CardContent
        sx={{
          p: 1.15, flex: 1, display: "flex", flexDirection: "column",
          alignItems: "center", justifyContent: "center", textAlign: "center",
          width: "100%", boxSizing: "border-box", "&:last-child": { pb: 1.15 },
        }}
      >
        <Box sx={{
          width: 36, height: 36, borderRadius: 1.5, display: "grid", placeItems: "center",
          bgcolor: alpha(couleur, 0.12), color: couleur, mb: 0.55,
          transition: "transform .2s ease",
          ".MuiCard-root:hover &": { transform: "scale(1.08)" },
          "& .MuiSvgIcon-root": { fontSize: 18 },
        }}>
          {icone}
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{
          fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4,
          fontSize: 11, width: "100%", textAlign: "center",
        }}>
          {titre}
        </Typography>
        <Typography sx={{
          fontSize: 26, lineHeight: 1.1, fontWeight: 800, color: couleur,
          width: "100%", textAlign: "center", my: 0.25,
        }}>
          {valeur}
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ fontSize: 11.5, width: "100%", textAlign: "center" }}>
          {sousTitre}
        </Typography>
      </CardContent>
    </Card>
  );
}

function Panneau({ titre, sousTitre, children, action }) {
  return (
    <Card sx={{ ...CARD_BASE, minHeight: 220, display: "flex", flexDirection: "column" }}>
      <Box sx={{
        px: 1.75, py: 1.15, bgcolor: "action.hover",
        borderBottom: "1px solid", borderColor: "divider", flexShrink: 0,
      }}>
        <Stack direction="row" spacing={1.25} sx={{ justifyContent: "space-between", alignItems: "center" }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" sx={{ fontWeight: 750, fontSize: 13.5, lineHeight: 1.3 }}>
              {titre}
            </Typography>
            {sousTitre && (
              <Typography variant="caption" color="text.secondary" noWrap sx={{ fontSize: 11.5 }}>
                {sousTitre}
              </Typography>
            )}
          </Box>
          {action}
        </Stack>
      </Box>
      <Box sx={{
        p: 1.35, flex: 1, display: "flex", alignItems: "center",
        justifyContent: "center", overflow: "visible", bgcolor: "background.paper",
      }}>
        <Box sx={{ width: "100%" }}>{children}</Box>
      </Box>
    </Card>
  );
}

function MiniStatut({ label, value, couleur }) {
  return (
    <Stack direction="row" spacing={1.25} sx={{ py: 0.5, alignItems: "center" }}>
      <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: couleur, flexShrink: 0 }} />
      <Typography variant="body2" sx={{ flex: 1, fontSize: 13 }}>{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 750, fontSize: 13 }}>{value}</Typography>
    </Stack>
  );
}

function Col({ size, minHeight, children }) {
  return (
    <Grid size={size} sx={{ minHeight, display: "flex" }}>
      <Box sx={{ width: "100%", height: "100%", display: "flex", flexDirection: "column" }}>
        {children}
      </Box>
    </Grid>
  );
}

export default function DashboardHomePage() {
  const { t, locale } = useLangue();
  const { utilisateur } = useSelector((s) => s.auth);
  const mode = useSelector((s) => s.theme.mode);
  const role = utilisateur?.role;
  const roleLibelle = role && Object.values(ROLES).includes(role)
    ? t(`roles.${role}`)
    : t("dashboard.utilisateur");
  const navigate = useNavigate();
  const [chargement, setChargement] = useState(true);
  const [actualisation, setActualisation] = useState(false);
  const [erreursChargement, setErreursChargement] = useState({
    commandes: "", dossiers: "", ateliers: "", articles: "", rentabilite: "", catalogue: "",
  });
  const [sectionsEnChargement, setSectionsEnChargement] = useState({});
  const [commandes, setCommandes] = useState([]);
  const [dossiers, setDossiers] = useState([]);
  const [articles, setArticles] = useState([]);
  const [ateliers, setAteliers] = useState([]);
  const [rentabilite, setRentabilite] = useState(null);
  const [composantsAReviser, setComposantsAReviser] = useState([]);
  const [derniereMiseAJour, setDerniereMiseAJour] = useState(null);
  const [onglet, setOnglet] = useState("synthese");

  const traductionRef = useRef(t);
  const requeteChargementRef = useRef(0);
  const chargementEnCoursRef = useRef(false);
  const tableauBordChargeRef = useRef(false);
  const compteurExportRef = useRef(0);

  useEffect(() => {
    traductionRef.current = t;
  }, [t]);

  // Commandes, ateliers et dossiers sont lisibles par tout profil authentifié
  // côté backend. Le tableau de bord ne doit donc pas les masquer au Magasinier.
  const peutCommandes = peutLireReference(utilisateur);
  const peutProduction = peutLireReference(utilisateur);
  const peutStock = aLeRole(utilisateur, ROLES_STOCK);
  // Le backend autorise la lecture de la rentabilité aux Chefs d'atelier
  // (IsConsultControle) : le tableau de bord s'aligne sur cette règle.
  const peutRentabilite = aLeRole(utilisateur, ROLES_RENTABILITE);
  const peutCatalogue = estAdmin(utilisateur);

  const charger = useCallback(async (refresh = false, sections = null) => {
    if (!role || chargementEnCoursRef.current) return;
    const cibles = sections || ["commandes", "dossiers", "ateliers", "articles", "rentabilite", "catalogue"];
    const generation = ++requeteChargementRef.current;
    chargementEnCoursRef.current = true;
    if (refresh || tableauBordChargeRef.current) setActualisation(true);
    else setChargement(true);
    setSectionsEnChargement((precedent) => ({
      ...precedent,
      ...Object.fromEntries(cibles.map((cle) => [cle, true])),
    }));
      // On conserve l'erreur précédente pendant la nouvelle tentative : les
      // indicateurs concernés restent masqués au lieu d'afficher des zéros
      // provisoires qui seraient assimilés à des données valides.
    const taches = [];
    const ajouter = (cle, autorise, requete, appliquer) => {
      if (!autorise || !cibles.includes(cle)) return;
      taches.push((async () => {
        try {
          const donnees = await requete();
          if (generation === requeteChargementRef.current) appliquer(donnees);
          return { cle, message: "" };
        } catch (err) {
          if (generation !== requeteChargementRef.current) return null;
          return {
            cle,
            message: messageErreurApi(err, traductionRef.current, {
              repli: traductionRef.current(`dashboard.erreurs.${cle}`),
            }),
          };
        }
      })());
    };

    ajouter("commandes", peutCommandes, listerCommandes, (d) => setCommandes(normaliser(d)));
    ajouter("dossiers", peutProduction, listerDossiers, (d) => setDossiers(normaliser(d)));
    ajouter("ateliers", peutProduction, listerAteliers, (d) => setAteliers(normaliser(d)));
    ajouter("articles", peutStock, listerArticles, (d) => setArticles(normaliser(d)));
    ajouter("rentabilite", peutRentabilite, recupererTableauBordRentabilite, setRentabilite);
    ajouter("catalogue", peutCatalogue, listerComposantsAReviser, setComposantsAReviser);

    try {
      const resultats = (await Promise.all(taches)).filter(Boolean);
      if (generation !== requeteChargementRef.current) return;
      setErreursChargement((precedent) => {
        const suivant = { ...precedent };
        resultats.forEach(({ cle, message }) => { suivant[cle] = message; });
        return suivant;
      });
      if (resultats.some(({ message }) => !message)) setDerniereMiseAJour(new Date());
      tableauBordChargeRef.current = true;
    } finally {
      if (generation === requeteChargementRef.current) {
        chargementEnCoursRef.current = false;
        setChargement(false);
        setActualisation(false);
        setSectionsEnChargement((precedent) => ({
          ...precedent,
          ...Object.fromEntries(cibles.map((cle) => [cle, false])),
        }));
      }
    }
  }, [role, peutCommandes, peutProduction, peutStock, peutRentabilite, peutCatalogue]);

  useEffect(() => {
    charger();
    return () => {
      requeteChargementRef.current += 1;
      chargementEnCoursRef.current = false;
    };
  }, [charger]);

  const commandesParStatut = useMemo(() =>
    Object.keys(LIBELLES_STATUT_COMMANDE).map((code) => ({
      code, statut: t(`statutsCommande.${code}`), nombre: commandes.filter((c) => c.statut === code).length,
    })), [commandes, t]);

  const statutCommandeSegments = useMemo(() =>
    commandesParStatut.filter((x) => x.nombre > 0).map((x) => ({
      label: x.statut,
      value: x.nombre,
      couleur: HEX[COULEURS_STATUT_COMMANDE[x.code]] || HEX.primary,
    })), [commandesParStatut]);

  const tendanceCommandes = useMemo(() => {
    const map = new Map();
    commandes.forEach((c) => {
      if (!c.date_commande) return;
      const d = new Date(c.date_commande);
      const key = `${d.getFullYear()}-${d.getMonth()}`;
      map.set(key, (map.get(key) || 0) + 1);
    });
    const now = new Date();
    return Array.from({ length: 6 }, (_, n) => {
      const d = new Date(now.getFullYear(), now.getMonth() - 5 + n, 1);
      return {
        periode: t(`dashboard.mois.${CLES_MOIS[d.getMonth()]}`),
        nombre: map.get(`${d.getFullYear()}-${d.getMonth()}`) || 0,
      };
    });
  }, [commandes, t]);

  // Alerte basée sur le DISPONIBLE (stock − réservé), cohérent RG11
  const articlesEnAlerte = useMemo(
    () => articles.filter((a) => estEnAlerte(a)),
    [articles]
  );

  const articlesProgression = useMemo(() =>
    articles
      .filter((a) => Number(a.seuil_securite) > 0)
      .map((a) => {
        const dispo = disponibleArticle(a);
        const ratio = Math.round((dispo / Number(a.seuil_securite)) * 100);
        return {
          label: a.designation,
          pourcentage: Math.min(150, Math.max(0, ratio)),
          couleur: ratio <= 100 ? HEX.error : ratio <= 150 ? HEX.warning : HEX.success,
        };
      })
      .sort((a, b) => a.pourcentage - b.pourcentage)
      .slice(0, 5), [articles]);

  const dossiersEnCours = dossiers.filter((d) => d.statut_production === "EN_COURS");
  const devisEnCours = commandes.filter((c) => c.statut === "DEVIS").length;
  const commandesValidees = commandes.filter((c) => c.statut === "VALIDEE").length;

  const statutProductionSegments = useMemo(() =>
    Object.keys(LIBELLES_STATUT_PRODUCTION)
      .map((code) => ({
        label: t(`statutsProduction.${code}`),
        value: dossiers.filter((d) => d.statut_production === code).length,
        couleur: PROD[code],
      }))
      .filter((x) => x.value > 0), [dossiers, t]);

  const chargeParAtelier = useMemo(() => {
    // Correction : la carte etait indexee par `a.nom` (code « SPA ») alors que
    // les dossiers portent `d.atelier_nom` (libelle « Service de Production A ») :
    // les deux cles ne se rejoignaient jamais, ce qui doublait chaque atelier
    // (une ligne sans charge, une ligne sans capacite). On indexe desormais par
    // identifiant d'atelier, commun aux deux sources. La definition metier de la
    // charge (nombre de dossiers) reste inchangee : la charge en minutes releve
    // de la decision Q2, non validee.
    const map = {};
    const nonAffecte = t("dashboard.nonAffecte");
    ateliers.forEach((a) => {
      map[a.id] = {
        id: a.id,
        atelier: a.nom,
        enCours: 0,
        total: 0,
        chefAtelierNom: a.chef_atelier_nom ?? null,
        capacite: Number(a.capacite) || 0,
      };
    });
    dossiers.forEach((d) => {
      const cle = d.atelier ?? "__non_affecte__";
      if (!map[cle]) {
        map[cle] = {
          id: cle, atelier: d.atelier_nom || nonAffecte,
          enCours: 0, total: 0, chefAtelierNom: null, capacite: 0,
        };
      }
      if (d.atelier_nom) map[cle].atelier = d.atelier_nom;
      map[cle].total++;
      if (d.statut_production === "EN_COURS") map[cle].enCours++;
    });
    return Object.values(map);
  }, [dossiers, ateliers, t]);

  const ateliersComparaison = useMemo(() =>
    chargeParAtelier.map((a) => {
      const capaciteValidee = Number(a.capacite) > 0;
      const occupation = capaciteValidee
        ? Math.min(100, Math.round((a.total / a.capacite) * 100))
        : null;
      return {
        label: a.atelier,
        chef: a.chefAtelierNom || null,
        valeurs: [
          {
            label: t("dashboard.atelier.enCours"),
            pourcentage: a.total > 0 ? Math.round((a.enCours / a.total) * 100) : 0,
            couleur: "#1565c0",
            detail: `${a.enCours} / ${a.total} ${t("dashboard.atelier.dossiers")}`,
          },
          // Capacite nulle ou absente : aucune barre, aucun NaN/Infinity — la
          // capacite doit etre renseignee (Q3) avant d'afficher un taux.
          ...(capaciteValidee
            ? [{
                label: t("dashboard.atelier.capacite"),
                pourcentage: occupation,
                couleur: "#6a1b9a",
                detail: `${a.total} / ${a.capacite} (${t("dashboard.atelier.capaciteDetail")})`,
              }]
            : []),
        ],
      };
    }), [chargeParAtelier, t]);

  const rentabiliteSegments = useMemo(() =>
    rentabilite ? [
      ["SOUS_MARGE", t("resultatsControle.SOUS_MARGE"), rentabilite.nombre_sous_marge],
      ["DANS_LA_NORME", t("resultatsControle.DANS_LA_NORME"), rentabilite.nombre_dans_la_norme],
      ["SUR_MARGE", t("resultatsControle.SUR_MARGE"), rentabilite.nombre_sur_marge],
    ].filter((x) => x[2] > 0).map(([code, label, value]) => ({
      label, value, couleur: MARGE[code],
    })) : [], [rentabilite, t]);

  const composantsEscalier = useMemo(() =>
    [...composantsAReviser]
      .sort((a, b) => a.nombre_ecarts_significatifs - b.nombre_ecarts_significatifs)
      .map((c) => ({
        label: c.composant,
        valeur: c.nombre_ecarts_significatifs,
        couleur: HEX.warning,
      })), [composantsAReviser]);

  const palette = {
    primary: HEX.primary, info: HEX.info, success: HEX.success,
    warning: HEX.warning, error: HEX.error, violet: "#6a1b9a",
  };

  const indicateur = (titre, valeur, sousTitre, couleur, icone, onClick) => (
    <CarteIndicateur {...{ titre, valeur, sousTitre, couleur, icone, onClick }} />
  );
  const panneau = (titre, sousTitre, contenu) => (
    <Panneau {...{ titre, sousTitre }}>{contenu}</Panneau>
  );

  const ongletsDisponibles = useMemo(() => [
    ["synthese", t("dashboard.onglets.synthese"), <DashboardIcon key="synthese" fontSize="small" />, true],
    ["commandes", t("dashboard.onglets.commandes"), <AssignmentIcon key="commandes" fontSize="small" />, peutCommandes],
    ["production", t("dashboard.onglets.production"), <PrecisionManufacturingIcon key="production" fontSize="small" />, peutProduction],
    ["stock", t("dashboard.onglets.stock"), <Inventory2Icon key="stock" fontSize="small" />, peutStock],
    ["rentabilite", t("dashboard.onglets.rentabilite"), <AssessmentIcon key="rentabilite" fontSize="small" />, peutRentabilite],
  ].filter((x) => x[3]), [t, peutCommandes, peutProduction, peutStock, peutRentabilite]);
  const ongletActif = ongletsDisponibles.some(([id]) => id === onglet)
    ? onglet
    : ongletsDisponibles[0]?.[0] || "synthese";
  const aUneErreur = Object.values(erreursChargement).some(Boolean);
  const rentabiliteDisponible = Boolean(rentabilite) && !erreursChargement.rentabilite;
  const catalogueDisponible = peutCatalogue && !erreursChargement.catalogue;

  const action = (label, path, variant = "outlined") => (
    <Button
      fullWidth
      variant={variant}
      endIcon={<ArrowForwardIcon />}
      onClick={() => navigate(path)}
      sx={{ justifyContent: "space-between", borderRadius: 2, py: 1.15 }}
    >
      {label}
    </Button>
  );

  const exporterTableauBord = async () => {
    const e = await import("../utils/exportateur");
    const titreDocument = t("dashboard.export.tableauDeBord");
    compteurExportRef.current += 1;
    const suffixeExport = compteurExportRef.current;
    const meta = [
      { libelle: t("dashboard.export.role"), valeur: roleLibelle },
      { libelle: t("dashboard.export.exporteLe"), valeur: new Date().toLocaleString(locale) },
    ];
    if (peutCommandes) {
      meta.push({
        libelle: t("dashboard.export.commandes"),
        valeur: erreursChargement.commandes ? "—" : String(commandes.length),
      });
    }
    if (peutProduction) {
      meta.push({
        libelle: t("dashboard.export.dossiers"),
        valeur: erreursChargement.dossiers ? "—" : String(dossiers.length),
      });
    }
    if (peutStock) {
      meta.push({
        libelle: t("dashboard.export.articlesEnAlerte"),
        valeur: erreursChargement.articles ? "—" : String(articlesEnAlerte.length),
      });
    }
    if (peutRentabilite && rentabilite && !erreursChargement.rentabilite) {
      meta.push({
        libelle: t("dashboard.export.margeMoyenne"),
        valeur: `${rentabilite.marge_moyenne_pourcentage}%`,
      });
    }

    // Export multi-feuilles Excel si possible, sinon PDF riche
    const feuilles = [];

    if (peutCommandes && !erreursChargement.commandes && commandesParStatut.length) {
      feuilles.push({
        nom: t("dashboard.export.feuilleCommandes"),
        titre: t("dashboard.export.repartitionCommandesParStatut"),
        meta: e.metaEdition(commandes.length, titreDocument),
        colonnes: [
          e.colonnePerso(t("dashboard.export.statut"), (r) => r.statut),
          e.colonnePerso(t("dashboard.export.nombre"), (r) => r.nombre, "right"),
        ],
        lignes: commandesParStatut,
      });
    }

    if (peutProduction && !erreursChargement.dossiers && !erreursChargement.ateliers && chargeParAtelier.length) {
      feuilles.push({
        nom: t("dashboard.export.feuilleProduction"),
        titre: t("dashboard.export.chargeParAtelier"),
        meta: e.metaEdition(dossiers.length, titreDocument),
        colonnes: [
          e.colonnePerso(t("dashboard.export.atelier"), (r) => r.atelier),
          e.colonnePerso(t("dashboard.export.enCours"), (r) => r.enCours, "right"),
          e.colonnePerso(t("dashboard.export.totalDossiers"), (r) => r.total, "right"),
          e.colonnePerso(t("dashboard.export.capacite"), (r) => (Number(r.capacite) > 0 ? r.capacite : "—"), "right"),
        ],
        lignes: chargeParAtelier,
      });
    }

    if (peutStock && !erreursChargement.articles && articles.length) {
      feuilles.push({
        nom: t("dashboard.export.feuilleStock"),
        titre: t("dashboard.export.articlesAlertesSeuil"),
        meta: e.metaEdition(articles.length, titreDocument),
        colonnes: [
          e.colonnePerso(t("dashboard.export.article"), (a) => a.designation),
          e.colonnePerso(t("dashboard.export.stock"), (a) => Number(a.quantite_stock).toLocaleString(locale), "right"),
          e.colonnePerso(t("dashboard.export.reserve"), (a) => Number(a.quantite_reservee || 0).toLocaleString(locale), "right"),
          e.colonnePerso(t("dashboard.export.disponible"), (a) => disponibleArticle(a).toLocaleString(locale), "right"),
          e.colonnePerso(t("dashboard.export.seuil"), (a) => Number(a.seuil_securite).toLocaleString(locale), "right"),
          e.colonnePerso(t("dashboard.export.etat"), (a) => (estEnAlerte(a) ? t("dashboard.export.alerte") : t("dashboard.export.normal"))),
        ],
        lignes: articles,
      });
    }

    if (peutRentabilite && rentabilite && !erreursChargement.rentabilite) {
      feuilles.push({
        nom: t("dashboard.export.feuilleRentabilite"),
        titre: t("dashboard.export.syntheseRentabilite"),
        meta: e.metaEdition(rentabilite.nombre_controles || 0, titreDocument),
        colonnes: [
          e.colonnePerso(t("dashboard.export.indicateur"), (r) => r.libelle),
          e.colonnePerso(t("dashboard.export.valeur"), (r) => r.valeur, "right"),
        ],
        lignes: [
          { libelle: t("dashboard.export.margeMoyennePct"), valeur: rentabilite.marge_moyenne_pourcentage },
          { libelle: t("dashboard.export.controles"), valeur: rentabilite.nombre_controles },
          { libelle: t("dashboard.export.sousMarge"), valeur: rentabilite.nombre_sous_marge },
          { libelle: t("dashboard.export.dansLaNorme"), valeur: rentabilite.nombre_dans_la_norme },
          { libelle: t("dashboard.export.surMarge"), valeur: rentabilite.nombre_sur_marge },
          { libelle: t("dashboard.export.ecartsSignificatifs"), valeur: rentabilite.nombre_ecarts_significatifs },
        ],
      });
    }

    if (feuilles.length) {
      await e.exporterExcel({
        fichier: `${t("dashboard.export.fichier")}_${suffixeExport}.xlsx`,
        feuilles,
      });
    } else {
      await e.exporterPDF({
        fichier: `${t("dashboard.export.fichier")}_${suffixeExport}.pdf`,
        titre: t("dashboard.export.pdfTitre"),
        sousTitre: t("dashboard.export.pdfSousTitre"),
        meta,
        colonnes: [],
        lignes: [],
      });
    }
  };

  const resumeContenu = (
    <Stack spacing={1.25}>
      {peutCommandes && (
        <AlerteSection
          message={erreursChargement.commandes}
          onRetry={() => charger(true, ["commandes"])}
          disabled={actualisation || sectionsEnChargement.commandes}
        />
      )}
      {peutProduction && (
        <AlerteSection
          message={erreursChargement.dossiers}
          onRetry={() => charger(true, ["dossiers"])}
          disabled={actualisation || sectionsEnChargement.dossiers}
        />
      )}
      {peutProduction && (
        <AlerteSection
          message={erreursChargement.ateliers}
          onRetry={() => charger(true, ["ateliers"])}
          disabled={actualisation || sectionsEnChargement.ateliers}
        />
      )}
      {peutStock && (
        <AlerteSection
          message={erreursChargement.articles}
          onRetry={() => charger(true, ["articles"])}
          disabled={actualisation || sectionsEnChargement.articles}
        />
      )}
      {peutRentabilite && (
        <AlerteSection
          message={erreursChargement.rentabilite}
          onRetry={() => charger(true, ["rentabilite"])}
          disabled={actualisation || sectionsEnChargement.rentabilite}
        />
      )}

      <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
        {peutCommandes && !erreursChargement.commandes && (
          <Col size={{ xs: 12, sm: 6, lg: 3 }} minHeight={150}>
            {indicateur(t("dashboard.indicateurs.commandes"), commandes.length,
              t("dashboard.sousTitres.devisEnCours", { n: devisEnCours }),
              palette.primary, <AssignmentIcon fontSize="small" />, () => setOnglet("commandes"))}
          </Col>
        )}
        {peutProduction && !erreursChargement.dossiers && (
          <Col size={{ xs: 12, sm: 6, lg: 3 }} minHeight={150}>
            {indicateur(t("dashboard.indicateurs.production"), dossiersEnCours.length,
              t("dashboard.sousTitres.dossiers", { n: dossiers.length }),
              palette.warning, <PrecisionManufacturingIcon fontSize="small" />, () => setOnglet("production"))}
          </Col>
        )}
        {peutStock && !erreursChargement.articles && (
          <Col size={{ xs: 12, sm: 6, lg: 3 }} minHeight={150}>
            {indicateur(t("dashboard.indicateurs.stockCritique"), articlesEnAlerte.length,
              t("dashboard.sousTitres.articles", { n: articles.length }),
              articlesEnAlerte.length ? palette.error : palette.success,
              <WarningAmberIcon fontSize="small" />, () => setOnglet("stock"))}
          </Col>
        )}
        {peutRentabilite && rentabilite && !erreursChargement.rentabilite && (
          <Col size={{ xs: 12, sm: 6, lg: 3 }} minHeight={150}>
            {indicateur(t("dashboard.indicateurs.margeMoyenne"), `${rentabilite.marge_moyenne_pourcentage}%`,
              t("dashboard.sousTitres.controles", { n: rentabilite.nombre_controles }), palette.primary,
              <TrendingUpIcon fontSize="small" />, () => setOnglet("rentabilite"))}
          </Col>
        )}
      </Grid>

      <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
        {peutCommandes && !erreursChargement.commandes && (
          <Col size={{ xs: 12, lg: 4 }} minHeight={320}>
            {panneau(t("dashboard.panneaux.repartition"), t("dashboard.panneaux.statutCommandes"),
              <CarteDonutLegende titre={t("dashboard.donutTitres.commandesParStatut")} segments={statutCommandeSegments} />)}
          </Col>
        )}
        {peutCommandes && !erreursChargement.commandes && (
          <Col size={{ xs: 12, lg: 4 }} minHeight={320}>
            {panneau(t("dashboard.panneaux.activiteCommerciale"), t("dashboard.panneaux.commandesSixMois"),
              <Box sx={{ width: "100%", minHeight: 250 }}>
                <CarteTendance titre="" data={tendanceCommandes} mode={mode} />
              </Box>)}
          </Col>
        )}
        <Col size={{ xs: 12, lg: 4 }} minHeight={320}>
          {panneau(t("dashboard.panneaux.accesRapides"), t("dashboard.panneaux.navigationOperationnelle"),
            <Stack spacing={1.25} sx={{ width: "100%" }}>
              {peutCommandes && action(t("dashboard.acces.gererCommandes"), "/commandes", "contained")}
              {peutProduction && action(t("dashboard.acces.suivreProduction"), "/dossiers")}
              {peutStock && action(t("dashboard.acces.controlerStock"), "/stock")}
              {peutRentabilite && action(t("dashboard.acces.analyserRentabilite"), "/rentabilite")}
              <Paper variant="outlined" sx={{ mt: 1, p: 1.35, borderRadius: 2, bgcolor: "action.hover", width: "100%" }}>
                <Typography variant="caption" color="text.secondary">{t("dashboard.etatSysteme")}</Typography>
                <Stack spacing={0.25} sx={{ mt: 0.7 }}>
                  <MiniStatut
                    label={t("dashboard.miniStatut.commandes")}
                    value={peutCommandes ? (erreursChargement.commandes ? t("dashboard.miniStatut.indisponible") : t("dashboard.miniStatut.disponible")) : "—"}
                    couleur={!peutCommandes ? HEX.default : (erreursChargement.commandes ? palette.error : palette.success)}
                  />
                  <MiniStatut
                    label={t("dashboard.miniStatut.production")}
                    value={peutProduction ? ((erreursChargement.dossiers || erreursChargement.ateliers) ? t("dashboard.miniStatut.indisponible") : t("dashboard.miniStatut.disponible")) : "—"}
                    couleur={!peutProduction ? HEX.default : ((erreursChargement.dossiers || erreursChargement.ateliers) ? palette.error : palette.success)}
                  />
                  <MiniStatut
                    label={t("dashboard.miniStatut.stock")}
                    value={peutStock ? (erreursChargement.articles ? t("dashboard.miniStatut.indisponible") : (articlesEnAlerte.length ? t("dashboard.miniStatut.alertes", { n: articlesEnAlerte.length }) : t("dashboard.miniStatut.normal"))) : "—"}
                    couleur={!peutStock ? HEX.default : (erreursChargement.articles || articlesEnAlerte.length ? palette.error : palette.success)}
                  />
                  <MiniStatut
                    label={t("dashboard.miniStatut.rentabilite")}
                    value={peutRentabilite ? (erreursChargement.rentabilite ? t("dashboard.miniStatut.indisponible") : t("dashboard.miniStatut.disponible")) : "—"}
                    couleur={!peutRentabilite ? HEX.default : (erreursChargement.rentabilite ? palette.error : palette.success)}
                  />
                </Stack>
              </Paper>
            </Stack>)}
        </Col>
      </Grid>
    </Stack>
  );

  const commandesVue = (
    <Stack spacing={1.25}>
      <AlerteSection
        message={erreursChargement.commandes}
        onRetry={() => charger(true, ["commandes"])}
        disabled={actualisation || sectionsEnChargement.commandes}
      />
      {!erreursChargement.commandes && (
        <>
          <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
            <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
              {indicateur(t("dashboard.indicateurs.commandes"), commandes.length,
                t("dashboard.sousTitres.commandesEnregistrees"),
                palette.primary, <AssignmentIcon fontSize="small" />)}
            </Col>
            <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
              {indicateur(t("dashboard.indicateurs.devisEnCours"), devisEnCours,
                t("dashboard.sousTitres.surCommandes", { n: commandes.length }),
                palette.warning, <AssignmentIcon fontSize="small" />)}
            </Col>
            <Col size={{ xs: 12, md: 4 }} minHeight={150}>
              {indicateur(t("dashboard.indicateurs.commandesValidees"), commandesValidees,
                t("dashboard.sousTitres.surCommandes", { n: commandes.length }),
                palette.success, <AssessmentIcon fontSize="small" />)}
            </Col>
          </Grid>
          <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
            <Col size={{ xs: 12, md: 4 }} minHeight={320}>
              {panneau(t("dashboard.panneaux.commandesParStatut"), t("dashboard.panneaux.repartitionActuelle"),
                <CarteDonutLegende titre={t("dashboard.donutTitres.statuts")} segments={statutCommandeSegments} />)}
            </Col>
            <Col size={{ xs: 12, md: 8 }} minHeight={320}>
              {panneau(t("dashboard.panneaux.tendanceCommandes"), t("dashboard.panneaux.evolutionSixMois"),
                <CarteTendance titre="" data={tendanceCommandes} mode={mode} />)}
            </Col>
          </Grid>
        </>
      )}
    </Stack>
  );

  const productionVue = (
    <Stack spacing={1.25}>
      <AlerteSection
        message={erreursChargement.dossiers}
        onRetry={() => charger(true, ["dossiers"])}
        disabled={actualisation || sectionsEnChargement.dossiers}
      />
      <AlerteSection
        message={erreursChargement.ateliers}
        onRetry={() => charger(true, ["ateliers"])}
        disabled={actualisation || sectionsEnChargement.ateliers}
      />
      {(!erreursChargement.dossiers || !erreursChargement.ateliers) && (
        <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
          {!erreursChargement.dossiers && (
            <>
              <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
                {indicateur(t("dashboard.indicateurs.enProduction"), dossiersEnCours.length,
                  t("dashboard.sousTitres.surDossiers", { n: dossiers.length }),
                  palette.warning, <PrecisionManufacturingIcon fontSize="small" />)}
              </Col>
              <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
                {indicateur(t("dashboard.indicateurs.dossiersTotaux"), dossiers.length,
                  t("dashboard.sousTitres.dossiersEnregistrees"),
                  palette.primary, <AssignmentIcon fontSize="small" />)}
              </Col>
            </>
          )}
          {!erreursChargement.ateliers && (
            <Col size={{ xs: 12, sm: 12, md: 4 }} minHeight={150}>
              {indicateur(t("dashboard.indicateurs.ateliers"), ateliers.length,
                t("dashboard.sousTitres.ateliersSuivis"),
                palette.violet, <PrecisionManufacturingIcon fontSize="small" />)}
            </Col>
          )}
        </Grid>
      )}
      <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
        {!erreursChargement.dossiers && (
          <Col size={{ xs: 12, md: 4 }} minHeight={320}>
            {panneau(t("dashboard.panneaux.statuts"), t("dashboard.panneaux.dossiersFabrication"),
              <CarteDonutLegende titre={t("dashboard.donutTitres.dossiersParStatut")} segments={statutProductionSegments} />)}
          </Col>
        )}
        {!erreursChargement.dossiers && !erreursChargement.ateliers && (
          <Col size={{ xs: 12, md: 8 }} minHeight={320}>
            {panneau(t("dashboard.panneaux.chargeAtelier"), t("dashboard.panneaux.enCoursVsCapacite"),
              <CarteComparaisonBarres titre="" groupes={ateliersComparaison} />)}
          </Col>
        )}
        <Col size={{ xs: 12 }} minHeight={180}>
          {panneau(t("dashboard.panneaux.pilotage"), t("dashboard.panneaux.accesDirect"),
            <Stack spacing={1.2} sx={{ width: "100%", alignItems: "center", textAlign: "center" }}>
              <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
                {t("dashboard.textes.suivezDossiers")}
              </Typography>
              <Button variant="contained" endIcon={<ArrowForwardIcon />} onClick={() => navigate("/dossiers")} sx={{ borderRadius: 2 }}>
                {t("dashboard.acces.ouvrirProduction")}
              </Button>
            </Stack>)}
        </Col>
      </Grid>
    </Stack>
  );

  const stockVue = (
    <Stack spacing={1.25}>
      <AlerteSection
        message={erreursChargement.articles}
        onRetry={() => charger(true, ["articles"])}
        disabled={actualisation || sectionsEnChargement.articles}
      />
      {!erreursChargement.articles && (
        <>
          <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
            <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
              {indicateur(t("dashboard.indicateurs.articlesEnAlerte"), articlesEnAlerte.length,
                t("dashboard.sousTitres.articles", { n: articles.length }),
                articlesEnAlerte.length ? palette.error : palette.success,
                <WarningAmberIcon fontSize="small" />)}
            </Col>
            <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
              {indicateur(t("dashboard.indicateurs.articlesSuivis"), articles.length,
                t("dashboard.sousTitres.articlesEnStock"),
                palette.primary, <Inventory2Icon fontSize="small" />)}
            </Col>
            <Col size={{ xs: 12, sm: 12, md: 4 }} minHeight={150}>
              {indicateur(t("dashboard.indicateurs.auDessusSeuil"), Math.max(0, articles.length - articlesEnAlerte.length),
                t("dashboard.sousTitres.niveauStockNormal"), palette.success, <AssessmentIcon fontSize="small" />)}
            </Col>
          </Grid>
          <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
            <Col size={{ xs: 12, md: 8 }} minHeight={320}>
              {panneau(t("dashboard.panneaux.niveauxStock"), t("dashboard.panneaux.articlesCritiques"),
                <CarteProgressionListe titre="" lignes={articlesProgression} />)}
            </Col>
            <Col size={{ xs: 12, md: 4 }} minHeight={320}>
              {panneau(t("dashboard.panneaux.alerteOperationnelle"), t("dashboard.panneaux.decisionRapide"),
                <Stack spacing={1.2} sx={{ width: "100%", alignItems: "center", textAlign: "center" }}>
                  <Typography variant="body2" sx={{ fontSize: 13 }}>
                    {articlesEnAlerte.length
                      ? t("dashboard.textes.alerteStock", { n: articlesEnAlerte.length })
                      : t("dashboard.textes.aucuneAlerteStock")}
                  </Typography>
                  <Button
                    variant={articlesEnAlerte.length ? "contained" : "outlined"}
                    endIcon={<ArrowForwardIcon />}
                    onClick={() => navigate("/stock")}
                    sx={{ borderRadius: 2 }}
                  >
                    {t("dashboard.acces.ouvrirStock")}
                  </Button>
                </Stack>)}
            </Col>
          </Grid>
        </>
      )}
    </Stack>
  );

  const rentabiliteVue = (
    <Stack spacing={1.25}>
      <AlerteSection
        message={erreursChargement.rentabilite}
        onRetry={() => charger(true, ["rentabilite"])}
        disabled={actualisation || sectionsEnChargement.rentabilite}
      />
      {peutCatalogue && (
        <AlerteSection
          message={erreursChargement.catalogue}
          onRetry={() => charger(true, ["catalogue"])}
          disabled={actualisation || sectionsEnChargement.catalogue}
        />
      )}
      {rentabiliteDisponible && (
        <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
          <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
            {indicateur(t("dashboard.indicateurs.margeMoyenne"),
              `${rentabilite.marge_moyenne_pourcentage}%`,
              t("dashboard.sousTitres.controles", { n: rentabilite.nombre_controles }),
              palette.primary, <TrendingUpIcon fontSize="small" />)}
          </Col>
          <Col size={{ xs: 12, sm: 6, md: 4 }} minHeight={150}>
            {indicateur(t("dashboard.indicateurs.ecartsSignificatifs"),
              rentabilite.nombre_ecarts_significatifs,
              t("dashboard.sousTitres.surFiches", { n: rentabilite.nombre_controles }),
              rentabilite.nombre_ecarts_significatifs ? palette.error : palette.success,
              <WarningAmberIcon fontSize="small" />)}
          </Col>
          <Col size={{ xs: 12, md: 4 }} minHeight={150}>
            {indicateur(t("dashboard.indicateurs.controlesRealises"), rentabilite.nombre_controles,
              t("dashboard.sousTitres.fichesAnalysees"), palette.violet, <AssessmentIcon fontSize="small" />)}
          </Col>
        </Grid>
      )}
      <Grid container spacing={1.25} sx={{ alignItems: "stretch" }}>
        {rentabiliteDisponible && (
          <Col size={{ xs: 12, md: catalogueDisponible ? 4 : 12 }} minHeight={320}>
            {panneau(t("dashboard.panneaux.resultatsControle"), t("dashboard.panneaux.repartitionMarges"),
              <CarteDonutLegende titre={t("dashboard.donutTitres.resultats")} segments={rentabiliteSegments} />)}
          </Col>
        )}
        {catalogueDisponible && (
          <Col size={{ xs: 12, md: rentabiliteDisponible ? 8 : 12 }} minHeight={320}>
            {panneau(t("dashboard.panneaux.composantsReviser"), t("dashboard.panneaux.rg37"),
              <CarteEscalier titre="" sousTitre="" data={composantsEscalier} />)}
          </Col>
        )}
        <Col size={{ xs: 12 }} minHeight={180}>
          {panneau(t("dashboard.panneaux.pilotageRentabilite"), t("dashboard.panneaux.actions"),
            <Stack spacing={1.2} sx={{ width: "100%", alignItems: "center", textAlign: "center" }}>
              <Typography variant="body2" color="text.secondary" sx={{ fontSize: 13 }}>
                {t("dashboard.textes.consultezControles")}
              </Typography>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={1.2}>
                <Button variant="contained" endIcon={<ArrowForwardIcon />} onClick={() => navigate("/rentabilite")} sx={{ borderRadius: 2 }}>
                  {t("dashboard.acces.ouvrirRentabilite")}
                </Button>
                {peutCatalogue && (
                  <Button variant="outlined" onClick={() => navigate("/catalogue")} sx={{ borderRadius: 2 }}>
                    {t("dashboard.acces.reviserCatalogue")}
                  </Button>
                )}
              </Stack>
            </Stack>)}
        </Col>
      </Grid>
    </Stack>
  );

  const vues = {
    synthese: resumeContenu,
    commandes: commandesVue,
    production: productionVue,
    stock: stockVue,
    rentabilite: rentabiliteVue,
  };

  if (chargement) {
    return (
      <Box sx={{ minHeight: "calc(100vh - 112px)", display: "grid", placeItems: "center", py: 4 }}>
        <Stack spacing={1.25} sx={{ alignItems: "center" }}>
          <CircularProgress size={34} />
          <Typography variant="body2" color="text.secondary">
            {t("dashboard.chargement")}
          </Typography>
        </Stack>
      </Box>
    );
  }

  return (
    <Box sx={{
      width: "100%", minHeight: "calc(100vh - 112px)",
      height: "auto", overflow: "visible", pb: 2,
    }}>
      <Card sx={{
        ...CARD_BASE, borderRadius: 1.75, mb: 1.15,
        boxShadow: "0 1px 5px rgba(15,35,60,.06)",
        animation: `${fadeUp} 0.35s ease-out both`,
      }}>
        <CardContent sx={{ p: "10px 14px !important", "&:last-child": { pb: "10px !important" } }}>
          <Box sx={{
            display: "flex", alignItems: "center",
            justifyContent: "space-between", width: "100%", gap: 2,
          }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.2, minWidth: 0 }}>
              <Box sx={{
                width: 38, height: 38, borderRadius: 1.75,
                display: "grid", placeItems: "center",
                bgcolor: alpha(palette.primary, 0.12), color: palette.primary,
                flexShrink: 0, "& .MuiSvgIcon-root": { fontSize: 22 },
              }}>
                <DashboardIcon />
              </Box>
              <Box sx={{ minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800, fontSize: 16, lineHeight: 1.15 }}>
                  {t("dashboard.titre")}
                 </Typography>
                <Typography sx={{ fontSize: 12, color: "text.secondary" }} noWrap>
                  {t("dashboard.sousTitre", { role: roleLibelle })}
                </Typography>
              </Box>
            </Box>

            <Box sx={{
              display: "flex", alignItems: "center", gap: 1,
              marginLeft: "auto", flexShrink: 0,
            }}>
              {derniereMiseAJour && (
                <Typography variant="caption" color="text.disabled" sx={{ whiteSpace: "nowrap" }}>
                   {t("dashboard.misAJour", { heure: derniereMiseAJour.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) })}
                </Typography>
              )}
              <TooltipMui title={t("dashboard.actualiser")}>
                <span>
                  <IconButton
                    size="small"
                    aria-label={t("dashboard.actualiser")}
                    onClick={() => charger(true)}
                    disabled={actualisation}
                  >
                    {actualisation ? <CircularProgress size={17} /> : <RefreshIcon fontSize="small" />}
                  </IconButton>
                </span>
              </TooltipMui>
              <BoutonExport
                libelle={t("dashboard.exporter")}
                compact
                surPdf={exporterTableauBord}
                surExcel={exporterTableauBord}
              />
            </Box>
          </Box>

          {actualisation && (
            <LinearProgress
              aria-label={t("dashboard.actualiser")}
              sx={{ mt: 1.2, height: 3, borderRadius: 2 }}
            />
          )}

          {aUneErreur && (
            <Alert
              severity="error"
              sx={{ mt: 1.2, py: 0 }}
              action={
                <Button color="inherit" size="small" onClick={() => charger(true)} disabled={actualisation}>
                  {t("commun.reessayer")}
                </Button>
              }
            >
              {t("dashboard.chargementErreur")}
            </Alert>
          )}

          <Tabs
            value={ongletActif}
            onChange={(_, v) => setOnglet(v)}
            variant="scrollable"
            allowScrollButtonsMobile
            sx={{
              mt: 0.8, minHeight: 38,
              "& .MuiTab-root": {
                minHeight: 38, py: 0.5, textTransform: "none",
                fontWeight: 700, fontSize: 12.5,
              },
            }}
          >
            {ongletsDisponibles.map(([id, label, icon]) => (
              <Tab key={id} value={id} icon={icon} iconPosition="start" label={label} />
            ))}
          </Tabs>
        </CardContent>
      </Card>

      <Box sx={{ width: "100%", height: "auto", minHeight: 0, overflow: "visible" }}>
        {vues[ongletActif]}
      </Box>
    </Box>
  );
}