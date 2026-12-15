import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { compression } from './compression/vite-plugin.ts';

const FOLDER_INDEX = /\/web\/src\/[^\/]+\/index\.ts$/;

export default defineConfig({
  plugins: [react(), tailwindcss(), compression({ emittedOnly: true })],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  base: './',
  publicDir: false,
  build: {
    outDir: 'dist',
    manifest: '.vite/pages-shell-manifest.json',
    emptyOutDir: false,
    assetsDir: '_s',
    assetsInlineLimit: 0,
    sourcemap: false,
    reportCompressedSize: false,
    rolldownOptions: {
      input: { 'pages-shell': path.resolve(import.meta.dirname, 'pages-shell.html') },
      treeshake: { moduleSideEffects: [{ test: FOLDER_INDEX, sideEffects: false }] },
    },
  },
});
