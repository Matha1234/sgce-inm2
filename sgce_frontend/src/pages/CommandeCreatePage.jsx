import { Box, Paper } from "@mui/material";
import { useNavigate } from "react-router-dom";
import AddIcon from "@mui/icons-material/Add";

import NouvelleCommandeForm from "../components/commandes/NouvelleCommandeForm";
import PageHeader from "../components/common/PageHeader";
import { useLangue } from "../i18n/LangueProvider";

export default function CommandeCreatePage() {
  const navigate = useNavigate();
  const { t } = useLangue();

  return (
    <Box sx={{ maxWidth: 640 }}>
      <PageHeader
        icone={<AddIcon />}
        titre={t("commandes.nouvelleCommande")}
        sousTitre={t("commandes.creerSousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />

      <Paper variant="outlined" sx={{ p: 3, borderRadius: 2 }}>
        <NouvelleCommandeForm
          onSuccess={(commande) => navigate(`/commandes/${commande.id}`)}
          onCancel={() => navigate("/commandes")}
        />
      </Paper>
    </Box>
  );
}
