import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist-script',
    emptyOutDir: true,
    target: 'es2022',
    minify: true,
    sourcemap: false,
    manifest: true,
    modulePreload: false,
    rollupOptions: {
      input: 'src/script-entry.ts',
      // The lazy chunks (capture, annotation, recorder) import what they share with the
      // core from the entry itself. "strict" would forbid those extra exports
      // and split the shared modules into a separate common chunk: one more
      // request before the widget shows, and more gzip bytes for the core
      // (scripts/check-size.mjs, "core").
      preserveEntrySignatures: 'allow-extension',
      output: {
        format: 'es',
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
      },
    },
  },
});
