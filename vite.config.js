import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  publicDir: false,
  server: { proxy: { '/api': { target: 'http://127.0.0.1:3001', changeOrigin: true } } },
  build: { rollupOptions: { input: { main: resolve(process.cwd(), 'index.html'), static: resolve(process.cwd(), 'static.html') } } },
});
