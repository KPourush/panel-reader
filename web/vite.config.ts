import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';

// libarchive.js loads its worker and WASM at runtime, so they must be served as plain files.
function copyLibarchive(): Plugin {
  return {
    name: 'copy-libarchive',
    buildStart() {
      const src = resolve(import.meta.dirname, 'node_modules/libarchive.js/dist');
      const dst = resolve(import.meta.dirname, 'public/libarchive');
      mkdirSync(dst, { recursive: true });
      for (const f of ['worker-bundle.js', 'libarchive.wasm']) copyFileSync(resolve(src, f), resolve(dst, f));
    },
  };
}

// Writes sw.js with the list of every built file, so the app works offline after the first visit.
function serviceWorker(): Plugin {
  return {
    name: 'service-worker',
    apply: 'build',
    generateBundle(_opts, bundle) {
      const files = Object.keys(bundle).concat(['./', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'libarchive/worker-bundle.js', 'libarchive/libarchive.wasm']);
      const version = Date.now().toString(36);
      const tpl = readFileSync(resolve(import.meta.dirname, 'src/sw-template.js'), 'utf8');
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: tpl.replace('__VERSION__', version).replace('__FILES__', JSON.stringify([...new Set(files)])),
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [preact(), copyLibarchive(), serviceWorker()],
  worker: { format: 'es' },
  build: { target: 'es2022', assetsInlineLimit: 0 },
});
