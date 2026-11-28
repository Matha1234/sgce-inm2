import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Checkbox, Chip, CircularProgress,
  Dialog, DialogActions, DialogContent, DialogTitle, Divider, FormControlLabel,
  Grid, IconButton, Stack, Table, TableBody, TableCell, TableHead, TableRow,
  TextField, Typography,
} from "@mui/material";
import RequestQuoteIcon from "@mui/icons-material/RequestQuote";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import PsychologyIcon from "@mui/icons-material/Psychology";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import CloseIcon from "@mui/icons-material/Close";
import SaveIcon from "@mui/icons-material/Save";
import { useNavigate, useParams } from "react-router-dom";

import {
  modifierDevis, modifierLigneMatiereDevis, modifierLigneOperationDevis,
  modifierOptionDevis, recupererDevis, recupererCommande,
  supprimerLigneMatiereDevis, supprimerLigneOperationDevis, supprimerOptionDevis,
} from "../api/commandesApi";
import PageHeader from "../components/common/PageHeader";
import ConfirmDialog from "../components/common/ConfirmDialog";
import BoutonExport from "../components/common/BoutonExport";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDateHeure, formaterNombre, VALEUR_VIDE } from "../i18n/formatters";
import { decrirePlagePrix } from "../utils/prix";
import { messageErreurApi } from "../utils/erreursApi";

function LigneInfo({ libelle, valeur }) {
  return (
    <Box
      sx={{
        display: "flex",
        justifyContent: "space-between",
        gap: 2,
        py: 0.75,
        borderBottom: "1px solid",
        borderColor: "divider",
      }}
    >
      <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 600 }}>
        {libelle}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 700, textAlign: "right" }}>
        {valeur ?? VALEUR_VIDE}
      </Typography>
    </Box>
  );
}

/**
 * Regroupe les lignes de détail RG39 par LigneDevis.
 *
 * Le serveur renvoie `lignes_matiere_detail` et `lignes_operation_detail` en
 * liste plate (chaque élément porte `ligne_devis`) : sans index, l'affichage
 * par composant aurait coûté un balayage complet de la liste par ligne de
 * devis. Ces données étaient déjà transmises et ignorées par l'interface
 * (P3.1) — l'Agent SDO ne voyait jamais la décomposition du prix de revient.
 */
function indexerParLigneDevis(detail) {
  const index = new Map();
  for (const ligne of detail || []) {
    const cle = ligne.ligne_devis;
    if (!index.has(cle)) index.set(cle, []);
    index.get(cle).push(ligne);
  }
  return index;
}

export default function DevisDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { afficherSucces, afficherErreur } = useNotifier();
  const { t, locale } = useLangue();

  // Formatage du montant et de la date selon la langue affichée.
  const formaterMontant = (v) =>
    v == null || v === "" ? VALEUR_VIDE : `${formaterNombre(v, locale)} Ar`;
  const formaterNombreSimple = (v) => (v == null || v === "" ? VALEUR_VIDE : formaterNombre(v, locale));
  const formaterDate = (v) => formaterDateHeure(v, locale);

  const [devis, setDevis] = useState(null);
  const [commande, setCommande] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [chargementCommande, setChargementCommande] = useState(false);
  const [erreurCommande, setErreurCommande] = useState("");
  const [confirmationValidation, setConfirmationValidation] = useState(false);
  const [enCours, setEnCours] = useState(false);

  // Édition du devis elle-même (UC-13 : « modifie un devis tant qu'il n'est
  // pas validé ») : ces champs étaient calculés à la création puis figés,
  // faute d'interface — `modifierDevis` ne servait qu'à poser `valide`.
  const [dialogueDevis, setDialogueDevis] = useState(false);
  const [formulaireDevis, setFormulaireDevis] = useState(null);
  const [enCoursDevis, setEnCoursDevis] = useState(false);

  // Ajustement d'une ligne matière ou d'une ligne opération (RG39).
  const [ligneEnEdition, setLigneEnEdition] = useState(null);
  const [valeurEnEdition, setValeurEnEdition] = useState("");
  const [enCoursLigne, setEnCoursLigne] = useState(false);

  // Suppression (ligne de détail ou option) : confirmation systématique,
  // car l'action recalcule le prix de revient du devis entier.
  const [confirmationSuppression, setConfirmationSuppression] = useState(null);

  // Ajustement d'une option de personnalisation (RG33).
  const [optionEnEdition, setOptionEnEdition] = useState(null);
  const [enCoursOption, setEnCoursOption] = useState(false);

  const chargerCommande = useCallback(async (commandeId) => {
    if (!commandeId) {
      setCommande(null);
      setErreurCommande("");
      return;
    }
    setChargementCommande(true);
    setErreurCommande("");
    try {
      setCommande(await recupererCommande(commandeId));
    } catch (err) {
      setCommande(null);
      setErreurCommande(messageErreurApi(err, t, {
        repli: t("devisDetail.erreurCommande"),
      }));
    } finally {
      setChargementCommande(false);
    }
  }, [t]);

  const charger = useCallback(async () => {
    setChargement(true);
    setErreur("");
    try {
      const d = await recupererDevis(id);
      setDevis(d);
      await chargerCommande(d.commande);
    } catch (err) {
      setErreur(messageErreurApi(err, t, { repli: t("devisDetail.erreurChargement") }));
      setDevis(null);
      setCommande(null);
      setErreurCommande("");
    } finally {
      setChargement(false);
    }
  }, [chargerCommande, id, t]);

  useEffect(() => {
    let actif = true;
    const chargerInitial = async () => {
      try {
        const d = await recupererDevis(id);
        if (!actif) return;
        setDevis(d);
        if (d.commande) {
          setChargementCommande(true);
          try {
            const commandeChargee = await recupererCommande(d.commande);
            if (actif) setCommande(commandeChargee);
          } catch (err) {
            if (actif) {
              setCommande(null);
              setErreurCommande(messageErreurApi(err, t, {
                repli: t("devisDetail.erreurCommande"),
              }));
            }
          } finally {
            if (actif) setChargementCommande(false);
          }
        }
      } catch (err) {
        if (actif) {
          setErreur(messageErreurApi(err, t, { repli: t("devisDetail.erreurChargement") }));
          setDevis(null);
          setCommande(null);
          setErreurCommande("");
        }
      } finally {
        if (actif) setChargement(false);
      }
    };
    chargerInitial();
    return () => { actif = false; };
  }, [id, t]);

  const matieresParLigne = useMemo(
    () => indexerParLigneDevis(devis?.lignes_matiere_detail),
    [devis]
  );
  const operationsParLigne = useMemo(
    () => indexerParLigneDevis(devis?.lignes_operation_detail),
    [devis]
  );

  const gererValidation = async () => {
    if (enCours) return;
    setEnCours(true);
    try {
      await modifierDevis(id, { valide: true });
      afficherSucces(t("devisDetail.succesValidation"));
      setConfirmationValidation(false);
      await charger();
    } catch (err) {
      // La validation peut échouer sur un champ du devis (RG22 : contrat
      // pluriannuel sans durée ni taux) autant que sur le dossier de
      // fabrication : on affiche le premier message renvoyé par le serveur.
      afficherErreur(messageErreurApi(err, t, {
        repli: t("devisDetail.erreurValidation"),
        inclurePremierChamp: true,
      }));
    } finally {
      setEnCours(false);
    }
  };

  const ouvrirDialogueDevis = () => {
    setFormulaireDevis({
      prix_vente: devis.prix_vente == null ? "" : String(devis.prix_vente),
      duree_production: devis.duree_production == null ? "" : String(devis.duree_production),
      pluriannuel: Boolean(devis.pluriannuel),
      duree_contrat_annees:
        devis.duree_contrat_annees == null ? "" : String(devis.duree_contrat_annees),
      taux_inflation_projete:
        devis.taux_inflation_projete == null ? "" : String(devis.taux_inflation_projete),
    });
    setDialogueDevis(true);
  };

  const gererEnregistrementDevis = async () => {
    if (enCoursDevis) return;
    setEnCoursDevis(true);
    try {
      // `prix_revient` n'est jamais envoyé : pour un devis catalogue il est
      // calculé par le serveur (RG27) et le serializer refuse toute saisie
      // manuelle. Seuls les champs restés atteignables à la création sont
      // corrigés ici.
      await modifierDevis(id, {
        prix_vente: formulaireDevis.prix_vente === "" ? null : formulaireDevis.prix_vente,
        duree_production: formulaireDevis.duree_production === "" ? null : formulaireDevis.duree_production,
        pluriannuel: formulaireDevis.pluriannuel,
        duree_contrat_annees:
          formulaireDevis.duree_contrat_annees === "" ? null : formulaireDevis.duree_contrat_annees,
        taux_inflation_projete:
          formulaireDevis.taux_inflation_projete === "" ? null : formulaireDevis.taux_inflation_projete,
      });
      afficherSucces(t("devisDetail.succesDevisModifie"));
      setDialogueDevis(false);
      await charger();
    } catch (err) {
      afficherErreur(messageErreurApi(err, t, {
        repli: t("devisDetail.erreurDevisModifie"),
        inclurePremierChamp: true,
      }));
    } finally {
      setEnCoursDevis(false);
    }
  };

  const ouvrirEditionLigne = (ligne) => {
    setLigneEnEdition(ligne);
    setValeurEnEdition(String(ligne.type === "matiere" ? ligne.objet.quantite_estimee : ligne.objet.temps_estime));
  };

  const enregistrerLigne = async (evenement) => {
    evenement?.preventDefault?.();
    if (!ligneEnEdition || enCoursLigne) return;
    setEnCoursLigne(true);
    try {
      const donnees = { [ligneEnEdition.type === "matiere" ? "quantite_estimee" : "temps_estime"]: valeurEnEdition };
      if (ligneEnEdition.type === "matiere") {
        await modifierLigneMatiereDevis(ligneEnEdition.objet.id, donnees);
      } else {
        await modifierLigneOperationDevis(ligneEnEdition.objet.id, donnees);
      }
      afficherSucces(t("devisDetail.succesLigneModifiee"));
      setLigneEnEdition(null);
      await charger();
    } catch (err) {
      afficherErreur(messageErreurApi(err, t, {
        repli: t("devisDetail.erreurLigne"),
        inclurePremierChamp: true,
      }));
    } finally {
      setEnCoursLigne(false);
    }
  };

  const executerSuppression = async (cible) => {
    if (enCours) return;
    setEnCours(true);
    try {
      if (cible.type === "matiere") await supprimerLigneMatiereDevis(cible.objet.id);
      else if (cible.type === "operation") await supprimerLigneOperationDevis(cible.objet.id);
      else await supprimerOptionDevis(cible.objet.id);
      afficherSucces(
        cible.type === "option" ? t("devisDetail.succesOptionSupprimee") : t("devisDetail.succesLigneSupprimee")
      );
      setConfirmationSuppression(null);
      await charger();
    } catch (err) {
      afficherErreur(messageErreurApi(err, t, {
        repli: t("devisDetail.erreurSuppression"),
        inclurePremierChamp: true,
      }));
    } finally {
      setEnCours(false);
    }
  };

  const ouvrirEditionOption = (option) => {
    setOptionEnEdition({
      id: option.id,
      libelle: option.libelle || "",
      surcout_matiere: option.surcout_matiere == null ? "" : String(option.surcout_matiere),
      surcout_operation: option.surcout_operation == null ? "" : String(option.surcout_operation),
    });
  };

  const enregistrerOption = async () => {
    if (enCoursOption) return;
    setEnCoursOption(true);
    try {
      await modifierOptionDevis(optionEnEdition.id, {
        libelle: optionEnEdition.libelle.trim(),
        surcout_matiere: optionEnEdition.surcout_matiere === "" ? 0 : optionEnEdition.surcout_matiere,
        surcout_operation: optionEnEdition.surcout_operation === "" ? 0 : optionEnEdition.surcout_operation,
      });
      afficherSucces(t("devisDetail.succesOptionModifiee"));
      setOptionEnEdition(null);
      await charger();
    } catch (err) {
      afficherErreur(messageErreurApi(err, t, {
        repli: t("devisDetail.erreurOption"),
        inclurePremierChamp: true,
      }));
    } finally {
      setEnCoursOption(false);
    }
  };

  if (chargement) {
    return (
      <Box sx={{ display: "grid", placeItems: "center", minHeight: 280 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (erreur || !devis) {
    return (
      <Box>
        <Alert severity="error" sx={{ mb: 2 }}>
          {erreur || t("devisDetail.introuvable")}
        </Alert>
        <Stack direction="row" spacing={1}>
          <Button onClick={charger}>{t("commun.reessayer")}</Button>
          <Button startIcon={<ArrowBackIcon />} onClick={() => navigate("/devis")}>
            {t("devisDetail.retourListe")}
          </Button>
        </Stack>
      </Box>
    );
  }

  const estimation = devis.estimation_ia;
  const options = devis.options || [];
  const lignes = [...(devis.lignes_devis || [])].sort(
    (a, b) => (a.composant_ordre ?? 0) - (b.composant_ordre ?? 0) || a.id - b.id
  );
  // Un devis validé est figé (RG16) : les actions d'écriture sont retirées de
  // l'interface, le serveur refuserait la modification de toute façon.
  const modifiable = !devis.valide;
  const lignesSansDetail = lignes.filter(
    (lig) => !(matieresParLigne.get(lig.id)?.length || operationsParLigne.get(lig.id)?.length)
  );

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "center" }}>
        <Button
          size="small"
          startIcon={<ArrowBackIcon />}
          onClick={() => navigate("/devis")}
          sx={{ textTransform: "none" }}
        >
          {t("devisDetail.listeDevis")}
        </Button>
      </Stack>

      <PageHeader
        icone={<RequestQuoteIcon />}
        titre={t("devisDetail.titrePage", { id: devis.id })}
        sousTitre={
          commande
            ? t("devisDetail.sousTitreCommande", { numero: commande.numero || `#${devis.commande}`, organisme: commande.organisme_nom || "" })
            : t("devisDetail.commande") + " " + `#${devis.commande}`
        }
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      {erreurCommande && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={
            <Button color="inherit" size="small" onClick={() => chargerCommande(devis.commande)}>
              {t("commun.reessayer")}
            </Button>
          }
        >
          {erreurCommande}
        </Alert>
      )}
      {chargementCommande && !commande && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
          {t("commun.chargement")}
        </Typography>
      )}

      {/* Module 3 : signal de lecture seule — le catalogue a été révisé après
          l'établissement du devis. Aucun montant n'est recalculé : le devis
          garde les valeurs qui ont servi au chiffrage (RG39, RG16). */}
      {devis.indicateur_catalogue?.a_reviser && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }}>
            {t("devisDetail.cataloguePerimeTitre")}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {t("devisDetail.cataloguePerimeMessage", {
              n: devis.indicateur_catalogue.nombre_modifications,
            })}
          </Typography>
        </Alert>
      )}

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 2, flexWrap: "wrap" }}>
        <Chip
          label={devis.valide ? t("devisDetail.chipValide") : t("devisDetail.chipBrouillon")}
          color={devis.valide ? "success" : "warning"}
          size="small"
        />
        {devis.pluriannuel && (
          <Chip label={t("devisDetail.pluriannuel", { ans: devis.duree_contrat_annees || "?" })} size="small" variant="outlined" />
        )}
        <Button
          size="small"
          startIcon={<OpenInNewIcon />}
          onClick={() => navigate(`/commandes/${devis.commande}`)}
          sx={{ textTransform: "none" }}
        >
          {t("devisDetail.ouvrirCommande")}
        </Button>
        {estimation && (
          <Button
            size="small"
            startIcon={<PsychologyIcon />}
            onClick={() => navigate(`/estimations/${estimation.id}`)}
            disabled={!estimation.id}
            sx={{ textTransform: "none" }}
          >
            {t("devisDetail.voirEstimation")}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <BoutonExport
          libelle={t("devisDetail.exporter")}
          taille="small"
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Devis_${devis.id}_${Date.now()}.pdf`,
              titre: t("devisDetail.titrePage", { id: devis.id }),
              sousTitre: commande?.numero ? t("devisDetail.commande") + " " + commande.numero : "",
              meta: e.metaEdition(1, t("devis.document"), t, locale),
              colonnes: [
                e.colonnePerso(t("devisDetail.exportChamp"), (r) => r.libelle, "left"),
                e.colonnePerso(t("devisDetail.exportValeur"), (r) => r.valeur, "left"),
              ],
              lignes: [
                { libelle: t("devisDetail.numeroDevis"), valeur: String(devis.id) },
                { libelle: t("devisDetail.commande"), valeur: String(commande?.numero || devis.commande) },
                { libelle: t("devisDetail.prixRevient"), valeur: formaterMontant(devis.prix_revient) },
                { libelle: t("devisDetail.prixVente"), valeur: formaterMontant(devis.prix_vente) },
                { libelle: t("devisDetail.dureeProduction"), valeur: `${devis.duree_production ?? VALEUR_VIDE} ${t("devisDetail.jours")}` },
                { libelle: t("devisDetail.statut"), valeur: devis.valide ? t("devisDetail.chipValide") : t("devisDetail.chipBrouillon") },
                { libelle: t("devisDetail.dateDevis"), valeur: formaterDate(devis.date_devis) },
              ],
            });
          }}
          surWord={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterWord({
              fichier: `Devis_${devis.id}_${Date.now()}.docx`,
              titre: t("devisDetail.titrePage", { id: devis.id }),
              sousTitre: commande?.numero ? t("devisDetail.commande") + " " + commande.numero : "",
              meta: e.metaEdition(1, t("devis.document"), t, locale),
              colonnes: [
                e.colonnePerso(t("devisDetail.exportChamp"), (r) => r.libelle, "left"),
                e.colonnePerso(t("devisDetail.exportValeur"), (r) => r.valeur, "left"),
              ],
              lignes: [
                { libelle: t("devisDetail.prixRevient"), valeur: formaterMontant(devis.prix_revient) },
                { libelle: t("devisDetail.prixVente"), valeur: formaterMontant(devis.prix_vente) },
                { libelle: t("devisDetail.statut"), valeur: devis.valide ? t("devisDetail.chipValide") : t("devisDetail.chipBrouillon") },
              ],
            });
          }}
        />
        {modifiable && (
          <Button
            size="small"
            variant="outlined"
            startIcon={<EditOutlinedIcon />}
            onClick={ouvrirDialogueDevis}
            sx={{ textTransform: "none" }}
          >
            {t("devisDetail.modifierDevis")}
          </Button>
        )}
        {!devis.valide && (
          <Button
            variant="contained"
            color="success"
            size="small"
            startIcon={<FactCheckIcon />}
            onClick={() => setConfirmationValidation(true)}
            disabled={enCours}
          >
            {t("devisDetail.validerDevis")}
          </Button>
        )}
      </Stack>

      {lignesSansDetail.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t("devisDetail.alerteDetailAbsent", {
            composants: lignesSansDetail
              .map((lig) => lig.composant_designation || `#${lig.composant}`)
              .join(", "),
          })}
        </Alert>
      )}

      {/* Module 4 (décision Q3) : un brouillon a le droit de rester hors bande
          pendant les ajustements, mais il doit le SAVOIR. Le blocage, lui, est
          serveur (RG36 à la validation, décision Q2) : ce bandeau n'est donc
          pas un simple confort, c'est la seule visibilité de l'écart tant que
          le devis n'est pas présenté à la validation. Le détail vient du
          backend (source unique de la formule), d'où une ligne traduite qui
          annonce la règle et la raison chiffrée en dessous. */}
      {devis.avertissement_marge && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }}>
            {t("devisDetail.alerteMargeHorsBande")}
          </Typography>
          <Typography variant="body2">{devis.avertissement_marge}</Typography>
        </Alert>
      )}

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2, height: "100%" }}>
            <CardContent>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                {t("devisDetail.informationsGenerales")}
              </Typography>
              <LigneInfo libelle={t("devisDetail.numeroDevis")} valeur={`#${devis.id}`} />
              <LigneInfo
                libelle={t("devisDetail.commande")}
                valeur={commande?.numero || `#${devis.commande}`}
              />
              <LigneInfo libelle={t("devisDetail.organisme")} valeur={commande?.organisme_nom || VALEUR_VIDE} />
              <LigneInfo libelle={t("devisDetail.prixRevient")} valeur={formaterMontant(devis.prix_revient)} />
              <LigneInfo libelle={t("devisDetail.prixVente")} valeur={formaterMontant(devis.prix_vente)} />
              {/* Module 4 (décision Q4) : valeurs ramenées à l'exemplaire, en
                  lecture seule et purement indicatives — le serveur ne les
                  calcule que si la quantité est connue, sinon le champ reste
                  absent et rien n'est affiché. */}
              {devis.prix_revient_par_exemplaire != null && (
                <LigneInfo
                  libelle={t("devisDetail.prixRevientExemplaire")}
                  valeur={formaterMontant(devis.prix_revient_par_exemplaire)}
                />
              )}
              {devis.prix_vente_par_exemplaire != null && (
                <LigneInfo
                  libelle={t("devisDetail.prixVenteExemplaire")}
                  valeur={formaterMontant(devis.prix_vente_par_exemplaire)}
                />
              )}
              {devis.prix_vente_min_par_exemplaire != null && (
                <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                  {decrirePlagePrix({
                    t,
                    min: devis.prix_vente_min_par_exemplaire,
                    max: devis.prix_vente_max_par_exemplaire,
                    clePlage: "devisDetail.plagePrixExemplaire",
                    cleMinSeul: "devisDetail.plagePrixMinSeul",
                    cleMaxSeul: "devisDetail.plagePrixMaxSeul",
                    formater: formaterMontant,
                  }) || t("devisDetail.aidePrixExemplaire")}
                </Typography>
              )}
              <LigneInfo
                libelle={t("devisDetail.dureeProduction")}
                valeur={devis.duree_production != null ? `${devis.duree_production} ${t("devisDetail.jours")}` : VALEUR_VIDE}
              />
              <LigneInfo libelle={t("devisDetail.dateDevis")} valeur={formaterDate(devis.date_devis)} />
              <LigneInfo libelle={t("devisDetail.statut")} valeur={devis.valide ? t("devisDetail.chipValide") : t("devisDetail.chipBrouillon")} />
              {devis.produit_catalogue && (
                <LigneInfo libelle={t("devisDetail.produitCatalogue")} valeur={`#${devis.produit_catalogue}`} />
              )}
              {devis.pluriannuel && (
                <>
                  <LigneInfo
                    libelle={t("devisDetail.dureeContrat")}
                    valeur={devis.duree_contrat_annees != null ? `${devis.duree_contrat_annees} ${t("devisDetail.ans")}` : VALEUR_VIDE}
                  />
                  <LigneInfo
                    libelle={t("devisDetail.tauxInflation")}
                    valeur={devis.taux_inflation_projete != null ? `${devis.taux_inflation_projete} %` : VALEUR_VIDE}
                  />
                </>
              )}
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2, height: "100%" }}>
            <CardContent>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                {t("devisDetail.estimationIA")}
              </Typography>
              {estimation ? (
                <>
                  <LigneInfo libelle={t("devisDetail.prixPredit")} valeur={formaterMontant(estimation.prix_predit)} />
                  <LigneInfo
                    libelle={t("devisDetail.dureePredite")}
                    valeur={
                      estimation.duree_predite != null
                        ? `${estimation.duree_predite} ${t("devisDetail.jours")}`
                        : VALEUR_VIDE
                    }
                  />
                  <LigneInfo
                    libelle={t("devisDetail.methode")}
                    valeur={estimation.methode || estimation.version_modele || VALEUR_VIDE}
                  />
                  <LigneInfo
                    libelle={t("devisDetail.scoreConfiance")}
                    valeur={
                      estimation.score_confiance != null
                        ? `${estimation.score_confiance} %`
                        : VALEUR_VIDE
                    }
                  />
                  <LigneInfo
                    libelle={t("devisDetail.dateEstimation")}
                    valeur={formaterDate(estimation.date_estimation)}
                  />
                </>
              ) : (
                <Alert severity="info" sx={{ mt: 1 }}>
                  {t("devisDetail.aucuneEstimation")}
                </Alert>
              )}
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12 }}>
          <Card variant="outlined" sx={{ borderRadius: 2 }}>
            <CardContent>
              <Stack direction="row" spacing={1} sx={{ mb: 0.5, alignItems: "center" }}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                  {t("devisDetail.lignesDevis")}
                </Typography>
                <Box sx={{ flex: 1 }} />
                <Typography variant="caption" color="text.secondary">
                  {modifiable ? t("devisDetail.aideEditionDetail") : t("devisDetail.aideFige")}
                </Typography>
              </Stack>

              {lignes.length === 0 ? (
                <Alert severity="info" sx={{ mt: 1 }}>
                  {t("devisDetail.aucuneLigne")}
                </Alert>
              ) : (
                lignes.map((lig) => {
                  const matieres = matieresParLigne.get(lig.id) || [];
                  const operations = operationsParLigne.get(lig.id) || [];
                  return (
                    <Box key={lig.id} sx={{ mt: 2 }}>
                      <Divider sx={{ mb: 1.5 }} />
                      <Stack direction="row" spacing={1.5} sx={{ mb: 1, alignItems: "baseline", flexWrap: "wrap" }}>
                        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                          {lig.composant_designation || t("devisDetail.ligneNumero", { n: lig.id })}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t("devisDetail.coutMatiere")}: {formaterMontant(lig.cout_matiere_estime)}
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          {t("devisDetail.coutOperation")}: {formaterMontant(lig.cout_operation_estime)}
                        </Typography>
                        <Typography variant="caption" sx={{ fontWeight: 700 }}>
                          {t("devisDetail.coutTotalLigne")}: {formaterMontant(lig.cout_total_estime)}
                        </Typography>
                      </Stack>

                      {lig.remarque && (
                        <Alert severity="info" icon={false} sx={{ mb: 1, py: 0.5 }}>
                          <Typography variant="caption">
                            {t("devisDetail.remarque")} : {lig.remarque}
                          </Typography>
                        </Alert>
                      )}

                      {matieres.length === 0 && operations.length === 0 ? (
                        <Typography variant="body2" color="warning.main" sx={{ fontWeight: 600 }}>
                          {t("devisDetail.detailVideLigne")}
                        </Typography>
                      ) : (
                        <Grid container spacing={1.5}>
                          <Grid size={{ xs: 12, md: 6 }}>
                            <Typography variant="overline" color="text.secondary">
                              {t("devisDetail.detailMatiere")}
                            </Typography>
                            <Table size="small">
                              <TableHead>
                                <TableRow>
                                  <TableCell>{t("devisDetail.colArticle")}</TableCell>
                                  <TableCell align="right">{t("devisDetail.colQuantite")}</TableCell>
                                  <TableCell align="right">{t("devisDetail.colCoutEstime")}</TableCell>
                                  {modifiable && <TableCell align="right">{t("devisDetail.colAction")}</TableCell>}
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {matieres.map((m) => (
                                  <TableRow key={m.id}>
                                    <TableCell>{m.article_designation || `#${m.article}`}</TableCell>
                                    <TableCell align="right">
                                      {`${formaterNombreSimple(m.quantite_estimee)} ${m.unite || ""}`.trim()}
                                    </TableCell>
                                    <TableCell align="right">{formaterMontant(m.cout_estime)}</TableCell>
                                    {modifiable && (
                                      <TableCell align="right">
                                        <Stack direction="row" spacing={0.25} sx={{ justifyContent: "flex-end" }}>
                                          <IconButton
                                            size="small"
                                            aria-label={t("devisDetail.modifierLigne")}
                                            onClick={() => ouvrirEditionLigne({ type: "matiere", objet: m })}
                                          >
                                            <EditOutlinedIcon fontSize="small" />
                                          </IconButton>
                                          <IconButton
                                            size="small"
                                            aria-label={t("devisDetail.supprimerLigne")}
                                            onClick={() =>
                                              setConfirmationSuppression({ type: "matiere", objet: m })
                                            }
                                          >
                                            <DeleteOutlineIcon fontSize="small" color="error" />
                                          </IconButton>
                                        </Stack>
                                      </TableCell>
                                    )}
                                  </TableRow>
                                ))}
                                {matieres.length === 0 && (
                                  <TableRow>
                                    <TableCell colSpan={modifiable ? 4 : 3}>
                                      <Typography variant="caption" color="text.secondary">
                                        {VALEUR_VIDE}
                                      </Typography>
                                    </TableCell>
                                  </TableRow>
                                )}
                              </TableBody>
                            </Table>
                          </Grid>

                          <Grid size={{ xs: 12, md: 6 }}>
                            <Typography variant="overline" color="text.secondary">
                              {t("devisDetail.detailOperation")}
                            </Typography>
                            <Table size="small">
                              <TableHead>
                                <TableRow>
                                  <TableCell align="right">{t("devisDetail.colOrdre")}</TableCell>
                                  <TableCell>{t("devisDetail.colPoste")}</TableCell>
                                  <TableCell align="right">{t("devisDetail.colTemps")}</TableCell>
                                  <TableCell align="right">{t("devisDetail.colCoutEstime")}</TableCell>
                                  {modifiable && <TableCell align="right">{t("devisDetail.colAction")}</TableCell>}
                                </TableRow>
                              </TableHead>
                              <TableBody>
                                {operations.map((op) => (
                                  <TableRow key={op.id}>
                                    <TableCell align="right">{op.ordre_execution}</TableCell>
                                    <TableCell>{op.poste_nom || `#${op.poste}`}</TableCell>
                                    <TableCell align="right">{formaterNombreSimple(op.temps_estime)}</TableCell>
                                    <TableCell align="right">{formaterMontant(op.cout_estime)}</TableCell>
                                    {modifiable && (
                                      <TableCell align="right">
                                        <Stack direction="row" spacing={0.25} sx={{ justifyContent: "flex-end" }}>
                                          <IconButton
                                            size="small"
                                            aria-label={t("devisDetail.modifierLigne")}
                                            onClick={() => ouvrirEditionLigne({ type: "operation", objet: op })}
                                          >
                                            <EditOutlinedIcon fontSize="small" />
                                          </IconButton>
                                          <IconButton
                                            size="small"
                                            aria-label={t("devisDetail.supprimerLigne")}
                                            onClick={() =>
                                              setConfirmationSuppression({ type: "operation", objet: op })
                                            }
                                          >
                                            <DeleteOutlineIcon fontSize="small" color="error" />
                                          </IconButton>
                                        </Stack>
                                      </TableCell>
                                    )}
                                  </TableRow>
                                ))}
                                {operations.length === 0 && (
                                  <TableRow>
                                    <TableCell colSpan={modifiable ? 5 : 4}>
                                      <Typography variant="caption" color="text.secondary">
                                        {VALEUR_VIDE}
                                      </Typography>
                                    </TableCell>
                                  </TableRow>
                                )}
                              </TableBody>
                            </Table>
                          </Grid>
                        </Grid>
                      )}
                    </Box>
                  );
                })
              )}
            </CardContent>
          </Card>
        </Grid>

        {options.length > 0 && (
          <Grid size={{ xs: 12 }}>
            <Card variant="outlined" sx={{ borderRadius: 2 }}>
              <CardContent>
                <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                  {t("devisDetail.optionsPersonnalisation")}
                </Typography>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>{t("devisDetail.libelle")}</TableCell>
                      <TableCell align="right">{t("devisDetail.surcoutMatiere")}</TableCell>
                      <TableCell align="right">{t("devisDetail.surcoutOperation")}</TableCell>
                      <TableCell align="right">{t("devisDetail.surcout")}</TableCell>
                      {modifiable && <TableCell align="right">{t("devisDetail.colAction")}</TableCell>}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {options.map((opt) => (
                      <TableRow key={opt.id}>
                        <TableCell>{opt.libelle || `Option #${opt.id}`}</TableCell>
                        <TableCell align="right">{formaterMontant(opt.surcout_matiere)}</TableCell>
                        <TableCell align="right">{formaterMontant(opt.surcout_operation)}</TableCell>
                        <TableCell align="right">{formaterMontant(opt.surcout_total)}</TableCell>
                        {modifiable && (
                          <TableCell align="right">
                            <Stack direction="row" spacing={0.25} sx={{ justifyContent: "flex-end" }}>
                              <IconButton
                                size="small"
                                aria-label={t("devisDetail.modifierOption")}
                                onClick={() => ouvrirEditionOption(opt)}
                              >
                                <EditOutlinedIcon fontSize="small" />
                              </IconButton>
                              <IconButton
                                size="small"
                                aria-label={t("devisDetail.supprimerOption")}
                                onClick={() => setConfirmationSuppression({ type: "option", objet: opt })}
                              >
                                <DeleteOutlineIcon fontSize="small" color="error" />
                              </IconButton>
                            </Stack>
                          </TableCell>
                        )}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </Grid>
        )}
      </Grid>

      <Dialog open={dialogueDevis} onClose={() => !enCoursDevis && setDialogueDevis(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("devisDetail.dialogDevisTitre")}
          <IconButton onClick={() => setDialogueDevis(false)} size="small" disabled={enCoursDevis}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {formulaireDevis && (
            <Stack spacing={2.5} sx={{ mt: 1 }}>
              <TextField
                type="number"
                label={t("devisDetail.prixVente")}
                value={formulaireDevis.prix_vente}
                onChange={(e) => setFormulaireDevis((f) => ({ ...f, prix_vente: e.target.value }))}
                fullWidth
                slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
                helperText={
                  decrirePlagePrix({
                    t,
                    min: devis?.prix_vente_min,
                    max: devis?.prix_vente_max,
                    clePlage: "devisDetail.plagePrixAutorisee",
                    cleMinSeul: "devisDetail.plagePrixMinSeul",
                    cleMaxSeul: "devisDetail.plagePrixMaxSeul",
                    formater: formaterMontant,
                  }) || t("devisDetail.aidePrixVente")
                }
              />
              <TextField
                type="number"
                label={t("devisDetail.dureeProduction")}
                value={formulaireDevis.duree_production}
                onChange={(e) => setFormulaireDevis((f) => ({ ...f, duree_production: e.target.value }))}
                fullWidth
                slotProps={{ htmlInput: { min: 1, step: "1" } }}
                helperText={t("devisDetail.aideDureeProduction")}
              />
              <FormControlLabel
                control={
                  <Checkbox
                    checked={formulaireDevis.pluriannuel}
                    onChange={(e) => setFormulaireDevis((f) => ({ ...f, pluriannuel: e.target.checked }))}
                  />
                }
                label={t("devisDetail.pluriannuelCase")}
              />
              {formulaireDevis.pluriannuel && (
                <>
                  <TextField
                    type="number"
                    label={t("devisDetail.dureeContrat")}
                    value={formulaireDevis.duree_contrat_annees}
                    onChange={(e) =>
                      setFormulaireDevis((f) => ({ ...f, duree_contrat_annees: e.target.value }))
                    }
                    fullWidth
                    slotProps={{ htmlInput: { min: 1, max: 5, step: "1" } }}
                    helperText={t("devisDetail.aideDureeContrat")}
                  />
                  <TextField
                    type="number"
                    label={t("devisDetail.tauxInflation")}
                    value={formulaireDevis.taux_inflation_projete}
                    onChange={(e) =>
                      setFormulaireDevis((f) => ({ ...f, taux_inflation_projete: e.target.value }))
                    }
                    fullWidth
                    slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
                    helperText={t("devisDetail.aideTauxInflation")}
                  />
                </>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDialogueDevis(false)} sx={{ textTransform: "none" }}>
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={gererEnregistrementDevis}
            disabled={enCoursDevis}
            sx={{ textTransform: "none" }}
          >
            {t("commun.enregistrer")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(ligneEnEdition)}
        onClose={() => !enCoursLigne && setLigneEnEdition(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {ligneEnEdition?.type === "matiere"
            ? t("devisDetail.dialogMatiereTitre", {
                article: ligneEnEdition?.objet.article_designation || "",
              })
            : t("devisDetail.dialogOperationTitre", {
                poste: ligneEnEdition?.objet.poste_nom || "",
              })}
          <IconButton onClick={() => setLigneEnEdition(null)} size="small" disabled={enCoursLigne}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <Box component="form" onSubmit={enregistrerLigne}>
          <DialogContent dividers>
            <TextField
              autoFocus
              type="number"
              label={
                ligneEnEdition?.type === "matiere"
                  ? t("devisDetail.colQuantite")
                  : t("devisDetail.colTemps")
              }
              value={valeurEnEdition}
              onChange={(e) => setValeurEnEdition(e.target.value)}
              fullWidth
              slotProps={{ htmlInput: { min: 0, step: "0.001" } }}
              helperText={t("devisDetail.aideRecalcul")}
            />
          </DialogContent>
          <DialogActions sx={{ px: 3, pb: 2 }}>
            <Button onClick={() => setLigneEnEdition(null)} sx={{ textTransform: "none" }}>
              {t("commun.annuler")}
            </Button>
            <Button
              type="submit"
              variant="contained"
              startIcon={<SaveIcon />}
              disabled={enCoursLigne || valeurEnEdition === ""}
              sx={{ textTransform: "none" }}
            >
              {t("commun.enregistrer")}
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog
        open={Boolean(optionEnEdition)}
        onClose={() => !enCoursOption && setOptionEnEdition(null)}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("devisDetail.dialogOptionTitre")}
          <IconButton onClick={() => setOptionEnEdition(null)} size="small" disabled={enCoursOption}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {optionEnEdition && (
            <Stack spacing={2.5} sx={{ mt: 1 }}>
              <TextField
                label={t("devisDetail.libelle")}
                value={optionEnEdition.libelle}
                onChange={(e) => setOptionEnEdition((o) => ({ ...o, libelle: e.target.value }))}
                fullWidth
                required
              />
              <TextField
                type="number"
                label={t("devisDetail.surcoutMatiere")}
                value={optionEnEdition.surcout_matiere}
                onChange={(e) => setOptionEnEdition((o) => ({ ...o, surcout_matiere: e.target.value }))}
                fullWidth
                slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
              />
              <TextField
                type="number"
                label={t("devisDetail.surcoutOperation")}
                value={optionEnEdition.surcout_operation}
                onChange={(e) => setOptionEnEdition((o) => ({ ...o, surcout_operation: e.target.value }))}
                fullWidth
                slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setOptionEnEdition(null)} sx={{ textTransform: "none" }}>
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            startIcon={<SaveIcon />}
            onClick={enregistrerOption}
            disabled={enCoursOption || !optionEnEdition?.libelle?.trim()}
            sx={{ textTransform: "none" }}
          >
            {t("commun.enregistrer")}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        ouvert={confirmationValidation}
        titre={t("devisDetail.validerCeDevis")}
        message={t("devisDetail.messageValidation")}
        icone={<FactCheckIcon sx={{ fontSize: 24 }} />}
        couleur="success"
        texteConfirmer={t("devisDetail.valider")}
        enCours={enCours}
        onConfirmer={gererValidation}
        onAnnuler={() => setConfirmationValidation(false)}
      />

      <ConfirmDialog
        ouvert={Boolean(confirmationSuppression)}
        titre={t("devisDetail.supprimerCeTitre")}
        message={t("devisDetail.supprimerCeMessage")}
        icone={<DeleteOutlineIcon sx={{ fontSize: 24 }} />}
        couleur="error"
        texteConfirmer={t("commun.supprimer")}
        enCours={enCours}
        onConfirmer={() => executerSuppression(confirmationSuppression)}
        onAnnuler={() => setConfirmationSuppression(null)}
      />
    </Box>
  );
}
