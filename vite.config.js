import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { configFileMiddleware } from './server/configFile.mjs';
import { layoutFilesMiddleware } from './server/layoutFiles.mjs';

// Build stamp: version (package.json), commit, and build time. Shown in the app and written to dist/version.json.
const git = (cmd) => { try { return execSync(`git ${cmd}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const BUILD = {
  version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url))).version,
  commit: git('rev-parse --short HEAD') || 'unknown',
  branch: git('rev-parse --abbrev-ref HEAD') || 'unknown',
  uncommittedChanges: git('status --porcelain') !== '',
  builtAt: new Date().toISOString(),
};
const buildStamp = () => ({
  name: 'build-stamp',
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(BUILD, null, 2) + '\n' }); },
});

// Lets the app save rtfdt.xml (Factory configuration), the layout and imported 3D XML files under public/ from
// `npm run dev` and `npm run preview`.
const rtfdtFile = () => ({
  name: 'rtfdt-config-file',
  configureServer(server) {
    server.middlewares.use(configFileMiddleware(server.config.base));
    server.middlewares.use(layoutFilesMiddleware(server.config.base));
  },
  configurePreviewServer(server) {
    server.middlewares.use(configFileMiddleware(server.config.base));
    server.middlewares.use(layoutFilesMiddleware(server.config.base));
  },
});

export default defineConfig({
  // saving the layout or an import must not reload the page
  server: { watch: { ignored: ['**/public/layout/**', '**/public/imports/**', '**/public/config/**'] } },
  plugins: [react(), rtfdtFile(), buildStamp()],
  define: { __BUILD__: JSON.stringify(BUILD) },
});
