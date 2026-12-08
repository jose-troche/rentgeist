import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { cloudflare } from '@cloudflare/vite-plugin';

export default defineConfig({
  plugins: [react(), tailwindcss(), cloudflare({ remoteBindings: process.env.RENTGEIST_REMOTE === '1' })],
  publicDir: 'web/public',
  build: { chunkSizeWarningLimit: 1500 },
  server: { port: 5173 },
  preview: { port: 8787 },
});
