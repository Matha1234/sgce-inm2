import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    include: [
      '@mui/material',
      '@mui/icons-material',
      '@emotion/react',
      '@emotion/styled',
    ],
  },
  server: {
    // 5173 tombe dans une plage de ports réservée par Hyper-V/WSL sous Windows
    // (EACCES). 3000 est hors de ces plages.
    port: 3000,
    proxy: {
      // Les photos de profil sont servies par Django en développement
      // (`/media/photos_profil/...`). Sans ce proxy, Vite renvoie index.html
      // et l'avatar reste vide.
      '/media': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
})