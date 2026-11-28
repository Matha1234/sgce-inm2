import { TableCell, TableSortLabel } from "@mui/material";

import { STYLE_EN_TETE } from "../../utils/stylesTableau";

// Cellule d'en-tête cliquable : affiche une icône de tri et trie les
// données par la colonne concernée (croissant puis décroissant).
export default function EnTeteTriable({
  cle, cleTri, directionTri, onTri, align = "center", children, sx,
}) {
  return (
    <TableCell
      align={align}
      aria-sort={
        cleTri === cle
          ? (directionTri === "asc" ? "ascending" : "descending")
          : "none"
      }
      sx={{ ...STYLE_EN_TETE, ...sx }}
    >
      <TableSortLabel
        active={cleTri === cle}
        direction={cleTri === cle ? directionTri : "asc"}
        onClick={() => onTri(cle)}
      >
        {children}
      </TableSortLabel>
    </TableCell>
  );
}
