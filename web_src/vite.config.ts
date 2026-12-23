import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    outDir: '../assets/ui',
    emptyOutDir: true,
    assetsInlineLimit: 4096,
  },
  server: {
    port: 5178,
    proxy: {
      '/api': 'http://127.0.0.1:8408',
    },
  },
});
