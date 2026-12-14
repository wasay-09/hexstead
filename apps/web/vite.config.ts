import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    // WEB_PORT / SERVER_PORT let several dev copies run side by side.
    port: Number(process.env.WEB_PORT) || 5173,
    strictPort: true,
    proxy: { '/ws': { target: `ws://localhost:${process.env.SERVER_PORT || 8787}`, ws: true } },
  },
});
