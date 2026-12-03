import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, IconButton,
  LinearProgress, MenuItem, Paper, Stack, TextField, Tooltip, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import CategoryIcon from "@mui/icons-material/Category";
import HistoryIcon from "@mui/icons-material/History";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import { alpha } from "@mui/material/styles";
import { useSelector } from "react-redux";

import {
  creerComposant, creerFamille, creerLigneMatiere, creerLigneOperation,
  creerPosteDeCharge, creerProduit, listerFamilles, listerOperationsDisponibles,
  listerPostesDeCharge, listerProduits, modifierPosteDeCharge, modifierProduit,
  recupererProduit, supprimerComposant, supprimerFamille, supprimerLigneMatiere,
  supprimerLigneOperation, supprimerProduit,
} from "../api/catalogueApi";
import { listerArticles } from "../api/commandesApi";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import ConfirmDialog from "../components/common/ConfirmDialog";
import HistoriqueValeursDialog from "../components/common/HistoriqueValeursDialog";
import { useNotifier } from "../components/common/Notifier";
import BoutonExport from "../components/common/BoutonExport";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDate, formaterNombre } from "../i18n/formatters";
import { estAdmin as roleEstAdmin } from "../utils/permissions";
import { erreursParChamp, messageErreurApi } from "../utils/erreursApi";
import { valeursOperationDepuisCatalogue } from "../utils/catalogue";

// Libellés français de référence du catalogue : ils ne servent plus que de
// repli quand un code n'est pas encore traduit dans le dictionnaire (tRef).

const LIBELLES_FAMILLE = {
  FEUILLE_VOLANTE: "Feuille volante",
  BROCHURE: "Brochure",
  MAGAZINE_LIVRE: "Magazine / Livre / Agenda",
  CARNET_REGISTRE: "Carnet de factures / Registre",
};

const LIBELLES_TYPE_POSTE = {
  MACHINE: "Machine (amortissement + électricité)",
  MANUEL: "Manuel (main-d'œuvre directe)",
};

const LIBELLES_TYPE_CHARGE = {
  FIXE: "Fixe",
  VARIABLE: "Variable",
};

function normaliser(d) {
  return Array.isArray(d) ? d : d?.results || [];
}

function AlerteSection({ message, onRetry, disabled = false }) {
  const { t } = useLangue();
  if (!message) return null;
  return (
    <Alert
      severity="error"
      sx={{ my: 1.5 }}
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

export default function CataloguePage() {
  const { afficherSucces } = useNotifier();
  const { t, tRef, locale } = useLangue();
  const traductionRef = useRef(t);
  useEffect(() => {
    traductionRef.current = t;
  }, [t]);
  const { utilisateur } = useSelector((state) => state.auth);
  // Les écritures du catalogue sont réservées à l'Administrateur (vue
  // LectureOuAdminMixin). L'historique, lui, se consulte quel que soit le
  // rôle authentifié : la consultation n'est jamais masquée.
  const estAdmin = roleEstAdmin(utilisateur);
  const [chargement, setChargement] = useState(true);
  const [actualisation, setActualisation] = useState(false);
  const [erreur, setErreur] = useState("");
  const [erreursChargement, setErreursChargement] = useState({
    familles: "", produits: "", articles: "", postes: "", operations: "",
  });
  const [familles, setFamilles] = useState([]);
  const [produits, setProduits] = useState([]);
  const [articles, setArticles] = useState([]);
  const [postesDeCharge, setPostesDeCharge] = useState([]);
  const [operationsDisponibles, setOperationsDisponibles] = useState([]);

  const [produitSelectionne, setProduitSelectionne] = useState(null);
  const [produitDemandeId, setProduitDemandeId] = useState(null);
  const [chargementDetail, setChargementDetail] = useState(false);
  const [erreurDetail, setErreurDetail] = useState("");

  const [dialogueFamille, setDialogueFamille] = useState(false);
  const [nouvelleFamille, setNouvelleFamille] = useState({ nom: "FEUILLE_VOLANTE" });
  const [erreurFamille, setErreurFamille] = useState("");
  const [erreursFamille, setErreursFamille] = useState({});
  const [dialogueProduit, setDialogueProduit] = useState(false);
  const [nouveauProduit, setNouveauProduit] = useState({
    famille: "", nom: "", reference: "", marge_min: "", marge_max: "",
  });
  const [erreurCreationProduit, setErreurCreationProduit] = useState("");
  const [erreursCreationProduit, setErreursCreationProduit] = useState({});
  // P3 : `modifierProduit` n'était appelé nulle part. La fiche du produit
  // (nom, référence, description, fourchette de marge RG36, caractère actif)
  // ne pouvait qu'être créée puis supprimée : une coquille dans un nom ou une
  // marge mal réglée obligeait à détruire le produit et son historique de
  // devis. L'écriture reste réservée à l'Administrateur (vue catalogue).
  const [produitEnEdition, setProduitEnEdition] = useState(null);
  // Erreur propre au dialogue : l'Alerte de la page est hors champ de vision
  // quand le dialogue est ouvert, et un refus RG36 doit rester visible.
  const [erreurEditionProduit, setErreurEditionProduit] = useState("");
  const [erreursEditionProduit, setErreursEditionProduit] = useState({});
  const [dialoguePoste, setDialoguePoste] = useState(false);
  const [nouveauPoste, setNouveauPoste] = useState({
    nom: "", type_poste: "MACHINE", cout_horaire: "",
  });
  const [erreurCreationPoste, setErreurCreationPoste] = useState("");
  const [erreursCreationPoste, setErreursCreationPoste] = useState({});
  // Module 3 : le coût horaire d'un poste n'avait aucune interface de
  // correction (seule la création existait) alors qu'il entre dans le calcul
  // du prix de revient (RG27). L'édition est ici, la consultation de
  // l'historique reste ouverte à tous.
  const [posteEnEdition, setPosteEnEdition] = useState(null);
  const [erreurEditionPoste, setErreurEditionPoste] = useState("");
  const [erreursEditionPoste, setErreursEditionPoste] = useState({});
  const [historique, setHistorique] = useState(null);

  const [nouveauComposant, setNouveauComposant] = useState({ ordre: "", designation: "" });
  const [erreursComposant, setErreursComposant] = useState({});
  const [nouvelleLigneMatiere, setNouvelleLigneMatiere] = useState({});
  const [erreursMatiere, setErreursMatiere] = useState({});
  const [nouvelleLigneOperation, setNouvelleLigneOperation] = useState({});
  const [erreursOperation, setErreursOperation] = useState({});
  const [confirmationSuppression, setConfirmationSuppression] = useState(null);
  const [erreurSuppression, setErreurSuppression] = useState("");

  const [mutations, setMutations] = useState({});
  const requeteChargementRef = useRef(0);
  const requeteProduitRef = useRef(0);
  const chargementEnCoursRef = useRef(false);
  const catalogueChargeRef = useRef(false);
  const mutationsRef = useRef(new Set());

  const charger = useCallback(async ({ initial = false } = {}) => {
    if (chargementEnCoursRef.current) return;
    const generation = ++requeteChargementRef.current;
    chargementEnCoursRef.current = true;
    if (!initial && catalogueChargeRef.current) setActualisation(true);
    else setChargement(true);
    setErreursChargement({ familles: "", produits: "", articles: "", postes: "", operations: "" });

    try {
      const resultats = await Promise.allSettled([
        listerFamilles(),
        listerProduits(),
        ...(estAdmin ? [listerArticles()] : [Promise.resolve([])]),
        listerPostesDeCharge(),
        listerOperationsDisponibles(),
      ]);
      if (generation !== requeteChargementRef.current) return;

      const [f, p, a, postes, operations] = resultats;
      if (f.status === "fulfilled") setFamilles(normaliser(f.value));
      if (p.status === "fulfilled") setProduits(normaliser(p.value));
      if (a.status === "fulfilled") setArticles(normaliser(a.value));
      else if (!estAdmin) setArticles([]);
      if (postes.status === "fulfilled") setPostesDeCharge(normaliser(postes.value));
      if (operations.status === "fulfilled") setOperationsDisponibles(normaliser(operations.value));
      else setOperationsDisponibles([]);

      const messageSection = (resultat, cle) => resultat.status === "rejected"
        ? messageErreurApi(resultat.reason, traductionRef.current, { repli: traductionRef.current(cle) })
        : "";
      setErreursChargement({
        familles: messageSection(f, "catalogue.erreurChargement"),
        produits: messageSection(p, "catalogue.erreurChargement"),
        articles: messageSection(a, "catalogue.erreurChargementArticles"),
        postes: messageSection(postes, "catalogue.erreurChargement"),
        operations: messageSection(operations, "catalogue.erreurChargementOperations"),
      });
      catalogueChargeRef.current = true;
    } finally {
      if (generation === requeteChargementRef.current) {
        chargementEnCoursRef.current = false;
        setChargement(false);
        setActualisation(false);
      }
    }
  }, [estAdmin]);

  useEffect(() => {
    charger({ initial: true });
    return () => {
      requeteChargementRef.current += 1;
      requeteProduitRef.current += 1;
      chargementEnCoursRef.current = false;
    };
  }, [charger]);

  const executerMutation = async (cle, action) => {
    if (!estAdmin || mutationsRef.current.has(cle)) return false;
    mutationsRef.current.add(cle);
    setMutations((precedent) => ({ ...precedent, [cle]: true }));
    try {
      await action();
      return true;
    } finally {
      mutationsRef.current.delete(cle);
      setMutations((precedent) => ({ ...precedent, [cle]: false }));
    }
  };

  const ouvrirProduit = async (id) => {
    if (!id) return;
    const generation = ++requeteProduitRef.current;
    setProduitDemandeId(id);
    setProduitSelectionne(null);
    setErreurDetail("");
    setChargementDetail(true);
    try {
      const detail = await recupererProduit(id);
      if (generation === requeteProduitRef.current) setProduitSelectionne(detail);
    } catch (err) {
      if (generation === requeteProduitRef.current) {
        setErreurDetail(messageErreurApi(err, t, { repli: t("catalogue.erreurChargementProduit") }));
      }
    } finally {
      if (generation === requeteProduitRef.current) setChargementDetail(false);
    }
  };

  const ouvrirEditionProduit = (produit) => {
    if (!estAdmin) return;
    setErreurEditionProduit("");
    setErreursEditionProduit({});
    setProduitEnEdition({
      id: produit.id,
      nom: produit.nom || "",
      reference: produit.reference || "",
      description: produit.description || "",
      marge_min: produit.marge_min == null ? "" : String(produit.marge_min),
      marge_max: produit.marge_max == null ? "" : String(produit.marge_max),
      actif: produit.actif !== false,
    });
  };

  const gererModificationProduit = async () => {
    if (!estAdmin || !produitEnEdition) return;
    setErreurEditionProduit("");
    setErreursEditionProduit({});
    await executerMutation("modificationProduit", async () => {
      try {
        // La famille est volontairement absente : `famille` détermine le mode de
        // calcul des coûts (RG25) et le serializer la laisse modifiable, mais
        // changer de famille sans revoir les composants rendrait la nomenclature
        // incohérente. L'Administrateur crée donc un nouveau produit.
        const donnees = {
          nom: produitEnEdition.nom.trim(),
          reference: produitEnEdition.reference.trim(),
          description: produitEnEdition.description.trim(),
          actif: produitEnEdition.actif,
        };
        // Un champ vide signifie « ne pas modifier » : les valeurs par défaut
        // du backend (10 et 30 %) ne doivent pas être écrasées par null.
        if (produitEnEdition.marge_min !== "") donnees.marge_min = produitEnEdition.marge_min;
        if (produitEnEdition.marge_max !== "") donnees.marge_max = produitEnEdition.marge_max;
        const maj = await modifierProduit(produitEnEdition.id, donnees);
        afficherSucces(t("catalogue.produitModifie", { nom: maj.nom }));
        setProduitEnEdition(null);
        await rafraichirProduitOuvert();
      } catch (err) {
        setErreursEditionProduit(erreursParChamp(err));
        setErreurEditionProduit(messageErreurApi(err, t, {
          repli: t("catalogue.erreurProduitModifie"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  const rafraichirProduitOuvert = async () => {
    const id = produitSelectionne?.id;
    await Promise.all([id ? ouvrirProduit(id) : Promise.resolve(), charger()]);
  };

  const ouvrirCreationFamille = () => {
    if (!estAdmin) return;
    setErreurFamille("");
    setErreursFamille({});
    setDialogueFamille(true);
  };

  const gererCreationFamille = async () => {
    if (!estAdmin) return;
    setErreurFamille("");
    setErreursFamille({});
    await executerMutation("creationFamille", async () => {
      try {
        await creerFamille(nouvelleFamille);
        afficherSucces(t("catalogue.familleCreee"));
        setDialogueFamille(false);
        setNouvelleFamille({ nom: "FEUILLE_VOLANTE" });
        await charger();
      } catch (err) {
        setErreursFamille(erreursParChamp(err));
        setErreurFamille(messageErreurApi(err, t, {
          repli: t("catalogue.erreurFamilleCreee"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  const ouvrirCreationProduit = () => {
    if (!estAdmin) return;
    setErreurCreationProduit("");
    setErreursCreationProduit({});
    setDialogueProduit(true);
  };

  const gererCreationProduit = async () => {
    if (!estAdmin) return;
    setErreurCreationProduit("");
    setErreursCreationProduit({});
    await executerMutation("creationProduit", async () => {
      try {
        const donnees = {
          famille: nouveauProduit.famille,
          nom: nouveauProduit.nom.trim(),
          reference: nouveauProduit.reference.trim(),
        };
        if (nouveauProduit.marge_min !== "") donnees.marge_min = nouveauProduit.marge_min;
        if (nouveauProduit.marge_max !== "") donnees.marge_max = nouveauProduit.marge_max;
        const cree = await creerProduit(donnees);
        afficherSucces(t("catalogue.produitCree", { nom: cree.nom }));
        setDialogueProduit(false);
        setNouveauProduit({ famille: "", nom: "", reference: "", marge_min: "", marge_max: "" });
        await charger();
        await ouvrirProduit(cree.id);
      } catch (err) {
        setErreursCreationProduit(erreursParChamp(err));
        setErreurCreationProduit(messageErreurApi(err, t, {
          repli: t("catalogue.erreurProduitCree"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  const ouvrirCreationPoste = () => {
    if (!estAdmin) return;
    setErreurCreationPoste("");
    setErreursCreationPoste({});
    setDialoguePoste(true);
  };

  const gererCreationPoste = async () => {
    if (!estAdmin) return;
    setErreurCreationPoste("");
    setErreursCreationPoste({});
    await executerMutation("creationPoste", async () => {
      try {
        await creerPosteDeCharge({
          ...nouveauPoste,
          nom: nouveauPoste.nom.trim(),
        });
        afficherSucces(t("catalogue.posteCree"));
        setDialoguePoste(false);
        setNouveauPoste({ nom: "", type_poste: "MACHINE", cout_horaire: "" });
        await charger();
      } catch (err) {
        setErreursCreationPoste(erreursParChamp(err));
        setErreurCreationPoste(messageErreurApi(err, t, {
          repli: t("catalogue.erreurPosteCree"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  const ouvrirEditionPoste = (poste) => {
    if (!estAdmin) return;
    setErreurEditionPoste("");
    setErreursEditionPoste({});
    setPosteEnEdition({
      id: poste.id,
      nom: poste.nom || "",
      type_poste: poste.type_poste || "MACHINE",
      cout_horaire: poste.cout_horaire == null ? "" : String(poste.cout_horaire),
      justification: "",
    });
  };

  const gererModificationPoste = async () => {
    if (!estAdmin || !posteEnEdition) return;
    setErreurEditionPoste("");
    setErreursEditionPoste({});
    await executerMutation("modificationPoste", async () => {
      try {
        // Seul le coût horaire est envoyé : le nom et le type du poste
        // n'entrent pas dans l'historique des coûts, et une coquille se
        // corrige sans risque sur les nomenclatures déjà utilisées.
        await modifierPosteDeCharge(posteEnEdition.id, {
          cout_horaire: posteEnEdition.cout_horaire,
          justification: posteEnEdition.justification.trim(),
        });
        afficherSucces(t("catalogue.posteModifie", { nom: posteEnEdition.nom }));
        setPosteEnEdition(null);
        await charger();
      } catch (err) {
        setErreursEditionPoste(erreursParChamp(err));
        setErreurEditionPoste(messageErreurApi(err, t, {
          repli: t("catalogue.erreurPosteModifie"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  // Ouverture de l'historique : le dialogue recharge lui-même les entrées.
  const voirHistorique = (cibles, cibleId, objetNom, valeursCourantes) =>
    setHistorique({ cibles, cibleId, objetNom, valeursCourantes });

  const gererAjoutComposant = async () => {
    if (!estAdmin || !produitSelectionne?.id) return;
    setErreur("");
    setErreursComposant({});
    await executerMutation("composant", async () => {
      try {
        await creerComposant({
          produit: produitSelectionne.id,
          ordre: Number(nouveauComposant.ordre),
          designation: nouveauComposant.designation.trim(),
        });
        afficherSucces(t("catalogue.composantAjoute"));
        setNouveauComposant({ ordre: "", designation: "" });
        await rafraichirProduitOuvert();
      } catch (err) {
        setErreursComposant(erreursParChamp(err));
        setErreur(messageErreurApi(err, t, {
          repli: t("catalogue.erreurComposantAjout"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  const gererAjoutLigneMatiere = async (composantId) => {
    const valeurs = nouvelleLigneMatiere[composantId] || {};
    if (!estAdmin || !valeurs.article || !valeurs.quantite_unitaire) return;
    setErreur("");
    setErreursMatiere((precedent) => ({ ...precedent, [composantId]: {} }));
    await executerMutation("matiere", async () => {
      try {
        await creerLigneMatiere({
          composant: composantId,
          article: valeurs.article,
          quantite_unitaire: valeurs.quantite_unitaire,
          type_charge: valeurs.type_charge || "VARIABLE",
          formule_calcul: valeurs.formule_calcul || "",
        });
        afficherSucces(t("catalogue.matiereAjoutee"));
        setNouvelleLigneMatiere((s) => ({ ...s, [composantId]: {} }));
        await rafraichirProduitOuvert();
      } catch (err) {
        setErreursMatiere((precedent) => ({ ...precedent, [composantId]: erreursParChamp(err) }));
        setErreur(messageErreurApi(err, t, {
          repli: t("catalogue.erreurMatiereAjout"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  const choisirOperation = (composantId, libelle) => {
    const operation = valeursOperationDepuisCatalogue(operationsDisponibles, libelle);
    setNouvelleLigneOperation((s) => ({
      ...s,
      [composantId]: {
        ...s[composantId],
        libelle,
        // Préremplissage depuis la ligne de catalogue la plus récente :
        // l'administrateur part d'une opération réelle, sans libellé inventé.
        poste: operation?.poste ?? "",
        temps_unitaire: operation?.temps_unitaire ?? "",
        type_charge: operation?.type_charge ?? s[composantId]?.type_charge ?? "VARIABLE",
      },
    }));
  };

  const gererAjoutLigneOperation = async (composantId) => {
    const valeurs = nouvelleLigneOperation[composantId] || {};
    if (!estAdmin || !valeurs.poste || !valeurs.libelle || !valeurs.temps_unitaire) return;
    setErreur("");
    setErreursOperation((precedent) => ({ ...precedent, [composantId]: {} }));
    await executerMutation("operation", async () => {
      try {
        await creerLigneOperation({
          composant: composantId,
          poste: valeurs.poste,
          libelle: valeurs.libelle.trim(),
          temps_unitaire: valeurs.temps_unitaire,
          type_charge: valeurs.type_charge || "VARIABLE",
          formule_calcul: valeurs.formule_calcul || "",
        });
        afficherSucces(t("catalogue.operationAjoutee"));
        setNouvelleLigneOperation((s) => ({ ...s, [composantId]: {} }));
        await rafraichirProduitOuvert();
      } catch (err) {
        setErreursOperation((precedent) => ({ ...precedent, [composantId]: erreursParChamp(err) }));
        setErreur(messageErreurApi(err, t, {
          repli: t("catalogue.erreurOperationAjout"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  const demanderSuppression = (type, id, nom) => {
    if (!estAdmin) return;
    setErreurSuppression("");
    setConfirmationSuppression({ type, id, nom });
  };

  const confirmerSuppression = async () => {
    const cible = confirmationSuppression;
    if (!estAdmin || !cible) return;
    setErreurSuppression("");
    await executerMutation("suppression", async () => {
      try {
        let messageSucces = "";
        switch (cible.type) {
          case "famille":
            await supprimerFamille(cible.id);
            messageSucces = t("catalogue.familleSupprimee");
            break;
          case "produit":
            await supprimerProduit(cible.id);
            setProduitSelectionne(null);
            messageSucces = t("catalogue.produitSupprime");
            break;
          case "composant":
            await supprimerComposant(cible.id);
            messageSucces = t("catalogue.composantSupprime");
            break;
          case "ligneMatiere":
            await supprimerLigneMatiere(cible.id);
            messageSucces = t("catalogue.matiereSupprimee");
            break;
          case "ligneOperation":
            await supprimerLigneOperation(cible.id);
            messageSucces = t("catalogue.operationSupprimee");
            break;
          default:
            return;
        }
        afficherSucces(messageSucces);
        if (cible.type === "famille" || cible.type === "produit") await charger();
        else await rafraichirProduitOuvert();
        setConfirmationSuppression(null);
      } catch (err) {
        setErreurSuppression(messageErreurApi(err, t, {
          repli: t("catalogue.erreurSuppression"),
          inclurePremierChamp: true,
        }));
      }
    });
  };

  if (chargement) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, mt: 12 }}>
        <CircularProgress />
        <Typography variant="body2" color="text.secondary">{t("catalogue.chargement")}</Typography>
      </Box>
    );
  }

  return (
    <Box>
      <PageHeader
        icone={<CategoryIcon />}
        titre={t("catalogue.titre")}
        sousTitre={t("catalogue.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
        action={
          <BoutonExport
            surExcel={async () => {
              const e = await import("../utils/exportateur");
              await e.exporterExcel({
                fichier: `Catalogue_${Date.now()}.xlsx`,
                feuilles: [{
                  nom: t("catalogue.export.feuilleProduits"),
                  titre: t("catalogue.titre"),
                  meta: e.metaEdition(produits.length, t("catalogue.export.document"), t, locale),
                  colonnes: [
                    e.colonne(t("catalogue.export.colProduit"), "nom", "left"),
                    e.colonnePerso(t("catalogue.export.colFamille"), (p) => tRef("famillesCatalogue", p.famille_nom, LIBELLES_FAMILLE), "left"),
                    e.colonnePerso(t("catalogue.export.colComposants"), (p) => String(p.nombre_composants)),
                    e.colonnePerso(t("catalogue.export.colActif"), (p) => (p.actif ? t("commun.oui") : t("commun.non"))),
                  ],
                  lignes: produits,
                }],
              });
            }}
            libelle={t("commun.exporter")}
            taille="small"
          />
        }
      />

      {actualisation && <LinearProgress sx={{ mb: 1.5 }} aria-label={t("catalogue.chargement")} />}
      {erreur && (
        <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setErreur("")}>
          {erreur}
        </Alert>
      )}
      {estAdmin && (
        <AlerteSection
          message={erreursChargement.articles}
          onRetry={() => charger()}
          disabled={actualisation}
        />
      )}
      <Box>
        <Grid container spacing={2} sx={{ alignItems: "flex-start" }}>
          {/* ========== COLONNE GAUCHE ========== */}
          <Grid size={{ xs: 12, md: 4 }}>
            <Stack spacing={2}>
              <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
                <Stack
                  direction="row"
                  sx={{
                    px: 2,
                    py: 1.25,
                    bgcolor: "action.hover",
                    borderBottom: "1px solid",
                    borderColor: "divider",
                    width: "100%",
                    boxSizing: "border-box",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {t("catalogue.produits", { n: formaterNombre(produits.length, locale) })}
                  </Typography>
                  {estAdmin && (
                    <Button
                      size="small"
                      startIcon={<AddIcon fontSize="small" />}
                      onClick={ouvrirCreationProduit}
                      sx={{ flexShrink: 0, ml: "auto" }}
                    >
                      {t("catalogue.nouveau")}
                    </Button>
                  )}
                </Stack>
                <Box sx={{ maxHeight: 380, overflow: "auto" }}>
                  <AlerteSection
                    message={erreursChargement.produits}
                    onRetry={() => charger()}
                    disabled={actualisation}
                  />
                  {produits.length === 0 && !erreursChargement.produits ? (
                    <Typography variant="body2" color="text.disabled" sx={{ p: 2.5, textAlign: "center" }}>
                      {t("catalogue.aucunProduit")}
                    </Typography>
                  ) : (
                    produits.map((p) => (
                      <Box
                        component="button"
                        type="button"
                        key={p.id}
                        onClick={() => ouvrirProduit(p.id)}
                        aria-pressed={produitSelectionne?.id === p.id}
                        sx={{
                          px: 2, py: 1.35, cursor: "pointer", width: "100%",
                          appearance: "none", textAlign: "left", font: "inherit", color: "inherit",
                          border: 0, borderRadius: 0,
                          borderBottom: "1px solid", borderColor: "divider",
                          bgcolor: produitSelectionne?.id === p.id
                            ? (theme) => alpha(theme.palette.primary.main, 0.12)
                            : "transparent",
                          borderLeft: "3px solid",
                          borderLeftColor: produitSelectionne?.id === p.id ? "primary.main" : "transparent",
                          "&:hover": { bgcolor: "action.hover" },
                          "&:focus-visible": { outline: "2px solid", outlineColor: "primary.main", outlineOffset: -2 },
                        }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{p.nom}</Typography>
                        <Typography variant="caption" color="text.secondary" display="block">
                          {tRef("famillesCatalogue", p.famille_nom, LIBELLES_FAMILLE)}
                        </Typography>
                        <Stack direction="row" spacing={1} sx={{ mt: 0.25, alignItems: "center" }}>
                          <Typography variant="caption" color="text.disabled">
                            {t("catalogue.composantsCount", { n: p.nombre_composants, s: p.nombre_composants > 1 ? "s" : "" })}
                          </Typography>
                          {!p.actif && (
                            <Chip label={t("catalogue.inactif")} size="small" variant="outlined" sx={{ height: 18, fontSize: 10 }} />
                          )}
                        </Stack>
                      </Box>
                    ))
                  )}
                </Box>
              </Paper>

              <Paper
                variant="outlined"
                sx={{
                  borderRadius: 2,
                  p: 2,
                  overflow: "hidden",
                  width: "100%",
                  boxSizing: "border-box",
                }}
              >
                <Stack
                  direction="row"
                  sx={{ mb: 1.5, width: "100%", justifyContent: "space-between", alignItems: "center" }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {t("catalogue.familles")}
                  </Typography>
                  {estAdmin && (
                    <Button
                      size="small"
                      startIcon={<AddIcon fontSize="small" />}
                      onClick={ouvrirCreationFamille}
                      sx={{ flexShrink: 0, ml: "auto" }}
                    >
                      {t("catalogue.ajouter")}
                    </Button>
                  )}
                </Stack>

                <AlerteSection
                  message={erreursChargement.familles}
                  onRetry={() => charger()}
                  disabled={actualisation}
                />

                {/* Les chips restent DANS le cadre */}
                <Box
                  sx={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 1,
                    width: "100%",
                    maxWidth: "100%",
                    overflow: "hidden",
                    boxSizing: "border-box",
                  }}
                >
                  {familles.length === 0 && !erreursChargement.familles ? (
                    <Typography variant="caption" color="text.disabled">
                      {t("catalogue.aucuneFamille")}
                    </Typography>
                  ) : (
                    familles.map((f) => (
                      <Chip
                        key={f.id}
                        label={tRef("famillesCatalogue", f.nom, LIBELLES_FAMILLE)}
                        size="small"
                        variant="outlined"
                        onDelete={estAdmin ? () =>
                          demanderSuppression("famille", f.id, tRef("famillesCatalogue", f.nom, LIBELLES_FAMILLE))
                        : undefined}
                        sx={{ maxWidth: "100%" }}
                      />
                    ))
                  )}
                </Box>
              </Paper>

              {/* Postes de charge : coût horaire suivable (module 3, RG31) */}
              <Paper
                variant="outlined"
                sx={{
                  borderRadius: 2,
                  p: 2,
                  overflow: "hidden",
                  width: "100%",
                  boxSizing: "border-box",
                }}
              >
                <Stack
                  direction="row"
                  sx={{ mb: 1.25, width: "100%", justifyContent: "space-between", alignItems: "center" }}
                >
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    {t("catalogue.postesCharge", { n: formaterNombre(postesDeCharge.length, locale) })}
                  </Typography>
                  {estAdmin && (
                    <Button
                      size="small"
                      startIcon={<AddIcon fontSize="small" />}
                      onClick={ouvrirCreationPoste}
                      sx={{ flexShrink: 0, ml: "auto" }}
                    >
                      {t("catalogue.ajouter")}
                    </Button>
                  )}
                </Stack>

                <AlerteSection
                  message={erreursChargement.postes}
                  onRetry={() => charger()}
                  disabled={actualisation}
                />
                {postesDeCharge.length === 0 && !erreursChargement.postes ? (
                  <Typography variant="caption" color="text.disabled">
                    {t("catalogue.aucunPoste")}
                  </Typography>
                ) : (
                  <Box sx={{ maxHeight: 260, overflow: "auto" }}>
                    {postesDeCharge.map((poste) => (
                      <Stack
                        key={poste.id}
                        direction="row"
                        spacing={1}
                        sx={{
                          py: 0.9, borderBottom: "1px solid", borderColor: "divider",
                          width: "100%", boxSizing: "border-box", alignItems: "center",
                        }}
                      >
                        <Box sx={{ minWidth: 0, flex: 1 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>{poste.nom}</Typography>
                          <Typography variant="caption" color="text.secondary" display="block" noWrap>
                            {tRef("typesPoste", poste.type_poste, LIBELLES_TYPE_POSTE)}
                          </Typography>
                        </Box>
                        <Typography variant="caption" sx={{ fontWeight: 700, flexShrink: 0 }}>
                          {formaterNombre(poste.cout_horaire, locale)} Ar
                        </Typography>
                        <Tooltip title={t("catalogue.historiquePoste")}>
                          <IconButton
                            size="small"
                            aria-label={t("catalogue.historiquePoste")}
                            onClick={() => voirHistorique(
                              ["POSTE_COUT_HORAIRE"],
                              poste.id,
                              poste.nom,
                              [{ libelle: t("catalogue.labelCoutHoraire"), valeur: `${formaterNombre(poste.cout_horaire, locale)} Ar` }],
                            )}
                          >
                            <HistoryIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {estAdmin && (
                          <Tooltip title={t("catalogue.modifierPoste")}>
                            <IconButton
                              size="small"
                              aria-label={t("catalogue.modifierPoste")}
                              onClick={() => ouvrirEditionPoste(poste)}
                            >
                              <EditOutlinedIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Stack>
                    ))}
                  </Box>
                )}
              </Paper>
            </Stack>
          </Grid>

          {/* ========== COLONNE DROITE ========== */}
          <Grid size={{ xs: 12, md: 8 }}>
            {chargementDetail ? (
              <Box sx={{ display: "flex", justifyContent: "center", py: 10 }}>
                <CircularProgress aria-label={t("catalogue.chargement")} />
              </Box>
            ) : erreurDetail ? (
              <Paper variant="outlined" sx={{ borderRadius: 2, p: 3 }}>
                <AlerteSection
                  message={erreurDetail}
                  onRetry={() => ouvrirProduit(produitDemandeId)}
                />
              </Paper>
            ) : !produitSelectionne ? (
              <Paper variant="outlined" sx={{ borderRadius: 2, minHeight: 360, display: "flex", alignItems: "center", justifyContent: "center", p: 4 }}>
                <Typography color="text.secondary" sx={{ textAlign: "center" }}>
                  {t("catalogue.selectionProduit")}
                </Typography>
              </Paper>
            ) : (
              <Stack spacing={2}>
                <Paper variant="outlined" sx={{ borderRadius: 2, p: 2.5 }}>
                  <Stack
                    direction="row"
                    spacing={2}
                    sx={{ width: "100%", justifyContent: "space-between", alignItems: "flex-start" }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1.25 }}>
                        {produitSelectionne.nom}
                        {produitSelectionne.reference && (
                          <Typography component="span" variant="body2" color="text.secondary" sx={{ ml: 1, fontWeight: 500 }}>
                            ({produitSelectionne.reference})
                          </Typography>
                        )}
                      </Typography>
                      {produitSelectionne.description && (
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                          {produitSelectionne.description}
                        </Typography>
                      )}
                      <Stack direction="row" spacing={1} sx={{ mt: 1.25, flexWrap: "wrap" }} useFlexGap>
                        <Chip
                          size="small" color="primary" variant="outlined"
                          label={produitSelectionne.famille_nom || produitSelectionne.famille
                            ? tRef("famillesCatalogue", produitSelectionne.famille_nom || produitSelectionne.famille, LIBELLES_FAMILLE)
                            : "—"}
                        />
                        {(produitSelectionne.marge_min != null || produitSelectionne.marge_max != null) && (
                          <Chip
                            size="small" variant="outlined"
                            label={t("catalogue.fourchetteMarge", { min: produitSelectionne.marge_min ?? "—", max: produitSelectionne.marge_max ?? "—" })}
                          />
                        )}
                        {produitSelectionne.date_maj && (
                          <Chip
                            size="small" variant="outlined"
                            label={t("catalogue.maj", { date: formaterDate(produitSelectionne.date_maj, locale) })}
                          />
                        )}
                      </Stack>
                    </Box>
                    <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0, ml: "auto" }}>
                      <IconButton
                        size="small"
                        aria-label={t("catalogue.historiqueProduit")}
                        title={t("catalogue.historiqueProduit")}
                        onClick={() => voirHistorique(
                          ["PRODUIT_MARGE_MIN", "PRODUIT_MARGE_MAX"],
                          produitSelectionne.id,
                          produitSelectionne.nom,
                          [
                            { libelle: t("catalogue.labelMargeMin"), valeur: `${produitSelectionne.marge_min ?? "—"} %` },
                            { libelle: t("catalogue.labelMargeMax"), valeur: `${produitSelectionne.marge_max ?? "—"} %` },
                          ],
                        )}
                      >
                        <HistoryIcon fontSize="small" />
                      </IconButton>
                      {estAdmin && (
                        <>
                          <IconButton
                            size="small"
                            aria-label={t("catalogue.modifierProduit")}
                            title={t("catalogue.modifierProduit")}
                            onClick={() => ouvrirEditionProduit(produitSelectionne)}
                          >
                            <EditOutlinedIcon fontSize="small" />
                          </IconButton>
                          <IconButton
                            color="error"
                            size="small"
                            aria-label={t("catalogue.supprimerProduit")}
                            title={t("catalogue.supprimerProduit")}
                            onClick={() =>
                              demanderSuppression("produit", produitSelectionne.id, produitSelectionne.nom)
                            }
                          >
                            <DeleteOutlineIcon fontSize="small" />
                          </IconButton>
                        </>
                      )}
                    </Stack>
                  </Stack>
                </Paper>

                {(produitSelectionne.composants || []).map((composant) => (
                  <Paper key={composant.id} variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
                    <Stack
                      direction="row"
                      sx={{
                        px: 2,
                        py: 1.25,
                        bgcolor: "action.hover",
                        borderBottom: "1px solid",
                        borderColor: "divider",
                        width: "100%",
                        boxSizing: "border-box",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, pr: 1, minWidth: 0 }} noWrap>
                        {t("catalogue.composantTitre", { ordre: composant.ordre, designation: composant.designation })}
                      </Typography>
                      {estAdmin && (
                        <IconButton
                          size="small"
                          color="error"
                          aria-label={t("catalogue.supprimerComposant")}
                          title={t("catalogue.supprimerComposant")}
                          onClick={() => demanderSuppression("composant", composant.id, composant.designation)}
                          sx={{ flexShrink: 0, ml: "auto" }}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Stack>

                    <Grid container>
                      {/* Matières */}
                      <Grid size={{ xs: 12, md: 6 }} sx={{ p: 2, borderRight: { md: "1px solid" }, borderBottom: { xs: "1px solid", md: 0 }, borderColor: "divider" }}>
                        <Typography variant="caption" sx={{ fontWeight: 700, color: "text.secondary", textTransform: "uppercase", letterSpacing: 0.4 }}>
                          {t("catalogue.matieres")}
                        </Typography>
                        <Stack spacing={1} sx={{ mt: 1.25, mb: 1.5 }}>
                          {(composant.lignes_matiere_premiere || []).length === 0 ? (
                            <Typography variant="caption" color="text.disabled">{t("catalogue.aucuneMatiere")}</Typography>
                          ) : (
                            (composant.lignes_matiere_premiere || []).map((l) => (
                              <Stack
                                key={l.id}
                                direction="row"
                                spacing={1}
                                sx={{ width: "100%", justifyContent: "space-between", alignItems: "flex-start" }}
                              >
                                <Box sx={{ minWidth: 0, flex: 1 }}>
                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.article_designation}</Typography>
                                  <Typography variant="caption" color="text.secondary">
                                    {t("catalogue.pourUnite", {
                                      q: formaterNombre(l.quantite_unitaire, locale),
                                      u: l.article_unite || "",
                                      charge: tRef("typesCharge", l.type_charge, LIBELLES_TYPE_CHARGE),
                                    })}
                                  </Typography>
                                  {l.formule_calcul && (
                                    <Typography variant="caption" color="text.disabled" display="block" sx={{ fontStyle: "italic" }}>
                                      {t("catalogue.formule", { formule: l.formule_calcul })}
                                    </Typography>
                                  )}
                                </Box>
                                {estAdmin && (
                                  <IconButton
                                    size="small"
                                    color="error"
                                    aria-label={t("catalogue.supprimerLigneMatiere")}
                                    title={t("catalogue.supprimerLigneMatiere")}
                                    onClick={() => demanderSuppression("ligneMatiere", l.id, l.article_designation)}
                                    sx={{ flexShrink: 0, ml: "auto" }}
                                  >
                                    <DeleteOutlineIcon fontSize="small" />
                                  </IconButton>
                                )}
                              </Stack>
                            ))
                          )}
                        </Stack>
                        {estAdmin && (
                          <Stack spacing={1} sx={{ p: 1.5, bgcolor: "grey.50", borderRadius: 1.5, border: "1px dashed", borderColor: "divider" }}>
                            <TextField
                              select size="small" fullWidth required label={t("catalogue.labelArticle")}
                              value={nouvelleLigneMatiere[composant.id]?.article ?? ""}
                              error={Boolean(erreursMatiere[composant.id]?.article)}
                              helperText={erreursMatiere[composant.id]?.article}
                              disabled={actualisation || Boolean(mutations.matiere)}
                              onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], article: e.target.value } }))}
                            >
                              {articles.map((a) => <MenuItem key={a.id} value={a.id}>{a.designation}</MenuItem>)}
                            </TextField>
                            <Stack direction="row" spacing={1}>
                              <TextField
                                size="small" required label={t("catalogue.labelQuantite")} type="number" fullWidth
                                value={nouvelleLigneMatiere[composant.id]?.quantite_unitaire ?? ""}
                                error={Boolean(erreursMatiere[composant.id]?.quantite_unitaire)}
                                helperText={erreursMatiere[composant.id]?.quantite_unitaire}
                                slotProps={{ htmlInput: { min: 0.001, step: 0.001, max: 9999999.999 } }}
                                onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], quantite_unitaire: e.target.value } }))}
                              />
                              <TextField
                                select size="small" label={t("catalogue.labelCharge")} fullWidth
                                value={nouvelleLigneMatiere[composant.id]?.type_charge || "VARIABLE"}
                                onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], type_charge: e.target.value } }))}
                              >
                                <MenuItem value="VARIABLE">{tRef("typesCharge", "VARIABLE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                                <MenuItem value="FIXE">{tRef("typesCharge", "FIXE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                              </TextField>
                            </Stack>
                            <TextField
                              size="small" fullWidth label={t("catalogue.labelFormule")}
                              value={nouvelleLigneMatiere[composant.id]?.formule_calcul ?? ""}
                              error={Boolean(erreursMatiere[composant.id]?.formule_calcul)}
                              helperText={erreursMatiere[composant.id]?.formule_calcul}
                              slotProps={{ htmlInput: { maxLength: 255 } }}
                              onChange={(e) => setNouvelleLigneMatiere((s) => ({ ...s, [composant.id]: { ...s[composant.id], formule_calcul: e.target.value } }))}
                            />
                            <Button
                              size="small"
                              variant="contained"
                              startIcon={mutations.matiere ? <CircularProgress size={16} color="inherit" /> : <AddIcon />}
                              disabled={Boolean(mutations.matiere) || !nouvelleLigneMatiere[composant.id]?.article || !nouvelleLigneMatiere[composant.id]?.quantite_unitaire}
                              onClick={() => gererAjoutLigneMatiere(composant.id)}
                            >
                              {mutations.matiere ? t("commun.traitement") : t("catalogue.ajouterMatiere")}
                            </Button>
                          </Stack>
                        )}
                      </Grid>

                      {/* Opérations */}
                      <Grid size={{ xs: 12, md: 6 }} sx={{ p: 2 }}>
                        <Stack
                          direction="row"
                          sx={{ width: "100%", mb: 0.5, justifyContent: "space-between", alignItems: "center" }}
                        >
                          <Typography
                            variant="caption"
                            sx={{
                              fontWeight: 700,
                              color: "text.secondary",
                              textTransform: "uppercase",
                              letterSpacing: 0.4,
                            }}
                          >
                            {t("catalogue.operations")}
                          </Typography>
                          {estAdmin && (
                            <Button
                              size="small"
                              onClick={ouvrirCreationPoste}
                              sx={{ fontSize: 11, flexShrink: 0, ml: "auto" }}
                            >
                              {t("catalogue.ajouterPoste")}
                            </Button>
                          )}
                        </Stack>
                        <Stack spacing={1} sx={{ mt: 1.25, mb: 1.5 }}>
                          {(composant.lignes_operation || []).length === 0 ? (
                            <Typography variant="caption" color="text.disabled">{t("catalogue.aucuneOperation")}</Typography>
                          ) : (
                            (composant.lignes_operation || []).map((l) => (
                              <Stack
                                key={l.id}
                                direction="row"
                                spacing={1}
                                sx={{ width: "100%", justifyContent: "space-between", alignItems: "flex-start" }}
                              >
                                <Box sx={{ minWidth: 0, flex: 1 }}>
                                  <Typography variant="body2" sx={{ fontWeight: 600 }}>{l.libelle}</Typography>
                                  <Typography variant="caption" color="text.secondary">
                                    {t("catalogue.ligneOperation", {
                                      poste: l.poste_nom,
                                      duree: formaterNombre(l.temps_unitaire, locale),
                                      charge: tRef("typesCharge", l.type_charge, LIBELLES_TYPE_CHARGE),
                                    })}
                                  </Typography>
                                  {l.formule_calcul && (
                                    <Typography variant="caption" color="text.disabled" display="block" sx={{ fontStyle: "italic" }}>
                                      {t("catalogue.formule", { formule: l.formule_calcul })}
                                    </Typography>
                                  )}
                                </Box>
                                {estAdmin && (
                                  <IconButton
                                    size="small"
                                    color="error"
                                    aria-label={t("catalogue.supprimerLigneOperation")}
                                    title={t("catalogue.supprimerLigneOperation")}
                                    onClick={() => demanderSuppression("ligneOperation", l.id, l.libelle)}
                                    sx={{ flexShrink: 0, ml: "auto" }}
                                  >
                                    <DeleteOutlineIcon fontSize="small" />
                                  </IconButton>
                                )}
                              </Stack>
                            ))
                          )}
                        </Stack>
                        {estAdmin && (
                          <Stack spacing={1} sx={{ p: 1.5, bgcolor: "grey.50", borderRadius: 1.5, border: "1px dashed", borderColor: "divider" }}>
                            <TextField
                              select size="small" fullWidth required label={t("catalogue.labelLibelle")}
                              value={nouvelleLigneOperation[composant.id]?.libelle ?? ""}
                              error={Boolean(erreursOperation[composant.id]?.libelle)}
                              helperText={erreursOperation[composant.id]?.libelle
                                || erreursChargement.operations
                                || (operationsDisponibles.length === 0
                                  ? t("catalogue.aucuneOperationDisponible")
                                  : t("catalogue.choisirOperation"))}
                              disabled={Boolean(mutations.operation) || operationsDisponibles.length === 0}
                              onChange={(e) => choisirOperation(composant.id, e.target.value)}
                            >
                              {operationsDisponibles.map((operation) => (
                                <MenuItem key={operation.libelle} value={operation.libelle}>
                                  {operation.libelle}
                                </MenuItem>
                              ))}
                            </TextField>
                            <Stack direction="row" spacing={1}>
                              <TextField
                                select size="small" required label={t("catalogue.labelPoste")} fullWidth
                                value={nouvelleLigneOperation[composant.id]?.poste ?? ""}
                                error={Boolean(erreursOperation[composant.id]?.poste)}
                                helperText={erreursOperation[composant.id]?.poste}
                                disabled={actualisation || Boolean(mutations.operation)}
                                onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], poste: e.target.value } }))}
                              >
                                {postesDeCharge.map((p) => <MenuItem key={p.id} value={p.id}>{p.nom}</MenuItem>)}
                              </TextField>
                              <TextField
                                size="small" required label={t("catalogue.labelTemps")} type="number" fullWidth
                                value={nouvelleLigneOperation[composant.id]?.temps_unitaire ?? ""}
                                error={Boolean(erreursOperation[composant.id]?.temps_unitaire)}
                                helperText={erreursOperation[composant.id]?.temps_unitaire}
                                slotProps={{ htmlInput: { min: 0.01, step: 0.01, max: 999999.99 } }}
                                onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], temps_unitaire: e.target.value } }))}
                              />
                            </Stack>
                            <TextField
                              select size="small" label={t("catalogue.labelCharge")} fullWidth
                              value={nouvelleLigneOperation[composant.id]?.type_charge || "VARIABLE"}
                              onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], type_charge: e.target.value } }))}
                            >
                              <MenuItem value="VARIABLE">{tRef("typesCharge", "VARIABLE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                              <MenuItem value="FIXE">{tRef("typesCharge", "FIXE", LIBELLES_TYPE_CHARGE)}</MenuItem>
                            </TextField>
                            <TextField
                              size="small" fullWidth label={t("catalogue.labelFormule")}
                              value={nouvelleLigneOperation[composant.id]?.formule_calcul ?? ""}
                              error={Boolean(erreursOperation[composant.id]?.formule_calcul)}
                              helperText={erreursOperation[composant.id]?.formule_calcul}
                              slotProps={{ htmlInput: { maxLength: 255 } }}
                              onChange={(e) => setNouvelleLigneOperation((s) => ({ ...s, [composant.id]: { ...s[composant.id], formule_calcul: e.target.value } }))}
                            />
                            <Button
                              size="small"
                              variant="contained"
                              startIcon={mutations.operation ? <CircularProgress size={16} color="inherit" /> : <AddIcon />}
                              disabled={Boolean(mutations.operation) || !nouvelleLigneOperation[composant.id]?.poste || !nouvelleLigneOperation[composant.id]?.libelle || !nouvelleLigneOperation[composant.id]?.temps_unitaire}
                              onClick={() => gererAjoutLigneOperation(composant.id)}
                            >
                              {mutations.operation ? t("commun.traitement") : t("catalogue.ajouterOperation")}
                            </Button>
                          </Stack>
                        )}
                      </Grid>
                    </Grid>
                  </Paper>
                ))}

                {estAdmin && (
                  <Paper variant="outlined" sx={{ borderRadius: 2, p: 2 }}>
                    <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>{t("catalogue.ajouterComposantTitre")}</Typography>
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={1.25} sx={{ alignItems: { sm: "center" } }}>
                      <TextField
                        size="small" required label={t("catalogue.labelOrdre")} type="number"
                        sx={{ width: { xs: "100%", sm: 100 } }}
                        value={nouveauComposant.ordre}
                        error={Boolean(erreursComposant.ordre)}
                        helperText={erreursComposant.ordre}
                        slotProps={{ htmlInput: { min: 1, step: 1, max: 32767 } }}
                        onChange={(e) => setNouveauComposant((s) => ({ ...s, ordre: e.target.value }))}
                      />
                      <TextField
                        size="small" required label={t("catalogue.labelDesignationComposant")} fullWidth
                        value={nouveauComposant.designation}
                        error={Boolean(erreursComposant.designation)}
                        helperText={erreursComposant.designation}
                        slotProps={{ htmlInput: { maxLength: 60 } }}
                        onChange={(e) => setNouveauComposant((s) => ({ ...s, designation: e.target.value }))}
                      />
                      <Button
                        variant="contained"
                        startIcon={mutations.composant ? <CircularProgress size={16} color="inherit" /> : <AddIcon />}
                        disabled={Boolean(mutations.composant) || !nouveauComposant.ordre || !nouveauComposant.designation.trim()}
                        onClick={gererAjoutComposant}
                        sx={{ flexShrink: 0, whiteSpace: "nowrap" }}
                      >
                        {mutations.composant ? t("commun.traitement") : t("catalogue.ajouter")}
                      </Button>
                    </Stack>
                  </Paper>
                )}
              </Stack>
            )}
          </Grid>
        </Grid>
      </Box>

      {/* Dialogues */}
      <Dialog
        open={estAdmin && dialogueFamille}
        onClose={() => {
          if (!mutationsRef.current.has("creationFamille")) setDialogueFamille(false);
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.dialogFamilleTitre")}</Typography>
          <IconButton
            aria-label={t("commun.fermer")}
            onClick={() => setDialogueFamille(false)}
            disabled={Boolean(mutations.creationFamille)}
            size="small"
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {erreurFamille && <Alert severity="error" sx={{ mt: 1 }}>{erreurFamille}</Alert>}
          <TextField
            select fullWidth required label={t("catalogue.dialogFamilleLabel")} value={nouvelleFamille.nom}
            error={Boolean(erreursFamille.nom)}
            helperText={erreursFamille.nom}
            disabled={Boolean(mutations.creationFamille)}
            onChange={(e) => setNouvelleFamille({ nom: e.target.value })}
            sx={{ mt: erreurFamille ? 2 : 1 }}
          >
            {Object.keys(LIBELLES_FAMILLE).map((code) => (
              <MenuItem key={code} value={code}>{tRef("famillesCatalogue", code, LIBELLES_FAMILLE)}</MenuItem>
            ))}
          </TextField>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button
            variant="outlined"
            onClick={() => setDialogueFamille(false)}
            disabled={Boolean(mutations.creationFamille)}
          >
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            startIcon={mutations.creationFamille ? <CircularProgress size={16} color="inherit" /> : undefined}
            disabled={Boolean(mutations.creationFamille)}
            onClick={gererCreationFamille}
          >
            {mutations.creationFamille ? t("commun.traitement") : t("catalogue.creer")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={estAdmin && dialogueProduit}
        onClose={() => {
          if (!mutationsRef.current.has("creationProduit")) setDialogueProduit(false);
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.dialogProduitTitre")}</Typography>
          <IconButton
            aria-label={t("commun.fermer")}
            onClick={() => setDialogueProduit(false)}
            disabled={Boolean(mutations.creationProduit)}
            size="small"
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {erreurCreationProduit && <Alert severity="error" sx={{ mt: 1 }}>{erreurCreationProduit}</Alert>}
          <Stack spacing={2} sx={{ mt: erreurCreationProduit ? 2 : 1 }}>
            <TextField
              select fullWidth required label={t("catalogue.dialogFamilleLabel")} value={nouveauProduit.famille}
              error={Boolean(erreursCreationProduit.famille)}
              helperText={erreursCreationProduit.famille}
              disabled={Boolean(mutations.creationProduit)}
              onChange={(e) => setNouveauProduit((s) => ({ ...s, famille: e.target.value }))}
            >
              {familles.map((f) => (
                <MenuItem key={f.id} value={f.id}>{tRef("famillesCatalogue", f.nom, LIBELLES_FAMILLE)}</MenuItem>
              ))}
            </TextField>
            <TextField
              fullWidth required label={t("catalogue.labelNomProduit")} value={nouveauProduit.nom}
              error={Boolean(erreursCreationProduit.nom)}
              helperText={erreursCreationProduit.nom}
              disabled={Boolean(mutations.creationProduit)}
              slotProps={{ htmlInput: { maxLength: 80 } }}
              onChange={(e) => setNouveauProduit((s) => ({ ...s, nom: e.target.value }))}
            />
            <TextField
              fullWidth label={t("catalogue.labelReference")} value={nouveauProduit.reference || ""}
              error={Boolean(erreursCreationProduit.reference)}
              helperText={erreursCreationProduit.reference}
              disabled={Boolean(mutations.creationProduit)}
              slotProps={{ htmlInput: { maxLength: 30 } }}
              onChange={(e) => setNouveauProduit((s) => ({ ...s, reference: e.target.value }))}
            />
            <Stack direction="row" spacing={2}>
              <TextField
                fullWidth label={t("catalogue.labelMargeMin")} type="number" value={nouveauProduit.marge_min ?? ""}
                error={Boolean(erreursCreationProduit.marge_min)}
                helperText={erreursCreationProduit.marge_min}
                disabled={Boolean(mutations.creationProduit)}
                slotProps={{ htmlInput: { min: 0, max: 99.99, step: 0.01 } }}
                onChange={(e) => setNouveauProduit((s) => ({ ...s, marge_min: e.target.value }))}
              />
              <TextField
                fullWidth label={t("catalogue.labelMargeMax")} type="number" value={nouveauProduit.marge_max ?? ""}
                error={Boolean(erreursCreationProduit.marge_max)}
                helperText={erreursCreationProduit.marge_max}
                disabled={Boolean(mutations.creationProduit)}
                slotProps={{ htmlInput: { min: 0, max: 99.99, step: 0.01 } }}
                onChange={(e) => setNouveauProduit((s) => ({ ...s, marge_max: e.target.value }))}
              />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button
            variant="outlined"
            onClick={() => setDialogueProduit(false)}
            disabled={Boolean(mutations.creationProduit)}
          >
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            startIcon={mutations.creationProduit ? <CircularProgress size={16} color="inherit" /> : undefined}
            disabled={Boolean(mutations.creationProduit) || !nouveauProduit.famille || !nouveauProduit.nom.trim()}
            onClick={gererCreationProduit}
          >
            {mutations.creationProduit ? t("commun.traitement") : t("catalogue.creer")}
          </Button>
        </DialogActions>
      </Dialog>

      {/* P3.5 : correction d'un produit (modifierProduit jamais appelé jusqu'ici). */}
      <Dialog
        open={estAdmin && Boolean(produitEnEdition)}
        onClose={() => {
          if (!mutationsRef.current.has("modificationProduit")) setProduitEnEdition(null);
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.modifierProduit")}</Typography>
          <IconButton
            aria-label={t("commun.fermer")}
            onClick={() => setProduitEnEdition(null)}
            disabled={Boolean(mutations.modificationProduit)}
            size="small"
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        {estAdmin && produitEnEdition && (
          <DialogContent dividers>
            {erreurEditionProduit && (
              <Alert severity="error" sx={{ mt: 1 }}>{erreurEditionProduit}</Alert>
            )}
            <Stack spacing={2} sx={{ mt: erreurEditionProduit ? 2 : 1 }}>
              <TextField
                fullWidth required label={t("catalogue.labelNomProduit")} value={produitEnEdition.nom}
                error={Boolean(erreursEditionProduit.nom)}
                helperText={erreursEditionProduit.nom}
                disabled={Boolean(mutations.modificationProduit)}
                slotProps={{ htmlInput: { maxLength: 80 } }}
                onChange={(e) => setProduitEnEdition((s) => ({ ...s, nom: e.target.value }))}
              />
              <TextField
                fullWidth label={t("catalogue.labelReference")} value={produitEnEdition.reference}
                error={Boolean(erreursEditionProduit.reference)}
                helperText={erreursEditionProduit.reference}
                disabled={Boolean(mutations.modificationProduit)}
                slotProps={{ htmlInput: { maxLength: 30 } }}
                onChange={(e) => setProduitEnEdition((s) => ({ ...s, reference: e.target.value }))}
              />
              <TextField
                fullWidth multiline minRows={2} label={t("catalogue.labelDescription")}
                value={produitEnEdition.description}
                error={Boolean(erreursEditionProduit.description)}
                helperText={erreursEditionProduit.description}
                disabled={Boolean(mutations.modificationProduit)}
                onChange={(e) => setProduitEnEdition((s) => ({ ...s, description: e.target.value }))}
              />
              <Stack direction="row" spacing={2}>
                <TextField
                  fullWidth label={t("catalogue.labelMargeMin")} type="number" value={produitEnEdition.marge_min ?? ""}
                  error={Boolean(erreursEditionProduit.marge_min)}
                  helperText={erreursEditionProduit.marge_min}
                  disabled={Boolean(mutations.modificationProduit)}
                  slotProps={{ htmlInput: { min: 0, max: 99.99, step: 0.01 } }}
                  onChange={(e) => setProduitEnEdition((s) => ({ ...s, marge_min: e.target.value }))}
                />
                <TextField
                  fullWidth label={t("catalogue.labelMargeMax")} type="number" value={produitEnEdition.marge_max ?? ""}
                  error={Boolean(erreursEditionProduit.marge_max)}
                  helperText={erreursEditionProduit.marge_max || t("catalogue.aideMargeCible")}
                  disabled={Boolean(mutations.modificationProduit)}
                  slotProps={{ htmlInput: { min: 0, max: 99.99, step: 0.01 } }}
                  onChange={(e) => setProduitEnEdition((s) => ({ ...s, marge_max: e.target.value }))}
                />
              </Stack>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={produitEnEdition.actif}
                    disabled={Boolean(mutations.modificationProduit)}
                    onChange={(e) => setProduitEnEdition((s) => ({ ...s, actif: e.target.checked }))}
                  />
                }
                label={t("catalogue.caseProduitActif")}
              />
            </Stack>
          </DialogContent>
        )}
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button
            variant="outlined"
            onClick={() => setProduitEnEdition(null)}
            disabled={Boolean(mutations.modificationProduit)}
          >
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            startIcon={mutations.modificationProduit ? <CircularProgress size={16} color="inherit" /> : undefined}
            disabled={Boolean(mutations.modificationProduit) || !produitEnEdition?.nom?.trim()}
            onClick={gererModificationProduit}
          >
            {mutations.modificationProduit ? t("commun.enregistrement") : t("commun.enregistrer")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={estAdmin && dialoguePoste}
        onClose={() => {
          if (!mutationsRef.current.has("creationPoste")) setDialoguePoste(false);
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <PastilleIcone icone={<PrecisionManufacturingIcon sx={{ fontSize: 18 }} />} taille={32} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{t("catalogue.dialogPosteTitre")}</Typography>
          </Stack>
          <IconButton
            aria-label={t("commun.fermer")}
            onClick={() => setDialoguePoste(false)}
            disabled={Boolean(mutations.creationPoste)}
            size="small"
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {erreurCreationPoste && <Alert severity="error" sx={{ mt: 1 }}>{erreurCreationPoste}</Alert>}
          <Stack spacing={2} sx={{ mt: erreurCreationPoste ? 2 : 1 }}>
            <TextField
              fullWidth required label={t("catalogue.labelNom")} value={nouveauPoste.nom}
              error={Boolean(erreursCreationPoste.nom)}
              helperText={erreursCreationPoste.nom}
              disabled={Boolean(mutations.creationPoste)}
              slotProps={{ htmlInput: { maxLength: 60 } }}
              onChange={(e) => setNouveauPoste((s) => ({ ...s, nom: e.target.value }))}
            />
            <TextField
              select fullWidth required label={t("catalogue.labelTypePoste")} value={nouveauPoste.type_poste}
              error={Boolean(erreursCreationPoste.type_poste)}
              helperText={erreursCreationPoste.type_poste}
              disabled={Boolean(mutations.creationPoste)}
              onChange={(e) => setNouveauPoste((s) => ({ ...s, type_poste: e.target.value }))}
            >
              {Object.keys(LIBELLES_TYPE_POSTE).map((code) => (
                <MenuItem key={code} value={code}>{tRef("typesPoste", code, LIBELLES_TYPE_POSTE)}</MenuItem>
              ))}
            </TextField>
            <TextField
              fullWidth required label={t("catalogue.labelCoutHoraire")} type="number" value={nouveauPoste.cout_horaire}
              error={Boolean(erreursCreationPoste.cout_horaire)}
              helperText={erreursCreationPoste.cout_horaire}
              disabled={Boolean(mutations.creationPoste)}
              slotProps={{ htmlInput: { min: 0, max: 99999999.99, step: 0.01 } }}
              onChange={(e) => setNouveauPoste((s) => ({ ...s, cout_horaire: e.target.value }))}
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button
            variant="outlined"
            onClick={() => setDialoguePoste(false)}
            disabled={Boolean(mutations.creationPoste)}
          >
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            startIcon={mutations.creationPoste ? <CircularProgress size={16} color="inherit" /> : undefined}
            disabled={Boolean(mutations.creationPoste) || !nouveauPoste.nom.trim() || nouveauPoste.cout_horaire === ""}
            onClick={gererCreationPoste}
          >
            {mutations.creationPoste ? t("commun.traitement") : t("catalogue.creer")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={estAdmin && Boolean(posteEnEdition)}
        onClose={() => {
          if (!mutationsRef.current.has("modificationPoste")) setPosteEnEdition(null);
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <PastilleIcone icone={<PrecisionManufacturingIcon sx={{ fontSize: 18 }} />} taille={32} />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t("catalogue.dialogPosteModifierTitre", { nom: posteEnEdition?.nom || "" })}
            </Typography>
          </Stack>
          <IconButton
            aria-label={t("commun.fermer")}
            onClick={() => setPosteEnEdition(null)}
            disabled={Boolean(mutations.modificationPoste)}
            size="small"
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {erreurEditionPoste && <Alert severity="error" sx={{ mt: 1 }}>{erreurEditionPoste}</Alert>}
          <Stack spacing={2} sx={{ mt: erreurEditionPoste ? 2 : 1 }}>
            <TextField
              fullWidth required label={t("catalogue.labelCoutHoraire")} type="number"
              value={posteEnEdition?.cout_horaire ?? ""}
              error={Boolean(erreursEditionPoste.cout_horaire)}
              helperText={erreursEditionPoste.cout_horaire}
              disabled={Boolean(mutations.modificationPoste)}
              slotProps={{ htmlInput: { min: 0, max: 99999999.99, step: 0.01 } }}
              onChange={(e) => setPosteEnEdition((s) => ({ ...s, cout_horaire: e.target.value }))}
            />
            <TextField
              fullWidth multiline minRows={2} label={t("historique.justificationLabel")}
              error={Boolean(erreursEditionPoste.justification)}
              helperText={erreursEditionPoste.justification || t("historique.justificationAide")}
              value={posteEnEdition?.justification ?? ""}
              disabled={Boolean(mutations.modificationPoste)}
              slotProps={{ htmlInput: { maxLength: 255 } }}
              onChange={(e) => setPosteEnEdition((s) => ({ ...s, justification: e.target.value }))}
            />
            <Typography variant="caption" color="text.secondary">
              {t("historique.noteLectureSeule")}
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
          <Button
            variant="outlined"
            onClick={() => setPosteEnEdition(null)}
            disabled={Boolean(mutations.modificationPoste)}
          >
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            onClick={gererModificationPoste}
            disabled={Boolean(mutations.modificationPoste) || posteEnEdition?.cout_horaire === ""}
            startIcon={mutations.modificationPoste ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {mutations.modificationPoste ? t("commun.enregistrement") : t("commun.enregistrer")}
          </Button>
        </DialogActions>
      </Dialog>

      <HistoriqueValeursDialog
        ouvert={Boolean(historique)}
        onClose={() => setHistorique(null)}
        cibles={historique?.cibles || []}
        cibleId={historique?.cibleId}
        objetNom={historique?.objetNom}
        valeursCourantes={historique?.valeursCourantes || []}
      />

      <ConfirmDialog
        ouvert={estAdmin && Boolean(confirmationSuppression)}
        enCours={Boolean(mutations.suppression)}
        erreur={erreurSuppression}
        titre={
          confirmationSuppression?.type === "famille" ? t("catalogue.supprimerFamille")
            : confirmationSuppression?.type === "produit" ? t("catalogue.supprimerProduit")
              : confirmationSuppression?.type === "composant" ? t("catalogue.supprimerComposant")
                : confirmationSuppression?.type === "ligneMatiere" ? t("catalogue.supprimerLigneMatiere")
                  : t("catalogue.supprimerLigneOperation")
        }
        message={
          confirmationSuppression
            ? t("catalogue.supprimerMessage", { nom: confirmationSuppression.nom })
            : undefined
        }
        icone={<DeleteOutlineIcon sx={{ fontSize: 24 }} />}
        couleur="error"
        texteConfirmer={t("commun.supprimer")}
        onConfirmer={confirmerSuppression}
        onAnnuler={() => setConfirmationSuppression(null)}
      />
    </Box>
  );
}