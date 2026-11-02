import { useEffect, useMemo, useState } from "react";
import {
  Alert, Box, Button, Divider, MenuItem, Stack, TextField, Typography,
} from "@mui/material";
import AddCircleOutlinedIcon from "@mui/icons-material/AddCircleOutlined";

import { creerCommande, creerOrganisme, listerOrganismes } from "../../api/commandesApi";
import { useNotifier } from "../common/Notifier";
import { useLangue } from "../../i18n/LangueProvider";
import { LIBELLES_NATURE_COMMANDE } from "../../constants/roles";

/**
 * Contenu du formulaire de création de commande, pensé pour être affiché
 * dans une modale (CommandesListPage) mais réutilisable ailleurs.
 *
 * Props :
 * - onSuccess(commande) : appelé après création réussie
 * - onCancel() : appelé quand l'utilisateur annule / ferme
 */
export default function NouvelleCommandeForm({ onSuccess, onCancel }) {
  const { afficherSucces } = useNotifier();
  const { t } = useLangue();

  const TYPES_DOCUMENT = useMemo(() => [
    { value: "JOURNAL_OFFICIEL", label: t("commandes.form.typesDocument.JOURNAL_OFFICIEL") },
    { value: "BULLETIN_ANNONCES", label: t("commandes.form.typesDocument.BULLETIN_ANNONCES") },
    { value: "FORMULAIRE_ADMINISTRATIF", label: t("commandes.form.typesDocument.FORMULAIRE_ADMINISTRATIF") },
    { value: "CACHET_ADMINISTRATIF", label: t("commandes.form.typesDocument.CACHET_ADMINISTRATIF") },
    { value: "DOCUMENT_FIDUCIAIRE", label: t("commandes.form.typesDocument.DOCUMENT_FIDUCIAIRE") },
    { value: "AUTRE", label: t("commandes.form.typesDocument.AUTRE") },
  ], [t]);

  const TYPES_ORGANISME = useMemo(() => [
    { value: "MINISTERE", label: t("typesOrganisme.MINISTERE") },
    { value: "COLLECTIVITE", label: t("typesOrganisme.COLLECTIVITE") },
    { value: "ETABLISSEMENT_PUBLIC", label: t("typesOrganisme.ETABLISSEMENT_PUBLIC") },
    { value: "PARTICULIER", label: t("typesOrganisme.PARTICULIER") },
  ], [t]);
  const [organismes, setOrganismes] = useState([]);
  const [organismeId, setOrganismeId] = useState("");
  const [nouvelOrganisme, setNouvelOrganisme] = useState({
    nom: "", type: "MINISTERE", adresse: "", nif_stat: "", telephone: "", email: "", contact_principal: "",
  });
  const [afficherNouvelOrganisme, setAfficherNouvelOrganisme] = useState(false);

  const [nature, setNature] = useState("STANDARDISEE");
  const [typeDocument, setTypeDocument] = useState("AUTRE");
  const [quantite, setQuantite] = useState(1);
  const [atelier, setAtelier] = useState("SPA");
  const [delaiContractuel, setDelaiContractuel] = useState("");
  const [livraisonSouhaitee, setLivraisonSouhaitee] = useState("");

  const [erreur, setErreur] = useState("");
  const [enCours, setEnCours] = useState(false);

  useEffect(() => {
    listerOrganismes()
      .then((d) => setOrganismes(Array.isArray(d) ? d : d.results || []))
      .catch(() => setErreur(t("commandes.form.erreurOrganismes")));
  }, []);

  const gererCreationOrganisme = async () => {
    if (!nouvelOrganisme.nom.trim()) return;
    try {
      const organisme = await creerOrganisme(nouvelOrganisme);
      setOrganismes((liste) => [...liste, organisme]);
      setOrganismeId(organisme.id);
      setAfficherNouvelOrganisme(false);
      setNouvelOrganisme({
        nom: "", type: "MINISTERE", adresse: "", nif_stat: "", telephone: "", email: "", contact_principal: "",
      });
      afficherSucces(t("commandes.form.succesOrganisme", { nom: organisme.nom }));
    } catch {
      setErreur(t("commandes.form.erreurOrganisme"));
    }
  };

  const gererSoumission = async (evenement) => {
    evenement.preventDefault();
    setErreur("");

    if (!organismeId) {
      setErreur(t("commandes.form.erreurSelectionOrganisme"));
      return;
    }

    setEnCours(true);
    try {
      const commande = await creerCommande({
        organisme: organismeId,
        nature,
        type_document: typeDocument,
        quantite: Number(quantite),
        atelier,
        delai_contractuel: delaiContractuel || null,
        // Champ prévu par le modèle et le serializer mais jamais saisi
        // depuis l'interface : la date souhaitée par le client reste libre
        // (contrairement au délai contractuel, RG19).
        date_livraison_souhaitee: livraisonSouhaitee || null,
      });
      onSuccess?.(commande);
    } catch (err) {
      const donnees = err.response?.data;
      if (donnees) {
        const premierMessage = Object.values(donnees)[0];
        setErreur(Array.isArray(premierMessage) ? premierMessage[0] : String(premierMessage));
      } else {
        setErreur(t("commandes.form.erreurCreation"));
      }
    } finally {
      setEnCours(false);
    }
  };

  return (
    <Box component="form" onSubmit={gererSoumission} noValidate>
      {erreur && <Alert severity="error" sx={{ mb: 2 }}>{erreur}</Alert>}

      <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
        {t("commandes.form.client")}
      </Typography>
      <TextField
        select
        label={t("commandes.form.organismeClient")}
        fullWidth
        margin="dense"
        value={organismeId}
        onChange={(e) => setOrganismeId(e.target.value)}
        required
      >
        {organismes.map((org) => (
          <MenuItem key={org.id} value={org.id}>
            {org.nom}
          </MenuItem>
        ))}
      </TextField>

      <Button
        size="small"
        onClick={() => setAfficherNouvelOrganisme((v) => !v)}
        startIcon={<AddCircleOutlinedIcon fontSize="small" />}
        sx={{ mb: 1, mt: 0.5 }}
      >
        {afficherNouvelOrganisme ? t("commandes.form.annuler") : t("commandes.form.creerNouvelOrganisme")}
      </Button>

      {afficherNouvelOrganisme && (
        <Box
          sx={{
            display: "flex", flexWrap: "wrap", gap: 1, mb: 2, p: 1.5, alignItems: "flex-start",
            bgcolor: "action.hover", borderRadius: 1.5,
          }}
        >
          <TextField
            label={t("commandes.form.nomOrganisme")}
            size="small"
            sx={{ flex: "1 1 200px" }}
            value={nouvelOrganisme.nom}
            onChange={(e) => setNouvelOrganisme((v) => ({ ...v, nom: e.target.value }))}
          />
          <TextField
            select
            label={t("commandes.form.type")}
            size="small"
            value={nouvelOrganisme.type}
            onChange={(e) => setNouvelOrganisme((v) => ({ ...v, type: e.target.value }))}
            sx={{ minWidth: 180 }}
          >
            {TYPES_ORGANISME.map((t) => (
              <MenuItem key={t.value} value={t.value}>
                {t.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label={t("commandes.form.adresse")}
            size="small"
            sx={{ flex: "1 1 200px" }}
            value={nouvelOrganisme.adresse}
            onChange={(e) => setNouvelOrganisme((v) => ({ ...v, adresse: e.target.value }))}
          />
          <TextField
            label={t("commandes.form.nifStat")}
            size="small"
            sx={{ flex: "1 1 140px" }}
            value={nouvelOrganisme.nif_stat}
            onChange={(e) => setNouvelOrganisme((v) => ({ ...v, nif_stat: e.target.value }))}
          />
          <TextField
            label={t("commandes.form.telephone")}
            size="small"
            sx={{ flex: "1 1 140px" }}
            value={nouvelOrganisme.telephone}
            onChange={(e) => setNouvelOrganisme((v) => ({ ...v, telephone: e.target.value }))}
          />
          <TextField
            label={t("commandes.form.email")}
            size="small"
            type="email"
            sx={{ flex: "1 1 180px" }}
            value={nouvelOrganisme.email}
            onChange={(e) => setNouvelOrganisme((v) => ({ ...v, email: e.target.value }))}
          />
          <TextField
            label={t("commandes.form.contactPrincipal")}
            size="small"
            sx={{ flex: "1 1 180px" }}
            value={nouvelOrganisme.contact_principal}
            onChange={(e) => setNouvelOrganisme((v) => ({ ...v, contact_principal: e.target.value }))}
          />
          <Button variant="outlined" onClick={gererCreationOrganisme} sx={{ whiteSpace: "nowrap" }}>
            {t("commandes.form.ajouter")}
          </Button>
        </Box>
      )}

      <Divider sx={{ my: 2 }} />

      <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700, letterSpacing: 0.5 }}>
        {t("commandes.form.detailsCommande")}
      </Typography>

      <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
        <TextField
          select
          label={t("commandes.form.natureCommande")}
          fullWidth
          margin="dense"
          value={nature}
          onChange={(e) => setNature(e.target.value)}
          helperText={t("commandes.form.helperNature")}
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
          fullWidth
          margin="dense"
          value={typeDocument}
          onChange={(e) => setTypeDocument(e.target.value)}
        >
          {TYPES_DOCUMENT.map((t) => (
            <MenuItem key={t.value} value={t.value}>
              {t.label}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
        <TextField
          label={t("commandes.form.quantite")}
          type="number"
          fullWidth
          margin="dense"
          value={quantite}
          onChange={(e) => setQuantite(e.target.value)}
          slotProps={{ htmlInput: { min: 1 } }}
        />

        <TextField
          select
          label={t("commandes.form.atelierPrevisionnel")}
          fullWidth
          margin="dense"
          value={atelier}
          onChange={(e) => setAtelier(e.target.value)}
        >
          {["SPA", "SPB"].map((code) => (
            <MenuItem key={code} value={code}>
              {code} — {t(`commandes.form.ateliers.${code}`)}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      <TextField
        label={t("commandes.form.delaiContractuel")}
        type="date"
        fullWidth
        margin="dense"
        value={delaiContractuel}
        onChange={(e) => setDelaiContractuel(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }}
        helperText={t("commandes.form.helperDelai")}
      />

      <TextField
        label={t("commandes.form.livraisonSouhaitee")}
        type="date"
        fullWidth
        margin="dense"
        value={livraisonSouhaitee}
        onChange={(e) => setLivraisonSouhaitee(e.target.value)}
        slotProps={{ inputLabel: { shrink: true } }}
        helperText={t("commandes.form.helperLivraison")}
      />

      <Stack direction="row" spacing={1.5} justifyContent="flex-end" sx={{ mt: 3 }}>
        <Button onClick={onCancel} disabled={enCours} color="inherit">
          {t("commandes.form.annuler")}
        </Button>
        <Button type="submit" variant="contained" disabled={enCours}>
          {enCours ? t("commandes.form.creationEnCours") : t("commandes.form.creerCommande")}
        </Button>
      </Stack>
    </Box>
  );
}
