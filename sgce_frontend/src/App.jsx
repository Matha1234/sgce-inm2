import { lazy, Suspense } from "react";
import { Box, CircularProgress, Typography } from "@mui/material";
import { Outlet, Routes, Route } from "react-router-dom";

import ProtectedRoute from "./routes/ProtectedRoute";
import AppLayout from "./layout/AppLayout";
import LoginPage from "./pages/LoginPage";
import ReinitialiserMotDePassePage from "./pages/ReinitialiserMotDePassePage";
import AccesRefusePage from "./pages/AccesRefusePage";
import PageIntrouvablePage from "./pages/PageIntrouvablePage";
import { useLangue } from "./i18n/LangueProvider";
import {
  ROLES_ADMIN,
  ROLES_COMMANDES,
  ROLES_RENTABILITE,
  ROLES_STOCK,
} from "./utils/permissions";

const DashboardHomePage = lazy(() => import("./pages/DashboardHomePage"));
const CommandesListPage = lazy(() => import("./pages/CommandesListPage"));
const OrganismesPage = lazy(() => import("./pages/OrganismesPage"));
const CommandeCreatePage = lazy(() => import("./pages/CommandeCreatePage"));
const CommandeDetailPage = lazy(() => import("./pages/CommandeDetailPage"));
const DevisListPage = lazy(() => import("./pages/DevisListPage"));
const DevisDetailPage = lazy(() => import("./pages/DevisDetailPage"));
const EstimationsListPage = lazy(() => import("./pages/EstimationsListPage"));
const EstimationDetailPage = lazy(() => import("./pages/EstimationDetailPage"));
const DossiersListPage = lazy(() => import("./pages/DossiersListPage"));
const DossierDetailPage = lazy(() => import("./pages/DossierDetailPage"));
const StockPage = lazy(() => import("./pages/StockPage"));
const UtilisateursPage = lazy(() => import("./pages/UtilisateursPage"));
const FacturesListPage = lazy(() => import("./pages/FacturesListPage"));
const ControlesListPage = lazy(() => import("./pages/ControlesListPage"));
const MessageriePage = lazy(() => import("./pages/MessageriePage"));
const ParametresPage = lazy(() => import("./pages/ParametresPage"));
const CataloguePage = lazy(() => import("./pages/CataloguePage"));

function RouteSuspendue() {
  const { t } = useLangue();
  return (
    <Suspense
      fallback={
        <Box role="status" sx={{ display: "grid", placeItems: "center", minHeight: 280, gap: 1.5 }}>
          <CircularProgress />
          <Typography variant="body2" color="text.secondary">{t("commun.chargement")}</Typography>
        </Box>
      }
    >
      <Outlet />
    </Suspense>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/reinitialiser-mot-de-passe" element={<ReinitialiserMotDePassePage />} />
      <Route path="/acces-refuse" element={<AccesRefusePage />} />

      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route element={<RouteSuspendue />}>
            <Route path="/" element={<DashboardHomePage />} />
            <Route path="/messagerie" element={<MessageriePage />} />
            <Route path="/parametres" element={<ParametresPage />} />

            {/* Lecture des commandes : tout utilisateur authentifié (backend
                CommandeListCreateView / CommandeDetailView en GET). */}
            <Route path="/commandes" element={<CommandesListPage />} />
            <Route path="/commandes/:id" element={<CommandeDetailPage />} />

            {/* Agent SDO (+ Admin) : création et écriture commerciale. */}
            <Route element={<ProtectedRoute rolesAutorises={ROLES_COMMANDES} />}>
              <Route path="/commandes/nouvelle" element={<CommandeCreatePage />} />

              <Route path="/clients" element={<OrganismesPage />} />

              <Route path="/devis" element={<DevisListPage />} />
              <Route path="/devis/:id" element={<DevisDetailPage />} />

              <Route path="/estimations" element={<EstimationsListPage />} />
              <Route path="/estimations/:id" element={<EstimationDetailPage />} />

              <Route path="/factures" element={<FacturesListPage />} />
            </Route>

            {/* Lecture de la production : tout utilisateur authentifié. Les
                écritures restent filtrées par rôle et atelier côté interface/API. */}
            <Route path="/dossiers" element={<DossiersListPage />} />
            <Route path="/dossiers/:id" element={<DossierDetailPage />} />

            <Route element={<ProtectedRoute rolesAutorises={ROLES_STOCK} />}>
              <Route path="/stock" element={<StockPage />} />
            </Route>

            {/* Contrôle du prix de revient (UC-06) : lecture Agent SDO et Chef
                d'atelier (backend IsConsultControle), écriture Chef seulement.
                Admin : accès via ProtectedRoute. */}
            <Route element={<ProtectedRoute rolesAutorises={ROLES_RENTABILITE} />}>
              <Route path="/rentabilite" element={<ControlesListPage />} />
            </Route>

            {/* Le catalogue est lisible par tout utilisateur authentifié ; seules
                ses écritures sont Admin-only (LectureOuAdminMixin). */}
            <Route path="/catalogue" element={<CataloguePage />} />

            {/* Admin uniquement : gestion des comptes utilisateurs. */}
            <Route element={<ProtectedRoute rolesAutorises={ROLES_ADMIN} />}>
              <Route path="/utilisateurs" element={<UtilisateursPage />} />
            </Route>
          </Route>
        </Route>
      </Route>

      {/* P2 : une adresse inconnue affiche une page 404 au lieu d'être
          silencieusement déviée vers le tableau de bord. */}
      <Route path="*" element={<PageIntrouvablePage />} />
    </Routes>
  );
}