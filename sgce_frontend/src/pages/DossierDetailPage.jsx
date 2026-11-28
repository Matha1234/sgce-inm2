import { useEffect, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, Divider, Grid, LinearProgress,
  MenuItem, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField,
  Typography,
} from "@mui/material";
import FolderOpenIcon from "@mui/icons-material/FolderOpen";
import AssignmentIcon from "@mui/icons-material/Assignment";
import BusinessIcon from "@mui/icons-material/Business";
import EventIcon from "@mui/icons-material/Event";
import FactCheckIcon from "@mui/icons-material/FactCheck";
import AddIcon from "@mui/icons-material/Add";
import PlayArrowIcon from "@mui/icons-material/PlayArrow";
import StopCircleIcon from "@mui/icons-material/StopCircle";
import DoneAllIcon from "@mui/icons-material/DoneAll";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import CalculateIcon from "@mui/icons-material/Calculate";
import EditIcon from "@mui/icons-material/Edit";
import { useParams } from "react-router-dom";
import { alpha } from "@mui/material/styles";
import { useSelector } from "react-redux";

import {
  creerEtape, creerExecutionOperation, demarrerExecutionOperation, listerExecutionsOperation,
  modifierDossier, modifierEtape, modifierExecutionOperation, recupererCommande, recupererDossier,
  terminerExecutionOperation, validerExecutionOperation,
} from "../api/commandesApi";
import { listerAnnuaire } from "../api/utilisateursApi";
import {
  calculerControle, cloturerControle, corrigerControle, creerControle,
  recupererControle, recupererControlesParDossier,
} from "../api/controleApi";
import BoutonExport from "../components/common/BoutonExport";
import {
  COULEURS_RESULTAT_CONTROLE, COULEURS_STATUT_CONTROLE,
  LIBELLES_RESULTAT_CONTROLE, LIBELLES_STATUT_CONTROLE, LIBELLES_VALORISATION,
  LIBELLES_STATUT_ETAPE, LIBELLES_STATUT_EXECUTION, LIBELLES_STATUT_PRODUCTION,
} from "../constants/roles";
import PageHeader, { PastilleIcone } from "../components/common/PageHeader";
import ConfirmDialog from "../components/common/ConfirmDialog";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDateLongue, formaterDateHeure, formaterNombre, VALEUR_VIDE } from "../i18n/formatters";
import { decrirePlagePrix } from "../utils/prix";
import { erreursParChamp, messageErreurApi } from "../utils/erreursApi";
import {
  peutEcrireControle as rolePeutEcrireControle,
  peutGererProduction as rolePeutGererProduction,
  peutVoirRentabilite,
} from "../utils/permissions";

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

function normaliserListe(donnees) {
  return Array.isArray(donnees) ? donnees : donnees?.results || [];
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

/**
 * Bande de prix de vente RG36 du devis rattache a la fiche de controle
 * (module 4, decision Q9) : notion DISTINCTE de la marge cible, qui seule
 * qualifie la rentabilite. Retourne null quand le devis n'a aucune bande
 * exploitable (hors catalogue ou prix de revient nul) : l'appelant affiche
 * alors une mention explicite au lieu d'une plage vide.
 */
function decrireBandeRG36(controle, t, locale) {
  const bande = controle.bande_marge_rg36;
  if (!bande) return null;
  return {
    texte: decrirePlagePrix({
      t,
      min: bande.borne_min,
      max: bande.borne_max,
      clePlage: "devisDetail.plagePrixAutorisee",
      cleMinSeul: "devisDetail.plagePrixMinSeul",
      cleMaxSeul: "devisDetail.plagePrixMaxSeul",
      formater: (v) => formaterMontant(v, locale),
    }),
    dansBande: bande.dans_bande,
  };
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
    <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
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
  const bandeRG36 = decrireBandeRG36(controle, t, locale);

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 2.5, alignItems: "center" }}>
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

      {/* Module 4 (decisions Q9 et Q10) : trois precisions que l'ecran ne
          donnait pas. (1) La qualification se lit contre la marge CIBLE
          +/- la tolerance, non contre la fourchette du produit ; (2) la part
          du prix de vente imputee au composant (prorata hors options) est la
          base reelle de la marge affichee ; (3) la bande RG36 du devis est
          rappellee separement, avec signalement explicite si le prix de vente
          engage s'est avere hors bande. */}
      <Stack spacing={0.5} sx={{ mt: 1.5 }}>
        <Typography variant="caption" color="text.secondary">
          {t("dossierDetail.qualificationCible", { seuil: controle.seuil_ecart_significatif })}
        </Typography>
        {controle.prix_vente_impute != null && (
          <Typography variant="caption" color="text.secondary">
            {`${t("dossierDetail.prixVenteImpute")} : ${formaterMontant(controle.prix_vente_impute, locale)}`}
          </Typography>
        )}
        {bandeRG36 ? (
          <Typography
            variant="caption"
            sx={{ fontWeight: 600 }}
            color={bandeRG36.dansBande ? "text.secondary" : "warning.main"}
          >
            {bandeRG36.dansBande
              ? bandeRG36.texte
              : `${bandeRG36.texte} — ${t("dossierDetail.prixVenteHorsBande")}`}
          </Typography>
        ) : (
          <Typography variant="caption" color="text.disabled">
            {t("dossierDetail.bandePrixVenteAbsente")}
          </Typography>
        )}
      </Stack>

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

// Module 8 (§5, §10) : une donnée absente s'affiche « Absente », jamais
// confondue avec un coût réellement nul (conserver la distinction zéro/absent).
function montantOuAbsent(valeur, locale, libelleAbsent) {
  if (valeur === null || valeur === undefined || valeur === "") return libelleAbsent;
  return formaterMontant(valeur, locale);
}

// Tableau de comparaison réel / prévisionnel (§5) — convention du projet :
// écart = réel − prévisionnel, positif = dépassement.
function TableauComparaison({ analyse }) {
  const { t, locale } = useLangue();
  const absent = t("dossierDetail.m8ValeurAbsente");
  const lignes = [
    { code: "matiere", libelle: t("dossierDetail.m8LigneMatiere") },
    { code: "production", libelle: t("dossierDetail.m8LigneProduction") },
    { code: "total", libelle: t("dossierDetail.m8LigneTotal") },
  ];
  return (
    <Box sx={{ mt: 1.5 }}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {t("dossierDetail.m8AnalyseTitre")}
      </Typography>
      <Table size="small">
        <TableHead>
          <TableRow>
            <TableCell>{t("dossierDetail.m8ColBrique")}</TableCell>
            <TableCell align="right">{t("dossierDetail.m8ColPrevisionnel")}</TableCell>
            <TableCell align="right">{t("dossierDetail.m8ColReel")}</TableCell>
            <TableCell align="right">{t("dossierDetail.m8ColEcart")}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {lignes.map(({ code, libelle }) => {
            const brique = analyse[code] || {};
            const ecart = brique.ecart;
            return (
              <TableRow key={code}>
                <TableCell component="th" scope="row">{libelle}</TableCell>
                <TableCell align="right">{montantOuAbsent(brique.previsionnel, locale, absent)}</TableCell>
                <TableCell align="right">{montantOuAbsent(brique.reel, locale, absent)}</TableCell>
                <TableCell
                  align="right"
                  sx={{ fontWeight: 600, color: ecart > 0 ? "error.main" : ecart < 0 ? "success.main" : "text.primary" }}
                >
                  {ecart === null || ecart === undefined ? absent : `${Number(ecart) > 0 ? "+" : ""}${formaterMontant(ecart, locale)}`}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </Box>
  );
}

// Détail des données sources (matières valorisées, exécutions comptées) —
// chaque ligne porte sa source de valorisation, gage de reproductibilité (§3/§4).
function DetailsSources({ analyse }) {
  const { t, tRef, locale } = useLangue();
  const matiere = analyse?.sources?.matiere;
  const production = analyse?.sources?.production;
  return (
    <Box sx={{ mt: 1, p: 1.5, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
      {production && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
          {t("dossierDetail.m8ResumeProduction", {
            comptees: production.executions_comptees,
            minutes: formaterNombre(production.temps_total_minutes || 0, locale),
            enCours: production.executions_en_cours,
            nonValidees: production.executions_non_validees,
          })}
        </Typography>
      )}
      {(matiere?.par_article || []).length > 0 && (
        <Box sx={{ mt: 0.5 }}>
          <Typography variant="caption" sx={{ fontWeight: 700 }}>
            {t("dossierDetail.m8SourcesArticles")}
          </Typography>
          {matiere.par_article.map((ligne) => (
            <Typography key={ligne.article_id} variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {t("dossierDetail.m8SourceArticle", {
                article: ligne.article,
                quantite: formaterNombre(ligne.quantite, locale),
                unite: ligne.unite || "",
                cout: formaterMontant(ligne.cout, locale),
                valorisation: tRef("valorisations", ligne.valorisation, LIBELLES_VALORISATION),
              })}
            </Typography>
          ))}
        </Box>
      )}
      {(production?.par_execution || []).length > 0 && (
        <Box sx={{ mt: 0.5 }}>
          <Typography variant="caption" sx={{ fontWeight: 700 }}>
            {t("dossierDetail.m8SourcesExecutions")}
          </Typography>
          {production.par_execution.map((ligne) => (
            <Typography key={ligne.execution_id} variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {t("dossierDetail.m8SourceExecution", {
                id: ligne.execution_id,
                poste: ligne.poste,
                temps: formaterNombre(ligne.temps_reel_minutes, locale),
                horaire: formaterNombre(ligne.cout_horaire, locale),
                cout: formaterMontant(ligne.cout, locale),
                valorisation: tRef("valorisations", ligne.valorisation, LIBELLES_VALORISATION),
              })}
            </Typography>
          ))}
        </Box>
      )}
    </Box>
  );
}

// Historique des corrections justifiées (§7) — journal en append-only exposé
// en lecture seule : valeur auto-calculée conservée, auteur et date serveur.
function HistoriqueCorrections({ corrections }) {
  const { t, locale } = useLangue();
  if (!corrections || corrections.length === 0) {
    return (
      <Typography variant="caption" color="text.disabled" sx={{ display: "block" }}>
        {t("dossierDetail.m8AucuneCorrection")}
      </Typography>
    );
  }
  return (
    <Stack spacing={0.75} sx={{ mt: 0.5 }}>
      {corrections.map((c) => (
        <Box key={c.id} sx={{ p: 1, borderRadius: 1, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
          <Typography variant="caption" sx={{ fontWeight: 600 }}>
            {t("dossierDetail.m8CorrectionEntree", {
              champ: c.champ_display,
              avant: montantOuAbsent(c.valeur_avant, locale, t("dossierDetail.m8ValeurAbsente")),
              apres: formaterMontant(c.valeur_corrigee, locale),
            })}
          </Typography>
          {c.valeur_calculee != null && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
              {t("dossierDetail.m8CorrectionCalculee", { valeur: formaterMontant(c.valeur_calculee, locale) })}
            </Typography>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
            {t("dossierDetail.m8CorrectionAuteur", {
              motif: c.motif,
              auteur: c.auteur_nom || "—",
              date: formaterDateHeure(c.date_correction, locale),
            })}
          </Typography>
        </Box>
      ))}
    </Stack>
  );
}

/**
 * Panneau module 8 (§10) sous le résultat RG24 : statut de la fiche, valeurs
 * auto-calculées, comparaison réel/prévisionnel, diagnostic de fiabilité
 * (bloquants / avertissements), données sources, historique des corrections
 * et actions d'autorité (calculer, corriger, clôturer) réservées au Chef
 * d'atelier/Admin. L'interface masque ou désactive ; c'est le backend qui
 * décide (§9) — aucune de ces actions ne remplace sa vérification.
 */
function PanneauModule8({ controle, peutGerer, actionEnCours, erreur, surCalculer, surCorriger, surCloturer }) {
  const { t, tRef, locale } = useLangue();
  const [sourcesOuvertes, setSourcesOuvertes] = useState(false);
  const cloture = controle.statut_controle === "CLOTURE";
  const analyse = controle.analyse;
  const bloquants = analyse?.bloquants || [];
  const avertissements = analyse?.avertissements || [];

  const cellule = (libelle, valeur) => (
    <Box sx={{ p: 1.25, borderRadius: 1.5, bgcolor: "background.default", border: "1px solid", borderColor: "divider" }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>{libelle}</Typography>
      <Typography variant="body1" sx={{ fontWeight: 700 }}>{valeur}</Typography>
    </Box>
  );

  return (
    <Box sx={{ mt: 2, pt: 2, borderTop: "1px dashed", borderColor: "divider" }}>
      <Stack direction="row" spacing={1} sx={{ mb: 1.5, alignItems: "center", flexWrap: "wrap" }} useFlexGap>
        <Chip
          size="small"
          label={tRef("statutsControle", controle.statut_controle || "EN_COURS", LIBELLES_STATUT_CONTROLE)}
          color={COULEURS_STATUT_CONTROLE[controle.statut_controle] || "warning"}
        />
        <Typography variant="caption" color="text.secondary">
          {cloture
            ? t("dossierDetail.m8CloturePar", { nom: controle.cloture_par_nom || "—", date: formaterDate(controle.date_cloture, locale) })
            : t("dossierDetail.m8FicheOuverte")}
        </Typography>
      </Stack>

      <Grid container spacing={1}>
        <Grid size={{ xs: 12, sm: 4 }}>
          {cellule(
            t("dossierDetail.m8MatieresCalcule"),
            montantOuAbsent(controle.cout_matieres_reel_calcule, locale, t("dossierDetail.m8JamaisCalcule"))
          )}
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          {cellule(
            t("dossierDetail.m8ProductionCalcule"),
            montantOuAbsent(controle.cout_temps_machine_reel_calcule, locale, t("dossierDetail.m8JamaisCalcule"))
          )}
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          {cellule(
            t("dossierDetail.m8DernierCalcul"),
            controle.date_calcul_auto ? formaterDateHeure(controle.date_calcul_auto, locale) : t("dossierDetail.m8AucunCalcul")
          )}
        </Grid>
      </Grid>

      {analyse && <TableauComparaison analyse={analyse} />}

      {bloquants.length > 0 && (
        <Alert severity="error" sx={{ mt: 1 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            {t("dossierDetail.m8BloquantsTitre")}
          </Typography>
          {bloquants.map((b, i) => (
            <Typography key={i} variant="caption" component="span" sx={{ display: "block" }}>• {b}</Typography>
          ))}
        </Alert>
      )}
      {avertissements.length > 0 && (
        <Alert severity="warning" sx={{ mt: 1 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            {t("dossierDetail.m8AvertsTitre")}
          </Typography>
          {avertissements.map((a, i) => (
            <Typography key={i} variant="caption" component="span" sx={{ display: "block" }}>• {a}</Typography>
          ))}
        </Alert>
      )}

      {analyse && (
        <Box sx={{ mt: 1 }}>
          <Button size="small" onClick={() => setSourcesOuvertes((v) => !v)}>
            {t("dossierDetail.m8SourcesTitre")}
          </Button>
          {sourcesOuvertes && <DetailsSources analyse={analyse} />}
        </Box>
      )}

      <Divider sx={{ my: 1.5 }} />
      <Typography variant="subtitle2">
        {t("dossierDetail.m8CorrectionsTitre", { n: controle.nombre_corrections ?? (controle.corrections || []).length })}
      </Typography>
      <HistoriqueCorrections corrections={controle.corrections} />

      {erreur && (
        <Alert severity="error" sx={{ mt: 1.5 }}>{erreur}</Alert>
      )}

      {peutGerer && !cloture && (
        <Stack direction="row" spacing={1} sx={{ mt: 1.5, flexWrap: "wrap", alignItems: "center" }} useFlexGap>
          <Button
            size="small"
            variant="outlined"
            startIcon={<CalculateIcon />}
            disabled={Boolean(actionEnCours)}
            onClick={() => surCalculer(controle)}
          >
            {t("dossierDetail.m8Calculer")}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<EditIcon />}
            disabled={Boolean(actionEnCours)}
            onClick={() => surCorriger(controle)}
          >
            {t("dossierDetail.m8Corriger")}
          </Button>
          {/* §8 : la clôture reste gouvernée par le backend ; l'interface ne
              fait que refléter le diagnostic (bouton désactivé tant que des
              bloquants subsistent) sans jamais se substituer à sa vérification. */}
          <Button
            size="small"
            variant="contained"
            color="success"
            startIcon={<DoneAllIcon />}
            disabled={Boolean(actionEnCours) || !analyse || !analyse.peut_cloturer}
            onClick={() => surCloturer(controle)}
          >
            {t("dossierDetail.m8Cloturer")}
          </Button>
          {analyse && !analyse.peut_cloturer && (
            <Typography variant="caption" color="text.secondary">
              {t("dossierDetail.m8CloturePrevent")}
            </Typography>
          )}
        </Stack>
      )}
      {peutGerer && cloture && (
        <Typography variant="caption" color="text.disabled" sx={{ display: "block", mt: 1.5 }}>
          {t("dossierDetail.m8FicheProtegee")}
        </Typography>
      )}
    </Box>
  );
}

// Formulaire de saisie des consommations réelles (RG23, RG24, RG28) — clé =
// id du composant contrôlé, ou "global" pour un devis hors catalogue.
function FormulaireControle({ cle, valeurs, onChanger, onSoumettre, enCours, erreur, erreursChamps = {} }) {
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
            value={valeurs.cout_matieres_reel ?? ""}
            onChange={(e) => onChanger(cle, { ...valeurs, cout_matieres_reel: e.target.value })}
            error={Boolean(erreursChamps.cout_matieres_reel)}
            helperText={erreursChamps.cout_matieres_reel}
            slotProps={{ htmlInput: { min: 0, step: "0.01", max: "9999999999.99" } }}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField
            label={t("dossierDetail.formCoutMachine")}
            type="number"
            size="small"
            fullWidth
            value={valeurs.cout_temps_machine_reel ?? ""}
            onChange={(e) => onChanger(cle, { ...valeurs, cout_temps_machine_reel: e.target.value })}
            error={Boolean(erreursChamps.cout_temps_machine_reel)}
            helperText={erreursChamps.cout_temps_machine_reel}
            slotProps={{ htmlInput: { min: 0, step: "0.01", max: "9999999999.99" } }}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6 }}>
          <TextField
            label={t("dossierDetail.formMargeCible")}
            type="number"
            size="small"
            fullWidth
            value={valeurs.marge_cible_pourcentage ?? ""}
            onChange={(e) => onChanger(cle, { ...valeurs, marge_cible_pourcentage: e.target.value })}
            error={Boolean(erreursChamps.marge_cible_pourcentage)}
            helperText={erreursChamps.marge_cible_pourcentage}
            slotProps={{ htmlInput: { min: 0, step: "0.01", max: "999.99" } }}
          />
        </Grid>
        <Grid size={{ xs: 12 }}>
          <TextField
            label={t("dossierDetail.formCommentaire")}
            size="small"
            fullWidth
            multiline
            minRows={2}
            value={valeurs.commentaire ?? ""}
            onChange={(e) => onChanger(cle, { ...valeurs, commentaire: e.target.value })}
            error={Boolean(erreursChamps.commentaire)}
            helperText={erreursChamps.commentaire}
            slotProps={{ htmlInput: { maxLength: 255 } }}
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

/**
 * Module 7 (A, D) : champs de la saisie d'exécution reelle, partages entre la
 * creation et la correction d'une execution pour eviter deux formulaires qui
 * divergent. Toutes les donnees complementaires restent optionnelles (etape,
 * operateur, equipe, quantites, commentaire, incident) : seul le temps machine
 * reel est exige, comme avant le module 7 (RG35).
 */
function ChampsExecution({
  valeurs, onChanger, etapes, annuaire, posteId, desactive,
  erreursChamps = {}, quantiteCommandee, chargementAnnuaire, erreurAnnuaire, onReessayerAnnuaire,
}) {
  const { t, tRef } = useLangue();
  const changer = (champ) => (e) => onChanger({ ...valeurs, [champ]: e.target.value });
  // Une etape rattachee doit appartenir au meme dossier et porter le meme
  // poste que l'operation (garde identique cote serializer) : seules les
  // choices cohérentes sont proposees.
  const etapesProposees = etapes.filter((e) => !e.poste || !posteId || e.poste === posteId);

  return (
    <Grid container spacing={1} sx={{ mt: 0.25 }}>
      {erreurAnnuaire && (
        <Grid size={{ xs: 12 }}>
          <AlerteSection message={erreurAnnuaire} onRetry={onReessayerAnnuaire} disabled={chargementAnnuaire} />
        </Grid>
      )}
      <Grid size={{ xs: 12, sm: 6, md: 4 }}>
        <TextField
          select
          label={t("dossierDetail.formEtape")}
          size="small"
          fullWidth
          disabled={desactive}
          value={valeurs.etape ?? ""}
          onChange={changer("etape")}
          error={Boolean(erreursChamps.etape)}
          helperText={erreursChamps.etape}
        >
          <MenuItem value="">{t("dossierDetail.optionAucuneEtape")}</MenuItem>
          {etapesProposees.map((etape) => (
            <MenuItem key={etape.id} value={String(etape.id)}>
              {etape.libelle}
            </MenuItem>
          ))}
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 4 }}>
        <TextField
          select
          label={t("dossierDetail.formOperateur")}
          size="small"
          fullWidth
          disabled={desactive}
          value={valeurs.operateur ?? ""}
          onChange={changer("operateur")}
          error={Boolean(erreursChamps.operateur)}
          helperText={erreursChamps.operateur}
        >
          <MenuItem value="">{t("dossierDetail.optionAucunOperateur")}</MenuItem>
          {annuaire.map((u) => (
            <MenuItem key={u.id} value={String(u.id)}>
              {u.nom_complet}
            </MenuItem>
          ))}
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 6, md: 4 }}>
        <TextField
          label={t("dossierDetail.formEquipe")}
          size="small"
          fullWidth
          disabled={desactive}
          value={valeurs.equipe ?? ""}
          onChange={changer("equipe")}
          error={Boolean(erreursChamps.equipe)}
          helperText={erreursChamps.equipe}
          slotProps={{ htmlInput: { maxLength: 100 } }}
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 3 }}>
        <TextField
          label={t("dossierDetail.formTempsReel")}
          type="number"
          size="small"
          fullWidth
          slotProps={{ htmlInput: { min: 0.01, step: "0.01", max: "999999.99" } }}
          disabled={desactive}
          required
          value={valeurs.temps_reel ?? ""}
          onChange={changer("temps_reel")}
          error={Boolean(erreursChamps.temps_reel)}
          helperText={erreursChamps.temps_reel}
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 3 }}>
        <TextField
          label={t("dossierDetail.formQuantiteProduite")}
          type="number"
          size="small"
          fullWidth
          slotProps={{ htmlInput: { min: 0, step: "0.01", max: quantiteCommandee } }}
          disabled={desactive}
          value={valeurs.quantite_produite ?? ""}
          onChange={changer("quantite_produite")}
          error={Boolean(erreursChamps.quantite_produite)}
          helperText={erreursChamps.quantite_produite}
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 3 }}>
        <TextField
          label={t("dossierDetail.formQuantiteRejetee")}
          type="number"
          size="small"
          fullWidth
          slotProps={{ htmlInput: { min: 0, step: "0.01", max: valeurs.quantite_produite ?? undefined } }}
          disabled={desactive}
          value={valeurs.quantite_rejetee ?? ""}
          onChange={changer("quantite_rejetee")}
          error={Boolean(erreursChamps.quantite_rejetee)}
          helperText={erreursChamps.quantite_rejetee}
        />
      </Grid>
      <Grid size={{ xs: 6, sm: 3 }}>
        <TextField
          select
          label={t("dossierDetail.formStatut")}
          size="small"
          fullWidth
          disabled={desactive}
          value={valeurs.statut || "PLANIFIEE"}
          onChange={changer("statut")}
          error={Boolean(erreursChamps.statut)}
          helperText={erreursChamps.statut}
        >
          {Object.keys(LIBELLES_STATUT_EXECUTION).map((code) => (
            <MenuItem key={code} value={code}>
              {tRef("statutsExecution", code, LIBELLES_STATUT_EXECUTION)}
            </MenuItem>
          ))}
        </TextField>
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <TextField
          label={t("dossierDetail.formCommentaireExecution")}
          size="small"
          fullWidth
          multiline
          minRows={1}
          disabled={desactive}
          value={valeurs.commentaire ?? ""}
          onChange={changer("commentaire")}
          error={Boolean(erreursChamps.commentaire)}
          helperText={erreursChamps.commentaire}
        />
      </Grid>
      <Grid size={{ xs: 12, sm: 6 }}>
        <TextField
          label={t("dossierDetail.formIncident")}
          size="small"
          fullWidth
          multiline
          minRows={1}
          disabled={desactive}
          value={valeurs.incident ?? ""}
          onChange={changer("incident")}
          error={Boolean(erreursChamps.incident)}
          helperText={erreursChamps.incident}
        />
      </Grid>
    </Grid>
  );
}

// Trace affichee sous une exécution : horaires, quantités, validation,
// correction. Module 7 (D, F) : le temps machine declare et la duree ecoulee
// restent deux lignes distinctes, jamais fusionnees.
function TraceExecution({ execution }) {
  const { t, tRef, locale } = useLangue();
  const ligne = (cle, props) => (
    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
      {t(cle, props)}
    </Typography>
  );

  return (
    <Box sx={{ mt: 0.5 }}>
      {ligne("dossierDetail.tempsReelLigne", {
        n: formaterNombre(execution.temps_reel, locale),
        statut: tRef("statutsExecution", execution.statut, LIBELLES_STATUT_EXECUTION),
      })}
      {execution.duree_ecoulee_minutes != null && (
        ligne("dossierDetail.dureeEcoulee", { n: formaterNombre(execution.duree_ecoulee_minutes, locale) })
      )}
      {(execution.date_debut || execution.date_fin) && (
        ligne("dossierDetail.debutFin", {
          debut: execution.date_debut ? formaterDateHeure(execution.date_debut, locale) : VALEUR_VIDE,
          fin: execution.date_fin ? formaterDateHeure(execution.date_fin, locale) : VALEUR_VIDE,
        })
      )}
      {(execution.quantite_produite != null || execution.quantite_rejetee != null) && (
        ligne("dossierDetail.quantitesLigne", {
          produit: execution.quantite_produite != null ? formaterNombre(execution.quantite_produite, locale) : VALEUR_VIDE,
          rejet: execution.quantite_rejetee != null ? formaterNombre(execution.quantite_rejetee, locale) : VALEUR_VIDE,
        })
      )}
      {(execution.operateur_nom || execution.equipe) && (
        ligne("dossierDetail.operateurLigne", {
          nom: execution.operateur_nom || VALEUR_VIDE,
          equipe: execution.equipe || VALEUR_VIDE,
        })
      )}
      {execution.etape_libelle && ligne("dossierDetail.etapeLigne", { etape: execution.etape_libelle })}
      {execution.commentaire && ligne("dossierDetail.commentaireLigne", { texte: execution.commentaire })}
      {execution.incident && (
        <Stack direction="row" spacing={0.5} sx={{ alignItems: "flex-start" }}>
          <WarningAmberIcon color="warning" sx={{ fontSize: 14, mt: 0.3 }} />
          {ligne("dossierDetail.incidentLigne", { texte: execution.incident })}
        </Stack>
      )}
      {ligne("dossierDetail.saisiPar", {
        nom: execution.utilisateur_nom || VALEUR_VIDE,
        date: execution.date_saisie ? formaterDateHeure(execution.date_saisie, locale) : VALEUR_VIDE,
      })}
      {execution.valide_par_nom && ligne("dossierDetail.valideParLigne", {
        nom: execution.valide_par_nom,
        date: execution.date_validation ? formaterDateHeure(execution.date_validation, locale) : VALEUR_VIDE,
      })}
      {execution.modifie_par_nom && ligne("dossierDetail.modifieParLigne", {
        nom: execution.modifie_par_nom,
        date: execution.date_modification ? formaterDateHeure(execution.date_modification, locale) : VALEUR_VIDE,
      })}
    </Box>
  );
}

export default function DossierDetailPage() {
  const { id } = useParams();
  const { t, tRef, locale } = useLangue();
  const { utilisateur } = useSelector((state) => state.auth);
  const { afficherSucces } = useNotifier();
  const peutGererProduction = rolePeutGererProduction(utilisateur);
  // Module 8 (§9/§10) : calculer / corriger / clôturer une fiche est un acte
  // d'autorité — mêmes rôles que IsEcritureControle côté backend (le contrôle
  // d'interface ne remplace jamais la vérification serveur).
  const peutEcrireControle = rolePeutEcrireControle(utilisateur);
  const peutConsulterControle = peutVoirRentabilite(utilisateur);

  const [dossier, setDossier] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);
  const [nouvelleEtape, setNouvelleEtape] = useState("");
  const [confirmationStatutDossier, setConfirmationStatutDossier] = useState(null);

  const [controles, setControles] = useState([]);
  const [chargementControle, setChargementControle] = useState(false);
  const [erreurChargementControle, setErreurChargementControle] = useState("");
  const [erreursDetailControle, setErreursDetailControle] = useState({});
  // RG28 : un formulaire de contrôle par composant (clé = id du composant),
  // ou "global" pour un devis hors catalogue.
  const [formulairesControle, setFormulairesControle] = useState({});
  const [erreursControle, setErreursControle] = useState({});
  const [erreursChampsControle, setErreursChampsControle] = useState({});
  const [commande, setCommande] = useState(null);
  const [chargementCommande, setChargementCommande] = useState(false);
  const [erreurCommande, setErreurCommande] = useState("");

  // Module 8 (§10) : verrou visuel des actions d'autorité sur une fiche,
  // dialogue de correction justifiée et confirmation de clôture.
  const [actionControle, setActionControle] = useState(null);          // « <id>-<action> »
  const [erreursActionControle, setErreursActionControle] = useState({}); // par id de fiche
  const [correctionOuverte, setCorrectionOuverte] = useState(null);    // fiche en cours de correction
  const [champsCorrection, setChampsCorrection] = useState({ champ: "cout_matieres_reel", valeur: "", motif: "" });
  const [erreurCorrection, setErreurCorrection] = useState("");
  const [confirmationCloture, setConfirmationCloture] = useState(null);
  // Module 13 : verrou du dialogue de clôture (l'ancien `enCours={false}`
  // laissait le bouton actif pendant l'appel → double clic possible).
  const [clotureEnCours, setClotureEnCours] = useState(false);

  // RG35, RG38 : exécutions d'opération (temps réel saisi par le Chef
  // d'atelier) — jusqu'ici sans aucune interface malgré l'API disponible.
  const [executions, setExecutions] = useState([]);
  const [chargementExecutions, setChargementExecutions] = useState(false);
  const [erreurExecutions, setErreurExecutions] = useState("");
  const [erreursChampsExecution, setErreursChampsExecution] = useState({});
  const [formulaireExecution, setFormulaireExecution] = useState({});
  const [executionEnCours, setExecutionEnCours] = useState(null);
  // P3.6 : `modifierExecutionOperation` n'était appelé nulle part. Une saisie
  // de temps réel erronée (RG35) ne pouvait donc plus être rectifiée — au
  // mieux on empilait une exécution sur la même ligne de devis, ce qui
  // fausse le contrôle du prix de revient (RG28) et la comparaison réel/devis.
  const [executionEnCorrection, setExecutionEnCorrection] = useState(null);
  const [formulaireCorrection, setFormulaireCorrection] = useState({});
  // Module 7 : annuaire interne (operateur designable) et verrou visuel de
  // l'action en cours — un double clic ne doit pas tenter deux transitions.
  const [annuaire, setAnnuaire] = useState([]);
  const [chargementAnnuaire, setChargementAnnuaire] = useState(false);
  const [erreurAnnuaire, setErreurAnnuaire] = useState("");
  const [executionEnAction, setExecutionEnAction] = useState(null);
  // Module 7 : le formulaire de saisie ne s'affiche que sur demande, ligne par
  // ligne — une operation peut en recevoir plusieurs (productions partielles).
  const [saisieExecutionOuverte, setSaisieExecutionOuverte] = useState(null);

  const requeteDossierRef = useRef(0);
  const requeteCommandeRef = useRef(0);
  const requeteControleRef = useRef(0);
  const requeteExecutionsRef = useRef(0);
  const requeteAnnuaireRef = useRef(0);
  const dossierEnCoursRef = useRef(false);
  const commandeEnCoursRef = useRef(false);
  const controleEnCoursRef = useRef(false);
  const executionsEnCoursRef = useRef(false);
  const annuaireEnCoursRef = useRef(false);
  const mutationRef = useRef(false);
  const executionRef = useRef(false);
  const actionControleRef = useRef(false);

  const chargerCommande = (commandeId = dossier?.commande) => {
    if (!commandeId || commandeEnCoursRef.current) return;
    const generation = ++requeteCommandeRef.current;
    commandeEnCoursRef.current = true;
    setChargementCommande(true);
    setErreurCommande("");
    recupererCommande(commandeId)
      .then((donnees) => {
        if (generation === requeteCommandeRef.current) setCommande(donnees);
      })
      .catch((err) => {
        if (generation === requeteCommandeRef.current) {
          setErreurCommande(messageErreurApi(err, t, { repli: t("dossierDetail.erreurChargement") }));
        }
      })
      .finally(() => {
        if (generation === requeteCommandeRef.current) {
          commandeEnCoursRef.current = false;
          setChargementCommande(false);
        }
      });
  };

  const charger = () => {
    if (dossierEnCoursRef.current) return;
    const generation = ++requeteDossierRef.current;
    dossierEnCoursRef.current = true;
    setChargement(true);
    setErreur("");
    recupererDossier(id)
      .then((d) => {
        if (generation !== requeteDossierRef.current) return;
        setDossier(d);
        // RG28 : le devis du dossier porte les LigneDevis prévisionnelles qui
        // définissent les composants à contrôler à la clôture.
        if (d.commande) chargerCommande(d.commande);
      })
      .catch((err) => {
        if (generation === requeteDossierRef.current) {
          setErreur(messageErreurApi(err, t, { repli: t("dossierDetail.erreurChargement") }));
        }
      })
      .finally(() => {
        if (generation === requeteDossierRef.current) {
          dossierEnCoursRef.current = false;
          setChargement(false);
        }
      });
  };

  const chargerControle = () => {
    if (!peutConsulterControle || controleEnCoursRef.current) return;
    const generation = ++requeteControleRef.current;
    controleEnCoursRef.current = true;
    setChargementControle(true);
    setErreurChargementControle("");
    setErreursDetailControle({});
    recupererControlesParDossier(id)
      // Module 8 : la liste omet volontairement le diagnostic d'analyse ; chaque
      // fiche est rechargée en détail sans masquer les échecs individuels.
      .then((liste) => Promise.allSettled(
        normaliserListe(liste).map((c) => recupererControle(c.id).then(
          (detail) => ({ statut: "fulfilled", valeur: detail }),
          (erreur) => ({ statut: "rejected", raison: erreur, resume: c })
        ))
      ))
      .then((resultats) => {
        if (generation !== requeteControleRef.current) return;
        const erreursDetail = {};
        const fiches = resultats.map((resultat) => {
          if (resultat.statut === "fulfilled") return resultat.valeur;
          erreursDetail[resultat.resume.id] = messageErreurApi(resultat.raison, t, {
            repli: t("dossierDetail.erreurDetailControle"),
          });
          return resultat.resume;
        });
        setControles(fiches);
        setErreursDetailControle(erreursDetail);
      })
      .catch((err) => {
        if (generation === requeteControleRef.current) {
          setErreurChargementControle(messageErreurApi(err, t, {
            repli: t("dossierDetail.erreurChargementControle"),
          }));
        }
      })
      .finally(() => {
        if (generation === requeteControleRef.current) {
          controleEnCoursRef.current = false;
          setChargementControle(false);
        }
      });
  };

  const chargerExecutions = () => {
    if (executionsEnCoursRef.current) return;
    const generation = ++requeteExecutionsRef.current;
    executionsEnCoursRef.current = true;
    setChargementExecutions(true);
    setErreurExecutions("");
    listerExecutionsOperation(id)
      .then((donnees) => {
        if (generation === requeteExecutionsRef.current) setExecutions(normaliserListe(donnees));
      })
      .catch((err) => {
        if (generation === requeteExecutionsRef.current) {
          setErreurExecutions(messageErreurApi(err, t, { repli: t("dossierDetail.erreurChargementExecutions") }));
        }
      })
      .finally(() => {
        if (generation === requeteExecutionsRef.current) {
          executionsEnCoursRef.current = false;
          setChargementExecutions(false);
        }
      });
  };

  const chargerAnnuaire = () => {
    if (!peutGererProduction || annuaireEnCoursRef.current) return;
    const generation = ++requeteAnnuaireRef.current;
    annuaireEnCoursRef.current = true;
    setChargementAnnuaire(true);
    setErreurAnnuaire("");
    listerAnnuaire()
      .then((donnees) => {
        if (generation === requeteAnnuaireRef.current) setAnnuaire(normaliserListe(donnees));
      })
      .catch((err) => {
        if (generation === requeteAnnuaireRef.current) {
          setErreurAnnuaire(messageErreurApi(err, t, { repli: t("dossierDetail.erreurChargementAnnuaire") }));
        }
      })
      .finally(() => {
        if (generation === requeteAnnuaireRef.current) {
          annuaireEnCoursRef.current = false;
          setChargementAnnuaire(false);
        }
      });
  };

  useEffect(() => {
    setDossier(null);
    setCommande(null);
    setControles([]);
    setExecutions([]);
    setErreur("");
    setErreurCommande("");
    setErreurChargementControle("");
    setErreurExecutions("");
    charger();
    chargerControle();
    chargerExecutions();
    chargerAnnuaire();
    return () => {
      requeteDossierRef.current += 1;
      requeteCommandeRef.current += 1;
      requeteControleRef.current += 1;
      requeteExecutionsRef.current += 1;
      requeteAnnuaireRef.current += 1;
      dossierEnCoursRef.current = false;
      commandeEnCoursRef.current = false;
      controleEnCoursRef.current = false;
      executionsEnCoursRef.current = false;
      annuaireEnCoursRef.current = false;
    };
    // Les chargeurs dépendent aussi de la traduction et des permissions ; seules
    // les données du dossier doivent être rechargées au changement d'identifiant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const gererChangementStatutDossier = async (nouveauStatut) => {
    if (!nouveauStatut || mutationRef.current) return;
    mutationRef.current = true;
    setEnCours(true);
    setErreur("");
    setErreursChampsExecution({});
    try {
      await modifierDossier(dossier.id, { statut_production: nouveauStatut });
      afficherSucces(
        t("dossierDetail.statutMisAJour", { statut: tRef("statutsProduction", nouveauStatut, LIBELLES_STATUT_PRODUCTION) })
      );
      setConfirmationStatutDossier(null);
      charger();
      chargerExecutions();
      chargerControle();
    } catch (err) {
      setErreur(messageErreurApi(err, t, { repli: t("dossierDetail.erreurStatut"), inclurePremierChamp: true }));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  const gererAjoutEtape = async (evenement) => {
    evenement.preventDefault();
    if (!nouvelleEtape.trim() || mutationRef.current) return;
    mutationRef.current = true;
    setEnCours(true);
    setErreur("");
    setErreursChampsExecution({});
    try {
      await creerEtape({ dossier: dossier.id, libelle: nouvelleEtape.trim() });
      afficherSucces(t("dossierDetail.etapeAjoutee"));
      setNouvelleEtape("");
      charger();
    } catch (err) {
      const champs = erreursParChamp(err);
      setErreursChampsExecution(champs);
      setErreur(messageErreurApi(err, t, { repli: t("dossierDetail.erreurAjoutEtape"), inclurePremierChamp: true }));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  // RG35, RG38 : le Chef d'atelier saisit le temps réel d'une opération du
  // devis, comparée par la suite à l'estimation (temps_estime) au contrôle
  // du prix de revient (RG28). Module 7 (A) : la saisie porte en plus
  // l'étape réalisée, l'opérateur ou l'équipe, les quantités, un commentaire
  // et un incident — tous optionnels, pour ne rien imposer à l'atelier.
  const construireExecution = (valeurs) => ({
    etape: valeurs.etape ? Number(valeurs.etape) : null,
    operateur: valeurs.operateur ? Number(valeurs.operateur) : null,
    equipe: valeurs.equipe || "",
    quantite_produite: valeurs.quantite_produite === "" || valeurs.quantite_produite == null ? null : valeurs.quantite_produite,
    quantite_rejetee: valeurs.quantite_rejetee === "" || valeurs.quantite_rejetee == null ? null : valeurs.quantite_rejetee,
    commentaire: valeurs.commentaire || "",
    incident: valeurs.incident || "",
    temps_reel: valeurs.temps_reel,
    statut: valeurs.statut || "PLANIFIEE",
  });

  const gererSaisieExecution = async (ligneOperationDevis) => {
    const valeurs = formulaireExecution[ligneOperationDevis.id] || {};
    if (!valeurs.temps_reel || Number(valeurs.temps_reel) <= 0 || executionRef.current) return false;
    executionRef.current = true;
    setExecutionEnCours(ligneOperationDevis.id);
    setErreur("");
    setErreursChampsExecution({});
    try {
      await creerExecutionOperation({
        dossier: dossier.id,
        ligne_operation_devis: ligneOperationDevis.id,
        poste: ligneOperationDevis.poste,
        ...construireExecution(valeurs),
      });
      afficherSucces(t("dossierDetail.tempsEnregistre"));
      setFormulaireExecution((f) => ({ ...f, [ligneOperationDevis.id]: {} }));
      chargerExecutions();
      return true;
    } catch (err) {
      setErreursChampsExecution(erreursParChamp(err));
      setErreur(messageErreurApi(err, t, { repli: t("dossierDetail.erreurTempsReel"), inclurePremierChamp: true }));
    } finally {
      executionRef.current = false;
      setExecutionEnCours(null);
    }
    return false;
  };

  // P3.6 : correction du temps réel / du statut d'une exécution déjà saisie.
  // Le serializer verrouille dossier, ligne d'opération et poste : seules les
  // valeurs saisies à tort sont rectifiables (RG35).
  const ouvrirCorrectionExecution = (execution) => {
    setErreur("");
    setExecutionEnCorrection(execution.id);
    setFormulaireCorrection({
      etape: execution.etape ? String(execution.etape) : "",
      operateur: execution.operateur ? String(execution.operateur) : "",
      equipe: execution.equipe || "",
      temps_reel: String(execution.temps_reel ?? ""),
      quantite_produite: execution.quantite_produite ?? "",
      quantite_rejetee: execution.quantite_rejetee ?? "",
      commentaire: execution.commentaire || "",
      incident: execution.incident || "",
      statut: execution.statut || "EXECUTEE",
    });
  };

  const annulerCorrectionExecution = () => {
    if (executionRef.current) return;
    setExecutionEnCorrection(null);
    setFormulaireCorrection({});
    setErreursChampsExecution({});
  };

  const gererCorrectionExecution = async (execution) => {
    if (executionRef.current || !formulaireCorrection.temps_reel) return;
    executionRef.current = true;
    setErreur("");
    setErreursChampsExecution({});
    setExecutionEnCours(execution.id);
    try {
      await modifierExecutionOperation(execution.id, construireExecution(formulaireCorrection));
      afficherSucces(t("dossierDetail.executionCorrigee"));
      annulerCorrectionExecution();
      chargerExecutions();
    } catch (err) {
      setErreursChampsExecution(erreursParChamp(err));
      setErreur(messageErreurApi(err, t, {
        repli: t("dossierDetail.erreurCorrectionExecution"), inclurePremierChamp: true,
      }));
    } finally {
      executionRef.current = false;
      setExecutionEnCours(null);
    }
  };

  // Module 7 (B, E) : demarrer / terminer / valider. L'interface lance
  // l'action et le backend decide (transition autorisee, horodatage, atelier,
  // verrou de ligne) ; un 400 ou un 404 remonte son message a l'atelier.
  const ACTIONS_EXECUTION_API = {
    demarrer: demarrerExecutionOperation,
    terminer: terminerExecutionOperation,
    valider: validerExecutionOperation,
  };
  const LIBELLES_ACTION_EXECUTION = {
    demarrer: "dossierDetail.demarrerExecution",
    terminer: "dossierDetail.terminerExecution",
    valider: "dossierDetail.validerExecution",
  };

  const gererActionExecution = async (execution, action) => {
    if (executionRef.current) return;
    executionRef.current = true;
    setErreur("");
    setErreursChampsExecution({});
    setExecutionEnAction(`${execution.id}-${action}`);
    try {
      await ACTIONS_EXECUTION_API[action](execution.id);
      afficherSucces(t(`dossierDetail.${action}ExecutionReussie`));
      chargerExecutions();
    } catch (err) {
      setErreursChampsExecution(erreursParChamp(err));
      setErreur(messageErreurApi(err, t, {
        repli: t("dossierDetail.erreurActionExecution", { action: t(LIBELLES_ACTION_EXECUTION[action]) }),
        inclurePremierChamp: true,
      }));
    } finally {
      executionRef.current = false;
      setExecutionEnAction(null);
    }
  };

  const gererChangementStatutEtape = async (etapeId, nouveauStatut) => {
    if (mutationRef.current) return;
    mutationRef.current = true;
    setEnCours(true);
    setErreur("");
    try {
      await modifierEtape(etapeId, { statut: nouveauStatut });
      afficherSucces(t("dossierDetail.statutEtapeMisAJour"));
      charger();
    } catch (err) {
      setErreur(messageErreurApi(err, t, { repli: t("dossierDetail.erreurStatutEtape"), inclurePremierChamp: true }));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  const changerFormulaireControle = (cle, valeurs) =>
    setFormulairesControle((s) => ({ ...s, [cle]: valeurs }));

  const gererSoumissionControle = async (evenement, cle) => {
    evenement.preventDefault();
    if (mutationRef.current) return;
    mutationRef.current = true;
    const composantId = cle === "global" ? null : Number(cle);
    const valeurs = formulairesControle[cle] || {};
    setEnCours(true);
    setErreursControle((s) => ({ ...s, [cle]: "" }));
    setErreursChampsControle((s) => ({ ...s, [cle]: {} }));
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
      setErreursChampsControle((s) => ({ ...s, [cle]: erreursParChamp(error) }));
      setErreursControle((s) => ({
        ...s,
        [cle]: messageErreurApi(error, t, {
          repli: t("dossierDetail.erreurEnregistrementControle"), inclurePremierChamp: true,
        }),
      }));
    } finally {
      mutationRef.current = false;
      setEnCours(false);
    }
  };

  // --- Module 8 (§10) : actions d'autorité sur une fiche de contrôle ---
  // L'interface relaie les décisions du backend sans les deviner : les 400
  // (bloquants de clôture, motif manquant, champ non corrigeable…) sont
  // affichées telles quelles, dans la langue de l'utilisateur quand le
  // message vient du dictionnaire, sinon telles que renvoyées.
  const messageErreurControle = (err, defaut) =>
    messageErreurApi(err, t, { repli: defaut, inclurePremierChamp: true });

  const gererCalculControle = async (controle) => {
    if (actionControleRef.current) return;
    actionControleRef.current = true;
    setActionControle(`${controle.id}-calcul`);
    setErreursActionControle((s) => ({ ...s, [controle.id]: "" }));
    try {
      await calculerControle(controle.id);
      afficherSucces(t("dossierDetail.m8CalculReussi"));
      chargerControle();
    } catch (err) {
      setErreursActionControle((s) => ({ ...s, [controle.id]: messageErreurControle(err, t("dossierDetail.m8ErreurCalcul")) }));
    } finally {
      actionControleRef.current = false;
      setActionControle(null);
    }
  };

  const ouvrirCorrectionControle = (controle) => {
    setErreurCorrection("");
    setChampsCorrection({
      champ: "cout_matieres_reel",
      valeur: String(controle.cout_matieres_reel ?? ""),
      motif: "",
    });
    setCorrectionOuverte(controle);
  };

  // Changer de champ pré-remplit la valeur courante de CE champ : on ne peut
  // pas corriger la matière en partant de la valeur du temps machine.
  const changerChampCorrection = (champ) => {
    const valeurInitiale = champ === "cout_matieres_reel"
      ? correctionOuverte?.cout_matieres_reel
      : correctionOuverte?.cout_temps_machine_reel;
    setChampsCorrection((c) => ({ ...c, champ, valeur: String(valeurInitiale ?? "") }));
  };

  const soumettreCorrectionControle = async () => {
    if (!correctionOuverte || actionControleRef.current) return;
    if (!champsCorrection.motif.trim()) {
      setErreurCorrection(t("dossierDetail.m8MotifRequis"));
      return;
    }
    actionControleRef.current = true;
    setActionControle(`${correctionOuverte.id}-correction`);
    setErreurCorrection("");
    try {
      await corrigerControle(correctionOuverte.id, {
        champ: champsCorrection.champ,
        valeur: champsCorrection.valeur,
        motif: champsCorrection.motif.trim(),
      });
      afficherSucces(t("dossierDetail.m8CorrectionReussie"));
      setCorrectionOuverte(null);
      chargerControle();
    } catch (err) {
      setErreurCorrection(messageErreurControle(err, t("dossierDetail.m8ErreurCorrection")));
    } finally {
      actionControleRef.current = false;
      setActionControle(null);
    }
  };

  const gererClotureControle = async () => {
    const controle = confirmationCloture;
    if (!controle || actionControleRef.current) return;
    actionControleRef.current = true;
    setClotureEnCours(true);
    setActionControle(`${controle.id}-cloture`);
    setErreursActionControle((s) => ({ ...s, [controle.id]: "" }));
    try {
      await cloturerControle(controle.id);
      afficherSucces(t("dossierDetail.m8ClotureReussie"));
      setConfirmationCloture(null);
      chargerControle();
    } catch (err) {
      setErreursActionControle((s) => ({ ...s, [controle.id]: messageErreurControle(err, t("dossierDetail.m8ClotureBloquee")) }));
      // Le dialogue reste ouvert : l'utilisateur voit le motif de refus.
    } finally {
      actionControleRef.current = false;
      setClotureEnCours(false);
      setActionControle(null);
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
    return (
      <Alert
        severity="error"
        action={<Button color="inherit" size="small" onClick={charger}>{t("commun.reessayer")}</Button>}
      >
        {erreur || t("dossierDetail.introuvable")}
      </Alert>
    );
  }

  const etapes = dossier.etapes || [];
  const etapesTerminees = etapes.filter((e) => e.statut === "TERMINEE").length;
  const progression = etapes.length > 0 ? Math.round((etapesTerminees / etapes.length) * 100) : 0;

  // RG35, RG38 : gamme d'opérations réellement engagée au devis (RG39),
  // et exécutions déjà saisies pour ce dossier — pour ne proposer la
  // saisie que sur les opérations pas encore exécutées.
  const lignesOperationDevis = commande?.devis?.lignes_operation_detail || [];
  // Module 7 (C) : une opération peut être exécutée plusieurs fois
  // (productions partielles) — la carte liste désormais TOUTES les exécutions
  // de la ligne, au lieu d'une seule retenue arbitrairement.
  const executionsParLigne = new Map();
  executions.forEach((e) => {
    const cle = e.ligne_operation_devis;
    if (!executionsParLigne.has(cle)) executionsParLigne.set(cle, []);
    executionsParLigne.get(cle).push(e);
  });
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
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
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
                  meta: [
                    ...metas,
                    ...metaEdition(etapes.length, t("dossierDetail.export.docEtapesProduction"), t, locale),
                  ],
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
              <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }} useFlexGap>
                <Typography variant="subtitle2" color="text.secondary">
                  {t("dossierDetail.faireEvolver")}
                </Typography>
                {["CREE", "EN_COURS", "TERMINE"].map((statut) => (
                  <Button
                    key={statut}
                    size="small"
                    variant={dossier.statut_production === statut ? "contained" : "outlined"}
                    disabled={enCours || dossier.statut_production === statut}
                    onClick={() => { setErreur(""); setConfirmationStatutDossier(statut); }}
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
          <Stack direction="row" sx={{ mb: 2, justifyContent: "space-between", alignItems: "center" }}>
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
                    spacing={1.5}
                    sx={{ px: 1.5, py: 0.75, borderRadius: 1.5, justifyContent: "space-between", alignItems: "center", bgcolor: (theme) => alpha(traitement.principale, theme.palette.mode === "dark" ? 0.22 : 0.1) }}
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
                  required
                  error={Boolean(erreursChampsExecution.libelle)}
                  helperText={erreursChampsExecution.libelle}
                  slotProps={{ htmlInput: { maxLength: 100 } }}
                />
                <Button type="submit" variant="contained" startIcon={<AddIcon />} disabled={enCours}>
                  {t("dossierDetail.ajouter")}
                </Button>
              </Box>
            </>
          )}
        </CardContent>
      </Card>

      {/* RG35, RG38, module 7 : exécution réelle des opérations — début/fin,
          quantités, temps machine, incident et validation du Chef d'atelier,
          comparés à l'engagement du devis (RG39). */}
      <Card sx={{ boxShadow: 1, mb: 3 }}>
        <CardContent>
          <Typography variant="h6" sx={{ fontWeight: 700, mb: 2 }}>
            {t("dossierDetail.titreOperations")}
          </Typography>

          {chargementCommande && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
              <CircularProgress size={18} />
              <Typography variant="body2" color="text.secondary">{t("commun.chargement")}</Typography>
            </Box>
          )}
          <AlerteSection message={erreurCommande} onRetry={chargerCommande} disabled={chargementCommande} />
          {!chargementCommande && !erreurCommande && lignesOperationDevis.length === 0 && (
            <Typography color="text.secondary">
              {t("dossierDetail.aucuneGammeOperation")}
            </Typography>
          )}
          {chargementExecutions && (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
              <CircularProgress size={18} />
              <Typography variant="body2" color="text.secondary">{t("commun.chargement")}</Typography>
            </Box>
          )}
          <AlerteSection message={erreurExecutions} onRetry={chargerExecutions} disabled={chargementExecutions} />

          {lignesOperationDevis.map((ligne) => {
            const executionsLigne = executionsParLigne.get(ligne.id) || [];
            const valeursForm = formulaireExecution[ligne.id] || {};
            const dossierFerme = dossier.statut_production === "TERMINE";
            const saisieOuverte = saisieExecutionOuverte === ligne.id;
            return (
              <Box
                key={ligne.id}
                sx={{ mb: 1.5, p: 1.5, borderRadius: 1, border: "1px solid", borderColor: "divider" }}
              >
                <Stack direction="row" spacing={1} sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t("dossierDetail.operationLigne", { ordre: ligne.ordre_execution, poste: ligne.poste_nom })}
                  </Typography>
                  <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
                    <Typography variant="caption" color="text.secondary">
                      {t("dossierDetail.estime", { n: formaterNombre(ligne.temps_estime, locale) })}
                    </Typography>
                    {peutGererProduction && !dossierFerme && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<AddIcon />}
                        onClick={() => {
                          if (executionRef.current) return;
                          setErreur("");
                          setErreursChampsExecution({});
                          setSaisieExecutionOuverte(saisieOuverte ? null : ligne.id);
                        }}
                        disabled={Boolean(executionEnCours || executionEnAction)}
                      >
                        {t("dossierDetail.nouvelleExecution")}
                      </Button>
                    )}
                  </Stack>
                </Stack>

                {executionsLigne.length === 0 && !saisieOuverte && !chargementExecutions && !erreurExecutions && (
                  <Typography variant="caption" color="text.secondary">
                    {t("dossierDetail.pasEncoreExecutee")}
                  </Typography>
                )}

                {executionsLigne.map((execution) => (
                  <Box
                    key={execution.id}
                    sx={{ mt: 1, p: 1, borderRadius: 1, bgcolor: "background.default" }}
                  >
                    {executionEnCorrection === execution.id && peutGererProduction ? (
                      <Box>
                        <ChampsExecution
                          valeurs={formulaireCorrection}
                          onChanger={setFormulaireCorrection}
                          etapes={etapes}
                          annuaire={annuaire}
                          posteId={ligne.poste}
                          desactive={executionEnCours === execution.id}
                          erreursChamps={erreursChampsExecution}
                          quantiteCommandee={commande?.quantite}
                          chargementAnnuaire={chargementAnnuaire}
                          erreurAnnuaire={erreurAnnuaire}
                          onReessayerAnnuaire={chargerAnnuaire}
                        />
                        <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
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
                      </Box>
                    ) : (
                      <>
                        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
                          <Chip
                            size="small"
                            label={tRef("statutsExecution", execution.statut, LIBELLES_STATUT_EXECUTION)}
                            color={COULEURS_STATUT[execution.statut] || "default"}
                          />
                          {execution.statut === "EXECUTEE" && !execution.valide_par && peutGererProduction && (
                            <Typography variant="caption" color="warning.main">
                              {t("dossierDetail.attenteValidation")}
                            </Typography>
                          )}
                        </Stack>
                        <TraceExecution execution={execution} />
                        {peutGererProduction && (
                          <Stack direction="row" spacing={1} sx={{ mt: 0.5, flexWrap: "wrap" }}>
                            {execution.statut === "PLANIFIEE" && !dossierFerme && (
                              <Button
                                size="small"
                                variant="outlined"
                                color="primary"
                                startIcon={<PlayArrowIcon />}
                                disabled={Boolean(executionEnCours || executionEnAction)}
                                onClick={() => gererActionExecution(execution, "demarrer")}
                              >
                                {t("dossierDetail.demarrerExecution")}
                              </Button>
                            )}
                            {execution.statut === "EN_COURS" && !dossierFerme && (
                              <Button
                                size="small"
                                variant="outlined"
                                color="warning"
                                startIcon={<StopCircleIcon />}
                                disabled={Boolean(executionEnCours || executionEnAction)}
                                onClick={() => gererActionExecution(execution, "terminer")}
                              >
                                {t("dossierDetail.terminerExecution")}
                              </Button>
                            )}
                            {execution.statut === "EXECUTEE" && !execution.valide_par && (
                              <Button
                                size="small"
                                variant="contained"
                                color="success"
                                startIcon={<DoneAllIcon />}
                                disabled={Boolean(executionEnCours || executionEnAction)}
                                onClick={() => gererActionExecution(execution, "valider")}
                              >
                                {t("dossierDetail.validerExecution")}
                              </Button>
                            )}
                            {!dossierFerme && (
                              <Button
                                size="small"
                                color="inherit"
                                disabled={Boolean(executionEnCours || executionEnAction)}
                                onClick={() => {
                                  if (!executionRef.current) ouvrirCorrectionExecution(execution);
                                }}
                              >
                                {t("dossierDetail.corrigerExecution")}
                              </Button>
                            )}
                          </Stack>
                        )}
                      </>
                    )}
                  </Box>
                ))}

                {saisieOuverte && peutGererProduction && !dossierFerme && (
                  <Box sx={{ mt: 1, p: 1, borderRadius: 1, border: "1px dashed" }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>
                      {t("dossierDetail.aideSaisieExecution")}
                    </Typography>
                    <ChampsExecution
                      valeurs={valeursForm}
                      onChanger={(v) => setFormulaireExecution((f) => ({ ...f, [ligne.id]: v }))}
                      etapes={etapes}
                      annuaire={annuaire}
                      posteId={ligne.poste}
                      desactive={executionEnCours === ligne.id}
                      erreursChamps={erreursChampsExecution}
                      quantiteCommandee={commande?.quantite}
                      chargementAnnuaire={chargementAnnuaire}
                      erreurAnnuaire={erreurAnnuaire}
                      onReessayerAnnuaire={chargerAnnuaire}
                    />
                    <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={executionEnCours === ligne.id}
                        onClick={() => {
                          if (executionRef.current) return;
                          setSaisieExecutionOuverte(null);
                          setFormulaireExecution((f) => ({ ...f, [ligne.id]: {} }));
                          setErreursChampsExecution({});
                        }}
                      >
                        {t("commun.annuler")}
                      </Button>
                      <Button
                        size="small"
                        variant="contained"
                        disabled={executionEnCours === ligne.id || !valeursForm.temps_reel}
                        onClick={async () => {
                          const ok = await gererSaisieExecution(ligne);
                          if (ok) setSaisieExecutionOuverte(null);
                        }}
                      >
                        {t("commun.enregistrer")}
                      </Button>
                    </Stack>
                  </Box>
                )}

                {dossierFerme && executionsLigne.length === 0 && (
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
                    {t("dossierDetail.dossierFermeExecution")}
                  </Typography>
                )}
              </Box>
            );
          })}

          {peutGererProduction && (
            <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
              {t("dossierDetail.aideValidationExecution")}
            </Typography>
          )}
        </CardContent>
      </Card>

      {/* Contrôle du prix de revient (RG23, RG24, RG28) — uniquement après clôture */}
      {dossier.statut_production === "TERMINE" && peutConsulterControle && (
        <Card sx={{ boxShadow: 1 }}>
          <CardContent>
            <Stack direction="row" spacing={1.25} sx={{ mb: 2, alignItems: "center" }}>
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

            <AlerteSection
              message={erreurChargementControle}
              onRetry={chargerControle}
              disabled={chargementControle}
            />

            {chargementControle && (
              <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
                <CircularProgress size={28} />
              </Box>
            )}

            {!chargementControle && !erreurChargementControle && lignesDevis.length > 0 && (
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
                        spacing={1.5}
                        useFlexGap
                        sx={{ mb: 1.5, justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}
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
                      {erreursDetailControle[controle?.id] && (
                        <AlerteSection
                          message={erreursDetailControle[controle.id]}
                          onRetry={chargerControle}
                          disabled={chargementControle}
                        />
                      )}
                      {controle ? (
                        <>
                          <ResultatControle controle={controle} parComposant />
                          {/* Module 8 : calcul automatique, comparaison, corrections, clôture. */}
                          <PanneauModule8
                            controle={controle}
                            peutGerer={peutEcrireControle}
                            actionEnCours={actionControle}
                            erreur={erreursActionControle[controle.id]}
                            surCalculer={gererCalculControle}
                            surCorriger={ouvrirCorrectionControle}
                            surCloturer={(c) => {
                              setErreursActionControle((s) => ({ ...s, [c.id]: "" }));
                              setConfirmationCloture(c);
                            }}
                          />
                        </>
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
                          erreursChamps={erreursChampsControle[String(ligne.composant)]}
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

            {!chargementControle && !erreurChargementControle && lignesDevis.length === 0 && (
              controles[0] ? (
                <>
                  {erreursDetailControle[controles[0].id] && (
                    <AlerteSection
                      message={erreursDetailControle[controles[0].id]}
                      onRetry={chargerControle}
                      disabled={chargementControle}
                    />
                  )}
                  <ResultatControle controle={controles[0]} />
                  {/* Module 8 : la fiche globale porte matière ET production auto-calculées. */}
                  <PanneauModule8
                    controle={controles[0]}
                    peutGerer={peutEcrireControle}
                    actionEnCours={actionControle}
                    erreur={erreursActionControle[controles[0].id]}
                    surCalculer={gererCalculControle}
                    surCorriger={ouvrirCorrectionControle}
                    surCloturer={(c) => {
                      setErreursActionControle((s) => ({ ...s, [c.id]: "" }));
                      setConfirmationCloture(c);
                    }}
                  />
                </>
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
                  erreursChamps={erreursChampsControle.global}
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
        erreur={erreur}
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

      {/* Module 8 (§7) : correction manuelle justifiée — motif obligatoire,
          auteur et date posés par le backend, valeur auto conservée et journalisée. */}
      <Dialog
        open={Boolean(correctionOuverte)}
        onClose={() => { if (!actionControleRef.current) setCorrectionOuverte(null); }}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>{t("dossierDetail.m8CorrectionTitre")}</DialogTitle>
        <DialogContent>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 2 }}>
            {t("dossierDetail.m8CorrectionNote")}
          </Typography>
          <Grid container spacing={2}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                select
                label={t("dossierDetail.m8CorrectionChamp")}
                size="small"
                fullWidth
                value={champsCorrection.champ}
                onChange={(e) => changerChampCorrection(e.target.value)}
                disabled={Boolean(actionControle)}
              >
                <MenuItem value="cout_matieres_reel">{t("dossierDetail.m8ChampMatiere")}</MenuItem>
                <MenuItem value="cout_temps_machine_reel">{t("dossierDetail.m8ChampProduction")}</MenuItem>
              </TextField>
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label={t("dossierDetail.m8CorrectionValeur")}
                type="number"
                size="small"
                fullWidth
                slotProps={{ htmlInput: { min: 0, step: "0.01" } }}
                value={champsCorrection.valeur}
                onChange={(e) => setChampsCorrection((c) => ({ ...c, valeur: e.target.value }))}
                disabled={Boolean(actionControle)}
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <TextField
                label={t("dossierDetail.m8CorrectionMotifLabel")}
                size="small"
                fullWidth
                multiline
                minRows={2}
                value={champsCorrection.motif}
                onChange={(e) => setChampsCorrection((c) => ({ ...c, motif: e.target.value }))}
                disabled={Boolean(actionControle)}
                slotProps={{ htmlInput: { maxLength: 255 } }}
              />
            </Grid>
          </Grid>
          {erreurCorrection && <Alert severity="error" sx={{ mt: 2 }}>{erreurCorrection}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => setCorrectionOuverte(null)}
            disabled={Boolean(actionControle)}
          >
            {t("commun.annuler")}
          </Button>
          <Button
            variant="contained"
            disabled={
              !champsCorrection.motif.trim()
              || champsCorrection.valeur === ""
              || actionControle === `${correctionOuverte?.id}-correction`
            }
            onClick={soumettreCorrectionControle}
          >
            {t("dossierDetail.m8CorrectionBouton")}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Module 8 (§8) : clôture sous conditions — le backend refuse si des
          bloquants subsistent ; le motif affiché vient de lui, pas d'ici. */}
      <ConfirmDialog
        ouvert={Boolean(confirmationCloture)}
        titre={t("dossierDetail.m8Cloturer")}
        icone={<FactCheckIcon sx={{ fontSize: 24 }} />}
        couleur="success"
        texteConfirmer={t("dossierDetail.m8Cloturer")}
        enCours={clotureEnCours}
        erreur={confirmationCloture ? erreursActionControle[confirmationCloture.id] : ""}
        onConfirmer={gererClotureControle}
        onAnnuler={() => setConfirmationCloture(null)}
        message={t("dossierDetail.m8ClotureDialogue")}
      />
    </Box>
  );
}
