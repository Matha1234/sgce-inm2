import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, IconButton, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import HistoryIcon from "@mui/icons-material/History";
import { alpha } from "@mui/material/styles";

import { listerHistoriqueValeurs } from "../../api/catalogueApi";
import { PastilleIcone } from "./PageHeader";
import { useLangue } from "../../i18n/LangueProvider";
import { formaterDateHeure, VALEUR_VIDE } from "../../i18n/formatters";

/**
 * Historique en lecture seule des prix et coûts du catalogue (module 3).
 *
 * Le journal est alimenté uniquement par les modifications autorisées des
 * valeurs courantes : le backend refuse toute écriture directe. Ce composant
 * n'expose donc aucune action de modification ni de suppression — un simple
 * bouton « fermer », quel que soit le rôle connecté.
 *
 * Props :
 * - ouvert / onClose : contrôle d'affichage
 * - cibles : codes du journal concernés (ex. ["POSTE_COUT_HORAIRE"])
 * - cibleId : identifiant de l'objet dont on consultera l'historique
 * - objetNom : nom de l'objet, rappelé dans le bandeau
 * - valeursCourantes? : [{ libelle, valeur }] à afficher en tête pour rendre
 *   la comparaison « valeur actuelle / valeurs passées » immédiate
 */

// Libellés français de référence : repli si un code n'est pas encore traduit.
const LIBELLES_CIBLE = {
  ARTICLE_COUT_UNITAIRE: "Coût unitaire de l'article",
  POSTE_COUT_HORAIRE: "Coût horaire du poste de charge",
  PRODUIT_MARGE_MIN: "Marge minimale du produit",
  PRODUIT_MARGE_MAX: "Marge maximale du produit",
};

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees?.results || [];
}

// Valeur du filtre « toutes les lignes » (les codes réels sont en majuscules).
const TOUS = "*";

export default function HistoriqueValeursDialog({
  ouvert,
  onClose,
  cibles,
  cibleId,
  objetNom,
  valeursCourantes = [],
}) {
  const { t, tRef, locale } = useLangue();
  const [entrees, setEntrees] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState("");
  // Filtre par critère : mémorisé avec la signature de l'objet affiché, ce qui
  // rétablit automatiquement le réglage par défaut quand on change d'objet
  // (aucun état réinitialisé dans un effet, donc pas de rendu en cascade).
  const [selection, setSelection] = useState({ signature: "", code: TOUS });

  // Une seule cible sélectionnée quand la liste n'en contient qu'une :
  // l'affichage des filtres devient inutile (un poste de charge, un article).
  const codesCibles = useMemo(() => (cibles || []).join(","), [cibles]);
  const signature = `${cibleId}|${codesCibles}`;

  const charger = useCallback(async () => {
    setChargement(true);
    setErreur("");
    try {
      const donnees = await listerHistoriqueValeurs({ cible: codesCibles, cible_id: cibleId });
      setEntrees(normaliser(donnees));
    } catch {
      setEntrees([]);
      setErreur(t("historique.erreurChargement"));
    } finally {
      setChargement(false);
    }
  }, [codesCibles, cibleId, t]);

  useEffect(() => {
    if (!ouvert) return undefined;
    let actif = true;
    listerHistoriqueValeurs({ cible: codesCibles, cible_id: cibleId })
      .then((donnees) => {
        if (actif) setEntrees(normaliser(donnees));
      })
      .catch(() => {
        if (actif) {
          setEntrees([]);
          setErreur(t("historique.erreurChargement"));
        }
      })
      .finally(() => {
        if (actif) setChargement(false);
      });
    return () => { actif = false; };
  }, [ouvert, codesCibles, cibleId, t]);

  const cibleActive = selection.signature === signature
    ? selection.code
    : (cibles || []).length === 1 ? cibles[0] : TOUS;
  const visibles = cibleActive === TOUS
    ? entrees
    : entrees.filter((e) => e.cible === cibleActive);

  return (
    <Dialog
      open={ouvert}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      slotProps={{ paper: { sx: { borderRadius: 3 } } }}
    >
      <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
          <PastilleIcone icone={<HistoryIcon sx={{ fontSize: 18 }} />} taille={32} />
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              {t("historique.titre")}
            </Typography>
            {objetNom && (
              <Typography variant="caption" color="text.secondary" display="block">
                {objetNom}
              </Typography>
            )}
          </Box>
        </Stack>
        <IconButton onClick={onClose} size="small" aria-label={t("commun.fermer")}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers>
        {valeursCourantes.length > 0 && (
          <Stack
            direction="row"
            spacing={1}
            useFlexGap
            sx={{
              mb: 2, p: 1.5, borderRadius: 2, flexWrap: "wrap",
              bgcolor: (theme) => alpha(theme.palette.primary.main, 0.06),
            }}
          >
            {valeursCourantes.map((v) => (
              <Chip
                key={v.libelle}
                size="small"
                color="primary"
                variant="outlined"
                label={t("historique.valeurCourante", { libelle: v.libelle, valeur: v.valeur })}
              />
            ))}
          </Stack>
        )}

        {(cibles || []).length > 1 && (
          <Stack direction="row" spacing={1} useFlexGap sx={{ mb: 2, flexWrap: "wrap" }}>
            <Button
              size="small"
              variant={cibleActive === TOUS ? "contained" : "outlined"}
              onClick={() => setSelection({ signature, code: TOUS })}
            >
              {t("historique.filtreTous")}
            </Button>
            {cibles.map((code) => (
              <Button
                key={code}
                size="small"
                variant={cibleActive === code ? "contained" : "outlined"}
                onClick={() => setSelection({ signature, code })}
              >
                {tRef("historique.cibles", code, LIBELLES_CIBLE)}
              </Button>
            ))}
          </Stack>
        )}

        {erreur ? (
          <Alert
            severity="error"
            sx={{ mb: 2 }}
            action={
              <Button size="small" color="inherit" onClick={charger}>
                {t("commun.reessayer")}
              </Button>
            }
          >
            {erreur}
          </Alert>
        ) : null}

        {chargement ? (
          <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 1.5, py: 6 }}>
            <CircularProgress size={22} />
            <Typography variant="body2" color="text.secondary">{t("commun.chargement")}</Typography>
          </Box>
        ) : visibles.length === 0 ? (
          <Box sx={{ py: 6, textAlign: "center" }}>
            <Typography variant="body2" color="text.secondary">
              {t("historique.vide")}
            </Typography>
          </Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 700 }}>{t("historique.colonneDate")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("historique.colonneCritere")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }} align="right">{t("historique.colonneAvant")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }} align="right">{t("historique.colonneApres")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("historique.colonneAuteur")}</TableCell>
                  <TableCell sx={{ fontWeight: 700 }}>{t("historique.colonneJustification")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {visibles.map((e) => (
                  <TableRow key={e.id} hover>
                    <TableCell sx={{ whiteSpace: "nowrap" }} valign="top">
                      <Typography variant="caption" display="block">
                        {formaterDateHeure(e.date_modification, locale)}
                      </Typography>
                    </TableCell>
                    <TableCell valign="top">
                      <Typography variant="body2" sx={{ fontWeight: 600 }}>
                        {e.cible_libelle || tRef("historique.cibles", e.cible, LIBELLES_CIBLE)}
                      </Typography>
                      {(e.unite || e.devise) && (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {[e.devise, e.unite].filter(Boolean).join(" / ")}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell align="right" valign="top" sx={{ color: "text.secondary" }}>
                      {e.valeur_avant || VALEUR_VIDE}
                    </TableCell>
                    <TableCell align="right" valign="top" sx={{ fontWeight: 700 }}>
                      {e.valeur_apres}
                    </TableCell>
                    <TableCell valign="top">{e.modifie_par_nom || VALEUR_VIDE}</TableCell>
                    <TableCell valign="top">
                      <Typography variant="caption" color={e.justification ? "text.primary" : "text.disabled"}>
                        {e.justification || t("historique.justificationAbsente")}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        <Typography variant="caption" color="text.disabled" display="block" sx={{ mt: 2 }}>
          {t("historique.noteLectureSeule")}
        </Typography>
      </DialogContent>

      <DialogActions sx={{ px: 3, py: 2 }}>
        <Button variant="outlined" onClick={onClose}>{t("commun.fermer")}</Button>
      </DialogActions>
    </Dialog>
  );
}
