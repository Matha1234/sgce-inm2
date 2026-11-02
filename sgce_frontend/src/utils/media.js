import { API_BASE_URL } from "../api/axiosClient";

/**
 * Origine du backend lorsqu'on utilise une URL absolue
 * (ex. `http://127.0.0.1:8000/api`). Avec la valeur par défaut `/api`, on
 * reste sur l'origine de la page : c'est Nginx (production) ou le proxy Vite
 * (développement) qui sert les fichiers `/media/`.
 */
const ORIGINE_API = /^https?:\/\//i.test(API_BASE_URL)
  ? API_BASE_URL.replace(/\/api\/?$/, "")
  : "";

const HOTES_LOCAUX = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Transforme le chemin renvoyé par l'API (`/media/photos_profil/…`) en URL
 * affichable par le navigateur.
 *
 * L'API renvoie un chemin relatif : il est résolu sur l'origine de la page.
 * Une URL absolue reste acceptée (anciennes réponses), mais elle est réécrite
 * si elle pointe vers localhost alors que l'application est ouverte depuis une
 * autre adresse, ou si elle est en http alors que la page est en https
 * (contenu mixte bloqué par les navigateurs).
 */
export function urlMedia(photo) {
  if (!photo) return undefined;

  const valeur = String(photo);

  if (/^https?:\/\//i.test(valeur)) {
    try {
      const url = new URL(valeur);
      const page = window.location;
      const hoteLocal = HOTES_LOCAUX.includes(url.hostname);
      const pageLocale = HOTES_LOCAUX.includes(page.hostname);

      if ((hoteLocal && !pageLocale) || url.hostname === page.hostname) {
        return `${page.protocol}//${page.host}${url.pathname}${url.search}`;
      }
      return valeur;
    } catch {
      return valeur;
    }
  }

  const chemin = valeur.startsWith("/") ? valeur : `/${valeur}`;
  return ORIGINE_API ? `${ORIGINE_API}${chemin}` : chemin;
}

export default urlMedia;
