/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// ESM library build for npm consumers. Dependencies stay external so the
// host's bundler dedupes them and code-splits our dynamic import()s.
export default defineConfig({
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'es2022',
    minify: true,
    lib: {
      entry: { index: 'src/index.ts', react: 'src/adapters/react/index.tsx' },
      formats: ['es'],
    },
    rollupOptions: {
      external: [
        /^@bufbuild\//,
        /^@connectrpc\//,
        /^@rrweb\//,
        'modern-screenshot',
        'react',
        'react/jsx-runtime',
      ],
      output: { chunkFileNames: 'chunks/[name]-[hash].js' },
    },
  },
  test: {
    environment: 'jsdom',
    css: { include: /\.css(?:\?inline)?$/ },
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'playground/**/*.test.ts'],
  },
});
