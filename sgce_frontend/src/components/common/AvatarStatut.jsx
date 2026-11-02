import { Badge } from "@mui/material";
import Avatar from "@mui/material/Avatar";
import { useLangue } from "../../i18n/LangueProvider";

/**
 * Avatar avec pastille de présence « en ligne » (point vert, façon Facebook).
 *
 * - `enLigne` : affiche la pastille verte quand vrai.
 * - `anchorOrigin` : coin où placer la pastille (utile quand un bouton
 *   « changer la photo » occupe déjà le coin inférieur droit).
 * - `sx` : styles de l'avatar (taille, couleur…), comme un `<Avatar>`.
 * - `badgeSx` : styles de la pastille (taille, anneau de contour…).
 */
export default function AvatarStatut({
  enLigne = false,
  anchorOrigin = { vertical: "bottom", horizontal: "right" },
  badgeSx,
  sx,
  ...props
}) {
  const { t } = useLangue();

  return (
    <Badge
      overlap="circular"
      anchorOrigin={anchorOrigin}
      variant="dot"
      invisible={!enLigne}
      aria-label={enLigne ? t("commun.enLigne") : t("commun.horsLigne")}
      sx={{
        "& .MuiBadge-badge": {
          width: "10px",
          height: "10px",
          minWidth: "10px",
          borderRadius: "50%",
          bgcolor: "success.main",
          boxShadow: (theme) => `0 0 0 2px ${theme.palette.background.paper}`,
          ...badgeSx,
        },
      }}
    >
      <Avatar sx={sx} {...props} />
    </Badge>
  );
}
