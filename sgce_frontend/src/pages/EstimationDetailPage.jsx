import { useCallback, useEffect, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Grid, Stack, Typography,
} from "@mui/material";
import PsychologyIcon from "@mui/icons-material/Psychology";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import RequestQuoteIcon from "@mui/icons-material/RequestQuote";
import { useNavigate, useParams } from "react-router-dom";

import { recupererEstimation } from "../api/iaApi";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDateHeure, formaterNombre, VALEUR_VIDE } from "../i18n/formatters";
import PageHeader from "../components/common/PageHeader";
import BoutonExport from "../components/common/BoutonExport";
import { messageErreurApi } from "../utils/erreursApi";

function formaterMontant(v, locale) {
  if (v == null || v === "") return VALEUR_VIDE;
  return `${formaterNombre(v, locale)} Ar`;
}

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

// Libellés français de référence des méthodes d'estimation : repli uniquement
// quand un code n'est pas encore dans le dictionnaire (tRef).
const LIBELLES_METHODE = {
  XGBOOST: "XGBoost",
  HEURISTIQUE: "Heuristique",
  CATALOGUE: "Catalogue",
};

export default function EstimationDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t, tRef, locale } = useLangue();

  const [estimation, setEstimation] = useState(null);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");

  const charger = useCallback(async () => {
    setChargement(true);
    setErreur("");
    try {
      const data = await recupererEstimation(id);
      setEstimation(data);
    } catch (err) {
      setErreur(messageErreurApi(err, t, { repli: t("estimationDetail.erreurChargement") }));
      setEstimation(null);
    } finally {
      setChargement(false);
    }
  }, [id, t]);

  useEffect(() => {
    let actif = true;
    recupererEstimation(id)
      .then((data) => {
        if (actif) setEstimation(data);
      })
      .catch((err) => {
        if (actif) {
          setErreur(messageErreurApi(err, t, { repli: t("estimationDetail.erreurChargement") }));
          setEstimation(null);
        }
      })
      .finally(() => {
        if (actif) setChargement(false);
      });
    return () => { actif = false; };
  }, [id, t]);

  if (chargement) {
    return (
      <Box sx={{ display: "grid", placeItems: "center", minHeight: 280 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (erreur || !estimation) {
    return (
      <Box>
        <Alert severity="error" sx={{ mb: 2 }}>
          {erreur || t("estimationDetail.introuvable")}
        </Alert>
        <Stack direction="row" spacing={1}>
          <Button onClick={charger}>
            {t("commun.reessayer")}
          </Button>
          <Button startIcon={<ArrowBackIcon />} onClick={() => navigate("/estimations")}>
            {t("estimationDetail.retourListe")}
          </Button>
        </Stack>
      </Box>
    );
  }

  const devisId = estimation.devis_id || estimation.devis;
  const commandeId = estimation.commande_id;

  return (
    <Box>
      <Button
        size="small"
        startIcon={<ArrowBackIcon />}
        onClick={() => navigate("/estimations")}
        sx={{ textTransform: "none", mb: 1 }}
      >
        {t("estimationDetail.lienListe")}
      </Button>

      <PageHeader
        icone={<PsychologyIcon />}
        titre={t("estimationDetail.titre", { id: estimation.id })}
        sousTitre={
          estimation.commande_numero
            ? t("estimationDetail.commande", { numero: estimation.commande_numero })
            : commandeId
              ? t("estimationDetail.commandeNumero", { id: commandeId })
              : t("estimationDetail.enregistree")
        }
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: "wrap" }} useFlexGap>
        <Chip
          size="small"
          label={tRef("methodesEstimation", estimation.methode, LIBELLES_METHODE) || estimation.version_modele}
          color={estimation.methode === "XGBOOST" ? "primary" : "default"}
        />
        {estimation.devis_valide != null && (
          <Chip
            size="small"
            label={estimation.devis_valide ? t("estimationDetail.devisValide") : t("estimationDetail.devisBrouillon")}
            color={estimation.devis_valide ? "success" : "warning"}
            variant="outlined"
          />
        )}
        {commandeId && (
          <Button
            size="small"
            startIcon={<OpenInNewIcon />}
            onClick={() => navigate(`/commandes/${commandeId}`)}
            sx={{ textTransform: "none" }}
          >
            {t("estimationDetail.ouvrirCommande")}
          </Button>
        )}
        {devisId && (
          <Button
            size="small"
            startIcon={<RequestQuoteIcon />}
            onClick={() => navigate(`/devis/${devisId}`)}
            sx={{ textTransform: "none" }}
          >
            {t("estimationDetail.ouvrirDevis")}
          </Button>
        )}
        <Box sx={{ flex: 1 }} />
        <BoutonExport
          libelle={t("commun.exporter")}
          taille="small"
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Estimation_IA_${estimation.id}_${Date.now()}.pdf`,
              titre: t("estimationDetail.titre", { id: estimation.id }),
              meta: e.metaEdition(1, t("estimations.export.document"), t, locale),
              colonnes: [
                e.colonnePerso(t("estimationDetail.champ"), (r) => r.libelle, "left"),
                e.colonnePerso(t("estimationDetail.valeur"), (r) => r.valeur, "left"),
              ],
              lignes: [
                { libelle: t("estimationDetail.prixPredit"), valeur: formaterMontant(estimation.prix_predit, locale) },
                {
                  libelle: t("estimationDetail.dureePredite"),
                  valeur:
                    estimation.duree_predite != null
                      ? t("estimationDetail.jours", { n: estimation.duree_predite, s: estimation.duree_predite > 1 ? "s" : "" })
                      : VALEUR_VIDE,
                },
                {
                  libelle: t("estimationDetail.methode"),
                  valeur: tRef("methodesEstimation", estimation.methode, LIBELLES_METHODE) || VALEUR_VIDE,
                },
                {
                  libelle: t("estimationDetail.scoreConfiance"),
                  valeur:
                    estimation.score_confiance != null
                      ? t("estimationDetail.pourcent", { n: estimation.score_confiance })
                      : VALEUR_VIDE,
                },
                { libelle: t("estimationDetail.date"), valeur: formaterDateHeure(estimation.date_estimation, locale) },
                { libelle: t("estimationDetail.commandeLabel"), valeur: estimation.commande_numero || String(commandeId || VALEUR_VIDE) },
                { libelle: t("estimationDetail.devis"), valeur: String(devisId || VALEUR_VIDE) },
              ],
            });
          }}
        />
      </Stack>

      <Grid container spacing={2}>
        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2, height: "100%" }}>
            <CardContent>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                {t("estimationDetail.prediction")}
              </Typography>
              <LigneInfo libelle={t("estimationDetail.prixPredit")} valeur={formaterMontant(estimation.prix_predit, locale)} />
              <LigneInfo
                libelle={t("estimationDetail.dureePredite")}
                valeur={
                  estimation.duree_predite != null
                    ? t("estimationDetail.jours", { n: estimation.duree_predite, s: estimation.duree_predite > 1 ? "s" : "" })
                    : VALEUR_VIDE
                }
              />
              <LigneInfo
                libelle={t("estimationDetail.methode")}
                valeur={tRef("methodesEstimation", estimation.methode, LIBELLES_METHODE) || VALEUR_VIDE}
              />
              <LigneInfo libelle={t("estimationDetail.versionModele")} valeur={estimation.version_modele || VALEUR_VIDE} />
              <LigneInfo
                libelle={t("estimationDetail.scoreConfiance")}
                valeur={
                  estimation.score_confiance != null
                    ? t("estimationDetail.pourcent", { n: estimation.score_confiance })
                    : VALEUR_VIDE
                }
              />
              <LigneInfo
                libelle={t("estimationDetail.dateEstimation")}
                valeur={formaterDateHeure(estimation.date_estimation, locale)}
              />
            </CardContent>
          </Card>
        </Grid>

        <Grid size={{ xs: 12, md: 6 }}>
          <Card variant="outlined" sx={{ borderRadius: 2, height: "100%" }}>
            <CardContent>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>
                {t("estimationDetail.contexte")}
              </Typography>
              <LigneInfo
                libelle={t("estimationDetail.commandeLabel")}
                valeur={estimation.commande_numero || (commandeId ? `#${commandeId}` : VALEUR_VIDE)}
              />
              <LigneInfo libelle={t("estimationDetail.organisme")} valeur={estimation.organisme_nom || VALEUR_VIDE} />
              <LigneInfo libelle={t("estimationDetail.typeDocument")} valeur={tRef("commandes.form.typesDocument", estimation.type_document) || VALEUR_VIDE} />
              <LigneInfo
                libelle={t("estimationDetail.quantite")}
                valeur={estimation.quantite != null ? formaterNombre(estimation.quantite, locale) : VALEUR_VIDE}
              />
              <LigneInfo libelle={t("estimationDetail.atelier")} valeur={estimation.atelier || VALEUR_VIDE} />
              <LigneInfo libelle={t("estimationDetail.devis")} valeur={devisId ? `#${devisId}` : VALEUR_VIDE} />
              <LigneInfo
                libelle={t("estimationDetail.prixRevientDevis")}
                valeur={formaterMontant(estimation.prix_revient_devis, locale)}
              />
              <LigneInfo
                libelle={t("estimationDetail.prixVenteDevis")}
                valeur={formaterMontant(estimation.prix_vente_devis, locale)}
              />
              <LigneInfo
                libelle={t("estimationDetail.devisValide")}
                valeur={
                  estimation.devis_valide == null
                    ? VALEUR_VIDE
                    : estimation.devis_valide
                      ? t("commun.oui")
                      : t("commun.non")
                }
              />
            </CardContent>
          </Card>
        </Grid>
      </Grid>
    </Box>
  );
}