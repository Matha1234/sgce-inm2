import axios from "axios";

import store from "../store/store";
import { logout, setTokens } from "../store/authSlice";
import { analyserErreurApi } from "../utils/erreursApi";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000/api";

const axiosClient = axios.create({
  baseURL: API_BASE_URL,
});

// Routes pour lesquelles on ne tente JAMAIS un refresh (évite les boucles)
const URLS_SANS_REFRESH = [
  "/auth/login/",
  "/auth/refresh/",
  "/auth/mot-de-passe-oublie/",
  "/auth/reinitialiser",
  "/auth/changer-mot-de-passe/",
];

function doitIgnorerRefresh(url = "") {
  return URLS_SANS_REFRESH.some((u) => String(url).includes(u));
}

function forcerLogin() {
  store.dispatch(logout());
  // Hard redirect : coupe toute requête en cours et tout état React coincé
  if (!window.location.pathname.includes("/login")) {
    window.location.assign("/login");
  }
}

axiosClient.interceptors.request.use((config) => {
  const { access, estAuthentifie } = store.getState().auth;
  // N'envoie le Bearer que si on est censé être connecté
  if (access && estAuthentifie) {
    config.headers.Authorization = `Bearer ${access}`;
  } else {
    // Évite d'envoyer un vieux token après logout
    if (config.headers) {
      delete config.headers.Authorization;
    }
  }
  return config;
});

// Un seul refresh à la fois si plusieurs 401 arrivent ensemble
let refreshEnCours = null;

axiosClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    // Module 13 : description normalisée disponible partout (statut, type,
    // erreurs de champ) sans que l'intercepteur n'affiche quoi que ce soit.
    // Les écrans décident du rendu via utils/erreursApi.
    if (error && !error.analyseApi) {
      error.analyseApi = analyserErreurApi(error);
    }

    const requeteOriginale = error.config;
    const statut = error.response?.status;
    const estErreur401 = statut === 401;

    if (!requeteOriginale || !estErreur401) {
      return Promise.reject(error);
    }

    // Login / refresh / reset MDP : jamais de retry + refresh
    if (doitIgnorerRefresh(requeteOriginale.url)) {
      return Promise.reject(error);
    }

    // Déjà retentée une fois → stop
    if (requeteOriginale._retry) {
      forcerLogin();
      return Promise.reject(error);
    }

    requeteOriginale._retry = true;
    const { refresh, estAuthentifie } = store.getState().auth;

    // Pas de refresh ou déjà déconnecté → sortie propre
    if (!refresh || !estAuthentifie) {
      forcerLogin();
      return Promise.reject(error);
    }

    try {
      if (!refreshEnCours) {
        refreshEnCours = axios
          .post(`${API_BASE_URL}/auth/refresh/`, { refresh })
          .then((res) => {
            const access = res.data.access;
            store.dispatch(setTokens({ access }));
            return access;
          })
          .catch((err) => {
            forcerLogin();
            throw err;
          })
          .finally(() => {
            refreshEnCours = null;
          });
      }

      const nouveauAccess = await refreshEnCours;
      requeteOriginale.headers = requeteOriginale.headers || {};
      requeteOriginale.headers.Authorization = `Bearer ${nouveauAccess}`;
      return axiosClient(requeteOriginale);
    } catch (erreurRefresh) {
      return Promise.reject(erreurRefresh);
    }
  }
);

export default axiosClient;