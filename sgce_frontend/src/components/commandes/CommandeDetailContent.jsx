import { useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, FormControlLabel, IconButton, MenuItem,
  Stack, TextField, Typography,
} from "@mui/material";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import AddCircleOutlinedIcon from "@mui/icons-material/AddCircleOutlined";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";

import {
  annulerCommande, creerDevis, creerDossier, creerOptionDevis,
  listerOrganismes, modifierCommande, modifierDevis,
  recupererCommande, supprimerOptionDevis,
} from "../../api/commandesApi";
import {
  estimerPrixRevientCatalogue, listerProduits,
} from "../../api/catalogueApi";
import ConfirmDialog from "../common/ConfirmDialog";
import BoutonExport from "../common/BoutonExport";
import { useNotifier } from "../common/Notifier";
import {
  COULEURS_STATUT_COMMANDE, LIBELLES_NATURE_COMMANDE, LIBELLES_STATUT_COMMANDE,
} from "../../constants/roles";
import { useLangue } from "../../i18n/LangueProvider";
import {
  formaterDate, formaterDateHeure, formaterDateLongue, formaterNombre,
} from "../../i18n/formatters";
import { decrirePlagePrix } from "../../utils/prix";
import { erreursParChamp, messageErreurApi } from "../../utils/erreursApi";
import { peutGererCommercial, STATUTS_ANNULABLES } from "../../utils/permissions";

function LigneInfo({ libelle, valeur }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "space-between", py: 0.6 }}>
      <Typography variant="body2" color="text.secondary">
        {libelle}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, textAlign: "right" }}>
        {valeur ?? "—"}
      </Typography>
    </Box>
  );
}

// Codes `choices` du modèle Commande : la liste des types de document est
// reprise du formulaire de création pour que la correction affiche les mêmes
// libellés traduits.
const CODES_TYPE_DOCUMENT = [
  "JOURNAL_OFFICIEL", "BULLETIN_ANNONCES", "FORMULAIRE_ADMINISTRATIF",
  "CACHET_ADMINISTRATIF", "DOCUMENT_FIDUCIAIRE", "AUTRE",
];

/**
 * Contenu "Informations générales + Devis" d'une commande, pensé pour être
 * affiché dans une modale (CommandesListPage) mais réutilisable ailleurs.
 *
 * Props :
 * - commandeId : identifiant de la commande à afficher
 * - onClose() : appelé quand l'utilisateur souhaite fermer la modale
 * - onDossierCreated?() : appelé après création réussie d'un dossier de fabrication
 * - onCommandeAnnulee?() : appelé après annulation (la liste doit se rafraîchir)
 */
export default function CommandeDetailContent({ commandeId, onClose, onDossierCreated, onCommandeAnnulee }) {
  const navigate = useNavigate();
  const { t, tRef, locale } = useLangue();
  const { afficherSucces } = useNotifier();
  const { utilisateur } = useSelector((state) => state.auth);
  const peutGererDevis = peutGererCommercial(utilisateur);

  const [commande, setCommande] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);

  const [confirmationValidationDevis, setConfirmationValidationDevis] = useState(false);
  const [confirmationCreationDossier, setConfirmationCreationDossier] = useState(false);
  const [confirmationAnnulation, setConfirmationAnnulation] = useState(false);

  // P3 : `modifierCommande` n'était appelé nulle part. Un Agent SDO qui
  // constatait une erreur de saisie (mauvais organisme, quantité, délai)
  // ne pouvait pas la corriger : il fallait annuler puis recréer. Le
  // serializer autorise ces corrections tant qu'aucun devis n'est rattaché à
  // la commande (RG21 et verrou des données structurantes).
  const [dialogueEdition, setDialogueEdition] = useState(false);
  const [formulaireEdition, setFormulaireEdition] = useState(null);
  const [organismes, setOrganismes] = useState([]);
  const [chargementOrganismes, setChargementOrganismes] = useState(false);
  const [erreurOrganismes, setErreurOrganismes] = useState("");
  const [enCoursEdition, setEnCoursEdition] = useState(false);
  const [erreursChamps, setErreursChamps] = useState({});

  const [prixRevient, setPrixRevient] = useState("");
  const [prixVente, setPrixVente] = useState("");
  const [dureeProduction, setDureeProduction] = useState(1);
  const [pluriannuel, setPluriannuel] = useState(false);
  const [dureeContratAnnees, setDureeContratAnnees] = useState(5);

  // Mise à jour STI (RG27) : le devis instancie un produit du catalogue,
  // dont la structure de coût (composants, nomenclature, gamme) est déjà
  // configurée. La sélection déclenche le calcul déterministe du prix de
  // revient côté serveur.
  const [produitsCatalogue, setProduitsCatalogue] = useState([]);
  const [chargementProduits, setChargementProduits] = useState(false);
  const [erreurProduits, setErreurProduits] = useState("");
  const [produitCatalogueId, setProduitCatalogueId] = useState("");
  const [estimationCatalogue, setEstimationCatalogue] = useState(null);
  // Sélection des composants du produit retenus pour le devis. Elle est
  // réinitialisée à chaque changement de produit (aucun composant d'un autre
  // produit ne peut subsister) et transmise au backend, qui vérifie
  // l'appartenance au produit avant de chiffrer.
  const [composantsSelectionnes, setComposantsSelectionnes] = useState([]);
  // RG30 : remarque technique par composant (optionnelle), envoyée à la création du devis.
  const [remarquesLignes, setRemarquesLignes] = useState({});

  // RG33 : options de personnalisation du devis (jusqu'ici sans aucune UI).
  const [afficherFormOption, setAfficherFormOption] = useState(false);
  const [nouvelleOption, setNouvelleOption] = useState({
    libelle: "", description: "", surcout_matiere: "", surcout_operation: "",
  });
  const [optionEnCours, setOptionEnCours] = useState(false);
  // Module 13 : le retrait d'une option est définitif — confirmation explicite
  // et verrou pendant l'appel (aucun double clic possible).
  const [optionASupprimer, setOptionASupprimer] = useState(null);

  // Générations et verrous immédiats : une réponse ancienne ne doit jamais
  // écraser un nouvel affichage, et un double clic ne doit pas lancer deux POST.
  const requeteCommandeRef = useRef(0);
  const requeteProduitsRef = useRef(0);
  const requeteOrganismesRef = useRef(0);
  const requeteEstimationRef = useRef(0);
  const mutationRef = useRef(false);
  const editionRef = useRef(false);
  const optionRef = useRef(false);

  const definirErreur = (err, repli) => {
    setErreursChamps(erreursParChamp(err, t));
    setErreur(messageErreurApi(err, t, { repli, inclurePremierChamp: true }));
  };

  const charger = () => {
    const generation = ++requeteCommandeRef.current;
    setChargement(true);
    setErreur("");
    setErreursChamps({});
    recupererCommande(commandeId)
      .then((donnees) => {
        if (generation === requeteCommandeRef.current) setCommande(donnees);
      })
      .catch((err) => {
        if (generation === requeteCommandeRef.current) {
          definirErreur(err, t("commandeDetail.erreurChargement"));
        }
      })
      .finally(() => {
        if (generation === requeteCommandeRef.current) setChargement(false);
      });
  };

  const chargerProduits = () => {
    const generation = ++requeteProduitsRef.current;
    setChargementProduits(true);
    setErreurProduits("");
    listerProduits()
      .then((donnees) => {
        if (generation !== requeteProduitsRef.current) return;
        const liste = Array.isArray(donnees) ? donnees : donnees.results || [];
        setProduitsCatalogue(liste.filter((p) => p.actif));
      })
      .catch((err) => {
        if (generation === requeteProduitsRef.current) {
          setErreurProduits(messageErreurApi(err, t, { repli: t("catalogue.erreurChargement") }));
        }
      })
      .finally(() => {
        if (generation === requeteProduitsRef.current) setChargementProduits(false);
      });
  };

  const chargerOrganismes = () => {
    const generation = ++requeteOrganismesRef.current;
    setChargementOrganismes(true);
    setErreurOrganismes("");
    listerOrganismes()
      .then((donnees) => {
        if (generation === requeteOrganismesRef.current) {
          setOrganismes(Array.isArray(donnees) ? donnees : donnees.results || []);
        }
      })
      .catch((err) => {
        if (generation === requeteOrganismesRef.current) {
          setErreurOrganismes(messageErreurApi(err, t, { repli: t("organismes.chargementErreur") }));
        }
      })
      .finally(() => {
        if (generation === requeteOrganismesRef.current) setChargementOrganismes(false);
      });
  };

  useEffect(() => {
    charger();
    chargerProduits();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commandeId]);

  useEffect(() => () => {
    requeteCommandeRef.current += 1;
    requeteProduitsRef.current += 1;
    requeteOrganismesRef.current += 1;
    requeteEstimationRef.current += 1;
  }, []);

  const recalculerEstimationCatalogue = async (id, composants) => {
    const generation = ++requeteEstimationRef.current;
    if (!id || !composants || composants.length === 0) {
      setEstimationCatalogue({
        enCours: false,
        donnees: null,
        erreur: id ? t("commandeDetail.erreurAucunComposant") : null,
      });
      return;
    }
    setEstimationCatalogue((precedent) => ({
      enCours: true,
      donnees: precedent?.donnees || null,
      erreur: null,
    }));
    try {
      // RG27 : calcul déterministe composant par composant à partir de la
      // nomenclature du produit et de la sélection courante, pour la quantité
      // de la commande. La durée est calculée par le même appel serveur.
      const donnees = await estimerPrixRevientCatalogue(id, commande.quantite, composants);
      if (generation !== requeteEstimationRef.current) return;
      setEstimationCatalogue({ enCours: false, donnees, erreur: null });
      setPrixRevient(String(donnees.prix_revient_catalogue));
    } catch (err) {
      if (generation !== requeteEstimationRef.current) return;
      setEstimationCatalogue({
        enCours: false,
        donnees: null,
        erreur: messageErreurApi(err, t, { repli: t("commandeDetail.erreurCalculPrix") }),
      });
    }
  };

  const gererChoixProduitCatalogue = (id) => {
    setProduitCatalogueId(id);
    setRemarquesLignes({});
    if (!id) {
      requeteEstimationRef.current += 1;
      setComposantsSelectionnes([]);
      setEstimationCatalogue(null);
      return;
    }
    // Réinitialisation complète au changement de produit : seuls les
    // composants du produit nouvellement choisi peuvent être retenus.
    const produit = produitsCatalogue.find((p) => String(p.id) === String(id));
    const ids = (produit?.composants || []).map((c) => c.id);
    setComposantsSelectionnes(ids);
    recalculerEstimationCatalogue(id, ids);
  };

  const basculerComposant = (idComposant) => {
    if (!produitCatalogueId) return;
    const ids = composantsSelectionnes.includes(idComposant)
      ? composantsSelectionnes.filter((valeur) => valeur !== idComposant)
      : [...composantsSelectionnes, idComposant];
    setComposantsSelectionnes(ids);
    recalculerEstimationCatalogue(produitCatalogueId, ids);
  };

  const gererCreationDevis = async (evenement) => {
    evenement.preventDefault();
    if (mutationRef.current) return;
    setErreur("");
    setErreursChamps({});
    if (!produitCatalogueId && !prixRevient) {
      setErreur(t("commandeDetail.erreurChoixObligatoire"));
      return;
    }
    mutationRef.current = true;
    setEnCours(true);
    try {
      // RG30 : les remarques renseignées composant par composant seront
      // portées par les LigneDevis générées et prévaudront sur le catalogue.
      const remarques = Object.entries(remarquesLignes)
        .filter(([, valeur]) => valeur && valeur.trim() !== "")
        .map(([composant, remarque]) => ({ composant: Number(composant), remarque }));
      await creerDevis({
        commande: commande.id,
        produit_catalogue: produitCatalogueId || null,
        // RG27 : pour un devis catalogue, le serveur recalcule le prix de
        // revient et la durée depuis la nomenclature et les composants
        // sélectionnés — les envoyer provoquerait un rejet.
        prix_revient: produitCatalogueId ? undefined : prixRevient || null,
        prix_vente: prixVente,
        duree_production: produitCatalogueId ? undefined : dureeProduction,
        composants: produitCatalogueId ? composantsSelectionnes : undefined,
        pluriannuel,
        duree_contrat_annees: pluriannuel ? dureeContratAnnees : null,
        remarques_lignes: remarques.length > 0 ? remarques : undefined,
      });
      afficherSucces(t("commandeDetail.devisCree"));
      charger();
    } catch (err) {
      // Le backend reste la source de vérité (bornes RG36, prix RG27…).
      definirErreur(err, t("commandeDetail.erreurCreationDevis"));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  const gererValidationDevis = async () => {
    if (mutationRef.current) return;
    mutationRef.current = true;
    setErreur("");
    setErreursChamps({});
    setEnCours(true);
    try {
      await modifierDevis(commande.devis.id, { valide: true });
      // RG4/RG5/RG8/RG34 (UC-03) : le dossier de fabrication est désormais
      // généré automatiquement par le serveur à la validation (atelier
      // affecté par équilibrage de charge, étapes et réservations de
      // matières créées) — plus besoin d'une action manuelle séparée.
      afficherSucces(t("commandeDetail.devisValideAuto"));
      setConfirmationValidationDevis(false);
      charger();
    } catch (err) {
      // RG36 : le motif chiffré du serveur reste lisible dans la confirmation.
      definirErreur(err, t("commandeDetail.erreurValidationDevis"));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  const donneesEstimation = estimationCatalogue?.donnees;
  const produitCatalogueChoisi = produitsCatalogue.find(
    (p) => String(p.id) === String(produitCatalogueId)
  );
  // Les composants affichés proviennent du produit sélectionné dans le
  // catalogue ; aucune saisie libre n'est possible.
  const composantsProduitChoisi = produitCatalogueChoisi?.composants || [];
  const dureeProductionCalculee = donneesEstimation?.duree_production;
  // Module 4 (constat C13, décisions Q2/Q3) : la bande RG36 est annoncee des
  // la creation, avant meme que le devis existe — l'Agent SDO ne decouvre plus
  // la plage autorisee a la rejection. Les bornes proviennent de l'estimation
  // serveur, donc du MEME calcul (apps.catalogue.calculs) que celui applique
  // au devis : elles ne peuvent plus en diverger.
  const plagePrixCreation = donneesEstimation
    ? decrirePlagePrix({
        t,
        min: donneesEstimation.prix_vente_min,
        max: donneesEstimation.prix_vente_max,
        clePlage: "devisDetail.plagePrixAutorisee",
        cleMinSeul: "devisDetail.plagePrixMinSeul",
        cleMaxSeul: "devisDetail.plagePrixMaxSeul",
        formater: (v) => `${formaterNombre(v, locale)} Ar`,
      })
    : null;

  const gererCreationDossier = async () => {
    if (mutationRef.current) return;
    mutationRef.current = true;
    setErreur("");
    setErreursChamps({});
    setEnCours(true);
    try {
      const dossier = await creerDossier({ commande: commande.id });
      afficherSucces(t("commandeDetail.dossierCree", { numero: dossier.numero_dossier }));
      onDossierCreated?.();
      setConfirmationCreationDossier(false);
      navigate(`/dossiers/${dossier.id}`);
    } catch (err) {
      definirErreur(err, t("commandeDetail.erreurCreationDossier"));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  // P2 : `ANNULEE` était traduit et coloré dans l'interface mais restait
  // inatteignable (statut en lecture seule). L'annulation passe désormais par
  // un point d'entrée dédié qui libère aussi les quantités réservées.
  const peutAnnuler = peutGererDevis
    && commande
    && STATUTS_ANNULABLES.includes(commande.statut);

  const gererAnnulation = async () => {
    if (mutationRef.current) return;
    mutationRef.current = true;
    setErreur("");
    setErreursChamps({});
    setEnCours(true);
    try {
      await annulerCommande(commande.id);
      afficherSucces(t("commandeDetail.commandeAnnulee", { numero: commande.numero }));
      onCommandeAnnulee?.();
      setConfirmationAnnulation(false);
      charger();
    } catch (err) {
      definirErreur(err, t("commandeDetail.erreurAnnulation"));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  // Donnees structurantes corrigables uniquement avant le rattachement d'un
  // devis : au-dela, le serializer refuserait la modification (RG21). Une
  // commande annulee ou livree n'a plus lieu d'etre rectifiee.
  const peutModifierCommande = peutGererDevis
    && Boolean(commande)
    && !commande.devis
    && commande.statut !== "ANNULEE"
    && commande.statut !== "LIVREE";

  const ouvrirDialogueEdition = () => {
    setErreur("");
    setFormulaireEdition({
      organisme: commande.organisme == null ? "" : String(commande.organisme),
      nature: commande.nature || "STANDARDISEE",
      type_document: commande.type_document || "AUTRE",
      quantite: commande.quantite == null ? "" : String(commande.quantite),
      atelier: commande.atelier || "SPA",
      delai_contractuel: commande.delai_contractuel || "",
      date_livraison_souhaitee: commande.date_livraison_souhaitee || "",
    });
    setDialogueEdition(true);
    // Annuaire chargé à l'ouverture seulement : la consultation d'une commande
    // n'a pas besoin de la liste complète des clients.
    if (organismes.length === 0 && !chargementOrganismes) chargerOrganismes();
  };

  const gererEnregistrementCommande = async (evenement) => {
    evenement.preventDefault();
    if (editionRef.current) return;
    editionRef.current = true;
    setErreur("");
    setErreursChamps({});
    setEnCoursEdition(true);
    try {
      await modifierCommande(commande.id, {
        organisme: Number(formulaireEdition.organisme),
        nature: formulaireEdition.nature,
        type_document: formulaireEdition.type_document,
        quantite: Number(formulaireEdition.quantite),
        atelier: formulaireEdition.atelier,
        delai_contractuel: formulaireEdition.delai_contractuel || null,
        date_livraison_souhaitee: formulaireEdition.date_livraison_souhaitee || null,
      });
      afficherSucces(t("commandeDetail.commandeModifiee"));
      setDialogueEdition(false);
      charger();
    } catch (err) {
      definirErreur(err, t("commandeDetail.erreurModification"));
    } finally {
      editionRef.current = false;
      setEnCoursEdition(false);
    }
  };

  // RG33 : ajout d'une option de personnalisation sur-mesure au devis
  // (uniquement possible tant qu'il n'est pas validé — RG16).
  const gererAjoutOption = async (evenement) => {
    evenement.preventDefault();
    if (optionRef.current || !nouvelleOption.libelle.trim()) return;
    optionRef.current = true;
    setOptionEnCours(true);
    setErreur("");
    setErreursChamps({});
    try {
      await creerOptionDevis({
        devis: commande.devis.id,
        libelle: nouvelleOption.libelle,
        description: nouvelleOption.description || "",
        surcout_matiere: nouvelleOption.surcout_matiere || null,
        surcout_operation: nouvelleOption.surcout_operation || null,
      });
      afficherSucces(t("commandeDetail.optionAjoutee"));
      setNouvelleOption({ libelle: "", description: "", surcout_matiere: "", surcout_operation: "" });
      setAfficherFormOption(false);
      charger();
    } catch (err) {
      definirErreur(err, t("commandeDetail.erreurAjoutOption"));
    } finally {
      optionRef.current = false;
      setOptionEnCours(false);
    }
  };

  const gererSuppressionOption = async () => {
    if (!optionASupprimer || optionRef.current) return;
    optionRef.current = true;
    setErreur("");
    setErreursChamps({});
    setOptionEnCours(true);
    try {
      await supprimerOptionDevis(optionASupprimer.id);
      afficherSucces(t("commandeDetail.optionRetiree"));
      setOptionASupprimer(null);
      charger();
    } catch (err) {
      definirErreur(err, t("commandeDetail.erreurRetraitOption"));
    } finally {
      optionRef.current = false;
      setOptionEnCours(false);
    }
  };

  if (chargement) {
    return (
      <Box sx={{ display: "flex", justifyContent: "center", py: 6 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (!commande) {
    return (
      <Alert
        severity="error"
        action={<Button color="inherit" size="small" onClick={charger}>{t("commun.reessayer")}</Button>}
      >
        {erreur || t("commandeDetail.commandeIntrouvable")}
      </Alert>
    );
  }

  const devis = commande.devis;
  // L'annuaire n'est charge qu'a l'ouverture du dialogue ; on garantit neanmoins
  // que le client courant reste selectionnable et nomme dans la liste.
  const listeOrganismes = organismes.some((o) => o.id === commande.organisme)
    ? organismes
    : [{ id: commande.organisme, nom: commande.organisme_nom }, ...organismes];
  const organismeSelectionne = listeOrganismes.find(
    (o) => String(o.id) === String(formulaireEdition?.organisme)
  );
  // RG19 anticipe cote client : un organisme non particulier exige un delai.
  const delaiManquant = Boolean(
    formulaireEdition
    && !formulaireEdition.delai_contractuel
    && organismeSelectionne
    && organismeSelectionne.type !== "PARTICULIER"
  );
  const estimation = devis?.estimation_ia;
  const produitCatalogueNom = devis?.produit_catalogue
    ? produitsCatalogue.find((p) => p.id === devis.produit_catalogue)?.nom || t("commandeDetail.produitNumero", { id: devis.produit_catalogue })
    : null;

  return (
    <Box>
      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mb: 2.5, flexWrap: "wrap" }}>
        <Typography variant="h6" sx={{ fontWeight: 700 }}>
          {t("commandeDetail.titreCommande", { numero: commande.numero })}
        </Typography>
        <Chip
          label={tRef("statutsCommande", commande.statut, LIBELLES_STATUT_COMMANDE)}
          color={COULEURS_STATUT_COMMANDE[commande.statut] || "default"}
          size="small"
        />
      </Box>

      {erreur && <Alert severity="error" sx={{ mb: 2, wordBreak: "break-word" }}>{erreur}</Alert>}

      <Box sx={{ display: "flex", flexWrap: "wrap", gap: 3 }}>
        <Box sx={{ flex: "1 1 320px", minWidth: 280 }}>
          <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
            {t("devisDetail.informationsGenerales")}
          </Typography>
          <Box sx={{ mt: 0.5 }}>
            <LigneInfo libelle={t("devisDetail.organisme")} valeur={commande.organisme_nom} />
            <LigneInfo
              libelle={t("commandes.colonnes.nature")}
              valeur={tRef("naturesCommande", commande.nature, LIBELLES_NATURE_COMMANDE)}
            />
            <LigneInfo libelle={t("commandeDetail.typeDocument")} valeur={commande.type_document} />
            <LigneInfo libelle={t("commandes.colonnes.quantite")} valeur={formaterNombre(commande.quantite, locale)} />
            <LigneInfo libelle={t("commandeDetail.atelierPrevisionnel")} valeur={commande.atelier} />
            <LigneInfo
              libelle={t("commandes.colonnes.delai")}
              valeur={commande.delai_contractuel ? formaterDate(commande.delai_contractuel, locale) : "—"}
            />
            <LigneInfo
              libelle={t("commandeDetail.dateLivraisonSouhaitee")}
              valeur={commande.date_livraison_souhaitee ? formaterDate(commande.date_livraison_souhaitee, locale) : "—"}
            />
            <LigneInfo
              libelle={t("commandeDetail.dateCommande")}
              valeur={formaterDate(commande.date_commande, locale)}
            />
          </Box>

          {devis?.valide && peutGererDevis && (
            <Box sx={{ mt: 2.5 }}>
              {commande.a_un_dossier ? (
                <Button
                  variant="outlined"
                  fullWidth
                  onClick={() => { onClose?.(); navigate(`/dossiers`); }}
                >
                  {t("commandeDetail.voirDossier")}
                </Button>
              ) : commande.statut === "VALIDEE" ? (
                <Box>
                  <Button
                    variant="contained"
                    fullWidth
                    onClick={() => { setErreur(""); setConfirmationCreationDossier(true); }}
                    disabled={enCours}
                  >
                    {t("commandeDetail.creerDossier")}
                  </Button>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", textAlign: "center", mt: 0.75 }}
                  >
                    {t("commandeDetail.noteCreationDossier")}
                  </Typography>
                </Box>
              ) : (
                <Box>
                  <Button variant="contained" fullWidth disabled>
                    {t("commandeDetail.creerDossier")}
                  </Button>
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block", textAlign: "center", mt: 0.75 }}
                  >
                    {t("commandeDetail.dossierValideRequis")}
                  </Typography>
                </Box>
              )}
            </Box>
          )}

          {peutModifierCommande && (
            <Box sx={{ mt: 2.5 }}>
              <Button
                variant="outlined"
                fullWidth
                startIcon={<EditOutlinedIcon />}
                onClick={ouvrirDialogueEdition}
                disabled={enCoursEdition}
                sx={{ textTransform: "none" }}
              >
                {t("commandeDetail.modifierCommande")}
              </Button>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", textAlign: "center", mt: 0.75 }}
              >
                {t("commandeDetail.helperEdition")}
              </Typography>
            </Box>
          )}

          {peutAnnuler && (
            <Box sx={{ mt: 2.5 }}>
              <Button
                variant="outlined"
                color="error"
                fullWidth
                startIcon={<CancelOutlinedIcon />}
                onClick={() => { setErreur(""); setConfirmationAnnulation(true); }}
                disabled={enCours}
                sx={{ textTransform: "none" }}
              >
                {t("commandeDetail.annulerCommande")}
              </Button>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ display: "block", textAlign: "center", mt: 0.75 }}
              >
                {t("commandeDetail.helperAnnulation")}
              </Typography>
            </Box>
          )}
        </Box>

        <Divider orientation="vertical" flexItem sx={{ display: { xs: "none", sm: "block" } }} />

        <Box sx={{ flex: "2 1 380px", minWidth: 300 }}>
          <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
            {t("commandeDetail.sectionDevis")}
          </Typography>

          <Box sx={{ mt: 0.5 }}>
            {!devis && !peutGererDevis && (
              <Typography color="text.secondary">{t("commandeDetail.aucunDevis")}</Typography>
            )}

            {!devis && peutGererDevis && (
              <Box component="form" onSubmit={gererCreationDevis}>
                {chargementProduits && (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1, my: 1 }}>
                    <CircularProgress size={16} />
                    <Typography variant="body2" color="text.secondary">{t("catalogue.chargement")}</Typography>
                  </Box>
                )}
                {erreurProduits && (
                  <Alert
                    severity="warning"
                    sx={{ my: 1 }}
                    action={<Button color="inherit" size="small" onClick={chargerProduits}>{t("commun.reessayer")}</Button>}
                  >
                    {erreurProduits}
                  </Alert>
                )}
                {produitsCatalogue.length > 0 && (
                  <>
                    <TextField
                      select
                      label={t("commandeDetail.labelProduitCatalogue")}
                      value={produitCatalogueId}
                      onChange={(e) => gererChoixProduitCatalogue(e.target.value)}
                      fullWidth
                      margin="dense"
                      helperText={t("commandeDetail.helperProduitCatalogue")}
                    >
                      <MenuItem value="">{t("commandeDetail.horsCatalogueOption")}</MenuItem>
                      {produitsCatalogue.map((p) => (
                        <MenuItem key={p.id} value={p.id}>
                          {p.nom} — {p.famille_nom}
                        </MenuItem>
                      ))}
                    </TextField>
                    {produitCatalogueId && (
                      <Box sx={{ mt: 0.5 }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
                          {t("commandeDetail.labelComposants")}
                        </Typography>
                        {composantsProduitChoisi.length === 0 ? (
                          <Alert severity="warning" sx={{ mt: 0.5 }}>
                            {t("commandeDetail.erreurAucunComposant")}
                          </Alert>
                        ) : (
                          <Box sx={{ display: "flex", flexDirection: "column", mt: 0.5 }}>
                            {composantsProduitChoisi.map((composant) => (
                              <FormControlLabel
                                key={composant.id}
                                control={
                                  <Checkbox
                                    checked={composantsSelectionnes.includes(composant.id)}
                                    onChange={() => basculerComposant(composant.id)}
                                    disabled={Boolean(estimationCatalogue?.enCours)}
                                  />
                                }
                                label={t("commandeDetail.composantLabel", {
                                  ordre: composant.ordre,
                                  designation: composant.designation,
                                })}
                              />
                            ))}
                          </Box>
                        )}
                      </Box>
                    )}
                    {estimationCatalogue?.enCours && (
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, my: 1 }}>
                        <CircularProgress size={16} />
                        <Typography variant="body2" color="text.secondary">
                          {t("commandeDetail.calculEnCours")}
                        </Typography>
                      </Box>
                    )}
                    {estimationCatalogue?.donnees && (
                      <>
                        <Alert severity="success" sx={{ my: 1 }}>
                          {t("commandeDetail.prixCalcule", {
                            n: estimationCatalogue.donnees.quantite,
                            s: estimationCatalogue.donnees.quantite > 1 ? "s" : "",
                            montant: formaterNombre(estimationCatalogue.donnees.prix_revient_catalogue, locale),
                          })}
                        </Alert>
                        {/* Module 4 (décision Q4) : prix de revient ramené à
                            l'exemplaire, en lecture et à titre indicatif. */}
                        {donneesEstimation.prix_revient_par_exemplaire != null && (
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                            {`${t("devisDetail.prixRevientExemplaire")} : ${formaterNombre(
                              donneesEstimation.prix_revient_par_exemplaire,
                              locale
                            )} Ar`}
                          </Typography>
                        )}
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                          {dureeProductionCalculee > 0
                            ? t("commandeDetail.dureeCalculee", { jours: dureeProductionCalculee })
                            : t("commandeDetail.dureeNonDeterminable")}
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                          {t("commandeDetail.remarquesParComposant")}
                        </Typography>
                        {(estimationCatalogue.donnees.detail_composants || []).map((c) => (
                          <TextField
                            key={c.composant_id}
                            size="small"
                            label={t("commandeDetail.composantLabel", { ordre: c.ordre, designation: c.designation })}
                            value={remarquesLignes[c.composant_id] || ""}
                            onChange={(e) => setRemarquesLignes((s) => ({ ...s, [c.composant_id]: e.target.value }))}
                            fullWidth
                            margin="dense"
                            slotProps={{ htmlInput: { maxLength: 255 } }}
                          />
                        ))}
                      </>
                    )}
                    {estimationCatalogue?.erreur && (
                      <Alert
                        severity="warning"
                        sx={{ my: 1 }}
                        action={
                          <Button color="inherit" size="small" onClick={() => gererChoixProduitCatalogue(produitCatalogueId)}>
                            {t("commun.reessayer")}
                          </Button>
                        }
                      >
                        {estimationCatalogue.erreur}
                      </Alert>
                    )}
                  </>
                )}

                <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                  <TextField
                    label={t("commandeDetail.labelPrixRevient")}
                    type="number"
                    value={prixRevient}
                    onChange={(e) => setPrixRevient(e.target.value)}
                    required={!produitCatalogueId}
                    disabled={Boolean(produitCatalogueId)}
                    fullWidth
                    margin="dense"
                    error={Boolean(erreursChamps.prix_revient)}
                    helperText={
                      erreursChamps.prix_revient
                      || (produitCatalogueId ? t("commandeDetail.helperPrixRevientAuto") : undefined)
                    }
                    slotProps={{ htmlInput: { min: 0, step: "0.01", max: "9999999999.99" } }}
                  />
                  <TextField
                    label={t("commandeDetail.labelPrixVente")}
                    type="number"
                    value={prixVente}
                    onChange={(e) => setPrixVente(e.target.value)}
                    required
                    fullWidth
                    margin="dense"
                    error={Boolean(erreursChamps.prix_vente)}
                    helperText={erreursChamps.prix_vente || plagePrixCreation || undefined}
                    slotProps={{ htmlInput: { min: 0, step: "0.01", max: "9999999999.99" } }}
                  />
                </Stack>
                {produitCatalogueId ? (
                  <TextField
                    label={t("commandeDetail.labelDureeProduction")}
                    type="number"
                    value={dureeProductionCalculee ?? ""}
                    fullWidth
                    margin="dense"
                    slotProps={{ htmlInput: { readOnly: true, min: 0 } }}
                    helperText={
                      estimationCatalogue?.enCours
                        ? t("commandeDetail.calculEnCours")
                        : (dureeProductionCalculee > 0
                          ? t("commandeDetail.helperDureeAuto")
                          : t("commandeDetail.dureeNonDeterminable"))
                    }
                  />
                ) : (
                  <TextField
                    label={t("commandeDetail.labelDureeProduction")}
                    type="number"
                    value={dureeProduction}
                    onChange={(e) => setDureeProduction(e.target.value)}
                    fullWidth
                    margin="dense"
                    slotProps={{ htmlInput: { min: 1 } }}
                  />
                )}

                <FormControlLabel
                  sx={{ mt: 1 }}
                  control={
                    <Checkbox
                      checked={pluriannuel}
                      onChange={(e) => setPluriannuel(e.target.checked)}
                    />
                  }
                  label={t("commandeDetail.labelPluriannuel")}
                />

                {pluriannuel && (
                  <>
                    <TextField
                      select
                      label={t("commandeDetail.labelDureeContrat")}
                      value={dureeContratAnnees}
                      onChange={(e) => setDureeContratAnnees(Number(e.target.value))}
                      fullWidth
                      margin="dense"
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <MenuItem key={n} value={n}>
                          {t("commandeDetail.annees", { n, s: n > 1 ? "s" : "" })}
                        </MenuItem>
                      ))}
                    </TextField>
                    <Alert severity="info" sx={{ mt: 1 }}>
                      {t("commandeDetail.alertePluriannuel")}
                    </Alert>
                  </>
                )}

                <Button
                  type="submit"
                  variant="contained"
                  sx={{ mt: 2 }}
                  disabled={enCours || Boolean(estimationCatalogue?.enCours)}
                  startIcon={enCours ? <CircularProgress size={16} color="inherit" /> : undefined}
                >
                  {enCours ? t("commandeDetail.creationEnCours") : t("commandeDetail.creerDevis")}
                </Button>
              </Box>
            )}

            {devis && (
              <>
                <LigneInfo
                  libelle={t("devisDetail.produitCatalogue")}
                  valeur={produitCatalogueNom || t("commandeDetail.horsCatalogue")}
                />
                <LigneInfo libelle={t("devisDetail.prixRevient")} valeur={`${formaterNombre(devis.prix_revient, locale)} Ar`} />
                <LigneInfo libelle={t("devisDetail.prixVente")} valeur={`${formaterNombre(devis.prix_vente, locale)} Ar`} />
                <LigneInfo libelle={t("devisDetail.dureeProduction")} valeur={`${devis.duree_production} ${t("devisDetail.jours")}`} />
                <LigneInfo
                  libelle={t("devisDetail.dateDevis")}
                  valeur={formaterDate(devis.date_devis, locale)}
                />
                <LigneInfo
                  libelle={t("devisDetail.statut")}
                  valeur={devis.valide ? t("devisDetail.chipValide") : t("commandeDetail.enAttenteValidation")}
                />
                {devis.options_ajustees && Object.keys(devis.options_ajustees).length > 0 && (
                  <LigneInfo
                    libelle={t("commandeDetail.optionsAjustees")}
                    valeur={JSON.stringify(devis.options_ajustees)}
                  />
                )}

                {devis.pluriannuel && (
                  <>
                    <Divider sx={{ my: 1.5 }} />
                    <Typography variant="subtitle2" sx={{ mb: 1 }}>
                      {t("commandeDetail.marchePluriannuel")}
                    </Typography>
                    <LigneInfo libelle={t("commandeDetail.dureeContrat")} valeur={t("commandeDetail.ans", { n: devis.duree_contrat_annees })} />
                    <LigneInfo
                      libelle={t("commandeDetail.tauxInflation")}
                      valeur={devis.taux_inflation_projete ? `${devis.taux_inflation_projete} %` : "—"}
                    />
                  </>
                )}

                {devis.lignes_devis?.length > 0 && (
                  <>
                    <Divider sx={{ my: 1.5 }} />
                    <Typography variant="subtitle2" sx={{ mb: 1 }}>
                      {t("commandeDetail.lignesTitre")}
                    </Typography>
                    {devis.lignes_devis.map((l) => (
                      <Box
                        key={l.id}
                        sx={{ mb: 1, p: 1, borderRadius: 1, border: "1px solid", borderColor: "divider" }}
                      >
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>
                          {t("commandeDetail.composantLabel", { ordre: l.composant_ordre, designation: l.composant_designation })}
                        </Typography>
                        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 2, mt: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">
                            {t("commandeDetail.matieres")} : {formaterNombre(l.cout_matiere_estime, locale)} Ar
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {t("commandeDetail.operations")} : {formaterNombre(l.cout_operation_estime, locale)} Ar
                          </Typography>
                          <Typography variant="caption" sx={{ fontWeight: 700 }}>
                            {t("commandeDetail.total")} : {formaterNombre(l.cout_total_estime, locale)} Ar
                          </Typography>
                        </Box>
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          {t("commandeDetail.dontFixeVariable", {
                            fixe: formaterNombre(l.part_fixe_amortie, locale),
                            variable: formaterNombre(l.part_variable, locale),
                          })}
                        </Typography>
                        {l.remarque && (
                          <Typography variant="caption" sx={{ display: "block", mt: 0.5, fontStyle: "italic" }}>
                            {t("commandeDetail.remarqueLigne", { remarque: l.remarque })}
                          </Typography>
                        )}

                        {/* RG39 : détail matière/opération */}
                        {(devis.lignes_matiere_detail?.some((m) => m.ligne_devis === l.id) ||
                          devis.lignes_operation_detail?.some((o) => o.ligne_devis === l.id)) && (
                          <Box sx={{ mt: 1, pl: 1, borderLeft: "2px solid", borderColor: "divider" }}>
                            {devis.lignes_matiere_detail
                              ?.filter((m) => m.ligne_devis === l.id)
                              .map((m) => (
                                <Typography key={`m-${m.id}`} variant="caption" color="text.secondary" sx={{ display: "block" }}>
                                  {t("commandeDetail.detailMatiere", {
                                    designation: m.article_designation,
                                    quantite: m.quantite_estimee,
                                    unite: m.unite || "",
                                    cout: formaterNombre(m.cout_estime, locale),
                                  })}
                                </Typography>
                              ))}
                            {devis.lignes_operation_detail
                              ?.filter((o) => o.ligne_devis === l.id)
                              .map((o) => (
                                <Typography key={`o-${o.id}`} variant="caption" color="text.secondary" sx={{ display: "block" }}>
                                  {t("commandeDetail.detailOperation", {
                                    ordre: o.ordre_execution,
                                    poste: o.poste_nom,
                                    temps: o.temps_estime,
                                    cout: formaterNombre(o.cout_estime, locale),
                                  })}
                                </Typography>
                              ))}
                          </Box>
                        )}
                      </Box>
                    ))}
                    <BoutonExport
                      surPdf={async () => {
                        const { exporterPDF, metaEdition, colonne, colonnePerso } = await import("../../utils/exportateur");
                        const c = commande;
                        const cols = [
                          colonnePerso(t("commandeDetail.colComposant"), (l) => `${l.composant_ordre} — ${l.composant_designation}`),
                          colonnePerso(t("commandeDetail.colMatiereAr"), (l) => formaterNombre(l.cout_matiere_estime, locale), "right"),
                          colonnePerso(t("commandeDetail.colOperationsAr"), (l) => formaterNombre(l.cout_operation_estime, locale), "right"),
                          colonnePerso(t("commandeDetail.colTotalAr"), (l) => formaterNombre(l.cout_total_estime, locale), "right"),
                          colonnePerso(t("commandeDetail.colFixeAmorti"), (l) => formaterNombre(l.part_fixe_amortie, locale), "right"),
                          colonnePerso(t("commandeDetail.colVariable"), (l) => formaterNombre(l.part_variable, locale), "right"),
                          colonne(t("commandeDetail.colRemarque"), "remarque", "left"),
                        ];
                        const meta = [
                          { libelle: t("commandeDetail.metaCommande"), valeur: c.numero },
                          { libelle: t("devisDetail.organisme"), valeur: c.organisme_nom },
                          { libelle: t("commandeDetail.metaDate"), valeur: formaterDateLongue(c.date_commande, locale) },
                          { libelle: t("commandes.colonnes.quantite"), valeur: formaterNombre(c.quantite, locale) },
                          { libelle: t("commandeDetail.metaAtelier"), valeur: c.atelier },
                          {
                            libelle: t("commandeDetail.metaDelai"),
                            valeur: c.delai_contractuel ? formaterDate(c.delai_contractuel, locale) : "—",
                          },
                          {
                            libelle: t("commandes.form.livraisonSouhaitee"),
                            valeur: c.date_livraison_souhaitee
                              ? formaterDate(c.date_livraison_souhaitee, locale)
                              : "—",
                          },
                          ...metaEdition(devis.lignes_devis.length, t("commandeDetail.prefixeDocument"), t, locale),
                        ];
                        await exporterPDF({
                          fichier: `Devis_${c.numero}_${Date.now()}.pdf`,
                          titre: t("commandeDetail.titreExport", { numero: c.numero }),
                          sousTitre: produitCatalogueNom || t("commandeDetail.horsCatalogueCourt"),
                          meta,
                          colonnes: cols,
                          lignes: devis.lignes_devis,
                          note: t("commandeDetail.notePrix", {
                            revient: formaterNombre(devis.prix_revient, locale),
                            vente: formaterNombre(devis.prix_vente, locale),
                            duree: devis.duree_production,
                          }),
                          signatures: [
                            { titre: t("export.signatureAgentSdo"), nom: "" },
                            { titre: t("export.signatureValidation"), nom: devis.valide ? t("export.etatValide") : t("export.etatEnAttente") },
                          ],
                        });
                      }}
                      surWord={async () => {
                        const { exporterWord, metaEdition, colonne, colonnePerso } = await import("../../utils/exportateur");
                        const c = commande;
                        const cols = [
                          colonnePerso(t("commandeDetail.colComposant"), (l) => `C${l.composant_ordre} — ${l.composant_designation}`),
                          colonnePerso(t("commandeDetail.colTotalAr"), (l) => formaterNombre(l.cout_total_estime, locale), "right"),
                          colonnePerso(t("commandeDetail.colFixeVariable"), (l) => `${formaterNombre(l.part_fixe_amortie, locale)} / ${formaterNombre(l.part_variable, locale)}`, "center"),
                          colonne(t("commandeDetail.colRemarque"), "remarque", "left"),
                        ];
                        await exporterWord({
                          fichier: `Devis_${c.numero}_${Date.now()}.docx`,
                          titre: t("commandeDetail.titreExport", { numero: c.numero }),
                          sousTitre: produitCatalogueNom || t("commandeDetail.horsCatalogueCourt"),
                          meta: [
                            { libelle: t("commandeDetail.metaCommande"), valeur: c.numero },
                            { libelle: t("devisDetail.organisme"), valeur: c.organisme_nom },
                            { libelle: t("commandes.colonnes.quantite"), valeur: formaterNombre(c.quantite, locale) },
                            {
                              libelle: t("commandeDetail.metaDelai"),
                              valeur: c.delai_contractuel ? formaterDate(c.delai_contractuel, locale) : "—",
                            },
                            {
                              libelle: t("commandes.form.livraisonSouhaitee"),
                              valeur: c.date_livraison_souhaitee
                                ? formaterDate(c.date_livraison_souhaitee, locale)
                                : "—",
                            },
                            { libelle: t("commandeDetail.metaPrixRevient"), valeur: `${formaterNombre(devis.prix_revient, locale)} Ar` },
                            { libelle: t("commandeDetail.metaPrixVente"), valeur: `${formaterNombre(devis.prix_vente, locale)} Ar` },
                            ...metaEdition(devis.lignes_devis.length, t("commandeDetail.prefixeDocument"), t, locale),
                          ],
                          colonnes: cols,
                          lignes: devis.lignes_devis,
                          note: t("commandeDetail.noteDuree", {
                            duree: devis.duree_production,
                            statut: devis.valide ? t("export.etatValide") : t("commandeDetail.enAttenteValidation"),
                          }),
                        });
                      }}
                      libelle={t("commandeDetail.exporterDevis")}
                      taille="small"
                    />
                  </>
                )}

                <Divider sx={{ my: 1.5 }} />
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  {t("commandeDetail.estimationIA")}
                </Typography>
                {estimation ? (
                  <>
                    <LigneInfo libelle={t("devisDetail.prixPredit")} valeur={`${formaterNombre(estimation.prix_predit, locale)} Ar`} />
                    <LigneInfo libelle={t("devisDetail.dureePredite")} valeur={`${estimation.duree_predite} ${t("devisDetail.jours")}`} />
                    <LigneInfo libelle={t("commandeDetail.versionModele")} valeur={estimation.version_modele} />
                    <LigneInfo libelle={t("devisDetail.methode")} valeur={estimation.methode || "—"} />
                    <LigneInfo
                      libelle={t("devisDetail.scoreConfiance")}
                      valeur={estimation.score_confiance != null ? `${estimation.score_confiance}` : "—"}
                    />
                    <LigneInfo
                      libelle={t("devisDetail.dateEstimation")}
                      valeur={formaterDateHeure(estimation.date_estimation, locale)}
                    />
                  </>
                ) : (
                  <Alert severity="info" sx={{ my: 1 }}>
                    {t("commandeDetail.estimationIAAbsente")}
                  </Alert>
                )}

                {/* RG33 : options de personnalisation */}
                <Divider sx={{ my: 1.5 }} />
                <Typography variant="subtitle2" sx={{ mb: 1 }}>
                  {t("devisDetail.optionsPersonnalisation")}
                </Typography>
                {devis.options?.length > 0 ? (
                  devis.options.map((o) => (
                    <Box
                      key={o.id}
                      sx={{
                        display: "flex", justifyContent: "space-between", alignItems: "flex-start",
                        mb: 1, p: 1, borderRadius: 1, border: "1px solid", borderColor: "divider",
                      }}
                    >
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{o.libelle}</Typography>
                        {o.description && (
                          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                            {o.description}
                          </Typography>
                        )}
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          {t("commandeDetail.surcoutMatiere")} : {o.surcout_matiere ? `${formaterNombre(o.surcout_matiere, locale)} Ar` : "—"}
                          {" — "}
                          {t("commandeDetail.surcoutOperation")} : {o.surcout_operation ? `${formaterNombre(o.surcout_operation, locale)} Ar` : "—"}
                          {" — "}
                          {t("commandeDetail.total")} : {formaterNombre(o.surcout_total, locale)} Ar
                        </Typography>
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                          {t("commandeDetail.ajouteeLe", { date: formaterDate(o.date_ajout, locale) })}
                        </Typography>
                      </Box>
                      {!devis.valide && peutGererDevis && (
                        <IconButton
                          size="small"
                          onClick={() => { setErreur(""); setOptionASupprimer(o); }}
                          disabled={optionEnCours}
                          aria-label={t("commandeDetail.retirerOptionAria", { libelle: o.libelle })}
                        >
                          <DeleteOutlineIcon fontSize="small" />
                        </IconButton>
                      )}
                    </Box>
                  ))
                ) : (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    {t("commandeDetail.aucuneOption")}
                  </Typography>
                )}

                {!devis.valide && peutGererDevis && (
                  <>
                    <Button
                      size="small"
                      onClick={() => setAfficherFormOption((v) => !v)}
                      startIcon={<AddCircleOutlinedIcon fontSize="small" />}
                    >
                      {afficherFormOption ? t("commun.annuler") : t("commandeDetail.ajouterOption")}
                    </Button>
                    {afficherFormOption && (
                      <Box
                        component="form"
                        onSubmit={gererAjoutOption}
                        sx={{ mt: 1, p: 1.5, bgcolor: "action.hover", borderRadius: 1.5 }}
                      >
                        <TextField
                          label={t("commandeDetail.labelLibelleOption")}
                          size="small"
                          fullWidth
                          margin="dense"
                          value={nouvelleOption.libelle}
                          onChange={(e) => setNouvelleOption((v) => ({ ...v, libelle: e.target.value }))}
                          required
                          error={Boolean(erreursChamps.libelle)}
                          helperText={erreursChamps.libelle}
                          slotProps={{ htmlInput: { maxLength: 100 } }}
                        />
                        <TextField
                          label={t("commandeDetail.labelDescription")}
                          size="small"
                          fullWidth
                          margin="dense"
                          value={nouvelleOption.description}
                          onChange={(e) => setNouvelleOption((v) => ({ ...v, description: e.target.value }))}
                          error={Boolean(erreursChamps.description)}
                          helperText={erreursChamps.description}
                        />
                        <Stack direction="row" spacing={2}>
                          <TextField
                            label={t("commandeDetail.labelSurcoutMatiere")}
                            type="number"
                            size="small"
                            margin="dense"
                            fullWidth
                            value={nouvelleOption.surcout_matiere}
                            onChange={(e) => setNouvelleOption((v) => ({ ...v, surcout_matiere: e.target.value }))}
                            error={Boolean(erreursChamps.surcout_matiere)}
                            helperText={erreursChamps.surcout_matiere}
                            slotProps={{ htmlInput: { min: 0, step: "0.01", max: "9999999999.99" } }}
                          />
                          <TextField
                            label={t("commandeDetail.labelSurcoutOperation")}
                            type="number"
                            size="small"
                            margin="dense"
                            fullWidth
                            value={nouvelleOption.surcout_operation}
                            onChange={(e) => setNouvelleOption((v) => ({ ...v, surcout_operation: e.target.value }))}
                            error={Boolean(erreursChamps.surcout_operation)}
                            helperText={erreursChamps.surcout_operation}
                            slotProps={{ htmlInput: { min: 0, step: "0.01", max: "9999999999.99" } }}
                          />
                        </Stack>
                        <Button type="submit" size="small" variant="outlined" sx={{ mt: 1 }} disabled={optionEnCours}>
                          {optionEnCours ? t("commandeDetail.ajoutEnCours") : t("commandeDetail.ajouter")}
                        </Button>
                      </Box>
                    )}
                  </>
                )}

                {/* Raccourcis commerciaux : masqués aux profils en lecture seule. */}
                {peutGererDevis && (
                  <Stack direction="row" spacing={1} sx={{ mt: 2, flexWrap: "wrap" }} useFlexGap>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => {
                      onClose?.();
                      navigate(`/devis/${devis.id}`);
                    }}
                    sx={{ textTransform: "none" }}
                  >
                    {t("commandeDetail.ouvrirFicheDevis")}
                  </Button>
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => {
                      onClose?.();
                      navigate(
                        estimation?.id
                          ? `/estimations/${estimation.id}`
                          : `/estimations?commande=${commande.id}`
                      );
                    }}
                    sx={{ textTransform: "none" }}
                  >
                    {estimation?.id
                      ? t("commandeDetail.ouvrirEstimation")
                      : t("commandeDetail.ouvrirEstimationsCommande")}
                  </Button>
                </Stack>
                )}

                {!devis.valide && peutGererDevis && (
                  <Button
                    variant="contained"
                    color="success"
                    sx={{ mt: 2 }}
                    onClick={() => { setErreur(""); setConfirmationValidationDevis(true); }}
                    disabled={enCours}
                  >
                    {t("devisDetail.validerDevis")}
                  </Button>
                )}
              </>
            )}
          </Box>
        </Box>
      </Box>

      <Dialog
        open={dialogueEdition}
        onClose={() => { if (!editionRef.current) setDialogueEdition(false); }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle sx={{ fontWeight: 700 }}>
          {t("commandeDetail.dialogEditionTitre")}
        </DialogTitle>
        <Box component="form" onSubmit={gererEnregistrementCommande}>
          <DialogContent dividers>
            {formulaireEdition && (
              <Stack spacing={2} sx={{ mt: 0.5 }}>
                {erreur && <Alert severity="error">{erreur}</Alert>}
                {chargementOrganismes && (
                  <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                    <CircularProgress size={16} />
                    <Typography variant="body2" color="text.secondary">
                      {t("catalogue.chargement")}
                    </Typography>
                  </Box>
                )}
                {erreurOrganismes && (
                  <Alert
                    severity="warning"
                    action={
                      <Button color="inherit" size="small" onClick={chargerOrganismes}>
                        {t("commun.reessayer")}
                      </Button>
                    }
                  >
                    {erreurOrganismes}
                  </Alert>
                )}
                <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                  <TextField
                    select
                    label={t("commandes.form.organismeClient")}
                    value={formulaireEdition.organisme}
                    onChange={(e) => setFormulaireEdition((f) => ({ ...f, organisme: e.target.value }))}
                    fullWidth
                    required
                    disabled={chargementOrganismes}
                    error={Boolean(erreursChamps.organisme)}
                    helperText={erreursChamps.organisme}
                  >
                    {listeOrganismes.map((org) => (
                      <MenuItem key={org.id} value={String(org.id)}>
                        {org.nom}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    label={t("commandes.form.quantite")}
                    type="number"
                    value={formulaireEdition.quantite}
                    onChange={(e) => setFormulaireEdition((f) => ({ ...f, quantite: e.target.value }))}
                    fullWidth
                    required
                    error={Boolean(erreursChamps.quantite)}
                    helperText={erreursChamps.quantite}
                    slotProps={{ htmlInput: { min: 1, step: 1 } }}
                  />
                </Stack>

                <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                  <TextField
                    select
                    label={t("commandes.form.natureCommande")}
                    value={formulaireEdition.nature}
                    onChange={(e) => setFormulaireEdition((f) => ({ ...f, nature: e.target.value }))}
                    fullWidth
                    error={Boolean(erreursChamps.nature)}
                    helperText={erreursChamps.nature || t("commandes.form.helperNature")}
                  >
                    {["SUR_CONFECTION", "STANDARDISEE"].map((code) => (
                      <MenuItem key={code} value={code}>
                        {t(`naturesCommande.${code}`)}
                      </MenuItem>
                    ))}
                  </TextField>
                  <TextField
                    select
                    label={t("commandes.form.typeDocument")}
                    value={formulaireEdition.type_document}
                    onChange={(e) => setFormulaireEdition((f) => ({ ...f, type_document: e.target.value }))}
                    fullWidth
                    error={Boolean(erreursChamps.type_document)}
                    helperText={erreursChamps.type_document}
                  >
                    {CODES_TYPE_DOCUMENT.map((code) => (
                      <MenuItem key={code} value={code}>
                        {t(`commandes.form.typesDocument.${code}`)}
                      </MenuItem>
                    ))}
                  </TextField>
                </Stack>

                <TextField
                  select
                  label={t("commandes.form.atelierPrevisionnel")}
                  value={formulaireEdition.atelier}
                  onChange={(e) => setFormulaireEdition((f) => ({ ...f, atelier: e.target.value }))}
                  fullWidth
                  error={Boolean(erreursChamps.atelier)}
                  helperText={erreursChamps.atelier}
                >
                  {["SPA", "SPB"].map((code) => (
                    <MenuItem key={code} value={code}>
                      {code} — {t(`commandes.form.ateliers.${code}`)}
                    </MenuItem>
                  ))}
                </TextField>

                <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                  <TextField
                    label={t("commandes.form.delaiContractuel")}
                    type="date"
                    value={formulaireEdition.delai_contractuel}
                    onChange={(e) => setFormulaireEdition((f) => ({ ...f, delai_contractuel: e.target.value }))}
                    fullWidth
                    required={delaiManquant}
                    error={Boolean(erreursChamps.delai_contractuel)}
                    slotProps={{ inputLabel: { shrink: true } }}
                    helperText={erreursChamps.delai_contractuel || t("commandes.form.helperDelai")}
                  />
                  <TextField
                    label={t("commandes.form.livraisonSouhaitee")}
                    type="date"
                    value={formulaireEdition.date_livraison_souhaitee}
                    onChange={(e) => setFormulaireEdition((f) => ({ ...f, date_livraison_souhaitee: e.target.value }))}
                    fullWidth
                    error={Boolean(erreursChamps.date_livraison_souhaitee)}
                    slotProps={{ inputLabel: { shrink: true } }}
                    helperText={erreursChamps.date_livraison_souhaitee || t("commandes.form.helperLivraison")}
                  />
                </Stack>

                {delaiManquant && <Alert severity="warning">{t("commandeDetail.alerteDelaiRequis")}</Alert>}
              </Stack>
            )}
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button
              onClick={() => setDialogueEdition(false)}
              color="inherit"
              disabled={enCoursEdition}
              sx={{ textTransform: "none" }}
            >
              {t("commun.annuler")}
            </Button>
            <Button
              type="submit"
              variant="contained"
              disabled={
                enCoursEdition
                || delaiManquant
                || !formulaireEdition?.organisme
                || !formulaireEdition?.quantite
              }
            >
              {enCoursEdition ? t("commun.traitement") : t("commun.enregistrer")}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <ConfirmDialog
        ouvert={confirmationValidationDevis}
        titre={t("devisDetail.validerCeDevis")}
        message={t("devisDetail.messageValidation")}
        icone={<FactCheckIcon sx={{ fontSize: 24 }} />}
        couleur="success"
        texteConfirmer={t("devisDetail.valider")}
        enCours={enCours}
        erreur={erreur}
        onConfirmer={gererValidationDevis}
        onAnnuler={() => setConfirmationValidationDevis(false)}
      />

      <ConfirmDialog
        ouvert={confirmationCreationDossier}
        titre={t("commandeDetail.creerDossierTitre")}
        message={t("commandeDetail.creerDossierMessage")}
        icone={<FolderOpenIcon sx={{ fontSize: 24 }} />}
        couleur="primary"
        texteConfirmer={t("commandeDetail.creerDossierConfirmer")}
        enCours={enCours}
        erreur={erreur}
        onConfirmer={gererCreationDossier}
        onAnnuler={() => setConfirmationCreationDossier(false)}
      />

      <ConfirmDialog
        ouvert={confirmationAnnulation}
        titre={t("commandeDetail.annulerTitre")}
        message={t("commandeDetail.annulerMessage", { numero: commande.numero })}
        icone={<CancelOutlinedIcon sx={{ fontSize: 24 }} />}
        couleur="error"
        texteConfirmer={t("commandeDetail.annulerConfirmer")}
        enCours={enCours}
        erreur={erreur}
        onConfirmer={gererAnnulation}
        onAnnuler={() => setConfirmationAnnulation(false)}
      />

      <ConfirmDialog
        ouvert={Boolean(optionASupprimer)}
        titre={t("commandeDetail.retirerOptionTitre")}
        message={t("commandeDetail.retirerOptionMessage", { libelle: optionASupprimer?.libelle || "—" })}
        icone={<DeleteOutlineIcon sx={{ fontSize: 24 }} />}
        couleur="error"
        texteConfirmer={t("commandeDetail.retirerOptionConfirmer")}
        enCours={optionEnCours}
        erreur={erreur}
        onConfirmer={gererSuppressionOption}
        onAnnuler={() => setOptionASupprimer(null)}
      />
    </Box>
  );
}