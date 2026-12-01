import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// Runs AFTER vite.script.config.ts: bakes the hashed core chunk's path into
// the loader so /capture.js can stay at a stable, short-cached URL.
const manifest = JSON.parse(readFileSync('dist-script/.vite/manifest.json', 'utf8')) as Record<
  string,
  { file: string }
>;
const scriptEntry = manifest['src/script-entry.ts']?.file;
if (!scriptEntry) {
  throw new Error(
    'dist-script manifest has no src/script-entry.ts entry — run the script build first',
  );
}

export default defineConfig({
  define: { __CAPTURE_ENTRY__: JSON.stringify(scriptEntry) },
  build: {
    outDir: 'dist-script',
    emptyOutDir: false,
    target: 'es2020',
    minify: true,
    lib: {
      entry: 'src/loader.ts',
      formats: ['iife'],
      name: 'HeldOpenCaptureLoader',
      fileName: () => 'capture.js',
    },
  },
});
