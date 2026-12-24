import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  resolve: { alias: { '@core': fileURLToPath(new URL('../core/index.ts', import.meta.url)) } },
  server: { fs: { allow: ['..'] }, proxy: { '/api': 'http://127.0.0.1:8788' } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
});
