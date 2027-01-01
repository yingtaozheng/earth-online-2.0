import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import pkg from './package.json' with { type: 'json' };

// `base: './'` keeps asset paths relative so the build works on GitHub Pages
// (served from /<repo>/) as well as from any static host or file server.
export default defineConfig({
  base: './',
  plugins: [react()],
  // Three pages: the game, the admin console at admin/ (its code never loads for players) and "What's new".
  build: { rollupOptions: { input: { main: 'index.html', admin: 'admin/index.html', changelog: 'changelog.html' } } },
  // The one source of the version the app shows (data/app.ts).
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  test: {
    environment: 'node',
  },
});
