import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { configFileMiddleware } from './server/configFile.mjs';

// Lets the Factory configuration dialog save to public/config/rtfdt.xml from `npm run dev` and `npm run preview`.
const rtfdtFile = () => ({
  name: 'rtfdt-config-file',
  configureServer(server) { server.middlewares.use(configFileMiddleware(server.config.base)); },
  configurePreviewServer(server) { server.middlewares.use(configFileMiddleware(server.config.base)); },
});

export default defineConfig({
  plugins: [react(), rtfdtFile()],
});
