import { defineConfig } from 'vite';

// Base relative : le site fonctionne sur GitHub Pages (/ski/) comme en local.
// L'hôte de prévisualisation est fourni par variable d'environnement au lancement du serveur.
const previewHosts = (process.env.PREVIEW_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1400,
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: previewHosts,
  },
  preview: {
    host: '0.0.0.0',
    allowedHosts: previewHosts,
  },
});
