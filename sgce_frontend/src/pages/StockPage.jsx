import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog,
  DialogActions, DialogContent, DialogTitle, IconButton, MenuItem, Paper,
  Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Tooltip, Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import CloseIcon from "@mui/icons-material/Close";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import Inventory2Icon from "@mui/icons-material/Inventory2";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import SwapVertIcon from "@mui/icons-material/SwapVert";
import HistoryIcon from "@mui/icons-material/History";
import { useSelector } from "react-redux";

import {
  creerArticle, creerMouvement, listerArticles, listerDossiers,
  listerMouvements, modifierArticle,
} from "../api/commandesApi";
import PageHeader from "../components/common/PageHeader";
import SearchField from "../components/common/SearchField";
import ConfirmDialog from "../components/common/ConfirmDialog";
import HistoriqueValeursDialog from "../components/common/HistoriqueValeursDialog";
import BoutonExport from "../components/common/BoutonExport";
import { useNotifier } from "../components/common/Notifier";
import { useLangue } from "../i18n/LangueProvider";
import { formaterDateHeure, formaterNombre, VALEUR_VIDE } from "../i18n/formatters";
import EnTeteTriable, { STYLE_EN_TETE } from "../components/common/EnTeteTriable";
import PaginationBar from "../components/common/PaginationBar";
import { useTriTableau } from "../utils/tri";
import { useHauteurCinqLignes } from "../utils/tableau";

const LIBELLES_CLASSE = {
  CLASSE_2: "Classe 2 — Immobilisation",
  CLASSE_6: "Classe 6 — Charge / matière première",
};

const LIBELLES_PAPIER = {
  OFFSET: "Offset", DOSSIER: "Dossier", AUTOCOPIANT: "Autocopiant", NON_APPLICABLE: "Non applicable",
};

const LIBELLES_MOUVEMENT = {
  ENTREE: "Entrée", SORTIE: "Sortie", RESERVATION: "Réservation",
  // P2 : mouvement inverse d'une réservation (annulation d'une commande).
  LIBERATION: "Libération",
};

const COULEUR_TEXTE_MOUVEMENT = {
  ENTREE: "success.main",
  SORTIE: "warning.main",
  RESERVATION: "info.main",
  LIBERATION: "secondary.main",
};

const COULEUR_TEXTE_ETAT = {
  alerte: "error.main",
  normal: "success.main",
};

const ARTICLE_VIDE = {
  designation: "", emplacement_stock: "", classe_comptable: "CLASSE_6", type_papier: "NON_APPLICABLE",
  type_encre: "", type_film: "", unite: "unité", cout_unitaire: "", seuil_securite: "",
  // Module 3 : motif facultatif de la révision du coût, recopié dans
  // l'historique par le service d'enregistrement.
  justification: "",
};

function normaliser(donnees) {
  return Array.isArray(donnees) ? donnees : donnees.results || [];
}

export default function StockPage() {
  const { t, tRef, locale } = useLangue();
  const { utilisateur } = useSelector((state) => state.auth);
  const { afficherSucces, afficherErreur } = useNotifier();
  const peutGererStock = utilisateur?.role === "ADMIN" || utilisateur?.role === "MAGASINIER";

  const [articles, setArticles] = useState([]);
  const [mouvements, setMouvements] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [recherche, setRecherche] = useState("");
  const [page, setPage] = useState(0);
  const [surPage, setSurPage] = useState(5);

  const [pageMouvements, setPageMouvements] = useState(0);
  const [surPageMouvements, setSurPageMouvements] = useState(5);

  const [dialogueArticleOuvert, setDialogueArticleOuvert] = useState(false);
  const [articleEnEdition, setArticleEnEdition] = useState(null);
  const [formulaireArticle, setFormulaireArticle] = useState(ARTICLE_VIDE);
  const [enCoursArticle, setEnCoursArticle] = useState(false);

  const [dialogueMouvementOuvert, setDialogueMouvementOuvert] = useState(false);
  const [articleSelectionne, setArticleSelectionne] = useState(null);
  const [typeMouvement, setTypeMouvement] = useState("ENTREE");
  const [quantiteMouvement, setQuantiteMouvement] = useState("");
  const [dossierMouvementId, setDossierMouvementId] = useState("");
  const [dossiers, setDossiers] = useState([]);
  const [enCoursMouvement, setEnCoursMouvement] = useState(false);
  const [confirmationMouvement, setConfirmationMouvement] = useState(false);

  // Module 3 : historique du coût unitaire, consultable par tout utilisateur
  // authentifié (colonnes d'action rendues même sans droit de gestion).
  const [historique, setHistorique] = useState(null);

  const charger = () => {
    setChargement(true);
    Promise.all([
      listerArticles().then(normaliser).catch(() => { throw new Error("articles"); }),
      listerMouvements().then(normaliser).catch(() => []),
    ])
      .then(([listeArticles, listeMouvements]) => {
        setArticles(listeArticles);
        setMouvements(listeMouvements);
      })
      .catch(() => afficherErreur(t("stock.erreurChargement")))
      .finally(() => setChargement(false));
  };

  useEffect(() => { charger(); }, []);

  const articlesFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    if (!q) return articles;
    return articles.filter((a) =>
      [a.designation, a.classe_comptable, a.unite, a.emplacement_stock]
        .filter(Boolean).some((champ) => String(champ).toLowerCase().includes(q))
    );
  }, [articles, recherche]);

  const { cleTri, directionTri, gererTri, donneesTriees: articlesTries } = useTriTableau(articlesFiltres);
  const { cleTriMouvements, directionTriMouvements, gererTriMouvements, donneesTriees: mouvementsTries } = useTriTableau(mouvements);
  const articlesPaginees = useMemo(
    () => articlesTries.slice(page * surPage, page * surPage + surPage),
    [articlesTries, page, surPage]
  );
  const mouvementsPaginees = useMemo(
    () => mouvementsTries.slice(pageMouvements * surPageMouvements, pageMouvements * surPageMouvements + surPageMouvements),
    [mouvementsTries, pageMouvements, surPageMouvements]
  );

  const refCadreArticles = useRef(null);
  const hauteurCadreArticles = useHauteurCinqLignes(refCadreArticles, articlesPaginees.length);
  const refCadreMouvements = useRef(null);
  const hauteurCadreMouvements = useHauteurCinqLignes(refCadreMouvements, mouvementsPaginees.length);

  const articlesEnAlerte = articles.filter((a) => a.est_en_alerte ?? ((Number(a.quantite_disponible ?? (Number(a.quantite_stock) - Number(a.quantite_reservee || 0))) <= Number(a.seuil_securite))));

  const gererRecherche = (valeur) => { setRecherche(valeur); setPage(0); };

  const ouvrirCreationArticle = () => {
    setArticleEnEdition(null);
    setFormulaireArticle(ARTICLE_VIDE);
    setDialogueArticleOuvert(true);
  };

  const ouvrirModificationArticle = (article) => {
    setArticleEnEdition(article);
    setFormulaireArticle({
      designation: article.designation, emplacement_stock: article.emplacement_stock || "",
      classe_comptable: article.classe_comptable,
      type_papier: article.type_papier || "NON_APPLICABLE",
      type_encre: article.type_encre || "", type_film: article.type_film || "", unite: article.unite,
      cout_unitaire: String(article.cout_unitaire ?? ""), seuil_securite: String(article.seuil_securite ?? ""),
      justification: "",
    });
    setDialogueArticleOuvert(true);
  };

  const gererEnregistrementArticle = async () => {
    setEnCoursArticle(true);
    try {
      const donnees = {
        designation: formulaireArticle.designation.trim(), emplacement_stock: (formulaireArticle.emplacement_stock || "").trim(),
        classe_comptable: formulaireArticle.classe_comptable,
        type_papier: formulaireArticle.type_papier,
        type_encre: (formulaireArticle.type_encre || "").trim(), type_film: (formulaireArticle.type_film || "").trim(),
        unite: formulaireArticle.unite,
        cout_unitaire: formulaireArticle.cout_unitaire || 0, seuil_securite: formulaireArticle.seuil_securite || 0,
        justification: (formulaireArticle.justification || "").trim(),
      };
      if (articleEnEdition) await modifierArticle(articleEnEdition.id, donnees);
      else await creerArticle(donnees);
      afficherSucces(articleEnEdition ? t("stock.articleModifie") : t("stock.articleCree"));
      setDialogueArticleOuvert(false);
      charger();
    } catch (err) {
      const donnees = err.response?.data;
      const premierMessage = donnees ? Object.values(donnees)[0] : null;
      afficherErreur(Array.isArray(premierMessage) ? premierMessage[0] : premierMessage || t("stock.erreurArticle"));
    } finally { setEnCoursArticle(false); }
  };

  const ouvrirDialogueMouvement = async (article) => {
    setArticleSelectionne(article);
    setTypeMouvement("ENTREE");
    setQuantiteMouvement("");
    setDossierMouvementId("");
    setDialogueMouvementOuvert(true);
    try { setDossiers(normaliser(await listerDossiers())); } catch { setDossiers([]); }
  };

  const gererMouvement = async () => {
    setConfirmationMouvement(false);
    if (!quantiteMouvement || Number(quantiteMouvement) <= 0) return;
    if (typeMouvement === "SORTIE" && !dossierMouvementId) {
      afficherErreur(t("stock.sortieDossierObligatoire"));
      return;
    }
    setEnCoursMouvement(true);
    try {
      const payload = {
        article: articleSelectionne.id,
        type_mouvement: typeMouvement,
        quantite: Number(quantiteMouvement),
      };
      if (typeMouvement === "SORTIE" || typeMouvement === "RESERVATION" || typeMouvement === "LIBERATION") {
        if (dossierMouvementId) payload.dossier = Number(dossierMouvementId);
      }
      await creerMouvement(payload);
      const lib = tRef("stock.mouvements", typeMouvement, LIBELLES_MOUVEMENT);
      afficherSucces(
        t("stock.mouvementEnregistre", { lib, q: quantiteMouvement, u: articleSelectionne.unite })
      );
      setDialogueMouvementOuvert(false);
      charger();
    } catch (err) {
      const donnees = err.response?.data;
      const extraire = (v) => (Array.isArray(v) ? v[0] : v);
      if (donnees?.quantite) afficherErreur(extraire(donnees.quantite));
      else if (donnees?.dossier) afficherErreur(extraire(donnees.dossier));
      else if (donnees?.detail) afficherErreur(extraire(donnees.detail));
      else if (typeof donnees === "string") afficherErreur(donnees);
      else afficherErreur(t("stock.erreurMouvement"));
    } finally { setEnCoursMouvement(false); }
  };

  return (
    <Box>
      <PageHeader
        icone={<Inventory2Icon />}
        titre={t("stock.titre")}
        sousTitre={t("stock.sousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />


      {articlesEnAlerte.length > 0 && (
        <Card sx={{ mb: 1.5, borderLeft: 4, borderColor: "error.main", boxShadow: 1, flexShrink: 0 }}>
          <CardContent sx={{ display: "flex", alignItems: "flex-start", gap: 1.5, py: 1.5, "&:last-child": { pb: 1.5 } }}>
            <WarningAmberIcon color="error" sx={{ mt: 0.25 }} />
            <Box>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, color: "error.main", fontSize: 13 }}>
                {t("stock.alerteTitre")}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ fontSize: 12.5 }}>
                {t("stock.alerteMessage", {
                  n: articlesEnAlerte.length,
                  s: articlesEnAlerte.length > 1 ? "s" : "",
                  liste: articlesEnAlerte.map((a) => a.designation).join(", "),
                })}
              </Typography>
            </Box>
          </CardContent>
        </Card>
      )}

      <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} alignItems="center"
        sx={{ mb: 1.5, justifyContent: "space-between", flexShrink: 0 }}>
        <SearchField valeur={recherche} onChange={(e) => gererRecherche(e.target.value)}
          placeholder={t("stock.recherche")}
          largeur={400} sx={{ mb: 0, flexGrow: 1, maxWidth: 400 }} />
        <BoutonExport
          surPdf={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterPDF({
              fichier: `Stock_${Date.now()}.pdf`,
              titre: t("stock.export.titreInventaire"),
              meta: e.metaEdition(articlesFiltres.length, t("stock.export.document"), t, locale),
              colonnes: [
                e.colonne(t("stock.colonnes.article"), "designation"),
                e.colonne(t("stock.colonnes.emplacement"), "emplacement_stock"),
                e.colonnePerso(t("stock.coutUnitaire"), (a) => `${formaterNombre(a.cout_unitaire, locale)} Ar`, "right"),
                e.colonnePerso(t("stock.colonnes.stock"), (a) => formaterNombre(a.quantite_stock, locale), "right"),
                e.colonnePerso(t("stock.colonnes.seuil"), (a) => formaterNombre(a.seuil_securite, locale), "right"),
              ],
              lignes: articlesFiltres,
            });
          }}
          surExcel={async () => {
            const e = await import("../utils/exportateur");
            await e.exporterExcel({
              fichier: `Stock_${Date.now()}.xlsx`,
              feuilles: [{
                nom: t("stock.export.feuilleArticles"), titre: t("stock.export.titreInventaire"),
                meta: e.metaEdition(articlesFiltres.length, t("stock.export.document"), t, locale),
                colonnes: [
                  e.colonne(t("stock.colonnes.article"), "designation"),
                  e.colonne(t("stock.colonnes.emplacement"), "emplacement_stock"),
                  e.colonnePerso(t("stock.uniteColonne"), (a) => a.unite),
                  e.colonnePerso(t("stock.coutUnitaire"), (a) => formaterNombre(a.cout_unitaire, locale), "right"),
                  e.colonnePerso(t("stock.colonnes.stockActuel"), (a) => formaterNombre(a.quantite_stock, locale), "right"),
                  e.colonnePerso(t("stock.seuilSecuriteColonne"), (a) => formaterNombre(a.seuil_securite, locale), "right"),
                ],
                lignes: articlesFiltres,
              }, {
                nom: t("stock.export.feuilleMouvements"), titre: t("stock.export.titreMouvements"),
                meta: e.metaEdition(mouvements.length, t("stock.export.titreMouvements"), t, locale),
                colonnes: [
                  e.colonnePerso(t("stock.colonnes.date"), (m) => formaterDateHeure(m.date_mouvement, locale)),
                  e.colonne(t("stock.colonnes.article"), "article_designation"),
                  e.colonnePerso(t("stock.colonnes.type"), (m) => tRef("stock.mouvements", m.type_mouvement, LIBELLES_MOUVEMENT)),
                  e.colonnePerso(t("stock.quantite"), (m) => formaterNombre(m.quantite, locale), "right"),
                  e.colonne(t("stock.colonnes.dossier"), "dossier_numero"),
                ],
                lignes: mouvements,
              }],
            });
          }}
          libelle={t("commun.exporter")}
          taille="small"
        />
        {peutGererStock && (
          <Button variant="contained" size="small" startIcon={<AddIcon />}
            onClick={ouvrirCreationArticle} sx={{ flexShrink: 0, whiteSpace: "nowrap" }}>
            {t("stock.nouvelArticle")}
          </Button>
        )}
      </Stack>

      {chargement ? (
        <Box sx={{ display: "flex", justifyContent: "center", mt: 4 }}><CircularProgress /></Box>
      ) : (
        <Paper variant="outlined" sx={{ borderRadius: 2, overflow: "hidden" }}>
          <TableContainer ref={refCadreArticles} sx={{ maxHeight: hauteurCadreArticles ?? 320, overflow: "auto" }}>
                        <Table stickyHeader size="small">
              <TableHead>
                <TableRow>
                  <EnTeteTriable
                    cle="designation"
                    align="center"
                    cleTri={cleTri}
                    directionTri={directionTri}
                    onTri={gererTri}
                  >
                    {t("stock.colonnes.article")}
                  </EnTeteTriable>
                  <EnTeteTriable
                    cle="classe_comptable"
                    align="center"
                    cleTri={cleTri}
                    directionTri={directionTri}
                    onTri={gererTri}
                  >
                    {t("stock.colonnes.classeComptable")}
                  </EnTeteTriable>
                  <EnTeteTriable
                    cle="unite"
                    align="center"
                    cleTri={cleTri}
                    directionTri={directionTri}
                    onTri={gererTri}
                  >
                    {t("stock.uniteColonne")}
                  </EnTeteTriable>
                  <EnTeteTriable
                    cle="cout_unitaire"
                    align="center"
                    cleTri={cleTri}
                    directionTri={directionTri}
                    onTri={gererTri}
                  >
                    {t("stock.coutUnitaire")}
                  </EnTeteTriable>
                  <EnTeteTriable
                    cle="quantite_stock"
                    align="center"
                    cleTri={cleTri}
                    directionTri={directionTri}
                    onTri={gererTri}
                  >
                    {t("stock.colonnes.stockActuel")}
                  </EnTeteTriable>
                  <EnTeteTriable
                    cle="seuil_securite"
                    align="center"
                    cleTri={cleTri}
                    directionTri={directionTri}
                    onTri={gererTri}
                  >
                    {t("stock.seuilSecuriteColonne")}
                  </EnTeteTriable>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("stock.colonnes.etat")}</TableCell>
                  <TableCell align="center" sx={STYLE_EN_TETE}>{t("commun.actions")}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {articlesPaginees.map((article) => {
                  const disponible = Number(
                    article.quantite_disponible
                    ?? (Number(article.quantite_stock) - Number(article.quantite_reservee || 0))
                  );
                  const enAlerte =
                    article.est_en_alerte
                    ?? (disponible <= Number(article.seuil_securite));

                  return (
                    <TableRow
                      key={article.id}
                      hover
                      sx={{ "&:last-child td": { borderBottom: 0 } }}
                    >
                      {/* Article — données complètes */}
                      <TableCell align="center">
                        <Typography variant="body2" sx={{ fontWeight: 700, lineHeight: 1.35 }}>
                          {article.designation}
                        </Typography>
                        {article.emplacement_stock && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: "block", mt: 0.25, lineHeight: 1.35 }}
                          >
                            {article.emplacement_stock}
                          </Typography>
                        )}
                        {(article.type_encre || article.type_film) && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: "block", mt: 0.15, lineHeight: 1.35 }}
                          >
                            {[
                              article.type_encre && t("stock.encreInfo", { v: article.type_encre }),
                              article.type_film && t("stock.filmInfo", { v: article.type_film }),
                            ].filter(Boolean).join(" — ")}
                          </Typography>
                        )}
                      </TableCell>

                      {/* Classe comptable — libellé complet */}
                      <TableCell align="center">
                        <Typography variant="body2" sx={{ lineHeight: 1.35 }}>
                          {tRef("stock.classes", article.classe_comptable, LIBELLES_CLASSE)}
                        </Typography>
                      </TableCell>

                      {/* Unité */}
                      <TableCell align="center">
                        <Typography variant="body2">{article.unite}</Typography>
                      </TableCell>

                      {/* Coût unitaire */}
                      <TableCell align="center">
                        <Typography variant="body2">
                          {formaterNombre(article.cout_unitaire, locale)} Ar
                        </Typography>
                      </TableCell>

                      {/* Stock actuel — quantités complètes */}
                      <TableCell align="center">
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {formaterNombre(article.quantite_stock, locale)}
                        </Typography>
                        {Number(article.quantite_reservee || 0) > 0 && (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: "block", mt: 0.25, lineHeight: 1.35 }}
                          >
                            {t("stock.reserveInfo", { q: formaterNombre(article.quantite_reservee, locale) })}
                            {" · "}
                            {t("stock.disponibleInfo", { q: formaterNombre(disponible, locale) })}
                          </Typography>
                        )}
                      </TableCell>

                      {/* Seuil sécurité */}
                      <TableCell align="center">
                        <Typography variant="body2">
                          {formaterNombre(article.seuil_securite, locale)}
                        </Typography>
                      </TableCell>

                      {/* État */}
                      <TableCell align="center">
                        <Typography
                          variant="body2"
                          sx={{
                            fontWeight: 700,
                            color: enAlerte
                              ? COULEUR_TEXTE_ETAT.alerte
                              : COULEUR_TEXTE_ETAT.normal,
                          }}
                        >
                          {enAlerte ? t("stock.etatAlerte") : t("stock.etatNormal")}
                        </Typography>
                      </TableCell>

                      {/* Actions : l'historique est ouvert à tous, la gestion
                          de stock reste réservée au Magasinier et à l'Admin */}
                      <TableCell align="center">
                        <Stack direction="row" spacing={0.5} justifyContent="center">
                          <Tooltip title={t("stock.historiquePrix")}>
                            <IconButton
                              size="small"
                              onClick={() => setHistorique({
                                cibles: ["ARTICLE_COUT_UNITAIRE"],
                                cibleId: article.id,
                                objetNom: article.designation,
                                valeursCourantes: [{
                                  libelle: t("stock.coutUnitaire"),
                                  valeur: `${formaterNombre(article.cout_unitaire, locale)} ${article.unite || ""}`.trim(),
                                }],
                              })}
                            >
                              <HistoryIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          {peutGererStock && (
                            <>
                              <Tooltip title={t("stock.mouvementTitre")}>
                                <IconButton
                                  size="small"
                                  color="primary"
                                  onClick={() => ouvrirDialogueMouvement(article)}
                                >
                                  <SwapVertIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title={t("stock.modifierFiche")}>
                                <IconButton
                                  size="small"
                                  onClick={() => ouvrirModificationArticle(article)}
                                >
                                  <EditOutlinedIcon fontSize="small" />
                                </IconButton>
                              </Tooltip>
                            </>
                          )}
                        </Stack>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {articlesPaginees.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      align="center"
                      sx={{ py: 5, color: "text.secondary" }}
                    >
                      {recherche
                        ? t("stock.aucunArticleFiltre")
                        : t("stock.aucunArticle")}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {articlesFiltres.length > 0 && (
            <PaginationBar
              compte={articlesFiltres.length}
              page={page}
              surPage={surPage}
              onPageChange={setPage}
              onSurPageChange={(nouvelleValeur) => { setSurPage(nouvelleValeur); setPage(0); }}
            />
          )}

          <Box sx={{ borderTop: "1px solid", borderColor: "divider" }}>
            <Stack direction="row" alignItems="center" spacing={1.25}
              sx={{ px: 2, py: 1, bgcolor: "background.default" }}>
              <HistoryIcon color="primary" fontSize="small" />
              <Typography variant="h6" sx={{ fontWeight: 700, fontSize: 14 }}>{t("stock.mouvementsTitre")}</Typography>
              <Chip label={`${mouvements.length}`} size="small" variant="outlined" sx={{ height: 20, fontSize: 11 }} />
            </Stack>
            <TableContainer ref={refCadreMouvements} sx={{ maxHeight: hauteurCadreMouvements ?? 320, overflow: "auto" }}>
              <Table stickyHeader size="small">
                <TableHead>
                  <TableRow>
                    <EnTeteTriable cle="date_mouvement" cleTri={cleTriMouvements} directionTri={directionTriMouvements} onTri={gererTriMouvements} sx={{ py: 0.75 }}>{t("stock.colonnes.date")}</EnTeteTriable>
                    <EnTeteTriable cle="article_designation" cleTri={cleTriMouvements} directionTri={directionTriMouvements} onTri={gererTriMouvements} sx={{ py: 0.75 }}>{t("stock.colonnes.article")}</EnTeteTriable>
                    <EnTeteTriable cle="type_mouvement" cleTri={cleTriMouvements} directionTri={directionTriMouvements} onTri={gererTriMouvements} sx={{ py: 0.75 }}>{t("stock.colonnes.type")}</EnTeteTriable>
                    <EnTeteTriable cle="quantite" cleTri={cleTriMouvements} directionTri={directionTriMouvements} onTri={gererTriMouvements} sx={{ py: 0.75 }}>{t("stock.quantite")}</EnTeteTriable>
                    <EnTeteTriable cle="dossier_numero" cleTri={cleTriMouvements} directionTri={directionTriMouvements} onTri={gererTriMouvements} sx={{ py: 0.75 }}>{t("stock.colonnes.dossier")}</EnTeteTriable>
                    <TableCell align="center" sx={{ py: 0.75, ...STYLE_EN_TETE }}>{t("stock.colonnes.validePar")}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {mouvementsPaginees.map((mouvement) => (
                    <TableRow key={mouvement.id} hover sx={{
                      "&:last-child td": { borderBottom: 0 },
                      "&:nth-of-type(even)": { bgcolor: "background.default" },
                    }}>
                      <TableCell align="center" sx={{ py: 0.6 }}>{formaterDateHeure(mouvement.date_mouvement, locale)}</TableCell>
                      <TableCell align="center" sx={{ py: 0.6 }}>{mouvement.article_designation}</TableCell>
                      {/* Type : texte coloré, sans cadre */}
                      <TableCell align="center" sx={{ py: 0.6 }}>
                        <Typography
                          variant="body2"
                          sx={{
                            fontWeight: 700,
                            color: COULEUR_TEXTE_MOUVEMENT[mouvement.type_mouvement] || "text.primary",
                          }}
                        >
                          {tRef("stock.mouvements", mouvement.type_mouvement, LIBELLES_MOUVEMENT)}
                        </Typography>
                      </TableCell>
                      <TableCell align="center" sx={{ fontWeight: 600, py: 0.6 }}>
                        {formaterNombre(mouvement.quantite, locale)}
                      </TableCell>
                      <TableCell align="center" sx={{ py: 0.6 }}>{mouvement.dossier_numero || VALEUR_VIDE}</TableCell>
                      <TableCell align="center" sx={{ py: 0.6 }}>{mouvement.valide_par_nom || VALEUR_VIDE}</TableCell>
                    </TableRow>
                  ))}
                  {mouvements.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={6} align="center" sx={{ py: 3, color: "text.secondary" }}>
                        {t("stock.aucunMouvement")}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            {mouvements.length > 0 && (
              <PaginationBar
                compte={mouvements.length}
                page={pageMouvements}
                surPage={surPageMouvements}
                onPageChange={setPageMouvements}
                onSurPageChange={(nouvelleValeur) => { setSurPageMouvements(nouvelleValeur); setPageMouvements(0); }}
              />
            )}
          </Box>
        </Paper>
      )}

      <Dialog open={dialogueArticleOuvert} onClose={() => setDialogueArticleOuvert(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {articleEnEdition ? t("stock.modifierArticle") : t("stock.nouvelArticleTitre")}
          <IconButton onClick={() => setDialogueArticleOuvert(false)} size="small"><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            <TextField label={t("stock.designation")} value={formulaireArticle.designation}
              onChange={(e) => setFormulaireArticle((f) => ({ ...f, designation: e.target.value }))}
              fullWidth required helperText={t("stock.designationHelper")} />
            <TextField label={t("stock.emplacementLabel")} value={formulaireArticle.emplacement_stock}
              onChange={(e) => setFormulaireArticle((f) => ({ ...f, emplacement_stock: e.target.value }))}
              fullWidth helperText={t("stock.emplacementHelper")} />
            <Stack direction="row" spacing={2}>
              <TextField select label={t("stock.colonnes.classeComptable")} value={formulaireArticle.classe_comptable}
                onChange={(e) => setFormulaireArticle((f) => ({ ...f, classe_comptable: e.target.value }))} fullWidth>
                {Object.keys(LIBELLES_CLASSE).map((code) => (
                  <MenuItem key={code} value={code}>{tRef("stock.classes", code, LIBELLES_CLASSE)}</MenuItem>
                ))}
              </TextField>
              <TextField label={t("stock.uniteColonne")} value={formulaireArticle.unite}
                onChange={(e) => setFormulaireArticle((f) => ({ ...f, unite: e.target.value }))} fullWidth />
            </Stack>
            <TextField select label={t("stock.typePapierLabel")} value={formulaireArticle.type_papier}
              onChange={(e) => setFormulaireArticle((f) => ({ ...f, type_papier: e.target.value }))} fullWidth>
              {Object.keys(LIBELLES_PAPIER).map((code) => (
                <MenuItem key={code} value={code}>{tRef("typesPapier", code, LIBELLES_PAPIER)}</MenuItem>
              ))}
            </TextField>
            <Stack direction="row" spacing={2}>
              <TextField label={t("stock.typeEncreLabel")} value={formulaireArticle.type_encre}
                onChange={(e) => setFormulaireArticle((f) => ({ ...f, type_encre: e.target.value }))} fullWidth />
              <TextField label={t("stock.typeFilmLabel")} value={formulaireArticle.type_film}
                onChange={(e) => setFormulaireArticle((f) => ({ ...f, type_film: e.target.value }))} fullWidth />
            </Stack>
            <Stack direction="row" spacing={2}>
              <TextField label={t("stock.coutUnitaire")} type="number" value={formulaireArticle.cout_unitaire}
                onChange={(e) => setFormulaireArticle((f) => ({ ...f, cout_unitaire: e.target.value }))}
                fullWidth slotProps={{ htmlInput: { min: 0 } }} />
              <TextField label={t("stock.seuilSecurite")} type="number" value={formulaireArticle.seuil_securite}
                onChange={(e) => setFormulaireArticle((f) => ({ ...f, seuil_securite: e.target.value }))}
                fullWidth slotProps={{ htmlInput: { min: 0 } }} />
            </Stack>
            <TextField
              label={t("historique.justificationLabel")}
              helperText={t("historique.justificationAide")}
              value={formulaireArticle.justification}
              onChange={(e) => setFormulaireArticle((f) => ({ ...f, justification: e.target.value }))}
              fullWidth multiline minRows={2}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogueArticleOuvert(false)}>{t("commun.annuler")}</Button>
          <Button variant="contained" onClick={gererEnregistrementArticle}
            disabled={enCoursArticle || !formulaireArticle.designation.trim()}
            startIcon={enCoursArticle ? <CircularProgress size={16} color="inherit" /> : undefined}>
            {enCoursArticle ? t("commun.enregistrement") : articleEnEdition ? t("commun.modifier") : t("stock.creer")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={dialogueMouvementOuvert} onClose={() => setDialogueMouvementOuvert(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {t("stock.dialogueMouvementTitre", { nom: articleSelectionne?.designation })}
          <IconButton onClick={() => setDialogueMouvementOuvert(false)} size="small"><CloseIcon fontSize="small" /></IconButton>
        </DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2.5} sx={{ mt: 1 }}>
            <Alert severity="info">
              {t("stock.stockPhysique")}{" "}
              <strong>
                {formaterNombre(articleSelectionne?.quantite_stock || 0, locale)}{" "}
                {articleSelectionne?.unite}
              </strong>
              {" · "}
              {t("stock.reserve")}{" "}
              <strong>
                {formaterNombre(articleSelectionne?.quantite_reservee || 0, locale)}
              </strong>
              {" · "}
              {t("stock.disponible")}{" "}
              <strong>
                {formaterNombre(
                  articleSelectionne?.quantite_disponible
                    ?? (Number(articleSelectionne?.quantite_stock || 0)
                      - Number(articleSelectionne?.quantite_reservee || 0))
                )}{" "}
                {articleSelectionne?.unite}
              </strong>
            </Alert>
            <TextField select label={t("stock.typeMouvementLabel")} fullWidth value={typeMouvement}
              onChange={(e) => setTypeMouvement(e.target.value)}>
              <MenuItem value="ENTREE">{t("stock.entreeDetail")}</MenuItem>
              <MenuItem value="RESERVATION">{t("stock.reservationDetail")}</MenuItem>
              <MenuItem value="SORTIE">{t("stock.sortieDetail")}</MenuItem>
              <MenuItem value="LIBERATION">{t("stock.liberationDetail")}</MenuItem>
            </TextField>
            {(typeMouvement === "SORTIE" || typeMouvement === "RESERVATION" || typeMouvement === "LIBERATION") && (
              <TextField select label={t("stock.dossierLie")} value={dossierMouvementId}
                onChange={(e) => setDossierMouvementId(e.target.value)} fullWidth required={typeMouvement === "SORTIE"}
                helperText={typeMouvement === "SORTIE"
                  ? t("stock.sortieDossierObligatoireDetail")
                  : typeMouvement === "LIBERATION"
                  ? t("stock.liberationDossierRecommande")
                  : t("stock.reservationDossierRecommande")}>
                <MenuItem value="">{typeMouvement === "SORTIE" ? t("stock.choisirDossier") : t("stock.sansDossier")}</MenuItem>
                {dossiers.map((d) => (
                  <MenuItem key={d.id} value={d.id}>{d.numero_dossier} — {d.commande_numero || d.statut_production}</MenuItem>
                ))}
              </TextField>
            )}
            <TextField label={t("stock.quantite")} type="number" fullWidth value={quantiteMouvement}
              onChange={(e) => setQuantiteMouvement(e.target.value)} slotProps={{ htmlInput: { min: 1 } }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogueMouvementOuvert(false)}>{t("commun.annuler")}</Button>
          <Button variant="contained" onClick={() => setConfirmationMouvement(true)}
            disabled={enCoursMouvement || !quantiteMouvement || Number(quantiteMouvement) <= 0}
            startIcon={enCoursMouvement ? <CircularProgress size={16} color="inherit" /> : undefined}>
            {enCoursMouvement ? t("commun.enregistrement") : t("commun.enregistrer")}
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
        ouvert={confirmationMouvement}
        titre={
          typeMouvement === "ENTREE" ? t("stock.confirmerEntree")
            : typeMouvement === "RESERVATION" ? t("stock.confirmerReservation")
            : typeMouvement === "LIBERATION" ? t("stock.confirmerLiberation")
            : t("stock.confirmerSortie")
        }
        icone={<SwapVertIcon sx={{ fontSize: 24 }} />}
        couleur={
          typeMouvement === "ENTREE" ? "success"
            : typeMouvement === "RESERVATION" ? "info"
            : typeMouvement === "LIBERATION" ? "secondary"
            : "warning"
        }
        texteConfirmer={t("commun.enregistrer")}
        enCours={enCoursMouvement}
        onConfirmer={gererMouvement}
        onAnnuler={() => setConfirmationMouvement(false)}
        message={
          typeMouvement === "ENTREE"
            ? t("stock.messageEntree", { q: quantiteMouvement || "…", u: articleSelectionne?.unite, nom: articleSelectionne?.designation })
            : typeMouvement === "RESERVATION"
            ? t("stock.messageReservation", { q: quantiteMouvement || "…", u: articleSelectionne?.unite, nom: articleSelectionne?.designation })
            : typeMouvement === "LIBERATION"
            ? t("stock.messageLiberation", { q: quantiteMouvement || "…", u: articleSelectionne?.unite, nom: articleSelectionne?.designation })
            : t("stock.messageSortie", { q: quantiteMouvement || "…", u: articleSelectionne?.unite, nom: articleSelectionne?.designation })
        }
      />
    </Box>
  );
}