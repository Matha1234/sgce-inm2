import { Box } from "@mui/material";
import { useNavigate, useParams } from "react-router-dom";
import AssignmentIcon from "@mui/icons-material/Assignment";

import CommandeDetailContent from "../components/commandes/CommandeDetailContent";
import PageHeader from "../components/common/PageHeader";
import { useLangue } from "../i18n/LangueProvider";

export default function CommandeDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { t } = useLangue();

  return (
    <Box>
      <PageHeader
        icone={<AssignmentIcon />}
        titre={t("commandes.detailTitre", { id })}
        sousTitre={t("commandes.detailSousTitre")}
        centre
        taillePastille={28}
        titreVariant="h6"
      />
      <CommandeDetailContent
        commandeId={id}
        onClose={() => navigate("/commandes")}
      />
    </Box>
  );
}