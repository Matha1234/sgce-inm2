import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert, Autocomplete, Box, Button, MenuItem, Paper, Stack, TextField, Typography,
} from "@mui/material";
import AddCircleOutlinedIcon from "@mui/icons-material/AddCircleOutlined";

import {
  creerCommande, creerClient, creerOrganisme, listerClients, listerOrganismes,
  suggererClientsParNom, suggererOrganismesParNom,
} from "../../api/commandesApi";
import { useNotifier } from "../common/Notifier";
import { useLangue } from "../../i18n/LangueProvider";
import { erreursParChamp, messageErreurApi } from "../../utils/erreursApi";

// Cache module, volontairement hors du composant : la modale se demonte a
// chaque fermeture, un state React serait donc vide a chaque ouverture —
// c'est ce qui rendait les listes deroulantes « lentes » (deux allers-retours
// Oracle a chaque clic sur « Nouvelle commande »). Avec ce cache, la liste
// affichée vient de la memoire : selection directe, sans spinner. Une
// revalidation silencieue en arriere-plan maintient les donnees fraiches
// (stale-while-revalidate), et les clients de CHAQUE organisme sont
// precharges des l'ouverture pour que le niveau 2 soit aussi instantane.
const CACHE_ORGANISMES = { liste: null };
const CACHE_CLIENTS = new Map(); // organismeId -> tableau de clients

/** Titre de section numerote : reperer d'un coup d'oeil l'ordre organisme →
 *  client → details de la commande dans la modale. */
function SectionTitre({ numero, titre, aide }) {
  return (
    <Stack direction="row" spacing={1.25} sx={{ mb: 1.5, alignItems: "flex-start" }}>
      <Box
        sx={{
          width: 22, height: 22, borderRadius: "50%", flexShrink: 0, mt: 0.25,
          bgcolor: "primary.main", color: "primary.contrastText",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 13, fontWeight: 700,
        }}
      >
        {numero}
      </Box>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="subtitle2" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
          {titre}
        </Typography>
        {aide && (
          <Typography variant="caption" color="text.secondary">{aide}</Typography>
        )}
      </Box>
    </Stack>
  );
}

/** Champ « libellé sus, valeur sous » des fiches récapitulatives : grille
 *  ordonnée au lieu d'un texte qui s'enroule n'importe comment. */
function InfoChamp({ libelle, valeur }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant="caption" color="text.secondary" sx={{ display: "block", fontWeight: 600, lineHeight: 1.2 }}>
        {libelle}
      </Typography>
      <Typography variant="body2" sx={{ lineHeight: 1.35 }}>
        {valeur || "—"}
      </Typography>
    </Box>
  );
}

/**
 * Contenu du formulaire de création de commande, pensé pour être affiché
 * dans une modale (CommandesListPage) mais réutilisable ailleurs.
 *
 * Les deux niveaux (organisme puis client) sont des Autocomplete : on peut
 * selectionner dans la liste deroulante OU taper le nom directement, la
 * recherche porte sur nom / NIF-STAT / telephone / email / contact.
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
  const [organismes, setOrganismes] = useState(() => CACHE_ORGANISMES.liste || []);
  const [organismeId, setOrganismeId] = useState("");
  const [nouvelOrganisme, setNouvelOrganisme] = useState({
    nom: "", type: "MINISTERE", adresse: "", nif_stat: "", telephone: "", email: "", contact_principal: "",
  });
  const [afficherNouvelOrganisme, setAfficherNouvelOrganisme] = useState(false);
  // Module 10 : signalement d'une correspondance NIF/STAT avant creation,
  // et protection contre la double soumission du bouton « Ajouter ».
  const [correspondanceNif, setCorrespondanceNif] = useState(null);
  const [enCoursOrganisme, setEnCoursOrganisme] = useState(false);
  // Module 11 (§9) : fiche synthetique de l'organisme retenu — l'agent doit
  // savoir pour qui il commande. La recherche dans la liste deroulante est
  // portee par l'Autocomplete (selection ET frappe du nom directement).
  // §7 : propositions basees sur le nom, signalees sans jamais bloquer.
  const [suggestionsNom, setSuggestionsNom] = useState([]);

  // Module 12 : deuxieme niveau — le client rattache a l'organisme selectionne.
  // Liste chargee depuis le backend par ?organisme=<id> reel (spec §4), jamais
  // un filtre frontend seul ; changement d'organisme reinitialise le client.
  const [clients, setClients] = useState([]);
  const [clientId, setClientId] = useState("");
  const [afficherNouveauClient, setAfficherNouveauClient] = useState(false);
  const [nouveauClient, setNouveauClient] = useState({
    nom: "", nif_stat: "", adresse: "", telephone: "", email: "", contact_responsable: "",
  });
  const [correspondanceClientNif, setCorrespondanceClientNif] = useState(null);
  const [suggestionsClientNom, setSuggestionsClientNom] = useState([]);
  const [enCoursClient, setEnCoursClient] = useState(false);

  const [nature, setNature] = useState("STANDARDISEE");
  const [typeDocument, setTypeDocument] = useState("AUTRE");
  const [quantite, setQuantite] = useState(1);
  const [atelier, setAtelier] = useState("SPA");
  const [delaiContractuel, setDelaiContractuel] = useState("");
  const [livraisonSouhaitee, setLivraisonSouhaitee] = useState("");

  const [erreur, setErreur] = useState("");
  const [erreursChamps, setErreursChamps] = useState({});
  const [enCours, setEnCours] = useState(false);
  const verrouCreationOrganisme = useRef(false);
  const verrouCreationClient = useRef(false);
  const verrouCreationCommande = useRef(false);
  const refOrganisme = useRef(null);
  const refQuantite = useRef(null);
  const refErreur = useRef(null);
  // Les listes proviennent du cache module : jamais d'état « chargement »
  // visible, le rendu est direct. Le reseau ne sert qu'a rafraichir
  // silencieusement l'arriere-plan (stale-while-revalidate).

  useEffect(() => {
    let actif = true;
    const listeCache = CACHE_ORGANISMES.liste;
    // Le rendu initial vient deja du cache ; cette requete ne fait que le
    // revalider en arriere-plan, sans spinner ni blocage de la selection.
    listerOrganismes()
      .then((d) => {
        const liste = Array.isArray(d) ? d : d.results || [];
        CACHE_ORGANISMES.liste = liste;
        if (!actif) return;
        setOrganismes((courant) => (
          courant.length === liste.length ? courant : liste
        ));
        // Préchargement silencieux : le second niveau reste immédiat même
        // lorsque l'organisme n'a jamais été ouvert pendant cette session.
        liste.forEach((org) => {
          if (CACHE_CLIENTS.has(org.id)) return;
          listerClients({ organisme: org.id })
            .then((dc) => CACHE_CLIENTS.set(
              org.id, Array.isArray(dc) ? dc : dc?.results || []
            ))
            .catch(() => {});
        });
      })
      .catch(() => {
        if (actif && !listeCache) setErreur(t("commandes.form.erreurOrganismes"));
      });
    return () => { actif = false; };
  }, [t]);

  // Module 12 (§4) : des que l'organisme change, on reinitialise completement le
  // niveau client (choix, recherche, formulaires d'ajout) puis on recharge depuis
  // le backend la liste des clients de ce seul organisme. Ainsi aucun client d'un
  // ancien organisme ne peut rester selectionne par erreur.
  const changerOrganisme = (id) => {
    setOrganismeId(id);
    setClientId("");
    setAfficherNouveauClient(false);
    setNouveauClient({ nom: "", nif_stat: "", adresse: "", telephone: "", email: "", contact_responsable: "" });
    setCorrespondanceClientNif(null);
    setSuggestionsClientNom([]);
    setClients(id ? CACHE_CLIENTS.get(id) || [] : []);
    setErreur("");
    setErreursChamps((courant) => {
      const suivant = { ...courant };
      delete suivant.organisme;
      return suivant;
    });
  };

  useEffect(() => {
    if (!organismeId || CACHE_CLIENTS.has(organismeId)) return undefined;
    let actif = true;
    // Cache absent : chargement en arriere-plan, jamais de spinner bloquant.
    listerClients({ organisme: organismeId })
      .then((d) => {
        const liste = Array.isArray(d) ? d : d.results || [];
        CACHE_CLIENTS.set(organismeId, liste);
        if (actif) setClients(liste);
      })
      .catch(() => { if (actif) setClients([]); });
    return () => { actif = false; };
  }, [organismeId]);

  const verifierCorrespondanceNif = async () => {
    const valeur = nouvelOrganisme.nif_stat.trim();
    if (!valeur) {
      setCorrespondanceNif(null);
      return;
    }
    try {
      // Recherche backend normalisee : trouve aussi les clients enregistres
      // avant la normalisation. Le frontend ne fait que signaler ; la
      // veritable protection contre les doublons reste cote serveur (§3.2).
      const d = await listerOrganismes({ nif_stat: valeur });
      const liste = Array.isArray(d) ? d : d.results || [];
      setCorrespondanceNif(liste.length > 0 ? liste[0] : null);
    } catch {
      setCorrespondanceNif(null);
    }
  };

  const verifierNomSimilaire = async () => {
    const valeur = nouvelOrganisme.nom.trim();
    if (!valeur) {
      setSuggestionsNom([]);
      return;
    }
    try {
      const d = await suggererOrganismesParNom(valeur);
      const liste = Array.isArray(d) ? d : d.results || [];
      setSuggestionsNom(liste.slice(0, 3));
    } catch {
      setSuggestionsNom([]);
    }
  };

  const gererCreationOrganisme = async () => {
    if (verrouCreationOrganisme.current) return;
    if (!nouvelOrganisme.nom.trim()) return;
    verrouCreationOrganisme.current = true;
    setEnCoursOrganisme(true);
    try {
      const organisme = await creerOrganisme(nouvelOrganisme);
      setOrganismes((liste) => {
        const maj = [...liste, organisme];
        CACHE_ORGANISMES.liste = maj;
        return maj;
      });
      CACHE_CLIENTS.set(organisme.id, []);
      changerOrganisme(organisme.id);
      setAfficherNouvelOrganisme(false);
      setCorrespondanceNif(null);
      setSuggestionsNom([]);
      setNouvelOrganisme({
        nom: "", type: "MINISTERE", adresse: "", nif_stat: "", telephone: "", email: "", contact_principal: "",
      });
      afficherSucces(t("commandes.form.succesOrganisme", { nom: organisme.nom }));
    } catch (err) {
      // Afficher la raison reelle renvoyee par le backend (doublon NIF/STAT
      // normalise, champ trop long...) plutot qu'un message generique.
      const messages = err.response?.data?.nif_stat || err.response?.data?.nom;
      setErreur(
        Array.isArray(messages) && messages[0]
          ? messages[0]
          : t("commandes.form.erreurOrganisme")
      );
      verifierCorrespondanceNif();
    } finally {
      verrouCreationOrganisme.current = false;
      setEnCoursOrganisme(false);
    }
  };

  // ---- Filtrage commun des deux listes deroulantes (organisme, puis client)
  // La recherche tape sur les champs identifiants, comme le faisait le champ
  // de recherche separe : l'Autocomplete remplace select + champ de recherche.
  const filtrerMultiplesChamps = (options, { inputValue }) => {
    const q = inputValue.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) =>
      [o.nom, o.nif_stat, o.telephone, o.email, o.contact_principal, o.contact_responsable]
        .filter(Boolean)
        .some((champ) => String(champ).toLowerCase().includes(q))
    );
  };

  const organismeSelectionne = useMemo(
    () => organismes.find((org) => String(org.id) === String(organismeId)) || null,
    [organismes, organismeId]
  );

  // Niveau 2 : la liste `clients` ne contient DEJA que les clients de
  // l'organisme courant (chargee cote backend, spec §4) ; l'Autocomplete
  // n'affine que l'affichage de cette liste scopée.
  const clientSelectionne = useMemo(
    () => clients.find((c) => String(c.id) === String(clientId)) || null,
    [clients, clientId]
  );

  const verifierCorrespondanceClientNif = async () => {
    const valeur = nouveauClient.nif_stat.trim();
    if (!valeur || !organismeId) {
      setCorrespondanceClientNif(null);
      return;
    }
    try {
      // Recherche normalisee ET scopee a l'organisme : un NIF identique dans un
      // autre organisme n'est pas un doublon (spec §6).
      const d = await listerClients({ nif_stat: valeur, organisme: organismeId });
      const liste = Array.isArray(d) ? d : d.results || [];
      setCorrespondanceClientNif(liste.length > 0 ? liste[0] : null);
    } catch {
      setCorrespondanceClientNif(null);
    }
  };

  const verifierNomClientSimilaire = async () => {
    const valeur = nouveauClient.nom.trim();
    if (!valeur || !organismeId) {
      setSuggestionsClientNom([]);
      return;
    }
    try {
      const d = await suggererClientsParNom(valeur, organismeId);
      const liste = Array.isArray(d) ? d : d.results || [];
      setSuggestionsClientNom(liste.slice(0, 3));
    } catch {
      setSuggestionsClientNom([]);
    }
  };

  const gererCreationClient = async () => {
    if (verrouCreationClient.current) return;
    if (!nouveauClient.nom.trim() || !organismeId) return;
    verrouCreationClient.current = true;
    setEnCoursClient(true);
    try {
      // Le rattachement est porte par l'organisme deja selectionne : l'agent ne
      // le re-selectionne pas (spec §5). Le backend verifie organisme + appartenance.
      const client = await creerClient({ ...nouveauClient, organisme: organismeId });
      setClients((liste) => {
        const maj = [...liste, client];
        CACHE_CLIENTS.set(organismeId, maj);
        return maj;
      });
      setClientId(client.id);
      setAfficherNouveauClient(false);
      setCorrespondanceClientNif(null);
      setSuggestionsClientNom([]);
      setNouveauClient({ nom: "", nif_stat: "", adresse: "", telephone: "", email: "", contact_responsable: "" });
      afficherSucces(t("commandes.form.succesClient", { nom: client.nom }));
    } catch (err) {
      const messages = err.response?.data?.nif_stat || err.response?.data?.nom;
      setErreur(
        Array.isArray(messages) && messages[0]
          ? messages[0]
          : t("commandes.form.erreurClient")
      );
      verifierCorrespondanceClientNif();
    } finally {
      verrouCreationClient.current = false;
      setEnCoursClient(false);
    }
  };

  const gererSoumission = async (evenement) => {
    evenement.preventDefault();
    if (verrouCreationCommande.current) return;
    setErreur("");
    const champs = {};
    const nombreQuantite = Number(quantite);
    if (!organismeId) champs.organisme = t("commandes.form.erreurSelectionOrganisme");
    if (!Number.isInteger(nombreQuantite) || nombreQuantite < 1) {
      champs.quantite = t("commandes.form.erreurQuantite");
    }
    setErreursChamps(champs);
    if (Object.keys(champs).length > 0) {
      setErreur(Object.values(champs)[0]);
      requestAnimationFrame(() => {
        if (champs.organisme) refOrganisme.current?.focus();
        else if (champs.quantite) refQuantite.current?.focus();
        else refErreur.current?.focus();
      });
      return;
    }

    verrouCreationCommande.current = true;
    setEnCours(true);
    try {
      const commande = await creerCommande({
        organisme: organismeId,
        // Module 12 : client eventuellement precise au sein de l'organisme.
        // Null si l'agent ne choisit pas de niveau client : la commande reste
        // valable (contrat des Modules 5 a 11 preserve).
        client: clientId || null,
        nature,
        type_document: typeDocument,
        quantite: nombreQuantite,
        atelier,
        delai_contractuel: delaiContractuel || null,
        // Date préférée du client : libre et distincte du délai contractuel
        // obligatoire pour les organismes non particuliers (RG19).
        date_livraison_souhaitee: livraisonSouhaitee || null,
      });
      onSuccess?.(commande);
    } catch (err) {
      const champs = erreursParChamp(err, t);
      setErreursChamps(champs);
      setErreur(champs._global || messageErreurApi(err, t, {
        repli: t("commandes.form.erreurCreation"),
        inclurePremierChamp: true,
      }));
      requestAnimationFrame(() => {
        if (champs.organisme) refOrganisme.current?.focus();
        else if (champs.quantite) refQuantite.current?.focus();
        else refErreur.current?.focus();
      });
    } finally {
      verrouCreationCommande.current = false;
      setEnCours(false);
    }
  };

  return (
    <Box component="form" onSubmit={gererSoumission} noValidate>
      {erreur && (
        <Alert
          id="nouvelle-commande-erreur"
          ref={refErreur}
          tabIndex={-1}
          severity="error"
          sx={{ mb: 2 }}
        >
          {erreur}
        </Alert>
      )}

      {/* ═══ Niveau 1 : organisme client — selection OU frappe du nom ═══ */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2 }}>
        <SectionTitre numero={1} titre={t("commandes.form.organismeClient")} />
        <Autocomplete
          options={organismes}
          value={organismeSelectionne}
          onChange={(_, option) => changerOrganisme(option ? option.id : "")}
          getOptionLabel={(org) => org.nom}
          isOptionEqualToValue={(org, val) => org.id === val?.id}
          filterOptions={filtrerMultiplesChamps}
          noOptionsText={t("commandes.form.aucunOrganismeTrouve")}
          clearOnBlur
          blurOnSelect
          renderOption={(props, org) => (
            <Box
              component="li"
              {...props}
              key={org.id}
              sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", py: 0.75 }}
            >
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{org.nom}</Typography>
              <Typography variant="caption" color="text.secondary">
                {t(`typesOrganisme.${org.type}`)}
                {org.nif_stat ? ` · ${org.nif_stat}` : ""}
              </Typography>
            </Box>
          )}
          renderInput={(params) => (
            <TextField
              {...params}
              label={t("commandes.form.libelleOrganisme")}
              size="small"
              margin="dense"
              required
              inputRef={refOrganisme}
              error={Boolean(erreursChamps.organisme)}
              helperText={erreursChamps.organisme}
              slotProps={{
                ...params.slotProps,
                htmlInput: {
                  ...params.slotProps?.htmlInput,
                  "aria-required": true,
                  "aria-invalid": Boolean(erreursChamps.organisme),
                  "aria-describedby": erreursChamps.organisme ? "nouvelle-commande-erreur" : undefined,
                },
              }}
            />
          )}
        />

      {/* Module 11 (§9) : les informations de l'organisme retenu sont affichees
          clairement, pour eviter de commander pour un doublon ou un homonyme. */}
      {organismeSelectionne && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 1, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 1.5 }}>
          <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700 }}>
            {t("commandes.form.infosOrganisme")}
          </Typography>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr 1fr", md: "1fr 1fr 1fr" },
              gap: 1.25,
              mt: 0.75,
            }}
          >
            <InfoChamp libelle={t("organismes.colonnes.nom")} valeur={organismeSelectionne.nom} />
            <InfoChamp libelle={t("commandes.form.type")} valeur={t(`typesOrganisme.${organismeSelectionne.type}`) || organismeSelectionne.type_display} />
            <InfoChamp libelle={t("organismes.colonnes.nifStat")} valeur={organismeSelectionne.nif_stat} />
            <InfoChamp libelle={t("organismes.colonnes.telephone")} valeur={organismeSelectionne.telephone} />
            <InfoChamp libelle={t("organismes.colonnes.email")} valeur={organismeSelectionne.email} />
            <InfoChamp libelle={t("organismes.colonnes.contact")} valeur={organismeSelectionne.contact_principal} />
          </Box>
        </Paper>
      )}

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
            mt: 1, p: 1.5, bgcolor: "action.hover", borderRadius: 1.5,
            border: 1, borderColor: "divider",
          }}
        >
          <Typography variant="overline" sx={{ fontWeight: 700, color: "text.secondary" }}>
            {t("commandes.form.creerNouvelOrganisme")}
          </Typography>
          {/* Grille 2 colonnes : les champs sont regroupes par affinite
              (identite / coordonnees) au lieu de s'empiler en flex-wrap. */}
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
              gap: 1.25,
              mt: 0.5,
            }}
          >
            <TextField
              label={t("commandes.form.nomOrganisme")}
              size="small"
              required
              value={nouvelOrganisme.nom}
              onChange={(e) => setNouvelOrganisme((v) => ({ ...v, nom: e.target.value }))}
              onBlur={verifierNomSimilaire}
            />
            <TextField
              select
              label={t("commandes.form.type")}
              size="small"
              value={nouvelOrganisme.type}
              onChange={(e) => setNouvelOrganisme((v) => ({ ...v, type: e.target.value }))}
            >
              {TYPES_ORGANISME.map((option) => (
                <MenuItem key={option.value} value={option.value}>
                  {option.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label={t("commandes.form.nifStat")}
              size="small"
              value={nouvelOrganisme.nif_stat}
              onChange={(e) => setNouvelOrganisme((v) => ({ ...v, nif_stat: e.target.value }))}
              onBlur={verifierCorrespondanceNif}
              helperText={t("organismes.helperNifStat")}
            />
            <TextField
              label={t("commandes.form.telephone")}
              size="small"
              value={nouvelOrganisme.telephone}
              onChange={(e) => setNouvelOrganisme((v) => ({ ...v, telephone: e.target.value }))}
            />
            <TextField
              label={t("commandes.form.email")}
              size="small"
              type="email"
              value={nouvelOrganisme.email}
              onChange={(e) => setNouvelOrganisme((v) => ({ ...v, email: e.target.value }))}
            />
            <TextField
              label={t("commandes.form.contactPrincipal")}
              size="small"
              value={nouvelOrganisme.contact_principal}
              onChange={(e) => setNouvelOrganisme((v) => ({ ...v, contact_principal: e.target.value }))}
            />
            <TextField
              label={t("commandes.form.adresse")}
              size="small"
              sx={{ gridColumn: { sm: "1 / -1" } }}
              value={nouvelOrganisme.adresse}
              onChange={(e) => setNouvelOrganisme((v) => ({ ...v, adresse: e.target.value }))}
            />
          </Box>

          {correspondanceNif && (
            <Alert
              severity="warning"
              sx={{ mt: 1.25 }}
              action={
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => {
                    // La correspondance est suffisante pour proposer, jamais
                    // pour forcer : l'agent garde la main (ressemblance de
                    // nom != preuve d'identite, §6).
                    changerOrganisme(correspondanceNif.id);
                    setAfficherNouvelOrganisme(false);
                    setCorrespondanceNif(null);
                  }}
                >
                  {t("organismes.selectionnerClient")}
                </Button>
              }
            >
              {t("organismes.correspondanceNif", { nom: correspondanceNif.nom })}
            </Alert>
          )}

          {/* §7 : un nom semblable est une verification proposee, pas un refus
              ni une fusion — l'agent peut neanmoins reprendre le client. */}
          {suggestionsNom.length > 0 && (
            <Alert
              severity="info"
              sx={{ mt: 1.25 }}
              action={
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => {
                    changerOrganisme(suggestionsNom[0].id);
                    setAfficherNouvelOrganisme(false);
                    setSuggestionsNom([]);
                  }}
                >
                  {t("organismes.selectionnerClient")}
                </Button>
              }
            >
              {t("organismes.nomProche", {
                noms: suggestionsNom.map((o) => `« ${o.nom} »`).join(", "),
              })}
            </Alert>
          )}

          <Stack direction="row" spacing={1} sx={{ mt: 1.5, justifyContent: "flex-end" }}>
            <Button
              variant="contained"
              size="small"
              onClick={gererCreationOrganisme}
              disabled={enCoursOrganisme}
            >
              {enCoursOrganisme ? t("commun.enregistrement") : t("commandes.form.ajouter")}
            </Button>
          </Stack>
        </Box>
      )}
      </Paper>

      {/* ═══ Niveau 2 : client de l'organisme — selection OU frappe du nom ═══ */}
      <Paper variant="outlined" sx={{ p: 2, mb: 2, borderRadius: 2 }}>
        <SectionTitre
          numero={2}
          titre={t("commandes.form.sectionClient")}
          aide={!organismeId ? t("commandes.form.clientOrganismeRequis") : undefined}
        />
        <Autocomplete
          options={clients}
          value={clientSelectionne}
          onChange={(_, option) => setClientId(option ? option.id : "")}
          getOptionLabel={(c) => c.nom}
          isOptionEqualToValue={(c, val) => c.id === val?.id}
          filterOptions={filtrerMultiplesChamps}
          noOptionsText={
            !organismeId
              ? t("commandes.form.clientOrganismeRequis")
              : t("commandes.form.aucunClientTrouve")
          }
          clearOnBlur
          disabled={!organismeId}
          blurOnSelect
          renderOption={(props, c) => (
            <Box
              component="li"
              {...props}
              key={c.id}
              sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start", py: 0.75 }}
            >
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{c.nom}</Typography>
              <Typography variant="caption" color="text.secondary">
                {c.nif_stat || c.contact_responsable || c.telephone || "—"}
              </Typography>
            </Box>
          )}
          renderInput={(params) => (
            <TextField
              {...params}
              label={t("commandes.form.libelleClient")}
              size="small"
              margin="dense"
              helperText={organismeId && clients.length === 0 ? t("clients.aucunPourOrganisme") : undefined}
            />
          )}
        />

      {/* Fiche du client retenu, avec son organisme de rattachement bien visible
          (§7.2) : l'agent doit voir pour quel client precis il commande. */}
      {clientSelectionne && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 1, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 1.5 }}>
          <Typography variant="overline" color="text.secondary" sx={{ fontWeight: 700 }}>
            {t("commandes.form.infosClient")}
          </Typography>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr 1fr", md: "1fr 1fr 1fr" },
              gap: 1.25,
              mt: 0.75,
            }}
          >
            <InfoChamp libelle={t("commandes.form.nomClient")} valeur={clientSelectionne.nom} />
            <InfoChamp libelle={t("commandes.form.organismeClient")} valeur={clientSelectionne.organisme_nom} />
            <InfoChamp libelle={t("organismes.colonnes.nifStat")} valeur={clientSelectionne.nif_stat} />
            <InfoChamp libelle={t("organismes.colonnes.telephone")} valeur={clientSelectionne.telephone} />
            <InfoChamp libelle={t("organismes.colonnes.email")} valeur={clientSelectionne.email} />
            <InfoChamp libelle={t("commandes.form.contactResponsable")} valeur={clientSelectionne.contact_responsable} />
          </Box>
        </Paper>
      )}

      {organismeId && (
        <Button
          size="small"
          onClick={() => setAfficherNouveauClient((v) => !v)}
          startIcon={<AddCircleOutlinedIcon fontSize="small" />}
          sx={{ mb: 1, mt: 0.5 }}
        >
          {afficherNouveauClient ? t("commandes.form.annuler") : t("commandes.form.ajouterNouveauClient")}
        </Button>
      )}

      {afficherNouveauClient && organismeId && (
        <Box
          sx={{
            mt: 1, p: 1.5, bgcolor: "action.hover", borderRadius: 1.5,
            border: 1, borderColor: "divider",
          }}
        >
          <Typography variant="overline" sx={{ fontWeight: 700, color: "text.secondary" }}>
            {t("commandes.form.ajouterNouveauClient")}
          </Typography>
          {/* Rattachement affiche, non re-saisissable : l'organisme est celui
              deja choisi ci-dessus (spec §5). */}
          <Alert severity="info" sx={{ py: 0.5, mt: 0.5, mb: 1.25 }}>
            {t("commandes.form.organismeClient")} : {organismeSelectionne?.nom}
          </Alert>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" },
              gap: 1.25,
            }}
          >
            <TextField
              label={t("commandes.form.nomClient")}
              size="small"
              required
              value={nouveauClient.nom}
              onChange={(e) => setNouveauClient((v) => ({ ...v, nom: e.target.value }))}
              onBlur={verifierNomClientSimilaire}
            />
            <TextField
              label={t("commandes.form.nifStat")}
              size="small"
              value={nouveauClient.nif_stat}
              onChange={(e) => setNouveauClient((v) => ({ ...v, nif_stat: e.target.value }))}
              onBlur={verifierCorrespondanceClientNif}
              helperText={t("commandes.form.helperNifStatClient")}
            />
            <TextField
              label={t("commandes.form.telephone")}
              size="small"
              value={nouveauClient.telephone}
              onChange={(e) => setNouveauClient((v) => ({ ...v, telephone: e.target.value }))}
            />
            <TextField
              label={t("commandes.form.email")}
              size="small"
              type="email"
              value={nouveauClient.email}
              onChange={(e) => setNouveauClient((v) => ({ ...v, email: e.target.value }))}
            />
            <TextField
              label={t("commandes.form.contactResponsable")}
              size="small"
              value={nouveauClient.contact_responsable}
              onChange={(e) => setNouveauClient((v) => ({ ...v, contact_responsable: e.target.value }))}
            />
            <TextField
              label={t("commandes.form.adresse")}
              size="small"
              sx={{ gridColumn: { sm: "1 / -1" } }}
              value={nouveauClient.adresse}
              onChange={(e) => setNouveauClient((v) => ({ ...v, adresse: e.target.value }))}
            />
          </Box>

          {correspondanceClientNif && (
            <Alert
              severity="warning"
              sx={{ mt: 1.25 }}
              action={
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => {
                    setClientId(correspondanceClientNif.id);
                    setAfficherNouveauClient(false);
                    setCorrespondanceClientNif(null);
                  }}
                >
                  {t("organismes.selectionnerClient")}
                </Button>
              }
            >
              {t("commandes.form.correspondanceClientNif", { nom: correspondanceClientNif.nom })}
            </Alert>
          )}

          {suggestionsClientNom.length > 0 && (
            <Alert
              severity="info"
              sx={{ mt: 1.25 }}
              action={
                <Button
                  size="small"
                  color="inherit"
                  onClick={() => {
                    setClientId(suggestionsClientNom[0].id);
                    setAfficherNouveauClient(false);
                    setSuggestionsClientNom([]);
                  }}
                >
                  {t("organismes.selectionnerClient")}
                </Button>
              }
            >
              {t("commandes.form.clientNomProche", {
                noms: suggestionsClientNom.map((c) => `« ${c.nom} »`).join(", "),
              })}
            </Alert>
          )}

          <Stack direction="row" spacing={1} sx={{ mt: 1.5, justifyContent: "flex-end" }}>
            <Button
              variant="contained"
              size="small"
              onClick={gererCreationClient}
              disabled={enCoursClient}
            >
              {enCoursClient ? t("commun.enregistrement") : t("commandes.form.ajouter")}
            </Button>
          </Stack>
        </Box>
      )}
      </Paper>

      {/* ═══ Niveau 3 : details de la commande ═══ */}
      <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
        <SectionTitre numero={3} titre={t("commandes.form.detailsCommande")} />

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
          {TYPES_DOCUMENT.map((option) => (
            <MenuItem key={option.value} value={option.value}>
              {option.label}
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
          onChange={(e) => {
            setQuantite(e.target.value);
            setErreursChamps((courant) => {
              const suivant = { ...courant };
              delete suivant.quantite;
              return suivant;
            });
          }}
          required
          inputRef={refQuantite}
          error={Boolean(erreursChamps.quantite)}
          helperText={erreursChamps.quantite}
          slotProps={{
            htmlInput: {
              min: 1,
              step: 1,
              required: true,
              "aria-required": true,
              "aria-invalid": Boolean(erreursChamps.quantite),
              "aria-describedby": erreursChamps.quantite ? "nouvelle-commande-erreur" : undefined,
            },
          }}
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
      </Paper>

      <Stack direction="row" spacing={1.5} sx={{ mt: 3, justifyContent: "flex-end" }}>
        <Button type="button" onClick={onCancel} disabled={enCours} color="inherit">
          {t("commandes.form.annuler")}
        </Button>
        <Button type="submit" variant="contained" disabled={enCours}>
          {enCours ? t("commandes.form.creationEnCours") : t("commandes.form.creerCommande")}
        </Button>
      </Stack>
    </Box>
  );
}
