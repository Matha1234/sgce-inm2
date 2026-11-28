import { useState } from "react";
import {
  Box, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Tooltip, Typography,
} from "@mui/material";
import TranslateIcon from "@mui/icons-material/Translate";
import CheckIcon from "@mui/icons-material/Check";

import { useLangue } from "../../i18n/LangueProvider";

/**
 * Sélecteur de langue : icône + menu déroulant (Français, English, Malagasy).
 *
 * - `variante="navbar"` : icône blanche pour la barre de navigation bleue.
 * - `variante="clair"`  : pastille claire pour la page de connexion.
 */
export default function SelecteurLangue({ variante = "clair" }) {
  const { langue, changerLangue, t, langues } = useLangue();
  const [ancrage, setAncrage] = useState(null);

  const surNavbar = variante === "navbar";

  return (
    <>
      <Tooltip title={t("langue.changer")}>
        <IconButton
          size="small"
          aria-label={t("langue.changer")}
          onClick={(e) => setAncrage(e.currentTarget)}
          sx={
            surNavbar
              ? undefined
              : {
                  bgcolor: "background.paper",
                  border: "1px solid",
                  borderColor: "divider",
                  boxShadow: 1,
                  color: "primary.main",
                  width: 36,
                  height: 36,
                  "&:hover": { bgcolor: "action.hover" },
                }
          }
        >
          <TranslateIcon fontSize="small" />
        </IconButton>
      </Tooltip>

      <Menu
        anchorEl={ancrage}
        open={Boolean(ancrage)}
        onClose={() => setAncrage(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
        transformOrigin={{ vertical: "top", horizontal: "right" }}
        slotProps={{ paper: { sx: { minWidth: 190 } } }}
      >
        <Box sx={{ px: 2, py: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4 }}>
            {t("langue.actuelle")}
          </Typography>
        </Box>
        {langues.map((option) => (
          <MenuItem
            key={option.code}
            selected={option.code === langue}
            onClick={() => {
              changerLangue(option.code);
              setAncrage(null);
            }}
            sx={{ gap: 1 }}
          >
            <ListItemIcon sx={{ minWidth: 28 }}>
              {option.code === langue ? <CheckIcon fontSize="small" color="primary" /> : null}
            </ListItemIcon>
            <ListItemText
              primary={option.libelle}
              secondary={option.court}
              slotProps={{
                primary: { fontSize: 14, fontWeight: option.code === langue ? 700 : 500 },
                secondary: { fontSize: 10.5 },
              }}
            />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
