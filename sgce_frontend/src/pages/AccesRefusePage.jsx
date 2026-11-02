import { Box, Button, Paper, Typography } from "@mui/material";
import { Link } from "react-router-dom";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";

import { PastilleIcone } from "../components/common/PageHeader";
import { useLangue } from "../i18n/LangueProvider";

export default function AccesRefusePage() {
  const { t } = useLangue();

  return (
    <Box sx={{ minHeight: "70vh", display: "flex", alignItems: "center", justifyContent: "center", p: 2 }}>
      <Paper variant="outlined" sx={{ p: { xs: 4, sm: 6 }, borderRadius: 3, textAlign: "center", maxWidth: 480 }}>
        <PastilleIcone icone={<LockOutlinedIcon sx={{ fontSize: 26 }} />} couleur="error.main" taille={64} />
        <Typography variant="h5" sx={{ fontWeight: 700, mt: 2.5, mb: 0.75 }}>
          {t("accesRefuse.titre")}
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3.5 }}>
          {t("accesRefuse.message")}
        </Typography>
        <Button component={Link} to="/" variant="contained" startIcon={<ArrowBackIcon />}>
          {t("accesRefuse.retourTableauDeBord")}
        </Button>
      </Paper>
    </Box>
  );
}
