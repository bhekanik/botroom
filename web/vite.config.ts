import path from 'node:path';
import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { pwa } from './pwa/vite-plugin.ts';
import { compression } from './compression/vite-plugin.ts';
import { vadAssets, vadRuntime } from './vad/vite-plugin.ts';
import { contractVersion } from './state-cache/vite-plugin.ts';

const plugins = [react(), tailwindcss(), contractVersion(), vadAssets(), pwa(), compression()];
const resolve = {
  alias: {
    '@': path.resolve(import.meta.dirname, 'src'),
    'onnxruntime-web/wasm': path.resolve(import.meta.dirname, 'src/voice/vad-runtime.ts'),
    'onnxruntime-web': vadRuntime,
  },
  dedupe: ['zod'],
};
const cpuCount = availableParallelism();
const lowCpuHost = cpuCount <= 2;
const maxWorkers = lowCpuHost ? 1 : Math.min(5, cpuCount);
const testDefaults = {
  globals: true,
  environment: 'jsdom' as const,
  maxWorkers,
  ...(lowCpuHost ? { testTimeout: 15_000, env: { VITEST_LOW_CPU: '1' } } : {}),
  setupFiles: ['test/setup.ts'],
  css: { include: [/destructive\.css/] },
};

const FOLDER_INDEX = /\/web\/src\/[^\/]+\/index\.ts$/;
const CONTRACTS = /\/contracts\/(client|schemas|generated)\/[^\/]+\.(ts|mjs)$/;

export default defineConfig({
  plugins,
  resolve,
  build: {
    outDir: 'dist',
    manifest: '.vite/app-manifest.json',
    assetsInlineLimit: 0,
    sourcemap: false,
    reportCompressedSize: false,
    rolldownOptions: {
      treeshake: {
        moduleSideEffects: [
          { test: FOLDER_INDEX, sideEffects: false },
          { test: CONTRACTS, sideEffects: false },
        ],
      },
    },
  },
  server: {
    fs: { allow: ['..'] },
    port: 5310,
    proxy: { '/api': { target: 'http://127.0.0.1:4310', changeOrigin: false, ws: false } },
  },
  test: {
    maxWorkers,
    fileParallelism: !lowCpuHost,
    vmMemoryLimit: '512MB',
    projects: [
      {
        extends: false,
        plugins,
        resolve,
        test: {
          ...testDefaults,
          name: 'auth-forks',
          include: ['test/auth/**/*.test.{ts,tsx}', 'test/panel/cloud-computer.test.tsx'],
          pool: 'forks',
        },
      },
      {
        extends: false,
        plugins,
        resolve,
        test: {
          ...testDefaults,
          name: 'ui-vm',
          include: ['test/**/*.test.{ts,tsx}'],
          exclude: ['test/auth/**/*.test.{ts,tsx}', 'test/panel/cloud-computer.test.tsx'],
          pool: 'vmThreads',
        },
      },
    ],
  },
});
