import { Box, Button, Paper, Typography } from "@mui/material";
import { Link } from "react-router-dom";
import SearchOffIcon from "@mui/icons-material/SearchOff";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";

import { PastilleIcone } from "../components/common/PageHeader";
import { useLangue } from "../i18n/LangueProvider";

/**
 * P2 : la route `*` renvoyait un `Navigate to="/"`, donc une adresse incorrecte
 * ou un lien périmé ouvrait le tableau de bord sans aucun message — l'erreur
 * restait invisible et l'utilisateur ne savait pas qu'il avait été dévié.
 */
export default function PageIntrouvablePage() {
  const { t } = useLangue();

  return (
    <Box sx={{ minHeight: "70vh", display: "flex", alignItems: "center", justifyContent: "center", p: 2 }}>
      <Paper variant="outlined" sx={{ p: { xs: 4, sm: 6 }, borderRadius: 3, textAlign: "center", maxWidth: 480 }}>
        <PastilleIcone icone={<SearchOffIcon sx={{ fontSize: 26 }} />} couleur="warning.main" taille={64} />
        <Typography variant="h5" sx={{ fontWeight: 700, mt: 2.5, mb: 0.75 }}>
          {t("pageIntrouvable.titre")}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3.5 }}>
          {t("pageIntrouvable.message")}
        </Typography>
        <Button component={Link} to="/" variant="contained" startIcon={<ArrowBackIcon />}>
          {t("pageIntrouvable.retourTableauDeBord")}
        </Button>
      </Paper>
    </Box>
  );
}
