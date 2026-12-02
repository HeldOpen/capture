import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { mockIngest } from './mock/plugin';

process.title = 'heldopen-capture-playground';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  envDir: fileURLToPath(new URL('..', import.meta.url)),
  plugins: [mockIngest()],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: { outDir: '../dist-playground', emptyOutDir: true },
});
