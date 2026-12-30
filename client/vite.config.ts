import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Sur GitHub Pages, l'application est servie depuis https://<compte>.github.io/<dépôt>/.
// `VITE_BASE_PATH` vaut "./" dans le workflow : les chemins relatifs fonctionnent
// aussi bien à la racine d'un domaine personnalisé que dans un sous-dossier de Pages.
export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE_PATH || '/',
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 2500,
  },
  optimizeDeps: {
    // ffmpeg.wasm charge son cœur (wasm) à l'exécution depuis un CDN : rien à pré-bundler.
    exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
  },
  server: {
    port: 5173,
    fs: { strict: false },
  },
  preview: { port: 4173 },
});
