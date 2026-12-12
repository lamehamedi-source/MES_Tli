import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { configFileMiddleware } from './server/configFile.mjs';
import { factoryRepoMiddleware } from './server/factoryRepo.mjs';
import { factoryDbMiddleware } from './server/factoryDb.mjs';
import { peopleDbMiddleware } from './server/peopleDb.mjs';
import { operationsDbMiddleware } from './server/operationsDb.mjs';
import { personalizationMiddleware } from './server/personalization.mjs';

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

// Lets the app save rtfdt.xml (Factory configuration), the factory repository (public/factory) and the users'
// preferences, plus the factory tables (lines, work centres, equipment) and the people, all in data/factory.db, from
// `npm run dev` and `npm run preview`.
const rtfdtFile = () => ({
  name: 'rtfdt-config-file',
  configureServer(server) {
    server.middlewares.use(configFileMiddleware(server.config.base));
    server.middlewares.use(factoryRepoMiddleware(server.config.base));
    server.middlewares.use(factoryDbMiddleware(server.config.base));
    server.middlewares.use(peopleDbMiddleware(server.config.base));
    server.middlewares.use(operationsDbMiddleware(server.config.base));
    server.middlewares.use(personalizationMiddleware(server.config.base));
  },
  configurePreviewServer(server) {
    server.middlewares.use(configFileMiddleware(server.config.base));
    server.middlewares.use(factoryRepoMiddleware(server.config.base));
    server.middlewares.use(factoryDbMiddleware(server.config.base));
    server.middlewares.use(peopleDbMiddleware(server.config.base));
    server.middlewares.use(operationsDbMiddleware(server.config.base));
    server.middlewares.use(personalizationMiddleware(server.config.base));
  },
});

export default defineConfig({
  // saving to the factory repository must not reload the page
  server: { watch: { ignored: ['**/public/factory/**', '**/public/config/**', '**/data/**'] } },
  plugins: [react(), rtfdtFile(), buildStamp()],
  define: { __BUILD__: JSON.stringify(BUILD) },
});
