import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// `base: './'` keeps asset paths relative so the build works on GitHub Pages
// (served from /<repo>/) as well as from any static host or file server.
export default defineConfig({
  base: './',
  plugins: [react()],
  // Two pages: the game, and the admin console at admin/ (its code never loads for players).
  build: { rollupOptions: { input: { main: 'index.html', admin: 'admin/index.html' } } },
  test: {
    environment: 'node',
  },
});
