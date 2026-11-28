import { alpha } from "@mui/material/styles";

// Style commun des cellules d'en-tête : fond translucide (les données
// restent visibles quand elles glissent dessous) avec flou d'arrière-plan
// pour garder le texte de l'en-tête lisible, texte gras en capitales pour
// bien distinguer l'en-tête des lignes de données.
export const STYLE_EN_TETE = {
  bgcolor: (theme) => alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.1 : 0.05),
  backdropFilter: "blur(6px)",
  WebkitBackdropFilter: "blur(6px)",
  color: "text.primary",
  fontWeight: 700,
  fontSize: 12,
  textTransform: "uppercase",
  letterSpacing: 0.4,
  whiteSpace: "nowrap",
};
