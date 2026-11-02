import { useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Divider,
  Grid, LinearProgress, MenuItem, Stack, TextField, Typography,
} from "@mui/material";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import AssignmentIcon from "@mui/icons-material/Assignment";
import BusinessIcon from "@mui/icons-material/Business";
import EventIcon from "@mui/icons-material/Event";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import AddIcon from "@mui/icons-material/Add";
import { useParams } from "react-router-dom";
import { alpha } from "@mui/material/styles";
import { useSelector } from "react-redux";

import {
  creerEtape, creerExecutionOperation, listerExecutionsOperation, modifierDossier,
  modifierEtape, modifierExecutionOperation, recupererCommande, recupererDossier,
} from "../api/commandesApi";
import { creerControle, recupererControlesParDossier } from "../api/controleApi";
import BoutonExport from "../components/common/BoutonExport";
import {
  COULEURS_RESULTAT_CONTROLE, LIBELLES_RESULTAT_CONTROLE,
  LIBELLES_STATUT_ETAPE, LIBELLES_STATUT_EXECUTION, LIBELLES_STATUT_PRODUCTION,
} from "../constants/roles";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import ConfirmDialog from "../components/common/ConfirmDialog";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDateLongue, formaterDateHeure, formaterNombre, VALEUR_VIDE } from "../i18n/formatters";

const COULEURS_STATUT = {
  CREE: "default", A_FAIRE: "default",
  EN_COURS: "warning",
  TERMINE: "success", TERMINEE: "success",
};

// Date courte (« 12 janv. 2026 ») dans la locale affichée.
function formaterDate(valeur, locale) {
  if (!valeur) return "—";
  return new Date(valeur).toLocaleDateString(locale, { day: "2-digit", month: "short", year: "numeric" });
}

// Montant suivi de la devise malgache, formaté selon la locale affichée.
function formaterMontant(valeur, locale) {
  return `${formaterNombre(valeur || 0, locale)} Ar`;
}

// Traitement visuel d'une étape selon son statut : point de couleur sur la
// frise, fond teinté du libellé et couleur du chip.
const COULEURS_ETAPE = {
  A_FAIRE: { principale: "#9e9e9e", chip: "default" },
  EN_COURS: { principale: "#ed6c02", chip: "warning" },
  TERMINEE: { principale: "#2e7d32", chip: "success" },
};

// Pastille d'information (icône + libellé + valeur) pour la carte de synthèse.
function ElementInfo({ icone, libelle, valeur }) {
  return (
    <Stack direction="row" spacing={1.5} alignItems="center">
      <PastilleIcone icone={icone} taille={36} />
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", lineHeight: 1.2 }}>
          {libelle}
        </Typography>
        <Typography variant="body1" sx={{ fontWeight: 600 }} noWrap>
          {valeur}
        </Typography>
      </Box>
    </Stack>
  );
}

// Résultat d'une fiche de contrôle (RG24) — utilisable en comparaison globale
// (devis hors catalogue) ou composant par composant (RG28).
function ResultatControle({ controle, parComposant }) {
  const { t, tRef, locale } = useLangue();

  return (
    <Box>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2.5 }}>
        <Chip
          label={tRef("resultatsControle", controle.resultat, LIBELLES_RESULTAT_CONTROLE)}
          color={COULEURS_RESULTAT_CONTROLE[controle.resultat] || "default"}
        />
        {controle.ecart_significatif && (
          <Chip label={t("dossierDetail.ecartSignificatif")} color="warning" variant="outlined" />
        )}
      </Stack>

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary">
              {parComposant ? t("dossierDetail.previsionnelCompare") : t("dossierDetail.prixRevientEstimeDevis")}
            </Typography>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {formaterMontant(controle.cout_estime_comparaison, locale)}
            </Typography>
          </Box>
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary">
              {t("dossierDetail.coutReelConstate")}
            </Typography>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {formaterMontant(controle.cout_reel_total, locale)}
            </Typography>
          </Box>
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary">
              {t("dossierDetail.margeReelle")}
            </Typography>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {controle.marge_reelle_pourcentage}%
            </Typography>
          </Box>
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary">
              {t("dossierDetail.margeCible")}
            </Typography>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {controle.marge_cible_pourcentage}%
            </Typography>
          </Box>
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary">
              {t("dossierDetail.ecartReelPrevisionnel")}
            </Typography>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {formaterMontant(controle.ecart_prix_revient, locale)}
            </Typography>
          </Box>
        </Grid>
        {!parComposant && (
          <Grid size={{ xs: 12, sm: 6 }}>
            <Box sx={{ p: 2, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
              <Typography variant="caption" color="text.secondary">
                {t("dossierDetail.prixRevientEstime")}
              </Typography>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>
                {formaterMontant(controle.prix_revient_estime, locale)}
              </Typography>
            </Box>
          </Grid>
        )}
      </Grid>

      {controle.commentaire && (
        <>
          <Typography variant="subtitle2" color="text.secondary" sx={{ mt: 2.5 }}>
            {t("dossierDetail.commentaire")}
          </Typography>
          <Typography variant="body2">{controle.commentaire}</Typography>
        </>
      )}
      {controle.controle_par_nom && (
        <Typography variant="caption" color="text.disabled" sx={{ display: "block", mt: 1 }}>
          {t("dossierDetail.controlePar", { nom: controle.controle_par_nom, date: formaterDate(controle.date_controle, locale) })}
        </Typography>
      )}
    </Box>
  );
}

// Formulaire de saisie des consommations réelles (RG23, RG24, RG28) — clé =
// id du composant contrôlé, ou "global" pour un devis hors catalogue.
function FormulaireControle({ cle, valeurs, onChanger, onSoumettre, enCours, erreur }) {
  const { t } = useLangue();

  return (
    <Box component="form" onSubmit={(e) => onSoumettre(e, cle)}>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2.5 }}>
        {t("dossierDetail.formIntro")}
      </Typography>
      {erreur && <Alert severity="error" sx={{ mb: 2.5 }}>{erreur}</Alert>}
      <Grid container spacing={2} sx={{ maxWidth: 760 }}>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField
            label={t("dossierDetail.formCoutMatieres")}
            type="number"
            size="small"
            fullWidth
            value={valeurs.cout_matieres_reel}
            onChange={(e) => onChanger(cle, { ...valeurs, cout_matieres_reel: e.target.value })}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField
            label={t("dossierDetail.formCoutMachine")}
            type="number"
            size="small"
            fullWidth
            value={valeurs.cout_temps_machine_reel}
            onChange={(e) => onChanger(cle, { ...valeurs, cout_temps_machine_reel: e.target.value })}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField
            label={t("dossierDetail.formMargeCible")}
            type="number"
            size="small"
            fullWidth
            value={valeurs.marge_cible_pourcentage}
            onChange={(e) => onChanger(cle, { ...valeurs, marge_cible_pourcentage: e.target.value })}
          />
        </Grid>
        <Grid size={{ xs: 12 }}>
          <TextField
            label={t("dossierDetail.formCommentaire")}
            size="small"
            fullWidth
            multiline
            minRows={2}
            value={valeurs.commentaire}
            onChange={(e) => onChanger(cle, { ...valeurs, commentaire: e.target.value })}
          />
        </Grid>
        <Grid size={{ xs: 12 }}>
          <Button type="submit" variant="contained" disabled={enCours}>
            {t("dossierDetail.formBouton")}
          </Button>
        </Grid>
      </Grid>
    </Box>
  );
}

export default function DossierDetailPage() {
  const { id } = useParams();
  const { t, tRef, locale } = useLangue();
  const { utilisateur } = useSelector((state) => state.auth);
  const { afficherSucces } = useNotifier();
  const peutGererProduction = utilisateur?.role === "ADMIN" || utilisateur?.role === "CHEF_ATELIER";

  const [dossier, setDossier] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [nouvelleEtape, setNouvelleEtape] = useState("");
  const [confirmationStatutDossier, setConfirmationStatutDossier] = useState(null);

  const [controles, setControles] = useState([]);
  const [chargementControle, setChargementControle] = useState(false);
  // RG28 : un formulaire de contrôle par composant (clé = id du composant),
  // ou "global" pour un devis hors catalogue.
  const [formulairesControle, setFormulairesControle] = useState({});
  const [erreursControle, setErreursControle] = useState({});
  const [commande, setCommande] = useState(null);

  // RG35, RG38 : exécutions d'opération (temps réel saisi par le Chef
  // d'atelier) — jusqu'ici sans aucune interface malgré l'API disponible.
  const [executions, setExecutions] = useState([]);
  const [chargementExecutions, setChargementExecutions] = useState(false);
  const [formulaireExecution, setFormulaireExecution] = useState({});
  const [executionEnCours, setExecutionEnCours] = useState(null);
  // P3.6 : `modifierExecutionOperation` n'était appelé nulle part. Une saisie
  // de temps réel erronée (RG35) ne pouvait donc plus être rectifiée — au
  // mieux on empilait une exécution sur la même ligne de devis, ce qui
  // fausse le contrôle du prix de revient (RG28) et la comparaison réel/devis.
  const [executionEnCorrection, setExecutionEnCorrection] = useState(null);
  const [formulaireCorrection, setFormulaireCorrection] = useState({});

  const charger = () => {
    setChargement(true);
    recupererDossier(id)
      .then((d) => {
        setDossier(d);
        // RG28 : le devis du dossier porte les LigneDevis prévisionnelles qui
        // définissent les composants à contrôler à la clôture.
        if (d.commande) {
          recupererCommande(d.commande)
            .then(setCommande)
            .catch(() => setCommande(null));
        }
      })
      .catch(() => setErreur(t("dossierDetail.erreurChargement")))
      .finally(() => setChargement(false));
  };

  const chargerControle = () => {
    setChargementControle(true);
    recupererControlesParDossier(id)
      .then(setControles)
      .catch(() => setControles([]))
      .finally(() => setChargementControle(false));
  };

  const chargerExecutions = () => {
    setChargementExecutions(true);
    listerExecutionsOperation(id)
      .then((d) => setExecutions(Array.isArray(d) ? d : d.results || []))
      .catch(() => setExecutions([]))
      .finally(() => setChargementExecutions(false));
  };

  useEffect(() => {
    charger();
    chargerControle();
    chargerExecutions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const gererChangementStatutDossier = async (nouveauStatut) => {
    setConfirmationStatutDossier(null);
    setEnCours(true);
    setErreur("");
    try {
      await modifierDossier(dossier.id, { statut_production: nouveauStatut });
      afficherSucces(
        t("dossierDetail.statutMisAJour", { statut: tRef("statutsProduction", nouveauStatut, LIBELLES_STATUT_PRODUCTION) })
      );
      charger();
    } catch {
      setErreur(t("dossierDetail.erreurStatut"));
    } finally {
      setEnCours(false);
    }
  };

  const gererAjoutEtape = async (evenement) => {
    evenement.preventDefault();
    if (!nouvelleEtape.trim()) return;
    setEnCours(true);
    setErreur("");
    try {
      await creerEtape({ dossier: dossier.id, libelle: nouvelleEtape });
      afficherSucces(t("dossierDetail.etapeAjoutee"));
      setNouvelleEtape("");
      charger();
    } catch {
      setErreur(t("dossierDetail.erreurAjoutEtape"));
    } finally {
      setEnCours(false);
    }
  };

  // RG35, RG38 : le Chef d'atelier saisit le temps réel d'une opération du
  // devis, comparée par la suite à l'estimation (temps_estime) au contrôle
  // du prix de revient (RG28).
  const gererSaisieExecution = async (ligneOperationDevis) => {
    const valeurs = formulaireExecution[ligneOperationDevis.id] || {};
    if (!valeurs.temps_reel) return;
    setExecutionEnCours(ligneOperationDevis.id);
    setErreur("");
    try {
      await creerExecutionOperation({
        dossier: dossier.id,
        ligne_operation_devis: ligneOperationDevis.id,
        poste: ligneOperationDevis.poste,
        temps_reel: valeurs.temps_reel,
        statut: valeurs.statut || "EXECUTEE",
      });
      afficherSucces(t("dossierDetail.tempsEnregistre"));
      setFormulaireExecution((f) => ({ ...f, [ligneOperationDevis.id]: {} }));
      chargerExecutions();
    } catch (err) {
      const donnees = err.response?.data;
      setErreur(donnees ? JSON.stringify(donnees) : t("dossierDetail.erreurTempsReel"));
    } finally {
      setExecutionEnCours(null);
    }
  };

  // P3.6 : correction du temps réel / du statut d'une exécution déjà saisie.
  // Le serializer verrouille dossier, ligne d'opération et poste : seules les
  // valeurs saisies à tort sont rectifiables (RG35).
  const ouvrirCorrectionExecution = (execution) => {
    setErreur("");
    setExecutionEnCorrection(execution.id);
    setFormulaireCorrection({
      temps_reel: String(execution.temps_reel ?? ""),
      statut: execution.statut || "EXECUTEE",
    });
  };

  const annulerCorrectionExecution = () => {
    setExecutionEnCorrection(null);
    setFormulaireCorrection({});
  };

  const gererCorrectionExecution = async (execution) => {
    setErreur("");
    setExecutionEnCours(execution.id);
    try {
      await modifierExecutionOperation(execution.id, {
        temps_reel: formulaireCorrection.temps_reel,
        statut: formulaireCorrection.statut,
      });
      afficherSucces(t("dossierDetail.executionCorrigee"));
      annulerCorrectionExecution();
      chargerExecutions();
    } catch (err) {
      const donnees = err.response?.data;
      setErreur(
        donnees?.temps_reel?.[0]
        || donnees?.statut?.[0]
        || t("dossierDetail.erreurCorrectionExecution")
      );
    } finally {
      setExecutionEnCours(null);
    }
  };

  const gererChangementStatutEtape = async (etapeId, nouveauStatut) => {
    setEnCours(true);
    setErreur("");
    try {
      await modifierEtape(etapeId, { statut: nouveauStatut });
      afficherSucces(t("dossierDetail.statutEtapeMisAJour"));
      charger();
    } catch {
      setErreur(t("dossierDetail.erreurStatutEtape"));
    } finally {
      setEnCours(false);
    }
  };

  const changerFormulaireControle = (cle, valeurs) =>
    setFormulairesControle((s) => ({ ...s, [cle]: valeurs }));

  const gererSoumissionControle = async (evenement, cle) => {
    evenement.preventDefault();
    const composantId = cle === "global" ? null : Number(cle);
    const valeurs = formulairesControle[cle] || {};
    setEnCours(true);
    setErreursControle((s) => ({ ...s, [cle]: "" }));
    try {
      const donnees = await creerControle({
        dossier: dossier.id,
        composant: composantId,
        cout_matieres_reel: valeurs.cout_matieres_reel || 0,
        cout_temps_machine_reel: valeurs.cout_temps_machine_reel || 0,
        marge_cible_pourcentage: valeurs.marge_cible_pourcentage || 20,
        commentaire: valeurs.commentaire || "",
      });
      afficherSucces(
        composantId
          ? t("dossierDetail.controleComposantEnregistre")
          : t("dossierDetail.controlePrixRevientEnregistre")
      );
      setControles((s) => [...s, donnees]);
    } catch (error) {
      const detail =
        error?.response?.data?.composant?.[0] ||
        error?.response?.data?.dossier?.[0] ||
        error?.response?.data?.non_field_errors?.[0] ||
        t("dossierDetail.erreurEnregistrementControle");
      setErreursControle((s) => ({ ...s, [cle]: detail }));
    } finally {
      setEnCours(false);
    }
  };

  if (chargement) {
    return (
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2, mt: 12 }}>
        <CircularProgress />
        <Typography variant="body2" color="text.secondary">
          {t("dossierDetail.chargement")}
        </Typography>
      </Box>
    );
  }

  if (!dossier) {
    return <Alert severity="error">{erreur || t("dossierDetail.introuvable")}</Alert>;
  }

  const etapes = dossier.etapes || [];
  const etapesTerminees = etapes.filter((e) => e.statut === "TERMINEE").length;
  const progression = etapes.length > 0 ? Math.round((etapesTerminees / etapes.length) * 100) : 0;

  // RG35, RG38 : gamme d'opérations réellement engagée au devis (RG39),
  // et exécutions déjà saisies pour ce dossier — pour ne proposer la
  // saisie que sur les opérations pas encore exécutées.
  const lignesOperationDevis = commande?.devis?.lignes_operation_detail || [];
  const executionsParLigne = new Map(executions.map((e) => [e.ligne_operation_devis, e]));
  // RG28 : lignes de devis prévisionnelles (une par composant) issues du
  // devis du dossier — elles définissent les contrôles à établir.
  const lignesDevis = commande?.devis?.lignes_devis || [];

  return (
    <Box>
      {/* En-tête de page : pastille + titre + sous-titre, statut en action */}
      <PageHeader
        icone={<FolderOpenIcon />}
        titre={t("dossierDetail.titre", { numero: dossier.numero_dossier })}
        sousTitre={t("dossierDetail.sousTitre", { numero: dossier.commande_numero, atelier: dossier.atelier_nom })}
        centre
        taillePastille={28}
        titreVariant="h6"
        action={
          <Stack direction="row" spacing={1} alignItems="center">
            <BoutonExport
              surPdf={async () => {
                const { exporterPDF, metaEdition, colonne, colonnePerso } = await import("../utils/exportateur");
                const metas = [
                  { libelle: t("dossierDetail.commandeLiee"), valeur: dossier.commande_numero },
                  { libelle: t("commandes.colonnes.atelier"), valeur: dossier.atelier_nom },
                  { libelle: t("dossierDetail.export.metaCreeLe"), valeur: formaterDateLongue(dossier.date_creation, locale) },
                  { libelle: t("dossierDetail.export.metaAvancement"), valeur: `${etapesTerminees} / ${t("dossierDetail.etapes", { n: etapes.length, s: etapes.length > 1 ? "s" : "" })}` },
                ];
                await exporterPDF({
                  fichier: `Dossier_${dossier.numero_dossier}_${Date.now()}.pdf`,
                  titre: t("dossierDetail.titre", { numero: dossier.numero_dossier }),
                  sousTitre: t("dossierDetail.sousTitre", { numero: dossier.commande_numero, atelier: dossier.atelier_nom }),
                  meta: metaEdition(etapes.length, t("dossierDetail.export.docEtapesProduction"), t, locale),
                  colonnes: etapes.length > 0 ? [
                    colonnePerso("#", (_, i) => String(i + 1)),
                    colonne(t("dossierDetail.export.colLibelle"), "libelle", "left"),
                    colonnePerso(t("devisDetail.statut"), (e) => tRef("statutsEtape", e.statut, LIBELLES_STATUT_ETAPE)),
                    colonnePerso(t("dossierDetail.export.colDebut"), (e) => e.date_debut ? formaterDateLongue(e.date_debut, locale) : "—"),
                    colonnePerso(t("dossierDetail.export.colFin"), (e) => e.date_fin ? formaterDateLongue(e.date_fin, locale) : "—"),
                  ] : [],
                  lignes: etapes,
                  note: controles.length > 0
                    ? t("dossierDetail.export.noteControles", { n: controles.length, s: controles.length > 1 ? "s" : "" })
                    : "",
                  signatures: [
                    { titre: t("dossierDetail.export.sigChefAtelier"), nom: "" },
                    { titre: t("dossierDetail.export.sigAgentSdo"), nom: "" },
                  ],
                });
              }}
              surExcel={async () => {
                const { exporterExcel, metaEdition, colonne, colonnePerso } = await import("../utils/exportateur");
                await exporterExcel({
                  fichier: `Dossier_${dossier.numero_dossier}_${Date.now()}.xlsx`,
                  feuilles: [
                    {
                      nom: t("dossierDetail.export.feuilleEtapes"), titre: t("dossierDetail.titre", { numero: dossier.numero_dossier }),
                      sousTitre: t("dossierDetail.export.sousTitreProduction"),
                      meta: metaEdition(etapes.length, t("dossierDetail.export.feuilleEtapes"), t, locale),
                      colonnes: [
                        colonnePerso("#", (_, i) => String(i + 1)),
                        colonne(t("dossierDetail.export.colLibelle"), "libelle", "left"),
                        colonnePerso(t("devisDetail.statut"), (e) => tRef("statutsEtape", e.statut, LIBELLES_STATUT_ETAPE)),
                        colonnePerso(t("dossierDetail.export.colDebut"), (e) => e.date_debut ? formaterDateLongue(e.date_debut, locale) : "—"),
                        colonnePerso(t("dossierDetail.export.colFin"), (e) => e.date_fin ? formaterDateLongue(e.date_fin, locale) : "—"),
                      ],
                      lignes: etapes,
                    },
                    {
                      nom: t("dossierDetail.export.feuilleControles"), titre: t("dossierDetail.export.titreRentabilite"),
                      sousTitre: t("dossierDetail.titre", { numero: dossier.numero_dossier }),
                      meta: metaEdition(controles.length, t("dossierDetail.export.docFichesControle"), t, locale),
                      colonnes: controles.length > 0 ? [
                        colonnePerso(t("dossierDetail.export.colComposant"), (c) => c.composant_designation || t("dossierDetail.global"), "left"),
                        colonnePerso(t("dossierDetail.export.colCoutEstime"), (c) => formaterMontant(c.cout_estime_comparaison, locale), "right"),
                        colonnePerso(t("dossierDetail.export.colCoutReel"), (c) => formaterMontant(c.cout_reel_total, locale), "right"),
                        colonnePerso(t("dossierDetail.export.colMargeReelle"), (c) => `${c.marge_reelle_pourcentage}%`, "right"),
                        colonnePerso(t("dossierDetail.export.colMargeCible"), (c) => `${c.marge_cible_pourcentage}%`, "right"),
                        colonnePerso(t("dossierDetail.export.colResultat"), (c) => tRef("resultatsControle", c.resultat, LIBELLES_RESULTAT_CONTROLE)),
                      ] : [],
                      lignes: controles,
                    },
                  ],
                });
              }}
              libelle={t("commun.exporter")}
              taille="small"
            />
            <Chip
              label={tRef("statutsProduction", dossier.statut_production, LIBELLES_STATUT_PRODUCTION)}
              color={COULEURS_STATUT[dossier.statut_production] || "default"}
              size="small"
            />
          </Stack>
        }
      />

      {erreur && <Alert severity="error" sx={{ mb: 3 }}>{erreur}</Alert>}

      {/* Synthèse du dossier */}
      <Card sx={{ mb: 3, boxShadow: 1 }}>
        <CardContent>
          <Grid container spacing={2.5}>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <ElementInfo
                icone={<AssignmentIcon sx={{ fontSize: 18 }} />}
                libelle={t("dossierDetail.commandeLiee")}
                valeur={dossier.commande_numero}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <ElementInfo
                icone={<BusinessIcon sx={{ fontSize: 18 }} />}
                libelle={t("commandes.colonnes.atelier")}
                valeur={dossier.atelier_nom}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <ElementInfo
                icone={<EventIcon sx={{ fontSize: 18 }} />}
                libelle={t("dossierDetail.creeLe")}
                valeur={formaterDate(dossier.date_creation, locale)}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 3 }}>
              <ElementInfo
                icone={<FactCheckIcon sx={{ fontSize: 18 }} />}
                libelle={t("dossierDetail.avancement")}
                valeur={`${etapesTerminees} / ${t("dossierDetail.etapes", { n: etapes.length, s: etapes.length > 1 ? "s" : "" })}`}
              />
            </Grid>
            {dossier.date_cloture && (
              <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                <ElementInfo
                  icone={<EventIcon sx={{ fontSize: 18 }} />}
                  libelle={t("dossierDetail.clotureLe")}
                  valeur={formaterDate(dossier.date_cloture, locale)}
                />
              </Grid>
            )}
          </Grid>

          {peutGererProduction && (
            <>
              <Divider sx={{ my: 2.5 }} />
              <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                <Typography variant="subtitle2" color="text.secondary">
                  {t("dossierDetail.faireEvolver")}
                </Typography>
                {["CREE", "EN_COURS", "TERMINE"].map((statut) => (
                  <Button
                    key={statut}
                    size="small"
                    variant={dossier.statut_production === statut ? "contained" : "outlined"}
                    disabled={enCours}
                    onClick={() => setConfirmationStatutDossier(statut)}
                  >
                    {tRef("statutsProduction", statut, LIBELLES_STATUT_PRODUCTION)}
                  </Button>
                ))}
              </Stack>
            </>
          )}
        </CardContent>
      </Card>

      {/* Avancement de la production : frise des étapes */}
      <Card sx={{ boxShadow: 1, mb: 3 }}>
        <CardContent>
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {t("dossierDetail.titreAvancement")}
            </Typography>
            {etapes.length > 0 && (
              <Chip
                label={`${progression} %`}
                size="small"
                color={progression === 100 ? "success" : progression > 0 ? "warning" : "default"}
                variant="outlined"
              />
            )}
          </Stack>

          {etapes.length > 0 && (
            <LinearProgress
              variant="determinate"
              value={progression}
              sx={{ height: 8, borderRadius: 4, mb: 3 }}
              color={progression === 100 ? "success" : "primary"}
            />
          )}

          {etapes.map((etape, index) => {
            const traitement = COULEURS_ETAPE[etape.statut] || COULEURS_ETAPE.A_FAIRE;
            return (
              <Box key={etape.id} sx={{ display: "flex", gap: 2 }}>
                <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <Box
                    sx={{
                      width: 26, height: 26, borderRadius: "50%", flexShrink: 0,
                      bgcolor: (theme) => alpha(traitement.principale, theme.palette.mode === "dark" ? 0.22 : 0.1), border: "2px solid", borderColor: traitement.principale,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      color: traitement.principale, fontSize: 13, fontWeight: 700,
                    }}
                  >
                    {index + 1}
                  </Box>
                  {index < etapes.length - 1 && (
                    <Box sx={{ width: 2, flexGrow: 1, bgcolor: "divider", my: 0.5, minHeight: 26 }} />
                  )}
                </Box>
                <Box sx={{ pb: 3, flexGrow: 1, minWidth: 0 }}>
                  <Stack
                    direction="row"
                    justifyContent="space-between"
                    alignItems="center"
                    spacing={1.5}
                    sx={{ px: 1.5, py: 0.75, borderRadius: 1.5, bgcolor: (theme) => alpha(traitement.principale, theme.palette.mode === "dark" ? 0.22 : 0.1) }}
                  >
                    <Typography variant="body1" sx={{ fontWeight: 600 }} noWrap>
                      {etape.libelle}
                    </Typography>
                    {peutGererProduction ? (
                      <TextField
                        select
                        size="small"
                        value={etape.statut}
                        onChange={(e) => gererChangementStatutEtape(etape.id, e.target.value)}
                        sx={{ minWidth: 140, flexShrink: 0 }}
                      >
                        {Object.keys(LIBELLES_STATUT_ETAPE).map((code) => (
                          <MenuItem key={code} value={code}>
                            {tRef("statutsEtape", code, LIBELLES_STATUT_ETAPE)}
                          </MenuItem>
                        ))}
                      </TextField>
                    ) : (
                      <Chip
                        label={tRef("statutsEtape", etape.statut, LIBELLES_STATUT_ETAPE)}
                        size="small"
                        color={traitement.chip}
                      />
                    )}
                  </Stack>
                  <Typography variant="caption" color="text.secondary" sx={{ px: 1.5, mt: 0.5, display: "block" }}>
                    {t("dossierDetail.debutFin", { debut: formaterDate(etape.date_debut, locale), fin: formaterDate(etape.date_fin, locale) })}
                  </Typography>
                </Box>
              </Box>
            );
          })}

          {etapes.length === 0 && (
            <Box sx={{ textAlign: "center", py: 4 }}>
              <Typography color="text.secondary">
                {t("dossierDetail.aucuneEtape")}
              </Typography>
            </Box>
          )}

          {peutGererProduction && (
            <>
              <Divider sx={{ my: 2.5 }} />
              <Box component="form" onSubmit={gererAjoutEtape} sx={{ display: "flex", gap: 1 }}>
                <TextField
                  label={t("dossierDetail.nouvelleEtape")}
                  size="small"
                  fullWidth
                  value={nouvelleEtape}
                  onChange={(e) => setNouvelleEtape(e.target.value)}
                />
                <Button type="submit" variant="contained" startIcon={<AddIcon />} disabled={enCours}>
                  {t("dossierDetail.ajouter")}
                </Button>
              </Box>
            </>
          )}
        </CardContent>
      </Card>

      {/* RG35, RG38 : suivi des opérations — saisie du temps réel par le
          Chef d'atelier, comparé à l'engagement du devis (RG39). */}
      <Card sx={{ boxShadow: 1, mb: 3 }}>
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
            {t("dossierDetail.titreOperations")}
          </Typography>

          {lignesOperationDevis.length === 0 && (
            <Typography color="text.secondary">
              {t("dossierDetail.aucuneGammeOperation")}
            </Typography>
          )}

          {lignesOperationDevis.map((ligne) => {
            const execution = executionsParLigne.get(ligne.id);
            const valeursForm = formulaireExecution[ligne.id] || {};
            return (
              <Box
                key={ligne.id}
                sx={{ mb: 1.5, p: 1.5, borderRadius: 1, border: "1px solid", borderColor: "divider" }}
              >
                <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap">
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t("dossierDetail.operationLigne", { ordre: ligne.ordre_execution, poste: ligne.poste_nom })}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t("dossierDetail.estime", { n: formaterNombre(ligne.temps_estime, locale) })}
                  </Typography>
                </Stack>

                {execution ? (
                  executionEnCorrection === execution.id && peutGererProduction ? (
                    <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 1 }} alignItems="center">
                      <TextField
                        label={t("dossierDetail.formTempsReel")}
                        type="number"
                        size="small"
                        inputProps={{ min: 1 }}
                        value={formulaireCorrection.temps_reel}
                        onChange={(e) =>
                          setFormulaireCorrection((f) => ({ ...f, temps_reel: e.target.value }))
                        }
                      />
                      <TextField
                        select
                        label={t("devisDetail.statut")}
                        size="small"
                        sx={{ minWidth: 140 }}
                        value={formulaireCorrection.statut}
                        onChange={(e) =>
                          setFormulaireCorrection((f) => ({ ...f, statut: e.target.value }))
                        }
                      >
                        {Object.keys(LIBELLES_STATUT_EXECUTION).map((code) => (
                          <MenuItem key={code} value={code}>
                            {tRef("statutsExecution", code, LIBELLES_STATUT_EXECUTION)}
                          </MenuItem>
                        ))}
                      </TextField>
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={executionEnCours === execution.id}
                        onClick={annulerCorrectionExecution}
                      >
                        {t("commun.annuler")}
                      </Button>
                      <Button
                        size="small"
                        variant="contained"
                        disabled={executionEnCours === execution.id || !formulaireCorrection.temps_reel}
                        onClick={() => gererCorrectionExecution(execution)}
                      >
                        {t("commun.enregistrer")}
                      </Button>
                    </Stack>
                  ) : (
                    <Box sx={{ mt: 0.5 }}>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        {t("dossierDetail.tempsReelLigne", {
                          n: formaterNombre(execution.temps_reel, locale),
                          statut: tRef("statutsExecution", execution.statut, LIBELLES_STATUT_EXECUTION),
                        })}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                        {t("dossierDetail.saisiPar", {
                          nom: execution.utilisateur_nom || VALEUR_VIDE,
                          date: execution.date_saisie ? formaterDateHeure(execution.date_saisie, locale) : VALEUR_VIDE,
                        })}
                      </Typography>
                      {peutGererProduction && dossier.statut_production !== "TERMINE" && (
                        <Stack direction="row" spacing={1} sx={{ mt: 0.5 }}>
                          <Button
                            size="small"
                            color="inherit"
                            onClick={() => ouvrirCorrectionExecution(execution)}
                          >
                            {t("dossierDetail.corrigerExecution")}
                          </Button>
                          <Typography variant="caption" color="text.secondary" sx={{ alignSelf: "center" }}>
                            {t("dossierDetail.aideCorrectionExecution")}
                          </Typography>
                        </Stack>
                      )}
                    </Box>
                  )
                ) : peutGererProduction ? (
                  <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 1 }} alignItems="center">
                    <TextField
                      label={t("dossierDetail.formTempsReel")}
                      type="number"
                      size="small"
                      value={valeursForm.temps_reel || ""}
                      onChange={(e) =>
                        setFormulaireExecution((f) => ({
                          ...f, [ligne.id]: { ...valeursForm, temps_reel: e.target.value },
                        }))
                      }
                    />
                    <TextField
                      select
                      label={t("devisDetail.statut")}
                      size="small"
                      sx={{ minWidth: 140 }}
                      value={valeursForm.statut || "EXECUTEE"}
                      onChange={(e) =>
                        setFormulaireExecution((f) => ({
                          ...f, [ligne.id]: { ...valeursForm, statut: e.target.value },
                        }))
                      }
                    >
                      {Object.keys(LIBELLES_STATUT_EXECUTION).map((code) => (
                        <MenuItem key={code} value={code}>
                          {tRef("statutsExecution", code, LIBELLES_STATUT_EXECUTION)}
                        </MenuItem>
                      ))}
                    </TextField>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={executionEnCours === ligne.id}
                      onClick={() => gererSaisieExecution(ligne)}
                    >
                      {t("commun.enregistrer")}
                    </Button>
                  </Stack>
                ) : (
                  <Typography variant="caption" color="text.secondary">
                    {t("dossierDetail.pasEncoreExecutee")}
                  </Typography>
                )}
              </Box>
            );
          })}
        </CardContent>
      </Card>

      {/* Contrôle du prix de revient (RG23, RG24, RG28) — uniquement après clôture */}
      {dossier.statut_production === "TERMINE" && (
        <Card sx={{ boxShadow: 1 }}>
          <CardContent>
            <Stack direction="row" alignItems="center" spacing={1.25} sx={{ mb: 2 }}>
              <PastilleIcone icone={<FactCheckIcon sx={{ fontSize: 18 }} />} taille={32} />
              <Box>
                <Typography variant="h6" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                  {t("dossierDetail.titreControle")}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {lignesDevis.length > 0
                    ? t("dossierDetail.controleParComposant")
                    : t("dossierDetail.controleGlobal")}
                </Typography>
              </Box>
            </Stack>

            {chargementControle && (
              <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
                <CircularProgress size={28} />
              </Box>
            )}

            {!chargementControle && lignesDevis.length > 0 && (
              <Stack spacing={2}>
                {lignesDevis.map((ligne) => {
                  const controle = controles.find((c) => c.composant === ligne.composant);
                  return (
                    <Box
                      key={ligne.id}
                      sx={{ p: 2, borderRadius: 1.5, border: "1px solid", borderColor: "divider" }}
                    >
                      <Stack
                        direction="row"
                        justifyContent="space-between"
                        alignItems="center"
                        spacing={1.5}
                        flexWrap="wrap"
                        useFlexGap
                        sx={{ mb: 1.5 }}
                      >
                        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                          {t("dossierDetail.composantLigne", { ordre: ligne.composant_ordre, designation: ligne.composant_designation })}
                        </Typography>
                        {controle && (
                          <Chip
                            label={tRef("resultatsControle", controle.resultat, LIBELLES_RESULTAT_CONTROLE)}
                            color={COULEURS_RESULTAT_CONTROLE[controle.resultat] || "default"}
                            size="small"
                          />
                        )}
                      </Stack>
                      {ligne.remarque && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1.5, fontStyle: "italic" }}>
                          {t("dossierDetail.remarqueLigne", { remarque: ligne.remarque })}
                        </Typography>
                      )}
                      {controle ? (
                        <ResultatControle controle={controle} parComposant />
                      ) : peutGererProduction ? (
                        <FormulaireControle
                          cle={String(ligne.composant)}
                          valeurs={formulairesControle[String(ligne.composant)] || {
                            cout_matieres_reel: "", cout_temps_machine_reel: "",
                            marge_cible_pourcentage: "20", commentaire: "",
                          }}
                          onChanger={changerFormulaireControle}
                          onSoumettre={gererSoumissionControle}
                          enCours={enCours}
                          erreur={erreursControle[String(ligne.composant)]}
                        />
                      ) : (
                        <Typography variant="body2" color="text.secondary">
                          {t("dossierDetail.controleNonEtabli")}
                        </Typography>
                      )}
                    </Box>
                  );
                })}
              </Stack>
            )}

            {!chargementControle && lignesDevis.length === 0 && (
              controles[0] ? (
                <ResultatControle controle={controles[0]} />
              ) : peutGererProduction ? (
                <FormulaireControle
                  cle="global"
                  valeurs={formulairesControle.global || {
                    cout_matieres_reel: "", cout_temps_machine_reel: "",
                    marge_cible_pourcentage: "20", commentaire: "",
                  }}
                  onChanger={changerFormulaireControle}
                  onSoumettre={gererSoumissionControle}
                  enCours={enCours}
                  erreur={erreursControle.global}
                />
              ) : (
                <Box sx={{ textAlign: "center", py: 3 }}>
                  <Typography color="text.secondary">
                    {t("dossierDetail.controleDossierNonEtabli")}
                  </Typography>
                </Box>
              )
            )}
          </CardContent>
        </Card>
      )}

      {/* Dialogue : changement de statut du dossier */}
      <ConfirmDialog
        ouvert={Boolean(confirmationStatutDossier)}
        titre={t("dossierDetail.dialogueTitre")}
        icone={<FolderOpenIcon sx={{ fontSize: 24 }} />}
        couleur={confirmationStatutDossier === "TERMINE" ? "success" : confirmationStatutDossier === "EN_COURS" ? "warning" : "primary"}
        texteConfirmer={confirmationStatutDossier ? tRef("statutsProduction", confirmationStatutDossier, LIBELLES_STATUT_PRODUCTION) : t("commun.confirmer")}
        enCours={enCours}
        onConfirmer={() => gererChangementStatutDossier(confirmationStatutDossier)}
        onAnnuler={() => setConfirmationStatutDossier(null)}
        message={
          confirmationStatutDossier === "EN_COURS"
            ? t("dossierDetail.dialogueEnCours")
            : confirmationStatutDossier === "TERMINE"
              ? t("dossierDetail.dialogueTermine")
              : t("dossierDetail.dialogueCree")
        }
      />
    </Box>
  );
}
