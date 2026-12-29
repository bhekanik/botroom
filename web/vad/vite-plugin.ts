import { createReadStream, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Plugin } from 'vite';

const require = createRequire(import.meta.url);

export const vadRuntime = join(
  dirname(require.resolve('onnxruntime-web/wasm')),
  'ort.wasm.min.mjs',
);

const PACKAGES: Readonly<Record<string, string>> = {
  'vad.worklet.bundle.min.js': '@ricky0123/vad-web',
  'silero_vad_v5.onnx': '@ricky0123/vad-web',
  'ort-wasm-simd-threaded.wasm': 'onnxruntime-web',
  'ort-wasm-simd-threaded.mjs': 'onnxruntime-web',
};

function source(name: string): string | undefined {
  const pkg = PACKAGES[name];
  return pkg && join(dirname(require.resolve(pkg)), name);
}

const TYPES: Readonly<Record<string, string>> = {
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  wasm: 'application/wasm',
  onnx: 'application/octet-stream',
};

export function vadAssets(): Plugin {
  return {
    name: 'botroom-vad-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = request.url?.match(/^\/vad\/([^/?#]+)/)?.[1];
        const file = name ? source(name) : undefined;
        if (!name || !file) return next();
        response.setHeader('Content-Type', TYPES[name.split('.').pop()!]!);
        createReadStream(file).pipe(response);
      });
    },
    generateBundle() {
      for (const name of Object.keys(PACKAGES))
        this.emitFile({
          type: 'asset',
          fileName: `vad/${name}`,
          source: readFileSync(source(name)!),
        });
    },
  };
}
