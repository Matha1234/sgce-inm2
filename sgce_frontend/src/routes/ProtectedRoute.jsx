import { useEffect } from "react";
import { Box, CircularProgress, Typography } from "@mui/material";
import { useDispatch, useSelector } from "react-redux";
import { Navigate, Outlet, useLocation } from "react-router-dom";

import { recupererProfil } from "../api/authApi";
import { logout, setUtilisateur } from "../store/authSlice";
import { useLangue } from "../i18n/LangueProvider";
import { aLeRole } from "../utils/permissions";

/**
 * Protege une route : redirige vers /login si non authentifie.
 * Si `rolesAutorises` est fourni, redirige vers /acces-refuse si le role
 * de l'utilisateur connecte n'y figure pas (l'Administrateur passe
 * toujours, quelle que soit la liste).
 *
 * P2 : garde « fail-closed ». L'authentification se déduit des seuls jetons
 * restaures depuis localStorage, alors que le role vit dans une entree
 * distincte (`sgcfc_utilisateur`), absente apres une purge partielle du
 * stockage ou corrompue. L'ancien test `utilisateur &&` ignorait alors
 * silencieusement le controle de role et affichait la page protégée a un
 * utilisateur dont le role n'etait pas verifie. Ici, sans role connu, le
 * profil est recharge depuis /auth/me/ avant toute decision ; la page n'est
 * rendue qu'une fois le role reellement obtenu (sinon /login ou /acces-refuse).
 */

// Les gardes imbriquees (ProtectedRoute parent + enfant) se montent en meme
// temps : une seule requete de profil est partagee entre toutes.
let requeteProfilEnCours = null;

function chargerProfil() {
  if (!requeteProfilEnCours) {
    requeteProfilEnCours = recupererProfil().finally(() => {
      requeteProfilEnCours = null;
    });
  }
  return requeteProfilEnCours;
}

function AttenteProfil() {
  const { t } = useLangue();
  return (
    <Box
      sx={{
        minHeight: "60vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 1.5,
      }}
    >
      <CircularProgress size={34} />
      <Typography variant="body2" color="text.secondary">
        {t("commun.chargement")}
      </Typography>
    </Box>
  );
}

export default function ProtectedRoute({ rolesAutorises }) {
  const dispatch = useDispatch();
  const { estAuthentifie, utilisateur } = useSelector((state) => state.auth);
  const location = useLocation();

  const profilInconnu = estAuthentifie && !utilisateur?.role;

  useEffect(() => {
    if (!profilInconnu) return undefined;
    let ignore = false;
    chargerProfil()
      .then((profil) => {
        if (!ignore) dispatch(setUtilisateur(profil));
      })
      .catch(() => {
        // Jeton perime ou profil illisible : deconnexion propre, le
        // composant redirigera vers /login au rendu suivant.
        if (!ignore) dispatch(logout());
      });
    return () => {
      ignore = true;
    };
  }, [dispatch, profilInconnu]);

  if (!estAuthentifie) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Role pas encore etabli : on ne rend rien qui pourrait echapper au controle.
  if (!utilisateur?.role) {
    return <AttenteProfil />;
  }

  if (rolesAutorises && !aLeRole(utilisateur, rolesAutorises)) {
    return <Navigate to="/acces-refuse" replace />;
  }

  return <Outlet />;
}
